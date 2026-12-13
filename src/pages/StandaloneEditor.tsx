import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type { editor as monacoEditor } from 'monaco-editor';
import {
  Check,
  ChevronUp,
  Columns,
  Copy,
  Download,
  Eye,
  FileCode2,
  Keyboard,
  LoaderCircle,
  MessageSquare,
  Play,
  RotateCcw,
  Rows,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { themePalettes } from '../data/themes';
import { readStorage, writeStorage } from '../lib/storage';
import {
  executeEditorCode,
  getEngineDetails,
  prewarmLanguage,
  subscribeEngineStatus,
} from '../services/clientExecution';
import EditorSettingsPopover from '../components/EditorSettingsPopover';
import Tooltip from '../components/ui/Tooltip';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { EditorLoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { LanguageSelect } from '../components/ui/LanguageSelect';
import { getAutocompleteStatusLabel } from '../components/ai/AiAutocompleteStatus';
import { useEditorPreferences } from '../hooks/useEditorPreferences';
import { useAiInlineAutocomplete } from '../hooks/useAiInlineAutocomplete';
import { FocusedAiCoach } from '../components/ai/FocusedAiCoach';
import { useLivePageContext } from '../hooks/useLivePageContext';
import { useEditorAgent } from '../hooks/useEditorAgent';
import { LOCAL_AUTOCOMPLETE_EDITOR_OPTIONS } from '../lib/localAutocomplete';
import { reportsMissingInput, usesBulkStandardInput, usesStandardInput } from '../lib/editorStdin';
import { CODE_LANGUAGE_META } from '../lib/codeLanguages';
import { recordEditorAiOutcome } from '../lib/editorAiOutcomes';

type ConsoleInput = { kind: 'batch' | 'line'; stdin: string; code: string; language: EditorLanguage };
type RunSubmission = { stdin: string; ended: boolean; lines?: string[]; fresh?: boolean };
let editorRevision = 0;

const clampEditorWidth = (width: number) => Math.max(30, Math.min(70, width));

function renderConsoleOutput(output: string, echoes: Array<{ prefix: string; line: string }>) {
  let cursor = 0;
  const sections: React.ReactNode[] = [];
  for (const [index, { prefix, line }] of echoes.entries()) {
    const position = output.startsWith(prefix) ? prefix.length : cursor;
    const offset = Math.max(cursor, position);
    sections.push(output.slice(cursor, offset));
    sections.push(<span key={index} className="text-secondary">{'\n> ' + line + '\n'}</span>);
    cursor = offset + (output[offset] === '\n' ? 1 : 0);
  }
  sections.push(output.slice(cursor));
  return sections;
}

export type EditorLanguage =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'c'
  | 'cpp'
  | 'java'
  | 'rust'
  | 'go';

interface LanguageConfig {
  id: EditorLanguage;
  name: string;
  extension: string;
  defaultFile: string;
  monacoLang: string;
  defaultCode: string;
}

const languageDots: Record<EditorLanguage, string> = {
  python: 'bg-sky-400',
  javascript: 'bg-amber-400',
  typescript: 'bg-blue-400',
  c: CODE_LANGUAGE_META.c.dotClass,
  cpp: 'bg-rose-400',
  java: 'bg-orange-400',
  rust: 'bg-orange-500',
  go: 'bg-sky-500',
};

export const SUPPORTED_LANGUAGES: LanguageConfig[] = [
  {
    id: 'python',
    name: 'Python 3',
    extension: '.py',
    defaultFile: 'main.py',
    monacoLang: 'python',
    defaultCode: `# Python 3 Personal Workspace
def main():
    print("Welcome to Codewise Editor!")
    
    # Example: List comprehension & dictionary demo
    squares = {x: x**2 for x in range(1, 6)}
    print("Squares 1..5:", squares)
    
    # Process sample data
    languages = ["Python", "TypeScript", "Rust", "Go", "C++"]
    print("Available languages in Codewise:", ", ".join(languages))

if __name__ == "__main__":
    main()
`,
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    extension: '.js',
    defaultFile: 'index.js',
    monacoLang: 'javascript',
    defaultCode: `// JavaScript (Node.js) Personal Workspace
function main() {
  console.log("Welcome to Codewise Editor!");

  const users = [
    { id: 1, name: "Ada Lovelace", role: "Pioneer" },
    { id: 2, name: "Alan Turing", role: "Father of CS" },
    { id: 3, name: "Grace Hopper", role: "Innovator" },
  ];

  console.log("Team Roster:");
  console.table(users);

  const total = [10, 25, 45, 80].reduce((sum, n) => sum + n, 0);
  console.log("Computed Total:", total);
}

main();
`,
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    extension: '.ts',
    defaultFile: 'index.ts',
    monacoLang: 'typescript',
    defaultCode: `// TypeScript Personal Workspace
interface Task {
  id: number;
  title: string;
  completed: boolean;
  priority: 'low' | 'medium' | 'high';
}

function processTasks(tasks: Task[]): void {
  console.log(\`Processing \${tasks.length} task(s):\`);
  
  tasks.forEach((t) => {
    const status = t.completed ? "✓" : "○";
    console.log(\`[\${status}] \${t.title} (\${t.priority} priority)\`);
  });
}

const sampleTasks: Task[] = [
  { id: 1, title: "Design distributed queue", completed: true, priority: "high" },
  { id: 2, title: "Benchmark cache latencies", completed: false, priority: "medium" },
  { id: 3, title: "Deploy canary release", completed: false, priority: "high" },
];

processTasks(sampleTasks);
`,
  },
  {
    id: 'c',
    name: CODE_LANGUAGE_META.c.label,
    extension: '.c',
    defaultFile: 'main.c',
    monacoLang: CODE_LANGUAGE_META.c.monacoLanguage,
    defaultCode: `#include <stdio.h>

int main(void) {
    int total = 0;
    for (int number = 1; number <= 10; number++) {
        total += number;
    }

    printf("Sum from 1 to 10: %d\\n", total);
    return 0;
}
`,
  },
  {
    id: 'cpp',
    name: 'C++',
    extension: '.cpp',
    defaultFile: 'main.cpp',
    monacoLang: 'cpp',
    defaultCode: `#include <iostream>
#include <vector>
#include <numeric>
#include <string>

int main() {
    std::cout << "Welcome to Codewise C++ Workspace!" << std::endl;

    std::vector<int> numbers = {10, 20, 30, 40, 50};
    int total = std::accumulate(numbers.begin(), numbers.end(), 0);

    std::cout << "Computed Vector Sum: " << total << std::endl;
    std::cout << "Elements count: " << numbers.size() << std::endl;

    return 0;
}
`,
  },
  {
    id: 'java',
    name: 'Java',
    extension: '.java',
    defaultFile: 'Main.java',
    monacoLang: 'java',
    defaultCode: `import java.util.*;
import java.util.stream.IntStream;

public class Main {
    public static void main(String[] args) {
        System.out.println("Welcome to Codewise Java Workspace!");

        List<String> topics = Arrays.asList("Algorithms", "Data Structures", "System Design");
        System.out.println("Core Topics:");
        for (int i = 0; i < topics.size(); i++) {
            System.out.println((i + 1) + ". " + topics.get(i));
        }

        int sum = IntStream.rangeClosed(1, 10).sum();
        System.out.println("Sum of numbers 1..10: " + sum);
    }
}
`,
  },
  {
    id: 'rust',
    name: 'Rust',
    extension: '.rs',
    defaultFile: 'main.rs',
    monacoLang: 'rust',
    defaultCode: `// Rust Personal Workspace
fn main() {
    println!("Welcome to Codewise Rust Workspace!");

    let primes = vec![2, 3, 5, 7, 11, 13, 17, 19];
    let sum: i32 = primes.iter().sum();

    println!("First 8 primes: {:?}", primes);
    println!("Sum of primes: {}", sum);
}
`,
  },
  {
    id: 'go',
    name: 'Go',
    extension: '.go',
    defaultFile: 'main.go',
    monacoLang: 'go',
    defaultCode: `package main

import "fmt"

func main() {
    fmt.Println("Welcome to Codewise Go Workspace!")

    benchmarks := map[string]int{
        "L1 Cache": 1,
        "RAM":      100,
        "NVMe SSD": 10000,
        "Network":  500000,
    }

    fmt.Println("Latency Benchmarks (nanoseconds):")
    for resource, latency := range benchmarks {
        fmt.Printf("- %-10s : %d ns\\n", resource, latency)
    }
}
`,
  },
];

const STANDALONE_AUTOCOMPLETE_LANGUAGES = SUPPORTED_LANGUAGES.map((lang) => lang.monacoLang);

function loadEditorCode(config: LanguageConfig): string {
  const saved = readStorage<string | null>(`codewise-editor-code-${config.id}`, null);
  // Replace the old Java starter only when the saved draft is identical to it.
  if (config.id === 'java' && saved === config.defaultCode.replace('import java.util.stream.IntStream;\n', '')) {
    return config.defaultCode;
  }
  return saved ?? config.defaultCode;
}

export default function StandaloneEditor() {
  const { palette, theme } = useApp();
  const {
    preferences: editorPrefs,
    updatePreference: updateEditorPref,
    resetPreferences: resetEditorPrefs,
    isDefault: isDefaultEditorPrefs,
  } = useEditorPreferences();

  // Selected language state
  const [language, setLanguage] = useState<EditorLanguage>(() => {
    return readStorage<EditorLanguage>('codewise-editor-lang', 'python');
  });

  const currentLangConfig =
    SUPPORTED_LANGUAGES.find((l) => l.id === language) || SUPPORTED_LANGUAGES[0];

  // Code state per language
  const [code, setCode] = useState<string>(() => loadEditorCode(currentLangConfig));

  const [inputDraft, setInputDraft] = useState('');
  const [pendingInput, setPendingInput] = useState<ConsoleInput | null>(null);
  const [inputEchoes, setInputEchoes] = useState<Array<{ prefix: string; line: string }>>([]);

  // Output console state
  const [output, setOutput] = useState<string>('');
  const [runContext, setRunContext] = useState<{ code: string; language: EditorLanguage; stdout: string; stderr?: string; failed?: boolean }>();
  const [executionTime, setExecutionTime] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const runningRef = useRef(false);
  const stdinRef = useRef<HTMLTextAreaElement>(null);
  const outputBodyRef = useRef<HTMLDivElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);


  // Client execution engine state
  const [engineStatus, setEngineStatus] = useState<string>('');

  // Pre-warm Pyodide when Python is active and listen to runtime status
  useEffect(() => {
    if (language === 'python') {
      prewarmLanguage('python');
    }
    const unsubscribe = subscribeEngineStatus((status) => {
      if (status === 'loading') {
        setEngineStatus('Downloading Wasm…');
      } else if (status === 'ready') {
        setEngineStatus('Ready');
        setTimeout(() => setEngineStatus(''), 2500);
      } else if (status === 'error') {
        setEngineStatus('Error');
      }
    });
    return unsubscribe;
  }, [language]);

  // Layout preference: 'bottom' (docked drawer like Workspace) vs 'side' (side-by-side)
  const [splitLayout, setSplitLayout] = useState<'bottom' | 'side'>(() => {
    return readStorage<'bottom' | 'side'>('codewise-editor-console-layout', 'side');
  });
  const [editorWidth, setEditorWidth] = useState(() => {
    const saved = readStorage('codewise-editor-width', 60);
    return Number.isFinite(saved) ? clampEditorWidth(saved) : 60;
  });
  const [consoleCollapsed, setConsoleCollapsed] = useState<boolean>(false);
  const activeInput = pendingInput?.code === code && pendingInput.language === language ? pendingInput : null;
  useEffect(() => {
    if (activeInput && !consoleCollapsed && !document.activeElement?.closest('#editor-ai-drawer')) stdinRef.current?.focus();
  }, [activeInput, consoleCollapsed]);
  useEffect(() => {
    const body = outputBodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [output, activeInput]);
  const [copied, setCopied] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [confirmResetOpen, setConfirmResetOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const actionsRef = useRef<HTMLDetailsElement>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // File naming
  const [fileName, setFileName] = useState<string>(currentLangConfig.defaultFile);
  const aiAutocomplete = useAiInlineAutocomplete(STANDALONE_AUTOCOMPLETE_LANGUAGES, {
    enabled: editorPrefs.aiAutocomplete,
    autoContinue: false,
    completionStyle: 'single_line',
    language,
    fileName,
    onOutcome: recordEditorAiOutcome,
  }, true);
  const aiTabStatus = getAutocompleteStatusLabel(
    aiAutocomplete.status,
    editorPrefs.aiAutocomplete,
    aiAutocomplete.enabled,
  );

  const editorRef = useRef<monacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof import('monaco-editor') | null>(null);
  const currentRun = runContext?.code === code && runContext.language === language ? runContext : undefined;
  const pendingInputPrompt = activeInput
    ? currentRun?.stdout.trim().split('\n').pop()?.slice(-1024) || 'Program is waiting for standard input.'
    : undefined;
  const revision = useMemo(() => (++editorRevision).toString(36), [language, code, activeInput, isRunning, runContext]);
  const agent = useEditorAgent({
    openPanel: () => setAssistantOpen(true),
    fileName,
    code, language, revision, running: isRunning, pendingInputPrompt,
    consoleOutput: currentRun?.stdout, consoleError: currentRun?.stderr,
    failedRun: currentRun?.failed && !activeInput ? { code, output: currentRun.stdout, error: currentRun.stderr } : undefined,
    execute: executeFromAi,
  });
  useLivePageContext({
    title: 'Code editor', language, code, pendingInputPrompt,
    result: !isRunning && currentRun ? output : undefined, editorRevision: agent.editing || isRunning ? undefined : revision,
  });

  // Monaco theme registration matching Workspace.tsx
  const editorThemeName = `codewise-${palette}-${theme}`;

  const registerEditorTheme = (monaco: typeof import('monaco-editor')) => {
    monacoRef.current = monaco;
    themePalettes.forEach((colors) => {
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

  // Synchronize theme dynamically if monaco is already mounted
  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(editorThemeName);
    }
  }, [editorThemeName]);

  // Persist language selection
  useEffect(() => {
    writeStorage('codewise-editor-lang', language);
  }, [language]);

  // Debounced auto-save code to storage
  useEffect(() => {
    if (agent.editing) return;
    setSaveStatus('saving');
    const timer = setTimeout(() => {
      writeStorage(`codewise-editor-code-${language}`, agent.draftForStorage(code));
      setSaveStatus('saved');
    }, 450);
    return () => clearTimeout(timer);
  }, [code, language, agent.draftForStorage, agent.editing]);

  // Persist layout
  useEffect(() => {
    writeStorage('codewise-editor-console-layout', splitLayout);
    writeStorage('codewise-editor-width', editorWidth);
  }, [splitLayout, editorWidth]);

  // Handle language change
  const handleSelectLanguage = (newLang: EditorLanguage) => {
    if (agent.editing || newLang === language) return;
    writeStorage(`codewise-editor-code-${language}`, agent.draftForStorage(code));
    const config = SUPPORTED_LANGUAGES.find((l) => l.id === newLang) || SUPPORTED_LANGUAGES[0];
    setLanguage(newLang);
    setFileName(config.defaultFile);
    prewarmLanguage(newLang);

    setCode(loadEditorCode(config));
    setPendingInput(null);
    setInputDraft('');
    setSaveStatus('saved');
  };

  // Reset to default starter template
  const handleResetClick = () => {
    if (agent.editing) return;
    setConfirmResetOpen(true);
  };

  const confirmResetCode = () => {
    if (agent.editing) return;
    setCode(currentLangConfig.defaultCode);
    setConfirmResetOpen(false);
    setSaveStatus('saved');
  };

  // Copy code to clipboard
  const handleCopyCode = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  // Download code as file
  const handleDownloadFile = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || currentLangConfig.defaultFile;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Main code runner handler
  async function handleRunCode(submitted?: RunSubmission, fromAgent = false) {
    if (runningRef.current || (agent.editing && !fromAgent)) return 'busy';
    const source = editorRef.current?.getValue() ?? code;
    setConsoleCollapsed(false);
    const isBrowserRun = getEngineDetails(language).isClientSide;
    const stdin = submitted?.stdin ?? '';
    if (!submitted || submitted.fresh) {
      setOutput('');
      setRunContext(undefined);
      setInputEchoes([]);
      setInputDraft('');
      setExecutionTime(null);
    }
    const needsBatchInput = isBrowserRun
      ? usesBulkStandardInput(source, language)
      : usesStandardInput(source, language);
    if (!submitted && needsBatchInput) {
      setPendingInput({ kind: 'batch', stdin: '', code: source, language });
      return 'waiting';
    }
    const lines = submitted?.lines;
    if (lines) {
      setInputEchoes(previous => [...previous, ...lines.map(line => ({ prefix: output, line }))]);
    }
    setPendingInput(null);
    runningRef.current = true;
    setIsRunning(true);
    const verification = agent.getRunVerification();

    try {
      const res = await executeEditorCode({
        code: source,
        language,
        stdin,
        inputMode: isBrowserRun ? { ended: submitted?.ended ?? false } : undefined,
        onStatus: (_status, msg) => {
          if (msg) setEngineStatus(msg);
        },
      });

      const cleanCode = res.success && !res.needsInput
        ? agent.completeRun(source, language, !res.stderr?.trim(), verification) : source;
      const error = res.stderr || (res.success ? undefined : res.details || res.verdict);
      // The server adapter attaches verdict details only when a program ran.
      const programFailed = !res.success && (res.engine !== 'server' || Boolean(res.details));
      setRunContext({ code: cleanCode, language, stdout: res.stdout, stderr: error, failed: programFailed });
      if (!submitted?.ended && (res.needsInput || (!res.success && reportsMissingInput(res.stderr ?? '')))) {
        setOutput(res.stdout);
        setPendingInput({ kind: isBrowserRun ? 'line' : 'batch', stdin, code: source, language });
        return 'waiting';
      }

      setExecutionTime(res.runtimeMs);

      const logs: string[] = [];
      if (res.stdout) logs.push(res.stdout);
      if (res.returnValue !== undefined) {
        logs.push(`↳ Return Value: ${res.returnValue}`);
      }
      if (!res.success) {
        logs.push(res.details || res.verdict);
      }
      if (res.stderr) {
        logs.push(res.stderr.startsWith('[') ? res.stderr : `[STDERR / ERROR]\n${res.stderr}`);
      }
      if (!res.stdout && !res.stderr && res.returnValue === undefined) {
        if (res.verdict === 'Accepted') {
          logs.push(`Execution Verdict: ${res.verdict}\nProcess completed successfully.`);
        }
      }

      setOutput(logs.join('\n'));
      if (res.success) return 'finished';
      return programFailed ? { code: source, output: res.stdout, error } : { unavailable: error || 'Execution is unavailable.' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setOutput(`[Execution Exception]\n${message}`);
      setRunContext({ code: source, language, stdout: '', stderr: message });
      return { unavailable: message };
    } finally {
      runningRef.current = false;
      setIsRunning(false);
    }
  }

  function submitConsoleInput(ended: boolean, supplied?: string) {
    if (!activeInput || runningRef.current || (agent.editing && supplied === undefined)) return;
    setInputDraft('');
    if (activeInput.kind === 'batch' && supplied === undefined) {
      setOutput('');
      setInputEchoes([]);
      setExecutionTime(null);
      return handleRunCode({ stdin: activeInput.stdin + inputDraft, ended: true });
    }
    const input = supplied?.replace(/\r\n?/g, '\n') ?? inputDraft.replace(/\r?\n/g, ' ');
    const addition = input.endsWith('\n') ? input : input + '\n';
    return handleRunCode({
      stdin: ended ? activeInput.stdin : activeInput.stdin + addition,
      ended,
      lines: ended ? undefined : addition.slice(0, -1).split('\n'),
    }, supplied !== undefined);
  }

  async function executeFromAi({ stdin, appendToPending }: { stdin?: string; appendToPending?: boolean }) {
    const waiting = activeInput && activeInput.code === (editorRef.current?.getValue() ?? code);
    if (appendToPending && (!waiting || stdin === undefined)) {
      return { ok: false, message: 'The console is no longer waiting for that input.' };
    }
    const outcome = await (waiting && stdin !== undefined
      ? submitConsoleInput(false, stdin)
      : handleRunCode(stdin === undefined ? undefined : { stdin, ended: false, fresh: true }, true));
    if (!outcome || outcome === 'busy') return { ok: false, message: 'The editor or console is busy.' };
    if (outcome === 'waiting') return { ok: true, message: stdin === undefined ? 'Waiting for stdin' : 'Sent stdin · Waiting for more input' };
    if (typeof outcome === 'object') {
      if (outcome.unavailable !== undefined) return { ok: false, message: outcome.unavailable };
      return { ok: true, message: 'Run reported an error', failure: outcome };
    }
    return { ok: true, message: stdin === undefined ? 'Ran code' : 'Ran with stdin' };
  }

  // Keyboard shortcuts
  useEffect(() => {
    const closeActions = (event: MouseEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) actionsRef.current?.removeAttribute('open');
    };
    document.addEventListener('mousedown', closeActions);
    return () => document.removeEventListener('mousedown', closeActions);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (assistantOpen && agent.handleReviewKey(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && agent.canStop && agent.stop()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === 'Escape' && actionsRef.current?.open) {
        actionsRef.current.open = false;
        actionsRef.current.querySelector('summary')?.focus();
        return;
      }
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        handleRunCode();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!agent.editing) {
          writeStorage(`codewise-editor-code-${language}`, agent.draftForStorage(code));
          setSaveStatus('saved');
        }
        return;
      }
      if (e.altKey && !mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setConsoleCollapsed((prev) => !prev);
        return;
      }
      if (e.key === 'Escape' && shortcutsOpen) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }
      if (e.key === 'Escape' && assistantOpen) {
        e.preventDefault();
        setAssistantOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (!isEditable && !mod && !e.altKey && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((p) => !p);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [code, language, isRunning, shortcutsOpen, assistantOpen, activeInput, output, agent.editing, agent.canStop, agent.stop, agent.draftForStorage, agent.handleReviewKey]);

  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    agent.mount(editor, monaco);
    aiAutocomplete.onMount(editor, monaco);
  };

  const saveStatusTitle =
    saveStatus === 'saved'
      ? 'Code draft is saved in your local browser'
      : saveStatus === 'saving'
      ? 'Saving draft locally…'
      : 'Unsaved changes';

  const saveStatusLabel =
    saveStatus === 'saved' ? 'Saved locally' : saveStatus === 'saving' ? 'Saving…' : 'Unsaved';

  return (
    <section className="workspace-editor-pane h-[calc(100vh-56px)] w-full overflow-hidden flex flex-col select-none">
      <div className="workspace-editor-header">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="workspace-file-icon">
            <FileCode2 size={16} strokeWidth={1.5} />
          </span>

          <input
            type="text"
            value={fileName}
            readOnly={agent.editing}
            onChange={(e) => setFileName(e.target.value)}
            className="bg-transparent border-none outline-hidden text-xs font-medium text-primary truncate hover:bg-black/5 dark:hover:bg-white/5 rounded px-1 -mx-1 font-mono transition-colors"
            title="Click to rename active file"
          />

          <span
            className={`workspace-save-status workspace-save-status-${saveStatus}`}
            title={saveStatusTitle}
            role="status"
            aria-live="polite"
          >
            <i className="workspace-save-dot" />
            <span>{saveStatusLabel}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {engineStatus && language === 'python' && (
            <span
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-muted"
              style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
              role="status"
            >
              <LoaderCircle size={11} className="animate-spin text-sky-400" />
              <span className="truncate max-w-36">{engineStatus}</span>
            </span>
          )}

          {/* Custom Theme-Matched Language Selector */}
          <LanguageSelect
            value={language}
            onChange={(nextLang) => handleSelectLanguage(nextLang)}
            options={SUPPORTED_LANGUAGES.map((lang) => ({
              id: lang.id,
              label: lang.name,
              dotClass: languageDots[lang.id] || 'bg-sky-400',
              hint: lang.extension,
            }))}
          />

          <button
            type="button"
            className={`workspace-icon-button apple-press ${
              assistantOpen ? 'border-[var(--ca-accent-solid)] bg-[var(--ca-surface-muted)] text-primary' : ''
            }`}
            aria-label="AI Assistant"
            aria-expanded={assistantOpen}
            aria-controls="editor-ai-drawer"
            title="AI Assistant"
            onClick={() => setAssistantOpen((open) => !open)}
          >
            <MessageSquare size={14} strokeWidth={1.5} />
          </button>

          <details className="relative" ref={actionsRef}>
            <summary className="workspace-icon-button cursor-pointer list-none" aria-label="Editor actions" title="Editor actions">•••</summary>
            <div className="absolute right-0 top-full z-50 mt-2 flex min-w-48 flex-col items-stretch gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-3 shadow-xl">
              <button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--ca-surface-muted)]" onClick={() => { actionsRef.current!.open = false; handleResetClick(); }}><RotateCcw size={14} /> Reset code</button>
              <button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--ca-surface-muted)]" onClick={handleCopyCode}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy code'}</button>
              <button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--ca-surface-muted)]" onClick={() => { handleDownloadFile(); actionsRef.current!.open = false; }}><Download size={14} /> Download file</button>
              <button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-[var(--ca-surface-muted)]" onClick={() => { actionsRef.current!.open = false; setShortcutsOpen(true); }}><Keyboard size={14} /> Keyboard shortcuts <span className="ml-auto text-muted">?</span></button>
              <EditorSettingsPopover preferences={editorPrefs} updatePreference={updateEditorPref} resetPreferences={resetEditorPrefs} isDefault={isDefaultEditorPrefs} showLabel />
            </div>
          </details>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          2. WORKSPACE BODY: MONACO EDITOR + CONSOLE + OPTIONAL AI PANE
      ────────────────────────────────────────────────────────────── */}
      <div className="flex-1 flex overflow-hidden min-h-0">
        <div
          ref={splitRef}
          className={`flex-1 flex overflow-hidden min-h-0 min-w-0 ${
            splitLayout === 'side' && !consoleCollapsed ? 'flex-col md:flex-row' : 'flex-col'
          }`}
        >
        {/* Monaco Editor Stage */}
        <div className="workspace-editor-stage flex-1 relative min-h-0 min-w-0 overflow-hidden" data-lenis-prevent>
          {/* The wrapper uses setValue for read-only updates, which clears decorations and undo history. */}
          <Editor
            height="100%"
            path={`personal-workspace/${language}/${currentLangConfig.defaultFile}`}
            language={currentLangConfig.monacoLang}
            defaultValue={code}
            value={agent.editing ? undefined : code}
            loading={<EditorLoadingSkeleton />}
            onChange={(val) => setCode(val ?? '')}
            onMount={handleEditorDidMount}
            beforeMount={registerEditorTheme}
            theme={editorThemeName}
            options={{
              ...LOCAL_AUTOCOMPLETE_EDITOR_OPTIONS,
              inlineSuggest: aiAutocomplete.inlineSuggest,
              suggest: aiAutocomplete.suggest,
              minimap: { enabled: editorPrefs.minimap },
              fontSize: editorPrefs.fontSize,
              fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
              fontLigatures: true,
              padding: { top: 22, bottom: 18 },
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
          {agent.editing && (
            <div className="absolute right-3 top-2 z-10 flex items-center gap-2 rounded-full border border-[var(--ca-border)] bg-[var(--ca-surface)] px-3 py-1.5 text-xs text-primary shadow-sm">
              <LoaderCircle size={13} aria-hidden="true" className="animate-spin themed-link" />
              <span role="status">AI editing live…</span>
              <button type="button" className="font-semibold themed-link" onClick={agent.stop}>Stop (Esc)</button>
            </div>
          )}
          {!agent.editing && (agent.hasMarkers || agent.canRevert) && (
            <div className="absolute right-3 top-2 z-10 flex gap-1.5">
              {agent.canRevert && <button type="button" disabled={agent.busy} className="ai-action-chip" onClick={agent.revert}>Revert AI edit</button>}
              {agent.hasMarkers && <button type="button" disabled={agent.busy} className="ai-action-chip" onClick={agent.clear}>Clear debug markers</button>}
            </div>
          )}
        </div>

        {splitLayout === 'side' && !consoleCollapsed && (
          <div
            role="separator"
            aria-label="Resize editor and output"
            aria-orientation="vertical"
            aria-valuemin={30}
            aria-valuemax={70}
            aria-valuenow={editorWidth}
            tabIndex={0}
            className="standalone-editor-divider hidden md:block"
            onPointerDown={event => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              event.currentTarget.focus();
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId) || !splitRef.current) return;
              const rect = splitRef.current.getBoundingClientRect();
              const offset = event.clientX - rect.left;
              setEditorWidth(clampEditorWidth(Math.round(offset / rect.width * 100)));
            }}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const towardRight = event.key === 'ArrowRight';
              setEditorWidth(width => clampEditorWidth(width + (towardRight ? 5 : -5)));
            }}
          />
        )}
        <section
          className={`workspace-console ${
            consoleCollapsed ? 'workspace-console-collapsed' : ''
          } ${
            splitLayout === 'side' && !consoleCollapsed
              ? 'standalone-side-console border-t flex flex-col'
              : 'border-t flex flex-col'
          }`}
          style={{ '--console-width': `${100 - editorWidth}%` } as React.CSSProperties}
        >
          {consoleCollapsed ? (
          <div
            className={`flex items-center justify-between px-4 py-2 text-xs text-muted`}
            style={{ background: 'var(--ca-surface)' }}
          >
            <button
              type="button"
              onClick={() => setConsoleCollapsed(false)}
              className="inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-primary transition-colors py-0.5"
              aria-expanded={false}
              title="Expand console (Alt+J)"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded border text-muted" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
                <ChevronUp size={12} strokeWidth={1.5} />
              </span>
              <span>Console &amp; terminal</span>
              {executionTime !== null && (
                <span className="workspace-console-count tabular-nums inline-flex items-center gap-1">
                  {executionTime}ms
                </span>
              )}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRunCode()}
                disabled={isRunning || agent.editing}
                className="standalone-run-beam h-7 px-3 text-xs font-medium gap-1.5 flex items-center"
                title="Run code (Ctrl+Enter)"
              >
                {isRunning ? (
                  <>
                    <LoaderCircle size={12} strokeWidth={1.5} className="animate-spin" />
                    <span>Running…</span>
                  </>
                ) : (
                  <>
                    <Play size={12} strokeWidth={1.5} />
                    <span>Run</span>
                  </>
                )}
              </button>
            </div>
          </div>
          ) : (
            /* Expanded console */
            <>
              <div className="workspace-console-header">
                <div className="flex min-w-0 items-center gap-1.5">
                  <div className="standalone-output-label">
                    <Terminal size={13} aria-hidden="true" />
                    <span>Output</span>
                    {executionTime !== null && (
                      <span className="workspace-console-count tabular-nums">{executionTime}ms</span>
                    )}
                  </div>

                  {/* Switch between Bottom Console and Side Console */}
                  <button
                    type="button"
                    onClick={() => setSplitLayout((p) => (p === 'bottom' ? 'side' : 'bottom'))}
                    className="workspace-icon-button h-7 w-7 hidden md:inline-flex"
                    title={
                      splitLayout === 'bottom'
                        ? 'Switch to side console layout'
                        : 'Switch to bottom console layout'
                    }
                  >
                    {splitLayout === 'bottom' ? <Columns size={13} /> : <Rows size={13} />}
                  </button>
                </div>

                {/* Console actions */}
                <div className="flex items-center gap-2">
                  {(output || inputEchoes.length > 0) && !activeInput && !isRunning && (
                    <button
                      type="button"
                      onClick={() => {
                        setOutput('');
                        setRunContext(undefined);
                        setInputEchoes([]);
                        setExecutionTime(null);
                      }}
                      className="workspace-icon-button h-7 w-7"
                      title="Clear console output"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}

                  {/* Clean Theme-Styled RUN Button */}
                  <button
                    type="button"
                    onClick={() => void handleRunCode()}
                    disabled={isRunning || agent.editing}
                    className="standalone-run-beam workspace-run-button flex items-center gap-1.5"
                    title="Run code (Ctrl+Enter)"
                  >
                    {isRunning ? (
                      <>
                        <LoaderCircle size={13} className="animate-spin" />
                        <span>Running…</span>
                      </>
                    ) : (
                      <>
                        <Play size={12} className="fill-current" />
                        <span>Run</span>
                      </>
                    )}
                    <kbd className="hidden sm:inline-block px-1 py-0.2 rounded-sm bg-white/20 text-[9px] font-mono font-semibold">
                      Ctrl+↵
                    </kbd>
                  </button>
                </div>
              </div>

              {/* Console Body: Fully styled with theme variables for light and dark modes */}
              <div
                className={`workspace-console-body ${
                  splitLayout === 'side' ? 'standalone-console-body' : ''
                }`}
              >
                {(output || inputEchoes.length > 0) && (
                  <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words select-text">
                    {renderConsoleOutput(output, inputEchoes)}
                  </pre>
                )}
                {activeInput && (
                  <form className="flex flex-col gap-2 py-1" onSubmit={event => {
                    event.preventDefault();
                    submitConsoleInput(false);
                  }}>
                    <textarea
                      ref={stdinRef}
                      aria-label="Standard input (stdin)"
                      value={inputDraft}
                      onChange={event => setInputDraft(event.target.value)}
                      onKeyDown={event => {
                        if (activeInput.kind === 'line' && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          submitConsoleInput(false);
                        }
                      }}
                      placeholder={activeInput.kind === 'batch' ? 'Enter program input' : 'Type a line and press Enter'}
                      rows={activeInput.kind === 'batch' ? 4 : 1}
                      className="w-full select-text rounded-md border border-[var(--ca-border)] bg-transparent px-2 py-1.5 text-xs font-mono text-primary"
                    />
                    <div className="flex items-center gap-3">
                      <button type="submit" className="btn-secondary px-2 py-1 text-xs">
                        {activeInput.kind === 'batch' ? 'Run with input' : 'Send'}
                      </button>
                      {activeInput.kind === 'line' && (
                        <button type="button" className="text-xs text-muted" onClick={() => submitConsoleInput(true)}>
                          End input
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </section>
        </div>

        {assistantOpen && (
          <>
            <div
              className="fixed inset-0 z-[55] bg-black/30 backdrop-blur-[2px] lg:hidden"
              onClick={() => setAssistantOpen(false)}
              aria-hidden="true"
            />
            <aside
              id="editor-ai-drawer"
              aria-label="AI Assistant"
              className="apple-docked-pane-enter fixed inset-y-3 right-3 z-[60] flex w-[min(25rem,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl apple-glass-sheet lg:static lg:inset-auto lg:z-auto lg:h-full lg:w-[380px] xl:w-[420px] lg:shrink-0 lg:rounded-none lg:border-0 lg:border-l lg:border-[var(--ca-border)] lg:bg-[var(--ca-surface)] lg:backdrop-blur-none lg:shadow-none"
            >
              <FocusedAiCoach
                mode="editor"
                title="AI Assistant"
                editorAgent={agent}
                onClose={() => setAssistantOpen(false)}
                actions={[]}
              />
            </aside>
          </>
        )}
      </div>

      {/* ─────────────────────────────────────────────────────────────
          4. CONFIRM RESET MODAL
      ────────────────────────────────────────────────────────────── */}
      <ConfirmDialog
        open={confirmResetOpen}
        title={`Reset ${currentLangConfig.name} code?`}
        description="This will replace your current code for this language with the clean default starter template. This action cannot be undone."
        confirmLabel="Reset code"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={confirmResetCode}
        onCancel={() => setConfirmResetOpen(false)}
      />

      {/* ─────────────────────────────────────────────────────────────
          5. KEYBOARD SHORTCUTS REFERENCE MODAL
      ────────────────────────────────────────────────────────────── */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px] ca-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-shortcuts-title"
            className="apple-glass-sheet ca-modal-panel w-full max-w-md rounded-2xl border p-5 sm:p-6"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div
              className="flex items-center justify-between gap-3 border-b pb-3"
              style={{ borderColor: 'var(--ca-border)' }}
            >
              <div className="flex items-center gap-2">
                <Keyboard size={16} className="themed-link" aria-hidden="true" />
                <h3 id="editor-shortcuts-title" className="font-display text-base font-semibold text-primary">
                  Code Editor keyboard shortcuts
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close keyboard shortcuts"
                className="rounded-lg p-1.5 text-muted transition hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
              >
                <X size={16} />
              </button>
            </div>
            <dl className="mt-4 space-y-2.5 text-xs">
              {[
                ['Ctrl / Cmd + Enter', 'Run code or view live preview'],
                ['Ctrl / Cmd + S', 'Save draft locally right now'],
                ['Alt + J', 'Toggle terminal & console drawer'],
                ['Alt + Shift + L', 'Open Live Coach'],
                ['Ctrl / Cmd + Shift + A', 'Open Codewise AI'],
                ['Tab', 'Accept the AI suggestion'],
                ['Ctrl / Cmd + →', 'Accept the next word'],
                ['Alt + \\', 'Request a longer AI suggestion'],
                ['Esc', 'Dismiss the AI suggestion'],
                ['?', 'Toggle this shortcuts reference'],
              ].map(([keys, desc]) => (
                <div key={keys} className="flex items-center justify-between gap-3">
                  <dt className="text-muted">{desc}</dt>
                  <dd className="shrink-0">
                    <kbd className="ca-kbd">{keys}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="btn-primary py-1.5 text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
