import './support.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { LiveServerMessage } from '@google/genai';
import { buildEvaluateAnswerPrompt, buildLiveMockInterviewSystemPrompt } from '../../src/services/ai/mockInterview/prompts.js';
import type { GenerateParams, GenerateResult } from '../../src/services/ai/providers/types.js';
import { ModelRouter } from '../../src/services/ai/providers/router.js';
import { ParsedResumeSchema } from '../../src/services/ai/mockInterview/schemas.js';
import { judgeInterviewerTurnsWithLlm } from './interviewEvaluationHarness.js';
import { interviewGoldenAnswers, interviewerTurnGoldenCases } from './interviewGoldenSet.js';
import { writeReport } from './support.js';
import { generateInterviewSession, generatedSessionFixtures, judgeGeneratedSession } from './generatedInterviewSessions.js';

test('the fixed interview score corpus contains 30–50 reviewer-authored answers', async () => {
  assert.ok(interviewGoldenAnswers.length >= 30 && interviewGoldenAnswers.length <= 50);
  assert.equal(interviewGoldenAnswers.length, 50);
  assert.equal(new Set(interviewGoldenAnswers.map(item => item.id)).size, interviewGoldenAnswers.length);
  for (const item of interviewGoldenAnswers) {
    for (const [dimension, score] of Object.entries(item.expectedScores)) {
      assert.ok(Number.isInteger(score) && score >= 1 && score <= 10, `${item.id}.${dimension}`);
    }
    assert.ok(item.answer.length >= 24, item.id);
    if (item.resume) ParsedResumeSchema.parse(item.resume);
    const prompt = buildEvaluateAnswerPrompt({
      role: item.role,
      level: item.level,
      questionText: item.question,
      whatGoodLooksLike: item.whatGoodLooksLike,
      qaTranscript: `[1] interviewer: ${item.question}\n[2] candidate: ${item.answer}`,
      parsedResume: item.resume ? ParsedResumeSchema.parse(item.resume) : null,
    });
    assert.match(prompt.system, /Score the candidate's answer across 4 dimensions/);
    assert.match(prompt.system, /Score every dimension independently/);
    assert.match(prompt.system, /If an answer clearly addresses the core ask but is incomplete, relevance is usually 5-7/);
    assert.match(prompt.system, /clear short answers usually score 6-8 for clarity/);
    assert.match(prompt.system, /For a low score, cite the candidate's vague, incomplete, or off-topic wording/);
    assert.match(prompt.system, /Do not reward answer length/);
    assert.match(prompt.system, /Every non-null score MUST cite one short, exact candidate quote/);
    assert.ok(prompt.user.includes(item.answer), item.id);
  }
});
test('live interviewer prompt retains the three judge targets and avoids stock repetition', async () => {
  const prompt = buildLiveMockInterviewSystemPrompt({
    role: 'Backend Engineer', level: 'mid', interviewType: 'mixed',
    parsedResume: ParsedResumeSchema.parse({ summary: 'Backend engineer', skills: ['Redis'] }),
  });
  assert.match(prompt, /resume/);
  assert.match(prompt, /Do not say “Great answer” or other stock praise after every turn/);
  assert.match(prompt, /Ask one question at a time/);
  const trackedFiles = [
    'services/ai/mockInterview/prompts.ts',
    'services/ai/mockInterview/personas.ts',
    'services/ai/mockInterview/formats.ts',
    'services/ai/mockInterview/evaluateAnswer.ts',
    'services/ai/mockInterview/liveGuide.ts',
    'services/ai/providers/router.ts',
    'services/ai/providers/geminiProvider.ts',
    'services/ai/providers/groqProvider.ts',
    'config.ts',
  ];
  const fingerprints = Object.fromEntries(await Promise.all(trackedFiles.map(async path => {
    const source = await readFile(new URL('../../src/' + path, import.meta.url));
    return [path, createHash('sha256').update(source).digest('hex')];
  })));
  await writeReport('interview-corpus', {
    offline: true,
    fixedAnswerCount: interviewGoldenAnswers.length,
    judgeCaseCount: interviewerTurnGoldenCases.length,
    checks: ['golden schema and prompt coverage', 'answer scoring calibration contract', 'interviewer quality prompt contract'],
    fingerprints,
  });
});

test('interviewer LLM judge compares prior turns and checks resume grounding', async () => {
  const sent: GenerateParams[] = [];
  const router = new ModelRouter({ gemini: {
    name: 'gemini',
    isConfigured: () => true,
    async generate(params): Promise<GenerateResult> {
      sent.push(params);
      return {
        text: JSON.stringify({ turns: [{ turnIndex: 0, realistic: true, repetitive: false, referencesResume: true, rationale: 'Specific, natural follow-up.' }] }),
        provider: 'gemini', model: 'offline-fixture', tier: params.tier,
        inputTokens: 120, cachedInputTokens: 0, outputTokens: 35, reasoningTokens: 0, costMicroUsd: 0,
      };
    },
  } });
  const result = await judgeInterviewerTurnsWithLlm({
    resume: 'Built a React checkout flow and improved keyboard accessibility.',
    previousInterviewerTurns: ['What did you build on that project?'],
    candidateAnswer: 'I added accessible labels and tested with a keyboard.',
    interviewerTurns: ['You mentioned the checkout flow. What change made the keyboard path easier to complete?'],
  }, router);
  assert.equal(result.turns[0].realistic, true);
  assert.equal(result.turns[0].repetitive, false);
  assert.equal(result.turns[0].referencesResume, true);
  assert.match(sent[0].systemStaticPrefix, /Does this sound like a real interviewer/);
  assert.match(sent[0].systemStaticPrefix, /Is it repetitive/);
  assert.match(sent[0].systemStaticPrefix, /Does it reference the resume/);
  assert.match(sent[0].systemStaticPrefix, /invented candidate-specific employer, project, result, or metric/);
  assert.match(sent[0].systemStaticPrefix, /repeats stock praise such as/);
  assert.match(sent[0].systemStaticPrefix, /same stock phrase appears in at least two previous turns/);
  assert.match(sent[0].systemStaticPrefix, /Treat the three checks independently/);
  assert.match(sent[0].dynamicMessages[0].content, /<resume id=/);
  assert.match(sent[0].dynamicMessages[0].content, /<interview_turns id=/);
  assert.match(sent[0].dynamicMessages[0].content, /What did you build on that project/);
});

test('generated interview evaluation carries candidate answers through one live session and judges the transcript', async () => {
  const item = generatedSessionFixtures[0];
  const replies = [
    'What backend work have you done?',
    'What made the Redis worker process the same status after a restart?',
    'What backend work have you done!',
    'How did you check whether a crash could lose a status update?',
  ];
  let replyIndex = 0;
  let closed = false;
  const inputs: string[] = [];
  const generated = await generateInterviewSession(item, new ModelRouter({}), async () => {}, async params => {
    assert.match(JSON.stringify(params.config?.systemInstruction), /Parcel Queue/);
    const emitReply = () => {
      const text = replies[replyIndex++];
      params.callbacks.onmessage(Object.assign(new LiveServerMessage(), {
        serverContent: { outputTranscription: { text: text.slice(0, 12) } },
      }));
      params.callbacks.onmessage(Object.assign(new LiveServerMessage(), {
        serverContent: { turnComplete: true, outputTranscription: { text: text.slice(12) } },
      }));
    };
    return {
      sendClientContent(message) {
        assert.equal(message.turnComplete, true);
        emitReply();
      },
      sendRealtimeInput(message) {
        inputs.push(message.text ?? '');
        emitReply();
      },
      close() { closed = true; },
    };
  });
  assert.ok(closed);
  assert.deepEqual(inputs, [...item.answers]);
  assert.deepEqual(generated.transcript.map(turn => turn.interviewer), replies);
  const router = new ModelRouter({ gemini: {
    name: 'gemini',
    isConfigured: () => true,
    async generate(params): Promise<GenerateResult> {
      for (const answer of item.answers) assert.ok(params.dynamicMessages[0].content.includes(answer));
      return {
        text: JSON.stringify({ turns: replies.map((_, turnIndex) => ({
          turnIndex, grounded: true, relevant: true, repetitive: false, quality: true,
          answerAwareFollowUp: turnIndex === 1, rationale: 'Offline verdict.',
        })) }),
        provider: 'gemini', model: 'offline-fixture', tier: params.tier,
        inputTokens: 120, cachedInputTokens: 0, outputTokens: 35, reasoningTokens: 0, costMicroUsd: 0,
      };
    },
  } });
  const judgment = await judgeGeneratedSession(generated.context, generated.transcript, router);
  assert.equal(judgment.answerAwareFollowUpCount, 1);
  assert.equal(judgment.turns[2].exactRepeat, true);
  assert.equal(judgment.passed, false);
  const withoutRepeat = generated.transcript.map((turn, index) => index === 2
    ? { ...turn, interviewer: 'What happened when the status update failed?' }
    : turn);
  assert.equal((await judgeGeneratedSession(generated.context, withoutRepeat, router)).passed, true);
});
