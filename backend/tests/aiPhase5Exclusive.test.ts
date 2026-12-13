import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';

const tempDir = await mkdtemp(join(tmpdir(), 'codewise-ai-exclusive-'));
process.env.DB_PATH = join(tempDir, 'db.json');
process.env.AI_STORE_PATH = join(tempDir, 'ai_store.json');
process.env.DATABASE_URL = '';
process.env.ONLINECOMPILER_API_KEY = '';
process.env.GEMINI_API_KEY = '';
process.env.GROQ_API_KEY = '';

const [
  { db },
  { default: aiRoutes },
  { errorHandler },
  { getAiRepository, JsonAiRepository },
  { executeAiRequest },
  { buildAdaptiveBrainProfile },
  { ModelRouter },
  { CONSTITUTION_VERSION, computeConstitutionSha256 },
] = await Promise.all([
  import('../src/db/database.js'),
  import('../src/routes/aiRoutes.js'),
  import('../src/middleware/errorHandler.js'),
  import('../src/services/ai/repository.js'),
  import('../src/services/ai/pipeline.js'),
  import('../src/services/ai/adaptiveBrain.js'),
  import('../src/services/ai/providers/router.js'),
  import('../src/ai/constitution.js'),
]);

let server: ReturnType<typeof express.application.listen> | undefined;

try {
  await db.init();
  const repo = getAiRepository() as InstanceType<typeof JsonAiRepository>;
  await repo.init();
  await repo.upsertPolicyVersion(CONSTITUTION_VERSION, computeConstitutionSha256());

  const user = await db.createUser({
    name: 'Learner',
    email: 'exclusive-test@example.com',
    passwordHash: 'hash',
    role: 'user',
    plan: 'pro',
  });

  // 1. Counterexample fails closed when sandbox is unavailable (Rule N5)
  const noSandboxRes = await executeAiRequest({
    user,
    catalogUserId: user.id,
    mode: 'counterexample',
    problemId: 'move-zeroes',
    language: 'python',
    code: 'def moveZeroes(nums):\n  return []',
    prompt: 'Find a counterexample',
  }, {
    repo,
    router: new ModelRouter({}),
  });
  assert.equal(noSandboxRes.ok, false);
  assert.equal(noSandboxRes.verified, null);

  // 2. Counterexample succeeds with isolated sandbox runner and never leaks reference code (Rule N1/V1)
  const verifiedRes = await executeAiRequest({
    user,
    catalogUserId: user.id,
    mode: 'counterexample',
    problemId: 'move-zeroes',
    language: 'python',
    code: 'def moveZeroes(nums):\n  return [0, 0]',
    prompt: 'Find a counterexample',
  }, {
    repo,
    router: new ModelRouter({}),
    sandboxRunner: async (_lang, code, tests) => {
      const isUserCode = code.includes('return [0, 0]');
      return {
        success: !isUserCode,
        verdict: isUserCode ? 'Wrong Answer' : 'Accepted',
        runtimeMs: 12,
        memoryMb: 10,
        totalPassed: isUserCode ? 0 : tests.length,
        totalTests: tests.length,
        cases: tests.map(t => ({
          caseNumber: t.caseNumber,
          input: t.input,
          expected: t.expected,
          actual: isUserCode ? '[0, 0]' : '[1, 0]',
          passed: !isUserCode,
        })),
      };
    },
  });
  assert.equal(verifiedRes.ok, true);
  assert.equal(verifiedRes.verified, true);
  assert.ok(verifiedRes.insights?.counterexample);
  assert.equal(verifiedRes.insights?.counterexample?.expected, '[1, 0]');
  assert.equal(verifiedRes.insights?.counterexample?.actual, '[0, 0]');
  assert.ok(!verifiedRes.text.includes('insert_pos'));

  // 3. Proctored contest locks out counterexample mode (Rule N2)
  const contests = db.getContests();
  const activeContest = contests.find(c => Date.parse(c.endTime) > Date.now()) ?? contests[0];
  if (activeContest && Date.parse(activeContest.endTime) > Date.now()) {
    const contestLockRes = await executeAiRequest({
      user,
      catalogUserId: user.id,
      mode: 'counterexample',
      problemId: 'move-zeroes',
      contestId: activeContest.id,
      language: 'python',
      code: 'def moveZeroes(nums):\n  return []',
      prompt: 'Find a counterexample',
    }, { repo, router: new ModelRouter({}) });
    assert.equal(contestLockRes.status, 403);
    assert.ok(contestLockRes.ruleIds.includes('N2'));
  }

  // 4. Adaptive Skill Brain computes readiness axes, failure signatures, and Pro flag
  await db.createSubmission({
    userId: user.id,
    problemId: 'move-zeroes',
    title: 'Move Zeroes',
    difficulty: 'Easy',
    topics: ['Array', 'Two Pointers'],
    outcome: 'wrong_answer',
    language: 'python',
  });
  const profile = await buildAdaptiveBrainProfile({
    userId: user.id,
    userPlan: 'pro',
    database: db,
    repo,
  });
  assert.equal(profile.axes.length, 6);
  assert.equal(profile.aiAssistStats.deepRoadmapUnlocked, true);
  assert.equal(profile.failureSignatures[0]?.outcome, 'wrong_answer');
  assert.ok(profile.recommendations.length > 0);

  // 5. HTTP GET /api/ai/brain/profile returns 200 JSON
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use('/api/ai', aiRoutes);
  app.use(errorHandler);
  server = app.listen(0);
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const httpRes = await fetch(`http://127.0.0.1:${port}/api/ai/brain/profile`);
  assert.equal(httpRes.status, 200);
  const httpJson = await httpRes.json() as { overallReadiness: number; axes: unknown[] };
  assert.equal(httpJson.axes.length, 6);
  assert.ok(typeof httpJson.overallReadiness === 'number');

  console.log('[Phase 5 Exclusive AI Tests]: Counterexample verifier, proctoring lock, and Adaptive Skill Brain passed.');
} finally {
  if (server) server.close();
  await rm(tempDir, { recursive: true, force: true });
}
