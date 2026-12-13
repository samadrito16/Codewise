import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { ReasoningEffort } from '../services/aiService';
import { LiveMediaClient } from '../lib/ai/liveMediaClient';
import type { EditorAgentAction } from '../services/aiService';

export type LiveDebriefScope = { roundId: string } | { assessmentId: string; completionReceipt: string } | { contestId: string };
export interface LivePageContext {
  problemId?: string;
  title?: string;
  language?: string;
  code?: string;
  result?: string;
  pendingInputPrompt?: string;
  editorRevision?: string;
}
export type LiveEditorActionResult = { ok: boolean; message: string };
type LiveEditorActionHandler = (action: EditorAgentAction, revision: string, signal: AbortSignal) => Promise<LiveEditorActionResult>;
interface LaunchOptions {
  problemId?: string;
  interviewResumeId?: string;
  debriefScope?: LiveDebriefScope;
  page?: LivePageContext;
}
interface Launch extends LaunchOptions {
  route: string;
  userId?: string;
}
interface Billing {
  creditsUsedInSession: number;
  creditsRemaining: number;
  currentRatePerMin: number;
}
interface Caption {
  id?: number;
  role: 'user' | 'assistant';
  text: string;
  finished: boolean;
  timestamp: number;
}
type ServerEvent =
  | { type: 'ready'; voice: string; maxSessionSeconds: number; voiceFallback?: boolean }
  | ({ type: 'billing_tick' } & Billing)
  | { type: 'error'; message: string }
  | { type: 'audio'; data: string }
  | { type: 'caption'; role: Caption['role']; text: string; finished?: boolean; id?: number; replace?: boolean }
  | { type: 'speech_end'; id: number }
  | { type: 'editor_action'; id: string; revision: string; action: EditorAgentAction }
  | { type: 'editor_action_cancel'; id: string }
  | { type: 'interaction_status'; status: 'IN_PROGRESS' | 'IDLE' }
  | { type: 'interrupted' | 'utterance_complete' | 'turn_complete' };
interface Connection {
  abort: AbortController;
  media: LiveMediaClient;
  socket?: WebSocket;
  ready: boolean;
  screenPaid: boolean;
  screenPending: boolean;
  editorActions: Map<string, AbortController>;
  closeMessage?: string;
}

const pageTitles: Record<string, string> = {
  dashboard: 'Dashboard', problems: 'Problem catalog', mastery: 'Pattern Mastery', review: 'Code Review',
  progress: 'Progress', 'learning-paths': 'Learning Paths', 'daily-challenges': 'Daily Challenges',
  year: 'Year Planner', editor: 'Code editor',
  leaderboard: 'Leaderboard', contests: 'Contest hub', interview: 'Coding round', 'interview-round': 'Live Interview',
  projects: 'DSA Projects',
};

export function useLiveCoach({ route, routeLocked, accountLocked, userId, voice, deeperReasoning, reasoningEffort, onEnd }: {
  route: string;
  routeLocked: boolean;
  accountLocked: boolean;
  userId?: string;
  voice: string;
  deeperReasoning: boolean;
  reasoningEffort?: ReasoningEffort;
  onEnd: () => void;
}) {
  const connection = useRef<Connection>();
  const endCallback = useRef(onEnd);
  endCallback.current = onEnd;
  const [launch, setLaunch] = useState<Launch>();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'ready'>('idle');
  const [message, setMessage] = useState('');
  const [billing, setBilling] = useState<Billing>();
  const [currentVoice, setCurrentVoice] = useState<string>();
  const [thinking, setThinking] = useState(false);
  const [expiresAt, setExpiresAt] = useState<number>();
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [screen, setScreen] = useState<MediaStream>();
  const [screenPending, setScreenPending] = useState(false);
  const [sharePage, setSharePage] = useState(false);
  const editorRoute = route.split('?')[0].replace(/\/$/, '') === '/editor';
  const acceptsEditorActions = useRef(false);
  const editorHandler = useRef<LiveEditorActionHandler>();
  const setLiveEditorActionHandler = useCallback((handler: LiveEditorActionHandler) => {
    editorHandler.current = handler;
    return () => { if (editorHandler.current === handler) editorHandler.current = undefined; };
  }, []);
  const [pageContext, setPageContext] = useState<{ route: string; data: LivePageContext }>();
  const lastPageSend = useRef<{ payload: string; time: number }>();

  const disposeConnection = useCallback(() => {
    const active = connection.current;
    if (!active) return false;
    connection.current = undefined;
    active.abort.abort();
    for (const action of active.editorActions.values()) action.abort();
    active.media.dispose();
    active.socket?.close();
    return active.ready;
  }, []);

  const stop = useCallback((reason = '') => {
    const wasReady = disposeConnection();
    lastPageSend.current = undefined;
    setPhase('idle');
    setMessage(reason);
    setBilling(undefined);
    setCurrentVoice(undefined);
    setThinking(false);
    setExpiresAt(undefined);
    setCaptions([]);
    setPageContext(undefined);
    setSharePage(false);
    setLaunch(previous => previous?.page ? { ...previous, page: undefined } : previous);
    setMuted(false);
    setMicLevel(0);
    setScreen(undefined);
    setScreenPending(false);
    if (wasReady) endCallback.current();
  }, [disposeConnection]);

  // The same route can host a completed scorecard or an active attempt. Only an explicit
  // debrief launch can open on the former, and its scope is verified again on the server.
  const hasDebriefScope = Boolean(launch?.debriefScope && launch.route === route);
  const locked = (accountLocked || routeLocked) && !hasDebriefScope;
  acceptsEditorActions.current = editorRoute && sharePage && !locked && !launch?.debriefScope;
  useLayoutEffect(() => {
    if (!acceptsEditorActions.current) {
      for (const action of connection.current?.editorActions.values() ?? []) action.abort();
    }
  }, [editorRoute, sharePage, locked, launch?.debriefScope]);
  useLayoutEffect(() => {
    if (launch && (locked || launch.userId !== userId
      || (launch.interviewResumeId && launch.route !== route)
      || (launch.debriefScope && launch.route !== route))) {
      stop();
      setOpen(false);
      setLaunch(undefined);
    }
  }, [launch, locked, route, stop, userId]);
  useEffect(() => () => { disposeConnection(); }, [disposeConnection]);

  const show = (options: LaunchOptions = {}) => {
    if ((routeLocked || accountLocked) && !options.debriefScope) return;
    if (connection.current && options.interviewResumeId
      && options.interviewResumeId !== launch?.interviewResumeId) stop();
    if (connection.current && (options.debriefScope || launch?.debriefScope)
        && (options.problemId !== launch?.problemId
          || JSON.stringify(options.debriefScope) !== JSON.stringify(launch?.debriefScope))) stop();
    if (!connection.current) {
      setLaunch({ ...options, route, userId });
      setMessage('');
    }
    setOpen(true);
  };

  function send(payload: object): boolean {
    const active = connection.current;
    if (!active?.ready || active.socket?.readyState !== WebSocket.OPEN || active.socket.bufferedAmount > 512 * 1024) {
      return false;
    }
    active.socket.send(JSON.stringify(payload));
    return true;
  }

  async function start() {
    if (connection.current || !launch || locked || !userId) return;
    setMessage('');
    let media: LiveMediaClient;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
        throw new Error('Live Coach needs microphone support over a secure connection.');
      }
      media = new LiveMediaClient();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The microphone could not be initialized.');
      return;
    }
    const active: Connection = {
      abort: new AbortController(), media, ready: false, screenPaid: false, screenPending: false, editorActions: new Map(),
    };
    connection.current = active;
    setPhase('connecting');
    try {
      await media.startMic((data, rms) => {
        if (connection.current === active && send({ type: 'audio', data })) setMicLevel(rms);
      });
      if (connection.current !== active) return;
      const problemId = launch.interviewResumeId ? undefined : launch.route === route ? launch.problemId
        ?? (pageContext?.route === route ? pageContext.data.problemId : undefined) : undefined;
      const { token } = await apiRequest<{ token: string }>('/ai/live/session', {
        method: 'POST', body: JSON.stringify({
          voice,
          deeperReasoning,
          ...(deeperReasoning && reasoningEffort ? { reasoningEffort } : {}),
          problemId,
          sharePage: launch.interviewResumeId ? false : sharePage,
          debriefScope: launch.debriefScope,
          interview: launch.interviewResumeId ? { resumeId: launch.interviewResumeId } : undefined,
          editor: editorRoute && !launch.debriefScope && !problemId ? true : undefined,
        }),
        signal: active.abort.signal, silent: true,
      });
      if (connection.current !== active) return;
      const base = import.meta.env.VITE_API_BASE_URL || '/api';
      const url = new URL(base.replace(/\/$/, '') + '/ai/live', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url, ['codewise-live', 'ticket.' + token]);
      active.socket = socket;
      socket.onmessage = event => {
        if (connection.current !== active || typeof event.data !== 'string') return;
        const data = JSON.parse(event.data) as ServerEvent;
        switch (data.type) {
          case 'billing_tick':
            active.screenPaid = data.currentRatePerMin === 2;
            setBilling(data);
            break;
          case 'ready':
            active.ready = true;
            setPhase('ready');
            setCurrentVoice(data.voice);
            if (data.voiceFallback) setMessage(`Your saved voice is unavailable. This session is using ${data.voice}.`);
            setExpiresAt(Date.now() + data.maxSessionSeconds * 1000);
            break;
          case 'audio':
            media.play(data.data);
            break;
          case 'interrupted':
            media.interrupt();
            setThinking(false);
            setCaptions(previous => previous.map(turn => turn.role === 'user' || turn.finished ? turn : { ...turn, finished: true }));
            break;
          case 'interaction_status':
            setThinking(data.status === 'IN_PROGRESS');
            break;
          case 'turn_complete':
          case 'utterance_complete':
            setCaptions(previous => previous.map(turn => turn.role === 'user' || turn.finished ? turn : { ...turn, finished: true }));
            break;
          case 'speech_end':
            setCaptions(previous => previous.map(turn => turn.role === 'user' && turn.id === data.id
              ? { ...turn, finished: true } : turn));
            break;
          case 'editor_action': {
            const handler = editorHandler.current;
            if (!acceptsEditorActions.current || !handler) {
              send({ type: 'editor_action_result', id: data.id, ok: false, message: 'The standalone editor is unavailable.' });
              break;
            }
            if (active.editorActions.has(data.id)) break;
            const controller = new AbortController();
            active.editorActions.set(data.id, controller);
            void handler(data.action, data.revision, controller.signal).catch(() => ({
              ok: false, message: 'The editor could not apply the action.',
            })).then(result => {
              if (connection.current === active) send({ type: 'editor_action_result', id: data.id, ...result });
            }).finally(() => active.editorActions.delete(data.id));
            break;
          }
          case 'editor_action_cancel':
            active.editorActions.get(data.id)?.abort();
            break;
          case 'caption':
            if (data.text) setCaptions(previous => {
              const openIndex = previous.findIndex(turn => turn.role === data.role && (data.id !== undefined
                ? turn.id === data.id : data.role === 'assistant' && !turn.finished));
              if (openIndex < 0) {
                return [...previous.slice(-119), {
                  id: data.id, role: data.role, text: data.text, timestamp: Date.now(), finished: Boolean(data.finished),
                }];
              }
              const turn = previous[openIndex];
              return previous.map((item, index) => index === openIndex
                ? { ...turn, text: (data.replace ? data.text : turn.text + data.text).slice(-8192),
                  finished: turn.finished || Boolean(data.finished) } : item);
            });
            break;
          case 'error':
            active.closeMessage = data.message;
            media.interrupt();
            break;
        }
      };
      socket.onclose = () => {
        if (connection.current === active) {
          stop(active.closeMessage || 'Live Coach disconnected.');
          setOpen(true);
        }
      };
    } catch (error) {
      if (connection.current !== active) return;
      stop(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Microphone permission was denied.'
        : error instanceof Error ? error.message : 'Live Coach could not start.');
    }
  }

  useEffect(() => {
    if (phase !== 'ready' || locked) return;
    if (launch?.interviewResumeId) return;
    const data = launch?.debriefScope
      ? { problemId: launch.problemId, ...launch.page }
      : pageContext?.route === route ? pageContext.data : { title: pageTitles[route.split(/[/?]/)[1]] ?? 'Codewise' };
    const payload = JSON.stringify({
      type: 'context_update', problemId: data.problemId,
      ...(sharePage || launch?.debriefScope ? data : {}),
    });
    if (payload === lastPageSend.current?.payload) return;
    const timer = window.setTimeout(() => {
      if (send(JSON.parse(payload))) lastPageSend.current = { payload, time: Date.now() };
    }, Math.max(0, 1050 - (Date.now() - (lastPageSend.current?.time ?? 0))));
    return () => window.clearTimeout(timer);
  }, [phase, locked, launch, pageContext, route, sharePage]);

  const setPage = useCallback((pageRoute: string, data: LivePageContext) => {
    setPageContext({ route: pageRoute, data });
  }, []);

  function toggleMute() {
    if (!connection.current?.ready) return;
    connection.current.media.setMuted(!muted);
    if (!muted) send({ type: 'audio_end' });
    setMuted(!muted);
    setMicLevel(0);
  }

  async function toggleScreen() {
    const active = connection.current;
    if (!active?.ready || active.screenPending) return;
    const endScreen = () => {
      if (connection.current !== active) return;
      active.media.stopScreen();
      active.screenPaid = false;
      if (!send({ type: 'screen_state', active: false })) stop('The screen-share state could not be updated.');
      setScreen(undefined);
    };
    if (screen) return endScreen();
    try {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error('Screen sharing is unavailable in this browser.');
      active.screenPending = true;
      setScreenPending(true);
      setMessage('');
      const stream = await active.media.startScreen(data => active.screenPaid && send({ type: 'video', data }), endScreen);
      if (connection.current !== active || !stream) return;
      if (!send({ type: 'screen_state', active: true })) return endScreen();
      setScreen(stream);
    } catch (error) {
      if (connection.current !== active) return;
      setMessage(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Screen sharing was cancelled or denied.'
        : error instanceof Error ? error.message : 'Screen sharing could not start.');
    } finally {
      if (connection.current === active) {
        active.screenPending = false;
        setScreenPending(false);
      }
    }
  }

  return {
    open, show, collapse: () => setOpen(false), reopen: () => setOpen(true), start, stop,
    phase, message, billing, voice: currentVoice ?? voice, deeperReasoning, reasoningEffort, thinking, expiresAt, captions, muted, micLevel,
    screen, screenPending, toggleMute, toggleScreen, sharePage, setSharePage, setPage, setLiveEditorActionHandler,
    locked, debrief: Boolean(launch?.debriefScope),
    interview: Boolean(launch?.interviewResumeId),
    sendText: (text: string) => send({ type: 'text', text }),
  };
}
