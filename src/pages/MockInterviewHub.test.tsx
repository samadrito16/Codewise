import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mockInterviewApi } from '../lib/mockInterviewApi';
import MockInterviewHub, { classifyInterviewLinks } from './MockInterviewHub';

const liveStart = vi.hoisted(() => vi.fn());
const liveFinish = vi.hoisted(() => vi.fn());
const takeForReport = vi.hoisted(() => vi.fn(() => ['captured frame']));
const captionState = vi.hoisted(() => ({ captions: [] as { role: string; text: string; timestamp: number }[] }));

beforeEach(() => {
  vi.clearAllMocks();
  captionState.captions = [];
});
afterEach(() => cleanup());

vi.mock('../lib/mockInterviewApi', () => ({
  mockInterviewApi: {
    listResumes: vi.fn(async () => ({ resumes: [] })),
    recommendLiveInterview: vi.fn(),
    uploadResume: vi.fn(),
    listSessions: vi.fn(async () => ({ sessions: [] })),
    streamLiveInterviewReport: vi.fn(),
    prepareLiveInterview: vi.fn(async () => ({
      session: { id: 'panel', format: 'panel', speakers: [
        { name: 'Maya', role: 'Hiring manager' }, { name: 'Jordan', role: 'Role specialist' },
      ] },
      liveContextId: 'context',
    })),
  },
}));

vi.mock('../hooks/useLiveInterview', () => ({
  useLiveInterview: () => ({ phase: 'idle', captions: captionState.captions, start: liveStart, finish: liveFinish }),
}));

vi.mock('../hooks/useInterviewCamera', () => ({
  useInterviewCamera: () => ({ enabled: false, takeForReport }),
}));

it('retries a failed report with the finished transcript without restarting the interviewer', async () => {
  const captions = [
    { role: 'assistant', text: 'How would you test this change?', timestamp: 1 },
    { role: 'user', text: 'I would start with the empty-input case.', timestamp: 2 },
  ];
  captionState.captions = captions;
  liveFinish.mockImplementation(async () => {
    captionState.captions = [];
    return captions;
  });
  const complete = vi.mocked(mockInterviewApi.streamLiveInterviewReport);
  complete.mockRejectedValueOnce(new Error('The report connection ended early. Please try again.')).mockResolvedValueOnce(undefined);

  render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(liveStart).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: /Finish Interview/ }));
  const retry = await screen.findByRole('button', { name: 'Retry report' });
  expect(screen.getByRole('alert').textContent).toContain('connection ended early');
  expect(screen.queryByRole('heading', { name: 'Live transcript' })).toBeNull();
  fireEvent.click(retry);
  await waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
  expect(liveFinish).toHaveBeenCalledTimes(1);
  expect(takeForReport).toHaveBeenCalledTimes(1);
  expect(complete.mock.calls[1][1]).toBe(complete.mock.calls[0][1]);
  expect(complete.mock.calls[1][1].cameraSnapshots).toEqual(['captured frame']);
  expect(complete.mock.calls[1][1].transcript).toEqual([
    { role: 'interviewer', content: captions[0].text, timestamp: 1 },
    { role: 'candidate', content: captions[1].text, timestamp: 2 },
  ]);
});

it.each([
  ['one_on_one', /One-on-one/],
  ['panel', /Panel interview/],
  ['group_discussion', /Group discussion/],
] as const)('shows server progress and opens the saved report for %s', async (format, label) => {
  const captions = [{ id: 1, role: 'user' as const, text: 'My answer', timestamp: 2, finished: true }];
  captionState.captions = captions;
  let resolveCaptions!: (value: typeof captions) => void;
  liveFinish.mockReturnValueOnce(new Promise(resolve => { resolveCaptions = resolve; }));
  const complete = vi.mocked(mockInterviewApi.streamLiveInterviewReport);
  let finishReport!: () => void;
  complete.mockImplementationOnce((_id, _draft, _signal, onProgress) => {
    onProgress({ percent: 50, activity: 'Analyzed 1 of 2 answers' });
    return new Promise(resolve => {
      finishReport = () => { onProgress({ percent: 100, activity: 'Report ready' }); resolve(); };
    });
  });

  render(
    <MemoryRouter initialEntries={['/mock-interview']}>
      <Routes>
        <Route path="/mock-interview" element={<MockInterviewHub />} />
        <Route path="/mock-interview/report/panel" element={<h1>Saved interview report</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('radio', { name: label }));
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(mockInterviewApi.prepareLiveInterview).toHaveBeenCalledWith(expect.objectContaining({ format })));
  fireEvent.click(await screen.findByRole('button', { name: 'Finish Interview' }));
  const heading = screen.getByRole('heading', { name: 'Generating your report' });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByRole('status').textContent).toBe('Preparing your transcript');
  expect(screen.queryByRole('heading', { name: 'Live transcript' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull();
  expect(screen.queryByText('My answer')).toBeNull();
  expect(complete).not.toHaveBeenCalled();

  resolveCaptions(captions);
  await screen.findByText('Analyzed 1 of 2 answers');
  expect(screen.getByRole('progressbar', { name: 'Report progress' }).getAttribute('aria-valuenow')).toBe('50');
  expect(screen.queryByRole('heading', { name: 'Saved interview report' })).toBeNull();
  finishReport();
  expect(await screen.findByRole('heading', { name: 'Saved interview report' })).toBeTruthy();
});

it('lets the server choose panel size', async () => {
  render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  expect(screen.getByRole('radio', { name: /Stress interview/ })).toBeTruthy();
  expect(screen.getByRole('radio', { name: /Group discussion/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /HR screen/ }));
  expect(screen.queryByLabelText('Interview Focus')).toBeNull();
  expect(screen.getByRole('radio', { name: /Standard/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /Panel interview/ }));
  expect(screen.queryByText('Interviewer style')).toBeNull();
  expect(screen.queryByLabelText('Interviewer voice')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /Group discussion/ }));
  expect(screen.queryByText('Interviewer style')).toBeNull();
  expect(screen.queryByLabelText('Interviewer voice')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /Panel interview/ }));
  expect(screen.queryByLabelText('Panel size')).toBeNull();
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(mockInterviewApi.prepareLiveInterview).toHaveBeenCalledWith(expect.objectContaining({
    format: 'panel', interviewType: 'mixed', personaId: 'standard',
  })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry interviewer' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Retry interviewer' }));
  expect(liveStart).toHaveBeenNthCalledWith(2, 'panel', 'context', undefined, true);
});

it('keeps setup choices and optional context available in the compact layout', () => {
  render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  expect(screen.getByText('Full interview loop')).toBeTruthy();
  expect(screen.getByText('2–3 interviewers')).toBeTruthy();
  expect(screen.getByLabelText('Target Role')).toBeTruthy();
  expect(screen.getByLabelText('Experience Level')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Attach resume' })).toBeTruthy();
  expect(screen.getByLabelText('GitHub')).toBeTruthy();
  expect(screen.getByLabelText('LinkedIn / Portfolio')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Inspect GitHub & Project' })).toBeNull();
  expect(document.querySelector('.max-h-56.overflow-y-auto')).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: /One-on-one/ }));
  expect(screen.getByText('Interviewer style')).toBeTruthy();
  expect(screen.getByText('Skeptical Staff Engineer').nextElementSibling?.classList.contains('truncate')).toBe(true);
});

it('sends the selected archetype for a one-on-one mock interview', async () => {
  render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  fireEvent.click(screen.getByRole('radio', { name: /One-on-one/ }));
  fireEvent.click(screen.getByRole('radio', { name: /Rushed Hiring Manager/ }));
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(mockInterviewApi.prepareLiveInterview).toHaveBeenCalledWith(expect.objectContaining({
    format: 'one_on_one', personaId: 'rushed_hiring_manager',
  })));
});

it('stores speech-timing consent on the mock session and reuses it on interviewer retry', async () => {
  vi.mocked(mockInterviewApi.prepareLiveInterview).mockResolvedValueOnce({
    session: { id: 'signals-session', practiceSignalsEnabled: true },
    liveContextId: 'signals-context',
  } as never);
  render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  fireEvent.click(screen.getByRole('radio', { name: /One-on-one/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Include speech-timing practice signals/ }));
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(mockInterviewApi.prepareLiveInterview).toHaveBeenCalledWith(expect.objectContaining({
    practiceSignalsEnabled: true,
  })));
  expect(liveStart).toHaveBeenNthCalledWith(1, 'signals-session', 'signals-context', undefined, false, true);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Retry interviewer' }))[0]);
  expect(liveStart).toHaveBeenNthCalledWith(2, 'signals-session', 'signals-context', undefined, true, true);
});

it('classifies both kinds of link in each field', () => {
  expect(classifyInterviewLinks('github.com/candidate', 'linkedin.com/in/candidate')).toMatchObject({
    githubUrl: 'https://github.com/candidate', linkedinUrl: 'https://linkedin.com/in/candidate',
  });
  expect(classifyInterviewLinks('github.com/owner/repo/tree/main', 'https://candidate.example/work')).toMatchObject({
    githubRepoUrl: 'https://github.com/owner/repo', projectUrl: 'https://candidate.example/work',
  });
  expect(classifyInterviewLinks('example.org/candidate', 'linkedin.com/company/acme')).toMatchObject({
    invalidGithub: true, invalidProfessional: true,
  });
});

it('replaces earlier settings after parsing a resume and accepts new manual edits', async () => {
  vi.mocked(mockInterviewApi.uploadResume).mockResolvedValueOnce({ resume: { id: 'new', fileName: 'candidate.pdf' } } as never);
  vi.mocked(mockInterviewApi.recommendLiveInterview).mockResolvedValue({
    resumeId: 'new',
    settings: { role: 'Frontend Engineer', level: 'junior', format: 'one_on_one', interviewType: 'technical', companySimulation: 'startup_round', voice: 'Aoede' },
  });
  const { container } = render(<MemoryRouter><MockInterviewHub /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Target Role'), { target: { value: 'UI Engineer' } });
  fireEvent.change(screen.getByLabelText('Experience Level'), { target: { value: 'senior' } });
  fireEvent.change(screen.getByLabelText('Interview Focus'), { target: { value: 'behavioral' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Leadership principles' }));
  fireEvent.click(screen.getByRole('radio', { name: 'HR screen' }));
  fireEvent.change(screen.getByLabelText('Interviewer voice'), { target: { value: 'Puck' } });
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['resume'], 'candidate.pdf')] } });
  expect(await screen.findByText('candidate.pdf')).toBeTruthy();
  expect(await screen.findByText('Suggested')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Target Role').value).toBe('Frontend Engineer');
  expect(screen.getByLabelText<HTMLSelectElement>('Experience Level').value).toBe('junior');
  expect(screen.getByLabelText<HTMLSelectElement>('Interview Focus').value).toBe('technical');
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Startup round' }).checked).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'One-on-one' }).checked).toBe(true);
  expect(screen.getByLabelText<HTMLSelectElement>('Interviewer voice').value).toBe('Aoede');
  expect(mockInterviewApi.recommendLiveInterview).toHaveBeenCalledWith(expect.objectContaining({ resumeId: 'new', roleHint: '' }), expect.anything());

  fireEvent.change(screen.getByLabelText('Target Role'), { target: { value: 'UI Engineer' } });
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /Start Interview/ });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(mockInterviewApi.prepareLiveInterview).toHaveBeenCalledWith(expect.objectContaining({ resumeId: 'new', role: 'UI Engineer', level: 'junior' })));
});
