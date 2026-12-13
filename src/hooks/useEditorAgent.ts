import { useCallback, useEffect, useRef, useState } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import { useAi } from '../context/AiContext';
import { LiveEditorEffects } from '../lib/ai/liveEditorEffects';
import { recordEditorAiOutcome } from '../lib/editorAiOutcomes';
import { streamEditorAgent, type EditorAgentAction, type EditorAgentRequest } from '../services/aiService';
import type { LiveEditorActionResult } from './useLiveCoach';

type Editor = monacoEditor.IStandaloneCodeEditor;
type Monaco = typeof import('monaco-editor');
type Verification = { effects: LiveEditorEffects; version: number };
type PendingEdit = Extract<EditorAgentAction, { type: 'rewrite' }> & { summary: string; badge: string };
const REVIEW_KEY = 'codewise-review-focused-ai-edits';
type EditorContext = Pick<EditorAgentRequest, 'code' | 'language' | 'consoleOutput' | 'consoleError' | 'pendingInputPrompt'> & {
  revision: string;
  running: boolean;
  locked?: boolean;
  liveActions?: boolean;
  execute: (options: { stdin?: string; appendToPending?: boolean }) => Promise<LiveEditorActionResult>;
};
interface Turn {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  badge?: string;
  notice?: string;
  masked?: boolean;
  live?: boolean;
  verify?: Verification;
}

export function useEditorAgent(context: EditorContext) {
  const { liveCoach: { setLiveEditorActionHandler }, canUseMode, refreshStatus, status } = useAi();
  const contextRef = useRef(context);
  contextRef.current = context;
  const editor = useRef<Editor>();
  const modelSubscription = useRef<{ dispose: () => void }>();
  const effects = useRef<LiveEditorEffects>();
  const lastRewrite = useRef<Verification>();
  const getRunVerification = () => {
    const rewrite = lastRewrite.current;
    return rewrite && effects.current === rewrite.effects && rewrite.effects.model.getVersionId() === rewrite.version
      ? rewrite : undefined;
  };
  const effectModels = useRef(new Map<LiveEditorEffects['model'], LiveEditorEffects>());
  const active = useRef<AbortController>();
  const nextId = useRef(0);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pendingEdit, setPendingEdit] = useState<PendingEdit>();
  const reviewDecision = useRef<(accepted: boolean) => void>();
  const [alwaysReview, setAlwaysReview] = useState(() => {
    try { return localStorage.getItem(REVIEW_KEY) !== 'false'; } catch { return true; }
  });
  const [, refreshEffects] = useState(0);
  const integrityLocked = context.locked || status?.isProctoredSession === true;
  const available = canUseMode('editor') && !integrityLocked;
  const availableRef = useRef(available);
  availableRef.current = available;
  const integrityLockedRef = useRef(integrityLocked);
  integrityLockedRef.current = integrityLocked;

  useEffect(() => () => {
    active.current?.abort();
    modelSubscription.current?.dispose();
    for (const controller of effectModels.current.values()) controller.dispose();
    effectModels.current.clear();
  }, []);
  useEffect(() => { if (integrityLocked) active.current?.abort(); }, [integrityLocked]);

  const mount = useCallback((instance: Editor, monaco: Monaco) => {
    editor.current = instance;
    modelSubscription.current?.dispose();
    const changed = () => refreshEffects(count => count + 1);
    function selectModel() {
      const model = instance.getModel();
      if (!model) {
        effects.current = undefined;
        changed();
        return;
      }
      let controller = effectModels.current.get(model);
      if (!controller) {
        controller = new LiveEditorEffects(instance, monaco, model, changed);
        effectModels.current.set(model, controller);
      }
      effects.current = controller;
      changed();
    }
    selectModel();
    modelSubscription.current = instance.onDidChangeModel(selectModel);
  }, []);

  const updateTurn = (id: number, update: (turn: Turn) => Turn) =>
    setTurns(previous => previous.map(turn => turn.id === id ? update(turn) : turn));

  function begin() {
    if (active.current || integrityLockedRef.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    return controller;
  }

  function finish(controller: AbortController) {
    if (active.current !== controller) return;
    active.current = undefined;
    setBusy(false);
  }

  const stop = useCallback(() => {
    if (!active.current || active.current.signal.aborted) return false;
    active.current.abort();
    return true;
  }, []);
  const draftForStorage = useCallback((code: string) => effects.current?.model.getValue() === code
    ? effects.current.getDraft() : code, []);
  const decideReview = useCallback((accepted: boolean) => reviewDecision.current?.(accepted), []);
  const handleReviewKey = useCallback((event: KeyboardEvent) => {
    if (!reviewDecision.current || event.isComposing) return false;
    const accept = event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
    if (!accept && event.key !== 'Escape') return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    decideReview(accept);
    return true;
  }, [decideReview]);

  function review(action: PendingEdit, signal: AbortSignal) {
    return new Promise<boolean>(resolve => {
      const stopReview = () => decide(false);
      function decide(accepted: boolean) {
        signal.removeEventListener('abort', stopReview);
        reviewDecision.current = undefined;
        setPendingEdit(undefined);
        resolve(accepted);
      }
      if (signal.aborted) return resolve(false);
      reviewDecision.current = decide;
      signal.addEventListener('abort', stopReview, { once: true });
      setPendingEdit(action);
    });
  }

  async function applyAction(action: EditorAgentAction, snapshot: Verification, revision: string, id: number, signal: AbortSignal, animate = true):
    Promise<LiveEditorActionResult> {
    signal.throwIfAborted();
    const controller = effects.current;
    const instance = editor.current;
    const latest = contextRef.current;
    if (!controller || !instance || controller !== snapshot.effects || controller.model.getVersionId() !== snapshot.version
      || revision !== latest.revision || latest.running || integrityLockedRef.current) {
      return { ok: false, message: 'The editor or console changed. Ask again to use the latest state.' };
    }
    if (action.type === 'execute') {
      const result = await latest.execute(action);
      if (result.ok) updateTurn(id, turn => ({ ...turn, badge: result.message }));
      return result;
    }

    let changed: number;
    setEditing(true);
    instance.updateOptions({ readOnly: true });
    instance.trigger('editor-agent', 'hideInlineCompletion', undefined);
    try {
      changed = action.type === 'debug'
        ? await controller.debug(action.diagnostics, latest.language, signal)
        : await controller.rewrite(action.edits, signal, latest.language, animate);
    } finally {
      instance.updateOptions({ readOnly: false });
      setEditing(false);
    }
    if (!changed) return { ok: true, message: 'Those lines are already highlighted.' };
    const badge = action.type === 'debug'
      ? `Highlighted ${changed} ${changed === 1 ? 'line' : 'lines'}`
      : changed === 1
        ? action.edits[0].startLine === action.edits[0].endLine
          ? `Rewrote line ${action.edits[0].startLine}`
          : `Rewrote lines ${action.edits[0].startLine}–${action.edits[0].endLine}`
        : `Applied ${changed} rewrites`;
    const verification = action.type === 'rewrite'
      ? { effects: controller, version: controller.model.getVersionId() } : undefined;
    if (verification) lastRewrite.current = verification;
    updateTurn(id, turn => ({
      ...turn, badge,
      verify: verification,
    }));
    if (action.type === 'rewrite' && action.autoRun) {
      signal.throwIfAborted();
      const result = await contextRef.current.execute({ stdin: action.stdin });
      if (!result.ok) return result;
      const message = `${badge} · ${result.message}`;
      updateTurn(id, turn => ({ ...turn, badge: message }));
      return { ok: true, message };
    }
    return { ok: true, message: badge };
  }

  async function submit(prompt: string) {
    const controller = effects.current;
    const source = contextRef.current;
    const command = prompt.trim();
    if (!controller || !command || !availableRef.current || source.running) return;
    const request = begin();
    if (!request) return;
    const { signal } = request;
    const id = ++nextId.current;
    const user: Turn = { id: ++nextId.current, role: 'user', text: command };
    setTurns(previous => [...previous.slice(-98), user, { id, role: 'assistant', text: '' }]);
    const { model } = controller;
    const code = model.getValue();
    const snapshot = { effects: controller, version: model.getVersionId() };
    try {
      if (code.length > 24_576) throw new Error('The editor assistant supports up to 24,576 characters of code.');
      const history = turns.filter(turn => turn.text && !turn.notice && !turn.live).slice(-8)
        .map(({ role, text }) => ({ role, text: text.slice(0, 4096) }));
      const result = await streamEditorAgent({
        prompt: command, code, language: source.language, consoleOutput: source.consoleOutput?.slice(-8192),
        consoleError: source.consoleError?.slice(-8192), pendingInputPrompt: source.pendingInputPrompt?.slice(0, 1024),
        history, trackedMarkers: controller.trackedMarkers.slice(0, 40),
      }, signal, delta => updateTurn(id, turn => ({ ...turn, text: turn.text + delta })));
      signal.throwIfAborted();
      updateTurn(id, turn => ({ ...turn, text: result.summary, masked: result.maskedSecrets.length > 0 }));
      const action = result.status === 'ok' ? result.actions[0] : undefined;
      if (action?.type === 'rewrite') {
        const fullFile = action.edits.length === 1 && action.edits[0].startLine === 1
          && action.edits[0].endLine === code.replace(/\r\n?/g, '\n').split('\n').length;
        if ((alwaysReview || fullFile) && !await review({ ...action, summary: result.summary,
          badge: fullFile ? 'Full-file rewrite' : 'Focused rewrite' }, signal)) {
          signal.throwIfAborted();
          updateTurn(id, turn => ({ ...turn, notice: 'Edit rejected.' }));
          return;
        }
      }
      const outcome = action && await applyAction(action, snapshot, source.revision, id, signal, false).catch(error => ({
        ok: false, message: error instanceof Error ? error.message : 'The editor could not apply the action.',
      }));
      if (outcome && !outcome.ok && !signal.aborted) updateTurn(id, turn => ({ ...turn, notice: outcome.message }));
      else if (outcome?.ok) updateTurn(id, turn => ({ ...turn, badge: turn.badge || outcome.message }));
      signal.throwIfAborted();
    } catch (error) {
      const message = signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : 'The editor assistant could not respond.';
      request.abort();
      updateTurn(id, turn => ({ ...turn, notice: message }));
    } finally {
      finish(request);
      void refreshStatus();
    }
  }

  const liveAction = useRef<(action: EditorAgentAction, revision: string, signal: AbortSignal) => Promise<LiveEditorActionResult>>();
  liveAction.current = async (action, revision, externalSignal) => {
    const controller = effects.current;
    const source = contextRef.current;
    if (!controller || source.revision !== revision || controller.model.getValue() !== source.code) {
      return { ok: false, message: 'The shared code changed. Ask again when it is up to date.' };
    }
    const request = begin();
    if (!request) return { ok: false, message: 'The editor is busy.' };
    const signal = AbortSignal.any([externalSignal, request.signal]);
    const id = ++nextId.current;
    const text = action.type === 'rewrite' ? action.edits.map(edit => edit.explanation).join('\n\n') : '';
    setTurns(previous => [...previous.slice(-99), { id, role: 'assistant', text, live: true }]);
    try {
      const outcome = await applyAction(action, { effects: controller, version: controller.model.getVersionId() }, revision, id, signal);
      updateTurn(id, turn => ({ ...turn,
        badge: outcome.ok ? turn.badge || outcome.message : turn.badge, notice: outcome.ok ? undefined : outcome.message,
      }));
      return outcome;
    } catch (error) {
      const message = signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : 'The editor could not apply the action.';
      updateTurn(id, turn => ({ ...turn, notice: message }));
      return { ok: false, message };
    } finally {
      finish(request);
    }
  };
  useEffect(() => context.liveActions === false ? undefined
    : setLiveEditorActionHandler((action, revision, signal) => liveAction.current!(action, revision, signal)),
    [context.liveActions, setLiveEditorActionHandler]);

  const canVerify = (verification: Verification) => !busy && !context.running && effects.current === verification.effects
    && effects.current.model.getVersionId() === verification.version;
  async function verify(turn: Turn) {
    if (!turn.verify || !canVerify(turn.verify)) return;
    const request = begin();
    if (!request) return;
    try {
      const result = await contextRef.current.execute({});
      updateTurn(turn.id, current => ({ ...current, notice: result.message }));
    } finally {
      finish(request);
    }
  }

  return {
    mount, submit, stop, turns, busy, editing, available, canVerify, verify, draftForStorage,
    pendingEdit, decideReview, handleReviewKey, alwaysReview, language: context.language,
    setAlwaysReview: (value: boolean) => {
      setAlwaysReview(value);
      try { localStorage.setItem(REVIEW_KEY, String(value)); } catch { /* session preference still works */ }
    },
    canStop: busy && !pendingEdit && !context.running,
    ready: Boolean(effects.current) && !context.running,
    hasMarkers: Boolean(effects.current?.trackedMarkers.length),
    canRevert: effects.current?.canRevert ?? false,
    newChat: () => { stop(); setTurns([]); },
    clear: () => { if (!active.current) effects.current?.clear(); },
    getRunVerification,
    completeRun: (code: string, lang: string, clearDebug: boolean, verification?: Verification) => {
      if (contextRef.current.language !== lang || effects.current?.model.getValue() !== code) return code;
      if (clearDebug && verification && verification === getRunVerification()) {
        recordEditorAiOutcome('verifiedRun');
        lastRewrite.current = undefined;
      }
      effects.current.completeRun(clearDebug);
      return effects.current.model.getValue();
    },
    revert: () => { if (!active.current) effects.current?.revert(); },
  };
}

export type EditorAgentControls = ReturnType<typeof useEditorAgent>;
