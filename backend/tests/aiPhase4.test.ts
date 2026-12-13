import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = await mkdtemp(join(tmpdir(), 'codewise-ai-phase4-'));
Object.assign(process.env, {
  DB_PATH: join(scratch, 'db.json'), AI_STORE_PATH: join(scratch, 'ai.json'),
  DATABASE_URL: '', GEMINI_API_KEY: '', GROQ_API_KEY: '', ONLINECOMPILER_API_KEY: '',
  AI_ENABLED: 'true', AI_PRO_MONTHLY_CREDITS: '300',
});

try {
  const { db } = await import('../src/db/database.js');
  const { getAiRepository } = await import('../src/services/ai/repository.js');
  const { executeAiRequest } = await import('../src/services/ai/pipeline.js');
  const { ModelRouter } = await import('../src/services/ai/providers/router.js');
  const { normalizeLanguageId } = await import('../src/services/languageRegistry.js');
  const { maskSecretsAndPii, runOutputGate } = await import('../src/services/ai/gates.js');
  const { loadServerFacts } = await import('../src/services/ai/serverFacts.js');
  await db.init();
  const repo = getAiRepository();
  await repo.init();
  const now = new Date().toISOString();
  const user = db.toPublicUser(await db.createUser({
    id: 'phase4-fixture', name: 'Test Learner', email: 'phase4@example.test', passwordHash: 'unused',
    role: 'user', plan: 'pro', emailVerified: true, isActive: true, createdAt: now, updatedAt: now,
  }));
  const scope = { user, catalogUserId: user.id };
  let edits = { oldText: '100', newText: '101' };
  let calls = 0;
  const router = new ModelRouter({
    gemini: {
      name: 'gemini',
      isConfigured: () => true,
      async generate(params) {
        calls++;
        const messages = JSON.stringify(params.dynamicMessages);
        assert.doesNotMatch(messages, /fixture-person@example\.test/);
        assert.doesNotMatch(messages, /held.out test input/i);
        const text = params.jsonSchema ? JSON.stringify({ explanation: 'Adjust the initial value.', ...edits })
          : 'Check how the inputs affect the result.';
        return { text, provider: 'gemini', model: 'fixture', tier: params.tier,
          inputTokens: 30, outputTokens: 20, cachedInputTokens: 0, reasoningTokens: 0, costMicroUsd: 0 };
      },
    },
  });
  const deps = { repo, router };
  const safeEditorFacts = await loadServerFacts({ ...scope, mode: 'editor', language: '   python   ' });
  assert.equal(safeEditorFacts.language, 'python');
  assert.equal(normalizeLanguageId('constructor'), undefined);
  assert.equal((await loadServerFacts({ ...scope, mode: 'editor', language: 'unrecognized language' })).language, undefined);
  const synthetic = 'AQ.' + 'a'.repeat(35);
  const masked = maskSecretsAndPii(JSON.stringify({ access_token: synthetic }));
  assert.ok(masked.hadSecrets);
  assert.ok(!masked.maskedText.includes(synthetic));
  assert.ok(!runOutputGate('Example ' + synthetic, safeEditorFacts).sanitizedText.includes(synthetic));
  const samples: Record<string, string> = {
    python: 'n = 100',
    javascript: 'let n = 100;',
    typescript: 'const n: number = 100;',
    cpp: 'int n = 100;',
    java: 'int n = 100;',
    go: 'n := 100',
    rust: 'let n: i32 = 100;',
    sql: 'SELECT 100 AS n;',
    html: '<p>100</p>',
  };
  for (const [language, code] of Object.entries(samples)) {
    const result = await executeAiRequest({
      ...scope, mode: 'editor', studioTask: 'patch', language, code,
      prompt: 'Suggest a minimal edit for the initial value.',
      logs: 'Visible output mentions fixture-person@example.test.',
    }, deps);
    assert.equal(result.verified, null);
    assert.equal(result.suggestedCode, null);
    assert.deepEqual(result.suggestedEdits, [{ path: 'editor', ...edits }], language);
  }
  const ambiguous = await executeAiRequest({
    ...scope, mode: 'editor', studioTask: 'patch', language: 'python', code: 'a = 100\nb = 100',
    prompt: 'Suggest a minimal edit for the initial value.',
  }, deps);
  assert.equal(ambiguous.suggestedEdits, undefined);
  edits = { oldText: '200', newText: '100\n\n\n\n\n\n101' };
  const oversized = await executeAiRequest({
    ...scope, mode: 'editor', studioTask: 'patch', language: 'python', code: 'a = 200',
    prompt: 'Suggest a minimal edit for the initial value.',
  }, deps);
  assert.equal(oversized.suggestedEdits, undefined);

  const before = calls;
  const blocked = await executeAiRequest({
    ...scope, mode: 'debrief', prompt: 'Summarize my performance.', roundId: 'missing-or-incomplete',
  }, deps);
  assert.equal(blocked.status, 403);
  assert.deepEqual(blocked.ruleIds, ['N2']);
  assert.equal(calls, before);
  await db.saveInterviewRound('fixture-active-round', { userId: user.id, expiresAt: Date.now() + 60_000, questions: [] });
  const during = await executeAiRequest({ ...scope, mode: 'editor', prompt: 'Explain how a loop works.' }, deps);
  assert.equal(during.status, 403);
  assert.equal(calls, before);
  await db.completeInterviewRound('fixture-active-round', user.id);
  const unscoped = { mode: 'editor' as const, prompt: 'Explain how a loop works.' };
  assert.equal((await executeAiRequest({ ...scope, ...unscoped }, deps)).cacheStatus, 'miss');
  assert.equal((await executeAiRequest({ ...scope, ...unscoped }, deps)).cacheStatus, 'exact_hit');
  const otherUser = { ...user, id: 'different-local-learner' };
  assert.equal((await executeAiRequest({
    user: otherUser, catalogUserId: otherUser.id, ...unscoped,
  }, deps)).cacheStatus, 'miss');
  const contest = db.getContests()[0];
  await db.lockAiForContest(user.id, { ...contest, endTime: new Date(Date.now() + 60_000).toISOString() });
  assert.equal((await executeAiRequest({ ...scope, ...unscoped }, deps)).status, 403);
  console.log('Phase 4 editor patches, masking, and debrief refusal passed.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
