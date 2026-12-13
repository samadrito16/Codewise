import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachAiInlineAutocomplete } from './aiAutocomplete';
import { attachLocalAutocomplete } from './localAutocomplete';

const disposable = { dispose() {} };
const cancellationToken = (): FakeCancellationToken => ({
  isCancellationRequested: false,
  onCancellationRequested: () => disposable,
});

function makeModel(initialValue = 'const value = ') {
  let version = 1;
  const model: any = {
    value: initialValue,
    uri: { toString: () => 'file:///test.js' },
    isDisposed: () => false,
    getLanguageId: () => 'javascript',
    getVersionId: () => version,
    getValueLength() { return this.value.length; },
    getOffsetAt: (position: { column: number }) => position.column - 1,
    getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
    getValueInRange(range: { start: { column: number }; end: { column: number } }) {
      return this.value.slice(range.start.column - 1, range.end.column - 1);
    },
    getLineContent: () => initialValue,
    getWordUntilPosition: () => ({ word: 'ma', startColumn: 1, endColumn: 3 }),
    setValue(value: string) {
      this.value = value;
      version++;
    },
  };
  return model;
}

type FakeCancellationToken = {
  isCancellationRequested: boolean;
  onCancellationRequested: (listener: () => void) => { dispose(): void };
};

function makeAiProvider(requestCompletion: (payload: any, signal: AbortSignal) => Promise<any>) {
  const model = makeModel();
  let activeModel = model;
  let provider: any;
  let cursorChanged: ((event: { reason: number }) => void) | undefined;
  const status: string[] = [];
  const monaco: any = {
    Range: { fromPositions: (start: unknown, end: unknown) => ({ start, end }) },
    editor: { EditorOption: { readOnly: 1 }, CursorChangeReason: { Explicit: 3 } },
    languages: {
      InlineCompletionTriggerKind: { Automatic: 0, Explicit: 1 },
      InlineCompletionEndOfLifeReasonKind: { Accepted: 0, Rejected: 1, Ignored: 2 },
      registerInlineCompletionsProvider: (_language: string, next: any) => {
        provider = next;
        return disposable;
      },
    },
  };
  const editor: any = {
    getModel: () => activeModel,
    getOption: () => false,
    hasTextFocus: () => true,
    onDidChangeModel: () => disposable,
    onDidChangeModelLanguage: () => disposable,
    onDidBlurEditorText: () => disposable,
    onDidDispose: () => disposable,
    onDidChangeModelContent: () => disposable,
    onDidChangeCursorPosition: (listener: typeof cursorChanged) => { cursorChanged = listener; return disposable; },
  };
  let explicitStyle: 'smart' | undefined;
  const onOutcome = vi.fn();
  const context: any = {
    enabled: true,
    language: 'javascript',
    completionStyle: 'single_line',
    onStatus: (next: string) => status.push(next),
    onOutcome,
    consumeExplicitCompletionStyle: () => {
      const next = explicitStyle;
      explicitStyle = undefined;
      return next;
    },
  };
  const detach = attachAiInlineAutocomplete(
    editor,
    monaco,
    ['javascript'],
    () => context,
    requestCompletion as any,
  );
  const provide = (triggerKind = 0, token: FakeCancellationToken = cancellationToken()) => provider.provideInlineCompletions(
    model,
    { lineNumber: 1, column: model.value.length + 1 },
    { includeInlineCompletions: true, triggerKind },
    token,
  );

  return {
    model,
    switchDocument: () => { activeModel = makeModel('let next = '); },
    switchLanguage: () => { context.language = 'typescript'; model.getLanguageId = () => 'typescript'; },
    status,
    provide,
    detach,
    onOutcome,
    moveCursor: (reason = 3) => cursorChanged?.({ reason }),
    show: (result: any) => provider.handleItemDidShow(result, result.items[0]),
    end: (result: any, kind: number) => provider.handleEndOfLifetime(result, result.items[0], { kind }),
    markNextExplicitAsSmart: () => { explicitStyle = 'smart'; },
  };
}

describe('AI autocomplete provider', () => {
  afterEach(() => vi.useRealTimers());

  it('counts visible suggestions once and only records Monaco-confirmed acceptance', async () => {
    const setup = makeAiProvider(async () => ({ completion: '42', cached: false }));
    const rejected = await setup.provide(1);
    expect(setup.onOutcome).not.toHaveBeenCalled();
    setup.show(rejected);
    setup.show(rejected);
    setup.end(rejected, 1);
    const accepted = await setup.provide(1);
    setup.show(accepted);
    setup.end(accepted, 0);
    setup.end(accepted, 0);
    expect(setup.onOutcome.mock.calls).toEqual([
      ['suggestionShown'], ['suggestionShown'], ['suggestionAccepted'],
    ]);
    setup.detach();
  });

  it.each([
    ['42;</suffix><CURSOR>', ['42;']],
    ['<prefix>echoed editor text</prefix>', []],
    ['<|fim_middle|>echoed editor text', []],
  ])('filters prompt markers from %s before rendering ghost text', async (completion, expected) => {
    const setup = makeAiProvider(async () => ({ completion, cached: false }));
    const result = await setup.provide(1);
    expect(result.items.map((item: { insertText: string }) => item.insertText)).toEqual(expected);
    setup.detach();
  });

  it('does not repeat indentation already present before the cursor', async () => {
    const setup = makeAiProvider(async () => ({ completion: '    console.log(value);', cached: false }));
    setup.model.setValue('function run() {\n    ');
    const result = await setup.provide(1);
    expect(result.items[0].insertText).toBe('console.log(value);');
    setup.detach();
  });

  it('waits briefly, requests one line automatically, and reports a ready suggestion', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => ({ completion: '42', cached: false }));
    const setup = makeAiProvider(request);
    const pending = setup.provide();

    await vi.advanceTimersByTimeAsync(200);
    const result = await pending;
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ completionStyle: 'single_line' }), expect.any(AbortSignal));
    expect(result.items[0].insertText).toBe('42');
    expect(setup.status).toContain('ready');
    setup.detach();
  });

  it('reports an empty safe response as no suggestion', async () => {
    vi.useFakeTimers();
    const setup = makeAiProvider(async () => ({ completion: '', cached: false }));
    const pending = setup.provide();
    await vi.advanceTimersByTimeAsync(200);

    expect((await pending).items).toHaveLength(0);
    expect(setup.status).toContain('no_suggestion');
    setup.detach();
  });

  it('uses longer completions for the manual trigger and lets it retry during a transient cooldown', async () => {
    vi.useFakeTimers();
    const request = vi.fn<(payload: any, signal: AbortSignal) => Promise<any>>()
      .mockRejectedValueOnce({ status: 503, code: 'AUTOCOMPLETE_UNAVAILABLE' })
      .mockResolvedValueOnce({ completion: '42\nreturn value', cached: false });
    const setup = makeAiProvider(request);
    const first = setup.provide();
    await vi.advanceTimersByTimeAsync(200);
    await first;
    expect(setup.status).toContain('unavailable');

    const automaticRetry = await setup.provide();
    expect(automaticRetry.items).toHaveLength(0);
    expect(request).toHaveBeenCalledTimes(1);

    setup.markNextExplicitAsSmart();
    const explicitRetry = await setup.provide(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].completionStyle).toBe('smart');
    expect(explicitRetry.items[0].insertText).toBe('42\nreturn value');
    setup.detach();
  });

  it('does not return stale text after a request is cancelled', async () => {
    vi.useFakeTimers();
    let resolveRequest!: (value: { completion: string; cached: boolean }) => void;
    const request = vi.fn(() => new Promise<{ completion: string; cached: boolean }>((resolve) => {
      resolveRequest = resolve;
    }));
    const setup = makeAiProvider(request);
    const listeners = new Set<() => void>();
    const token = {
      isCancellationRequested: false,
      onCancellationRequested: (listener: () => void) => {
        listeners.add(listener);
        return { dispose: () => { listeners.delete(listener); } };
      },
    };
    const pending = setup.provide(0, token);
    await vi.advanceTimersByTimeAsync(200);
    expect(request).toHaveBeenCalledTimes(1);

    token.isCancellationRequested = true;
    for (const listener of listeners) listener();
    expect((await pending).items).toHaveLength(0);

    resolveRequest({ completion: 'stale', cached: false });
    await Promise.resolve();
    expect(setup.status).not.toContain('ready');
    setup.detach();
  });

  it('cancels a pending debounce and aborts an in-flight request on cursor-only movement', async () => {
    vi.useFakeTimers();
    const request = vi.fn((_payload: unknown, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
    const setup = makeAiProvider(request);
    const debounced = setup.provide();
    setup.moveCursor();
    expect((await debounced).items).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    const active = setup.provide(1);
    setup.moveCursor();
    expect(request.mock.calls[0][1].aborted).toBe(true);
    expect((await active).items).toEqual([]);
    expect(setup.status.slice(-1)[0]).toBe('idle');
    setup.detach();
  });

  it('reuses the in-flight request when typing advances the cursor', async () => {
    let resolveRequest!: (value: { completion: string }) => void;
    const request = vi.fn(() => new Promise<{ completion: string }>(resolve => { resolveRequest = resolve; }));
    const setup = makeAiProvider(request);
    const original = setup.provide(1);
    setup.model.setValue('const value = 4');
    setup.moveCursor(0);
    const advanced = setup.provide(1);
    resolveRequest({ completion: '42' });
    expect((await original).items).toEqual([]);
    expect((await advanced).items[0].insertText).toBe('2');
    expect(request).toHaveBeenCalledOnce();
    setup.detach();
  });

  it.each(['switchDocument', 'switchLanguage'] as const)('discards a completion after %s', async transition => {
    let resolveRequest!: (value: { completion: string; cached: boolean }) => void;
    const setup = makeAiProvider(() => new Promise(resolve => { resolveRequest = resolve; }));
    const pending = setup.provide(1);
    setup[transition]();
    resolveRequest({ completion: 'stale', cached: false });
    expect((await pending).items).toHaveLength(0);
    expect(setup.status).not.toContain('ready');
    setup.detach();
  });

  it('keeps local snippets registered for the editor', () => {
    const model = makeModel('ma');
    let localProvider: any;
    const monaco: any = {
      languages: {
        registerCompletionItemProvider: (_language: string, provider: any) => {
          localProvider = provider;
          return disposable;
        },
      },
    };
    const editor: any = { getModel: () => model, onDidDispose: () => disposable };
    const detach = attachLocalAutocomplete(editor, monaco, ['javascript']);

    const result = localProvider.provideCompletionItems(model, { lineNumber: 1, column: 3 });
    expect(result.suggestions.some((item: any) => item.label === 'map')).toBe(true);
    detach();
  });
});
