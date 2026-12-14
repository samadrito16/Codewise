import { afterEach, expect, it, vi } from 'vitest';
import { mockInterviewApi } from './mockInterviewApi';

afterEach(() => vi.unstubAllGlobals());

const draft = { transcript: [{ role: 'candidate' as const, content: 'My answer' }] };

function respondWithChunks(...chunks: string[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk === undefined) controller.close();
      else controller.enqueue(encoder.encode(chunk));
    },
  });
  const fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('reads partial frames, skips heartbeats, and requires the saved event for 100 percent', async () => {
  const fetch = respondWithChunks(
    ': keep-alive\n\nevent: prog',
    'ress\ndata: {"percent":50,"activity":"Analyzed 1 of 2 answers"}\n',
    '\nevent: progress\ndata: {"percent":100,"activity":"Premature"}\n\n',
    'event: progress\ndata: {"percent":25,"activity":"Out of order"}\n\n',
    'event: done\ndata: {"percent":100,"activity":"Report ready"}\n\n',
  );
  const update = vi.fn();
  const { signal } = new AbortController();
  await mockInterviewApi.streamLiveInterviewReport('panel', draft, signal, update);
  expect(update.mock.calls).toEqual([
    [{ percent: 50, activity: 'Analyzed 1 of 2 answers' }],
    [{ percent: 100, activity: 'Report ready' }],
  ]);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/mock-interview/panel/complete'), expect.objectContaining({
    method: 'POST', body: JSON.stringify(draft), signal,
  }));
});

it('rejects a disconnected stream even after the saving stage', async () => {
  respondWithChunks('event: progress\ndata: {"percent":95,"activity":"Saving your report"}\n\n');
  await expect(mockInterviewApi.streamLiveInterviewReport('panel', draft, new AbortController().signal, vi.fn()))
    .rejects.toThrow('The report connection ended early');
});

it('surfaces an error sent after report generation starts', async () => {
  respondWithChunks('event: error\ndata: {"message":"Interview storage is temporarily unavailable."}\n\n');
  await expect(mockInterviewApi.streamLiveInterviewReport('panel', draft, new AbortController().signal, vi.fn()))
    .rejects.toThrow('Interview storage is temporarily unavailable.');
});

it('provides a retry message when the connection resets mid-stream', async () => {
  const body = new ReadableStream({
    pull(controller) { controller.error(new TypeError('network error')); },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })));
  await expect(mockInterviewApi.streamLiveInterviewReport('panel', draft, new AbortController().signal, vi.fn()))
    .rejects.toThrow('The report connection ended early');
});
