import type { editor, IDisposable, IRange } from 'monaco-editor';
import type { EditorDiagnostic, EditorRewrite } from '../../services/aiService';

type Monaco = typeof import('monaco-editor');
type Marker = { diagnostic: EditorDiagnostic; range: IRange; text?: string; virtual?: string; rewrittenLine?: string };
type TrackedMarker = Omit<Marker, 'range'> & { rangeId: string; highlightId: string };
type Snapshot = { code: string; markers: Marker[] };

export function getCommentPrefix(language: string): '#' | '//' {
  return language === 'python' ? '#' : '//';
}

export function formatDebugTag(language: string, reason: string): string {
  const text = reason.replace(/[\x00-\x1f\u2028\u2029]+/g, ' ').trim().replace(/(?:\\|\?\?\/)+$/, '');
  return `  ${getCommentPrefix(language)} [AI]: ${text}`;
}

export function stripDebugTag(line: string, trackedTag?: string): string {
  return trackedTag && line.endsWith(trackedTag) ? line.slice(0, -trackedTag.length) : line;
}

function waitForFrame(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, delay);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}

export class LiveEditorEffects {
  private markers: TrackedMarker[] = [];
  private history = new Map<number, Marker[]>();
  private reverts = new Map<number, Snapshot>();
  private changing = false;
  private disposed = false;
  private changeSubscription: IDisposable;
  private flashIds: string[] = [];
  private flashTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private editor: editor.IStandaloneCodeEditor,
    private monaco: Monaco,
    readonly model: editor.ITextModel,
    private onChange: () => void,
  ) {
    this.changeSubscription = model.onDidChangeContent(event => {
      if (this.changing) return;
      if (event.isUndoing || event.isRedoing) {
        this.replaceMarkers(this.history.get(model.getAlternativeVersionId()) ?? []);
      } else {
        this.replaceMarkers(this.captureMarkers());
        this.rememberMarkers();
      }
      onChange();
    });
  }

  get canRevert() {
    return this.reverts.has(this.model.getAlternativeVersionId());
  }

  get trackedMarkers() {
    return this.captureMarkers().filter(item => item.rewrittenLine === undefined).map(({ diagnostic, range }) => ({
      lineNumber: range.startLineNumber,
      severity: diagnostic.severity,
    }));
  }

  getDraft() {
    let draft = this.model.getValue();
    const annotations = this.captureMarkers().filter(item => item.text)
      .map(({ range, text }) => ({
        end: this.model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }), text,
      })).sort((a, b) => b.end - a.end);
    for (const { end, text } of annotations) draft = stripDebugTag(draft.slice(0, end), text) + draft.slice(end);
    return draft;
  }

  private captureMarkers(): Marker[] {
    return this.markers.flatMap(({ diagnostic, rangeId, text, virtual, rewrittenLine }) => {
      const range = this.model.getDecorationRange(rangeId);
      if (!range || (text !== undefined && this.model.getValueInRange(range) !== text)) return [];
      if (rewrittenLine !== undefined && this.model.getLineContent(range.endLineNumber) !== rewrittenLine) return [];
      return [{ diagnostic, range, text, virtual, rewrittenLine }];
    });
  }

  private addMarker({ range, diagnostic, text, virtual, rewrittenLine }: Marker) {
    const [rangeId, highlightId] = this.model.deltaDecorations([], [
      { range, options: { stickiness: this.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } },
      {
        range,
        options: {
          ...(rewrittenLine === undefined && {
            isWholeLine: true,
            className: 'ai-error-line-decoration',
            linesDecorationsClassName: 'ai-error-gutter-decoration',
          }),
          showIfCollapsed: true,
          hoverMessage: { value: diagnostic.comment },
          ...(virtual && { after: { content: virtual,
            inlineClassName: rewrittenLine === undefined ? 'ai-virtual-debug-comment' : 'ai-rewrite-comment' } }),
        },
      },
    ]);
    this.markers.push({ rangeId, highlightId, diagnostic, text, virtual, rewrittenLine });
  }

  private replaceMarkers(markers: Marker[]) {
    this.model.deltaDecorations(this.markers.flatMap(item => [item.rangeId, item.highlightId]), []);
    this.markers = [];
    for (const marker of markers) this.addMarker(marker);
  }

  private rememberMarkers() {
    this.remember(this.history, this.captureMarkers());
  }

  private remember<T>(map: Map<number, T>, item: T) {
    map.set(this.model.getAlternativeVersionId(), item);
    if (map.size > 100) map.delete(map.keys().next().value!);
  }

  private change(range: IRange, text: string) {
    this.model.pushEditOperations(this.editor.getSelections(), [{ range, text }], () => null);
  }

  private async transaction(signal: AbortSignal, task: () => Promise<number>) {
    signal.throwIfAborted();
    const before = { code: this.model.getValue(), markers: this.captureMarkers() };
    const version = this.model.getAlternativeVersionId();
    this.rememberMarkers();
    this.changing = true;
    this.model.pushStackElement();
    try {
      const changed = await task();
      signal.throwIfAborted();
      this.model.pushStackElement();
      if (this.model.getAlternativeVersionId() !== version) this.remember(this.reverts, before);
      this.rememberMarkers();
      return changed;
    } catch (error) {
      if (!this.model.isDisposed() && !this.disposed) {
        if (this.model.getAlternativeVersionId() !== version) {
          this.model.pushStackElement();
          await this.model.undo();
        }
        this.replaceMarkers(before.markers);
      }
      throw error;
    } finally {
      this.changing = false;
      this.onChange();
    }
  }

  private canInsertComment(line: number, column: number, tag: string) {
    const text = this.model.getLineContent(line);
    if (!text.trim() || /(?:\\|\?\?\/)\s*$/.test(text)) return false;
    const offset = this.model.getOffsetAt({ lineNumber: line, column });
    const source = this.model.getValue();
    const tokens = this.monaco.editor.tokenize(source.slice(0, offset) + tag + source.slice(offset), this.model.getLanguageId());
    // Require a new comment token. Existing directives, incomplete strings and
    // block comments can make inserting a literal comment change program behavior.
    return tokens[line - 1]?.some(token => token.offset === column - 1 + 2 && /^comment(?:\.|$)/.test(token.type));
  }

  debug(diagnostics: EditorDiagnostic[], language: string, signal: AbortSignal) {
    return this.transaction(signal, async () => {
      let count = 0;
      for (const diagnostic of [...diagnostics].sort((a, b) => a.lineNumber - b.lineNumber)) {
        const line = diagnostic.lineNumber;
        if (line < 1 || line > this.model.getLineCount()) continue;
        const previous = this.captureMarkers();
        if (previous.some(item => item.rewrittenLine === undefined && item.range.startLineNumber === line)) continue;
        this.editor.revealLineInCenterIfOutsideViewport(line);
        const column = this.model.getLineMaxColumn(line);
        const tag = formatDebugTag(language, diagnostic.comment);
        const start = this.model.getOffsetAt({ lineNumber: line, column });
        let text: string | undefined;
        if (this.canInsertComment(line, column, tag)) {
          // Insert the full syntax prefix on the first frame, then type its text.
          const prefixLength = tag.indexOf(' [AI]:') + ' [AI]:'.length;
          let inserted = tag.slice(0, prefixLength);
          this.change(this.rangeForOffset(start, 0), inserted);
          this.addMarker({ diagnostic, range: this.rangeForOffset(start, inserted.length), text: inserted });
          for (let index = prefixLength; index < tag.length; index += 10) {
            await waitForFrame(signal, 18);
            const chunk = tag.slice(index, index + 10);
            this.change(this.rangeForOffset(start + inserted.length, 0), chunk);
            inserted += chunk;
            this.replaceMarkers([...previous, { diagnostic, range: this.rangeForOffset(start, inserted.length), text: inserted }]);
          }
          text = inserted;
        }
        this.replaceMarkers([...previous, {
          diagnostic, range: this.rangeForOffset(start, text?.length ?? 0), text, virtual: text === undefined ? tag : undefined,
        }]);
        count++;
        await waitForFrame(signal, 130);
      }
      return count;
    });
  }

  private rangeForOffset(offset: number, length: number) {
    return this.monaco.Range.fromPositions(this.model.getPositionAt(offset), this.model.getPositionAt(offset + length));
  }

  rewrite(edits: EditorRewrite[], signal: AbortSignal, language = this.model.getLanguageId(), animate = true) {
    const ordered = [...edits].sort((a, b) => b.startLine - a.startLine);
    let nextStart = this.model.getLineCount() + 1;
    for (const edit of ordered) {
      if (edit.startLine < 1 || edit.endLine < edit.startLine || edit.endLine >= nextStart) {
        throw new Error('The rewrite no longer matches the editor.');
      }
      const range = new this.monaco.Range(edit.startLine, 1, edit.endLine, this.model.getLineMaxColumn(edit.endLine));
      if (this.model.getValueInRange(range).replace(/\r\n/g, '\n') !== edit.oldText) {
        throw new Error('The rewrite no longer matches the editor.');
      }
      nextStart = edit.startLine;
    }
    this.clearFlash();
    return this.transaction(signal, async () => {
      try {
        for (const edit of ordered) {
          signal.throwIfAborted();
          this.editor.revealLineInCenterIfOutsideViewport(edit.startLine);
          this.replaceMarkers(this.captureMarkers().filter(({ range }) =>
            range.startLineNumber < edit.startLine || range.startLineNumber > edit.endLine));
          let range = new this.monaco.Range(edit.startLine, 1, edit.endLine, this.model.getLineMaxColumn(edit.endLine));
          if (!edit.newText) {
            if (edit.endLine < this.model.getLineCount()) {
              range = new this.monaco.Range(edit.startLine, 1, edit.endLine + 1, 1);
            } else if (edit.startLine > 1) {
              range = new this.monaco.Range(edit.startLine - 1, this.model.getLineMaxColumn(edit.startLine - 1),
                range.endLineNumber, range.endColumn);
            }
            this.change(range, '');
          } else if (!animate) {
            this.change(range, edit.newText.replace(/\r\n?|\n/g, this.model.getEOL()));
          } else {
            const offset = this.model.getOffsetAt(range.getStartPosition());
            const replacement = edit.newText.replace(/\r\n?|\n/g, this.model.getEOL());
            // Array.from keeps surrogate pairs together. Keep CRLF together too.
            const units = replacement.match(/\r\n|[\s\S]/gu) ?? [];
            const size = Math.max(4, Math.ceil(units.length / 28));
            let written = 0;
            for (let index = 0; index < units.length; index += size) {
              const chunk = units.slice(index, index + size).join('');
              this.change(index === 0 ? range : this.rangeForOffset(offset + written, 0), chunk);
              written += chunk.length;
              await waitForFrame(signal, 23);
            }
          }
          const start = Math.min(edit.startLine, this.model.getLineCount());
          const end = Math.min(start + edit.newText.split('\n').length - 1, this.model.getLineCount());
          this.flashIds.push(...this.model.deltaDecorations([], [{
            range: new this.monaco.Range(start, 1, end, this.model.getLineMaxColumn(end)),
            options: { isWholeLine: true, className: 'ai-rewritten-line-decoration' },
          }]));
        }
        this.annotateRewrites([...ordered].reverse(), language);
        this.flashTimer = setTimeout(() => this.clearFlash(), 950);
        return ordered.length;
      } catch (error) {
        this.clearFlash();
        throw error;
      }
    });
  }

  private annotateRewrites(edits: EditorRewrite[], language: string) {
    let lineShift = 0;
    const newMarkers = new Map<number, string>();
    for (const edit of edits) {
      const start = edit.startLine + lineShift;
      const before = edit.oldText.split('\n');
      const after = edit.newText ? edit.newText.replace(/\r\n?/g, '\n').split('\n') : [];
      const notes = new Map(edit.lineNotes?.map(note => [note.lineNumber, note.comment]));
      let prefix = 0;
      let suffix = 0;
      while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
      while (suffix < Math.min(before.length, after.length) - prefix
        && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
      let annotated = false;
      for (let index = prefix; index < after.length - suffix; index++) {
        if (!after[index].trim() || (before.length === after.length && after[index] === before[index])) continue;
        newMarkers.set(start + index, notes.get(index + 1) || edit.explanation);
        annotated = true;
      }
      // A deleted line has no source column left to annotate.
      if (!annotated) newMarkers.set(Math.min(start + prefix, this.model.getLineCount()), edit.explanation);
      lineShift += after.length - before.length;
    }
    for (const [lineNumber, comment] of newMarkers) {
      const column = this.model.getLineMaxColumn(lineNumber);
      this.addMarker({
        diagnostic: { lineNumber, comment, severity: 'warning' },
        range: new this.monaco.Range(lineNumber, column, lineNumber, column),
        virtual: formatDebugTag(language, comment),
        rewrittenLine: this.model.getLineContent(lineNumber),
      });
    }
  }

  completeRun(clearDebug: boolean, keepRevert = false) {
    if (!keepRevert) this.reverts.clear();
    if (clearDebug) this.clear();
    this.onChange();
  }

  clear() {
    if (this.changing || !this.markers.length) return;
    const markers = this.captureMarkers();
    const debugMarkers = markers.filter(item => item.rewrittenLine === undefined);
    if (!debugMarkers.length) return;
    const revert = this.reverts.get(this.model.getAlternativeVersionId());
    this.rememberMarkers();
    this.changing = true;
    try {
      const edits = debugMarkers.filter(item => item.text).map(({ range }) => ({ range, text: '' }));
      this.replaceMarkers(markers.filter(item => item.rewrittenLine !== undefined));
      if (edits.length) {
        this.model.pushStackElement();
        this.model.pushEditOperations(this.editor.getSelections(), edits, () => null);
        this.model.pushStackElement();
      }
      this.rememberMarkers();
      if (revert) this.remember(this.reverts, revert);
    } finally {
      this.changing = false;
      this.onChange();
    }
  }

  revert() {
    if (this.changing) return false;
    const version = this.model.getAlternativeVersionId();
    const before = this.reverts.get(version);
    if (!before) return false;
    this.clearFlash();
    this.rememberMarkers();
    this.changing = true;
    try {
      this.model.pushStackElement();
      this.change(this.model.getFullModelRange(), before.code);
      this.model.pushStackElement();
      this.replaceMarkers(before.markers);
      this.rememberMarkers();
      return true;
    } finally {
      this.changing = false;
      this.onChange();
    }
  }

  private clearFlash() {
    clearTimeout(this.flashTimer);
    if (this.flashIds.length && !this.model.isDisposed()) this.model.deltaDecorations(this.flashIds, []);
    this.flashIds = [];
  }

  dispose() {
    this.disposed = true;
    this.changeSubscription.dispose();
    this.clearFlash();
    if (!this.model.isDisposed()) this.replaceMarkers([]);
  }
}
