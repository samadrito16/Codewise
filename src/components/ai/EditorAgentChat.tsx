import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Mic, MicOff, Plus, Square } from 'lucide-react';
import { useAi } from '../../context/AiContext';
import type { EditorAgentControls } from '../../hooks/useEditorAgent';
import { useVoiceDictation } from '../../hooks/useVoiceDictation';
import { AiCloseButton, AiMaskedNotice, AiThinkingIndicator } from './AiUiPrimitives';
import { AiMarkdown } from './AiMarkdown';
import { DiffEditor } from '@monaco-editor/react';
import { useApp } from '../../context/AppContext';
import { getEditorThemeName, registerCodewiseEditorThemes } from '../../lib/monacoTheme';

export function EditorAgentChat({ agent, title, onClose }: {
  agent: EditorAgentControls;
  title: string;
  onClose?: () => void;
}) {
  const { status, statusError, refreshStatus } = useAi();
  const { palette, theme } = useApp();
  const [draft, setDraft] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const canSend = agent.available && agent.ready && !agent.busy;
  const voice = useVoiceDictation({ onTranscript: setDraft });

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);
  useEffect(() => {
    if (!agent.quickDraft) return;
    setDraft(agent.quickDraft.prompt);
    composer.current?.focus();
  }, [agent.quickDraft]);
  useEffect(() => {
    if (followTail.current && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [agent.turns, agent.busy]);

  function submit(text: string) {
    if (!text.trim() || !canSend) return;
    voice.stop();
    setDraft('');
    followTail.current = true;
    void agent.submit(text);
  }

  function newChat() {
    voice.stop();
    voice.clearError();
    setDraft('');
    followTail.current = true;
    agent.newChat();
    composer.current?.focus();
  }

  return (
    <section aria-label={title} className="flex h-full min-h-0 select-text flex-col"
      onKeyDown={event => { agent.handleReviewKey(event.nativeEvent); }}>
      <header className="apple-sheet-chrome flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ca-border)] px-4 py-3">
        <h2 className="min-w-0 truncate text-sm font-medium text-primary">{title}</h2>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={newChat} className="ai-action-chip" aria-label="New chat" title="New chat">
            <Plus size={15} aria-hidden="true" />
          </button>
          {onClose && <AiCloseButton onClick={onClose} label="Close AI Assistant" />}
        </div>
      </header>

      <div ref={thread} role="log" aria-label="Editor assistant conversation"
        onScroll={() => {
          const body = thread.current;
          if (body) followTail.current = body.scrollHeight - body.scrollTop - body.clientHeight < 64;
        }}
        className="flex-1 min-h-0 space-y-3 overflow-y-auto p-4" data-lenis-prevent>
        {statusError && (
          <p className="text-xs text-muted">{statusError}{' '}
            <button type="button" className="themed-link underline" onClick={() => void refreshStatus()}>Retry</button>
          </p>
        )}
        {status && !agent.available && <p className="text-xs text-muted">Editor AI is unavailable for this account right now.</p>}
        {agent.turns.map((turn, index) => turn.role === 'user' ? (
          <div key={turn.id} className="ml-8 whitespace-pre-wrap break-words rounded-xl bg-[var(--ca-surface-muted)] px-3 py-2 text-sm text-primary">
            {turn.text}
          </div>
        ) : (
          <div key={turn.id} className="mr-3 space-y-2 rounded-xl border border-[var(--ca-border)] px-3 py-2">
            {turn.live && <p className="text-xs font-medium text-muted">Live Coach</p>}
            {turn.attemptBadge && <span className="ai-action-chip">{turn.attemptBadge}</span>}
            {turn.text && <AiMarkdown text={turn.text} />}
            {!turn.text && !turn.badge && !turn.notice && agent.busy && index === agent.turns.length - 1
              && <AiThinkingIndicator state="working" label="Working on your request…" />}
            {turn.masked && <AiMaskedNotice />}
            {turn.notice && <p className="text-xs text-muted">{turn.notice}</p>}
            {(turn.badge || (turn.verify && agent.canVerify(turn.verify))) && <div className="flex flex-wrap gap-1.5">
              {turn.badge && <span className="ai-action-chip">{turn.badge}</span>}
              {turn.verify && agent.canVerify(turn.verify) && <button type="button" className="ai-action-chip themed-link"
                onClick={() => void agent.verify(turn)}>Run to verify</button>}
            </div>}
          </div>
        ))}
        {agent.pendingEdit && (
          <section aria-label="Review AI edit" className="space-y-2">
            <h3 className="text-sm font-medium">{agent.pendingEdit.badge}</h3>
            {agent.pendingEdit.edits.map(edit => (
              <div key={edit.startLine} className="space-y-1">
                <p className="text-xs">Lines {edit.startLine}–{edit.endLine} · {edit.explanation}</p>
                <DiffEditor height={Math.min(300, 70 + 20 * Math.max(edit.oldText.split('\n').length, edit.newText.split('\n').length))}
                  original={edit.oldText} modified={edit.newText} language={agent.language}
                  theme={getEditorThemeName(palette, theme)} beforeMount={registerCodewiseEditorThemes}
                  options={{ readOnly: true, originalEditable: false, renderSideBySide: false, wordWrap: 'on',
                    minimap: { enabled: false }, scrollBeyondLastLine: false }} />
                {edit.lineNotes?.map((note, index) => <p key={index} className="text-xs text-muted">
                  Replacement line {note.lineNumber} · {note.comment}
                </p>)}
              </div>
            ))}
            <button type="button" className="ai-action-chip" onClick={() => agent.decideReview(true)}>
              {agent.pendingEdit.autoRun ? 'Accept and run' : 'Accept'} (Ctrl/⌘+Enter)
            </button>{' '}
            <button type="button" className="ai-action-chip" onClick={() => agent.decideReview(false)}>Reject (Esc)</button>
          </section>
        )}
      </div>

      <form className="shrink-0 space-y-2 border-t border-[var(--ca-border)] p-3" onSubmit={event => {
        event.preventDefault();
        if (!voice.listening && !voice.processing) submit(draft);
      }}>
        {voice.error && <p role="status" className="text-xs text-rose-500">{voice.error}</p>}
        {agent.canFix && <button type="button" className="ai-action-chip" onClick={() => void agent.fixFailingRun()}>Fix failing run</button>}
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={agent.alwaysReview} onChange={event => agent.setAlwaysReview(event.target.checked)} />
          Always review AI edits (including focused edits)
        </label>
        <div className="ai-composer-box ai-composer-box--beam relative rounded-2xl border bg-[var(--ca-surface)] p-3 shadow-xs">
          <textarea ref={composer} rows={2} value={draft} maxLength={4096} aria-label="Ask the editor assistant"
            readOnly={voice.listening || voice.processing}
            placeholder={voice.listening ? 'Listening…' : voice.processing ? 'Transcribing…' : 'Ask about your code…'}
            className="ai-composer-textarea w-full resize-none bg-transparent pr-2 text-sm text-primary placeholder:text-muted focus:outline-none"
            onChange={event => {
              if (voice.error) voice.clearError();
              setDraft(event.target.value);
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!voice.listening && !voice.processing) submit(draft);
              }
            }} />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {voice.processing ? 'Transcribing…' : voice.listening ? 'Listening… click mic to stop' : 'Enter to send · Shift+Enter for new line'}
            </span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => void voice.toggle(draft)}
                disabled={!voice.isSupported || !canSend || voice.processing}
                aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop voice input' : 'Start voice input'}
                title={voice.isSupported ? 'Voice input' : 'Voice dictation is unavailable'}
                className={`apple-press inline-flex h-8 items-center justify-center rounded-full border px-2.5 transition-colors disabled:opacity-40 ${
                  voice.listening
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                    : 'border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-secondary hover:text-primary'
                }`}>
                {voice.listening ? <MicOff size={14} strokeWidth={1.75} /> : <Mic size={14} strokeWidth={1.75} />}
              </button>
              {agent.canStop ? (
                <button type="button" onClick={agent.stop}
                  className="apple-press inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 text-xs font-medium text-primary">
                  <Square size={10} className="fill-current" aria-hidden="true" /> Stop
                </button>
              ) : (
                <button type="submit" aria-label="Send command"
                  className="apple-press inline-flex h-8 w-8 items-center justify-center rounded-full transition-opacity disabled:opacity-35"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                  disabled={!canSend || !draft.trim() || voice.listening || voice.processing}>
                  <ArrowUp size={15} strokeWidth={2} />
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
