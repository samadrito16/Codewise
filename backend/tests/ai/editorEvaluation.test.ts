import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { facts } from './support.js';
import { applyEditorRewrites, scoreEditorProgram } from './editorEvaluation.js';
import { editorCompletions, editorEdits } from './editorGoldenSet.js';

const { editorAgentRequestSchema, validateEditorAction } = await import('../../src/services/ai/editorAgent.js');
const { cleanAutocompleteOutput } = await import('../../src/services/ai/autocomplete.js');

test('every standalone editor language has an insertable reference completion', () => {
  assert.deepEqual(new Set(editorCompletions.map(item => item.language)),
    new Set(editorAgentRequestSchema.innerType().shape.language.options));
  for (const item of editorCompletions) {
    assert.equal(cleanAutocompleteOutput(item.reference, item.prefix, item.suffix, 'single_line'), item.reference, item.id);
  }
});

const runTrustedFixture = async (code: string, stdin: string) => {
  const result = spawnSync(process.execPath, ['-e', code], { input: stdin, encoding: 'utf8', timeout: 2_000 });
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', exitCode: result.status ?? -1 };
};

for (const item of editorEdits.filter(item => item.language === 'javascript')) {
  test(`execution distinguishes the reference repair from the original for ${item.id}`, async () => {
    const action = validateEditorAction({ type: 'replace_file', code: item.reference }, item, facts({ effectiveHintLevel: 4 }));
    assert.equal(action?.type, 'rewrite');
    const edited = applyEditorRewrites(item.code, action.edits);
    assert.deepEqual(await scoreEditorProgram(edited, item.checks, runTrustedFixture), ['passed']);
    assert.deepEqual(await scoreEditorProgram(item.code, item.checks, runTrustedFixture), ['wrong-output']);
  });
}

test('a completion must produce the expected behavior in its surrounding program', async () => {
  const item = editorCompletions.find(item => item.id === 'js-filter')!;
  const score = (insert: string) => scoreEditorProgram(item.prefix + insert + item.suffix, item.checks, runTrustedFixture);
  assert.deepEqual(await score(item.reference), ['passed']);
  assert.deepEqual(await score('value => value % 2 !== 0'), ['wrong-output']);
  assert.deepEqual(await score('value =>'), ['execution-error']);
});

test('multiple focused replacements preserve untouched lines and use original line coordinates', () => {
  assert.equal(applyEditorRewrites('a\r\nb\r\nc\r\nd', [
    { startLine: 1, endLine: 1, oldText: 'a', newText: 'A\nAA' },
    { startLine: 4, endLine: 4, oldText: 'd', newText: 'D' },
  ]), 'A\nAA\nb\nc\nD');
});
