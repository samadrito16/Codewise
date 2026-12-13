import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUp,
  ArrowUpRight,
  Mic,
  MicOff,
  Minus,
  Monitor,
  MonitorOff,
  PhoneOff,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ThinkingOrb } from 'thinking-orbs';
import { useAi } from '../../context/AiContext';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useSwipeSheet } from '../../hooks/useSwipeSheet';
import { AiCloseButton, AiCreditsPill, AiHeaderIcon, AiWaveformMeter } from './AiUiPrimitives';
import { AiWorkspaceSwitcher } from './AiWorkspaceSwitcher';
import { LIVE_COACH_REASONING_LEVELS, ReasoningEffortSlider } from './ReasoningEffortSlider';
import type { ReasoningEffort } from '../../services/aiService';

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export function LiveCoachPanel() {
  const { liveCoach, drawerAvailable } = useAi();
  if (drawerAvailable) return null;
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {liveCoach.open && <LiveDialog key="live-coach-standalone-dialog" />}
      </AnimatePresence>
    </MotionConfig>
  );
}

function LiveDialog() {
  const { liveCoach: live } = useAi();
  const dialog = useRef<HTMLDialogElement>(null);
  const connecting = live.phase === 'connecting';

  function dismiss() {
    if (connecting) live.stop();
    live.collapse();
  }

  const { dragHandlers, sheetStyle } = useSwipeSheet(dismiss);

  useEffect(() => {
    const target = dialog.current;
    const focused = document.activeElement;
    target?.showModal();
    return () => {
      target?.close();
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    };
  }, []);

  return (
    <motion.dialog
      ref={dialog}
      aria-labelledby="live-coach-title"
      data-swipe-sheet="true"
      style={sheetStyle.transform ? sheetStyle : undefined}
      initial={{ opacity: 0, x: 28, scale: 0.985 }}
      animate={{ opacity: 1, x: 0, scale: 1, transition: { duration: 0.28, ease: EASE_OUT } }}
      exit={{ opacity: 0, x: 28, scale: 0.985, transition: { duration: 0.2, ease: EASE_OUT } }}
      className="apple-sheet-dialog apple-glass-sheet fixed inset-y-3 right-3 z-[60] m-0 ml-auto h-[calc(100dvh-24px)] max-h-none w-[calc(100vw-24px)] max-w-[29rem] overflow-hidden rounded-2xl p-0 text-primary"
      onCancel={event => {
        event.preventDefault();
        dismiss();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <LiveCoachContent dragHandlers={dragHandlers} onDismiss={dismiss} />
    </motion.dialog>
  );
}

export function LiveCoachContent({
  dragHandlers,
  onDismiss,
  hideHeader = false,
}: {
  dragHandlers: ReturnType<typeof useSwipeSheet>['dragHandlers'];
  onDismiss: () => void;
  hideHeader?: boolean;
}) {
  const { liveCoach: live, status, drawerAvailable, openDrawer } = useAi();
  const app = useApp();
  const [localEffort, setLocalEffort] = useState<ReasoningEffort>('medium');
  const { setLiveCoachDeeperReasoning } = app;
  const reasoningEffort = app.reasoningEffort ?? localEffort;
  const setReasoningEffort = app.setReasoningEffort ?? setLocalEffort;
  const isFreePlan = !status?.plan || status.plan === 'free';
  const deeperReasoningOn = !isFreePlan && Boolean(live.deeperReasoning);
  const { user } = useAuth();
  const preview = useRef<HTMLVideoElement>(null);
  const lastCaption = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [now, setNow] = useState(Date.now);
  const ready = live.phase === 'ready';
  const connecting = live.phase === 'connecting';
  const unavailable = status?.liveCoach?.enabled === false || (live.debrief && status?.disabledModes.debrief);
  const reasoningUnsupported = status?.liveCoach?.supportsDeeperReasoning === false;
  const seconds = live.expiresAt ? Math.max(0, Math.ceil((live.expiresAt - now) / 1000)) : undefined;
  const credits = live.billing?.creditsRemaining ?? status?.credits.remaining;
  const time = seconds === undefined ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  useEffect(() => {
    const element = preview.current;
    if (element) element.srcObject = live.screen ?? null;
    return () => { if (element) element.srcObject = null; };
  }, [live.screen]);

  useEffect(() => {
    if (!ready) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    lastCaption.current?.scrollIntoView({ block: 'nearest' });
  }, [live.captions]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const question = text.trim();
    if (question && live.sendText(question)) setText('');
  }

  return (
    <div className="flex h-full flex-col">
      {!hideHeader && (
        <header
          {...dragHandlers}
          className="apple-sheet-chrome sticky top-0 z-10 cursor-grab active:cursor-grabbing space-y-3 border-b border-[var(--ca-border)] px-5 py-4 touch-pan-y select-none"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <AiHeaderIcon active={ready}>
                {connecting ? (
                  <ThinkingOrb state="connecting" size={20} theme="auto" aria-hidden="true" />
                ) : (
                  <Mic size={17} strokeWidth={1.6} />
                )}
              </AiHeaderIcon>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 id="live-coach-title" className="truncate text-sm font-semibold tracking-tight text-primary">
                    {live.interview ? 'Live Interview' : live.debrief ? 'Live Debrief' : 'Live Coach'}
                  </h2>
                  {ready && <AiWaveformMeter active={!live.muted} label={live.interview ? 'Interview audio' : 'Live Coach audio'} />}
                </div>
                <p className="truncate text-xs text-muted">
                  {ready
                    ? `${live.interview ? 'Interview' : 'Live session'}${time ? ` · ${time} left` : ''}`
                    : connecting
                    ? 'Connecting audio session…'
                    : live.interview ? 'Resume-based technical and behavioral interview' : 'Voice and screen assistance'}
                </p>
              </div>
            </div>
            <AiCloseButton
              onClick={onDismiss}
              label={ready ? 'Minimize Live Coach' : 'Close Live Coach'}
            >
              {ready ? <Minus size={15} strokeWidth={1.75} /> : <X size={15} strokeWidth={1.75} />}
            </AiCloseButton>
          </div>

          {drawerAvailable && !live.debrief && !live.interview && (
            <AiWorkspaceSwitcher mode="live" onChange={mode => {
              if (mode === 'live') return;
              if (live.phase !== 'idle') live.stop();
              live.collapse();
              openDrawer({ mode });
            }} />
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-xs text-secondary">
            <span
              className="inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium"
              style={{
                borderColor: 'var(--ca-border)',
                background: 'color-mix(in srgb, var(--ca-surface-muted) 80%, transparent)',
              }}
            >
              {live.billing?.currentRatePerMin === 2 ? 'Screen + Voice · 2 credits/min' : 'Voice · 1 credit/min'}
            </span>
            {credits !== undefined && <AiCreditsPill label={`${credits} credits left`} />}
            <Link
              className="apple-press inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium text-primary transition-colors hover:bg-[var(--ca-surface-muted)]"
              style={{ borderColor: 'var(--ca-border)' }}
              to="/settings#live-coach-voice"
              onClick={onDismiss}
            >
              <span>{live.voice} voice</span>
              <ArrowUpRight size={11} strokeWidth={1.75} className="text-muted" />
            </Link>
          </div>
        </header>
      )}

        {live.message && (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-[var(--ca-border)] bg-[var(--ca-surface-muted)]/70 px-5 py-2.5 text-xs text-secondary"
          >
            <ShieldAlert size={14} className="shrink-0 text-muted" />
            <span>{live.message}</span>
          </div>
        )}

        {ready ? (
          <>
            {live.thinking && (
              <div role="status" className="flex items-center gap-2 border-b border-[var(--ca-border)] px-5 py-2 text-xs text-secondary">
                <ThinkingOrb state="working" size={20} theme="auto" aria-hidden="true" className="shrink-0" />
                <span>Thinking through this…</span>
              </div>
            )}
            {live.screen && (
              <div className="flex items-center gap-3 border-b border-[var(--ca-border)] bg-[var(--ca-surface-muted)]/40 px-5 py-3 text-xs text-secondary">
                <video
                  ref={preview}
                  muted
                  playsInline
                  autoPlay
                  className="max-h-16 w-28 rounded-lg border border-[var(--ca-border)] bg-black/80 object-contain shadow-xs"
                />
                <div className="min-w-0">
                  <p className="font-medium text-primary">
                    {live.billing?.currentRatePerMin === 2 ? 'Screen sharing active' : 'Starting screen sharing…'}
                  </p>
                  <p className="text-xs text-muted">2 credits/min while screen is shared</p>
                </div>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm" role="log" aria-live="polite">
              {live.captions.length === 0 && (
                <div
                  className="rounded-2xl border p-5"
                  style={{
                    borderColor: 'var(--ca-border)',
                    background: 'color-mix(in srgb, var(--ca-surface-muted) 65%, transparent)',
                  }}
                >
                  <p className="text-sm font-semibold tracking-tight text-primary">Ready when you are</p>
                  <p className="mt-1 text-xs leading-relaxed text-secondary">
                    Speak naturally into your microphone or type a follow-up question below.
                  </p>
                </div>
              )}

              {live.captions.map((caption, index) => {
                const isUser = caption.role === 'user';
                return (
                  <motion.article
                    key={caption.id === undefined ? `${caption.timestamp}-${index}` : `speech-${caption.id}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: EASE_OUT }}
                    className={
                      isUser
                        ? 'ai-user-bubble ml-8 rounded-2xl rounded-br-md px-3 py-2.5 text-xs leading-relaxed shadow-xs'
                        : 'mr-4 space-y-1.5 rounded-2xl rounded-tl-md border p-4 text-xs leading-relaxed shadow-xs'
                    }
                    style={
                      isUser
                        ? undefined
                        : {
                            borderColor: 'var(--ca-border)',
                            background: 'color-mix(in srgb, var(--ca-surface-muted) 55%, var(--ca-surface))',
                          }
                    }
                  >
                    <div className="flex items-center justify-between gap-2 text-xs opacity-75">
                      <span className="font-semibold">{isUser ? 'You' : live.interview ? 'AI interviewer' : 'Codewise AI'}</span>
                      <time dateTime={new Date(caption.timestamp).toISOString()}>
                        {new Date(caption.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </time>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{caption.text}</p>
                  </motion.article>
                );
              })}
              <div ref={lastCaption} />
            </div>

            <div className="apple-sheet-chrome space-y-3 border-t border-[var(--ca-border)] px-5 py-4">
              <form
                onSubmit={submit}
                className="ai-composer-box flex items-center gap-2 rounded-2xl border bg-[var(--ca-surface)] p-1.5 pl-4 shadow-xs"
              >
                <input
                  value={text}
                  onChange={event => setText(event.target.value)}
                  maxLength={4096}
                  aria-label="Your question"
                  className="ai-composer-textarea min-w-0 flex-1 bg-transparent text-xs text-primary placeholder:text-muted focus:outline-none"
                  placeholder="Type a follow-up…"
                />
                <button
                  type="submit"
                  disabled={!text.trim()}
                  aria-label="Send question"
                  className="apple-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-opacity disabled:opacity-35"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                >
                  <ArrowUp size={14} strokeWidth={2} />
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`ai-action-chip ${live.muted ? 'border-rose-500/30 text-rose-500' : ''}`}
                  onClick={live.toggleMute}
                >
                  {live.muted ? <MicOff size={13} /> : <Mic size={13} />}
                  <span>{live.muted ? 'Unmute' : 'Mute'}</span>
                  <span
                    aria-hidden="true"
                    title="Microphone level"
                    className="ml-0.5 h-2 w-2 rounded-full bg-emerald-500 transition-opacity duration-75"
                    style={{ opacity: live.muted ? 0.15 : Math.min(1, 0.25 + live.micLevel * 9) }}
                  />
                </button>

                {!live.interview && (
                  <button
                    type="button"
                    className={`ai-action-chip ${live.screen ? 'border-[var(--ca-accent-solid)]' : ''}`}
                    onClick={() => void live.toggleScreen()}
                    disabled={live.screenPending}
                  >
                    {live.screen ? <MonitorOff size={13} /> : <Monitor size={13} />}
                    <span>{live.screen ? 'Stop sharing' : 'Share screen'}</span>
                  </button>
                )}

                {!live.interview && !live.debrief && live.sharePage && (
                  <button type="button" className="ai-action-chip" onClick={() => live.setSharePage(false)}>
                    Stop sharing page context
                  </button>
                )}

                <button
                  type="button"
                  className="ai-action-chip ml-auto border-rose-500/30 text-rose-500 hover:bg-rose-500/10"
                  onClick={() => {
                    setText('');
                    live.stop();
                  }}
                >
                  <PhoneOff size={13} />
                  <span>{live.interview ? 'End interview' : 'End Live'}</span>
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
            <div
              className="rounded-2xl border p-4 space-y-2.5 text-xs leading-relaxed"
              style={{
                borderColor: 'var(--ca-border)',
                background: 'color-mix(in srgb, var(--ca-surface-muted) 65%, transparent)',
              }}
            >
              <p className="text-primary font-medium">{live.interview ? 'Live Interview' : 'Real-time voice & visual coaching'}</p>
              <p className="text-secondary">
                {live.interview
                  ? 'The interviewer uses your resume to ask technical and behavioral questions. Your microphone audio and typed messages are sent to Gemini; a transcript appears during the session.'
                  : 'Live Coach sends microphone audio and typed messages to Gemini. If you choose to share a screen, window, or tab, its frames are sent too.'}
              </p>
              {live.interview && (
                <p className="text-muted">When you finish, ask for a report or use the Finish and get feedback button. Your resume and transcript are not saved by Codewise.</p>
              )}
              {live.debrief && (
                <p className="text-secondary">
                  Starting a debrief also includes a summary of this scorecard.
                </p>
              )}
              <p className="text-muted">
                {live.interview ? 'Voice uses 1 credit/min. Sessions automatically disconnect after 2 minutes of inactivity.'
                  : 'Screen sharing uses 2 credits/min. Sessions automatically disconnect after 2 minutes of inactivity.'}
              </p>
            </div>

            {!live.debrief && !live.interview && (
              <div
                className="flex items-center justify-between gap-4 rounded-2xl border p-4"
                style={{
                  borderColor: 'var(--ca-border)',
                  background: 'var(--ca-surface)',
                }}
              >
                <label htmlFor="live-coach-share-page" className="cursor-pointer space-y-0.5">
                  <span className="block text-xs font-medium text-primary">Share active page context</span>
                  <span className="block text-xs text-muted">
                    Includes your current editor code and run summary
                  </span>
                </label>
                <button
                  id="live-coach-share-page"
                  type="button"
                  role="switch"
                  aria-checked={live.sharePage}
                  disabled={connecting}
                  onClick={() => live.setSharePage(!live.sharePage)}
                  className="apple-switch"
                >
                  <span className="apple-switch-thumb" />
                </button>
              </div>
            )}

            <div className="space-y-3 rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-0.5">
                  <p id="live-coach-reasoning-label" className="text-xs font-medium text-primary">Deeper reasoning</p>
                  <p id="live-coach-reasoning-description" className="text-xs text-muted">
                    {reasoningUnsupported
                      ? 'Unavailable with the server’s current Live Coach model.'
                      : 'Spend more time working through complex questions.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="live-coach-reasoning-label"
                  aria-describedby="live-coach-reasoning-description"
                  aria-checked={deeperReasoningOn}
                  disabled={connecting || isFreePlan || (reasoningUnsupported && !deeperReasoningOn)}
                  onClick={() => setLiveCoachDeeperReasoning(!live.deeperReasoning)}
                  className="apple-switch shrink-0 disabled:opacity-50"
                >
                  <span className="apple-switch-thumb" />
                </button>
              </div>

              {(deeperReasoningOn || isFreePlan) && !reasoningUnsupported && (
                <div className="border-t border-[var(--ca-border)] pt-3">
                  <ReasoningEffortSlider
                    value={reasoningEffort}
                    onChange={setReasoningEffort}
                    supportedLevels={LIVE_COACH_REASONING_LEVELS}
                    fallbackValue="high"
                    disabled={connecting}
                    locked={isFreePlan}
                    compact
                    ariaLabel="Live Coach reasoning effort"
                  />
                </div>
              )}
            </div>

            <div className="pt-1">
              {live.locked ? (
                <p role="status" className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-2.5 text-xs text-secondary">
                  Live Coach is disabled during proctored sessions.
                </p>
              ) : !user ? (
                <Link
                  className="apple-press inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                  to="/login"
                  onClick={onDismiss}
                >
                  Sign in to use Live Coach
                </Link>
              ) : unavailable ? (
                <p role="status" className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-2.5 text-xs text-secondary">
                  Live Coach is temporarily unavailable.
                </p>
              ) : credits === 0 ? (
                <p role="status" className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-2.5 text-xs text-secondary">
                  You need at least one credit to start.
                </p>
              ) : connecting ? (
                <button
                  type="button"
                  className="apple-press inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-2.5 text-xs font-semibold text-primary"
                  onClick={() => live.stop()}
                >
                  Cancel connection
                </button>
              ) : (
                <button
                  type="button"
                  className="apple-press inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-xs transition-opacity hover:opacity-90"
                  style={{ background: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                  onClick={() => void live.start()}
                >
                  <Mic size={14} strokeWidth={2} />
                  <span>{live.interview ? 'Start Interview' : 'Start Live'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
  );
}
