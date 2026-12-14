import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, GitCompare, MessageSquare, Mic, MicOff, Square } from 'lucide-react';
import { useAi } from '../../context/AiContext';
import { useVoiceDictation } from '../../hooks/useVoiceDictation';
import type { EditorAgentControls } from '../../hooks/useEditorAgent';
import { streamCoach, type CoachRequest, type CoachResult } from '../../services/aiService';
import ConfirmDialog from '../ui/ConfirmDialog';
import { AiMarkdown } from './AiMarkdown';
import { EditorAgentChat } from './EditorAgentChat';
import {
  AiCloseButton,
  AiHeaderIcon,
  AiMaskedNotice,
  AiStreamingBadge,
  AiThinkingIndicator,
} from './AiUiPrimitives';

type Scope =
  | { roundId: string }
  | { assessmentId: string; completionReceipt: string }
  | { contestId: string; problemId?: string };

type Props = {
  title: string;
  actions: Array<{ label: string; prompt: string; patch?: boolean }>;
  code?: string;
  language?: string;
  logs?: string;
  onApply?: (code: string) => void;
  onClose?: () => void;
  editorAgent?: EditorAgentControls;
} & (
  | { mode: 'editor'; scope?: never }
  | { mode: 'debrief'; scope: Scope }
);

export function FocusedAiCoach(props: Props) {
  const { isProctoredRoute } = useAi();
  if (isProctoredRoute && props.mode !== 'debrief') return null;
  if (props.mode === 'editor' && props.editorAgent) return <EditorAgentChat {...props} agent={props.editorAgent} />;
  return <CoachRequestPanel {...props} />;
}

export function AiCoachDisclosure({ label, ...props }: Props & { label: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)]/60 p-3"
      onToggle={event => setOpened(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-xs font-semibold themed-link select-none">{label}</summary>
      {opened && (
        <div className="ca-disclosure-body mt-3 pt-3 border-t border-[var(--ca-border)]">
          <FocusedAiCoach {...props} />
        </div>
      )}
    </details>
  );
}

function CoachRequestPanel({ mode, scope, title, actions, code, language, logs, onApply, onClose }: Props) {
  const { canUseMode, refreshStatus, status, statusError } = useAi();
  const scorecard = mode === 'debrief' ? true : undefined;
  const [response, setResponse] = useState<CoachResult>();
  const [activeActionLabel, setActiveActionLabel] = useState<string>('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [source, setSource] = useState<{ code?: string; language?: string }>();
  const [promptInput, setPromptInput] = useState('');
  const request = useRef<AbortController>();
  const previousQuestions = useRef<{ role: 'user'; content: string }[]>([]);
  const voice = useVoiceDictation({ onTranscript: (transcript) => setPromptInput(transcript) });
  const scopeKey = JSON.stringify([mode, scope]);
  useEffect(() => { previousQuestions.current = []; }, [scopeKey]);

  useEffect(() => { void refreshStatus(scorecard); }, [refreshStatus, scorecard]);
  useEffect(() => () => request.current?.abort(), []);

  async function ask(action: Props['actions'][number], typed = false) {
    if (request.current || !canUseMode(mode, scorecard)) return;
    voice.stop();
    voice.clearError();
    if (action.patch && (!code?.trim() || code.length > 24_576)) {
      setError('A diff requires a nonempty editor with at most 24,576 characters.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setActiveActionLabel(action.label);
    setBusy(true);
    setDraft('');
    setError('');
    setResponse(undefined);
    setSource({ code, language });
    const input: CoachRequest = {
      ...scope, prompt: action.prompt, language, code: code?.slice(0, 24_576),
      logs: logs && logs.length > 8_192 ? logs.slice(0, 3000) + '\n…\n' + logs.slice(-5000) : logs,
      studioTask: action.patch ? 'patch' : undefined,
      history: typed ? previousQuestions.current : undefined,
    };
    try {
      const result = await streamCoach(mode, input, controller.signal, chunk => {
        if (!controller.signal.aborted) setDraft(value => value + chunk);
      });
      if (!controller.signal.aborted) {
        setResponse(result);
        if (typed && previousQuestions.current === input.history) {
          previousQuestions.current = [...previousQuestions.current.slice(-3), { role: 'user', content: action.prompt }];
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Coaching request failed.');
      setDraft('');
    } finally {
      request.current = undefined;
      setBusy(false);
      void refreshStatus(scorecard);
    }
  }

  function handlePromptSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = promptInput.trim();
      if (!trimmed || busy || voice.listening || voice.processing || !canUseMode(mode, scorecard)) return;
    setPromptInput('');
      void ask({ label: trimmed.length > 48 ? `${trimmed.slice(0, 45)}…` : trimmed, prompt: trimmed }, true);
  }

  const edit = onApply && response?.suggestedEdits?.[0];
  const canApply = Boolean(edit && source?.code === code && source?.language === language && code?.includes(edit.oldText));
  const docked = Boolean(onClose);
  const hasOutput = Boolean(response?.text || draft || error || (busy && !draft));

  return (
    <section
      aria-label={title}
      aria-busy={busy}
      className={docked ? 'flex h-full min-h-0 flex-col' : 'space-y-3'}
    >
      <header
        className={
          docked
            ? 'apple-sheet-chrome sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--ca-border)] px-4 py-3'
            : 'flex flex-wrap items-center justify-between gap-2'
        }
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {docked ? (
            <AiHeaderIcon>
              <MessageSquare size={16} strokeWidth={1.5} />
            </AiHeaderIcon>
          ) : (
            <MessageSquare size={16} strokeWidth={1.5} className="shrink-0 text-muted" />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium tracking-tight text-primary">{title}</h2>
            {docked && language && (
              <p className="truncate text-xs font-medium text-muted capitalize">{language} workspace</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onClose && <AiCloseButton onClick={onClose} label="Close AI Assistant" />}
        </div>
      </header>

      <div className={docked ? 'flex-1 min-h-0 overflow-y-auto p-4 space-y-4' : 'space-y-3'}>
        {statusError && (
          <p className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2 text-xs text-muted">
            {statusError}{' '}
            <button type="button" className="themed-link underline" onClick={() => void refreshStatus(scorecard)}>
              Retry
            </button>
          </p>
        )}
        {status && !canUseMode(mode, scorecard) && (
          <p className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2 text-xs text-muted">
            Live coaching is unavailable for this action.
          </p>
        )}

        {(!docked || !hasOutput) && (
          <div className="space-y-2">
            {docked && (
              <p className="text-xs font-medium text-muted">Quick actions</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {actions.map(action => {
                const isSelected = activeActionLabel === action.label && (busy || Boolean(response?.text || draft));
                return (
                  <button
                    key={action.label}
                    type="button"
                    disabled={busy || !canUseMode(mode, scorecard)}
                    onClick={() => void ask(action)}
                    className={`ai-action-chip ${
                      isSelected ? 'border-[var(--ca-accent-solid)] bg-[var(--ca-surface)] shadow-xs' : ''
                    }`}
                  >
                    {action.patch && <GitCompare size={12} strokeWidth={1.75} className="text-muted" />}
                    <span>{action.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {docked && !hasOutput && (
          <div
            className="rounded-2xl border p-4 text-xs leading-relaxed text-secondary"
            style={{
              borderColor: 'var(--ca-border)',
              background: 'color-mix(in srgb, var(--ca-surface-muted) 65%, transparent)',
            }}
          >
            <p className="font-medium text-primary">Ready to inspect your {language || 'code'}</p>
            <p className="mt-1 text-muted">
              Choose an action above or ask a question below using text or voice.
            </p>
          </div>
        )}

        {busy && !draft && <AiThinkingIndicator state="solving" label="Analyzing code" />}

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/25 bg-rose-500/5 px-3 py-2.5 text-xs text-rose-500"
          >
            {error}
          </div>
        )}

        {(response?.text || draft) && (
          <article
            className="space-y-2.5 rounded-2xl border p-4 shadow-xs"
            style={{
              borderColor: 'var(--ca-border)',
              background: 'color-mix(in srgb, var(--ca-surface-muted) 55%, var(--ca-surface))',
            }}
          >
            {activeActionLabel && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ca-border)] pb-2">
                <span className="text-xs font-medium tracking-tight text-primary">
                  {activeActionLabel}
                </span>
                {busy && draft && !response && <AiStreamingBadge />}
              </div>
            )}
            <AiMarkdown text={response?.text ?? draft} />
            {Boolean(response?.maskedSecrets.length) && <AiMaskedNotice />}
            {edit && (
              <div className="pt-1">
                <button
                  type="button"
                  className="apple-press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                  onClick={() => setPreview(true)}
                >
                  <GitCompare size={13} strokeWidth={1.75} />
                  <span>Preview suggested diff</span>
                </button>
              </div>
            )}
          </article>
        )}
      </div>

      <form
        onSubmit={handlePromptSubmit}
        className={docked ? 'border-t border-[var(--ca-border)] p-3 bg-[var(--ca-surface)]' : 'pt-1'}
      >
        <div
          className="rounded-xl border px-3 py-2 transition-colors focus-within:border-[var(--ca-accent-solid)]"
          style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
        >
          <textarea
            rows={2}
            value={promptInput}
            onChange={e => setPromptInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handlePromptSubmit(e as unknown as FormEvent);
              }
            }}
            placeholder={voice.processing ? 'Transcribing…' : voice.listening ? 'Listening… speak your question' : 'Ask about your code…'}
            readOnly={voice.listening || voice.processing}
            disabled={busy || !canUseMode(mode, scorecard)}
            className="w-full resize-none bg-transparent text-xs text-primary placeholder:text-muted focus:outline-none disabled:opacity-50"
          />
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {voice.error ? (
                <span className="text-rose-500">{voice.error}</span>
              ) : (
                'Enter to send · Shift+Enter for new line'
              )}
            </span>
            <div className="flex items-center gap-1.5">
              {voice.isSupported && (
                <button
                  type="button"
                  onClick={() => voice.toggle(promptInput)}
                  disabled={busy || voice.processing || !canUseMode(mode, scorecard)}
                  aria-label={voice.listening ? 'Stop voice input' : 'Start voice input'}
                  aria-pressed={voice.listening}
                  title={voice.listening ? 'Stop voice input' : 'Voice input'}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                    voice.listening
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                      : 'border-[var(--ca-border)] bg-[var(--ca-surface)] text-muted hover:text-primary'
                  }`}
                >
                  {voice.listening ? <MicOff size={13} strokeWidth={1.5} /> : <Mic size={13} strokeWidth={1.5} />}
                </button>
              )}
              {busy ? (
                <button
                  type="button"
                  onClick={() => request.current?.abort()}
                  aria-label="Stop generating"
                  title="Stop"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500 transition-colors hover:bg-rose-500/20"
                >
                  <Square size={12} className="fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!promptInput.trim() || voice.listening || voice.processing || !canUseMode(mode, scorecard)}
                  aria-label="Send question"
                  className="flex h-7 w-7 items-center justify-center rounded-lg transition-opacity disabled:opacity-40"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                >
                  <ArrowUp size={14} strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={preview}
        title="Review suggested edit"
        confirmLabel={canApply ? 'Apply edit' : 'Close'}
        description={canApply && edit ? (
          <div className="space-y-2">
            <p>Run your code to check this suggestion.</p>
            <pre className="max-h-48 overflow-auto whitespace-pre rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-xs font-mono">
              {[
                ...edit.oldText.split('\n').map(line => '- ' + line),
                ...edit.newText.split('\n').map(line => '+ ' + line),
              ].join('\n')}
            </pre>
          </div>
        ) : 'The editor changed. Request a new diff for the current code.'}
        onCancel={() => setPreview(false)}
        onConfirm={() => {
          if (canApply && code && edit) onApply?.(code.replace(edit.oldText, () => edit.newText));
          setPreview(false);
        }}
      />
    </section>
  );
}
