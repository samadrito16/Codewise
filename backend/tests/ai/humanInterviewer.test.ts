import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLiveMockInterviewSystemPrompt } from '../../src/services/ai/mockInterview/prompts.js';
import type { LiveMockInterviewGuide } from '../../src/services/ai/mockInterview/liveGuide.js';

const guide: LiveMockInterviewGuide = {
  sourceClaims: [{ id: 'resume.skill.1', source: 'resume', fact: 'Listed skill: Redis' }],
  questions: [
    {
      phase: 'resume_deep_dive', question: 'Walk me through your experience with this tool.',
      objective: 'Verify practical experience behind an explicit resume skill.',
      strongSignals: ['Explains a concrete use', 'Describes a trade-off or failure'],
      clarifyProbe: 'What did you use it for in that situation?',
      deepenProbe: 'What became difficult as the use case changed?', claimRefs: ['resume.skill.1'], maxFollowups: 2,
    },
    {
      phase: 'technical_depth', question: 'How do you validate a technical change?',
      objective: 'Understand evidence and follow-through.',
      strongSignals: ['Names observable evidence'], clarifyProbe: 'What would you check first?',
      deepenProbe: 'What would make you revisit the change?', claimRefs: [], maxFollowups: 1,
    },
    {
      phase: 'behavioral_ownership', question: 'Tell me about a decision you owned.',
      objective: 'Understand ownership and judgment.',
      strongSignals: ['Explains the decision criterion'], clarifyProbe: 'What was your role?',
      deepenProbe: 'What risk did you accept?', claimRefs: [], maxFollowups: 1,
    },
    {
      phase: 'warmup', question: 'What connects your experience to the role?',
      objective: 'Understand the candidate’s role framing.',
      strongSignals: ['Gives a relevant example'], clarifyProbe: 'Can you give one example?',
      deepenProbe: 'What would you want to take on next?', claimRefs: [], maxFollowups: 1,
    },
  ],
};

test('live prompt keeps the private agenda hidden and adapts probes to answer evidence', () => {
  const prompt = buildLiveMockInterviewSystemPrompt({
    role: 'Backend Engineer', level: 'mid', interviewType: 'technical',
    interviewGuide: guide, personaId: 'skeptical_staff_engineer',
  });
  assert.match(prompt, /<interview_guide id=/);
  assert.match(prompt, /strongSignals/);
  assert.match(prompt, /Never disclose bank IDs, provenance, objectives, answer signals, private context, or claim IDs/);
  assert.match(prompt, /Do not add main questions outside the guide/);
  assert.match(prompt, /clarifyProbe/);
  assert.match(prompt, /deepenProbe/);
  assert.match(prompt, /without increasing the difficulty beyond the selected level/);
  assert.match(prompt, /respect maxFollowups/);
  assert.match(prompt, /Do not infer answer quality from accent, confidence, speaking rate, or hesitation/);
  assert.match(prompt, /Do not say “Great answer”/);
  assert.match(prompt, /under 25 words/);
  assert.match(prompt, /repeat the candidate's answer back/);
  assert.match(prompt, /bullet lists, or deliver long speeches/);
  assert.match(prompt, /Answer a reasonable clarification question briefly/);
  assert.match(prompt, /at most one off-topic redirect per answer/);
  assert.match(prompt, /Do not name an alternative/);
});

test('mock closing invitation varies between sessions and preserves panel and group language', () => {
  const closingQuestions = new Set(Array.from({ length: 40 }, () => {
    const prompt = buildLiveMockInterviewSystemPrompt({ role: 'Product Engineer', level: 'mid', interviewType: 'mixed' });
    const match = prompt.match(/At the natural end of the mock interview, ask this session's closing question once, then thank the candidate: “(.+?)” Do not use/);
    assert.ok(match?.[1]);
    return match[1];
  }));
  assert.ok(closingQuestions.size > 1);

  const panel = buildLiveMockInterviewSystemPrompt({
    role: 'Product Engineer', level: 'mid', interviewType: 'mixed', format: 'panel', panelSize: 2,
  });
  assert.match(panel, /ask the panel|questions can we answer for you as a panel|ask us before we finish/);
  assert.match(panel, /Rotate the lead interviewer in roster order/);
  assert.match(panel, /introduce the cast once/i);
  assert.doesNotMatch(panel, /At the start of every speaker contribution, say the exact English cue/);
  const group = buildLiveMockInterviewSystemPrompt({
    role: 'Product Engineer', level: 'mid', interviewType: 'mixed', format: 'group_discussion',
  });
  assert.match(group, /ask us or add to the discussion|ask the group|know before we close the discussion/);
  assert.match(group, /both participants offer distinct/);
  assert.match(group, /introduce the cast once/i);
  assert.doesNotMatch(group, /At the start of every speaker contribution, say the exact English cue/);
});

test('live interviewer protects explicit thinking requests and natural interruptions', () => {
  const prompt = buildLiveMockInterviewSystemPrompt({ role: 'Software Engineer', level: 'junior', interviewType: 'technical' });
  assert.match(prompt, /Let the candidate finish each utterance/);
  assert.match(prompt, /say “let me think,” ask for a moment/);
  assert.match(prompt, /Do not count that request as an answer, score it, or advance/);
  assert.match(prompt, /yield promptly/);
  assert.match(prompt, /90 seconds/);
  assert.match(prompt, /next natural pause/);
});
