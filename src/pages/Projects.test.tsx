/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DSA_PROJECTS } from '../data/dsaProjects';
import { executeEditorCode } from '../services/clientExecution';
import Projects from './Projects';
import ProjectWorkspace from './ProjectWorkspace';

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange?: (val: string) => void }) => (
    <textarea
      aria-label="Project code editor"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({ theme: 'dark', palette: 'onyx' }),
}));

vi.mock('../context/AiContext', () => ({
  useAi: () => ({
    status: { credits: { remaining: 20, limit: 20 }, disabledModes: {} },
    canUseMode: () => true,
    isProctoredRoute: false,
    refreshStatus: vi.fn(),
    setWorkspaceContext: vi.fn(),
    liveCoach: {
      open: false,
      phase: 'idle',
      setPage: vi.fn(),
      setLiveEditorActionHandler: vi.fn(),
    },
  }),
}));

vi.mock('../services/clientExecution', () => ({
  executeEditorCode: vi.fn(),
}));

describe('DSA Projects Hub & Workspace', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('renders all 33 DSA projects and filters by tier and search query', () => {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Projects />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'DSA Projects' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'All Projects (33)' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Open Project/i })).toHaveLength(33);

    fireEvent.click(screen.getByRole('tab', { name: 'Beginner & Core (19)' }));
    expect(screen.getAllByRole('link', { name: /Open Project/i })).toHaveLength(19);

    fireEvent.click(screen.getByRole('tab', { name: 'Intermediate & Advanced (14)' }));
    expect(screen.getAllByRole('link', { name: /Open Project/i })).toHaveLength(14);

    fireEvent.change(screen.getByLabelText('Search DSA projects'), { target: { value: 'Bank Token' } });
    expect(screen.getAllByRole('link', { name: /Open Project/i })).toHaveLength(1);
    expect(screen.getByText('Bank Token Number System')).toBeTruthy();
  });

  it('opens a project workspace, switches language, and runs code', async () => {
    vi.mocked(executeEditorCode).mockResolvedValue({
      success: true,
      verdict: 'Accepted',
      stdout: '[Snake Game] Loaded 2 input line(s): 5 5 | R R D L',
      stderr: '',
      runtimeMs: 14,
      engine: 'isolated-worker',
    });

    const snake = DSA_PROJECTS[0];
    render(
      <MemoryRouter
        initialEntries={[`/projects/${snake.slug}`]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/projects/:slug" element={<ProjectWorkspace />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Snake Game' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Project language/i }));
    fireEvent.click(screen.getByRole('option', { name: 'JavaScript' }));
    expect((screen.getByLabelText('Project code editor') as HTMLTextAreaElement).value).toContain(
      'const fs = require',
    );

    fireEvent.click(screen.getByRole('button', { name: /^Run$/i }));
    await waitFor(() => {
      expect(screen.getByText(/\[Snake Game\] Loaded 2 input line\(s\)/)).toBeTruthy();
    });
    expect(executeEditorCode).toHaveBeenCalledWith(
      expect.objectContaining({
        language: 'javascript',
        stdin: snake.sampleStdin,
      }),
    );
  });
});
