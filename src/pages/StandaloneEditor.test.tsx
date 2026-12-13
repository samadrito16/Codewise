import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiFetch, apiRequest } from '../lib/api';
import { runJsInWorker } from '../services/clientExecution/jsWorkerRunner';
import { runPythonInPyodide } from '../services/clientExecution/pyodideRunner';
import type { EditorAgentAction } from '../services/aiService';
import StandaloneEditor, { SUPPORTED_LANGUAGES } from './StandaloneEditor';

vi.mock('@monaco-editor/react', async () => {
  const { useEffect, useRef } = await import('react');
  class Range {
    constructor(public startLine: number, public startColumn: number, public endLine: number, public endColumn: number) {}
    getStartPosition() { return { lineNumber: this.startLine, column: this.startColumn }; }
    static fromPositions(start: { lineNumber: number; column: number }, end: { lineNumber: number; column: number }) {
      return new Range(start.lineNumber, start.column, end.lineNumber, end.column);
    }
  }
  return { DiffEditor: () => null, default: ({ value, defaultValue, onMount, onChange }: {
    value?: string; defaultValue: string; onMount: (editor: unknown, monaco: unknown) => void; onChange: (code: string) => void;
  }) => {
    const draft = useRef(value ?? defaultValue);
    if (value !== undefined) draft.current = value;
    useEffect(() => {
      const subscription = () => ({ dispose() {} });
      let version = 1;
      const lines = () => draft.current.split('\n');
      const getOffsetAt = ({ lineNumber, column }: { lineNumber: number; column: number }) =>
        lines().slice(0, lineNumber - 1).reduce((total, line) => total + line.length + 1, column - 1);
      const limits = (range: Range) => [
        getOffsetAt(range.getStartPosition()), getOffsetAt({ lineNumber: range.endLine, column: range.endColumn }),
      ] as const;
      const model = {
        getValue: () => draft.current, getVersionId: () => version, getAlternativeVersionId: () => version,
        onDidChangeContent: subscription, isDisposed: () => false, deltaDecorations: () => [], getDecorationRange: () => undefined,
        getEOL: () => '\n', getLineCount: () => lines().length,
        getLineContent: (line: number) => lines()[line - 1], getLineMaxColumn: (line: number) => lines()[line - 1].length + 1,
        getOffsetAt,
        getPositionAt(offset: number) {
          const prefix = draft.current.slice(0, offset).split('\n');
          return { lineNumber: prefix.length, column: prefix[prefix.length - 1].length + 1 };
        },
        getValueInRange: (range: Range) => draft.current.slice(...limits(range)),
        getFullModelRange: () => new Range(1, 1, lines().length, lines().slice(-1)[0]!.length + 1),
        pushStackElement() {},
        pushEditOperations(_selection: unknown, [{ range, text }]: [{ range: Range; text: string }]) {
          const [start, end] = limits(range);
          draft.current = draft.current.slice(0, start) + text + draft.current.slice(end);
          version++;
          onChange(draft.current);
        },
      };
      onMount({ getValue: model.getValue, getModel: () => model, onDidChangeModel: subscription, getSelections: () => [],
        addAction: subscription,
        updateOptions() {}, trigger() {}, revealLineInCenterIfOutsideViewport() {} },
        { editor: { setTheme() {}, TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 } }, Range });
    }, []);
    return null;
  } };
});
vi.mock('../context/AppContext', () => ({ useApp: () => ({ palette: 'default', theme: 'dark' }) }));
vi.mock('../context/AiContext', () => {
  const context = { canUseMode: () => true, status: { credits: { remaining: 7, limit: 20 } },
    refreshStatus: vi.fn(), liveCoach: { setLiveEditorActionHandler: () => () => {} } };
  return { useAi: () => context };
});
vi.mock('../hooks/useLivePageContext', () => ({ useLivePageContext: vi.fn() }));
vi.mock('../hooks/useAiInlineAutocomplete', () => ({
  useAiInlineAutocomplete: () => ({ status: 'idle', enabled: false, onMount() {} }),
}));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn(), apiRequest: vi.fn() }));
vi.mock('../hooks/useVoiceDictation', () => ({
  useVoiceDictation: ({ onTranscript }: { onTranscript: (text: string) => void }) => ({
    stop() {}, clearError() {}, isSupported: true, toggle() { onTranscript('Pass Alice'); },
  }),
}));
vi.mock('../services/clientExecution/jsWorkerRunner', () => ({ runJsInWorker: vi.fn() }));
vi.mock('../services/clientExecution/pyodideRunner', () => ({
  runPythonInPyodide: vi.fn(),
  prewarmPyodide: vi.fn(),
  subscribePyodideStatus: () => () => {},
}));

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(SUPPORTED_LANGUAGES)('runs the $name starter through the editor and renders its output', async ({ id, defaultCode }) => {
  const stdout = `Output for ${id}`;
  const result = { success: true, verdict: 'Accepted', stdout, runtimeMs: 42, exitCode: 0 } as const;
  const stdin = '';
  if (id !== 'c') localStorage.setItem('codewise-editor-lang', JSON.stringify(id));
  localStorage.setItem('codewise-editor-stdin', JSON.stringify(stdin));
  if (id === 'java') {
    localStorage.setItem('codewise-editor-code-java', JSON.stringify(defaultCode.replace('import java.util.stream.IntStream;\n', '')));
  }
  vi.mocked(apiRequest).mockResolvedValue(result);
  vi.mocked(runJsInWorker).mockResolvedValue({ ...result, engine: 'isolated-worker' });
  vi.mocked(runPythonInPyodide).mockResolvedValue({ ...result, engine: 'pyodide-wasm' });

  render(<StandaloneEditor />);
  if (id === 'c') {
    fireEvent.click(screen.getByRole('button', { name: 'Choose programming language' }));
    fireEvent.click(screen.getByRole('option', { name: /^C \.c$/ }));
  }
  fireEvent.click(screen.getAllByTitle('Run code (Ctrl+Enter)')[0]);
  await screen.findByText(stdout);

  if (id === 'python') {
    expect(runPythonInPyodide).toHaveBeenCalledWith(defaultCode, stdin, 10000, expect.any(Function));
    expect(apiRequest).not.toHaveBeenCalled();
  } else if (id === 'javascript' || id === 'typescript') {
    expect(runJsInWorker).toHaveBeenCalledWith(defaultCode, stdin, id === 'typescript', 5000, { ended: false });
    expect(apiRequest).not.toHaveBeenCalled();
  } else {
    expect(apiRequest).toHaveBeenCalledWith('/submissions/standalone/run', {
      method: 'POST',
      body: JSON.stringify({ code: defaultCode, language: id, stdin }),
    });
  }
});

const stdinPrograms = [
  ['c', 'int n; scanf("%d", &n);'],
  ['cpp', 'int n; std::cin >> n;'],
  ['java', 'new Scanner(System.in).nextInt();'],
  ['rust', 'std::io::stdin().read_line(&mut line).unwrap();'],
  ['go', 'fmt.Scanln(&n)'],
] as const;

it.each(stdinPrograms)('accepts compiled program input in the output console for %s', async (id, code) => {
  const result = { success: true, verdict: 'Accepted', stdout: 'Output after input', runtimeMs: 42, exitCode: 0 } as const;
  localStorage.setItem('codewise-editor-lang', JSON.stringify(id));
  localStorage.setItem(`codewise-editor-code-${id}`, JSON.stringify(code));
  vi.mocked(apiRequest).mockResolvedValue(result);
  vi.mocked(runJsInWorker).mockResolvedValue({ ...result, engine: 'isolated-worker' });
  vi.mocked(runPythonInPyodide).mockResolvedValue({ ...result, engine: 'pyodide-wasm' });

  render(<StandaloneEditor />);
  fireEvent.click(screen.getAllByTitle('Run code (Ctrl+Enter)')[0]);
  const input = screen.getByRole('textbox', { name: 'Standard input (stdin)' });
  expect(document.activeElement).toBe(input);
  expect(apiRequest).not.toHaveBeenCalled();
  expect(runJsInWorker).not.toHaveBeenCalled();
  expect(runPythonInPyodide).not.toHaveBeenCalled();

  const stdin = '  41\n\n';
  fireEvent.change(input, { target: { value: stdin } });
  fireEvent.click(screen.getByRole('button', { name: 'Run with input' }));
  await screen.findByText(result.stdout);
  expect(screen.queryByRole('textbox', { name: 'Standard input (stdin)' })).toBeNull();
  expect(apiRequest).toHaveBeenCalledWith('/submissions/standalone/run', {
    method: 'POST', body: JSON.stringify({ code, language: id, stdin }),
  });
});

it('shows a prompt and accepts multiple lines in the output console', async () => {
  localStorage.setItem('codewise-editor-lang', JSON.stringify('javascript'));
  const result = { success: true, verdict: 'Accepted', runtimeMs: 1, engine: 'isolated-worker' } as const;
  vi.mocked(runJsInWorker)
    .mockResolvedValueOnce({ ...result, stdout: 'First name?', needsInput: true })
    .mockResolvedValueOnce({ ...result, stdout: 'First name?\nLast name?', needsInput: true })
    .mockResolvedValueOnce({ ...result, stdout: 'First name?\nLast name?\nHello, Ada Lovelace' });

  render(<StandaloneEditor />);
  expect(screen.queryByText(/Ready when you are/)).toBeNull();
  expect(screen.queryByRole('tab', { name: /input/i })).toBeNull();
  fireEvent.click(screen.getByTitle('Run code (Ctrl+Enter)'));
  let input = await screen.findByRole('textbox', { name: 'Standard input (stdin)' });
  expect(screen.getByText('First name?')).toBeTruthy();
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: 'Ada' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  input = await screen.findByRole('textbox', { name: 'Standard input (stdin)' });
  expect(screen.getByText(/Last name/)).toBeTruthy();
  fireEvent.change(input, { target: { value: 'Lovelace' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText(/Hello, Ada Lovelace/);
  expect(screen.queryByRole('textbox', { name: 'Standard input (stdin)' })).toBeNull();
  expect(runJsInWorker).toHaveBeenLastCalledWith(expect.any(String), 'Ada\nLovelace\n', false, 5000, { ended: false });
});

it('defaults to a resizable right console and offers a single layout switch', () => {
  render(<StandaloneEditor />);
  expect(screen.getByText('Output').parentElement?.classList.contains('standalone-output-label')).toBe(true);
  expect(screen.getByTitle('Run code (Ctrl+Enter)').classList.contains('standalone-run-beam')).toBe(true);
  expect(screen.queryByTitle('Collapse console (Alt+J)')).toBeNull();
  expect(screen.queryByRole('button', { name: /move output|provide input/i })).toBeNull();
  const separator = screen.getByRole('separator', { name: 'Resize editor and output' });
  expect(separator.getAttribute('aria-valuenow')).toBe('60');
  fireEvent.keyDown(separator, { key: 'ArrowRight' });
  expect(separator.getAttribute('aria-valuenow')).toBe('65');
  fireEvent.click(screen.getByTitle('Switch to bottom console layout'));
  expect(screen.queryByRole('separator')).toBeNull();
  fireEvent.click(screen.getByTitle('Switch to side console layout'));
  expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('65');
});

it.each([
  ['python', 'import sys\nprint(sys.stdin.read())'],
  ['javascript', 'console.log(stdin)'],
  ['typescript', 'console.log(readAll())'],
] as const)('automatically asks for full stdin in the %s console', async (language, code) => {
  localStorage.setItem('codewise-editor-lang', JSON.stringify(language));
  localStorage.setItem(`codewise-editor-code-${language}`, JSON.stringify(code));
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByTitle('Run code (Ctrl+Enter)'));
  expect(await screen.findByRole('textbox', { name: 'Standard input (stdin)' })).toBe(document.activeElement);
  expect(runPythonInPyodide).not.toHaveBeenCalled();
  expect(runJsInWorker).not.toHaveBeenCalled();
});

function executionStream(action: EditorAgentAction, summary: string, complete = true) {
  return new Response([
    `event: action\ndata: ${JSON.stringify(action)}\n\n`,
    `event: delta\ndata: ${JSON.stringify({ delta: summary })}\n\n`,
    complete ? `event: done\ndata: ${JSON.stringify({ summary, status: 'ok', actions: [action], maskedSecrets: [] })}\n\n` : '',
  ].join(''), { headers: { 'content-type': 'text/event-stream' } });
}

it('discards a rewrite and its auto-run when the assistant stream ends before completion', async () => {
  const starter = 'console.log("original");';
  localStorage.setItem('codewise-editor-lang', JSON.stringify('javascript'));
  localStorage.setItem('codewise-editor-code-javascript', JSON.stringify(starter));
  vi.mocked(apiFetch).mockResolvedValueOnce(executionStream({
    type: 'rewrite', autoRun: true, edits: [
      { startLine: 1, endLine: 1, oldText: starter, newText: 'console.log("edited");', explanation: 'Update the message.' },
    ],
  }, 'Updated the message.', false));

  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the editor assistant' }), {
    target: { value: 'Update the message and run the code' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));

  await screen.findByText('The editor assistant stream ended early. Please try again.');
  expect(screen.getByText('Updated the message.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Revert AI edit' })).toBeNull();
  expect(runJsInWorker).not.toHaveBeenCalled();

  vi.mocked(runJsInWorker).mockResolvedValueOnce({
    success: true, verdict: 'Accepted', stdout: 'original', runtimeMs: 1, engine: 'isolated-worker',
  });
  fireEvent.click(screen.getByTitle('Run code (Ctrl+Enter)'));
  await screen.findByText('original');
  expect(runJsInWorker).toHaveBeenCalledWith(starter, '', false, 5000, { ended: false });
});

it('runs Python from chat, sends stdin from voice dictation, and keeps both turns until New chat', async () => {
  const code = 'value = input("Name? ")\nprint("Hello", value)';
  localStorage.setItem('codewise-editor-code-python', JSON.stringify(code));
  const initial = { success: false, verdict: 'Runtime Error', stdout: 'Name? ', stderr: 'EOFError: EOF when reading a line',
    runtimeMs: 1, engine: 'pyodide-wasm' } as const;
  vi.mocked(runPythonInPyodide)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...initial, success: true, verdict: 'Accepted', stdout: 'Name? Hello Alice', stderr: undefined });
  vi.mocked(apiFetch)
    .mockResolvedValueOnce(executionStream({ type: 'execute' }, 'Opening the program.'))
    .mockResolvedValueOnce(executionStream({ type: 'execute', stdin: 'Alice', appendToPending: true }, 'Sending the name.'));
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the editor assistant' }), { target: { value: 'Run my code.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));
  await screen.findByText('Waiting for stdin');
  expect(screen.getByRole('textbox', { name: 'Standard input (stdin)' })).toBeTruthy();
  expect(screen.queryByLabelText('Auto-send voice')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Start voice input' }));
  expect((screen.getByRole('textbox', { name: 'Ask the editor assistant' }) as HTMLTextAreaElement).value).toBe('Pass Alice');
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));
  await screen.findByText('Ran with stdin');
  expect(screen.getByText('Opening the program.')).toBeTruthy();
  expect(screen.getByText('Pass Alice')).toBeTruthy();
  expect(runPythonInPyodide).toHaveBeenLastCalledWith(code, 'Alice\n', 10000, expect.any(Function));
  const second = vi.mocked(apiFetch).mock.calls[1][1];
  expect(JSON.parse(String(second?.body))).toMatchObject({
    prompt: 'Pass Alice', pendingInputPrompt: 'Name?', consoleOutput: 'Name? ',
    history: [{ role: 'user', text: 'Run my code.' }, { role: 'assistant', text: 'Opening the program.' }],
  });
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(screen.queryByText('Opening the program.')).toBeNull();
  expect(screen.getByText(/Hello Alice/)).toBeTruthy();
});

it('sends a multi-line Java batch from the editor assistant', async () => {
  const code = 'var scanner = new Scanner(System.in);\nscanner.nextInt();\nscanner.next();';
  localStorage.setItem('codewise-editor-lang', JSON.stringify('java'));
  localStorage.setItem('codewise-editor-code-java', JSON.stringify(code));
  vi.mocked(apiFetch).mockResolvedValueOnce(executionStream({ type: 'execute', stdin: '5\nAlice' }, 'Running with both inputs.'));
  vi.mocked(apiRequest).mockResolvedValue({ success: true, verdict: 'Accepted', stdout: '5 Alice', runtimeMs: 3, exitCode: 0 });
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the editor assistant' }), { target: { value: 'Execute with 5 and Alice' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));
  await screen.findByText('Ran with stdin');
  expect(apiRequest).toHaveBeenCalledWith('/submissions/standalone/run', {
    method: 'POST', body: JSON.stringify({ code, language: 'java', stdin: '5\nAlice' }),
  });
});

it('reviews the entire generated program before writing and running it, then allows revert', async () => {
  sessionStorage.removeItem('codewise:editor-ai:verifiedRun');
  const starter = '// Starter\nconsole.log("hello");\n';
  const program = `const values = Array.from({ length: 20 }, (_, index) => index + 1);
for (let index = 0; index < values.length - 1; index++) {
  let largest = index;
  for (let next = index + 1; next < values.length; next++) {
    if (values[next] > values[largest]) largest = next;
  }
  [values[index], values[largest]] = [values[largest], values[index]];
}
console.log(values.join(' '));`;
  localStorage.setItem('codewise-editor-lang', JSON.stringify('javascript'));
  localStorage.setItem('codewise-editor-code-javascript', JSON.stringify(starter));
  vi.mocked(apiFetch).mockResolvedValueOnce(executionStream({
    type: 'rewrite', autoRun: true, edits: [
      { startLine: 1, endLine: 3, oldText: starter, newText: program, explanation: 'Write descending selection sort.' },
    ],
  }, 'Selection sort moves the largest remaining element into place.'));
  vi.mocked(runJsInWorker).mockImplementationOnce(async code => {
    expect(code).toBe(program);
    const lines: string[] = [];
    new Function('console', program)({ log: (line: string) => lines.push(line) });
    return { success: true, verdict: 'Accepted', stdout: lines.join('\n'), runtimeMs: 1, engine: 'isolated-worker' };
  });
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the editor assistant' }), {
    target: { value: 'Write the selection sort program and execute it by sorting 20 elements in descending order' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));
  const accept = await screen.findByRole('button', { name: /Accept and run/ });
  expect(runJsInWorker).not.toHaveBeenCalled();
  fireEvent.click(accept);
  await screen.findByText('20 19 18 17 16 15 14 13 12 11 10 9 8 7 6 5 4 3 2 1', {}, { timeout: 3000 });
  expect(await screen.findByText('Rewrote lines 1–3 · Ran code')).toBeTruthy();
  expect(sessionStorage.getItem('codewise:editor-ai:verifiedRun')).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Revert AI edit' }));
  expect(screen.queryByRole('button', { name: 'Revert AI edit' })).toBeNull();
});

it('matches the main composer layout and keeps suggestions and the language out of the drawer', () => {
  localStorage.setItem('codewise-editor-lang', JSON.stringify('c'));
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  const panel = within(screen.getByRole('complementary', { name: 'AI Assistant' }));
  const input = panel.getByRole('textbox', { name: 'Ask the editor assistant' });
  const mic = panel.getByRole('button', { name: 'Start voice input' });
  const send = panel.getByRole('button', { name: 'Send command' });
  expect(input.closest('.ai-composer-box--beam')).toBeTruthy();
  expect(mic.nextElementSibling).toBe(send);
  expect(panel.queryByText(/credits/i)).toBeNull();
  expect(panel.queryByText(/\/ 20|^c$/i)).toBeNull();
  expect(panel.getByRole('log').children).toHaveLength(0);
  expect(panel.queryByRole('button', { name: 'Revert AI edit' })).toBeNull();
});

it('does not offer to fix an execution service quota error', async () => {
  localStorage.setItem('codewise-editor-lang', JSON.stringify('cpp'));
  vi.mocked(apiRequest).mockRejectedValueOnce(Object.assign(new Error('Execution quota exhausted'), { status: 429 }));
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.click(screen.getAllByTitle('Run code (Ctrl+Enter)')[0]);
  await screen.findByText(/Execution quota exhausted/);
  expect(screen.queryByRole('button', { name: 'Fix failing run' })).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('uses the current failed run for a follow-up and reviews the repair before running it', async () => {
  const starter = 'console.log("original");';
  const firstEdit = 'console.log("first edit");';
  const repair = 'console.log("working");';
  const response = (oldText: string, newText: string, summary: string) => executionStream({
    type: 'rewrite', autoRun: true, edits: [{ startLine: 1, endLine: 1, oldText, newText, explanation: summary }],
  }, summary);
  localStorage.setItem('codewise-editor-lang', JSON.stringify('javascript'));
  localStorage.setItem('codewise-editor-code-javascript', JSON.stringify(starter));
  vi.mocked(apiFetch).mockResolvedValueOnce(response(starter, firstEdit, 'First proposal'))
    .mockResolvedValueOnce(response(firstEdit, repair, 'Repair proposal'));
  vi.mocked(runJsInWorker)
    .mockResolvedValueOnce({ success: false, verdict: 'Runtime Error', stdout: 'first output', stderr: 'Example failure',
      runtimeMs: 1, engine: 'isolated-worker' })
    .mockResolvedValueOnce({ success: true, verdict: 'Accepted', stdout: 'working', runtimeMs: 1, engine: 'isolated-worker' });
  render(<StandaloneEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the editor assistant' }), {
    target: { value: 'Fix the code and run it' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send command' }));
  fireEvent.click(await screen.findByRole('button', { name: /Accept and run/ }));
  await screen.findByText('Fix attempt 1/2');
  expect(JSON.parse(String(vi.mocked(apiFetch).mock.calls[1][1]?.body))).toMatchObject({
    code: firstEdit, consoleOutput: 'first output', consoleError: 'Example failure',
  });
  expect(runJsInWorker).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByRole('button', { name: /Accept and run/ }));
  await screen.findByText('working');
  expect(runJsInWorker).toHaveBeenCalledTimes(2);
  expect(apiFetch).toHaveBeenCalledTimes(2);
});
