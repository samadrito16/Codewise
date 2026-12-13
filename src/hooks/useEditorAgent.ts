import { useCallback, useEffect, useRef, useState } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import { useAi } from '../context/AiContext';
import { LiveEditorEffects } from '../lib/ai/liveEditorEffects';
import { recordEditorAiOutcome } from '../lib/editorAiOutcomes';
import { streamEditorAgent, type EditorAgentAction, type EditorAgentRequest } from '../services/aiService';
import type { LiveEditorActionResult } from './useLiveCoach';

type Editor = monacoEditor.IStandaloneCodeEditor;
type Monaco = typeof import('monaco-editor');
type Verification = { effects: LiveEditorEffects; version: number; keepRevert?: boolean; verified?: boolean };
type PendingEdit = Extract<EditorAgentAction, { type: 'rewrite' }> & { summary: string; badge: string };
const REVIEW_KEY = 'codewise-review-focused-ai-edits';
const selectionActions = [
  ['explain', 'Explain', 'Explain the selected code.'],
  ['fix', 'Fix', 'Fix the selected code.'],
  ['refactor', 'Refactor', 'Refactor the selected code.'],
  ['tests', 'Add tests', 'Add tests for the selected code.'],
  ['optimize', 'Optimize', 'Refactor the selected code to improve performance.'],
] as const;
type FailedRun = { code: string; output?: string; error?: string };
type ExecutionResult = LiveEditorActionResult & { failure?: FailedRun };
type EditorContext = Pick<EditorAgentRequest, 'code' | 'language' | 'consoleOutput' | 'consoleError' | 'pendingInputPrompt'
  | 'fileName' | 'problem' | 'testResults' | 'assistMode'> & {
  revision: string;
  running: boolean;
  locked?: boolean;
  liveActions?: boolean;
  openPanel?: () => void;
  failedRun?: FailedRun;
  execute: (options: { stdin?: string; appendToPending?: boolean }) => Promise<ExecutionResult>;
};
interface Turn {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  badge?: string;
  attemptBadge?: string;
  notice?: string;
  masked?: boolean;
  live?: boolean;
  verify?: Verification;
}

export function useEditorAgent(context: EditorContext) {
  const { liveCoach: { setLiveEditorActionHandler }, canUseMode, refreshStatus, status, isProctoredRoute } = useAi();
  const contextRef = useRef(context);
  contextRef.current = context;
  const editor = useRef<Editor>();
  const modelSubscription = useRef<{ dispose: () => void }>();
  const menuActions = useRef<{ dispose: () => void }[]>([]);
  const selected = useRef<{ snapshot: Verification; range: NonNullable<EditorAgentRequest['selection']> }>();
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
  const [quickDraft, setQuickDraft] = useState<{ prompt: string }>();
  const reviewDecision = useRef<(accepted: boolean) => void>();
  const [alwaysReview, setAlwaysReview] = useState(() => {
    try { return localStorage.getItem(REVIEW_KEY) !== 'false'; } catch { return true; }
  });
  const [, refreshEffects] = useState(0);
  const integrityLocked = context.locked || isProctoredRoute || status?.isProctoredSession === true;
  const available = canUseMode('editor') && !integrityLocked;
  const availableRef = useRef(available);
  availableRef.current = available;
  const integrityLockedRef = useRef(integrityLocked);
  integrityLockedRef.current = integrityLocked;

  useEffect(() => () => {
    active.current?.abort();
    modelSubscription.current?.dispose();
    menuActions.current.forEach(action => action.dispose());
    for (const controller of effectModels.current.values()) controller.dispose();
    effectModels.current.clear();
  }, []);
  useEffect(() => { if (integrityLocked) active.current?.abort(); }, [integrityLocked]);

  const mount = useCallback((instance: Editor, monaco: Monaco) => {
    editor.current = instance;
    modelSubscription.current?.dispose();
    menuActions.current.forEach(action => action.dispose());
    menuActions.current = contextRef.current.openPanel && !contextRef.current.locked ? selectionActions.map(([id, label, prompt], index) =>
      instance.addAction({
        id: `codewise.ai.${id}`, label: `AI: ${label}`, precondition: 'editorHasSelection',
        contextMenuGroupId: 'codewise.ai', contextMenuOrder: index,
        run: () => {
          if (!availableRef.current || integrityLockedRef.current || active.current) return;
          const controller = effects.current;
          const selection = instance.getSelection();
          if (!controller || !selection || selection.isEmpty()) return;
          selected.current = {
            snapshot: { effects: controller, version: controller.model.getVersionId() },
            range: { startLine: selection.startLineNumber,
              endLine: selection.endColumn === 1 && selection.startLineNumber < selection.endLineNumber
                ? selection.endLineNumber - 1 : selection.endLineNumber },
          };
          setQuickDraft({ prompt });
          contextRef.current.openPanel?.();
        },
      })) : [];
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
    Promise<ExecutionResult> {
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
      ? { effects: controller, version: controller.model.getVersionId(), keepRevert: !animate } : undefined;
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
      return { ...result, message };
    }
    return { ok: true, message: badge };
  }

  async function submit(prompt: string, failedRun?: FailedRun) {
    const command = prompt.trim();
    if (!effects.current || !command || !availableRef.current || contextRef.current.running) return;
    const request = begin();
    if (!request) return;
    const { signal } = request;
    let id = 0;
    const selection = failedRun ? undefined : selected.current;
    if (!failedRun) {
      selected.current = undefined;
      setQuickDraft(undefined);
    }
    let failure = failedRun;
    let allowRun = false;
    let stdin: string | undefined;
    const seenFailures = new Set<string>();
    const history = turns.filter(turn => turn.text && !turn.notice && !turn.live).slice(-8)
      .map(({ role, text }) => ({ role, text: text.slice(0, 4096) }));
    const firstAttempt = failedRun ? 1 : 0;
    try {
      for (let attempt = firstAttempt; attempt <= 2; attempt++) {
        signal.throwIfAborted();
        const controller: LiveEditorEffects | undefined = effects.current;
        const source = contextRef.current;
        if (!controller || !availableRef.current || integrityLockedRef.current || source.running) break;
        const { model } = controller;
        const code = model.getValue();
        if (attempt) {
          if (!failure || failure.code !== code) break;
          const signature = (failure.error?.trim() || failure.output?.trim() || '').replace(/\s+/g, ' ');
          if (!signature || seenFailures.has(signature)) {
            updateTurn(id, turn => ({ ...turn, notice: 'Stopped because the run reported the same error.' }));
            break;
          }
          seenFailures.add(signature);
        }
        id = ++nextId.current;
        const prompt = attempt ? (allowRun ? 'Fix the failing run and run the code again.' : 'Fix the failing run without running it.') : command;
        const badge = attempt ? `Fix attempt ${attempt}/2` : undefined;
        const user: Turn = { id: ++nextId.current, role: 'user', text: prompt };
        setTurns(previous => [...previous.slice(-98), user, { id, role: 'assistant', text: '', attemptBadge: badge }]);
        const snapshot = { effects: controller, version: model.getVersionId() };
        if (code.length > 24_576) throw new Error('The editor assistant supports up to 24,576 characters of code.');
        if (!attempt && selection && (selection.snapshot.effects !== controller || selection.snapshot.version !== snapshot.version)) {
          throw new Error('The selected code changed. Select the lines again.');
        }
        const result = await streamEditorAgent({
          prompt, code, language: source.language, consoleOutput: (attempt ? failure?.output : source.consoleOutput)?.slice(-8192),
          consoleError: (attempt ? failure?.error : source.consoleError)?.slice(-8192),
          pendingInputPrompt: attempt ? undefined : source.pendingInputPrompt?.slice(0, 1024),
          history: history.slice(-8), trackedMarkers: controller.trackedMarkers.slice(0, 40), singleAttempt: true,
          selection: attempt ? undefined : selection?.range,
          fileName: source.fileName?.slice(0, 80), problem: source.problem, testResults: attempt ? undefined : source.testResults,
          assistMode: source.assistMode,
        }, signal, delta => updateTurn(id, turn => ({ ...turn, text: turn.text + delta })));
        signal.throwIfAborted();
        updateTurn(id, turn => ({ ...turn, text: result.summary, masked: result.maskedSecrets.length > 0 }));
        history.push({ role: 'user', text: prompt.slice(0, 4096) }, { role: 'assistant', text: result.summary.slice(0, 4096) });
        const proposed = result.status === 'ok' ? result.actions[0] : undefined;
        const action: EditorAgentAction | undefined = attempt
          ? proposed?.type === 'rewrite' ? { ...proposed, autoRun: allowRun, stdin } : undefined
          : proposed;
        if (!attempt && action?.type === 'rewrite') {
          allowRun = action.autoRun === true;
          stdin = allowRun ? action.stdin : undefined;
        }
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
        const outcome = action && await applyAction(action, snapshot, source.revision, id, signal, false).catch((error): ExecutionResult => ({
          ok: false, message: error instanceof Error ? error.message : 'The editor could not apply the action.',
        }));
        if (outcome && !outcome.ok && !signal.aborted) updateTurn(id, turn => ({ ...turn, notice: outcome.message }));
        else if (outcome?.ok) updateTurn(id, turn => ({ ...turn, badge: turn.badge || outcome.message }));
        signal.throwIfAborted();
        failure = outcome?.failure;
        if (!allowRun || !failure || (!failure.error?.trim() && !failure.output?.trim()) || attempt === 2) break;
        // Let the host publish the latest run and its revision before taking another snapshot.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (effects.current !== controller || contextRef.current.language !== source.language) break;
      }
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
    canFix: Boolean(context.failedRun && !busy && available && !context.running),
    fixFailingRun: () => {
      const failure = contextRef.current.failedRun;
      if (failure) return submit('Fix the failing run', failure);
    },
    pendingEdit, decideReview, handleReviewKey, alwaysReview, language: context.language, quickDraft,
    setAlwaysReview: (value: boolean) => {
      setAlwaysReview(value);
      try { localStorage.setItem(REVIEW_KEY, String(value)); } catch { /* session preference still works */ }
    },
    canStop: busy && !pendingEdit,
    ready: Boolean(effects.current) && !context.running,
    hasMarkers: Boolean(effects.current?.trackedMarkers.length),
    canRevert: effects.current?.canRevert ?? false,
    newChat: () => { stop(); setTurns([]); selected.current = undefined; setQuickDraft(undefined); },
    clear: () => { if (!active.current) effects.current?.clear(); },
    getRunVerification,
    completeRun: (code: string, lang: string, clearDebug: boolean, verification?: Verification) => {
      if (contextRef.current.language !== lang || effects.current?.model.getValue() !== code) return code;
      if (clearDebug && verification && verification === getRunVerification() && !verification.verified) {
        recordEditorAiOutcome('verifiedRun');
        verification.verified = true;
      }
      effects.current.completeRun(clearDebug, verification?.keepRevert);
      return effects.current.model.getValue();
    },
    revert: () => { if (!active.current) effects.current?.revert(); },
  };
}

export type EditorAgentControls = ReturnType<typeof useEditorAgent>;
