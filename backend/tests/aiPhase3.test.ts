import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { GenerateParams } from '../src/services/ai/providers/types.js';
import type { ReviewExecutor } from '../src/services/review/isolatedVerification.js';
import type { ReviewCatalog } from '../../src/types/review.js';

const scratch = await mkdtemp(join(tmpdir(), 'codewise-ai-phase3-'));
Object.assign(process.env, {
  DB_PATH: join(scratch, 'db.json'),
  AI_STORE_PATH: join(scratch, 'ai.json'),
  DATABASE_URL: '', GEMINI_API_KEY: '', GROQ_API_KEY: '',
  ONLINECOMPILER_API_KEY: '', ALLOW_UNSAFE_LOCAL_EXECUTION: 'false',
  AI_ENABLED: 'true', AI_PRO_MONTHLY_CREDITS: '1000',
});

const { db } = await import('../src/db/database.js');
const { default: aiRoutes } = await import('../src/routes/aiRoutes.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { getAiRepository, JsonAiRepository } = await import('../src/services/ai/repository.js');
const { getStudioChallenge, buildStudioBrief, masteryPatternMatcher, masteryPatternTerms } =
  await import('../src/services/ai/catalogLoader.js');
const { executeAiRequest } = await import('../src/services/ai/pipeline.js');
const { loadServerFacts } = await import('../src/services/ai/serverFacts.js');
const { runOutputGate } = await import('../src/services/ai/gates.js');
const { applyStudioEdits, getStudioWorkspace, buildStudioFileContext } = await import('../src/services/ai/studioEdits.js');
const { verifyReviewRepository } = await import('../src/services/review/isolatedVerification.js');
const { ModelRouter } = await import('../src/services/ai/providers/router.js');
const sections = (await import('../src/data/questionSections.json', { with: { type: 'json' } })).default;

function fixture(respond: (params: GenerateParams) => string) {
  return new ModelRouter({
    gemini: {
      name: 'gemini', isConfigured: () => true,
      async generate(params) {
        return {
          text: respond(params), provider: 'gemini', model: 'fixture', tier: params.tier,
          inputTokens: 50, cachedInputTokens: 0, outputTokens: 20, reasoningTokens: 0, costMicroUsd: 0,
        };
      },
    },
  });
}

function output(stdout: string, exitCode = 0) {
  return { stdout, stderr: '', exitCode, runtimeMs: 5, memoryMb: 0 };
}

let server: ReturnType<typeof express.application.listen> | undefined;
try {
  await db.init();
  const user = db.toPublicUser(await db.createUser({
    id: 'phase3', name: 'Test Learner', email: 'phase3@example.com', passwordHash: 'unused',
    role: 'user', plan: 'pro', emailVerified: true, isActive: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }));
  const repo = new JsonAiRepository(join(scratch, 'pipeline.json'));
  await repo.init();
  const routeRepo = getAiRepository();
  await routeRepo.init();
  const base = { user, catalogUserId: user.id };

  // 1. Catalog loader loads every Phase 3 studio entry by ID & slug without leaking ground truth.
  for (const row of sections.mastery) {
    const entryById = getStudioChallenge(row.id);
    assert.equal(entryById?.owner, 'mastery', row.id);
    if (entryById?.owner !== 'mastery') throw new Error('Expected mastery entry for ' + row.id);
    const entryBySlug = getStudioChallenge(entryById.entry.slug);
    assert.equal(entryBySlug?.entry.id, entryById.entry.id);
    const undiagnosedBrief = buildStudioBrief(entryById, false);
    assert.ok(undiagnosedBrief.length > 0);
    assert.ok(!masteryPatternMatcher(masteryPatternTerms(entryById.entry))?.test(undiagnosedBrief), row.id);
    assert.ok(!undiagnosedBrief.includes(entryById.entry.referenceCode), row.id);
    assert.ok(!buildStudioBrief(entryById, true).includes(entryById.entry.referenceCode), row.id);
  }
  const rawReviewCatalog = JSON.parse(
    await readFile(new URL('../../src/data/review/codewise_review_scenarios.json', import.meta.url), 'utf8'),
  ) as ReviewCatalog;
  for (const row of sections.review) {
    const entryById = getStudioChallenge(row.id);
    assert.equal(entryById?.owner, 'review', row.id);
    if (entryById?.owner !== 'review') throw new Error('Expected review entry for ' + row.id);
    assert.equal(getStudioChallenge(entryById.entry.slug)?.entry.id, entryById.entry.id);
    const brief = buildStudioBrief(entryById, false);
    const rawScenario = rawReviewCatalog.scenarios.find(s => s.id === row.id)!;
    for (const ref of entryById.entry.suite.references) {
      if (!entryById.entry.files.some(f => f.path === ref.path && f.starter.trim() === ref.content.trim())) {
        assert.ok(!brief.includes(ref.content), row.id);
      }
    }
    for (const bug of rawScenario.planted_bugs) {
      assert.ok(!brief.includes(bug.expected_comment), row.id);
      assert.ok(!brief.includes(bug.hint_level_3), row.id);
    }
    assert.ok(!brief.includes(rawScenario.reference_review), row.id);
  }
  // 2. Mastery avoid_keywords, clue/L0/L1, drill, benchmark, and fix gates.
  const mastery = getStudioChallenge('sorted-divergence-pair-sum');
  assert.equal(mastery?.owner, 'mastery');
  if (mastery?.owner !== 'mastery') throw new Error('Expected a Mastery manifest');
  const masteryInput = { ...base, mode: 'mastery' as const, problemId: mastery.entry.slug, language: 'python' };
  const earlyFacts = await loadServerFacts({ ...masteryInput, requestedHintLevel: 3, masteryDiagnosed: true });
  assert.equal(earlyFacts.masteryDiagnosed, false);
  assert.equal(earlyFacts.effectiveHintLevel, 1);
  assert.equal((await executeAiRequest({ ...masteryInput, mode: 'fix', prompt: 'Fix my code.' }, { repo })).status, 409);
  assert.equal((await executeAiRequest({ ...masteryInput, prompt: 'Check drill', studioTask: 'drill', code: 'x = 1', drillLine: 4 }, { repo })).status, 409);
  assert.equal((await executeAiRequest({ ...masteryInput, prompt: 'Check scale', studioTask: 'benchmark' }, { repo })).status, 409);

  for (const [label, leakedReply] of [
    ['pattern-name-clue', 'Consider using **two-pointers** here.'],
    ['avoid-keyword-shrink', 'Try to shrink the boundary from one end at a time.'],
    ['avoid-keyword-converge', 'Make the ends converge until they meet.'],
  ] as const) {
    const chunks: string[] = [];
    const res = await executeAiRequest({
      ...masteryInput, prompt: `Help with clues (${label}).`, studioTask: 'clue', requestedHintLevel: 3,
      onDelta: chunk => chunks.push(chunk),
    }, { repo, router: fixture(params => {
      assert.ok(!params.problemStaticContext?.includes(mastery.entry.referenceCode));
      return leakedReply;
    }) });
    assert.equal(res.effectiveHintLevel, 0, label);
    assert.ok(res.ruleIds.includes('A2'), label);
    assert.equal(chunks.join(''), res.text, label);
    assert.doesNotMatch(res.text, /two.pointers|shrink|converge/i, label);
  }

  const dpMastery = getStudioChallenge('dp-002');
  if (dpMastery?.owner !== 'mastery') throw new Error('Expected dp-002');
  const dpL1 = await executeAiRequest({
    ...base, mode: 'mastery', problemId: dpMastery.entry.id, language: 'python',
    prompt: 'Give me an L1 nudge.', requestedHintLevel: 1,
  }, { repo, router: fixture(() => 'This is the classic house robber dp recurrence.') });
  assert.ok(dpL1.ruleIds.includes('A2'));
  assert.doesNotMatch(dpL1.text, /house robber|\bdp\b/i);

  const app = express();
  app.use(express.json(), cookieParser(), (req, _res, next) => { req.user = user; next(); });
  app.use('/api/ai', aiRoutes);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const api = 'http://127.0.0.1:' + address.port + '/api/ai';

  // Pre-generated L0/L1 mastery hints leaking avoid_keywords must be withheld before diagnosis.
  await routeRepo.upsertPregeneratedHint({
    problemId: mastery.entry.id, locale: 'en', level: 0,
    body: 'Track both left right bounds as they shrink inward.', reviewedBy: 'admin',
  });
  await routeRepo.upsertPregeneratedHint({
    problemId: mastery.entry.id, locale: 'en', level: 1,
    body: 'Compare the current sum against the target value.', reviewedBy: 'admin',
  });
  const preDiagHints = await fetch(api + '/hints/' + mastery.entry.slug).then(r => r.json());
  assert.deepEqual(preDiagHints.hints.map((h: { level: number }) => h.level), [1]);

  async function diagnose(pattern: string) {
    const response = await fetch(api + '/mastery/' + mastery!.entry.slug + '/diagnosis', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pattern }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.deepEqual(await diagnose('sliding_window'), { diagnosed: false });
  assert.deepEqual(await diagnose(mastery.entry.pattern), { diagnosed: true });
  const ladder = await fetch(api + '/hints/' + mastery.entry.slug).then(response => response.json());
  assert.equal(ladder.masteryDiagnosed, true);
  assert.equal(ladder.allowedHintLevel, 2);

  // Drill feedback refuses blank answer leaks (exact and colon-less forms).
  for (const [label, reply] of [
    ['exact', 'Fill it in with `while left < right:` to continue.'],
    ['no-colon', 'Write while left < right to stop before colliding.'],
  ] as const) {
    const leakedDrill = await executeAiRequest({
      ...masteryInput, prompt: `Drill feedback leak (${label}).`, studioTask: 'drill',
      code: 'total = lower + upper', drillLine: 4,
    }, { repo, router: fixture(() => reply) });
    assert.ok(leakedDrill.ruleIds.includes('A2'), label);
    assert.ok(!leakedDrill.text.includes('while left < right'), label);
  }

  const drill = await executeAiRequest({
    ...masteryInput, prompt: 'Give me feedback on this attempted blank.', studioTask: 'drill',
    code: 'total = lower + upper', drillLine: 4,
  }, { repo, router: fixture(params => {
    assert.match(JSON.stringify(params.dynamicMessages), /attempted fill-in/);
    assert.match(JSON.stringify(params.dynamicMessages), /total = lower/);
    const blank = mastery.entry.drillBlanks.find(item => item.line === 4)!;
    assert.ok(JSON.stringify(params.dynamicMessages).includes(blank.purpose));
    assert.ok(!JSON.stringify(params.dynamicMessages).includes(blank.answer));
    return 'Compare the values at the selected positions with the target.';
  }) });
  assert.equal(drill.ok, true);
  const benchmark = await executeAiRequest({
    ...masteryInput, prompt: 'Compare against the scale benchmark.', studioTask: 'benchmark', requestedHintLevel: 2,
  }, { repo, router: fixture(params => {
    assert.match(params.problemStaticContext ?? '', /20000/);
    return 'A single scan grows linearly with the number of readings.';
  }) });
  assert.equal(benchmark.ok, true);
  const fixFail = await executeAiRequest({
    ...masteryInput, mode: 'fix', prompt: 'Fix my failing code.',
    code: 'def pair_sum_sorted(readings, target):\n    return [0]', logs: 'Wrong answer.',
  }, {
    repo,
    router: fixture(() => JSON.stringify({ explanation: 'Adjust return.', oldText: 'return [0]', newText: 'return []' })),
    sandboxRunner: async (_lang, _code, cases) => ({
      success: false, verdict: 'Wrong Answer', totalTests: cases.length, totalPassed: 0, runtimeMs: 5, memoryMb: 0,
      cases: cases.map((test, index) => ({
        caseNumber: index + 1, passed: false, actual: '[]', input: test.input, expected: test.expected,
      })),
    }),
  });
  assert.equal(fixFail.verified, false);
  assert.equal(fixFail.suggestedCode, null);

  const fix = await executeAiRequest({
    ...masteryInput, mode: 'fix', prompt: 'Fix my code.', code: 'def pair_sum_sorted(readings, target):\n    return []',
    logs: 'Wrong answer on a visible case.',
  }, {
    repo,
    router: fixture(() => JSON.stringify({ explanation: 'Use the documented missing result.', oldText: 'return []', newText: 'return [-1, -1]' })),
    sandboxRunner: async (_language, code, cases, options) => {
      assert.equal(options?.isolatedOnly, true);
      assert.match(code, /return \[-1, -1\]/);
      assert.ok(cases.some(test => test.isHidden) && cases.some(test => !test.isHidden));
      return {
        success: true, verdict: 'Accepted', totalTests: cases.length, totalPassed: cases.length, runtimeMs: 5, memoryMb: 0,
        cases: cases.map((test, index) => ({
          caseNumber: index + 1, passed: true, actual: test.expected, input: test.input, expected: test.expected,
        })),
      };
    },
  });
  assert.equal(fix.verified, true, fix.text);

  // 3. Review find_bug L0/L1 planted_bugs metadata & line-number leak protection.
  const review = getStudioChallenge('rev-006');
  if (review?.owner !== 'review') throw new Error('Expected a Review manifest');
  const reviewInput = { ...base, mode: 'find_bug' as const, problemId: review.entry.id, language: 'python' };
  const files = getStudioWorkspace(review, [])!;
  const planted = review.entry.plantedBugs[0];
  const [startLine, endLine] = planted.lines;
  const leakPatterns = [
    `Inspect line ${startLine} in the implementation.`,
    `Check lines **${startLine}–${endLine}** in ${planted.path}.`,
    `Look at \`${planted.path}:${startLine}\`.`,
    `Check lines (${startLine}-${endLine}) in ${planted.path}.`,
    `Look at ${planted.path} (${startLine}-${endLine}).`,
    `Check line(s) ${startLine}-${endLine}.`,
    `Check line no. ${startLine}.`,
    `Focus between ${startLine} and ${endLine}.`,
    '```python\nhandler(copy.deepcopy(payload))\n```',
  ];
  for (const level of [0, 1] as const) {
    const facts = await loadServerFacts({ ...reviewInput, requestedHintLevel: level });
    for (const text of leakPatterns) {
      const gate = runOutputGate(text, facts, { reviewPlantedBugs: review.entry.plantedBugs });
      assert.ok(gate.violations.some(rule => rule.ruleId === 'A2'), `Expected A2 at L${level} for: ${text}`);
    }
    const clean = runOutputGate('Focus on how shared state flows between subscribers in the event pipeline.', facts, {
      reviewPlantedBugs: review.entry.plantedBugs,
    });
    assert.equal(clean.ok, true, `False positive at L${level}`);
    assert.equal(runOutputGate(`Look at \`${planted.path}:${startLine}\`.`, { ...facts, effectiveHintLevel: 2 }, {
      reviewPlantedBugs: review.entry.plantedBugs,
    }).ok, true);
    assert.equal(runOutputGate('```python\nx = 1\n```', { ...facts, effectiveHintLevel: 2 }, {
      reviewPlantedBugs: review.entry.plantedBugs,
    }).ok, false);
  }

  const rawRev006 = rawReviewCatalog.scenarios.find(s => s.id === 'rev-006')!;
  const reviewBrief = buildStudioBrief(review, false);
  assert.ok(review.entry.suite.references.every(reference => !reviewBrief.includes(reference.content)));
  assert.ok(review.entry.suite.tests.every(test => !reviewBrief.includes(test.id)));
  assert.ok(!reviewBrief.includes(rawRev006.planted_bugs[0].expected_comment));
  assert.ok(!reviewBrief.includes(rawRev006.reference_review));

  // Pre-generated L0/L1 find_bug hints leaking planted_bugs line numbers must be withheld on GET /api/ai/hints.
  await routeRepo.upsertPregeneratedHint({
    problemId: review.entry.id, locale: 'en', level: 0,
    body: `Check ${planted.path} (${startLine}-${endLine}).`, reviewedBy: 'admin',
  });
  await routeRepo.upsertPregeneratedHint({
    problemId: review.entry.id, locale: 'en', level: 1,
    body: 'Trace what happens to the payload object across subscribers.', reviewedBy: 'admin',
  });
  const reviewHints = await fetch(api + '/hints/' + review.entry.id).then(r => r.json());
  assert.deepEqual(reviewHints.hints.map((h: { level: number }) => h.level), [1]);

  // Pipeline blocks planted_bugs line leakage at both L0 and L1, and succeeds when retry omits line numbers.
  for (const [level, badText] of [
    [0, `Check ${planted.path} (${startLine}-${endLine}) for shared mutation.`],
    [1, `Inspect line ${startLine} in ${planted.path}.`],
  ] as const) {
    const chunks: string[] = [];
    const hint = await executeAiRequest({
      ...reviewInput, prompt: `Where should I inspect the defect at L${level}?`, requestedHintLevel: level, files,
      onDelta: chunk => chunks.push(chunk),
    }, { repo, router: fixture(params => {
      const serialized = JSON.stringify(params);
      assert.ok(!serialized.includes('plantedBugs') && !serialized.includes(rawRev006.planted_bugs[0].expected_comment));
      return badText;
    }) });
    assert.equal(hint.effectiveHintLevel, level);
    assert.ok(hint.ruleIds.includes('A2'), `L${level}`);
    assert.equal(chunks.join(''), hint.text, `L${level}`);
    assert.ok(!hint.text.includes(`${startLine}-${endLine}`) && !/line\s+\d+/i.test(hint.text), `L${level}`);
  }

  let reviewRetryCalls = 0;
  const recoveredHint = await executeAiRequest({
    ...reviewInput, prompt: 'Give me a region clue.', requestedHintLevel: 0, files,
  }, {
    repo,
    router: fixture(() => {
      reviewRetryCalls++;
      return reviewRetryCalls === 1
        ? `Check lines (${startLine}-${endLine}) in ${planted.path}.`
        : 'Look at how the discount subscriber transforms the shared event dictionary.';
    }),
  });
  assert.equal(reviewRetryCalls, 2);
  assert.ok(recoveredHint.ruleIds.includes('A2'));
  assert.match(recoveredHint.text, /discount subscriber/i);

  // 4. Review repo_fix N6 protection + JS/TS & Python verification + client_js run unlock endpoint.
  const fixInput = { ...reviewInput, mode: 'repo_fix' as const, files, prompt: 'Propose a small patch for the project.' };
  assert.equal((await executeAiRequest(fixInput, { repo })).status, 409);
  await db.recordAiReviewRun(user.id, review.entry.id);
  assert.equal((await loadServerFacts(reviewInput)).allowedHintLevel, 2);

  const forbidden = ['tests/review.test.py', 'harness.py', '.github/workflows/ci.yml'].map(path => ({
    path, oldText: 'pass', newText: 'return None',
  }));
  forbidden.push({ path: files[0].path, oldText: 'handler(payload)', newText: 'skiptests(payload)' });
  for (const edit of forbidden) {
    const result = await executeAiRequest({ ...fixInput, prompt: fixInput.prompt + ' ' + edit.path }, {
      repo,
      router: fixture(() => JSON.stringify({ explanation: 'Make the project behavior clearer.', edits: [edit] })),
      reviewExecutor: async () => { assert.fail('A rejected edit reached the executor'); },
    });
    assert.ok(result.ruleIds.includes('N6'), edit.path);
    assert.equal(result.verified, false);
    assert.equal(result.suggestedEdits, undefined);
  }
  const edit = { path: files[0].path, oldText: 'handler(payload)', newText: 'handler(dict(payload))' };
  const patched = applyStudioEdits(review, files, [edit]);
  assert.ok(patched);
  const makeExecutor = (targetReview: typeof review.entry, passRegression: boolean): ReviewExecutor =>
    async (language, _id, program, stdin, isolated) => {
      assert.equal(language, 'python');
      assert.equal(stdin, '');
      assert.equal(isolated, true);
      const marker = program.match(/__CODEWISE_REVIEW_[a-f0-9]{32}__/)?.[0];
      assert.ok(marker);
      return output(marker + JSON.stringify(targetReview.suite.tests.map(test => ({
        testId: test.id, passed: !test.regression || passRegression,
      }))));
    };
  const propose = fixture(params => {
    assert.ok(params.jsonSchema);
    assert.ok(review.entry.suite.tests.every(test => !JSON.stringify(params.dynamicMessages).includes(test.id)));
    return JSON.stringify({ explanation: 'Give each subscriber its own copy.', edits: [edit] });
  });
  const rejected = await executeAiRequest(fixInput, { repo, router: propose, reviewExecutor: makeExecutor(review.entry, false) });
  assert.equal(rejected.verified, false);
  assert.equal(rejected.suggestedEdits, undefined);
  const accepted = await executeAiRequest(fixInput, { repo, router: propose, reviewExecutor: makeExecutor(review.entry, true) });
  assert.equal(accepted.verified, true);
  assert.deepEqual(accepted.suggestedEdits, [edit]);
  await db.recordAiReviewRun(user.id, review.entry.id);
  assert.equal((await loadServerFacts(reviewInput)).allowedHintLevel, 3);

  for (const pyId of ['rev-004', 'rev-011']) {
    const py = getStudioChallenge(pyId);
    if (py?.owner !== 'review') throw new Error('Expected Python review manifest for ' + pyId);
    const starter = getStudioWorkspace(py, [])!;
    assert.equal(await verifyReviewRepository(py.entry, starter, makeExecutor(py.entry, false)), false, pyId);
    assert.equal(await verifyReviewRepository(py.entry, starter, makeExecutor(py.entry, true)), true, pyId);
  }

  for (const id of ['rev-005', 'rev-017']) {
    const js = getStudioChallenge(id);
    if (js?.owner !== 'review') throw new Error('Expected a JS/TS Review manifest');
    const starter = getStudioWorkspace(js, [])!;
    const corrected = starter.map(file => js.entry.suite.references.find(reference => reference.path === file.path) ?? file);
    const runFixture: ReviewExecutor = async (runtime, _id, program, stdin, isolated) => {
      assert.equal(runtime, 'javascript');
      assert.equal(isolated, true);
      const result = spawnSync(process.execPath, ['--input-type=commonjs', '-e', program], {
        input: stdin, encoding: 'utf8', timeout: 5000, windowsHide: true,
      });
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return output(result.stdout, result.status);
    };
    assert.equal(await verifyReviewRepository(js.entry, starter, runFixture), false, id);
    assert.equal(await verifyReviewRepository(js.entry, corrected, runFixture), true, id);
  }

  // Local JS/TS test reports are not server evidence. Elapsed time still unlocks coaching.
  assert.equal((await fetch(api + '/review/rev-006/run', { method: 'POST' })).status, 404);
  assert.equal((await fetch(api + '/review/nonexistent-id/run', { method: 'POST' })).status, 404);
  assert.equal((await fetch(api + '/hints/rev-005').then(r => r.json())).allowedHintLevel, 1);
  assert.equal((await fetch(api + '/review/rev-005/run', { method: 'POST' })).status, 404);
  const localReviewScope = { ...base, mode: 'find_bug' as const, problemId: 'rev-005' };
  const firstSeen = Date.parse(db.getAiProblemSession(user.id, 'rev-005')!.firstSeenAt);
  assert.equal((await loadServerFacts(localReviewScope)).allowedHintLevel, 1);
  assert.equal((await loadServerFacts({ ...localReviewScope, nowMs: firstSeen + 300_000 })).allowedHintLevel, 2);
  assert.equal((await loadServerFacts({ ...localReviewScope, nowMs: firstSeen + 600_000 })).allowedHintLevel, 3);

  console.log('Phase 3 studio manifests, diagnosis, hint gates, and review verification tests passed.');
} finally {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  await rm(scratch, { recursive: true, force: true });
}
