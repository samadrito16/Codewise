import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch, setApiAuthTokenGetter } from './api';

describe('apiFetch multipart requests', () => {
  afterEach(() => {
    setApiAuthTokenGetter(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lets the browser set the multipart boundary for FormData', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const body = new FormData();
    body.append('resume', new Blob(['resume text']), 'resume.txt');

    await apiFetch('/ai/interview/resume', { method: 'POST', body, silent: true });

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(options.headers).has('Content-Type')).toBe(false);
  });

  it('continues to mark JSON request bodies as application/json', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/ai/live/session', { method: 'POST', body: JSON.stringify({ voice: 'Aoede' }), silent: true });

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(options.headers).get('Content-Type')).toBe('application/json');
  });

  it('throws ApiError with string error message for { error: string } 503 payloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'The interviewer is busy. Please try again.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiFetch('/interview/demo/answer', { method: 'POST', body: JSON.stringify({ text: 'hello' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      message: 'The interviewer is busy. Please try again.',
      status: 503,
      code: undefined,
    } satisfies Partial<ApiError>);
  });

  it('preserves object error message, code, and SESSION_EXPIRED event behavior', async () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Session expired', code: 'SESSION_EXPIRED' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiFetch('/mock-interview/sessions')).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Session expired',
      status: 401,
      code: 'SESSION_EXPIRED',
    } satisfies Partial<ApiError>);

    const expiredEvents = dispatchSpy.mock.calls.filter(
      ([event]) => event instanceof CustomEvent && event.type === 'Codewise:session-expired',
    );
    expect(expiredEvents).toHaveLength(1);
  });
});
