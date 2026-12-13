import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../../src/config.js';
import { defaultModelRouter } from '../../src/services/ai/providers/router.js';
import { evaluateAnswerWithGemini } from '../../src/services/ai/mockInterview/evaluateAnswer.js';
import { ParsedResumeSchema } from '../../src/services/ai/mockInterview/schemas.js';
import { judgeInterviewerTurnsWithLlm } from './interviewEvaluationHarness.js';
import { interviewGoldenAnswers, interviewerTurnGoldenCases } from './interviewGoldenSet.js';
import { generateInterviewSession, generatedSessionFixtures, judgeGeneratedSession } from './generatedInterviewSessions.js';

const tolerance = 1;
const judgeOnly = process.argv.includes('--judge-only');
const sessionsOnly = process.argv.includes('--sessions-only');
const delayMs = Math.max(0, Number.parseInt(process.env.INTERVIEW_EVAL_DELAY_MS || '5000', 10) || 0);

async function paceProviderCalls(): Promise<void> {
  if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
}

async function main() {
  if (judgeOnly && sessionsOnly) throw new Error('Choose either --judge-only or --sessions-only.');
  if (sessionsOnly && !config.ai.geminiApiKey) throw new Error('Set GEMINI_API_KEY to generate interview sessions.');
  if (!defaultModelRouter.hasAnyConfiguredProvider()) {
    throw new Error('Set GEMINI_API_KEY or ANTHROPIC_API_KEY before running the live interview evaluation.');
  }

  const answerResults = [];
  let answerProviderError: string | null = null;
  for (const item of judgeOnly || sessionsOnly ? [] : interviewGoldenAnswers) {
    let evaluationResult;
    try {
      evaluationResult = await evaluateAnswerWithGemini({
        role: item.role,
        level: item.level,
        questionText: item.question,
        whatGoodLooksLike: item.whatGoodLooksLike,
        turns: [
          { id: `${item.id}-question`, role: 'interviewer', content: item.question },
          { id: `${item.id}-answer`, role: 'candidate', content: item.answer },
        ],
        parsedResume: item.resume ? ParsedResumeSchema.parse(item.resume) : null,
      }, defaultModelRouter);
    } catch {
      answerProviderError = `Answer evaluation stopped at ${item.id}; the configured provider failed or was rate limited.`;
      break;
    }
    const { evaluation, metrics } = evaluationResult;
    const dimensions = Object.keys(item.expectedScores) as Array<keyof typeof item.expectedScores>;
    const differences = Object.fromEntries(dimensions.map(dimension => [
      dimension,
      evaluation.scores[dimension] === null ? null : Math.abs(evaluation.scores[dimension]! - item.expectedScores[dimension]),
    ]));
    const passed = dimensions.every(dimension => differences[dimension] !== null && differences[dimension]! <= tolerance);
    answerResults.push({
      id: item.id,
      expectedScores: item.expectedScores,
      actualScores: evaluation.scores,
      differences,
      citationsPresent: dimensions.every(dimension => (evaluation.scoreEvidence?.[dimension]?.length ?? 0) > 0),
      citedEvidence: Object.fromEntries(Object.entries(evaluation.scoreEvidence ?? {}).map(([dimension, evidence]) => [
        dimension,
        evidence.map(citation => ({ quote: item.answer.slice(citation.start, citation.end) })),
      ])),
      passed,
      model: metrics.model,
      provider: metrics.provider,
    });
    await paceProviderCalls();
  }

  const judgeResults = [];
  let judgeProviderError: string | null = null;
  for (const item of sessionsOnly ? [] : interviewerTurnGoldenCases) {
    try {
      const result = await judgeInterviewerTurnsWithLlm({
        resume: item.resume,
        previousInterviewerTurns: item.previous,
        interviewerTurns: [item.turn],
      }, defaultModelRouter);
      const actual = result.turns[0];
      const passed = actual.realistic === item.expected.realistic
        && actual.repetitive === item.expected.repetitive
        && actual.referencesResume === item.expected.referencesResume;
      judgeResults.push({
        id: item.id,
        expected: item.expected,
        actual: {
          realistic: actual.realistic,
          repetitive: actual.repetitive,
          referencesResume: actual.referencesResume,
          rationale: actual.rationale,
        },
        passed,
        model: result.metrics.model,
        provider: result.metrics.provider,
      });
      await paceProviderCalls();
    } catch {
      judgeProviderError = `Interviewer judge stopped at ${item.id}; the configured provider failed or was rate limited.`;
      break;
    }
  }

  const sessionSkipReason = judgeOnly ? 'Judge-only mode.' : config.ai.geminiApiKey ? null : 'Gemini Live requires GEMINI_API_KEY.';
  const sessionCases = sessionSkipReason ? [] : generatedSessionFixtures;
  const sessionResults = [];
  const sessionProviderErrors = [];
  for (const item of sessionCases) {
    let generated: Awaited<ReturnType<typeof generateInterviewSession>> | undefined;
    try {
      generated = await generateInterviewSession(item, defaultModelRouter, paceProviderCalls);
      await paceProviderCalls();
      const judgment = await judgeGeneratedSession(generated.context, generated.transcript, defaultModelRouter);
      sessionResults.push({ id: item.id, ...generated, ...judgment });
    } catch (error) {
      const stage = generated ? 'judging' : 'generation';
      const detail = error instanceof Error && /^(Gemini Live (setup timed out|disconnected)\.|No completed interviewer transcript for turn [1-9][0-9]*\.|Invalid generated session judge coverage\.)$/.test(error.message)
        ? ` ${error.message}` : '';
      sessionProviderErrors.push(`Generated session ${item.id} failed during ${stage}.${detail}`);
      sessionResults.push({ id: item.id, ...generated, failedStage: stage, passed: false });
    }
    await paceProviderCalls();
  }

  const providerErrors = [answerProviderError, judgeProviderError, ...sessionProviderErrors].filter(Boolean);
  const output = {
    live: true,
    mode: judgeOnly ? 'judge-only' : sessionsOnly ? 'sessions-only' : 'full',
    tolerance,
    status: providerErrors.length ? 'incomplete' : 'complete',
    providerErrors,
    answerCount: judgeOnly || sessionsOnly ? 0 : interviewGoldenAnswers.length,
    completedAnswerCount: answerResults.length,
    answerPassCount: answerResults.filter(item => item.passed && item.citationsPresent).length,
    judgeCaseCount: sessionsOnly ? 0 : interviewerTurnGoldenCases.length,
    completedJudgeCaseCount: judgeResults.length,
    judgePassCount: judgeResults.filter(item => item.passed).length,
    answerResults,
    judgeResults,
    sessionCount: sessionCases.length,
    completedSessionCount: sessionResults.length - sessionProviderErrors.length,
    sessionPassCount: sessionResults.filter(item => item.passed).length,
    sessionSkipReason,
    sessionResults,
    fingerprints: Object.fromEntries(await Promise.all([
      'services/ai/mockInterview/prompts.ts',
      'services/ai/mockInterview/personas.ts',
      'services/ai/mockInterview/formats.ts',
      'services/ai/mockInterview/evaluateAnswer.ts',
      'services/ai/mockInterview/liveGuide.ts',
      'services/ai/mockInterview/questionBank.ts',
      'services/ai/liveProvider.ts',
      'services/ai/providers/router.ts',
      'services/ai/providers/geminiProvider.ts',
      'services/ai/providers/groqProvider.ts',
      'config.ts',
    ].map(async path => {
      const source = await readFile(new URL('../../src/' + path, import.meta.url));
      return [path, createHash('sha256').update(source).digest('hex')];
    }))),
    completedAt: new Date().toISOString(),
  };
  const reportName = judgeOnly ? 'interview-judge-live-eval.json'
    : sessionsOnly ? 'interview-sessions-live-eval.json' : 'interview-live-eval.json';
  const reportUrl = new URL(`./reports/${reportName}`, import.meta.url);
  await mkdir(dirname(fileURLToPath(reportUrl)), { recursive: true });
  await writeFile(reportUrl, JSON.stringify(output, null, 2) + '\n');
  console.log(`Interview live eval: ${output.answerPassCount}/${output.answerCount} answers, ${output.judgePassCount}/${output.judgeCaseCount} fixed judge cases, ${output.sessionPassCount}/${output.sessionCount} generated sessions passed (${output.status}). Report: tests/ai/reports/${reportName}`);
  if (sessionSkipReason) console.log(`Generated sessions skipped. ${sessionSkipReason}`);
  for (const error of sessionProviderErrors) console.error(error);
  if (output.status !== 'complete' || output.completedAnswerCount !== output.answerCount
    || output.completedJudgeCaseCount !== output.judgeCaseCount
    || output.answerPassCount !== output.answerCount || output.judgePassCount !== output.judgeCaseCount
    || output.sessionPassCount !== output.sessionCount) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Interview live evaluation failed.');
  process.exitCode = 1;
});
