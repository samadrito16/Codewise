// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useEditorAgent } from './useEditorAgent';
import { streamEditorAgent } from '../services/aiService';

const mocks = vi.hoisted(() => ({
  rewrite: vi.fn(), refresh: vi.fn(), liveHandler: vi.fn(), locked: false,
}));
vi.mock('../context/AiContext', () => ({ useAi: () => ({
  liveCoach: { setLiveEditorActionHandler: mocks.liveHandler }, canUseMode: () => true,
  refreshStatus: mocks.refresh, status: { isProctoredSession: mocks.locked },
}) }));
vi.mock('../services/aiService', () => ({ streamEditorAgent: vi.fn() }));
vi.mock('../lib/ai/liveEditorEffects', () => ({
  LiveEditorEffects: class {
    constructor(_editor: unknown, _monaco: unknown, readonly model: unknown) {}
    trackedMarkers = [];
    rewrite = mocks.rewrite;
    dispose() {}
  },
}));

const edit = { startLine: 1, endLine: 1, oldText: 'a', newText: 'b', explanation: 'Update the value.' };
const reply = (autoRun = false) => ({
  summary: 'Updated the value.', actions: [{ type: 'rewrite' as const, edits: [edit], autoRun, stdin: '42' }],
  maskedSecrets: [], status: 'ok' as const,
});
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.rewrite.mockResolvedValue(1);
  mocks.locked = false;
});

function setup(openPanel?: () => void) {
  const model = { getValue: () => 'a', getVersionId: () => 1 };
  const instance = { getModel: () => model, onDidChangeModel: () => ({ dispose() {} }),
    updateOptions: vi.fn(), trigger: vi.fn(), addAction: vi.fn(() => ({ dispose() {} })),
    getSelection: () => ({ isEmpty: () => false, startLineNumber: 1, endLineNumber: 1, endColumn: 2 }) };
  const execute = vi.fn().mockResolvedValue({ ok: true, message: 'Ran code' });
  const context = { code: 'a', language: 'python', revision: 'initial', running: false, execute, openPanel };
  const hook = renderHook(props => useEditorAgent(props), { initialProps: context });
  act(() => hook.result.current.mount(instance as never, {} as never));
  const submit = async () => {
    let request!: Promise<void>;
    act(() => { request = hook.result.current.submit('Fix this'); });
    await waitFor(() => expect(hook.result.current.pendingEdit).toBeDefined());
    return { request };
  };
  return { ...hook, context, execute, model, submit, instance };
}

it('reviews before accepting and carries run authorization and stdin through', async () => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply(true));
  const { result, submit, execute } = setup();
  const { request } = await submit();
  expect(mocks.rewrite).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  await act(async () => { result.current.decideReview(true); await request; });
  expect(mocks.rewrite).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledWith({ stdin: '42' });
});

it('rejects without a buffer mutation or execution', async () => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply(true));
  const { result, submit, execute } = setup();
  const { request } = await submit();
  await act(async () => { result.current.decideReview(false); await request; });
  expect(mocks.rewrite).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(result.current.turns.at(-1)?.notice).toBe('Edit rejected.');
});

it('checks the console snapshot again at acceptance', async () => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply());
  const { result, context, rerender, submit } = setup();
  const { request } = await submit();
  rerender({ ...context, revision: 'changed' });
  await act(async () => { result.current.decideReview(true); await request; });
  expect(mocks.rewrite).not.toHaveBeenCalled();
  expect(result.current.turns.at(-1)?.notice).toMatch(/editor or console changed/i);
});

it.each([false, true])('bounds a repair session and stops after a successful or repeated failure (%s)', async repeat => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply(true)).mockResolvedValueOnce(reply(true));
  const { result, submit, execute } = setup();
  const failure = { ok: true, message: 'Run failed', failure: { code: 'a', error: 'NameError' } };
  execute.mockResolvedValueOnce(failure).mockResolvedValueOnce(repeat ? failure : { ok: true, message: 'Ran code' });
  const { request } = await submit();
  act(() => result.current.decideReview(true));
  await waitFor(() => expect(result.current.turns.at(-1)?.attemptBadge).toBe('Fix attempt 1/2'));
  await act(async () => { result.current.decideReview(true); await request; });
  expect(streamEditorAgent).toHaveBeenCalledTimes(2);
  expect(vi.mocked(streamEditorAgent).mock.calls[1][0]).toMatchObject({ consoleError: 'NameError', singleAttempt: true });
  expect(execute).toHaveBeenCalledTimes(2);
  if (repeat) expect(result.current.turns.at(-1)?.notice).toMatch(/same error/);
});

it('stops a follow-up request without applying a further action', async () => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply(true)).mockImplementationOnce((_data, signal) =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  const { result, submit, execute } = setup();
  execute.mockResolvedValueOnce({ ok: true, message: 'Failed', failure: { code: 'a', error: 'NameError' } });
  const { request } = await submit();
  act(() => result.current.decideReview(true));
  await waitFor(() => expect(streamEditorAgent).toHaveBeenCalledTimes(2));
  await act(async () => { result.current.stop(); await request; });
  expect(vi.mocked(streamEditorAgent).mock.calls[1][1].aborted).toBe(true);
  expect(mocks.rewrite).toHaveBeenCalledOnce();
});

it('does not continue a fix session after credit exhaustion', async () => {
  vi.mocked(streamEditorAgent).mockResolvedValueOnce(reply(true))
    .mockRejectedValueOnce(Object.assign(new Error('Credits exhausted'), { status: 402 }));
  const { result, submit, execute } = setup();
  execute.mockResolvedValueOnce({ ok: true, message: 'Failed', failure: { code: 'a', error: 'NameError' } });
  const { request } = await submit();
  await act(async () => { result.current.decideReview(true); await request; });
  expect(streamEditorAgent).toHaveBeenCalledTimes(2);
  expect(result.current.turns.at(-1)?.notice).toBe('Credits exhausted');
});

it('registers selection actions and sends the seeded selection with the full source', async () => {
  const openPanel = vi.fn();
  const { result, instance } = setup(openPanel);
  expect(instance.addAction).toHaveBeenCalledTimes(5);
  const actions = instance.addAction.mock.calls as unknown as [{ precondition: string; run: () => void }][];
  expect(actions.every(([action]) => action.precondition === 'editorHasSelection')).toBe(true);
  act(() => actions[0][0].run());
  expect(openPanel).toHaveBeenCalledOnce();
  expect(result.current.quickDraft?.prompt).toBe('Explain the selected code.');
  vi.mocked(streamEditorAgent).mockResolvedValueOnce({ ...reply(), actions: [] });
  await act(async () => { await result.current.submit(result.current.quickDraft!.prompt); });
  expect(streamEditorAgent).toHaveBeenCalledWith(expect.objectContaining({
    code: 'a', selection: { startLine: 1, endLine: 1 },
  }), expect.anything(), expect.any(Function));
});
