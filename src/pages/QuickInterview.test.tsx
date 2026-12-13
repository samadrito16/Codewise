import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QuickInterview, { DEMO_OPENING_PROMPT } from './QuickInterview';

function renderQuickInterview(initialEntry = '/quick-interview') {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <QuickInterview />
    </MemoryRouter>,
  );
}

function mockMatchMedia(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe('QuickInterview', () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the calm lobby without auto-starting and reads optional ?sessionId=', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview('/quick-interview?sessionId=custom-42');

    expect(screen.getByText('Priya Nair · Senior Software Engineer')).toBeTruthy();
    expect(screen.getByText('Warm, structured')).toBeTruthy();
    expect(screen.getByText('2/5')).toBeTruthy();
    expect(screen.getByText('5-minute quick practice')).toBeTruthy();
    expect(screen.getByText('up to 5 questions')).toBeTruthy();
    expect(screen.getByText('Coach mode · hints allowed')).toBeTruthy();
    expect(screen.getByText('This is practice. Nothing is judged until the end.')).toBeTruthy();

    const sessionInput = screen.getByLabelText('Session ID') as HTMLInputElement;
    expect(sessionInput.value).toBe('custom-42');

    expect(screen.getByRole('button', { name: /Start 5-minute interview/ })).toBeTruthy();
    expect(screen.queryByLabelText('Your answer')).toBeNull();
    expect(screen.getByText('AI interviewer, for practice. Scores are estimates.')).toBeTruthy();
    expect(screen.getByText('We score what you say, not your accent or grammar.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('defaults session ID to demo and enters the room with the opening prompt on explicit Start', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();

    const sessionInput = screen.getByLabelText('Session ID') as HTMLInputElement;
    expect(sessionInput.value).toBe('demo');

    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    expect(screen.getByText(DEMO_OPENING_PROMPT)).toBeTruthy();
    expect(screen.getByText('Listening')).toBeTruthy();
    expect(screen.getByLabelText('Your answer')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('submits answer to /api/interview/demo/answer, shows thinking & typing pacing, and blocks double-submit', async () => {
    vi.useFakeTimers();

    let resolveFetch!: (value: Response) => void;
    const fetchPromise = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = vi.fn().mockReturnValue(fetchPromise);
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    const textarea = screen.getByLabelText('Your answer') as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: { value: 'I built an event-driven ingestion pipeline and owned the retry queue.' },
    });

    const submitBtn = screen.getByRole('button', { name: /Send answer/ }) as HTMLButtonElement;
    fireEvent.click(submitBtn);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(requestUrl).toMatch(/\/api\/interview\/demo\/answer$/);
    expect(requestInit.method).toBe('POST');
    expect(JSON.parse(requestInit.body as string)).toEqual({
      text: 'I built an event-driven ingestion pipeline and owned the retry queue.',
    });

    // While API call is in-flight: presence is Thinking and button is disabled
    expect(screen.getByText('Thinking')).toBeTruthy();
    const thinkingBtn = screen.getByRole('button', { name: /Thinking/ }) as HTMLButtonElement;
    expect(thinkingBtn.disabled).toBe(true);

    // Resolve API response -> transitions to Speaking + typing indicator
    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({
            say: 'How did you handle dead-letter messages in that retry queue?',
            action: 'follow_up',
            done: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    expect(screen.getByText('Speaking')).toBeTruthy();
    expect(screen.getByText('Priya is typing…')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Send answer/ }) as HTMLButtonElement).disabled).toBe(true);

    // Advance past typing delay -> reveals reply and returns to Listening
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(screen.getByText('How did you handle dead-letter messages in that retry queue?')).toBeTruthy();
    expect(screen.getByText('Listening')).toBeTruthy();
  });

  it('skips typing delay immediately when prefers-reduced-motion is active and tolerates missing matchMedia', async () => {
    mockMatchMedia(true);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          say: 'What metric did you track to verify reliability?',
          action: 'follow_up',
          done: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'I led the backend API migration.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));

    expect(await screen.findByText('What metric did you track to verify reliability?')).toBeTruthy();
    expect(screen.queryByText('Priya is typing…')).toBeNull();

    cleanup();
    vi.stubGlobal('matchMedia', undefined);
    renderQuickInterview();
    expect(screen.getByRole('button', { name: /Start 5-minute interview/ })).toBeTruthy();
  });

  it('keeps the transcript drawer collapsed by default and toggles open on click', async () => {
    mockMatchMedia(true);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          say: 'Tell me more about the database schema.',
          action: 'follow_up',
          done: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    const transcriptToggle = screen.getByRole('button', { name: /Transcript/ });
    expect(transcriptToggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('quick-interview-transcript')).toBeNull();

    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'We partitioned events by tenant ID.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));

    await screen.findByText('Tell me more about the database schema.');
    expect(screen.queryByText('We partitioned events by tenant ID.')).toBeNull();

    fireEvent.click(transcriptToggle);
    expect(transcriptToggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('quick-interview-transcript')).toBeTruthy();
    expect(screen.getByText('We partitioned events by tenant ID.')).toBeTruthy();
  });

  it('supports calm controls: I need a moment, Repeat the question, and End early confirmation', () => {
    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    // I need a moment
    fireEvent.click(screen.getByRole('button', { name: /I need a moment/ }));
    expect(screen.getByText(/Coach mode is paused/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.queryByText(/Coach mode is paused/)).toBeNull();

    // Repeat the question
    fireEvent.click(screen.getByRole('button', { name: /Repeat the question/ }));
    expect(screen.getByText('Repeated (1)')).toBeTruthy();

    // End early confirmation -> cancel then confirm
    fireEvent.click(screen.getByRole('button', { name: /End early/ }));
    expect(screen.getByRole('alertdialog', { name: 'Confirm ending early' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep practicing' }));
    expect(screen.queryByRole('alertdialog', { name: 'Confirm ending early' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /End early/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm end early' }));
    expect(screen.getByText('Session ended early')).toBeTruthy();
    expect((screen.getByLabelText('Your answer') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Send answer/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('preserves draft text on 503 error and allows retrying', async () => {
    mockMatchMedia(true);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'The interviewer is busy. Please try again.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            say: 'Got it — how did you benchmark throughput?',
            action: 'follow_up',
            done: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    const textarea = screen.getByLabelText('Your answer') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'My draft answer should not be lost.' } });
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The interviewer is busy. Please try again.');
    expect(textarea.value).toBe('My draft answer should not be lost.');

    // Retry succeeds and clears error
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));
    expect(await screen.findByText('Got it — how did you benchmark throughput?')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('disables submission and shows completion state when done is true', async () => {
    mockMatchMedia(true);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          say: 'Thanks for walking me through your project — that wraps up our 5 minutes.',
          action: 'end_interview',
          done: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));

    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'Final summary of my project impact.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));

    expect(
      await screen.findByText('Thanks for walking me through your project — that wraps up our 5 minutes.'),
    ).toBeTruthy();
    expect(screen.getByText('Practice complete')).toBeTruthy();
    expect((screen.getByLabelText('Your answer') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Send answer/ }) as HTMLButtonElement).disabled).toBe(true);

    // Can return cleanly to lobby
    fireEvent.click(screen.getByRole('button', { name: /Back to lobby/ }));
    expect(screen.getByRole('button', { name: /Start 5-minute interview/ })).toBeTruthy();
  });

  it('clears pending typing timeout on unmount without errors', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ say: 'Follow up question', action: 'follow_up', done: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const view = renderQuickInterview();
    fireEvent.click(screen.getByRole('button', { name: /Start 5-minute interview/ }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Answer text' } });
    fireEvent.click(screen.getByRole('button', { name: /Send answer/ }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Priya is typing…')).toBeTruthy();

    view.unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  });
});
