import type { CallJson } from "./llm.js";
import { auditEvaluation, scrubUnverified, type AuditIssue } from "./evalGuards.js";
import { bandFor, meanScore, overallScore } from "./scoring.js";
import { EvaluationSchema, type Evaluation, type InterviewType, type Level } from "./schemas.js";
import { fill, readRubric } from "./template.js";

export interface EvalInput {
  interviewType: InterviewType;
  level: Level;
  question: string;
  intent: string;
  signalsGood: string[];
  redFlags: string[];
  /** Facts from the resume the improved answer is allowed to use. */
  candidateFacts: string[];
  /** Everything the candidate said for this question, including replies to follow-ups. */
  thread: string;
  hintLevel: 0 | 1 | 2 | 3;
}

export interface EvalResult {
  evaluation: Evaluation;
  mean: number;
  overall: number;
  band: string;
  quality: { repaired: boolean; remainingIssues: AuditIssue[] };
}

export async function evaluateAnswer(call: CallJson, input: EvalInput): Promise<EvalResult> {
  const system = fill("evaluator", { interview_type: input.interviewType, level: input.level, rubric: readRubric() });
  const user = JSON.stringify(
    {
      question: input.question,
      intent: input.intent,
      signals_good: input.signalsGood,
      red_flags: input.redFlags,
      candidate_resume_facts: input.candidateFacts,
      hint_level: input.hintLevel,
      candidate_answer: input.thread,
    },
    null,
    2,
  );

  let evaluation = await call({ schema: EvaluationSchema, system, user, model: "strong", maxTokens: 2500, temperature: 0 });
  let issues = auditEvaluation(evaluation, input.thread, input.candidateFacts);
  let repaired = false;

  if (issues.length > 0) {
    repaired = true;
    const fix = `${user}\n\nYour previous JSON had these problems. Return the complete corrected JSON.\n- ${issues.map((i) => i.detail).join("\n- ")}`;
    evaluation = await call({ schema: EvaluationSchema, system, user: fix, model: "strong", maxTokens: 2500, temperature: 0 });
    issues = auditEvaluation(evaluation, input.thread, input.candidateFacts);
  }

  evaluation = scrubUnverified(evaluation, input.thread);
  return {
    evaluation,
    mean: meanScore(evaluation.dimensions),
    overall: overallScore(evaluation.dimensions, input.interviewType, evaluation.flags),
    band: bandFor(overallScore(evaluation.dimensions, input.interviewType, evaluation.flags)),
    quality: { repaired, remainingIssues: issues },
  };
}
