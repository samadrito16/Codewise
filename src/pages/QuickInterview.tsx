import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import HubHeader from '../components/ui/HubHeader';
import { apiRequest } from '../lib/api';

export const DEMO_OPENING_PROMPT =
  "Hi, I'm Priya Nair, Senior Software Engineer. We have about 5 minutes for a quick project walkthrough. Tell me about a project you built and what your role was.";

const TYPING_DELAY_MS = 750;
const MAX_ANSWER_LENGTH = 2000;

type PresenceState = 'listening' | 'thinking' | 'speaking';

interface TranscriptEntry {
  id: string;
  role: 'interviewer' | 'candidate';
  text: string;
}

interface AnswerResponse {
  say: string;
  action: string;
  done: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export default function QuickInterview() {
  const [searchParams] = useSearchParams();
  const initialSessionId = searchParams.get('sessionId')?.trim() || 'demo';

  const [sessionId, setSessionId] = useState(initialSessionId);
  const [started, setStarted] = useState(false);
  const [presence, setPresence] = useState<PresenceState>('listening');
  const [currentPrompt, setCurrentPrompt] = useState(DEMO_OPENING_PROMPT);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [done, setDone] = useState(false);
  const [endedEarly, setEndedEarly] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [repeatCount, setRepeatCount] = useState(0);
  const [error, setError] = useState('');

  const typingTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const sessionGenRef = useRef(0);

  const clearTypingTimer = () => {
    if (typingTimerRef.current !== null) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      sessionGenRef.current += 1;
      clearTypingTimer();
    };
  }, []);

  const effectiveSessionId = sessionId.trim() || 'demo';
  const trimmedDraft = draft.trim();
  const isBusy = submitting || isTyping;
  const isFinished = done || endedEarly;
  const isOverLimit = trimmedDraft.length > MAX_ANSWER_LENGTH || draft.length > MAX_ANSWER_LENGTH;
  const canSubmit = !isBusy && !isFinished && trimmedDraft.length >= 1 && !isOverLimit;

  const handleStart = () => {
    clearTypingTimer();
    sessionGenRef.current += 1;
    inFlightRef.current = false;
    setSessionId(effectiveSessionId);
    setCurrentPrompt(DEMO_OPENING_PROMPT);
    setTranscript([{ id: 'opening-0', role: 'interviewer', text: DEMO_OPENING_PROMPT }]);
    setTranscriptOpen(false);
    setDraft('');
    setSubmitting(false);
    setIsTyping(false);
    setDone(false);
    setEndedEarly(false);
    setConfirmEndOpen(false);
    setPaused(false);
    setRepeatCount(0);
    setError('');
    setPresence('listening');
    setStarted(true);
  };

  const handleResetToLobby = () => {
    clearTypingTimer();
    sessionGenRef.current += 1;
    inFlightRef.current = false;
    setStarted(false);
    setSubmitting(false);
    setIsTyping(false);
    setDone(false);
    setEndedEarly(false);
    setConfirmEndOpen(false);
    setPaused(false);
    setRepeatCount(0);
    setError('');
    setDraft('');
    setTranscript([]);
    setTranscriptOpen(false);
    setPresence('listening');
  };

  const handleRepeatQuestion = () => {
    setRepeatCount((prev) => prev + 1);
  };

  const handleConfirmEndEarly = () => {
    clearTypingTimer();
    sessionGenRef.current += 1;
    inFlightRef.current = false;
    setSubmitting(false);
    setIsTyping(false);
    setConfirmEndOpen(false);
    setEndedEarly(true);
    setPaused(false);
    setPresence('listening');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (inFlightRef.current || !canSubmit) return;

    const answerText = trimmedDraft;
    const activeGen = sessionGenRef.current;

    inFlightRef.current = true;
    setSubmitting(true);
    setError('');
    setPaused(false);
    setPresence('thinking');

    try {
      const response = await apiRequest<AnswerResponse>(
        `/interview/${encodeURIComponent(effectiveSessionId)}/answer`,
        {
          method: 'POST',
          body: JSON.stringify({ text: answerText }),
        },
      );

      if (sessionGenRef.current !== activeGen) {
        return;
      }

      const candidateEntry: TranscriptEntry = {
        id: `candidate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'candidate',
        text: answerText,
      };
      const interviewerEntry: TranscriptEntry = {
        id: `interviewer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'interviewer',
        text: response.say,
      };

      setTranscript((prev) => [...prev, candidateEntry]);
      setDraft('');
      setSubmitting(false);

      const revealReply = () => {
        if (sessionGenRef.current !== activeGen) return;
        setCurrentPrompt(response.say);
        setTranscript((prev) => [...prev, interviewerEntry]);
        setDone(Boolean(response.done));
        setIsTyping(false);
        setPresence('listening');
        inFlightRef.current = false;
      };

      if (prefersReducedMotion()) {
        revealReply();
      } else {
        setIsTyping(true);
        setPresence('speaking');
        clearTypingTimer();
        typingTimerRef.current = window.setTimeout(() => {
          typingTimerRef.current = null;
          revealReply();
        }, TYPING_DELAY_MS);
      }
    } catch (caught) {
      if (sessionGenRef.current !== activeGen) {
        return;
      }
      inFlightRef.current = false;
      setSubmitting(false);
      setIsTyping(false);
      setPresence('listening');
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Please try again.');
    }
  };

  const presenceLabel =
    presence === 'thinking'
      ? 'Thinking'
      : presence === 'speaking'
      ? 'Speaking'
      : 'Listening';

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <HubHeader
        kicker="Quick Practice"
        title="5-minute text interview"
        description="Take a breath. There's no wrong way to start."
      />

      {!started ? (
        <section aria-label="Interview lobby" className="space-y-5">
          {/* Interviewer Card */}
          <div className="panel-card p-5 sm:p-6 space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3.5">
                <div
                  aria-hidden="true"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-sm font-semibold text-primary"
                >
                  PN
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-primary">
                    Priya Nair · Senior Software Engineer
                  </h2>
                  <p className="text-sm text-secondary">Warm, structured</p>
                </div>
              </div>

              <div className="inline-flex items-center gap-2 self-start rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-1.5 text-xs font-medium text-secondary">
                <span>Pressure</span>
                <span className="flex items-center gap-1" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((step) => (
                    <span
                      key={step}
                      className={`h-1.5 w-2.5 rounded-full ${
                        step <= 2 ? 'bg-[var(--ca-accent-solid)]' : 'bg-[var(--ca-border-strong)]'
                      }`}
                    />
                  ))}
                </span>
                <span className="font-mono text-primary">2/5</span>
              </div>
            </div>

            {/* What to expect */}
            <div className="border-t border-[var(--ca-border)] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                What to expect
              </h3>
              <ul className="mt-3 grid gap-2.5 sm:grid-cols-3">
                <li className="flex items-center gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2.5 text-xs font-medium text-primary">
                  <Clock size={15} className="shrink-0 text-secondary" />
                  <span>5-minute quick practice</span>
                </li>
                <li className="flex items-center gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2.5 text-xs font-medium text-primary">
                  <MessageSquare size={15} className="shrink-0 text-secondary" />
                  <span>up to 5 questions</span>
                </li>
                <li className="flex items-center gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2.5 text-xs font-medium text-primary">
                  <Sparkles size={15} className="shrink-0 text-secondary" />
                  <span>Coach mode · hints allowed</span>
                </li>
              </ul>
            </div>

            {/* Session ID */}
            <div className="border-t border-[var(--ca-border)] pt-4">
              <label htmlFor="quick-session-id" className="form-label">
                Session ID
              </label>
              <input
                id="quick-session-id"
                type="text"
                value={sessionId}
                onChange={(event) => setSessionId(event.target.value)}
                placeholder="demo"
                className="form-input max-w-xs font-mono text-xs"
              />
              <p className="mt-1.5 text-xs text-muted">
                Defaults to the built-in <span className="font-mono text-secondary">demo</span> session. No account required.
              </p>
            </div>

            {/* Reassurance + Start */}
            <div className="flex flex-col gap-3 border-t border-[var(--ca-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-secondary">
                This is practice. Nothing is judged until the end.
              </p>
              <button
                type="button"
                onClick={handleStart}
                className="btn-primary shrink-0"
              >
                <Play size={15} />
                <span>Start 5-minute interview</span>
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section aria-label="Interview room" className="space-y-4">
          {/* Top room bar: Interviewer + Presence */}
          <div className="panel-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ca-border)] pb-3.5">
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-xs font-semibold text-primary"
                >
                  PN
                </div>
                <div>
                  <div className="text-sm font-semibold text-primary">
                    Priya Nair · Senior Software Engineer
                  </div>
                  <div className="text-xs text-muted">
                    Coach mode · Session <span className="font-mono">{effectiveSessionId}</span>
                  </div>
                </div>
              </div>

              <div
                role="status"
                aria-live="polite"
                data-presence={presence}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-1 text-xs font-medium text-primary"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    presence === 'thinking'
                      ? 'bg-amber-500 motion-safe:animate-pulse'
                      : presence === 'speaking'
                      ? 'bg-sky-500 motion-safe:animate-pulse'
                      : 'bg-emerald-500'
                  }`}
                />
                <span>{presenceLabel}</span>
              </div>
            </div>

            {/* Active Interviewer Prompt */}
            <div
              className={`rounded-xl border p-4 transition-colors ${
                repeatCount > 0
                  ? 'border-[var(--ca-accent-solid)] bg-[var(--ca-surface-muted)]'
                  : 'border-[var(--ca-border)] bg-[var(--ca-surface-muted)]'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-muted">
                <span>Priya Nair</span>
                {repeatCount > 0 && (
                  <span role="status" aria-live="polite" className="text-primary">
                    Repeated ({repeatCount})
                  </span>
                )}
              </div>

              {isTyping ? (
                <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-secondary">
                  <Loader2 size={15} className="motion-safe:animate-spin" />
                  <span>Priya is typing…</span>
                </div>
              ) : (
                <p className="text-sm leading-relaxed text-primary">{currentPrompt}</p>
              )}
            </div>

            {/* Calm Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPaused((prev) => !prev)}
                disabled={isFinished}
                className="btn-secondary text-xs disabled:opacity-50"
              >
                <Pause size={14} />
                <span>I need a moment</span>
              </button>

              <button
                type="button"
                onClick={handleRepeatQuestion}
                disabled={isTyping}
                className="btn-secondary text-xs disabled:opacity-50"
              >
                <Volume2 size={14} />
                <span>Repeat the question</span>
              </button>

              {!isFinished && (
                <button
                  type="button"
                  onClick={() => setConfirmEndOpen(true)}
                  className="btn-ghost ml-auto text-xs text-secondary"
                >
                  End early
                </button>
              )}
            </div>

            {/* Pause Banner */}
            {paused && !isFinished && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-3 text-xs text-secondary"
              >
                <span>Take your time. Coach mode is paused — continue whenever you&apos;re ready.</span>
                <button
                  type="button"
                  onClick={() => setPaused(false)}
                  className="btn-secondary py-1 px-2.5 text-xs"
                >
                  Resume
                </button>
              </div>
            )}

            {/* End Early Confirmation */}
            {confirmEndOpen && !isFinished && (
              <div
                role="alertdialog"
                aria-label="Confirm ending early"
                className="flex flex-col gap-3 rounded-xl border border-[var(--ca-border-strong)] bg-[var(--ca-surface-muted)] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-xs text-secondary">
                  End this practice session early? Your local transcript stays visible so you can review your answers.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmEndOpen(false)}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    Keep practicing
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmEndEarly}
                    className="btn-primary py-1.5 px-3 text-xs"
                  >
                    Confirm end early
                  </button>
                </div>
              </div>
            )}

            {/* Completion State */}
            {isFinished && (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-500" />
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold text-primary">
                      {endedEarly ? 'Session ended early' : 'Practice complete'}
                    </div>
                    <p className="text-xs text-secondary">
                      {endedEarly
                        ? 'You can review your transcript below or start a fresh practice round.'
                        : 'Great work completing this walkthrough. Review your transcript below or practice again.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleResetToLobby}
                  className="btn-secondary shrink-0 text-xs"
                >
                  <RotateCcw size={14} />
                  <span>Back to lobby</span>
                </button>
              </div>
            )}

            {/* Error Banner */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-500 dark:text-rose-400"
              >
                <AlertCircle size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Answer Composer */}
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3 pt-1">
              <div className="flex items-center justify-between">
                <label htmlFor="quick-answer-input" className="form-label">
                  Your answer
                </label>
                <span className={`font-mono text-xs ${isOverLimit ? 'text-rose-500' : 'text-muted'}`}>
                  {draft.length} / {MAX_ANSWER_LENGTH}
                </span>
              </div>

              <textarea
                id="quick-answer-input"
                rows={4}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                disabled={isFinished}
                placeholder={
                  isFinished
                    ? 'This practice session has ended.'
                    : 'Walk Priya through what you built, your role, and one concrete trade-off…'
                }
                className="form-input mt-0 resize-y disabled:opacity-60"
              />

              {isOverLimit && (
                <p className="text-xs text-rose-500">
                  Please keep your answer within {MAX_ANSWER_LENGTH} characters.
                </p>
              )}

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted">
                  {submitting
                    ? 'Sending your answer…'
                    : isTyping
                    ? 'Waiting for Priya to finish replying…'
                    : '1–2000 characters'}
                </span>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="btn-primary"
                >
                  {submitting ? (
                    <>
                      <Loader2 size={15} className="motion-safe:animate-spin" />
                      <span>Thinking…</span>
                    </>
                  ) : (
                    <>
                      <Send size={15} />
                      <span>Send answer</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Collapsible Transcript Drawer (collapsed by default) */}
          <div className="panel-card overflow-hidden">
            <button
              type="button"
              aria-expanded={transcriptOpen}
              aria-controls="quick-interview-transcript"
              onClick={() => setTranscriptOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left text-sm font-medium text-primary hover:bg-[var(--ca-surface-muted)] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <MessageSquare size={15} className="text-secondary" />
                <span>Transcript</span>
                <span className="tag-pill">{transcript.length}</span>
              </span>
              {transcriptOpen ? (
                <ChevronUp size={16} className="text-muted" />
              ) : (
                <ChevronDown size={16} className="text-muted" />
              )}
            </button>

            {transcriptOpen && (
              <div
                id="quick-interview-transcript"
                className="space-y-3 border-t border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-4"
              >
                {transcript.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] px-3.5 py-2.5 ${
                      entry.role === 'candidate' ? 'ml-6' : 'mr-6'
                    }`}
                  >
                    <div className="mb-1 text-[11px] font-medium text-muted">
                      {entry.role === 'interviewer' ? 'Priya Nair' : 'You'}
                    </div>
                    <p className="text-sm leading-relaxed text-primary">{entry.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Trust & Honesty Footer (always visible) */}
      <footer
        aria-label="Practice fairness and transparency"
        className="flex flex-col gap-1.5 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] px-4 py-3 text-xs text-muted sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="inline-flex items-center gap-2 text-secondary">
          <ShieldCheck size={14} className="shrink-0" />
          <span>AI interviewer, for practice. Scores are estimates.</span>
        </div>
        <span>We score what you say, not your accent or grammar.</span>
      </footer>
    </div>
  );
}
