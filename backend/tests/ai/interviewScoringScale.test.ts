import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildEvaluateAnswerPrompt, buildLiveMockInterviewSystemPrompt } from '../../src/services/ai/mockInterview/prompts.js';
import { MockInterviewStore } from '../../src/services/ai/mockInterview/store.js';
import { AnswerEvaluationSchema, FinalReportSchema } from '../../src/services/ai/mockInterview/schemas.js';
import { buildInterviewerPersonaInstructions, LIVE_TURN_TAKING_INSTRUCTIONS } from '../../src/services/ai/mockInterview/personas.js';

test('live interview formats receive distinct instructions and the requested panel size', () => {
  const setup = { role: 'Product Engineer', level: 'mid', interviewType: 'mixed' } as const;
  const two = buildLiveMockInterviewSystemPrompt({ ...setup, format: 'panel', panelSize: 2 });
  assert.match(two, /Maya \(Hiring manager\), Jordan \(Role specialist\)/);
  assert.doesNotMatch(two, /Sam \(/);
  assert.match(two, /Rotate the lead interviewer in roster order/);
  assert.match(two, /introduce the cast once/i);
  assert.doesNotMatch(two, /At the start of every speaker contribution, say the exact English cue/);
  assert.match(buildLiveMockInterviewSystemPrompt({ ...setup, format: 'panel', panelSize: 3 }), /Sam \(Cross-functional partner\)/);
  assert.match(buildLiveMockInterviewSystemPrompt({ ...setup, format: 'stress' }), /change one constraint at a time/);
  const groupPrompt = buildLiveMockInterviewSystemPrompt({ ...setup, format: 'group_discussion' });
  assert.match(groupPrompt, /both participants offer distinct/);
  assert.match(groupPrompt, /introduce the cast once/i);
  assert.doesNotMatch(groupPrompt, /At the start of every speaker contribution, say the exact English cue/);
  assert.match(buildLiveMockInterviewSystemPrompt({ ...setup, interviewType: 'hr' }), /recruiter running an HR screen/);
});

test('live interviewer archetypes stay respectful, question-led, and separate from format rules', () => {
  const setup = { role: 'Software Engineer', level: 'mid', interviewType: 'technical' } as const;
  const skeptical = buildLiveMockInterviewSystemPrompt({ ...setup, personaId: 'skeptical_staff_engineer' });
  assert.match(skeptical, /Probe each distinct technical or design choice/);
  assert.match(skeptical, /Do not name an alternative/);
  assert.match(skeptical, /or give hints/);

  const rushed = buildLiveMockInterviewSystemPrompt({ ...setup, personaId: 'rushed_hiring_manager' });
  assert.match(rushed, /first natural pause in each answer/);
  assert.match(rushed, /Never speak over the candidate or ask them to invent metrics/);

  const pokerFace = buildLiveMockInterviewSystemPrompt({ ...setup, personaId: 'poker_face' });
  assert.match(pokerFace, /minimal positive reinforcement/);
  assert.match(pokerFace, /do not use silence, ambiguity, sarcasm, or hostility/);

  const panel = buildLiveMockInterviewSystemPrompt({ ...setup, format: 'panel', panelSize: 2 });
  assert.doesNotMatch(panel, /Selected interviewer archetype/);
  assert.match(panel, /Rotate the lead interviewer in roster order/);
  assert.match(LIVE_TURN_TAKING_INSTRUCTIONS, /exceeds 90 seconds/);
  assert.match(LIVE_TURN_TAKING_INSTRUCTIONS, /at most one off-topic redirect per answer/);
  assert.equal(buildInterviewerPersonaInstructions('standard'), '');
});

test('interview score schemas and prompts use a ten-point scale', () => {
  const answer = {
    scores: { relevance: 10, structure: 9, specificity: 8, clarity: 7 },
    strengths: ['Clear reasoning'],
    gaps: [],
    evidence_quotes: ['I tested the change with 20 users.'],
    improved_answer: 'I tested the change with 20 users and summarized the results.',
  };
  assert.equal(AnswerEvaluationSchema.parse(answer).scores.relevance, 10);
  assert.throws(() => AnswerEvaluationSchema.parse({ ...answer, scores: { ...answer.scores, clarity: 11 } }));
  assert.equal(AnswerEvaluationSchema.parse({
    ...answer,
    scores: { ...answer.scores, clarity: null },
    evidence_quotes: [],
  }).scores.clarity, null);

  const finalReport = {
    overall_score: 10,
    hire_signal: 'strong_hire' as const,
    summary: 'A clear and evidence-backed interview performance.',
    top_strengths: ['Clear reasoning'],
    top_improvements: ['Add more detail'],
    practice_next: 'Practice a system design scenario.',
  };
  assert.equal(FinalReportSchema.parse(finalReport).overall_score, 10);
  assert.equal(FinalReportSchema.parse({
    ...finalReport,
    overall_score: null,
    hire_signal: null,
    evidence_status: 'insufficient_evidence',
  }).evidence_status, 'insufficient_evidence');
  assert.equal(FinalReportSchema.parse({ ...finalReport, overall_score: 0 }).overall_score, 0);
  assert.throws(() => FinalReportSchema.parse({ ...finalReport, overall_score: 10.1 }));

  const answerPrompt = buildEvaluateAnswerPrompt({
    role: 'Software Engineer',
    level: 'mid',
    questionText: 'How did you improve reliability?',
    whatGoodLooksLike: 'Clear ownership and evidence',
    qaTranscript: 'I added retries and monitored the error rate.',
  });
  assert.match(answerPrompt.system, /integer 1-10/);
});

test('legacy five-point reports are returned on a ten-point scale without modifying stored values', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'mock-interview-score-scale-'));
  const filePath = path.join(tempDir, 'store.json');
  await writeFile(filePath, JSON.stringify({
    resumes: [],
    sessions: [{ id: 'session-1', userId: 'user-1' }],
    messages: [],
    evaluations: [{
      id: 'evaluation-1',
      sessionId: 'session-1',
      questionIndex: 0,
      evaluation: {
        scores: { relevance: 4, structure: 3, specificity: 5, clarity: 2 },
        improved_answer: "An unverified historical sample.",
      },
    }],
    reports: [{
      id: 'report-1',
      sessionId: 'session-1',
      userId: 'user-1',
      overall: { overall_score: 4.2, hire_signal: 'no_hire', top_strengths: ['Unverified historical claim'] },
      totalCostMicroUsd: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      questionCount: 1,
      userFeedback: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
    dailyUsage: {},
  }));

  try {
    const store = new MockInterviewStore(filePath);
    const firstRead = await store.getReport('user-1', 'session-1');
    const secondRead = await store.getReport('user-1', 'session-1');
    assert.ok(firstRead);
    assert.ok(secondRead);
    assert.equal(firstRead.report.scoreScale, 10);
    assert.equal(firstRead.report.overall.overall_score, 8.4);
    assert.equal(firstRead.report.overall.hire_signal, 'hire');
    assert.deepEqual(firstRead.report.overall.top_strengths, []);
    assert.equal(firstRead.evaluations[0].evaluation.improved_answer, null);
    assert.deepEqual(firstRead.evaluations[0].evaluation.scores, {
      relevance: 8,
      structure: 6,
      specificity: 10,
      clarity: 4,
    });
    assert.equal(secondRead.report.overall.overall_score, 8.4);
    assert.equal(secondRead.evaluations[0].evaluation.scores.relevance, 8);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
