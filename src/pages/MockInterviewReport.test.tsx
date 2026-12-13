import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MockInterviewReport from './MockInterviewReport';
import { mockInterviewApi } from '../lib/mockInterviewApi';

vi.mock('../lib/mockInterviewApi', () => ({
  mockInterviewApi: {
    getReport: vi.fn(),
    submitFeedback: vi.fn(),
    saveItemFeedback: vi.fn(),
    deleteSession: vi.fn(),
  },
}));

describe('MockInterviewReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the full-width report layout and renders interview scores out of 10', async () => {
    const reportResponse: Awaited<ReturnType<typeof mockInterviewApi.getReport>> = {
      session: {
        id: 'session-1',
        userId: 'user-1',
        resumeId: null,
        role: 'Frontend Engineer',
        level: 'mid',
        interviewType: 'mixed',
        format: 'panel',
        speakers: [
          { name: 'Maya', role: 'Hiring manager' },
          { name: 'Jordan', role: 'Role specialist' },
        ],
        lengthPreset: 'focused',
        jobDescription: null,
        plan: { opening_greeting: 'Welcome.', questions: [] },
        currentQuestionIndex: 1,
        followupsUsed: 0,
        status: 'completed',
        totalInputTokens: 10,
        totalOutputTokens: 20,
        totalCostMicroUsd: 100,
        startedAt: '2026-12-10T00:00:00.000Z',
        endedAt: '2026-12-10T00:10:00.000Z',
      },
      evaluations: [{
        id: 'evaluation-1',
        sessionId: 'session-1',
        questionIndex: 0,
        questionText: 'How do you improve frontend performance?',
        phase: 'technical_depth',
        evaluation: {
          scores: { relevance: 9, structure: 8, specificity: 7, clarity: 10 },
          strengths: ['Clear explanation'],
          gaps: ['Add more tradeoffs'],
          evidence_quotes: ['I measured the interaction delay.'],
          scoreEvidence: {
            relevance: [{ messageId: 'message-2', start: 2, end: 10, kind: 'quote' }],
            structure: [{ messageId: 'message-2', start: 11, end: 32, kind: 'quote' }],
            specificity: [{ messageId: 'message-2', start: 15, end: 32, kind: 'quote' }],
            clarity: [{ messageId: 'message-2', start: 0, end: 33, kind: 'answer' }],
          },
          improved_answer: 'I measured the interaction delay and reduced it with targeted rendering changes.',
        },
      }],
      report: {
        id: 'report-1',
        sessionId: 'session-1',
        userId: 'user-1',
        overall: {
          overall_score: 8.7,
          hire_signal: 'hire',
          summary: 'A clear, evidence-backed interview with strong technical reasoning.',
          top_strengths: ['Clear reasoning'],
          top_improvements: ['Describe tradeoffs'],
          practice_next: 'Practice explaining performance tradeoffs.',
        },
        scoreScale: 10,
        cameraFeedback: {
          status: 'available',
          eyeContact: { observation: 'You faced the camera in both views.', tip: 'Try keeping your notes closer to the lens.' },
          posture: { observation: 'Your shoulders were in frame.', tip: 'Find an angle that feels comfortable.' },
        },
        totalCostMicroUsd: 100,
        totalInputTokens: 10,
        totalOutputTokens: 20,
        questionCount: 1,
        userFeedback: null,
        createdAt: '2026-12-10T00:10:00.000Z',
      },
      messages: [
        {
          id: 'message-1',
          sessionId: 'session-1',
          role: 'interviewer',
          content: 'Maya speaking. Welcome. Jordan speaking. How do you improve frontend performance?',
          questionIndex: 0,
          phase: 'technical_depth',
          createdAt: '2026-12-10T00:00:00.000Z',
          capturedAtMs: 1796860800000,
        },
        {
          id: 'message-2',
          sessionId: 'session-1',
          role: 'candidate',
          content: 'I measured the interaction delay.',
          questionIndex: 0,
          phase: 'technical_depth',
          createdAt: '2026-12-10T00:00:30.000Z',
          capturedAtMs: 1796860830000,
        },
      ],
    };
    vi.mocked(mockInterviewApi.getReport).mockResolvedValue(reportResponse);

    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/mock-interview/report/session-1']}>
        <Routes>
          <Route path="/mock-interview/report/:sessionId" element={<MockInterviewReport />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Frontend Engineer/ })).toBeTruthy();
    });

    expect((container.firstElementChild as HTMLElement).className).toContain('w-full');
    expect((await screen.findByText('8.7')).className).toContain('text-4xl');
    expect(screen.getAllByText('/10').length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: 'Overall interview score 8.7 out of 10' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Rubric score chart out of 10' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Camera feedback' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Eye contact' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Posture' })).toBeTruthy();
    expect(screen.getByText('Try keeping your notes closer to the lens.')).toBeTruthy();
    expect(screen.queryByText('I measured the interaction delay.')).toBeNull();
    expect(screen.queryByText(/Estimated Cost|Tokens:/)).toBeNull();
    expect(screen.queryByText('Practice Feedback Report (Not a Real Hiring Decision)')).toBeNull();
    expect(screen.queryByText('/5.0')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /evidence for overall score/i }));
    expect(screen.getByRole('tab', { name: /Transcript/i }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.tagName).toBe('MARK');
    expect(document.activeElement?.textContent).toBe('measured');
    fireEvent.click(screen.getByRole('button', { name: /Question 1.*the interaction delay$/ }));
    expect(document.activeElement?.textContent).toBe('the interaction delay');

    fireEvent.click(screen.getByRole('tab', { name: /Overview/i }));
    fireEvent.click(screen.getByRole('button', { name: /evidence for specificity score/i }));
    expect(document.activeElement?.textContent).toBe('interaction delay');

    fireEvent.click(screen.getByRole('tab', { name: /Question review/i }));
    expect(screen.getByRole('progressbar', { name: 'Relevance' }).getAttribute('aria-valuenow')).toBe('9');
    expect(screen.getByRole('progressbar', { name: 'Clarity' }).getAttribute('aria-valuenow')).toBe('10');
    vi.mocked(mockInterviewApi.saveItemFeedback).mockResolvedValue({
      report: {
        ...reportResponse.report,
        itemFeedback: [{ targetId: 'question:evaluation:evaluation-1', vote: 'down', unrealistic: false, updatedAt: '2026-12-10T00:11:00.000Z' }],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down for question 1' }));
    await waitFor(() => expect(mockInterviewApi.saveItemFeedback).toHaveBeenCalledWith(
      'session-1', 'question:evaluation:evaluation-1', { vote: 'down' },
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Flag as unrealistic: answer strength 1' }));
    await waitFor(() => expect(mockInterviewApi.saveItemFeedback).toHaveBeenCalledWith(
      'session-1', 'feedback:evaluation:evaluation-1:strength:0', { unrealistic: true },
    ));
    fireEvent.click(screen.getByRole('button', { name: /evidence for clarity score/i }));
    expect(document.activeElement?.textContent).toBe('I measured the interaction delay.');
    expect(screen.getByText(/Answer context/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Question review/i }));
    fireEvent.click(screen.getByRole('button', { name: /evidence for question 1 score/i }));
    expect(document.activeElement?.textContent).toBe('measured');
    fireEvent.click(screen.getByRole('tab', { name: /Question review/i }));
    fireEvent.click(screen.getByRole('button', { name: /evidence for selected question score/i }));
    expect(document.activeElement?.textContent).toBe('measured');

    fireEvent.click(screen.getByRole('tab', { name: /Transcript/i }));
    expect(screen.getByText('I measured the interaction delay.')).toBeTruthy();
    expect(screen.getByText('Maya · Hiring manager')).toBeTruthy();
    expect(screen.getByText('Jordan · Role specialist')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Feedback' }));
    expect(screen.getByText('Share feedback')).toBeTruthy();
    expect(screen.queryByText('I measured the interaction delay.')).toBeNull();

    unmount();
    vi.mocked(mockInterviewApi.getReport).mockResolvedValueOnce({
      ...reportResponse,
      evaluations: [{
        ...reportResponse.evaluations[0],
        evaluation: {
          ...reportResponse.evaluations[0].evaluation,
          scores: { relevance: 9, structure: null, specificity: null, clarity: null },
          scoreEvidence: {
            relevance: [{ messageId: 'message-2', start: 2, end: 10, kind: 'quote' }],
            structure: [], specificity: [], clarity: [],
          },
          evidence_quotes: ['measured'],
          improved_answer: null,
        },
      }],
      report: {
        ...reportResponse.report,
        overall: {
          ...reportResponse.report.overall,
          overall_score: null,
          hire_signal: null,
          evidence_status: 'insufficient_evidence',
        },
      },
    });
    render(
      <MemoryRouter initialEntries={['/mock-interview/report/session-1']}>
        <Routes>
          <Route path="/mock-interview/report/:sessionId" element={<MockInterviewReport />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('At least three of the four dimensions need verified transcript evidence to calculate an overall score.')).toBeTruthy());
    expect(screen.getAllByText('Insufficient evidence').length).toBeGreaterThan(0);
    expect(screen.queryByRole('img', { name: /Overall interview score/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Question review/i }));
    expect(screen.queryByText('View stronger sample answer')).toBeNull();
  });
});
