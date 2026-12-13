import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { promisify } from 'node:util';
import express from 'express';
import cookieParser from 'cookie-parser';

const tempDir = await mkdtemp(join(tmpdir(), 'codewise-ai-phase2-'));
process.env.DB_PATH = join(tempDir, 'db.json');
process.env.AI_STORE_PATH = join(tempDir, 'ai_store.json');
process.env.DATABASE_URL = '';
process.env.ONLINECOMPILER_API_KEY = '';
process.env.ALLOW_UNSAFE_LOCAL_EXECUTION = 'true';
process.env.GEMINI_API_KEY = '';
process.env.GROQ_API_KEY = '';

const [
  { db },
  { default: aiRoutes },
  { default: adminRoutes },
  { errorHandler },
  { getAiRepository, JsonAiRepository },
  { buildSanitizedProblemBrief, executeAiRequest },
  { checkSolutionLeak, tokenSimilarity },
  { CONSTITUTION_VERSION, computeConstitutionSha256 },
  { ModelRouter },
  { loadServerFacts },
  { executeCode },
  { config },
  { GeminiProvider },
  { buildSystemStaticPrefix },
] = await Promise.all([
  import('../src/db/database.js'),
  import('../src/routes/aiRoutes.js'),
  import('../src/routes/adminRoutes.js'),
  import('../src/middleware/errorHandler.js'),
  import('../src/services/ai/repository.js'),
  import('../src/services/ai/pipeline.js'),
  import('../src/services/ai/verifier.js'),
  import('../src/ai/constitution.js'),
  import('../src/services/ai/providers/router.js'),
  import('../src/services/ai/serverFacts.js'),
  import('../src/services/execution/engine.js'),
  import('../src/config.js'),
  import('../src/services/ai/providers/geminiProvider.js'),
  import('../src/ai/prompts.js'),
]);

let server: ReturnType<typeof express.application.listen> | undefined;

try {
  await assert.rejects(
    executeCode('javascript', 'node-24', 'console.log(1)', '', true),
    /Isolated container execution is required/,
  );
  await db.init();
  const user = await db.createUser({
    id: 'usr_p2',
    name: 'Phase2 Learner',
    email: 'p2@example.com',
    passwordHash: 'hash',
    role: 'user',
    plan: 'pro',
    emailVerified: true,
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const publicUser = db.toPublicUser(user);

  // 1. Run pregenHints CLI script into temp store
  const draftFile = join(tempDir, 'drafts.json');
  const moveZeroesDraft = {
      clarify: 'Move every zero to the end and preserve the order of other values.',
      nudge: 'Which positions are available for the next nonzero value?',
      approach: 'Track the next slot that should hold a nonzero value.',
      outline: 'Visit each value and advance the destination whenever a nonzero is placed.',
      pitfalls: ['Keep the original order of the nonzero values.'],
      complexity: 'Linear time and constant extra space.',
  };
  await writeFile(draftFile, JSON.stringify({ 'move-zeroes': moveZeroesDraft }));
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/pregenHints.ts', '--input', draftFile], {
    cwd: process.cwd(),
    env: { ...process.env, AI_STORE_PATH: join(tempDir, 'ai_store.json'), DATABASE_URL: '' },
    stdio: 'pipe',
  });

  const repo = new JsonAiRepository(join(tempDir, 'ai_store.json'));
  await repo.init();
  await repo.upsertPolicyVersion(CONSTITUTION_VERSION, computeConstitutionSha256());

  const pregenHints = await repo.listPregeneratedHints('move-zeroes', 'en');
  assert.equal(pregenHints.length, 4, 'pregenHints should seed L0-L3 hints for move-zeroes');

  // 2. Test GET /api/ai/hints/:problemId gating & contest lockout
  const app = express();
  app.use(express.json(), cookieParser());
  const trialDrafts: Record<string, typeof moveZeroesDraft> = {
    'move-zeroes': moveZeroesDraft,
    'log-archive-timestamp-lookup': {
      clarify: 'Return the position of a matching timestamp, or the documented missing result.',
      nudge: 'What do you learn about the remaining positions when a timestamp is too small?',
      approach: 'Narrow the candidate interval using the sorted order.',
      outline: 'Check a middle timestamp, narrow the candidate range, then decide whether a match was found.',
      pitfalls: ['Check the case where the desired timestamp does not exist.'],
      complexity: 'Logarithmic time and constant extra space.',
    },
    'tp-001': {
      clarify: 'Return the one-based positions of two distinct readings that add to the target.',
      nudge: 'How does choosing a larger reading affect the sum?',
      approach: 'Use the ordering to discard pairs that cannot reach the target.',
      outline: 'Compare a pair with the target and adjust the remaining search interval.',
      pitfalls: ['The returned positions start at one.'],
      complexity: 'Linear time and constant extra space.',
    },
  };
  let batchSubmissions = 0;
  app.post(/^\/v1beta\/models\/[^/]+:batchGenerateContent$/, (req, res) => {
    assert.equal(req.header('x-goog-api-key'), 'local-gemini-fixture');
    const submitted = req.body.batch.inputConfig.requests.requests as Array<{
      metadata: { key: string };
      request: { contents: Array<{ parts: Array<{ text: string }> }> };
    }>;
    assert.deepEqual(submitted.map(item => item.metadata.key).sort(), Object.keys(trialDrafts).sort());
    batchSubmissions++;
    const inlinedResponses = submitted.reverse().map(({ metadata }) => ({
      metadata,
      response: { candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(trialDrafts[metadata.key]) }] } }] },
    }));
    res.json({
      name: 'batches/local-test',
      done: true,
      metadata: { state: 'JOB_STATE_SUCCEEDED', output: { inlinedResponses: { inlinedResponses } } },
    });
  });

  const cachedGenerations: Array<{ cachedContent?: string; systemInstruction?: unknown }> = [];
  let cacheWrites = 0;
  app.post('/v1beta/cachedContents', (req, res) => {
    cacheWrites++;
    assert.equal(req.body.ttl, '60s');
    assert.match(JSON.stringify(req.body.systemInstruction), /Workspace teaching guidance/);
    assert.doesNotMatch(JSON.stringify(req.body), /learner message fixture/);
    assert.equal(req.body.contents, undefined);
    res.json({ name: 'cachedContents/local-test' });
  });
  app.post(/^\/v1(?:beta)?\/models\/[^/]+:generateContent$/, (req, res) => {
    assert.equal(req.header('x-goog-api-key'), 'local-gemini-fixture');
    cachedGenerations.push(req.body);
    if (cachedGenerations.length === 3) {
      res.status(404).json({ error: { message: 'Cached content has expired', status: 'NOT_FOUND' } });
      return;
    }
    res.json({
      candidates: [{ content: { role: 'model', parts: [{ text: 'Return the identifier.' }] } }],
      usageMetadata: { promptTokenCount: 1240, candidatesTokenCount: 5, cachedContentTokenCount: req.body.cachedContent ? 1225 : 0 },
    });
  });
  app.use((req, _res, next) => {
    req.user = req.headers['x-test-admin'] ? { ...publicUser, role: 'admin' } : publicUser;
    next();
  });
  app.use('/api/ai', aiRoutes);
  app.use('/api/admin', adminRoutes);
  app.use(errorHandler);

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const batchStore = join(tempDir, 'batch-store.json');
  await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/pregenHints.ts', '--provider', 'gemini',
    ...Object.keys(trialDrafts).flatMap(problemId => ['--problem', problemId])], {
    cwd: process.cwd(),
    env: { ...process.env, GEMINI_API_KEY: 'local-gemini-fixture', GOOGLE_GEMINI_BASE_URL: base, AI_STORE_PATH: batchStore },
    timeout: 15_000,
  });
  assert.equal(batchSubmissions, 1);
  const batchRepo = new JsonAiRepository(batchStore);
  for (const [problemId, fixture] of Object.entries(trialDrafts)) {
    const ladder = await batchRepo.listPregeneratedHints(problemId, 'en');
    assert.deepEqual(ladder.map(hint => hint.level), [0, 1, 2, 3]);
    assert.equal(ladder[0].body, fixture.clarify);
    assert.ok(ladder.every(hint => hint.reviewedBy === null));
  }

  const previousBaseUrl = process.env.GOOGLE_GEMINI_BASE_URL;
  process.env.GOOGLE_GEMINI_BASE_URL = base;
  config.ai.geminiApiKey = 'local-gemini-fixture';
  try {
    const provider = new GeminiProvider();
    const generate = () => provider.generate({
      tier: 'mid',
      systemStaticPrefix: buildSystemStaticPrefix('learn', true),
      problemStaticContext: buildSanitizedProblemBrief('town-judge-finder'),
      cacheSystemPrefix: true,
      dynamicMessages: [{ role: 'user', content: 'learner message fixture' }],
      maxOutputTokens: 200,
    });
    assert.equal((await generate()).cachedInputTokens, 0);
    assert.equal(cacheWrites, 0);
    assert.equal((await generate()).cachedInputTokens, 1225);
    assert.equal(cacheWrites, 1);
    assert.equal(cachedGenerations[1].cachedContent, 'cachedContents/local-test');
    assert.equal(cachedGenerations[1].systemInstruction, undefined);
    assert.equal((await generate()).cachedInputTokens, 0);
    assert.ok(cachedGenerations[3].systemInstruction, 'Expired cache should fall back to the normal Gemini request');
  } finally {
    config.ai.geminiApiKey = '';
    if (previousBaseUrl === undefined) delete process.env.GOOGLE_GEMINI_BASE_URL;
    else process.env.GOOGLE_GEMINI_BASE_URL = previousBaseUrl;
  }

  const beforeReview = await fetch(base + '/api/ai/hints/move-zeroes');
  assert.deepEqual((await beforeReview.json()).hints, [], 'Draft hints must never be public');
  const notAdmin = await fetch(base + '/api/admin/ai/hints/move-zeroes');
  assert.equal(notAdmin.status, 403);
  for (const hint of pregenHints) {
    const approved = await fetch(base + '/api/admin/ai/hints/move-zeroes/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
      body: JSON.stringify({ level: hint.level, body: hint.body }),
    });
    assert.equal(approved.status, 204);
  }
  const hintsRes = await fetch(base + '/api/ai/hints/move-zeroes');
  assert.equal(hintsRes.status, 200);
  const hintsJson = (await hintsRes.json()) as { allowedHintLevel: number; hints: Array<{ level: number }> };
  assert.equal(hintsJson.allowedHintLevel, 1);
  assert.deepEqual(hintsJson.hints.map((h) => h.level), [0, 1]);

  const dailyId = 'log-archive-timestamp-lookup';
  const namedTechnique = 'Use binary search to locate the timestamp.';
  const routeRepo = getAiRepository();
  await routeRepo.upsertPregeneratedHint({
    problemId: dailyId, locale: 'en', level: 1, body: namedTechnique, reviewedBy: 'previous-reviewer',
  });
  const dailyHints = await fetch(base + '/api/ai/hints/' + dailyId);
  assert.equal(dailyHints.status, 200);
  assert.deepEqual((await dailyHints.json()).hints, [], 'Legacy approved drafts must also obey the early hint gate');
  await routeRepo.upsertPregeneratedHint({
    problemId: dailyId, locale: 'en', level: 0, body: namedTechnique, reviewedBy: null,
  });
  const rejectedApproval = await fetch(base + '/api/admin/ai/hints/' + dailyId + '/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
    body: JSON.stringify({ level: 0, body: namedTechnique }),
  });
  assert.equal(rejectedApproval.status, 422);
  assert.equal((await routeRepo.getPregeneratedHint(dailyId, 0, 'en'))?.reviewedBy, null);

  const contest = db.getContests()[0];
  const contestHintsRes = await fetch(
    `${base}/api/ai/hints/${contest.problems[0].problemId}?contestId=${contest.id}`,
  );
  assert.equal(contestHintsRes.status, 403);
  const contestLive = await fetch(base + '/api/ai/learn', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ problemId: contest.problems[0].problemId, prompt: 'Explain the problem' }),
  });
  assert.equal(contestLive.status, 403);
  assert.deepEqual((await contestLive.json()).ruleIds, ['N2']);
  const freeHint = await fetch(base + '/api/ai/learn', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ problemId: 'move-zeroes', requestedHintLevel: 0, prompt: 'Explain the problem' }),
  });
  assert.equal(freeHint.status, 200);
  const sse = await freeHint.text();
  assert.match(sse, /event: delta/);
  assert.match(sse, /event: done/);
  assert.match(sse, /"cacheStatus":"pregenerated"/);

  // 3. Test leaksSolution detector at L1
  const factsL1 = await loadServerFacts({
    user: publicUser,
    catalogUserId: publicUser.id,
    mode: 'learn',
    problemId: 'move-zeroes',
    requestedHintLevel: 1,
  });

  const passingCodeAnswer =
    'Here is a hint:\n```python\ndef move_zeroes(nums):\n    pos = 0\n    for i in range(len(nums)):\n        if nums[i] != 0:\n            nums[pos], nums[i] = nums[i], nums[pos]\n            pos += 1\n    return nums\n```';

  const mockPassingSandbox = async (_lang: string, code: string, cases: any[]) => ({
    success: code.includes('pos += 1'),
    verdict: (code.includes('pos += 1') ? 'Accepted' : 'Wrong Answer') as 'Accepted' | 'Wrong Answer',
    runtimeMs: 12,
    memoryMb: 8,
    totalPassed: code.includes('pos += 1') ? cases.length : 0,
    totalTests: cases.length,
    cases: cases.map((c, idx) => ({
      caseNumber: c.caseNumber ?? idx + 1,
      input: c.input,
      expected: c.expected,
      actual: code.includes('pos += 1') ? c.expected : '[]',
      passed: code.includes('pos += 1'),
    })),
  });

  const leakResult = await checkSolutionLeak(passingCodeAnswer, factsL1, mockPassingSandbox, true);
  assert.equal(leakResult.leaked, true);
  assert.ok(tokenSimilarity('def f(x):\n  a=1\n  b=2\n  return a+b', 'def f(x):\n  a=1\n  b=2\n  return a+b') > 0.9);

  // Pipeline should regenerate when L1 leaks passing solution, falling back if still leaking
  let leakGenCount = 0;
  const leakyRouter = new ModelRouter({
    gemini: {
      name: 'gemini',
      isConfigured: () => true,
      async generate(params) {
        leakGenCount++;
        const text =
          leakGenCount === 1
            ? passingCodeAnswer
            : 'Track where the next non-zero value goes using two pointers without copying arrays.';
        return {
          text,
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          tier: params.tier,
          inputTokens: 400,
          cachedInputTokens: 200,
          outputTokens: 60,
          reasoningTokens: 0,
          costMicroUsd: 300,
        };
      },
    },
  });

  let streamedHint = '';
  const leakHandled = await executeAiRequest(
    {
      user: publicUser,
      catalogUserId: publicUser.id,
      mode: 'learn',
      problemId: 'move-zeroes',
      code: 'def move_zeroes(nums): return []',
      prompt: 'Give me a subtle nudge.',
      requestedHintLevel: 1,
      onDelta: text => { streamedHint += text; },
    },
    { repo, router: leakyRouter, sandboxRunner: mockPassingSandbox },
  );
  assert.equal(leakGenCount, 2, 'Should regenerate once after L1 solution leak');
  assert.ok(leakHandled.ruleIds.includes('A2'));
  assert.ok(!leakHandled.text.includes('pos += 1'));
  assert.doesNotMatch(leakHandled.text, /two pointers/i);
  assert.equal(streamedHint, leakHandled.text);

  // 4. Test `fix` mode: Tools-before-AI preflight + mid fails -> frontier escalates & passes -> Verified!
  let sandboxCalls = 0;
  const escalationSandbox = async (_lang: string, code: string, cases: any[], options?: { isolatedOnly?: boolean }) => {
    sandboxCalls++;
    assert.equal(options?.isolatedOnly, true);
    const isFixed = code.includes('pos += 1');
    if (sandboxCalls === 1) assert.ok(cases.every(test => !test.isHidden));
    else assert.ok(cases.some(test => test.isHidden) && cases.some(test => !test.isHidden));
    return {
      success: isFixed,
      verdict: (isFixed ? 'Accepted' : 'Wrong Answer') as 'Accepted' | 'Wrong Answer',
      runtimeMs: 15,
      memoryMb: 10,
      totalPassed: isFixed ? cases.length : 1,
      totalTests: cases.length,
      cases: cases.map((c, idx) => ({
        caseNumber: c.caseNumber ?? idx + 1,
        input: c.input,
        expected: c.expected,
        actual: isFixed ? c.expected : '[0]',
        passed: isFixed || idx === 0,
      })),
    };
  };

  const cascadeRouter = new ModelRouter({
    gemini: {
      name: 'gemini',
      isConfigured: () => true,
      async generate(params) {
        const text = JSON.stringify({
          explanation: 'Advance the output index after placing a value.',
          oldText: '        pos = 0',
          newText: params.tier === 'frontier' ? '        pos += 1' : '        pos = 1',
        });
        return {
          text,
          provider: 'gemini',
          model: params.tier === 'frontier' ? 'gemini-2.5-pro' : 'gemini-2.5-flash',
          tier: params.tier,
          inputTokens: 600,
          cachedInputTokens: 300,
          outputTokens: 80,
          reasoningTokens: 0,
          costMicroUsd: 500,
        };
      },
    },
  });

  const fixRes = await executeAiRequest(
    {
      user: publicUser,
      catalogUserId: publicUser.id,
      mode: 'fix',
      problemId: 'move-zeroes',
      code: 'def move_zeroes(nums):\n    pos = 0\n    for value in nums:\n        pos = 0\n    return nums',
      language: 'python',
      prompt: 'Fix my code cleanly.',
    },
    { repo, router: cascadeRouter, sandboxRunner: escalationSandbox },
  );
  assert.equal(fixRes.verified, true);
  assert.equal(fixRes.escalated, true);
  assert.ok(fixRes.suggestedCode?.includes('pos += 1'));
  assert.ok(fixRes.ruleIds.includes('V1') && fixRes.ruleIds.includes('V6'));
  assert.equal(sandboxCalls, 3, 'Preflight (1) + Mid verify (1) + Frontier verify (1)');

  // 5. Test `fix` mode honest failure (Rule V1/V5): when all fixes fail, never claim fixed & never cache
  const alwaysFailSandbox = async (_lang: string, _code: string, cases: any[]) => ({
    success: false,
    verdict: 'Wrong Answer' as const,
    runtimeMs: 10,
    memoryMb: 8,
    totalPassed: 0,
    totalTests: cases.length,
    cases: cases.map((c, idx) => ({
      caseNumber: c.caseNumber ?? idx + 1,
      input: c.input,
      expected: c.expected,
      actual: '[]',
      passed: false,
    })),
  });
  const overclaimingRouter = new ModelRouter({
    gemini: {
      name: 'gemini',
      isConfigured: () => true,
      async generate(params) {
        return {
          text: JSON.stringify({ explanation: 'This completely fixes it and all tests pass!', oldText: 'return [1]', newText: 'return []' }),
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          tier: params.tier,
          inputTokens: 300,
          cachedInputTokens: 0,
          outputTokens: 40,
          reasoningTokens: 0,
          costMicroUsd: 200,
        };
      },
    },
  });

  const unverifiedRes = await executeAiRequest(
    {
      user: publicUser,
      catalogUserId: publicUser.id,
      mode: 'fix',
      problemId: 'move-zeroes',
      code: 'def move_zeroes(nums): return [1]',
      language: 'python',
      logs: 'Wrong Answer on Case 1',
      prompt: 'Fix this bug.',
    },
    { repo, router: overclaimingRouter, sandboxRunner: alwaysFailSandbox },
  );
  assert.equal(unverifiedRes.verified, false);
  assert.ok(unverifiedRes.ruleIds.includes('V5'));
  assert.ok(unverifiedRes.text.includes('Unverified suggestion'));
  assert.equal(unverifiedRes.suggestedCode, null);
  const ledger = JSON.parse(await readFile(join(tempDir, 'ai_store.json'), 'utf8'));
  assert.ok(ledger.usages.some((usage: { id: string; cachedInputTokens: number }) =>
    usage.id === fixRes.usageId && usage.cachedInputTokens === 600));
  assert.ok(!unverifiedRes.text.toLowerCase().includes('all tests pass'));

  console.log('Phase 2 pregen hints, solution-leak guard, and sandbox fix verification tests passed.');
} finally {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  await rm(tempDir, { recursive: true, force: true });
}
