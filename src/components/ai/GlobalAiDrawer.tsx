import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp, ArrowUpRight, Check, ChevronDown, LoaderCircle, Lock, MessageSquare, Mic, MicOff, Minus, ShieldCheck, Square, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useAi, type DrawerLaunch } from '../../context/AiContext';
import { useApp } from '../../context/AppContext';
import { useLearningPaths, useProblems } from '../../hooks/useDataServices';
import { useSwipeSheet } from '../../hooks/useSwipeSheet';
import { useVoiceDictation } from '../../hooks/useVoiceDictation';
import {
  getAiAutocompleteSuggestions,
  isClearlyOffTopicQuery,
  type AiSuggestion,
} from '../../lib/aiAutocompleteSuggestions';
import {
  AI_CHAT_MODEL_OPTIONS,
  clampReasoningEffortForModel,
  getChatModelOption,
  requestTopicSuggestions,
  streamCoach,
  type AiChatModelId,
  type CoachResult,
  type ReasoningEffort,
} from '../../services/aiService';
import { AiMarkdown } from './AiMarkdown';
import { AiWorkspaceSwitcher } from './AiWorkspaceSwitcher';
import { LiveCoachContent } from './LiveCoachPanel';
import { ReasoningEffortSlider } from './ReasoningEffortSlider';
import {
  AiCloseButton,
  AiCreditsPill,
  AiHeaderIcon,
  AiMaskedNotice,
  AiStreamingBadge,
  AiThinkingIndicator,
  AiWaveformMeter,
} from './AiUiPrimitives';

type Mode = DrawerLaunch['mode'];
type WorkspaceTab = Mode | 'live';
type Turn = { question: string; answer: string; sources?: CoachResult['sources']; redacted?: boolean; error?: boolean; model?: string };
const localSource = /^\/(?:dashboard|problems|learning-paths|daily-challenges|progress|year|mastery|editor|review|interview|contests|leaderboard|settings|privacy|terms)$/;

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const WORKSPACE_ORDER: Record<WorkspaceTab, number> = { concept: 0, live: 1 };
const VIEW_VARIANTS = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction >= 0 ? 16 : -16,
  }),
  center: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.2, ease: EASE_OUT },
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction >= 0 ? -16 : 16,
    transition: { duration: 0.16, ease: EASE_OUT },
  }),
};

const STARTER_PROMPTS: Record<Mode, string[]> = {
  concept: [
    'When should I use two pointers vs sliding window?',
    'Explain binary search loop invariants',
  ],
};

export function GlobalAiDrawer() {
  const { drawerOpen, closeDrawer, drawerLaunch, liveCoach } = useAi();
  const open = drawerOpen || liveCoach.open;
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <Drawer
            key="global-ai-sheet"
            launch={drawerLaunch}
            close={closeDrawer}
            liveOpen={liveCoach.open}
          />
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}

function Drawer({ launch, close, liveOpen }: { launch?: DrawerLaunch; close: () => void; liveOpen: boolean }) {
  const visible = !liveOpen;
  const { status, statusError, canUseMode, refreshStatus, liveCoach, workspaceContext, openDrawer } = useAi();
  const app = useApp();
  const [localChatReasoningEnabled, setLocalChatReasoningEnabled] = useState(false);
  const [localChatModel, setLocalChatModel] = useState<AiChatModelId>('auto');
  const [localReasoningEffort, setLocalReasoningEffort] = useState<ReasoningEffort>('medium');
  const chatReasoningEnabled = app.chatReasoningEnabled ?? localChatReasoningEnabled;
  const setChatReasoningEnabled = app.setChatReasoningEnabled ?? setLocalChatReasoningEnabled;
  const chatModel = app.chatModel ?? localChatModel;
  const setChatModel = app.setChatModel ?? setLocalChatModel;
  const reasoningEffort = app.reasoningEffort ?? localReasoningEffort;
  const setReasoningEffort = app.setReasoningEffort ?? setLocalReasoningEffort;
  const selectedModelOption = getChatModelOption(chatModel);
  const effectiveEffortForModel = clampReasoningEffortForModel(chatModel, reasoningEffort);
  const isFreePlan = !status?.plan || status.plan === 'free';
  const effectiveChatReasoning = !isFreePlan && chatReasoningEnabled;
  const { data: problems } = useProblems();
  const { data: learningPaths } = useLearningPaths();
  const [mode, setMode] = useState<Mode>(launch?.mode ?? 'concept');
  const [question, setQuestion] = useState(launch?.question ?? '');
  const [study, setStudy] = useState(launch?.study);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<Turn>();
  const [aiSuggestions, setAiSuggestions] = useState<AiSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [serverOffTopic, setServerOffTopic] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [liveNow, setLiveNow] = useState(Date.now);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const lastTurn = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController>();
  const lastLaunch = useRef(launch);
  const allowed = canUseMode('concept');

  const liveReady = liveCoach.phase === 'ready';
  const liveConnecting = liveCoach.phase === 'connecting';
  const liveSeconds = liveCoach.expiresAt ? Math.max(0, Math.ceil((liveCoach.expiresAt - liveNow) / 1000)) : undefined;
  const liveCredits = liveCoach.billing?.creditsRemaining ?? status?.credits.remaining;
  const liveTime = liveSeconds === undefined ? '' : `${Math.floor(liveSeconds / 60)}:${String(liveSeconds % 60).padStart(2, '0')}`;

  useEffect(() => {
    if (!liveOpen || !liveReady) return;
    setLiveNow(Date.now());
    const timer = window.setInterval(() => setLiveNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [liveOpen, liveReady]);

  const voice = useVoiceDictation({
    onTranscript: (fullText) => setQuestion(fullText),
  });

  const activeWorkspace: WorkspaceTab = liveOpen ? 'live' : mode;
  const prevWorkspace = useRef<WorkspaceTab>(activeWorkspace);
  const directionRef = useRef(1);
  if (prevWorkspace.current !== activeWorkspace) {
    directionRef.current = WORKSPACE_ORDER[activeWorkspace] >= WORKSPACE_ORDER[prevWorkspace.current] ? 1 : -1;
    prevWorkspace.current = activeWorkspace;
  }
  const direction = directionRef.current;

  function handleClose() {
    voice.stop();
    close();
  }

  function onDismiss() {
    if (liveOpen) {
      if (liveCoach.phase === 'connecting') liveCoach.stop();
      liveCoach.collapse();
    }
    handleClose();
  }

  const { dragHandlers, sheetStyle } = useSwipeSheet(onDismiss);

  const clientOffTopic = isClearlyOffTopicQuery(question);
  const offTopicBlocked = clientOffTopic || serverOffTopic;

  const localSuggestions = useMemo(
    () =>
      getAiAutocompleteSuggestions({
        mode,
        query: question,
        problems,
        learningPaths,
        limit: 5,
      }),
    [learningPaths, mode, problems, question],
  );

  useEffect(() => {
    const trimmed = question.trim();
    setServerOffTopic(false);
    setAiSuggestions([]);
    if (!visible || !allowed || trimmed.length < 2 || isClearlyOffTopicQuery(trimmed)) {
      setSuggestLoading(false);
      return;
    }

    const controller = new AbortController();
    setSuggestLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await requestTopicSuggestions({ mode, query: trimmed }, controller.signal);
        if (controller.signal.aborted) return;
        if (!res.onTopic) {
          setServerOffTopic(true);
          setAiSuggestions([]);
        } else {
          setServerOffTopic(false);
          setAiSuggestions(res.suggestions);
        }
      } catch {
        if (!controller.signal.aborted) {
          setAiSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSuggestLoading(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [allowed, mode, question, visible]);

  const suggestions = useMemo(() => {
    if (offTopicBlocked) return [];
    const merged: AiSuggestion[] = [];
    const seen = new Set<string>();
    for (const item of [...aiSuggestions, ...localSuggestions]) {
      const key = item.label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= 5) break;
    }
    return merged;
  }, [aiSuggestions, localSuggestions, offTopicBlocked]);

  useLayoutEffect(() => {
    const element = dialog.current;
    const focused = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    };
  }, []);

  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!modelMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(event.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModelMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [modelMenuOpen]);
  useEffect(() => {
    if (!visible && (voice.listening || voice.processing)) voice.stop();
  }, [visible, voice.listening, voice.processing, voice.stop]);

  useEffect(() => {
    if (lastLaunch.current === launch) return;
    lastLaunch.current = launch;
    if (!launch) return;
    switchMode(launch.mode);
    if (launch.question !== undefined) setQuestion(launch.question);
    if (launch.study !== undefined) setStudy(launch.study);
  });

  useEffect(() => {
    if (turns.length || pending?.question || pending?.answer) {
      lastTurn.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [turns.length, pending?.question, pending?.answer]);

  function switchMode(next: Mode) {
    if (mode === next) return;
    voice.stop();
    voice.clearError();
    request.current?.abort();
    request.current = undefined;
    setPending(undefined);
    setTurns([]);
    setMode(next);
    setQuestion('');
    setStudy(undefined);
    input.current?.focus();
  }

  async function sendPrompt(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || !allowed || request.current || voice.listening || voice.processing) return;
    voice.stop();
    voice.clearError();
    const controller = new AbortController();
    request.current = controller;
    setPending({ question: trimmed, answer: '' });
    setQuestion('');
    const activeContextSummary = study?.summary
      ?? (!contextDismissed && workspaceContext?.title
        ? [workspaceContext.title, workspaceContext.language && `Language: ${workspaceContext.language}`, workspaceContext.result].filter(Boolean).join('\n')
        : undefined);
    try {
      const reply = await streamCoach(
        mode,
        {
          prompt: trimmed,
          model: chatModel,
          logs: mode === 'concept' ? activeContextSummary : undefined,
          ...(effectiveChatReasoning
            ? chatModel === 'auto'
              ? { deeperReasoning: true }
              : { reasoningEffort: effectiveEffortForModel }
            : {}),
          history: turns.slice(-4).map(turn => ({ role: 'user' as const, content: turn.question })),
        },
        controller.signal,
        delta => {
          if (!controller.signal.aborted) {
            setPending(current => current && ({ ...current, answer: current.answer + delta }));
          }
        },
      );
      if (!controller.signal.aborted) {
        setTurns(previous => [
          ...previous.slice(-11),
          {
            question: trimmed,
            answer: reply.text,
            sources: reply.sources,
            redacted: reply.maskedSecrets.length > 0,
            model: reply.model,
          },
        ]);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setTurns(previous => [
          ...previous.slice(-11),
          {
            question: trimmed,
            answer: error instanceof Error ? error.message : 'The request could not be completed.',
            error: true,
          },
        ]);
      }
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setPending(undefined);
        if (mode === 'concept') void refreshStatus();
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void sendPrompt(question);
  }

  const searching = question.trim().length >= 2;
  const chips = searching
    ? suggestions
    : STARTER_PROMPTS[mode].map(prompt => ({ id: prompt, label: prompt, prompt }));
  const showFollowupSuggestions = turns.length > 0 && !pending && searching
    && (chips.length > 0 || suggestLoading || offTopicBlocked);

  useEffect(() => {
    if (visible && showFollowupSuggestions) lastTurn.current?.scrollIntoView?.({ block: 'nearest' });
  }, [visible, showFollowupSuggestions]);

  const suggestionCard = (
    <div className="rounded-2xl border border-[var(--ca-border)] p-5"
      style={{ background: 'color-mix(in srgb, var(--ca-surface-muted) 65%, transparent)' }}>
      <h3 className="text-sm font-semibold tracking-tight text-primary">
        What would you like to learn?
      </h3>
      <p className="mt-1.5 text-xs leading-relaxed text-secondary">
        Ask about a programming concept, data structure, complexity trade-off, or algorithm.
      </p>
      {offTopicBlocked ? (
        <p role="status" className="mt-4 flex items-start gap-2 text-xs text-secondary">
          <ShieldCheck size={15} strokeWidth={1.5} className="shrink-0 text-muted" />
          Codewise AI only suggests and answers computer science, coding, and platform topics.
        </p>
      ) : (
        <>
          {chips.length > 0 && (
            <div role="region" aria-label="Search suggestions" className="mt-4 flex flex-wrap gap-1.5">
              {chips.map(item => (
                <button key={item.id} type="button" disabled={!allowed || voice.listening || voice.processing}
                  onClick={() => void sendPrompt(item.prompt)} className="ai-action-chip text-left h-auto py-1.5">
                  {item.label}
                </button>
              ))}
            </div>
          )}
          {searching && suggestLoading && chips.length === 0 && (
            <p role="status" className="mt-4 flex items-center gap-1.5 text-xs text-muted">
              <LoaderCircle size={12} className="animate-spin" /> Finding suggestions…
            </p>
          )}
        </>
      )}
    </div>
  );

  return (
    <motion.dialog
      ref={dialog}
      id="global-ai-drawer"
      aria-labelledby={liveOpen ? 'live-coach-title' : 'global-ai-title'}
      data-swipe-sheet="true"
      style={sheetStyle.transform ? sheetStyle : undefined}
      initial={{ opacity: 0, x: 28, scale: 0.985 }}
      animate={{ opacity: 1, x: 0, scale: 1, transition: { duration: 0.28, ease: EASE_OUT } }}
      exit={{ opacity: 0, x: 28, scale: 0.985, transition: { duration: 0.2, ease: EASE_OUT } }}
      className="apple-sheet-dialog apple-glass-sheet fixed inset-y-3 right-3 z-[60] m-0 ml-auto h-[calc(100dvh-24px)] max-h-none w-[calc(100vw-24px)] max-w-[29rem] overflow-hidden rounded-2xl p-0 text-primary"
      onCancel={event => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div className="flex h-full w-full flex-col overflow-hidden">
        <header
          {...dragHandlers}
          className="apple-sheet-chrome sticky top-0 z-10 cursor-grab active:cursor-grabbing space-y-3 border-b border-[var(--ca-border)] px-5 py-4 touch-pan-y select-none"
        >
          {liveOpen ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <AiHeaderIcon active={liveReady}>
                  <Mic size={17} strokeWidth={1.6} className={liveConnecting ? 'animate-pulse' : ''} />
                </AiHeaderIcon>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 id="live-coach-title" className="truncate text-sm font-semibold tracking-tight text-primary">
                      {liveCoach.debrief ? 'Live Debrief' : 'Live Coach'}
                    </h2>
                    {liveReady && <AiWaveformMeter active={!liveCoach.muted} label="Live Coach audio" />}
                  </div>
                  <p className="truncate text-xs text-muted">
                    {liveReady
                      ? `Live session${liveTime ? ` · ${liveTime} left` : ''}`
                      : liveConnecting
                      ? 'Connecting audio session…'
                      : 'Voice and screen assistance'}
                  </p>
                </div>
              </div>
              <AiCloseButton
                onClick={onDismiss}
                label={liveReady ? 'Minimize Live Coach' : 'Close Live Coach'}
              >
                {liveReady ? <Minus size={15} strokeWidth={1.75} /> : <X size={15} strokeWidth={1.75} />}
              </AiCloseButton>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <AiHeaderIcon>
                  <MessageSquare size={16} strokeWidth={1.5} />
                </AiHeaderIcon>
                <div className="min-w-0">
                  <h2 id="global-ai-title" className="truncate text-sm font-medium tracking-tight text-primary">
                    Codewise AI
                  </h2>
                  <p className="truncate text-xs text-muted">Your coding assistant</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <AiCreditsPill
                  label={status ? `${status.credits.remaining} credits` : undefined}
                />
                <AiCloseButton onClick={handleClose} label="Close AI drawer" />
              </div>
            </div>
          )}

          {(!liveOpen || !liveCoach.debrief) && (
            <AiWorkspaceSwitcher
              mode={activeWorkspace}
              onChange={next => {
                if (next === 'live') {
                  if (!liveOpen) liveCoach.show();
                  return;
                }
                if (liveOpen) {
                  if (liveCoach.phase !== 'idle') liveCoach.stop();
                  liveCoach.collapse();
                  openDrawer({ mode: next });
                } else {
                  switchMode(next);
                }
              }}
            />
          )}

          {liveOpen ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-secondary">
              <span
                className="inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium"
                style={{
                  borderColor: 'var(--ca-border)',
                  background: 'color-mix(in srgb, var(--ca-surface-muted) 80%, transparent)',
                }}
              >
                {liveCoach.billing?.currentRatePerMin === 2 ? 'Screen + Voice · 2 credits/min' : 'Voice · 1 credit/min'}
              </span>
              {liveCredits !== undefined && <AiCreditsPill label={`${liveCredits} credits left`} />}
              <Link
                className="apple-press inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium text-primary transition-colors hover:bg-[var(--ca-surface-muted)]"
                style={{ borderColor: 'var(--ca-border)' }}
                to="/settings#live-coach-voice"
                onClick={onDismiss}
              >
                <span>{liveCoach.voice} voice</span>
                <ArrowUpRight size={11} strokeWidth={1.75} className="text-muted" />
              </Link>
            </div>
          ) : (
            (study || (!contextDismissed && workspaceContext?.title && mode === 'concept')) && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)]/80 px-3 py-1.5 text-xs">
                <span className="truncate text-secondary">
                  Context: <strong className="font-medium text-primary">{study?.title ?? workspaceContext?.title}</strong>
                  {!study && workspaceContext?.language ? ` · ${workspaceContext.language}` : ''}
                </span>
                <button
                  type="button"
                  className="shrink-0 font-medium text-muted hover:text-primary underline"
                  onClick={() => {
                    if (study) setStudy(undefined);
                    else setContextDismissed(true);
                  }}
                >
                  Clear
                </button>
              </div>
            )
          )}
        </header>

        <div className="relative flex-1 overflow-hidden">
          <motion.div
            aria-hidden={liveOpen || undefined}
            animate={{
              opacity: liveOpen ? 0 : 1,
              x: liveOpen ? -16 : 0,
            }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            className={
              liveOpen
                ? 'pointer-events-none invisible absolute inset-0 flex h-full flex-col'
                : 'flex h-full flex-col'
            }
          >

        <div className="flex-1 overflow-y-auto px-5 py-4" aria-live="polite" aria-relevant="additions">
          <AnimatePresence mode="popLayout" custom={direction} initial={false}>
            <motion.div
              key={mode}
              custom={direction}
              variants={VIEW_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              className="space-y-4"
            >
              {!turns.length && !pending && suggestionCard}

              {[...turns, ...(pending ? [pending] : [])].map((turn, index) => {
                const isStreaming = Boolean(pending && turn === pending);
                return (
                  <motion.div
                    key={index}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: EASE_OUT }}
                    className="space-y-2.5"
                  >
                <div className="flex justify-end">
                  <div className="ai-user-bubble max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5 text-xs font-medium leading-relaxed shadow-xs">
                    <p className="break-words">{turn.question}</p>
                  </div>
                </div>

                <article
                  className="space-y-2.5 rounded-2xl rounded-tl-md border p-4 shadow-xs"
                  style={{
                    borderColor: 'var(--ca-border)',
                    background: 'color-mix(in srgb, var(--ca-surface-muted) 55%, var(--ca-surface))',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium tracking-tight text-muted">Codewise AI</span>
                      {turn.model && (
                        <span className="rounded-md border border-[var(--ca-border)] bg-[var(--ca-surface)] px-1.5 py-0.5 font-mono text-[10px] text-muted">
                          {turn.model}
                        </span>
                      )}
                    </div>
                    {isStreaming && turn.answer && <AiStreamingBadge />}
                  </div>

                  {turn.error ? (
                    <p role="alert" className="text-xs text-rose-500">{turn.answer}</p>
                  ) : turn.answer ? (
                    <AiMarkdown text={turn.answer} />
                  ) : (
                    <AiThinkingIndicator label="Thinking" />
                  )}

                  {turn.redacted && <AiMaskedNotice />}

                  {Boolean(turn.sources?.filter(source => localSource.test(source.path)).length) && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {turn.sources
                        ?.filter(source => localSource.test(source.path))
                        .map(source => (
                          <Link
                            key={source.path}
                            to={source.path}
                            onClick={handleClose}
                            className="ai-action-chip text-xs"
                          >
                            <span>{source.title}</span>
                            <ArrowUpRight size={12} strokeWidth={1.5} className="text-muted" />
                          </Link>
                        ))}
                    </div>
                  )}
                </article>
                  </motion.div>
                );
              })}
              {showFollowupSuggestions && suggestionCard}
              <div ref={lastTurn} />
            </motion.div>
          </AnimatePresence>
        </div>

        <form
          className="apple-sheet-chrome space-y-2.5 border-t border-[var(--ca-border)] px-5 py-4"
          onSubmit={submit}
        >
          {!allowed && (
            <p className="text-xs text-muted">
              {statusError ||
                (status?.credits.limit === 0
                  ? 'Sign in to use Ask mode.'
                  : status
                  ? 'Ask mode is currently unavailable for this account.'
                  : 'Checking AI availability…')}
            </p>
          )}
          {voice.error && (
            <p role="status" className="text-xs text-rose-500">
              {voice.error}
            </p>
          )}

          {!(question.trim().length > 0 || Boolean(pending)) && (
            <div className="space-y-2.5 rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)]/90 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span id="global-ai-model-label" className="text-xs font-medium text-primary">
                  Model
                </span>
                <div ref={modelMenuRef} className="relative">
                  <button
                    type="button"
                    aria-label="AI model"
                    aria-haspopup="listbox"
                    aria-expanded={modelMenuOpen}
                    disabled={!allowed || Boolean(pending)}
                    onClick={() => setModelMenuOpen((open) => !open)}
                    className="apple-press inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-2.5 text-xs font-medium text-primary transition-colors hover:border-[var(--ca-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ca-accent-solid)] disabled:opacity-50"
                  >
                    <span className="truncate">{selectedModelOption.label}</span>
                    <ChevronDown
                      size={13}
                      strokeWidth={1.75}
                      className={`text-muted transition-transform duration-150 ${modelMenuOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  {modelMenuOpen && (
                    <div
                      role="listbox"
                      aria-label="AI model options"
                      className="apple-glass-popover absolute bottom-full right-0 z-30 mb-1.5 w-56 rounded-xl p-1 shadow-lg"
                    >
                      {AI_CHAT_MODEL_OPTIONS.map((option) => {
                        const isSelected = option.id === chatModel;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setChatModel(option.id);
                              const clamped = clampReasoningEffortForModel(option.id, reasoningEffort);
                              if (clamped !== reasoningEffort) setReasoningEffort(clamped);
                              setModelMenuOpen(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isSelected
                                ? 'bg-[var(--ca-surface-muted)] font-semibold text-primary'
                                : 'font-medium text-secondary hover:bg-[var(--ca-surface-muted)]/70 hover:text-primary'
                            }`}
                          >
                            <span className="truncate">{option.label}</span>
                            {isSelected && (
                              <Check
                                size={13}
                                strokeWidth={2}
                                style={{ color: 'var(--ca-accent-link, var(--ca-accent-solid))' }}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[var(--ca-border)] pt-2.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <p id="global-ai-reasoning-label" className="text-xs font-medium text-primary">
                      Deeper reasoning
                    </p>
                    {isFreePlan && chatModel === 'auto' && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        <Lock size={9} strokeWidth={2} aria-hidden="true" />
                        <span>Pro &amp; Premium</span>
                      </span>
                    )}
                  </div>
                  <p id="global-ai-reasoning-description" className="text-[11px] text-muted">
                    {chatModel === 'auto' && isFreePlan
                      ? 'Upgrade to Pro or Premium to enable deeper reasoning.'
                      : selectedModelOption.description}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="global-ai-reasoning-label"
                  aria-describedby="global-ai-reasoning-description"
                  aria-checked={effectiveChatReasoning}
                  disabled={!allowed || isFreePlan || Boolean(pending)}
                  onClick={() => setChatReasoningEnabled(!chatReasoningEnabled)}
                  className="apple-switch shrink-0 disabled:opacity-50"
                >
                  <span className="apple-switch-thumb" />
                </button>
              </div>

              {chatModel !== 'auto' && (effectiveChatReasoning || isFreePlan) && (
                <div className="border-t border-[var(--ca-border)] pt-2.5">
                  <ReasoningEffortSlider
                    value={effectiveEffortForModel}
                    supportedLevels={selectedModelOption.supportedEfforts}
                    onChange={setReasoningEffort}
                    disabled={!allowed || Boolean(pending)}
                    locked={isFreePlan}
                    compact
                    ariaLabel="Reasoning effort"
                  />
                </div>
              )}
            </div>
          )}

          <div className="ai-composer-box ai-composer-box--beam relative rounded-2xl border bg-[var(--ca-surface)] p-3 shadow-xs">
            <label htmlFor="global-ai-question" className="sr-only">Your question</label>
            <textarea
              id="global-ai-question"
              ref={input}
              rows={2}
              maxLength={1000}
              readOnly={voice.listening || voice.processing}
              value={question}
              onChange={event => {
                if (voice.error) voice.clearError();
                setQuestion(event.target.value);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void sendPrompt(question);
                }
              }}
              placeholder="How does binary search work?"
              className="ai-composer-textarea w-full resize-none bg-transparent pr-2 text-sm text-primary placeholder:text-muted focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs text-muted">
                {voice.listening && <AiWaveformMeter active label="Voice dictation active" />}
                {(voice.processing || voice.listening) && (
                  <span>{voice.processing ? 'Transcribing…' : 'Listening… click mic to stop'}</span>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => voice.toggle(question)}
                  disabled={!voice.isSupported || !status?.credits.limit || voice.processing || Boolean(pending)}
                  aria-pressed={voice.listening}
                  aria-label={voice.listening ? 'Stop voice input' : 'Start voice input'}
                  title={
                    !voice.isSupported
                      ? 'Voice dictation is not supported in this browser'
                      : voice.listening
                      ? 'Stop listening'
                      : 'Voice input'
                  }
                  className={`apple-press inline-flex h-8 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-40 ${
                    voice.listening
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                      : 'border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-secondary hover:text-primary'
                  }`}
                >
                  {voice.listening ? <MicOff size={14} strokeWidth={1.75} /> : <Mic size={14} strokeWidth={1.75} />}
                </button>

                {pending ? (
                  <button
                    type="button"
                    aria-label="Stop response"
                    onClick={() => {
                      request.current?.abort();
                      request.current = undefined;
                      setQuestion(pending.question);
                      setPending(undefined);
                      if (mode === 'concept') void refreshStatus();
                    }}
                    className="apple-press inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 text-xs font-medium text-primary"
                  >
                    <Square size={10} className="fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    aria-label="Send"
                    disabled={!allowed || !question.trim() || voice.listening || voice.processing}
                    className="apple-press inline-flex h-8 w-8 items-center justify-center rounded-full transition-opacity disabled:opacity-35"
                    style={{
                      background: 'var(--ca-accent-solid)',
                      color: 'var(--ca-accent-text)',
                    }}
                  >
                    <ArrowUp size={15} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
        </motion.div>

        <AnimatePresence mode="popLayout" custom={direction}>
          {liveOpen && (
            <motion.div
              key="live-coach-view"
              custom={direction}
              variants={VIEW_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              className="h-full w-full"
            >
              <LiveCoachContent dragHandlers={dragHandlers} onDismiss={onDismiss} hideHeader />
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </div>
    </motion.dialog>
  );
}
