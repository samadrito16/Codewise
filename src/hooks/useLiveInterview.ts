import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { LiveMediaClient } from '../lib/ai/liveMediaClient';
import type { InterviewerPersonaId } from '../types/interview';

const REPLY_TIMEOUT = 'The interviewer is taking too long. Please speak again to continue.';

interface Billing {
  creditsUsedInSession: number;
  creditsRemaining: number;
  currentRatePerMin: number;
}

export interface LiveInterviewCaption {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  finished: boolean;
  interrupted?: boolean;
  speaker?: string;
  timestamp: number;
  speechStartedAt?: number;
  speechEndedAt?: number;
  responseLatencyMs?: number;
}

export interface CodingInterviewContext {
  roundId: string;
  problemId: string;
  personaId?: InterviewerPersonaId;
  practiceSignalsEnabled?: boolean;
  language: string;
  code: string;
}

type ServerEvent =
  | { type: 'ready'; voice: string; maxSessionSeconds: number }
  | ({ type: 'billing_tick' } & Billing)
  | { type: 'error'; message: string }
  | { type: 'audio'; speaker?: string; data: string; caption?: string }
  | { type: 'caption'; speaker?: string; role: 'user' | 'assistant'; text: string; finished?: boolean; id?: number; replace?: boolean }
  | { type: 'speech_start'; id?: number; timestamp?: number }
  | { type: 'speech_end'; dictating?: boolean; id: number; timestamp?: number; endSilenceMs?: number }
  | { type: 'turn_complete'; timestamp?: number }
  | { type: 'interaction_status'; status: 'IN_PROGRESS' | 'IDLE' }
  | { type: 'interview_ended' }
  | { type: 'interrupted' | 'utterance_complete' };

interface InterviewConnection {
  abort: AbortController;
  media: LiveMediaClient;
  socket?: WebSocket;
  ready: boolean;
  finishing: boolean;
  practiceSignalsEnabled: boolean;
  captionTimers: Set<number>;
  userIds: Map<number, number>;
  pendingDictation: Set<number>;
  pendingAssistantCaptionRelease: boolean;
  startupTimer?: number;
  estimatedSpeechEnd?: number;
}

interface SpeechTiming {
  speechStartedAt?: number;
  speechEndedAt?: number;
  responseLatencyMs?: number;
}

// Keep individual events for timing and reporting. Only group the display copy.
function displayCaptions(events: LiveInterviewCaption[]) {
  const blocks: LiveInterviewCaption[] = [];
  for (const event of events) {
    if (event.finished && !event.text.trim()) continue;
    const last = blocks[blocks.length - 1];
    if (last && last.role === event.role && last.speaker === event.speaker) {
      last.text = last.text.trimEnd() + ' ' + event.text.trimStart();
      last.finished = event.finished;
      last.interrupted = event.interrupted;
    } else {
      blocks.push({ ...event });
    }
  }
  return blocks;
}

export function useLiveInterview(voice?: string) {
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'ready' | 'finishing'>('idle');
  const [captions, setCaptions] = useState<LiveInterviewCaption[]>([]);
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [thinking, setThinking] = useState(false);
  const [interviewerSpeaking, setInterviewerSpeaking] = useState(false);
  const [candidateSpeaking, setCandidateSpeaking] = useState(false);
  const [billing, setBilling] = useState<Billing>();
  const [expiresAt, setExpiresAt] = useState<number>();
  const [endedByInterviewer, setEndedByInterviewer] = useState(false);
  const [error, setError] = useState('');

  const connection = useRef<InterviewConnection>();
  const primedAudio = useRef<AudioContext>();
  const primeAudio = useCallback(() => {
    if (!window.AudioContext || primedAudio.current) return;
    try {
      const audio = new AudioContext();
      primedAudio.current = audio;
      void audio.resume().catch(() => {});
    } catch { /* start() reports unsupported audio. */ }
  }, []);
  const latestCaptions = useRef<LiveInterviewCaption[]>([]);
  const captionCounter = useRef(0);
  const activeCaptionIds = useRef<{ user?: number; assistant?: number }>({});
  const activeUserServerCaptionId = useRef<number>();
  const lastAssistantCaptionId = useRef<number>();
  const timingSessionId = useRef<string>();
  const speechTimingByServerId = useRef(new Map<number, SpeechTiming>());
  const lastAssistantTurnCompletedAt = useRef<number>();

  const stop = useCallback(() => {
    const primed = primedAudio.current;
    primedAudio.current = undefined;
    if (primed) void primed.close().catch(() => {});
    const active = connection.current;
    if (!active) return;
    connection.current = undefined;
    window.clearTimeout(active.startupTimer);
    active.captionTimers.forEach(timer => window.clearTimeout(timer));
    active.captionTimers.clear();
    active.pendingAssistantCaptionRelease = false;
    active.abort.abort();
    active.media.dispose();
    active.socket?.close();
    setPhase('idle');
    setMuted(false);
    setMicLevel(0);
    setThinking(false);
    setInterviewerSpeaking(false);
    setCandidateSpeaking(false);
    setEndedByInterviewer(false);
    activeCaptionIds.current = {};
    activeUserServerCaptionId.current = undefined;
    lastAssistantCaptionId.current = undefined;
  }, []);

  useEffect(() => {
    if (!thinking || interviewerSpeaking || candidateSpeaking) return;
    const timer = window.setTimeout(() => {
      setThinking(false);
      setError(REPLY_TIMEOUT);
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [thinking, interviewerSpeaking, candidateSpeaking]);

  useEffect(() => () => stop(), [stop]);

  const toggleMute = useCallback(() => {
    const active = connection.current;
    if (!active?.ready || active.finishing || active.socket?.readyState !== WebSocket.OPEN) return;
    active.media.setMuted(!muted);
    if (!muted) {
      active.socket.send(JSON.stringify({ type: 'audio_end' }));
      setMicLevel(0);
      setCandidateSpeaking(false);
    }
    setMuted(!muted);
  }, [muted]);

  const finish = useCallback(async () => {
    const active = connection.current;
    if (active?.ready && active.socket?.readyState === WebSocket.OPEN) {
      active.finishing = true;
      setPhase('finishing');
      active.media.setMuted(true);
      active.media.interrupt();
      active.socket.send(JSON.stringify({ type: 'audio_end' }));
      // Input transcription arrives independently from playback. Keep receiving it briefly
      // after flushing the mic so a final sentence can still reach the report.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 1500));
      const deadline = Date.now() + 6500;
      while (connection.current === active && active.pendingDictation.size && Date.now() < deadline) {
        await new Promise<void>(resolve => window.setTimeout(resolve, 100));
      }
    }
    const transcript = latestCaptions.current.filter(caption => caption.text.trim());
    if (connection.current === active) stop();
    return transcript;
  }, [stop]);

  const start = useCallback(async (
    _sessionId: string,
    liveContextId?: string,
    codingScope?: Pick<CodingInterviewContext, 'roundId' | 'problemId' | 'personaId'>,
    preserveCaptions = false,
    practiceSignalsEnabled = false,
  ) => {
    if (connection.current) return;
    setError('');
    setEndedByInterviewer(false);
    if (timingSessionId.current !== _sessionId) {
      timingSessionId.current = _sessionId;
      speechTimingByServerId.current.clear();
      lastAssistantTurnCompletedAt.current = undefined;
    }
    if (!codingScope && !preserveCaptions) {
      latestCaptions.current = [];
      setCaptions([]);
      captionCounter.current = 0;
    }
    activeCaptionIds.current = {};
    activeUserServerCaptionId.current = undefined;
    setPhase('connecting');
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      setError('Live interview needs microphone support over a secure connection.');
      setPhase('idle');
      return;
    }
    const audio = primedAudio.current;
    primedAudio.current = undefined;
    const media = new LiveMediaClient((playing) => {
      if (connection.current === active) setInterviewerSpeaking(playing);
    }, audio);
    const active: InterviewConnection = {
      abort: new AbortController(), media, ready: false, finishing: false, practiceSignalsEnabled,
      captionTimers: new Set(), userIds: new Map(), pendingDictation: new Set(), pendingAssistantCaptionRelease: false,
    };
    connection.current = active;

    try {
      active.startupTimer = window.setTimeout(() => {
        if (connection.current !== active) return;
        setError('Microphone setup timed out. Check the browser’s microphone permission and try again.');
        stop();
      }, 15_000);
      const microphone = media.startMic((data, rms) => {
        if (connection.current !== active || !active.ready || active.finishing
          || active.socket?.readyState !== WebSocket.OPEN) return;
        active.socket.send(JSON.stringify({ type: 'audio', data }));
        setMicLevel(rms);
      });
      // Browsers can leave a permission request pending even after the UI cancels.
      // Stop waiting immediately; LiveMediaClient still disposes any late stream.
      await new Promise<void>((resolve, reject) => {
        const signal = active.abort.signal;
        const cancelled = () => resolve();
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', cancelled, { once: true });
        void microphone.then(
          () => { signal.removeEventListener('abort', cancelled); resolve(); },
          error => { signal.removeEventListener('abort', cancelled); reject(error); },
        );
      });
      if (connection.current !== active) return;
      window.clearTimeout(active.startupTimer);
      active.startupTimer = window.setTimeout(() => {
        if (connection.current !== active) return;
        setError('The voice service did not connect. Try again in a moment.');
        stop();
      }, 25_000);
      const { token } = await apiRequest<{ token: string }>('/ai/live/session', {
        method: 'POST',
        body: JSON.stringify(codingScope
          ? { codingInterview: {
            roundId: codingScope.roundId,
            problemId: codingScope.problemId,
            ...(codingScope.personaId && { personaId: codingScope.personaId }),
            ...(practiceSignalsEnabled && { practiceSignalsEnabled: true }),
          } }
          : { mockInterview: { sessionId: liveContextId || _sessionId }, ...(voice ? { voice } : {}) }),
        signal: active.abort.signal,
        silent: true,
      });
      if (connection.current !== active) return;
      const base = import.meta.env.VITE_API_BASE_URL || '/api';
      const url = new URL(base.replace(/\/$/, '') + '/ai/live', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url, ['codewise-live', `ticket.${token}`]);
      active.socket = socket;

      const markAssistantInterrupted = () => {
        const id = activeCaptionIds.current.assistant ?? lastAssistantCaptionId.current;
        activeCaptionIds.current.assistant = undefined;
        lastAssistantCaptionId.current = undefined;
        if (id !== undefined) {
          latestCaptions.current = latestCaptions.current.map((caption) =>
            caption.id === id ? { ...caption, finished: true, interrupted: true } : caption);
          setCaptions(latestCaptions.current);
        }
        setThinking(false);
      };

      const finishAssistantCaption = (speakerChange = false) => {
        const id = activeCaptionIds.current.assistant;
        if (id !== undefined) {
          latestCaptions.current = latestCaptions.current.map(caption =>
            caption.id === id ? { ...caption, finished: true } : caption);
          setCaptions(latestCaptions.current);
        }
        activeCaptionIds.current.assistant = undefined;
        if (!speakerChange) active.pendingAssistantCaptionRelease = false;
      };

      const appendCaption = (message: Extract<ServerEvent, { type: 'caption' }>) => {
        const role = message.role;
        if (role === 'assistant' && active.finishing) return;
        if (role === 'assistant' && message.speaker && activeCaptionIds.current.assistant !== undefined
          && latestCaptions.current.find(c => c.id === activeCaptionIds.current.assistant)?.speaker !== message.speaker) {
          finishAssistantCaption(true);
        }
        let id = activeCaptionIds.current[role];
        if (role === 'user' && message.id !== undefined) {
          id = active.userIds.get(message.id);
          if (id === undefined) {
            id = ++captionCounter.current;
            active.userIds.set(message.id, id);
            activeCaptionIds.current.user = id;
            activeUserServerCaptionId.current = message.id;
          }
          if (message.finished) active.pendingDictation.delete(message.id);
        } else if (id === undefined) {
          id = ++captionCounter.current;
          activeCaptionIds.current[role] = id;
          if (role === 'user') activeUserServerCaptionId.current = message.id;
        }
        if (role === 'assistant') lastAssistantCaptionId.current = id;
        const next = [...latestCaptions.current];
        const index = next.findIndex(caption => caption.id === id);
        if (index >= 0) {
          next[index] = {
            ...next[index],
            text: message.replace ? message.text : next[index].text + message.text,
            finished: Boolean(message.finished),
            ...(role === 'user' && message.id !== undefined && active.practiceSignalsEnabled
              ? speechTimingByServerId.current.get(message.id) ?? {} : {}),
          };
        } else {
          const timing = role === 'user' && message.id !== undefined && active.practiceSignalsEnabled
            ? speechTimingByServerId.current.get(message.id)
            : undefined;
          next.push({
            id, role, speaker: message.speaker, text: message.text, finished: Boolean(message.finished),
            timestamp: timing?.speechStartedAt ?? Date.now(),
            ...(timing ?? {}),
          });
        }
        latestCaptions.current = next;
        setCaptions(next);
      };

      const clearCaptionTimers = () => {
        active.captionTimers.forEach(timer => window.clearTimeout(timer));
        active.captionTimers.clear();
        active.pendingAssistantCaptionRelease = false;
      };

      socket.onmessage = (event) => {
        if (connection.current !== active) return;
        const message = JSON.parse(event.data) as ServerEvent;
        if (message.type === 'ready') {
          window.clearTimeout(active.startupTimer);
          active.ready = true;
          setPhase('ready');
          setExpiresAt(Date.now() + message.maxSessionSeconds * 1000);
        } else if (message.type === 'billing_tick') {
          setBilling({
            creditsUsedInSession: message.creditsUsedInSession,
            creditsRemaining: message.creditsRemaining,
            currentRatePerMin: message.currentRatePerMin,
          });
        } else if (message.type === 'audio') {
          if (!active.finishing) {
            setThinking(false);
            setError(previous => previous === REPLY_TIMEOUT ? '' : previous);
            const delay = media.play(message.data);
            if (message.caption) {
              let timer = 0;
              timer = window.setTimeout(() => {
                active.captionTimers.delete(timer);
                appendCaption({ type: 'caption', role: 'assistant', speaker: message.speaker, text: message.caption! });
                if (active.pendingAssistantCaptionRelease && active.captionTimers.size === 0) {
                  finishAssistantCaption();
                }
              }, Math.max(0, delay ?? 0));
              active.captionTimers.add(timer);
            }
            if (active.estimatedSpeechEnd !== undefined && typeof delay === 'number') {
              const start = active.estimatedSpeechEnd;
              const end = performance.now() + delay;
              if (end - start < 30_000) performance.measure('Codewise.voice.speech-end-to-audio', { start, end });
              active.estimatedSpeechEnd = undefined;
            }
          }
        } else if (message.type === 'caption') {
          appendCaption(message);
        } else if (message.type === 'interrupted') {
          clearCaptionTimers();
          media.interrupt();
          markAssistantInterrupted();
        } else if (message.type === 'speech_start') {
          active.estimatedSpeechEnd = undefined;
          if (media.isPlaying) {
            clearCaptionTimers();
            media.interrupt();
            markAssistantInterrupted();
          }
          setCandidateSpeaking(true);
          setThinking(false);
          if (active.practiceSignalsEnabled && message.id !== undefined && message.timestamp !== undefined) {
            const speechStartedAt = message.timestamp;
            speechTimingByServerId.current.set(message.id, {
              speechStartedAt,
              ...(lastAssistantTurnCompletedAt.current !== undefined && {
                responseLatencyMs: Math.max(0, speechStartedAt - lastAssistantTurnCompletedAt.current),
              }),
            });
            while (speechTimingByServerId.current.size > 300) {
              const oldestId = speechTimingByServerId.current.keys().next().value;
              if (oldestId === undefined) break;
              speechTimingByServerId.current.delete(oldestId);
            }
            const id = activeCaptionIds.current.user;
            if (activeUserServerCaptionId.current === message.id && id !== undefined) {
              latestCaptions.current = latestCaptions.current.map((caption) => caption.id === id
                ? { ...caption, timestamp: speechStartedAt, speechStartedAt,
                  ...(lastAssistantTurnCompletedAt.current !== undefined && {
                    responseLatencyMs: Math.max(0, speechStartedAt - lastAssistantTurnCompletedAt.current),
                  }),
                } : caption);
              setCaptions(latestCaptions.current);
            }
          }
        } else if (message.type === 'speech_end') {
          if (typeof message.endSilenceMs === 'number') {
            active.estimatedSpeechEnd = Math.max(0, performance.now() - message.endSilenceMs);
          }
          setCandidateSpeaking(false);
          setThinking(true);
          if (active.practiceSignalsEnabled && message.timestamp !== undefined) {
            const timing = speechTimingByServerId.current.get(message.id) ?? {};
            speechTimingByServerId.current.set(message.id, { ...timing, speechEndedAt: message.timestamp });
            const id = activeCaptionIds.current.user;
            if (activeUserServerCaptionId.current === message.id && id !== undefined) {
              latestCaptions.current = latestCaptions.current.map((caption) => caption.id === id
                ? { ...caption, speechEndedAt: message.timestamp } : caption);
              setCaptions(latestCaptions.current);
            }
          }
          if (message.dictating) {
            active.pendingDictation.add(message.id);
            // Reserve the answer's position before the interviewer can reply.
            if (!active.userIds.has(message.id)) {
              appendCaption({ type: 'caption', role: 'user', id: message.id, text: '', finished: false });
            }
          }
        } else if (message.type === 'turn_complete') {
          if (active.practiceSignalsEnabled && message.timestamp !== undefined) {
            lastAssistantTurnCompletedAt.current = message.timestamp;
          }
          if (active.captionTimers.size) active.pendingAssistantCaptionRelease = true;
          else finishAssistantCaption();
          setThinking(false);
        } else if (message.type === 'interaction_status') {
          setThinking(message.status === 'IN_PROGRESS');
        } else if (message.type === 'interview_ended') {
          setEndedByInterviewer(true);
        } else if (message.type === 'error') {
          setThinking(false);
          setError(message.message);
        }
      };
      socket.onerror = () => {
        if (connection.current === active) setError('Live interview connection failed.');
      };
      socket.onclose = () => {
        if (connection.current === active) {
          if (!active.finishing) setError(previous => previous || (codingScope
            ? 'The AI interviewer stopped. Your coding timer will continue.'
            : 'The voice connection ended. You can reconnect without starting a new interview.'));
          stop();
        }
      };
    } catch (caught) {
      if (connection.current === active) {
        window.clearTimeout(active.startupTimer);
        connection.current = undefined;
        media.dispose();
        setPhase('idle');
        setError(caught instanceof Error ? caught.message : 'Could not start live interview.');
      }
    }
  }, [stop, voice]);

  const startCodingInterview = useCallback((scope: Pick<CodingInterviewContext, 'roundId' | 'problemId' | 'personaId' | 'practiceSignalsEnabled'>) =>
    start(scope.roundId, undefined, scope, false, scope.practiceSignalsEnabled), [start]);

  const sendCodingContext = useCallback((context: CodingInterviewContext) => {
    const active = connection.current;
    if (!active?.ready || active.finishing || active.socket?.readyState !== WebSocket.OPEN) return false;
    active.socket.send(JSON.stringify({ type: 'coding_context', ...context }));
    return true;
  }, []);

  const sendCodingRunOutcome = useCallback((outcome: {
    roundId: string; problemId: string; passed: boolean; passedCount: number; totalCount: number; runtimeMs?: number;
  }) => {
    const active = connection.current;
    if (!active?.ready || active.finishing || active.socket?.readyState !== WebSocket.OPEN) return false;
    active.socket.send(JSON.stringify({ type: 'coding_run_outcome', ...outcome }));
    return true;
  }, []);

  const sendCodingCheckpoint = useCallback((input: {
    roundId: string; problemId: string; checkpoint: 'initial_approach' | 'first_run' | 'pre_submit';
  }) => {
    const active = connection.current;
    if (!active?.ready || active.finishing || active.socket?.readyState !== WebSocket.OPEN) return false;
    active.socket.send(JSON.stringify({ type: 'coding_checkpoint', ...input }));
    return true;
  }, []);

  const waitForCandidateResponse = useCallback(async (timeoutMs = 30_000) => {
    const active = connection.current;
    if (!active?.ready || active.finishing) return false;
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    while (connection.current === active && active.ready && !active.finishing && Date.now() < deadline) {
      if (latestCaptions.current.some(caption => caption.role === 'user' && caption.finished && caption.text.trim() && caption.timestamp >= startedAt)) return true;
      await new Promise<void>(resolve => window.setTimeout(resolve, 200));
    }
    return false;
  }, []);

  return {
    phase,
    captions: useMemo(() => displayCaptions(captions), [captions]),
    muted,
    micLevel,
    thinking,
    interviewerSpeaking,
    candidateSpeaking,
    billing,
    expiresAt,
    endedByInterviewer,
    error,
    primeAudio,
    start,
    startCodingInterview,
    sendCodingContext,
    sendCodingRunOutcome,
    sendCodingCheckpoint,
    waitForCandidateResponse,
    finish,
    stop,
    toggleMute,
  };
}
