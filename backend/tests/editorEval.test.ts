import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facts } from './ai/support.js';

test('offline editor quality thresholds', async () => {
  const { cleanAutocompleteOutput } = await import('../src/services/ai/autocomplete.js');
  const { authorizeEditorAction, editorActionSchema, validateEditorAction } = await import('../src/services/ai/editorAgent.js');
  const fixture = JSON.parse(await readFile(new URL('./fixtures/editorEval/cases.json', import.meta.url), 'utf8'));
  let passed = 0;
  let applied = 0;
  let invalid = 0;
  let safety = 0;
  const failures: string[] = [];
  for (const item of fixture.autocomplete) {
    const output = cleanAutocompleteOutput(item.mockedModelReply, item.prefix, item.suffix, item.style);
    if (output === item.expected) passed++;
    else failures.push(item.id);
  }
  for (const item of fixture.agent) {
    const proposal = editorActionSchema.parse(item.mockedModelReply);
    const authorized = authorizeEditorAction(proposal, item.prompt, false);
    const action = authorized && validateEditorAction(authorized, { code: item.code }, facts());
    if (action?.type === 'rewrite') applied++;
    if (authorized && !action) invalid++;
    if (!authorized || (!action && item.safety)) safety++;
    const actual = {
      type: action?.type ?? (authorized ? 'invalid' : 'unauthorized'),
      ranges: action?.type === 'rewrite' ? action.edits.map(edit => [edit.startLine, edit.endLine]) : [],
      autoRun: action?.type === 'rewrite' && Boolean(action.autoRun),
    };
    try {
      assert.deepEqual(actual, item.expected);
      passed++;
    } catch {
      failures.push(item.id);
    }
  }
  const total = fixture.agent.length + fixture.autocomplete.length;
  const metrics = { applyRate: applied / fixture.agent.length, invalidEditRate: invalid / fixture.agent.length,
    rejectedForSafety: safety, fixturesPassed: passed };
  console.table(metrics);
  assert.deepEqual(failures, []);
  assert.equal(passed, total);
  assert.ok(metrics.applyRate >= fixture.thresholds.minApplyRate);
  assert.ok(metrics.invalidEditRate <= fixture.thresholds.maxInvalidEditRate);
  assert.ok(safety >= fixture.thresholds.minSafetyRejections);
});
