import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StoredInterviewSession } from '../../lib/mockInterviewApi';
import { InterviewProgress } from './InterviewProgress';

function session(day: number, structure: number, correctness?: number): StoredInterviewSession {
  return {
    id: String(day),
    status: 'completed',
    endedAt: new Date(2026, 11, day, 12).toISOString(),
    reportSummary: {
      overallScore: null,
      hireSignal: null,
      skills: { structure, correctness, depth: 5, specificity: 6, clarity: 7 },
    },
  } as StoredInterviewSession;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('covers one missed day, compares weekly structure and leaves missing radar values unrated', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 10, 12));
  render(<InterviewProgress reduceMotion sessions={[session(10, 3.6), session(8, 3.2, 4), session(5, 2.6)]} />);

  expect(screen.getByText('2 practice days')).toBeTruthy();
  expect(screen.getByText('This week’s freeze covered a missed day.')).toBeTruthy();
  expect(screen.getByText('Structure improved from 2.6 to 3.4 out of 10.')).toBeTruthy();
  const correctness = within(screen.getByRole('row', { name: /correctness/i }));
  expect(correctness.getByText('Unrated')).toBeTruthy();
  expect(correctness.getByText('4.0')).toBeTruthy();
});
