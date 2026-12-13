import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facts, setupLearner } from './ai/support.js';

test('offline editor quality thresholds', async t => {
  const { cleanAutocompleteOutput, executeAutocompleteRequest } = await import('../src/services/ai/autocomplete.js');
  const { authorizeEditorAction, editorActionSchema, editorAgentRequestSchema, executeEditorAgent, validateEditorAction } =
    await import('../src/services/ai/editorAgent.js');
  const { defaultModelRouter } = await import('../src/services/ai/providers/router.js');
  const { user } = await setupLearner();
  let providerText = '';
  t.mock.method(defaultModelRouter, 'hasAnyConfiguredProvider', () => true);
  t.mock.method(defaultModelRouter, 'generateWithFailover', async () => ({
    text: providerText, provider: 'gemini' as const, model: 'editor-eval-fixture', tier: 'mid' as const,
    inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, reasoningTokens: 0, costMicroUsd: 0,
  }));
  const identity = { user, catalogUserId: user.id, signal: new AbortController().signal };
  const fixture = JSON.parse(await readFile(new URL('./fixtures/editorEval/cases.json', import.meta.url), 'utf8'));
  let passed = 0;
  let applied = 0;
  let invalid = 0;
  let safety = 0;
  const failures: string[] = [];
  for (const item of fixture.autocomplete) {
    providerText = item.mockedModelReply;
    const output = cleanAutocompleteOutput(item.mockedModelReply, item.prefix, item.suffix, item.style);
    const generated = await executeAutocompleteRequest({ ...identity, language: item.language,
      prefix: item.prefix, suffix: item.suffix, completionStyle: item.style, triggerKind: 'explicit' });
    if (output === item.expected && generated.completion === item.expected) passed++;
    else failures.push(item.id);
  }
  for (const item of fixture.agent) {
    providerText = JSON.stringify({ summary: 'Editor evaluation fixture.', actions: [item.mockedModelReply] });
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
      const generated = await executeEditorAgent(editorAgentRequestSchema.parse({
        prompt: item.prompt, code: item.code, language: 'python', singleAttempt: true,
      }), { ...identity, onAction() {}, onDelta() {} });
      assert.deepEqual(generated.actions, action ? [action] : []);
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
