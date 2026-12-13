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

function setup() {
  const model = { getValue: () => 'a', getVersionId: () => 1 };
  const instance = { getModel: () => model, onDidChangeModel: () => ({ dispose() {} }),
    updateOptions: vi.fn(), trigger: vi.fn() };
  const execute = vi.fn().mockResolvedValue({ ok: true, message: 'Ran code' });
  const context = { code: 'a', language: 'python', revision: 'initial', running: false, execute };
  const hook = renderHook(props => useEditorAgent(props), { initialProps: context });
  act(() => hook.result.current.mount(instance as never, {} as never));
  const submit = async () => {
    let request!: Promise<void>;
    act(() => { request = hook.result.current.submit('Fix this'); });
    await waitFor(() => expect(hook.result.current.pendingEdit).toBeDefined());
    return { request };
  };
  return { ...hook, context, execute, model, submit };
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
