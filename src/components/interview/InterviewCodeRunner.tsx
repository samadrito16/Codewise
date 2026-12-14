import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Editor from '@monaco-editor/react';
import {
  CheckCircle2,
  ChevronDown,
  FileCode2,
  PanelLeftOpen,
  Play,
  RotateCcw,
  Send,
  Terminal,
  XCircle,
} from 'lucide-react';
import { CodeLanguage, Problem } from '../../types';
import { CODE_LANGUAGES, CODE_LANGUAGE_META, isCodeLanguage } from '../../lib/codeLanguages';
import { getStarterCode } from '../../lib/draftStorage';
import { useApp } from '../../context/AppContext';
import { themePalettes, type ThemePalette } from '../../data/themes';
import { useEditorPreferences } from '../../hooks/useEditorPreferences';
import EditorSettingsPopover from '../EditorSettingsPopover';
import { LanguageSelect } from '../ui/LanguageSelect';
import { EditorLoadingSkeleton } from '../ui/LoadingSkeleton';
import HoldToConfirmButton from '../ui/HoldToConfirmButton';
import { runCode, submitCode, type ExecutionResponse } from '../../services/executionService';

interface InterviewCodeRunnerProps {
  roundId: string;
  problem: Problem;
  code: string;
  language: string;
  drafts?: Record<string, string>;
  isSolved: boolean;
  onCodeChange: (code: string, language?: string) => void;
  onSubmissionResult: (results: {
    problemId: string;
    code: string;
    language: string;
    passed: boolean;
    passedCount: number;
    totalCount: number;
    runtimeMs?: number;
    memoryMb?: number;
  }) => void;
  onRunOutcome?: (results: { passed: boolean; passedCount: number; totalCount: number; runtimeMs?: number }) => void;
  onBeforeSubmit?: () => Promise<void> | void;
  isBriefCollapsed?: boolean;
  onToggleBriefCollapse?: () => void;
}

export default function InterviewCodeRunner({
  roundId,
  problem,
  code,
  language,
  drafts,
  isSolved,
  onCodeChange,
  onSubmissionResult,
  onRunOutcome,
  onBeforeSubmit,
  isBriefCollapsed,
  onToggleBriefCollapse,
}: InterviewCodeRunnerProps) {
  const { theme, palette } = useApp();
  const {
    preferences: editorPrefs,
    updatePreference: updateEditorPref,
    resetPreferences: resetEditorPrefs,
    isDefaultWithoutAiAutocomplete: isDefaultEditorPrefs,
  } = useEditorPreferences();

  const [currentLang, setCurrentLang] = useState<CodeLanguage>(() =>
    isCodeLanguage(language) ? language : 'python'
  );
  const localDraftsRef = useRef<Record<string, string>>({});
  const [isRunning, setIsRunning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Result drawer visibility: hidden upfront until user runs or submits code
  const [showDrawer, setShowDrawer] = useState(false);
  const reduceMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<'cases' | 'console'>('cases');
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const [runResult, setRunResult] = useState<ExecutionResponse | null>(null);

  useEffect(() => {
    const normalized: CodeLanguage = isCodeLanguage(language) ? language : 'python';
    setCurrentLang(normalized);
  }, [problem.id, language]);

  useEffect(() => {
    setShowDrawer(false);
    setRunResult(null);
    setSelectedCaseIdx(0);
    setActiveTab('cases');
  }, [problem.id]);

  const editorThemeName = `codewise-${palette}-${theme}`;

  // Register identical custom Codewise Monaco themes
  const registerEditorTheme = (monaco: any) => {
    themePalettes.forEach((colors: ThemePalette) => {
      (['light', 'dark'] as const).forEach((mode) => {
        const isDark = mode === 'dark';
        const activeAccent = isDark && colors.darkPrimary ? colors.darkPrimary : colors.primary;
        monaco.editor.defineTheme(`codewise-${colors.id}-${mode}`, {
          base: isDark ? 'vs-dark' : 'vs',
          inherit: true,
          rules: [
            { token: 'comment', foreground: isDark ? '91A39A' : '748579', fontStyle: 'italic' },
            { token: 'keyword', foreground: activeAccent.replace('#', '') },
            { token: 'string', foreground: isDark ? 'D6B889' : 'A45B32' },
            { token: 'number', foreground: isDark ? 'C3A5E8' : '7950A4' },
          ],
          colors: {
            'editor.background': isDark ? colors.editorDark : colors.editorLight,
            'editor.foreground': isDark ? '#E7EAF2' : '#263244',
            'editorCursor.foreground': activeAccent,
            'editor.selectionBackground': `${activeAccent}35`,
            'editor.inactiveSelectionBackground': `${activeAccent}1C`,
            'editorLineNumber.foreground': isDark ? '#596579' : '#A0A8B6',
            'editorLineNumber.activeForeground': activeAccent,
            'editor.lineHighlightBackground': isDark ? `${activeAccent}12` : `${activeAccent}0C`,
            'editorIndentGuide.background': isDark ? '#2B3445' : '#E5E9F0',
            'editorIndentGuide.activeBackground': `${activeAccent}70`,
            'editorWidget.background': isDark ? (colors.darkSurface ?? '#172033') : '#FFFFFF',
            'editorSuggestWidget.background': isDark ? (colors.darkSurface ?? '#172033') : '#FFFFFF',
            'editorGutter.background': isDark ? colors.editorDark : colors.editorLight,
            ...colors.editorColors?.[mode],
          },
        });
      });
    });
  };

  const handleLanguageChange = (nextRaw: string) => {
    if (!isCodeLanguage(nextRaw)) return;
    const newLang = nextRaw;
    localDraftsRef.current[`${problem.id}:${currentLang}`] = code;
    setCurrentLang(newLang);
    const nextCode =
      drafts?.[newLang] ??
      localDraftsRef.current[`${problem.id}:${newLang}`] ??
      getStarterCode(problem, newLang);
    localDraftsRef.current[`${problem.id}:${newLang}`] = nextCode;
    onCodeChange(nextCode, newLang);
  };

  const handleResetCode = () => {
    const starter = getStarterCode(problem, currentLang);
    localDraftsRef.current[`${problem.id}:${currentLang}`] = starter;
    onCodeChange(starter, currentLang);
  };

  // Run Code against sample test cases
  const handleRunCode = async () => {
    setIsRunning(true);
    setShowDrawer(true);
    setSelectedCaseIdx(0);
    setActiveTab('cases');
    try {
      const cases = (problem.testCases || []).filter(test => !test.isHidden).map((c, i) => ({
        caseNumber: i + 1,
        input: c.input,
        expected: c.expected,
      }));

      const res = await runCode({
        problemId: problem.id,
        roundId,
        code,
        language: currentLang,
        cases,
      });

      setRunResult(res);
      onRunOutcome?.({
        passed: res.verdict === 'Accepted', passedCount: res.totalPassed,
        totalCount: res.totalTests, runtimeMs: res.runtimeMs,
      });
      if ((!res.cases || res.cases.length === 0) && res.stderr) {
        setActiveTab('console');
      }
    } catch (e: any) {
      const failed: ExecutionResponse = {
        success: false,
        verdict: 'Runtime Error',
        runtimeMs: 0,
        memoryMb: 0,
        totalPassed: 0,
        totalTests: (problem.testCases || []).filter(test => !test.isHidden).length,
        cases: [],
        stderr: e.message || 'Execution failed',
      };
      setRunResult(failed);
      onRunOutcome?.({ passed: false, passedCount: 0, totalCount: failed.totalTests, runtimeMs: 0 });
      setActiveTab('console');
    } finally {
      setIsRunning(false);
    }
  };

  // Submit code against all official test cases
  const handleSubmitCode = async () => {
    setIsSubmitting(true);
    try {
      await onBeforeSubmit?.();
    } catch {
      // The timed coding round and its submission remain available if AI is unavailable.
    }
    setShowDrawer(true);
    setSelectedCaseIdx(0);
    setActiveTab('cases');
    try {
      const res = await submitCode({
        problemId: problem.id,
        roundId,
        code,
        language: currentLang,
      });

      setRunResult(res);
      if ((!res.cases || res.cases.length === 0) && res.stderr) {
        setActiveTab('console');
      }
      const passed = res.verdict === 'Accepted';
      onRunOutcome?.({
        passed, passedCount: res.totalPassed, totalCount: res.totalTests, runtimeMs: res.runtimeMs,
      });
      onSubmissionResult({
        problemId: problem.id, code, language: currentLang,
        passed,
        passedCount: res.totalPassed,
        totalCount: res.totalTests,
        runtimeMs: res.runtimeMs,
        memoryMb: res.memoryMb,
      });
    } catch (e: any) {
      const failed: ExecutionResponse = {
        success: false,
        verdict: 'Runtime Error',
        runtimeMs: 0,
        memoryMb: 0,
        totalPassed: 0,
        totalTests: problem.testCount ?? 0,
        cases: [],
        stderr: e.message || 'Submission failed',
      };
      setRunResult(failed);
      onRunOutcome?.({ passed: false, passedCount: 0, totalCount: failed.totalTests, runtimeMs: 0 });
      setActiveTab('console');
    } finally {
      setIsSubmitting(false);
    }
  };

  const langMeta = CODE_LANGUAGE_META[currentLang];

  return (
    <section className="workspace-editor-pane h-full w-full flex flex-col select-none overflow-hidden">
      {/* 1. Exact Workspace Editor Header */}
      <div className="workspace-editor-header">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="workspace-window-dots">
            <i /><i /><i />
          </div>
          <span className="workspace-file-icon">
            <FileCode2 size={14} />
          </span>
          <span className="truncate text-xs font-semibold text-primary">
            solution.{langMeta.extension}
          </span>

          {/* Show Problem button when brief is collapsed */}
          {isBriefCollapsed && onToggleBriefCollapse && (
            <button
              type="button"
              onClick={onToggleBriefCollapse}
              className="apple-press flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-85 ml-1"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 10%, transparent)',
                borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 25%, transparent)',
                color: 'var(--ca-accent-solid)',
              }}
              title="Expand problem statement"
            >
              <PanelLeftOpen size={14} strokeWidth={1.5} />
              <span>Show Problem</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Language Selector */}
          <LanguageSelect
            value={currentLang}
            onChange={(nextLang) => handleLanguageChange(nextLang)}
            options={CODE_LANGUAGES.map((lang) => ({
              id: lang.id,
              label: lang.label,
              dotClass: lang.dotClass,
              hint: `.${lang.extension}`,
            }))}
          />

          {/* Reset Code Button (hold to confirm) */}
          <HoldToConfirmButton
            onConfirm={handleResetCode}
            className="workspace-reset-button"
            title="Reset code to starter template"
          >
            <RotateCcw size={12} strokeWidth={1.5} />
            <span>Reset</span>
          </HoldToConfirmButton>

          <span className="workspace-toolbar-divider" aria-hidden="true" />

          {/* Identical Editor Settings Popover */}
          <EditorSettingsPopover
            preferences={editorPrefs}
            updatePreference={updateEditorPref}
            resetPreferences={resetEditorPrefs}
            isDefault={isDefaultEditorPrefs}
            hideAiAutocomplete
          />

          {/* Run & Submit Execution Buttons */}
          <div className="flex items-center gap-1.5 ml-1">
            <button
              type="button"
              onClick={handleRunCode}
              disabled={isRunning || isSubmitting}
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium text-primary hover:bg-white/5 disabled:opacity-50 transition-colors"
              style={{ borderColor: 'var(--ca-border)' }}
            >
              <Play size={12} strokeWidth={1.5} className={isRunning ? 'animate-spin' : ''} />
              <span>{isRunning ? 'Running...' : 'Run'}</span>
            </button>

            <button
              type="button"
              onClick={handleSubmitCode}
              disabled={isRunning || isSubmitting}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              <Send size={12} strokeWidth={1.5} />
              <span>{isSubmitting ? 'Submitting...' : 'Submit'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Monaco Editor Canvas (Matches Workspace.tsx 1:1) */}
      <div className="workspace-editor-stage flex-1 relative min-h-0 overflow-hidden" data-lenis-prevent>
        <Editor
          height="100%"
          path={`interview/${problem.id}/${currentLang}`}
          language={langMeta.monacoLanguage}
          value={code}
          loading={<EditorLoadingSkeleton />}
          onChange={(val) => {
            const nextVal = val ?? '';
            localDraftsRef.current[`${problem.id}:${currentLang}`] = nextVal;
            onCodeChange(nextVal, currentLang);
          }}
          beforeMount={registerEditorTheme}
          theme={editorThemeName}
          options={{
            inlineSuggest: { enabled: false },
            minimap: { enabled: editorPrefs.minimap },
            fontSize: editorPrefs.fontSize,
            fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
            fontLigatures: true,
            padding: { top: 16, bottom: 16 },
            scrollBeyondLastLine: false,
            scrollbar: { alwaysConsumeMouseWheel: false },
            roundedSelection: false,
            automaticLayout: true,
            tabSize: editorPrefs.tabSize,
            lineNumbers: editorPrefs.lineNumbers,
            lineNumbersMinChars: 3,
            wordWrap: editorPrefs.wordWrap,
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            renderLineHighlight: 'all',
            bracketPairColorization: { enabled: true },
          }}
        />
      </div>

      {/* 3. Bottom Drawer: Visible ONLY after running or submitting test cases */}
      <AnimatePresence>
        {showDrawer && (
          <motion.div
            key="interview-result-drawer"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: '100%' }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: '100%' }}
            transition={{ duration: reduceMotion ? 0.16 : 0.24, ease: [0.32, 0.72, 0, 1] }}
            className="h-60 shrink-0 border-t flex flex-col overflow-hidden"
            style={{ backgroundColor: 'var(--ca-surface)', borderColor: 'var(--ca-border)' }}
          >
          {/* Drawer Top Strip */}
          <div
            className="flex items-center justify-between px-3 h-9 border-b shrink-0 text-xs"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('cases')}
                className={`apple-press px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  activeTab === 'cases'
                    ? ''
                    : 'text-muted hover:text-primary'
                }`}
                style={
                  activeTab === 'cases'
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 12%, transparent)',
                        color: 'var(--ca-accent-solid)',
                      }
                    : undefined
                }
              >
                Test Cases
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('console')}
                className={`apple-press flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  activeTab === 'console'
                    ? ''
                    : 'text-muted hover:text-primary'
                }`}
                style={
                  activeTab === 'console'
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 12%, transparent)',
                        color: 'var(--ca-accent-solid)',
                      }
                    : undefined
                }
              >
                <Terminal size={12} />
                <span>Console Output</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              {runResult && (
                <div className="text-xs font-mono flex items-center gap-2 tabular-nums">
                  <span
                    className={`font-medium ${
                      runResult.verdict === 'Accepted' ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {runResult.verdict}
                  </span>
                  <span className="text-muted">
                    ({runResult.totalPassed} / {runResult.totalTests} passed)
                  </span>
                  {runResult.runtimeMs > 0 && (
                    <span className="text-muted">· {runResult.runtimeMs}ms</span>
                  )}
                </div>
              )}

              {/* Close/Collapse Drawer */}
              <button
                type="button"
                onClick={() => setShowDrawer(false)}
                className="p-1 rounded-lg text-muted hover:text-primary hover:bg-white/5 transition-colors"
                title="Collapse result console"
              >
                <ChevronDown size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {/* Drawer Content: Test Cases (Revealed after execution) */}
          {activeTab === 'cases' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
              {runResult?.cases && runResult.cases.length > 0 ? (
                <>
                  <div className="flex items-center gap-1.5 pb-1">
                    {runResult.cases.map((c, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSelectedCaseIdx(i)}
                        className={`apple-press flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium text-xs transition-colors border ${
                          selectedCaseIdx === i
                            ? ''
                            : 'border-transparent text-muted hover:bg-[var(--ca-surface-muted)]'
                        }`}
                        style={
                          selectedCaseIdx === i
                            ? {
                                backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                                color: 'var(--ca-accent-solid)',
                                borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 30%, transparent)',
                              }
                            : undefined
                        }
                      >
                        {c.passed ? (
                          <CheckCircle2 size={12} strokeWidth={1.5} className="text-emerald-500" />
                        ) : (
                          <XCircle size={12} strokeWidth={1.5} className="text-rose-500" />
                        )}
                        <span>Case {c.caseNumber || i + 1}</span>
                      </button>
                    ))}
                  </div>

                  {runResult.cases[selectedCaseIdx] && (
                    <div className="space-y-2 font-mono text-xs">
                      <div>
                        <div className="text-xs font-sans text-muted font-medium">Input</div>
                        <div className="rounded-lg p-2 bg-black/20 text-primary border" style={{ borderColor: 'var(--ca-border)' }}>
                          {runResult.cases[selectedCaseIdx].input}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="text-xs font-sans text-muted font-medium">Expected</div>
                          <div className="rounded-lg p-2 bg-black/20 text-emerald-500 font-medium border" style={{ borderColor: 'var(--ca-border)' }}>
                            {runResult.cases[selectedCaseIdx].expected}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs font-sans text-muted font-medium">Actual output</div>
                          <div
                            className={`rounded-lg p-2 bg-black/20 font-medium border ${
                              runResult.cases[selectedCaseIdx].passed
                                ? 'text-emerald-500'
                                : 'text-rose-400'
                            }`}
                            style={{ borderColor: 'var(--ca-border)' }}
                          >
                            {runResult.cases[selectedCaseIdx].actual || '(no output)'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-muted font-mono text-xs">
                  {isRunning || isSubmitting
                    ? 'Executing code against hidden test fixtures...'
                    : 'Run or submit code to inspect passed and failed test cases.'}
                </div>
              )}
            </div>
          )}

          {/* Drawer Content: Console Output */}
          {activeTab === 'console' && (
            <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-2">
              {runResult?.stderr && (
                <div className="rounded-lg p-2.5 bg-rose-500/10 border border-rose-500/20 text-rose-400 whitespace-pre-wrap">
                  {runResult.stderr}
                </div>
              )}

              {runResult?.stdout && (
                <div>
                  <div className="text-xs font-sans text-muted font-medium mb-1">Standard output</div>
                  <pre className="rounded-lg p-2 bg-black/20 text-muted border overflow-x-auto" style={{ borderColor: 'var(--ca-border)' }}>
                    {runResult.stdout}
                  </pre>
                </div>
              )}

              {!runResult?.stderr && !runResult?.stdout && (
                <div className="flex h-full items-center justify-center text-muted">
                  No standard output generated during execution.
                </div>
              )}
            </div>
          )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
