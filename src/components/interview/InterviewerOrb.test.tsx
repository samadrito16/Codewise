import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import InterviewerOrb, { resolveInterviewerOrbMode } from './InterviewerOrb';
import SmoothTranscriptText from './SmoothTranscriptText';

vi.mock('thinking-orbs', () => ({
  ThinkingOrb: ({ state, size, paused, 'aria-label': ariaLabel }: Record<string, unknown>) => (
    <span
      data-testid="thinking-orb-mock"
      data-state={String(state)}
      data-size={String(size)}
      data-paused={String(Boolean(paused))}
      aria-label={String(ariaLabel ?? '')}
    />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('resolveInterviewerOrbMode', () => {
  it('maps live interview phases and speaking flags to orb modes', () => {
    expect(resolveInterviewerOrbMode({ phase: 'idle' })).toBe('idle');
    expect(resolveInterviewerOrbMode({ phase: 'connecting' })).toBe('connecting');
    expect(resolveInterviewerOrbMode({ phase: 'finishing' })).toBe('connecting');
    expect(resolveInterviewerOrbMode({ phase: 'ready', interviewerSpeaking: true })).toBe('speaking');
    expect(resolveInterviewerOrbMode({ phase: 'ready', thinking: true })).toBe('thinking');
    expect(resolveInterviewerOrbMode({ phase: 'ready', candidateSpeaking: true })).toBe('listening');
    expect(resolveInterviewerOrbMode({ phase: 'ready' })).toBe('listening');
  });
});

describe('InterviewerOrb', () => {
  it('maps modes to the expected ThinkingOrb states', () => {
    const { rerender } = render(<InterviewerOrb mode="speaking" size={32} />);
    expect(screen.getByTestId('thinking-orb-mock').getAttribute('data-state')).toBe('composing');
    expect(screen.getByTestId('thinking-orb-mock').getAttribute('data-size')).toBe('32');

    rerender(<InterviewerOrb mode="thinking" size={20} />);
    expect(screen.getByTestId('thinking-orb-mock').getAttribute('data-state')).toBe('working');

    rerender(<InterviewerOrb mode="idle" size={20} />);
    expect(screen.getByTestId('thinking-orb-mock').getAttribute('data-state')).toBe('breathing');
  });
});

describe('SmoothTranscriptText', () => {
  it('reveals streaming words progressively and shows an inline ThinkingOrb until finished', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <SmoothTranscriptText text="Hello there how are you" finished={false} role="assistant" />,
    );

    expect(container.textContent).toBe('Hello ');
    expect(screen.getByTestId('thinking-orb-mock').getAttribute('data-state')).toBe('composing');

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(container.textContent).toContain('there');

    rerender(<SmoothTranscriptText text="Hello there how are you" finished={true} role="assistant" />);
    expect(container.textContent).toBe('Hello there how are you');
    expect(screen.queryByTestId('thinking-orb-mock')).toBeNull();
  });
});
