import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Editor, { type OnMount } from '@monaco-editor/react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  FolderGit2,
  LoaderCircle,
  MessageSquare,
  Play,
  RotateCcw,
  Terminal,
  X,
} from 'lucide-react';
import {
  getDsaProjectBySlug,
  type ProjectLanguage,
} from '../data/dsaProjects';
import {
  loadProjectsProgress,
  saveProjectCodeDraft,
  saveProjectLanguage,
  toggleProjectCompleted,
} from '../lib/projectsProgress';
import { useApp } from '../context/AppContext';
import { useEditorPreferences } from '../hooks/useEditorPreferences';
import { useEditorAgent } from '../hooks/useEditorAgent';
import { useLivePageContext } from '../hooks/useLivePageContext';
import { executeEditorCode } from '../services/clientExecution';
import { LanguageSelect, type LanguageSelectOption } from '../components/ui/LanguageSelect';
import EditorSettingsPopover from '../components/EditorSettingsPopover';
import { EditorLoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { EditorAgentChat } from '../components/ai/EditorAgentChat';

const PROJECT_LANGUAGE_OPTIONS: readonly LanguageSelectOption<ProjectLanguage>[] = [
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'cpp', label: 'C++' },
  { id: 'java', label: 'Java' },
];

export default function ProjectWorkspace() {
  const { slug } = useParams();
  const project = useMemo(() => getDsaProjectBySlug(slug), [slug]);
  const { theme } = useApp();
  const { preferences, updatePreference, resetPreferences, isDefault } = useEditorPreferences();

  const [store, setStore] = useState(() => loadProjectsProgress());
  const [language, setLanguage] = useState<ProjectLanguage>(() => {
    if (!project) return 'python';
    return store.selectedLanguages[project.slug] ?? 'python';
  });
  const [code, setCode] = useState<string>(() => {
    if (!project) return '';
    return store.codeDrafts[project.slug]?.[language] ?? project.starterCode[language];
  });
  const [stdinInput, setStdinInput] = useState<string>(() => project?.sampleStdin ?? '');
  const [running, setRunning] = useState(false);
  const [stdout, setStdout] = useState('');
  const [stderr, setStderr] = useState('');
  const [runtimeMs, setRuntimeMs] = useState<number | null>(null);
  const [revision, setRevision] = useState('1');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  useEffect(() => {
    if (!project) return;
    const latest = loadProjectsProgress();
    const savedLang = latest.selectedLanguages[project.slug] ?? 'python';
    setStore(latest);
    setLanguage(savedLang);
    setCode(latest.codeDrafts[project.slug]?.[savedLang] ?? project.starterCode[savedLang]);
    setStdinInput(project.sampleStdin);
    setStdout('');
    setStderr('');
    setRuntimeMs(null);
  }, [project]);

  const handleRun = useCallback(
    async (overrideStdin?: string) => {
      if (!project || running) return;
      setRunning(true);
      setStderr('');
      try {
        const res = await executeEditorCode({
          code,
          language,
          stdin: overrideStdin ?? stdinInput,
        });
        setStdout(res.stdout || '');
        setStderr(res.stderr || '');
        setRuntimeMs(res.runtimeMs ?? null);
        return {
          ok: res.success,
          message: res.success
            ? res.stdout || 'Executed with no output.'
            : res.stderr || 'Execution failed.',
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Execution failed.';
        setStderr(msg);
        return { ok: false, message: msg };
      } finally {
        setRunning(false);
      }
    },
    [code, language, project, running, stdinInput],
  );

  useLivePageContext({
    title: project ? `Project: ${project.title}` : 'DSA Projects',
    language,
    code,
    result: stderr ? `Error: ${stderr.slice(0, 200)}` : stdout ? stdout.slice(0, 200) : undefined,
  });

  const editorAgent = useEditorAgent({
    code,
    language,
    consoleOutput: stdout,
    consoleError: stderr,
    revision,
    running,
    execute: async ({ stdin }) => {
      const result = await handleRun(stdin);
      return result ?? { ok: false, message: 'Unable to run project.' };
    },
  });

  if (!project) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Project Not Found</h1>
        <p className="text-sm text-muted">
          The requested DSA project could not be found in the catalog.
        </p>
        <Link to="/projects" className="btn-primary apple-press inline-flex items-center gap-2">
          <ArrowLeft size={16} />
          Back to DSA Projects
        </Link>
      </div>
    );
  }

  const isCompleted = store.completedProjects.includes(project.slug);

  function handleLanguageChange(nextLang: ProjectLanguage) {
    if (!project) return;
    const latest = saveProjectLanguage(project.slug, nextLang);
    setStore(latest);
    setLanguage(nextLang);
    setCode(latest.codeDrafts[project.slug]?.[nextLang] ?? project.starterCode[nextLang]);
    setRevision((prev) => String(Number(prev) + 1));
  }

  function handleCodeChange(nextCode: string | undefined) {
    if (!project) return;
    const value = nextCode ?? '';
    setCode(value);
    setRevision((prev) => String(Number(prev) + 1));
    setStore(saveProjectCodeDraft(project.slug, language, value));
  }

  function handleResetStarter() {
    if (!project) return;
    const starter = project.starterCode[language];
    setCode(starter);
    setRevision((prev) => String(Number(prev) + 1));
    setStore(saveProjectCodeDraft(project.slug, language, starter));
  }

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editorAgent.mount(editor, monaco);
  };

  return (
    <div className="workspace-screen flex h-full flex-col">
      {/* Top Utility Bar */}
      <header
        className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5"
        style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/projects"
            className="btn-secondary apple-press h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={13} strokeWidth={1.5} />
            <span>Projects</span>
          </Link>
          <span
            className="hidden sm:inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs"
            style={{
              borderColor: 'var(--ca-border)',
              background: 'var(--ca-surface-muted)',
              color: 'var(--ca-accent-solid)',
            }}
          >
            #{String(project.id).padStart(2, '0')}
          </span>
          <h1 className="truncate text-sm font-semibold tracking-tight text-primary">
            {project.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <LanguageSelect
            value={language}
            options={PROJECT_LANGUAGE_OPTIONS}
            onChange={handleLanguageChange}
            ariaLabel="Project language"
          />

          <button
            type="button"
            onClick={handleResetStarter}
            className="btn-secondary apple-press h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
            title="Reset current file to starter template"
          >
            <RotateCcw size={13} strokeWidth={1.5} />
            <span className="hidden sm:inline">Reset</span>
          </button>

          <button
            type="button"
            onClick={() => setStore(toggleProjectCompleted(project.slug))}
            className={`apple-press h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              isCompleted
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-secondary hover:text-primary'
            }`}
          >
            <CheckCircle2 size={13} strokeWidth={1.75} />
            <span>{isCompleted ? 'Completed' : 'Mark Complete'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="btn-primary apple-press h-8 px-3 text-xs font-medium inline-flex items-center gap-1.5"
          >
            {running ? <LoaderCircle size={13} className="animate-spin" /> : <Play size={13} />}
            <span>{running ? 'Running…' : 'Run'}</span>
          </button>

          <EditorSettingsPopover
            preferences={preferences}
            updatePreference={updatePreference}
            resetPreferences={resetPreferences}
            isDefault={isDefault}
          />

          <button
            type="button"
            onClick={() => setAssistantOpen((prev) => !prev)}
            className={`apple-press h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              assistantOpen
                ? 'border-[var(--ca-accent-solid)] text-primary'
                : 'border-[var(--ca-border)] text-secondary hover:text-primary'
            }`}
            style={{
              background: assistantOpen
                ? 'color-mix(in srgb, var(--ca-accent-solid) 10%, var(--ca-surface))'
                : 'var(--ca-surface)',
            }}
          >
            <MessageSquare size={13} strokeWidth={1.5} />
            <span className="hidden sm:inline">AI Assistant</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[360px_1fr]">
        {/* Left Pane: Brief & Sample Stdin */}
        <aside
          className="flex flex-col gap-5 overflow-y-auto border-b lg:border-b-0 lg:border-r p-5"
          style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
          data-lenis-prevent
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <FolderGit2 size={13} />
                {project.tier === 'beginner' ? 'Beginner & Core' : 'Intermediate & Advanced'}
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock size={12} /> ~{project.estimatedMinutes}m
              </span>
            </div>
            <p className="text-xs leading-relaxed text-secondary">{project.summary}</p>
            <div className="rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
              <span className="font-medium text-primary">Core DSA focus:</span>{' '}
              <span className="text-secondary">{project.coreFocus}</span>
            </div>
          </div>

          {/* Editable Stdin Box */}
          <section className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="project-stdin" className="font-semibold text-primary">
                Sample Input (stdin)
              </label>
              <button
                type="button"
                onClick={() => setStdinInput(project.sampleStdin)}
                className="text-xs text-muted hover:text-primary"
              >
                Reset sample
              </button>
            </div>
            <textarea
              id="project-stdin"
              rows={4}
              value={stdinInput}
              onChange={(e) => setStdinInput(e.target.value)}
              className="form-input w-full font-mono text-xs leading-relaxed"
              placeholder="Enter custom test input lines..."
            />
          </section>
        </aside>

        {/* Right Pane: Code Editor + Output Console + Optional AI Assistant */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="relative flex-1 min-h-[300px]">
              <Editor
                height="100%"
                language={language === 'cpp' ? 'cpp' : language}
                theme={theme === 'dark' ? 'vs-dark' : 'vs'}
                value={code}
                onChange={handleCodeChange}
                onMount={handleMount}
                loading={<EditorLoadingSkeleton />}
                options={{
                  fontSize: preferences.fontSize,
                  tabSize: preferences.tabSize,
                  lineNumbers: preferences.lineNumbers,
                  wordWrap: preferences.wordWrap,
                  minimap: { enabled: preferences.minimap },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  padding: { top: 12 },
                }}
              />
            </div>

            {/* Output Console */}
            <div
              className="h-44 shrink-0 overflow-y-auto border-t p-4 font-mono text-xs"
              style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
              data-lenis-prevent
            >
              <div className="mb-2 flex items-center justify-between text-muted">
                <span className="inline-flex items-center gap-1.5 font-sans font-medium text-primary">
                  <Terminal size={13} strokeWidth={1.5} />
                  Output
                </span>
                {runtimeMs !== null && <span className="tabular-nums">{runtimeMs} ms</span>}
              </div>
              {stderr ? (
                <pre className="whitespace-pre-wrap text-rose-500">{stderr}</pre>
              ) : stdout ? (
                <pre className="whitespace-pre-wrap text-primary">{stdout}</pre>
              ) : (
                <p className="font-sans text-muted">
                  Click <strong>Run</strong> to execute your code against the sample stdin.
                </p>
              )}
            </div>
          </div>

          {assistantOpen && (
            <aside
              aria-label="Project AI Assistant"
              className="w-80 xl:w-96 shrink-0 border-l flex flex-col min-h-0"
              style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
            >
              <div className="flex items-center justify-between border-b px-3 py-2 text-xs" style={{ borderColor: 'var(--ca-border)' }}>
                <span className="font-medium text-primary">Project AI Assistant</span>
                <button
                  type="button"
                  onClick={() => setAssistantOpen(false)}
                  className="rounded-md p-1 text-muted hover:text-primary"
                  aria-label="Close assistant"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <EditorAgentChat
                  agent={editorAgent}
                  onClose={() => setAssistantOpen(false)}
                  title="Project Assistant"
                />
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
