import React, { useState, useEffect, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import AiAutocompleteStatus from '../ai/AiAutocompleteStatus';
import HoldToConfirmButton from '../ui/HoldToConfirmButton';
import { LOCAL_AUTOCOMPLETE_EDITOR_OPTIONS } from '../../lib/localAutocomplete';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Cpu,
  Eye,
  FileCode,
  Flame,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Play,
  RotateCcw,
  Terminal,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { MasteryProblem } from '../../types/mastery';
import { useApp } from '../../context/AppContext';
import { useEditorPreferences } from '../../hooks/useEditorPreferences';
import { useAiInlineAutocomplete } from '../../hooks/useAiInlineAutocomplete';
import { LanguageSelect } from '../ui/LanguageSelect';
import { runCode, submitCode, type ExecutionResponse } from '../../services/executionService';

export interface MasteryCodeCoachContext {
  language: string;
  code: string;
  failure?: string;
  progressVersion: number;
  onApplyCode: (code: string) => void;
}

interface MasteryCodeRunnerProps {
  problem: MasteryProblem;
  isAccepted?: boolean;
  coachProgressVersion?: number;
  onCodeAccepted?: () => void;
  savedDraft?: string;
  onSaveDraft?: (language: string, code: string) => void;
  isSplitView?: boolean;
  onToggleSplitView?: () => void;
  onOpenCoach?: (context: MasteryCodeCoachContext) => void;
  onCoachContextChange?: (context: MasteryCodeCoachContext) => void;
}

type SupportedLanguage = 'python' | 'javascript' | 'typescript' | 'cpp' | 'java';
const AUTOCOMPLETE_LANGUAGES: readonly SupportedLanguage[] = ['python', 'javascript', 'typescript', 'cpp', 'java'];

const LANGUAGE_LABELS: Record<SupportedLanguage, { label: string; monacoLang: string; compilerHint: string }> = {
  python: { label: 'Python 3', monacoLang: 'python', compilerHint: 'python-3.14' },
  javascript: { label: 'JavaScript (Node.js)', monacoLang: 'javascript', compilerHint: 'nodejs-24' },
  typescript: { label: 'TypeScript', monacoLang: 'typescript', compilerHint: 'typescript-deno' },
  cpp: { label: 'C++ (G++ 15)', monacoLang: 'cpp', compilerHint: 'g++-15' },
  java: { label: 'Java (OpenJDK 25)', monacoLang: 'java', compilerHint: 'openjdk-25' },
};

function getLanguageStarterTemplate(problem: MasteryProblem, lang: SupportedLanguage): string {
  if (lang === 'python') {
    return problem.starter_code || `def solution():\n    pass\n`;
  }
  if (lang === 'javascript') {
    // Derive JS function name from python starter_code e.g. def pair_sum_sorted(...)
    const match = problem.starter_code.match(/def\s+([a-zA-Z0-9_]+)\s*\((.*?)\)/);
    if (match) {
      const fnName = match[1].replace(/_([a-z])/g, (_, g) => g.toUpperCase());
      const params = match[2].split(',').map(parameter => parameter.trim().split(':')[0]).join(', ');
      return `function ${fnName}(${params}) {\n  // Write your ${problem.title} solution here\n  \n}\n`;
    }
    return `function solution() {\n  // Write your solution here\n}\n`;
  }
  if (lang === 'typescript') {
    const match = problem.starter_code.match(/def\s+([a-zA-Z0-9_]+)\s*\((.*?)\)/);
    const fnName = match ? match[1].replace(/_([a-z])/g, (_, g) => g.toUpperCase()) : 'solution';
    return `function ${fnName}(...args: any[]): any {\n  // Write your TypeScript solution here\n}\n`;
  }
  if (lang === 'cpp') {
    return `#include <bits/stdc++.h>\nusing namespace std;\n\nclass Solution {\npublic:\n    // Write your solution here\n};\n`;
  }
  if (lang === 'java') {
    return `import java.util.*;\n\nclass Solution {\n    // Write your solution here\n}\n`;
  }
  return problem.starter_code;
}

export default function MasteryCodeRunner({
  problem,
  isAccepted = false,
  coachProgressVersion = 0,
  onCodeAccepted,
  savedDraft,
  onSaveDraft,
  isSplitView = false,
  onToggleSplitView,
  onOpenCoach,
  onCoachContextChange,
}: MasteryCodeRunnerProps) {
  const { theme } = useApp();
  const [language, setLanguage] = useState<SupportedLanguage>('python');
  const { preferences } = useEditorPreferences();
  const aiAutocomplete = useAiInlineAutocomplete(AUTOCOMPLETE_LANGUAGES, {
    enabled: preferences.aiAutocomplete,
    completionStyle: 'single_line',
    language,
  });
  const [code, setCode] = useState<string>(() => {
    return savedDraft || getLanguageStarterTemplate(problem, 'python');
  });

  const [activeTab, setActiveTab] = useState<'tests' | 'console'>('tests');
  const [selectedCaseIdx, setSelectedCaseIdx] = useState<number>(0);
  const [customInput, setCustomInput] = useState<string>('');
  const [isCustomActive, setIsCustomActive] = useState<boolean>(false);

  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [execResult, setExecResult] = useState<ExecutionResponse | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [dockedReferenceTab, setDockedReferenceTab] = useState<'none' | 'subgoals' | 'hints' | 'clues' | 'solution'>('none');
  const [revealedHintsCount, setRevealedHintsCount] = useState<number>(1);

  const currentCoachFailure = execError || (execResult && !execResult.success ? 'Most recent verdict: ' + execResult.verdict : undefined);
  const currentCoachVersion = coachProgressVersion + (execResult ? 1 : 0) + (isAccepted ? 1 : 0);

  // Sync draft when language changes
  function handleLanguageChange(nextLang: SupportedLanguage) {
    setLanguage(nextLang);
    const template = getLanguageStarterTemplate(problem, nextLang);
    setCode(template);
    if (onSaveDraft) onSaveDraft(nextLang, template);
  }

  function handleCodeChange(newVal?: string) {
    const updated = newVal ?? '';
    setCode(updated);
    if (onSaveDraft) onSaveDraft(language, updated);
  }

  useEffect(() => {
    onCoachContextChange?.({
      language,
      code,
      failure: currentCoachFailure,
      progressVersion: currentCoachVersion,
      onApplyCode: handleCodeChange,
    });
  }, [language, code, currentCoachFailure, currentCoachVersion]);

  function handleResetStarter() {
    const template = getLanguageStarterTemplate(problem, language);
    setCode(template);
    if (onSaveDraft) onSaveDraft(language, template);
  }

  // Build test cases from problem statement examples + scale benchmark stress case
  const testCases = useMemo(() => {
    const list = problem.statement.examples.map((ex, idx) => ({
      caseNumber: idx + 1,
      name: `Example ${idx + 1}`,
      input: ex.input,
      expected: ex.output,
      explanation: ex.explanation,
      isScaleTest: false,
    }));

    if (problem.scale_benchmark?.input) {
      list.push({
        caseNumber: list.length + 1,
        name: `Scale Stress (N = ${problem.scale_benchmark.n_size.toLocaleString()})`,
        input: problem.scale_benchmark.input,
        expected: problem.scale_benchmark.expected,
        explanation: `Scale stress benchmark verifying ${problem.scale_benchmark.optimal_complexity} passes in <100ms and ${problem.scale_benchmark.brute_force_complexity} TLEs.`,
        isScaleTest: true,
      });
    }

    return list;
  }, [problem]);

  async function handleRunCode() {
    setIsExecuting(true);
    setExecError(null);
    setActiveTab('console');

    try {
      const casesPayload = isCustomActive
        ? [{ caseNumber: 1, input: customInput.trim(), expected: '' }]
        : testCases.map((tc) => ({
            caseNumber: tc.caseNumber,
            input: tc.input,
            expected: tc.expected,
          }));

      const res = await runCode({
        problemId: problem.id,
        code,
        language,
        customInput: isCustomActive ? customInput.trim() : undefined,
        cases: casesPayload,
      });

      setExecResult(res);
    } catch (err: unknown) {
      setExecError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExecuting(false);
    }
  }

  async function handleSubmitSolution() {
    setIsExecuting(true);
    setExecError(null);
    setActiveTab('console');

    try {
      const res = await submitCode({
        problemId: problem.id,
        code,
        language,
      });

      setExecResult(res);

      if (res.verdict === 'Accepted') {
        if (onCodeAccepted) onCodeAccepted();
      }
    } catch (err: unknown) {
      setExecError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExecuting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Compact verification status strip */}
      {isAccepted && (
        <div className="px-4 py-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] flex items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 size={14} strokeWidth={1.5} />
            Solution verified against container tests
          </span>
          <span className="font-mono text-emerald-500">Accepted</span>
        </div>
      )}

      {/* Main Code Runner Panel */}
      <div
        className="panel-card overflow-hidden border rounded-xl"
        style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
      >
        {/* Editor Top Control Bar */}
        <div
          className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
        >
          {/* Left: Language Selector & Reference Tabs */}
          <div className="flex items-center gap-3">
            <LanguageSelect
              align="start"
              value={language}
              onChange={(nextLang) => handleLanguageChange(nextLang as SupportedLanguage)}
              options={(Object.entries(LANGUAGE_LABELS) as Array<[SupportedLanguage, { label: string }]>).map(
                ([key, item]) => ({
                  id: key,
                  label: item.label,
                })
              )}
            />

            <div className="hidden md:flex items-center gap-1 border-l pl-3" style={{ borderColor: 'var(--ca-border)' }}>
              <button
                type="button"
                onClick={() => setDockedReferenceTab((prev) => (prev === 'subgoals' ? 'none' : 'subgoals'))}
                className={`h-7 px-2.5 text-xs rounded-md font-medium transition-colors ${
                  dockedReferenceTab === 'subgoals'
                    ? 'bg-[var(--ca-surface)] text-primary'
                    : 'text-muted hover:text-primary'
                }`}
              >
                Subgoals
              </button>
              <button
                type="button"
                onClick={() => setDockedReferenceTab((prev) => (prev === 'hints' ? 'none' : 'hints'))}
                className={`h-7 px-2.5 text-xs rounded-md font-medium transition-colors ${
                  dockedReferenceTab === 'hints'
                    ? 'bg-[var(--ca-surface)] text-primary'
                    : 'text-muted hover:text-primary'
                }`}
              >
                Hints
              </button>
              <button
                type="button"
                onClick={() => setDockedReferenceTab((prev) => (prev === 'solution' ? 'none' : 'solution'))}
                className={`h-7 px-2.5 text-xs rounded-md font-medium transition-colors ${
                  dockedReferenceTab === 'solution'
                    ? 'bg-[var(--ca-surface)] text-primary'
                    : 'text-muted hover:text-primary'
                }`}
              >
                Solution
              </button>
            </div>
          </div>

          {/* Right: Reference Drawer, Reset, Run & Submit */}
          <div className="flex items-center gap-2">
            {onToggleSplitView && (
              <button
                type="button"
                onClick={onToggleSplitView}
                className="btn-secondary h-8 px-2.5 text-xs font-medium gap-1.5 text-muted hover:text-primary"
                title={isSplitView ? 'Hide problem pane' : 'Show problem pane'}
              >
                {isSplitView ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
                <span className="hidden sm:inline">{isSplitView ? 'Expand' : 'Split'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              className="btn-secondary h-8 px-2.5 text-xs font-medium gap-1.5 text-muted hover:text-primary"
              title="Open blueprint reference guide"
            >
              <BookOpen size={14} strokeWidth={1.5} />
              <span className="hidden lg:inline">Reference</span>
            </button>

            {onOpenCoach && (
              <button
                type="button"
                onClick={() => onOpenCoach({
                  language,
                  code,
                  failure: currentCoachFailure,
                  progressVersion: currentCoachVersion,
                  onApplyCode: handleCodeChange,
                })}
                className="btn-secondary h-8 px-2.5 text-xs font-medium gap-1.5 text-muted hover:text-primary"
                title="Ask AI Coach about your code"
              >
                <MessageSquare size={14} strokeWidth={1.5} />
                <span className="hidden xl:inline">Coach</span>
              </button>
            )}

            <HoldToConfirmButton
              onConfirm={handleResetStarter}
              className="btn-secondary h-8 px-2.5 text-xs text-muted hover:text-primary"
              title="Reset to starter template"
            >
              <RotateCcw size={13} />
            </HoldToConfirmButton>

            <button
              type="button"
              onClick={handleRunCode}
              disabled={isExecuting}
              className="btn-secondary h-8 px-3 text-xs font-medium gap-1.5 text-primary disabled:opacity-50"
            >
              {isExecuting ? (
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <Play size={14} strokeWidth={1.5} className="text-emerald-500" />
              )}
              <span>{isExecuting ? 'Running…' : 'Run'}</span>
            </button>

            <button
              type="button"
              onClick={handleSubmitSolution}
              disabled={isExecuting}
              className="btn-primary h-8 px-4 text-xs font-medium gap-1.5 disabled:opacity-50"
            >
              <CheckCircle2 size={14} strokeWidth={1.5} />
              <span>Submit</span>
            </button>
          </div>
        </div>

        {/* Monaco Editor Canvas */}
        <div className={`${isSplitView ? 'h-[380px] sm:h-[450px]' : 'h-[440px] sm:h-[500px]'} w-full border-b`} style={{ borderColor: 'var(--ca-border)' }}>
          <Editor
            language={LANGUAGE_LABELS[language].monacoLang}
            value={code}
            onChange={handleCodeChange}
            onMount={aiAutocomplete.onMount}
            theme={theme === 'dark' ? 'vs-dark' : 'light'}
            options={{
              ...LOCAL_AUTOCOMPLETE_EDITOR_OPTIONS,
              inlineSuggest: aiAutocomplete.inlineSuggest,
              suggest: aiAutocomplete.suggest,
              fontSize: 13,
              fontFamily: "'JetBrains Mono', monospace",
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              lineNumbers: 'on',
              tabSize: 4,
              automaticLayout: true,
              wordWrap: 'on',
              padding: { top: 12, bottom: 12 },
            }}
          />
        </div>

        {/* Docked Inline Blueprint Reference Tray */}
        {dockedReferenceTab !== 'none' && (
          <div
            className="p-4 border-b space-y-3"
            style={{ borderColor: 'var(--ca-border)', backgroundColor: 'var(--ca-surface-muted)' }}
          >
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--ca-border)' }}>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-primary flex items-center gap-1.5">
                  <BookOpen size={14} strokeWidth={1.5} style={{ color: 'var(--ca-accent-solid)' }} />
                  {dockedReferenceTab === 'subgoals' && 'Subgoals Architecture Guide'}
                  {dockedReferenceTab === 'hints' && 'Progressive Hint Ladder'}
                  {dockedReferenceTab === 'clues' && 'Pattern Diagnosis Clues'}
                  {dockedReferenceTab === 'solution' && 'Optimal Solution Blueprint'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDockedReferenceTab('none')}
                className="text-xs text-muted hover:text-primary transition-colors flex items-center gap-1"
              >
                <span>Close</span>
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>

            {dockedReferenceTab === 'subgoals' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto">
                {problem.optimal_solution.subgoals.map((sg, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-lg border text-xs space-y-1"
                    style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
                  >
                    <div className="font-medium text-primary flex items-center justify-between">
                      <span>{idx + 1}. {sg.title}</span>
                      <span className="font-mono text-xs text-muted tabular-nums">Lines {sg.line_range[0]}–{sg.line_range[1]}</span>
                    </div>
                    <p className="text-xs text-muted leading-relaxed">{sg.explanation}</p>
                  </div>
                ))}
              </div>
            )}

            {dockedReferenceTab === 'hints' && (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {problem.hints.slice(0, revealedHintsCount).map((hint, hIdx) => (
                  <div
                    key={hIdx}
                    className="p-2.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-xs text-primary leading-relaxed"
                  >
                    <strong className="text-amber-500">Hint {hIdx + 1}: </strong>
                    {hint}
                  </div>
                ))}
                {revealedHintsCount < problem.hints.length && (
                  <button
                    type="button"
                    onClick={() => setRevealedHintsCount((prev) => prev + 1)}
                    className="btn-secondary w-full py-1.5 text-xs font-semibold gap-1 text-amber-500"
                  >
                    <Lightbulb size={12} /> Unlock Hint {revealedHintsCount + 1}
                  </button>
                )}
              </div>
            )}

            {dockedReferenceTab === 'solution' && (
              <div className="max-h-56 overflow-y-auto">
                <pre
                  className="p-3 rounded-xl font-mono text-xs overflow-x-auto border text-zinc-100"
                  style={{ backgroundColor: '#0d1117', borderColor: 'var(--ca-border)' }}
                >
                  <code>{problem.optimal_solution.code}</code>
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Bottom Panel: Test Fixtures & Console Tabs */}
        <div className="p-4 sm:p-5 space-y-4">
          {/* Tab Headers */}
          <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--ca-border)' }}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('tests')}
                className={`apple-press flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  activeTab === 'tests'
                    ? ''
                    : 'text-muted hover:text-primary'
                }`}
                style={
                  activeTab === 'tests'
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                        color: 'var(--ca-accent-solid)',
                      }
                    : undefined
                }
              >
                <Layers size={14} />
                <span>Test Cases ({testCases.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('console')}
                className={`apple-press flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  activeTab === 'console'
                    ? ''
                    : 'text-muted hover:text-primary'
                }`}
                style={
                  activeTab === 'console'
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                        color: 'var(--ca-accent-solid)',
                      }
                    : undefined
                }
              >
                <Terminal size={14} />
                <span>Execution Output</span>
                {execResult && (
                  <span
                    className={`ml-1 px-1.5 py-0.5 rounded-sm text-xs font-medium ${
                      execResult.verdict === 'Accepted'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : 'bg-rose-500/15 text-rose-500'
                    }`}
                  >
                    {execResult.verdict}
                  </span>
                )}
              </button>
            </div>

            {/* Quick Runtime / Memory Telemetry */}
            {execResult && activeTab === 'console' && (
              <div className="flex items-center gap-3 text-xs font-mono text-muted tabular-nums">
                <span className="flex items-center gap-1">
                  <Clock size={12} strokeWidth={1.5} style={{ color: 'var(--ca-accent-solid)' }} />
                  {execResult.runtimeMs}ms
                </span>
                <span>&middot;</span>
                <span className="flex items-center gap-1">
                  <Cpu size={12} strokeWidth={1.5} style={{ color: 'var(--ca-accent-solid)' }} />
                  {execResult.memoryMb}MB
                </span>
              </div>
            )}
          </div>

          {/* Tab 1: Test Cases Stage */}
          {activeTab === 'tests' && (
            <div className="space-y-4">
              {/* Case Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {testCases.map((tc, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setSelectedCaseIdx(idx);
                      setIsCustomActive(false);
                    }}
                    className={`apple-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-xs font-medium transition-colors whitespace-nowrap border ${
                      !isCustomActive && selectedCaseIdx === idx
                        ? 'text-primary'
                        : 'text-muted hover:text-primary'
                    }`}
                    style={
                      !isCustomActive && selectedCaseIdx === idx
                        ? { backgroundColor: 'var(--ca-surface-elevated)', borderColor: 'var(--ca-border-strong)' }
                        : { backgroundColor: 'var(--ca-surface-muted)', borderColor: 'transparent' }
                    }
                  >
                    {tc.isScaleTest && <Flame size={12} strokeWidth={1.5} className="text-amber-500" />}
                    <span>{tc.isScaleTest ? 'Scale Stress Test' : `Case ${tc.caseNumber}`}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setIsCustomActive(true)}
                  className={`apple-press px-3 py-1.5 rounded-lg font-mono text-xs font-medium transition-colors whitespace-nowrap border ${
                    isCustomActive
                      ? 'text-primary'
                      : 'text-muted hover:text-primary'
                  }`}
                  style={
                    isCustomActive
                      ? { backgroundColor: 'var(--ca-surface-elevated)', borderColor: 'var(--ca-border-strong)' }
                      : { backgroundColor: 'var(--ca-surface-muted)', borderColor: 'transparent' }
                  }
                >
                  + Custom Test
                </button>
              </div>

              {/* Selected Test Case Card */}
              {!isCustomActive ? (
                <div
                  className="p-4 rounded-xl border space-y-3"
                  style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
                >
                  {testCases[selectedCaseIdx]?.isScaleTest && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-500 text-xs flex items-center gap-2">
                      <Flame size={14} strokeWidth={1.5} className="shrink-0" />
                      <span>
                        <span className="font-medium">Scale Stress Benchmark:</span> High-N input designed to catch slow solutions. Naive O(N²) or exponential brute force will trigger Time Limit Exceeded (4.0s limit).
                      </span>
                    </div>
                  )}

                  <div>
                    <span className="text-xs font-medium text-muted block mb-1">
                      Input arguments
                    </span>
                    <pre className="font-mono text-xs p-2.5 rounded-lg bg-black/10 dark:bg-black/30 text-primary overflow-x-auto max-h-36">
                      {testCases[selectedCaseIdx]?.input && testCases[selectedCaseIdx]?.input.length > 800
                        ? `${testCases[selectedCaseIdx]?.input.slice(0, 450)}...\n\n# [+ ${testCases[selectedCaseIdx]?.input.length.toLocaleString()} characters in full scale benchmark payload]`
                        : testCases[selectedCaseIdx]?.input}
                    </pre>
                  </div>

                  <div>
                    <span className="text-xs font-medium text-muted block mb-1">
                      Expected output
                    </span>
                    <pre className="font-mono text-xs p-2.5 rounded-lg bg-black/10 dark:bg-black/30 text-emerald-500 font-medium overflow-x-auto">
                      {testCases[selectedCaseIdx]?.expected}
                    </pre>
                  </div>

                  {testCases[selectedCaseIdx]?.explanation && (
                    <p className="text-xs text-muted">
                      Note: {testCases[selectedCaseIdx].explanation}
                    </p>
                  )}
                </div>
              ) : (
                <div
                  className="p-4 rounded-xl border space-y-3"
                  style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
                >
                  <span className="text-xs font-medium text-muted block">
                    Custom stdin / argument input
                  </span>
                  <textarea
                    rows={3}
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    placeholder="e.g. nums = [1, 2, 4, 6, 10], target = 8"
                    className="w-full font-mono text-xs p-2.5 rounded-lg border text-primary focus:outline-hidden focus:ring-1 focus:ring-[var(--ca-accent-solid)]"
                    style={{ backgroundColor: 'var(--ca-surface)', borderColor: 'var(--ca-border)' }}
                  />
                  <p className="text-xs text-muted">
                    Custom inputs will be evaluated when you click &ldquo;Run Tests&rdquo;.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Execution Console Output */}
          {activeTab === 'console' && (
            <div className="space-y-4">
              {isExecuting && (
                <div className="p-8 text-center space-y-3">
                  <div className="inline-block animate-spin" style={{ color: 'var(--ca-accent-solid)' }}>
                    <Loader2 size={24} strokeWidth={1.5} />
                  </div>
                  <p className="text-xs text-muted font-mono">
                    Compiling and evaluating in isolated OnlineCompiler container…
                  </p>
                </div>
              )}

              {execError && (
                <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 space-y-1">
                  <div className="font-medium flex items-center gap-1.5">
                    <AlertTriangle size={14} strokeWidth={1.5} /> Execution Error
                  </div>
                  <p className="font-mono">{execError}</p>
                </div>
              )}

              {!isExecuting && !execError && !execResult && (
                <div className="p-8 text-center text-xs text-muted font-mono">
                  No execution output yet. Click &ldquo;Run Tests&rdquo; or &ldquo;Submit&rdquo; above.
                </div>
              )}

              {!isExecuting && execResult && (
                <div className="space-y-4">
                  {/* Verdict Banner */}
                  <div
                    className={`p-4 rounded-xl border flex items-center justify-between gap-4 ${
                      execResult.verdict === 'Accepted'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {execResult.verdict === 'Accepted' ? (
                        <CheckCircle2 size={18} strokeWidth={1.5} />
                      ) : (
                        <XCircle size={18} strokeWidth={1.5} />
                      )}
                      <div>
                        <span className="font-medium text-sm block">{execResult.verdict}</span>
                        <span className="text-xs opacity-80 tabular-nums">
                          {execResult.totalPassed} of {execResult.totalTests} test cases passed
                        </span>
                      </div>
                    </div>

                    <div className="text-right text-xs font-mono opacity-80 tabular-nums">
                      <span>{execResult.runtimeMs}ms</span> &middot; <span>{execResult.memoryMb}MB</span>
                    </div>
                  </div>

                  {/* Per-Test Case Results List */}
                  {execResult.cases && execResult.cases.length > 0 && (
                    <div className="space-y-2">
                      <span className="text-xs font-medium text-muted block">
                        Test fixture evaluations
                      </span>
                      <div className="divide-y divide-black/5 dark:divide-white/5 rounded-xl border overflow-hidden" style={{ borderColor: 'var(--ca-border)' }}>
                        {execResult.cases.map((c, cIdx) => (
                          <div
                            key={cIdx}
                            className="p-3 bg-black/[0.02] dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums"
                          >
                            <div className="flex items-center gap-2.5">
                              {c.passed ? (
                                <CheckCircle2 size={14} strokeWidth={1.5} className="text-emerald-500 shrink-0" />
                              ) : (
                                <XCircle size={14} strokeWidth={1.5} className="text-rose-500 shrink-0" />
                              )}
                              <span className="font-medium">Case {c.caseNumber}</span>
                            </div>

                            <div className="flex items-center gap-4 text-muted text-xs">
                              {c.runtimeMs !== undefined && <span>{c.runtimeMs}ms</span>}
                              {c.passed ? (
                                <span className="text-emerald-500 font-medium font-sans">Passed</span>
                              ) : (
                                <span className="text-rose-500 font-medium font-sans">
                                  Expected {c.expected || 'valid'}, got {c.actual || 'none'}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Standard Output / Error Logs */}
                  {(execResult.stdout || execResult.stderr) && (
                    <div className="space-y-2">
                      <span className="text-xs font-medium text-muted block">
                        Standard output &amp; error log
                      </span>
                      {execResult.stdout && (
                        <pre
                          className="p-3 rounded-xl font-mono text-xs overflow-x-auto text-zinc-100 border"
                          style={{ backgroundColor: '#0d1117', borderColor: 'var(--ca-border)' }}
                        >
                          {execResult.stdout}
                        </pre>
                      )}
                      {execResult.stderr && (
                        <pre className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 font-mono text-xs overflow-x-auto">
                          {execResult.stderr}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Blueprint Quick-Peek Drawer */}
      {isDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setIsDrawerOpen(false)}
        >
          <div
            className="apple-glass-sheet w-full max-w-xl h-full border-l p-6 overflow-y-auto space-y-6"
            style={{ borderColor: 'var(--ca-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: 'var(--ca-border)' }}>
              <div className="flex items-center gap-2">
                <BookOpen size={18} strokeWidth={1.5} style={{ color: 'var(--ca-accent-solid)' }} />
                <h3 className="text-base font-medium text-primary">
                  {problem.title} &mdash; Blueprint Guide
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                className="btn-secondary apple-press h-8 w-8 p-0 rounded-lg text-muted hover:text-primary flex items-center justify-center"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            {/* Pattern Clues */}
            <div
              className="p-4 rounded-xl border space-y-2"
              style={{
                borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 26%, var(--ca-border))',
                backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 7%, var(--ca-surface))',
              }}
            >
              <span className="text-xs font-medium block" style={{ color: 'var(--ca-accent-solid)' }}>
                Pattern Diagnosis Clues
              </span>
              <ul className="space-y-1.5 text-xs text-primary list-disc list-inside">
                {problem.pattern_clues.map((clue, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {clue}
                  </li>
                ))}
              </ul>
            </div>

            {/* Subgoals Architecture */}
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted block">
                Subgoal Architecture Breakdown
              </span>
              <div className="space-y-2">
                {problem.optimal_solution.subgoals.map((sg, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl border space-y-1"
                    style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
                  >
                    <div className="flex items-center justify-between text-xs font-medium text-primary">
                      <span>{idx + 1}. {sg.title}</span>
                      <span className="font-mono text-xs text-muted tabular-nums">
                        Lines {sg.line_range[0]}–{sg.line_range[1]}
                      </span>
                    </div>
                    <p className="text-xs text-muted leading-relaxed">
                      {sg.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Hint Ladder inside Drawer */}
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted block">
                Progressive Hint Ladder
              </span>
              <div className="space-y-2">
                {problem.hints.slice(0, revealedHintsCount).map((hint, hIdx) => (
                  <div
                    key={hIdx}
                    className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5 text-xs text-primary leading-relaxed"
                  >
                    <span className="font-medium text-amber-500">Hint {hIdx + 1}: </span>
                    {hint}
                  </div>
                ))}

                {revealedHintsCount < problem.hints.length && (
                  <button
                    type="button"
                    onClick={() => setRevealedHintsCount((prev) => prev + 1)}
                    className="btn-secondary w-full py-2 text-xs font-medium gap-1.5 text-amber-500"
                  >
                    <Lightbulb size={14} strokeWidth={1.5} /> Unlock Hint {revealedHintsCount + 1}
                  </button>
                )}
              </div>
            </div>

            {/* Optimal Python Blueprint Reference */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-muted block">
                Reference Python Solution
              </span>
              <pre
                className="p-4 rounded-xl text-zinc-100 font-mono text-xs overflow-x-auto border"
                style={{ backgroundColor: '#0d1117', borderColor: 'var(--ca-border)' }}
              >
                <code>{problem.optimal_solution.code}</code>
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
