import type { Monaco } from '@monaco-editor/react';
import type { CancellationToken, editor, languages as monacoLanguages, Position } from 'monaco-editor';
import type { InlineCompletionRequest, requestInlineCompletion } from '../services/aiService';
import { recordEditorAiOutcome } from './editorAiOutcomes';

export type AutocompleteStatus = 'idle' | 'loading' | 'ready' | 'no_suggestion' | 'disabled' | 'rate_limited' | 'unavailable';
export type AutocompleteContext = Pick<InlineCompletionRequest, 'completionStyle'> &
  Partial<Pick<InlineCompletionRequest, 'language' | 'fileName'>> & {
    enabled: boolean;
    autoContinue?: boolean;
    onStatus?: (status: AutocompleteStatus) => void;
    onOutcome?: (outcome: 'suggestionShown' | 'suggestionAccepted') => void;
    consumeExplicitCompletionStyle?: () => InlineCompletionRequest['completionStyle'] | undefined;
  };

type RequestCompletion = typeof requestInlineCompletion;
type Provider = monacoLanguages.InlineCompletionsProvider;
type Editor = editor.IStandaloneCodeEditor & {
  onDidChangeModelContent?: (listener: (event: { changes?: Array<{ text?: string }> }) => void) => { dispose(): void };
  getAction?: (id: string) => { run(): Promise<void> | void } | null | undefined;
};
type GetContext = () => AutocompleteContext;
type Registration = { refCount: number; disposable: { dispose(): void } };
type EditorRegistration = {
  editor: Editor;
  languages: ReadonlySet<string>;
  provide: Provider['provideInlineCompletions'];
  dispose(): void;
};

const registries = new WeakMap<Monaco, {
  providers: Map<string, Registration>;
  editors: Map<Editor, EditorRegistration>;
}>();
const outcomeCallbacks = new WeakMap<monacoLanguages.InlineCompletion, {
  report: NonNullable<AutocompleteContext['onOutcome']>;
  shown: boolean;
  accepted: boolean;
}>();
export const AI_INLINE_SUGGEST_OPTIONS = {
  mode: 'prefix',
  showToolbar: 'onHover',
  suppressInSnippetMode: true,
} as const;

const promptMarker = /<\/?(?:prefix|suffix|cursor|completion)\s*>|<\|(?:fim[_-](?:prefix|suffix|middle)|endoftext)\|>|<fim_(?:prefix|suffix|middle)>/i;

function cleanInlineResponse(value: string, prefix: string): string {
  const markerAt = value.search(promptMarker);
  const text = markerAt < 0 ? value : value.slice(0, markerAt);
  if (/^\s*(?:```|~~~)/.test(text)) return '';
  const indent = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (/^[\t ]+$/.test(indent) && text.startsWith(indent)) return text.slice(indent.length);
  return text;
}

function debounce(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

function raceWithCancellation<T>(promise: Promise<T>, token: CancellationToken): Promise<T | null> {
  if (token.isCancellationRequested) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    const listener = token.onCancellationRequested(() => {
      if (settled) return;
      settled = true;
      listener.dispose();
      resolve(null);
    });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        listener.dispose();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        listener.dispose();
        reject(err);
      },
    );
  });
}

function makeEditorProvider(
  editor: Editor,
  monaco: Monaco,
  getContext: GetContext,
  requestCompletion: RequestCompletion,
) {
  const cache = new Map<string, {
    scope: string;
    prefix: string;
    offset: number;
    completion: string;
    expiresAt: number;
  }>();
  let pendingDebounce: AbortController | undefined;
  let inflight: {
    scope: string;
    prefix: string;
    offset: number;
    completionStyle: InlineCompletionRequest['completionStyle'];
    controller: AbortController;
    promise: Promise<string>;
  } | undefined;
  let lastShown: { text: string; modelUri: string } | undefined;
  let autoContinueTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAt = 0;
  let retryStatus: AutocompleteStatus = 'unavailable';
  let retryCode: string | undefined;
  let cursorEpoch = 0;

  function abortPending() {
    cursorEpoch++;
    if (autoContinueTimer) {
      clearTimeout(autoContinueTimer);
      autoContinueTimer = undefined;
    }
    pendingDebounce?.abort();
    pendingDebounce = undefined;
    inflight?.controller.abort();
    inflight = undefined;
    lastShown = undefined;
    getContext().onStatus?.('idle');
  }

  function handleModelContentChange(event: { changes?: Array<{ text?: string }> }) {
    const current = getContext();
    if (!current.enabled || !current.autoContinue || !lastShown) return;
    const model = editor.getModel();
    if (!model || model.uri.toString() !== lastShown.modelUri) return;
    const changes = event?.changes;
    if (!changes || changes.length !== 1) return;
    const inserted = changes[0]?.text ?? '';
    if (!inserted || inserted !== lastShown.text) return;
    lastShown = undefined;
    if (inserted.split('\n').length > 3) return;
    if (autoContinueTimer) clearTimeout(autoContinueTimer);
    autoContinueTimer = setTimeout(() => {
      autoContinueTimer = undefined;
      if (getContext().enabled && editor.hasTextFocus()) {
        void editor.getAction?.('editor.action.inlineSuggest.trigger')?.run();
      }
    }, 30);
  }

  function findCachedCompletion(scope: string, prefix: string, offset: number, now: number): string | undefined {
    for (const [cacheKey, entry] of Array.from(cache).reverse()) {
      if (entry.expiresAt <= now) {
        cache.delete(cacheKey);
        continue;
      }
      if (entry.scope !== scope || offset < entry.offset) continue;
      const typedLength = offset - entry.offset;
      if (typedLength > 0 && typedLength >= entry.completion.length) continue;
      if ((entry.prefix + entry.completion.slice(0, typedLength)).slice(-4_000) !== prefix) continue;
      cache.delete(cacheKey);
      cache.set(cacheKey, entry);
      return entry.completion.slice(typedLength);
    }
    return undefined;
  }

  async function provide(
    model: editor.ITextModel,
    position: Position,
    inline: monacoLanguages.InlineCompletionContext,
    token: CancellationToken,
  ): Promise<monacoLanguages.InlineCompletions> {
    const empty = { items: [] };
    const context = getContext();
    if (!context.enabled || editor.getOption(monaco.editor.EditorOption.readOnly)) return empty;
    if (token.isCancellationRequested || inline.includeInlineCompletions === false) return empty;

    const explicit = inline.triggerKind === monaco.languages.InlineCompletionTriggerKind.Explicit;
    const completionStyle = explicit
      ? context.consumeExplicitCompletionStyle?.() ?? context.completionStyle
      : context.completionStyle;
    const offset = model.getOffsetAt(position);
    const prefixStart = model.getPositionAt(Math.max(0, offset - 4_000));
    const suffixEnd = model.getPositionAt(Math.min(model.getValueLength(), offset + 1_500));
    const prefix = model.getValueInRange(monaco.Range.fromPositions(prefixStart, position));
    const suffix = model.getValueInRange(monaco.Range.fromPositions(position, suffixEnd));
    if (!explicit && !prefix.trim() && !suffix.trim()) return empty;

    const language = context.language ?? model.getLanguageId();
    const fileName = context.fileName?.slice(0, 80) || undefined;
    const modelUri = model.uri.toString();
    const scope = JSON.stringify([modelUri, language, fileName, completionStyle, suffix]);
    const key = JSON.stringify([scope, offset, prefix]);
    const status = context.onStatus;
    const version = model.getVersionId();
    const epoch = cursorEpoch;
    const modelLanguage = model.getLanguageId();

    const items = (completion: string): monacoLanguages.InlineCompletions => {
      if (completion.trim()) {
        lastShown = { text: completion, modelUri };
        const item = { insertText: completion, range: monaco.Range.fromPositions(position) };
        outcomeCallbacks.set(item, { shown: false, accepted: false, report: outcome => {
          recordEditorAiOutcome(outcome, language);
          context.onOutcome?.(outcome);
        } });
        return {
          items: [item],
          enableForwardStability: true,
        };
      }
      lastShown = undefined;
      return empty;
    };

    const stillCurrent = () => {
      const current = getContext();
      return epoch === cursorEpoch && !token.isCancellationRequested && current.enabled
        && current.language === context.language && current.fileName === context.fileName
        && current.completionStyle === context.completionStyle && editor.getModel() === model
        && model.getVersionId() === version && model.getLanguageId() === modelLanguage;
    };

    const now = Date.now();
    if (retryAt > now && retryStatus === 'disabled') {
      status?.('disabled');
      return empty;
    }
    if (retryAt > now && retryCode === 'AUTOCOMPLETE_LIMIT_REACHED') {
      status?.('rate_limited');
      return empty;
    }

    const cached = findCachedCompletion(scope, prefix, offset, now);
    if (cached !== undefined) {
      status?.(cached.trim() ? 'ready' : 'no_suggestion');
      return items(cached);
    }

    if (retryAt > now && !explicit) {
      status?.(retryStatus);
      return empty;
    }

    // Reuse an in-flight request when typing forward in the same scope instead of cancelling and restarting.
    if (
      inflight
      && inflight.scope === scope
      && inflight.completionStyle === completionStyle
      && offset >= inflight.offset
      && prefix.startsWith(inflight.prefix)
      && offset - inflight.offset <= 24
    ) {
      try {
        const request = inflight;
        const raw = await raceWithCancellation(request.promise, token);
        if (raw === null || !stillCurrent()) return empty;
        const typedDelta = prefix.slice(request.prefix.length);
        if (raw === '' && typedDelta === '') {
          status?.('no_suggestion');
          return empty;
        }
        if (raw.startsWith(typedDelta) && raw.length > typedDelta.length) {
          const sliced = raw.slice(typedDelta.length);
          status?.(sliced.trim() ? 'ready' : 'no_suggestion');
          return items(sliced);
        }
      } catch {
        if (!stillCurrent()) return empty;
      }
    }

    pendingDebounce?.abort();
    pendingDebounce = undefined;
    if (inflight && (inflight.scope !== scope || !prefix.startsWith(inflight.prefix) || offset < inflight.offset)) {
      inflight.controller.abort();
      inflight = undefined;
    }

    const debounceController = new AbortController();
    pendingDebounce = debounceController;
    const cancelDebounce = token.onCancellationRequested(() => debounceController.abort());
    try {
      if (!explicit) {
        const atBoundary = /(?:[({:#.=,\n \t]|->|::)$/.test(prefix);
        await debounce(atBoundary ? 90 : 180, debounceController.signal);
      }
    } catch {
      return empty;
    } finally {
      cancelDebounce.dispose();
      if (pendingDebounce === debounceController) pendingDebounce = undefined;
    }

    if (!stillCurrent()) return empty;

    // Re-check cache in case an overlapping background request finished during debounce.
    const cacheAfterDebounce = findCachedCompletion(scope, prefix, offset, Date.now());
    if (cacheAfterDebounce !== undefined) {
      status?.(cacheAfterDebounce.trim() ? 'ready' : 'no_suggestion');
      return items(cacheAfterDebounce);
    }

    if (inflight && inflight.controller !== undefined) {
      inflight.controller.abort();
      inflight = undefined;
    }

    const controller = new AbortController();
    const { signal } = controller;
    status?.('loading');

    const activePromise = (async () => {
      try {
        const response = await requestCompletion({
          language, fileName, prefix, suffix, completionStyle,
          triggerKind: explicit ? 'explicit' : 'automatic',
        }, signal);
        if (signal.aborted) return '';
        const result = typeof response?.completion === 'string' ? cleanInlineResponse(response.completion, prefix) : '';
        const completion = completionStyle === 'single_line'
          ? result.split(/[\r\n\u2028\u2029]/)[0]
          : result;
        retryAt = 0;
        retryCode = undefined;
        retryStatus = 'idle';
        cache.set(key, { scope, prefix, offset, completion, expiresAt: Date.now() + 300_000 });
        if (cache.size > 60) cache.delete(cache.keys().next().value!);
        return completion;
      } catch (error) {
        if (signal.aborted) {
          throw error;
        }
        const failure = error as { status?: number; code?: string } | null;
        retryCode = failure?.code;
        if (failure?.status === 403) {
          cache.clear();
          retryStatus = 'disabled';
        } else {
          retryStatus = failure?.status === 429 ? 'rate_limited' : 'unavailable';
        }
        const failedAt = Date.now();
        retryAt = failure?.code === 'AUTOCOMPLETE_LIMIT_REACHED'
          ? failedAt - failedAt % 86_400_000 + 86_400_000
          : failedAt + (retryStatus === 'unavailable' ? 2_500 : 60_000);
        throw error;
      } finally {
        if (inflight?.controller === controller) {
          inflight = undefined;
          if (signal.aborted) status?.('idle');
        }
      }
    })();

    inflight = { scope, prefix, offset, completionStyle, controller, promise: activePromise };

    try {
      const completion = await raceWithCancellation(activePromise, token);
      if (completion === null || !stillCurrent()) return empty;
      status?.(completion.trim() ? 'ready' : 'no_suggestion');
      return items(completion);
    } catch {
      if (!stillCurrent()) return empty;
      if (retryAt > Date.now()) status?.(retryStatus);
      return empty;
    }
  }

  return { provide, abortPending, handleModelContentChange };
}

export function attachAiInlineAutocomplete(
  editor: Editor,
  monaco: Monaco,
  languages: readonly string[],
  getContext: GetContext,
  requestCompletion: RequestCompletion,
): () => void {
  let registry = registries.get(monaco);
  if (!registry) {
    registry = { providers: new Map(), editors: new Map() };
    registries.set(monaco, registry);
  }
  const { providers, editors } = registry;
  editors.get(editor)?.dispose();
  const registered = new Set<string>();
  const { provide, abortPending, handleModelContentChange } = makeEditorProvider(editor, monaco, getContext, requestCompletion);

  for (const language of new Set(languages)) {
    let registration = providers.get(language);
    if (!registration) {
      const provider: Provider = {
        displayName: 'AI Tab Autocomplete',
        debounceDelayMs: 0,
        provideInlineCompletions(model, position, context, token) {
          if (model.isDisposed() || model.getLanguageId() !== language) return { items: [] };
          const explicit = context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Explicit;
          const owners = Array.from(editors.values()).filter(entry =>
            entry.languages.has(language)
            && entry.editor.getModel() === model
            && (explicit || entry.editor.hasTextFocus()));
          if (owners.length !== 1) return { items: [] };
          return owners[0].provide(model, position, context, token);
        },
        handleItemDidShow(_completions, item) {
          const outcome = outcomeCallbacks.get(item);
          if (outcome && !outcome.shown) {
            outcome.shown = true;
            outcome.report('suggestionShown');
          }
        },
        handleEndOfLifetime(_completions, item, reason) {
          const outcome = outcomeCallbacks.get(item);
          outcomeCallbacks.delete(item);
          if (outcome?.shown && !outcome.accepted && reason.kind === monaco.languages.InlineCompletionEndOfLifeReasonKind.Accepted) {
            outcome.report('suggestionAccepted');
          }
        },
        handlePartialAccept(_completions, item, acceptedCharacters) {
          const outcome = outcomeCallbacks.get(item);
          if (outcome?.shown && !outcome.accepted && acceptedCharacters > 0) {
            outcome.accepted = true;
            outcome.report('suggestionAccepted');
          }
        },
        disposeInlineCompletions() {},
      };
      const disposable = monaco.languages.registerInlineCompletionsProvider(language, provider);
      registration = { refCount: 0, disposable };
      providers.set(language, registration);
    }
    registration.refCount++;
    registered.add(language);
  }

  let cursorModel = editor.getModel();
  let cursorVersion = cursorModel?.getVersionId();
  const subscriptions = [
    editor.onDidChangeModel(() => {
      cursorModel = editor.getModel();
      cursorVersion = cursorModel?.getVersionId();
      abortPending();
    }),
    editor.onDidChangeModelLanguage(abortPending),
    editor.onDidBlurEditorText(abortPending),
    editor.onDidDispose(dispose),
    editor.onDidChangeModelContent?.(handleModelContentChange),
    editor.onDidChangeCursorPosition?.(event => {
      const model = editor.getModel();
      const version = model?.getVersionId();
      const changedContent = model === cursorModel && version !== cursorVersion;
      cursorModel = model;
      cursorVersion = version;
      if (!changedContent || event.reason === monaco.editor.CursorChangeReason?.Explicit) abortPending();
    }),
  ].filter((sub): sub is { dispose(): void } => Boolean(sub));
  function dispose() {
    if (editors.get(editor)?.dispose !== dispose) return;
    editors.delete(editor);
    abortPending();
    for (const subscription of subscriptions) subscription.dispose();
    for (const language of registered) {
      const registration = providers.get(language);
      if (registration && --registration.refCount === 0) {
        providers.delete(language);
        registration.disposable.dispose();
      }
    }
  }
  editors.set(editor, { editor, languages: registered, provide, dispose });
  return dispose;
}
