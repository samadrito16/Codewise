import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support.js';

const { editorAgentRequestSchema } = await import('../../src/services/ai/editorAgent.js');
const input = { code: 'first\r\nsecond', language: 'python', prompt: 'Explain the selection' };

test('accepts optional, one-based inclusive selection ranges only within the supplied code', () => {
  assert.equal(editorAgentRequestSchema.parse(input).selection, undefined);
  assert.deepEqual(editorAgentRequestSchema.parse({
    ...input, selection: { startLine: 2, endLine: 2 },
  }).selection, { startLine: 2, endLine: 2 });
  for (const [startLine, endLine] of [[0, 1], [2, 1], [2, 3], [1.5, 2]]) {
    assert.equal(editorAgentRequestSchema.safeParse({ ...input, selection: { startLine, endLine } }).success, false);
  }
});
