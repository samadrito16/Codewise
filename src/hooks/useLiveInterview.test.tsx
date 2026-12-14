import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLiveInterview } from './useLiveInterview';
import { apiRequest } from '../lib/api';

const { play, interrupt, setMuted, dispose, startMic } = vi.hoisted(() => ({
  play: vi.fn(), interrupt: vi.fn(), setMuted: vi.fn(), dispose: vi.fn(), startMic: vi.fn(async () => {}),
}));

vi.mock('../lib/api', () => ({ apiRequest: vi.fn(async () => ({ token: 'ticket' })) }));
vi.mock('../lib/ai/liveMediaClient', () => ({
  LiveMediaClient: class {
    startMic = startMic;
    play = play;
    interrupt = interrupt;
    setMuted = setMuted;
    dispose = dispose;
  },
}));

class InterviewSocket {
  static OPEN = 1;
  static latest: InterviewSocket;
  readyState = InterviewSocket.OPEN;
  send = vi.fn();
  close = vi.fn();
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  constructor() { InterviewSocket.latest = this; }
  emit(event: object) { this.onmessage?.({ data: JSON.stringify(event) }); }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('releases a launch waiting on microphone permission when setup times out', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  startMic.mockImplementationOnce(() => new Promise<void>(() => {}));
  const { result } = renderHook(useLiveInterview);
  let pending!: Promise<void>;
  act(() => { pending = result.current.start('qa'); });
  expect(result.current.phase).toBe('connecting');
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); await pending; });
  expect(result.current.phase).toBe('idle');
  expect(result.current.error).toContain('Microphone setup timed out');
  expect(apiRequest).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalled();
});

it('requests the selected voice on a mock interview ticket', async () => {
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(() => useLiveInterview('Charon'));
  await act(() => result.current.start('session-voice', 'context-voice'));
  expect(apiRequest).toHaveBeenLastCalledWith('/ai/live/session', expect.objectContaining({
    body: JSON.stringify({ mockInterview: { sessionId: 'context-voice' }, voice: 'Charon' }),
  }));
});

it('clears queued playback on interruption and preserves late input when finishing', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.start('session-1'));
  const socket = InterviewSocket.latest;
  act(() => {
    socket.emit({ type: 'ready', maxSessionSeconds: 300 });
    socket.emit({ type: 'caption', role: 'assistant', text: 'How would you start?' });
    socket.emit({ type: 'audio', data: 'AAAA' });
    socket.emit({ type: 'speech_start' });
    socket.emit({ type: 'interrupted' });
    socket.emit({ type: 'turn_complete' });
    socket.emit({ type: 'caption', role: 'user', id: 1, text: 'First I would', replace: true });
    socket.emit({ type: 'speech_end', id: 1 });
  });
  expect(play).toHaveBeenCalledWith('AAAA');
  expect(interrupt).toHaveBeenCalledTimes(1);
  expect(result.current.captions[0]).toMatchObject({ role: 'assistant', interrupted: true });
  expect(result.current.captions.find((caption) => caption.role === 'user')).not.toHaveProperty('speechStartedAt');

  act(() => result.current.toggleMute());
  expect(setMuted).toHaveBeenLastCalledWith(true);
  expect(socket.send).toHaveBeenLastCalledWith('{"type":"audio_end"}');
  let finish!: ReturnType<typeof result.current.finish>;
  act(() => { finish = result.current.finish(); });
  await act(async () => {
    socket.emit({ type: 'caption', role: 'user', id: 1, text: 'First I would confirm the scope.', replace: true, finished: true });
    socket.emit({ type: 'audio', data: 'BBBB' });
    socket.emit({ type: 'caption', role: 'assistant', text: 'Thanks' });
    await vi.advanceTimersByTimeAsync(1500);
  });
  const captions = await finish;
  expect(captions.map(({ role, text }) => [role, text])).toEqual([
    ['assistant', 'How would you start?'],
    ['user', 'First I would confirm the scope.'],
  ]);
  expect(play).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('reveals a panel transcript segment when its scheduled audio starts', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  play.mockReturnValueOnce(120);
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.start('panel-sync'));
  const socket = InterviewSocket.latest;
  act(() => {
    socket.emit({ type: 'ready', maxSessionSeconds: 300 });
    socket.emit({ type: 'audio', data: 'AAAA', caption: 'Maya speaking. What would you prioritize?' });
    socket.emit({ type: 'turn_complete' });
  });
  expect(result.current.captions).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(119); });
  expect(result.current.captions).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.captions).toMatchObject([
    { role: 'assistant', text: 'Maya speaking. What would you prioritize?', finished: true },
  ]);
});

it('starts a scoped coding ticket and sends only problem context, aggregate outcomes, and checkpoints', async () => {
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.startCodingInterview({
    roundId: 'round-1', problemId: 'problem-1', personaId: 'skeptical_staff_engineer',
  }));
  expect(apiRequest).toHaveBeenLastCalledWith('/ai/live/session', expect.objectContaining({
    body: JSON.stringify({ codingInterview: {
      roundId: 'round-1', problemId: 'problem-1', personaId: 'skeptical_staff_engineer',
    } }),
  }));

  const socket = InterviewSocket.latest;
  act(() => socket.emit({ type: 'ready', maxSessionSeconds: 2700 }));
  act(() => {
    result.current.sendCodingContext({ roundId: 'round-1', problemId: 'problem-1', language: 'python', code: 'print(1)' });
    result.current.sendCodingRunOutcome({ roundId: 'round-1', problemId: 'problem-1', passed: false, passedCount: 1, totalCount: 2 });
    result.current.sendCodingCheckpoint({ roundId: 'round-1', problemId: 'problem-1', checkpoint: 'first_run' });
  });
  expect(socket.send.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
    { type: 'coding_context', roundId: 'round-1', problemId: 'problem-1', language: 'python', code: 'print(1)' },
    { type: 'coding_run_outcome', roundId: 'round-1', problemId: 'problem-1', passed: false, passedCount: 1, totalCount: 2 },
    { type: 'coding_checkpoint', roundId: 'round-1', problemId: 'problem-1', checkpoint: 'first_run' },
  ]);
  expect(JSON.stringify(socket.send.mock.calls)).not.toMatch(/editor_action|hiddenInput|expected/);
});

it('captures in-memory speech timing only for a session that opted into practice signals', async () => {
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.startCodingInterview({
    roundId: 'round-signals', problemId: 'problem-1', practiceSignalsEnabled: true,
  }));
  const socket = InterviewSocket.latest;
  act(() => {
    socket.emit({ type: 'ready', maxSessionSeconds: 2700 });
    socket.emit({ type: 'turn_complete', timestamp: 10_000 });
    socket.emit({ type: 'speech_start', id: 1, timestamp: 10_250 });
    socket.emit({ type: 'caption', role: 'user', id: 1, text: 'I would first clarify constraints.', replace: true });
    socket.emit({ type: 'speech_end', id: 1, timestamp: 20_250 });
  });
  expect(result.current.captions.find((caption) => caption.role === 'user')).toMatchObject({
    speechStartedAt: 10_250,
    speechEndedAt: 20_250,
    responseLatencyMs: 250,
  });
});

it('preserves the mock interview transcript when reconnecting with the same live context', async () => {
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);

  await act(() => result.current.start('session-2', 'context-2'));
  const firstSocket = InterviewSocket.latest;
  act(() => {
    firstSocket.emit({ type: 'ready', maxSessionSeconds: 600 });
    firstSocket.emit({ type: 'caption', role: 'user', id: 1, text: 'My approach is...', replace: true, finished: true });
  });
  firstSocket.readyState = 3;
  act(() => firstSocket.onclose?.());
  expect(result.current.captions).toHaveLength(1);

  await act(() => result.current.start('session-2', 'context-2', undefined, true));
  act(() => InterviewSocket.latest.emit({ type: 'ready', maxSessionSeconds: 600 }));
  expect(result.current.captions).toHaveLength(1);
  expect(apiRequest).toHaveBeenLastCalledWith('/ai/live/session', expect.objectContaining({
    body: JSON.stringify({ mockInterview: { sessionId: 'context-2' } }),
  }));
});

it('groups adjacent answers after interim replacements and separates panelists', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.start('session-1'));
  const socket = InterviewSocket.latest;
  act(() => {
    socket.emit({ type: 'ready', maxSessionSeconds: 300 });
    for (const [id, text] of [[1, 'What?'], [2, 'I'], [2, "I cannot hear you."], [3, 'Hello?']]) {
      socket.emit({ type: 'caption', role: 'user', id, text, replace: true });
    }
    socket.emit({ type: 'speech_end', id: 3 });
  });
  expect(result.current.thinking).toBe(true);
  act(() => {
    play.mockReturnValue(0);
    socket.emit({ type: 'audio', speaker: 'Mr. Rao', data: 'AAAA', caption: 'Mr. Rao speaking. Yes.' });
    socket.emit({ type: 'audio', speaker: 'Jordan', data: 'AAAA', caption: 'Jordan speaking. Hello.' });
    socket.emit({ type: 'turn_complete' });
    vi.advanceTimersByTime(1);
  });
  expect(result.current.captions.every(c => c.role !== 'assistant' || c.finished)).toBe(true);
  expect(result.current.thinking).toBe(false);
  expect(result.current.captions.map(c => c.text)).toEqual([
    'What? I cannot hear you. Hello?', 'Mr. Rao speaking. Yes.', 'Jordan speaking. Hello.',
  ]);
  act(() => socket.emit({ type: 'speech_end', id: 4 }));
  act(() => vi.advanceTimersByTime(30_000));
  expect(result.current.thinking).toBe(false);
  expect(result.current.error).toContain('speak again');
});

it('keeps delayed dictation in speech order and waits for the final words before reporting', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', InterviewSocket);
  vi.stubGlobal('AudioContext', vi.fn());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  const { result } = renderHook(useLiveInterview);
  await act(() => result.current.start('session-1'));
  const socket = InterviewSocket.latest;
  act(() => {
    socket.emit({ type: 'ready', maxSessionSeconds: 300 });
    socket.emit({ type: 'speech_end', id: 1, dictating: true });
    socket.emit({ type: 'caption', role: 'assistant', text: 'And then?' });
    socket.emit({ type: 'turn_complete' });
    socket.emit({ type: 'speech_end', id: 2, dictating: true });
    socket.emit({ type: 'caption', role: 'user', id: 2, text: 'I, I tried again.', replace: true, finished: true });
  });
  expect(result.current.captions[0].finished).toBe(false);
  let report!: ReturnType<typeof result.current.finish>;
  act(() => { report = result.current.finish(); });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    expect(dispose).not.toHaveBeenCalled();
    socket.emit({ type: 'caption', role: 'user', id: 1, text: 'Um, I did, uh, a prototype.', replace: true, finished: true });
    await vi.advanceTimersByTimeAsync(100);
  });
  expect((await report).map(c => c.text)).toEqual(['Um, I did, uh, a prototype.', 'And then?', 'I, I tried again.']);
});
