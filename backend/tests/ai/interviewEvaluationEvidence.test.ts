import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRouter } from '../../src/services/ai/providers/router.js';
import { buildReport } from '../../src/services/ai/mockInterview/buildReport.js';
import { evaluateAnswerWithGemini } from '../../src/services/ai/mockInterview/evaluateAnswer.js';

function fixtureRouter(respond: (system: string) => string, onCall?: (system: string) => void): ModelRouter {
  return new ModelRouter({
    gemini: {
      name: 'gemini',
      isConfigured: () => true,
      async generate(params) {
        onCall?.(params.systemStaticPrefix);
        return {
          text: respond(params.systemStaticPrefix),
          provider: 'gemini',
          model: 'interview-evidence-fixture',
          tier: params.tier,
          inputTokens: 100,
          cachedInputTokens: 0,
          outputTokens: 20,
          reasoningTokens: 0,
          costMicroUsd: 5,
        };
      },
    },
  });
}

const baseEvaluation = {
  scores: { relevance: 8, structure: 7, specificity: 9, clarity: 8 },
  strengths: ['Explained the comparison.'],
  gaps: ['Could add an edge case.'],
  evidence_quotes: ['unverified quote is ignored'],
  score_evidence: {
    relevance: { turn: 2, quote: 'I compared the options' },
    structure: { turn: 1, quote: 'Tell me about the approach' },
    specificity: { turn: 2, quote: 'cut retries by half' },
    clarity: { turn: 2, quote: 'quote that is not in the answer' },
  },
  improved_answer: 'I compared the options and chose the queue to cut retries by half.',
};

const turns = [
  { id: 'question-1', role: 'interviewer' as const, content: 'Tell me about the approach you chose.' },
  { id: 'answer-1', role: 'candidate' as const, content: 'I compared the options, then chose the queue to cut retries by half.' },
];

test('answer scores survive only exact candidate quotes and get one citation repair', async () => {
  const calls: string[] = [];
  const router = fixtureRouter(system => system.includes('repair missing transcript citations')
    ? JSON.stringify({ evidence: [
        { dimension: 'structure', turn: 2, quote: 'then chose the queue' },
        { dimension: 'clarity', turn: 2, quote: 'to cut retries by half.' },
      ] })
    : JSON.stringify(baseEvaluation), system => calls.push(system));

  const result = await evaluateAnswerWithGemini({
    role: 'Software Engineer',
    level: 'mid',
    questionText: 'Tell me about the approach you chose.',
    whatGoodLooksLike: 'Grounded reasoning.',
    turns,
  }, router);

  assert.equal(calls.length, 3);
  assert.deepEqual(result.evaluation.scores, { relevance: 8, structure: 7, specificity: 9, clarity: 8 });
  assert.equal(result.evaluation.evidence_quotes.length, 4);
  for (const evidence of Object.values(result.evaluation.scoreEvidence ?? {}).flat()) {
    assert.equal(evidence.messageId, 'answer-1');
    assert.equal(evidence.kind, 'quote');
    assert.ok(turns[1].content.slice(evidence.start, evidence.end));
  }
  assert.equal(result.metrics.costMicroUsd, 15);
});

test('a failed evidence repair withholds the unsupported dimension and quote', async () => {
  const router = fixtureRouter(system => system.includes('repair missing transcript citations')
    ? JSON.stringify({ evidence: [{ dimension: 'structure', turn: 1, quote: 'Tell me about the approach' }] })
    : JSON.stringify(baseEvaluation));

  const result = await evaluateAnswerWithGemini({
    role: 'Software Engineer',
    level: 'mid',
    questionText: 'Tell me about the approach you chose.',
    whatGoodLooksLike: 'Grounded reasoning.',
    turns,
  }, router);

  assert.equal(result.evaluation.scores.structure, null);
  assert.deepEqual(result.evaluation.strengths, []);
  assert.deepEqual(result.evaluation.gaps, []);
  assert.equal(result.evaluation.improved_answer, null);
  assert.deepEqual(result.evaluation.scoreEvidence?.structure, []);
  assert.ok(!result.evaluation.evidence_quotes.includes('Tell me about the approach'));
});

test('overall score uses verified values and requires three distinct dimensions', () => {
  const sufficient = buildReport({
    evaluationsSummary: [
      { scores: { relevance: 8, structure: null, specificity: 6, clarity: null }, strengths: ['Clear'], gaps: [] },
      { scores: { relevance: 10, structure: 8, specificity: null, clarity: null }, strengths: ['Grounded'], gaps: [] },
    ],
  });
  assert.equal(sufficient.evidence_status, 'ready');
  assert.equal(sufficient.overall_score, 8);
  assert.equal(sufficient.hire_signal, 'hire');
  assert.deepEqual(sufficient.top_strengths, ['Clear', 'Grounded']);
  assert.deepEqual(sufficient.top_improvements, []);

  const insufficient = buildReport({
    evaluationsSummary: [
      { scores: { relevance: 8, structure: 7, specificity: null, clarity: null }, strengths: ['Clear'], gaps: [] },
      { scores: { relevance: 6, structure: 8, specificity: null, clarity: null }, strengths: ['Grounded'], gaps: [] },
    ],
  });
  assert.equal(insufficient.evidence_status, 'insufficient_evidence');
  assert.equal(insufficient.overall_score, null);
  assert.equal(insufficient.hire_signal, null);
});

test('only coaching approved with exact source evidence reaches the evaluation', async () => {
  const router = fixtureRouter(system => system.startsWith('Verify coaching')
    ? JSON.stringify({ supported: [
      { item: 0, evidence: [{ source: 'candidate', turn: 2, quote: 'I compared the options' }] },
      { item: 1, evidence: [{ source: 'candidate', turn: 1, quote: 'Tell me about the approach' }] },
      { item: 2, evidence: [{ source: 'resume', quote: 'cut retries by 90%' }] },
    ] })
    : JSON.stringify(baseEvaluation));

  const { evaluation } = await evaluateAnswerWithGemini({
    role: 'Software Engineer',
    level: 'mid',
    questionText: 'Tell me about the approach you chose.',
    whatGoodLooksLike: 'Grounded reasoning.',
    turns,
  }, router);
  assert.deepEqual(evaluation.strengths, ['Explained the comparison.']);
  assert.deepEqual(evaluation.gaps, []);
  assert.equal(evaluation.improved_answer, null);
});

test('the radar and private note require evidence without changing the existing rubric', async () => {
  const interviewerNote = 'The answer gives a concrete retry outcome.';
  const router = fixtureRouter(system => system.startsWith('Verify coaching')
    ? JSON.stringify({ supported: [{ item: 3, evidence: [{ source: 'candidate', turn: 2, quote: 'cut retries by half' }] }] })
    : system.includes('repair missing transcript citations') ? '{"evidence":[]}'
    : JSON.stringify({
      ...baseEvaluation,
      interviewer_note: interviewerNote,
      practice_skills: {
        correctness: { score: 9, evidence: { turn: 1, quote: 'Tell me about the approach' } },
        depth: { score: 7, evidence: { turn: 2, quote: 'I compared the options' } },
      },
    }));
  const { evaluation } = await evaluateAnswerWithGemini({
    role: 'Software Engineer',
    level: 'mid',
    questionText: 'Tell me about the approach you chose.',
    whatGoodLooksLike: 'Grounded reasoning.',
    turns,
  }, router);
  assert.deepEqual(evaluation.practiceSkills, { correctness: null, depth: 7 });
  assert.equal(evaluation.interviewerNote, interviewerNote);
  assert.deepEqual(evaluation.scores, { relevance: 8, structure: null, specificity: 9, clarity: null });
});
