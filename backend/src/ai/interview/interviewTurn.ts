import type { CallJson } from "./llm.js";
import { lintInterviewerMessage, formatViolations } from "./realismLint.js";
import { renderPersona } from "./persona.js";
import { TurnSchema, type Action, type InterviewType, type Level, type Persona, type Turn } from "./schemas.js";
import { fill } from "./template.js";
import { applyTurnGuards, type TurnState } from "./turnGuards.js";

export interface TranscriptItem {
  role: "interviewer" | "candidate";
  text: string;
}

export interface TurnInput {
  persona: Persona;
  interviewType: InterviewType;
  level: Level;
  role: string;
  language: string;
  candidateProfile: unknown;
  jobDescription: string;
  companyContext: string;
  plan: unknown;
  memory: unknown;
  state: TurnState;
  mode: "realistic" | "coach";
  transcript: TranscriptItem[];
  /** Text of the next planned question, used only by the safe fallback line. */
  nextQuestionText?: string;
}

export interface TurnResult extends Turn {
  meta: { attempts: number; overridden: boolean; guardReasons: string[]; usedFallback: boolean; lintWarnings: string[] };
}

export function fallbackLine(action: Action, nextQuestionText?: string): string {
  switch (action) {
    case "follow_up":
      return "Can you walk me through that in a bit more detail?";
    case "hint":
      return "Take your time. What would you check first?";
    case "clarify_answer":
      return "Sorry, could you say that again, a bit more briefly?";
    case "answer_candidate":
      return "Sure, go ahead.";
    case "next_question":
      return nextQuestionText ? `Okay. ${nextQuestionText}` : "Okay, let's move on.";
    case "wrap_up":
      return "That's most of what I wanted to cover. Do you have any questions for me?";
    case "end_interview":
      return "That's everything from my side. Thanks for your time.";
  }
}

const MAX_ATTEMPTS = 3;

/**
 * One interviewer turn: ask the model, then enforce the hard rules in code.
 * Wrong action -> re-ask with a REQUIRED ACTION. Unnatural wording -> re-ask with the exact problems.
 * Still failing after three attempts -> use a safe, plain fallback line.
 */
export async function nextInterviewerTurn(call: CallJson, input: TurnInput): Promise<TurnResult> {
  const system = fill("interviewer", {
    persona_name: input.persona.name,
    persona_title: input.persona.title,
    persona_block: renderPersona(input.persona),
    interview_type: input.interviewType,
    level: input.level,
    role: input.role,
    language: input.language,
    candidate_profile: input.candidateProfile,
    job_description: input.jobDescription || "(none provided)",
    company_context: input.companyContext || "(none provided)",
    plan: input.plan,
    memory: input.memory ?? "(no history)",
    state: { ...input.state, mode: input.mode },
  });

  const lastCandidate = [...input.transcript].reverse().find((t) => t.role === "candidate")?.text;
  const previous = input.transcript.filter((t) => t.role === "interviewer").map((t) => t.text);
  const base = JSON.stringify({ transcript: input.transcript, latest_candidate_message: lastCandidate ?? null }, null, 2);

  let requiredAction: Action | null = null;
  let feedback: string[] = [];
  let overridden = false;
  const guardReasons: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const user: string =
      base +
      (requiredAction ? `\n\nREQUIRED ACTION: ${requiredAction}` : "") +
      (feedback.length ? `\n\nFIX THESE PROBLEMS IN "say":\n- ${feedback.join("\n- ")}` : "");
    const turn: Turn = await call({ schema: TurnSchema, system, user, model: "fast", maxTokens: 500, temperature: 0.7 });

    const guard = applyTurnGuards(input.state, turn.action);
    if (guard.action !== turn.action) {
      requiredAction = guard.action;
      overridden = true;
      guardReasons.push(...guard.reasons);
      feedback = [];
      continue;
    }
    if (requiredAction && turn.action !== requiredAction) {
      feedback = [`You must use the action "${requiredAction}".`];
      continue;
    }
    const lint = lintInterviewerMessage(turn.say, { lastCandidateAnswer: lastCandidate, previousInterviewerMessages: previous });
    if (!lint.ok) {
      feedback = formatViolations(lint.violations);
      continue;
    }
    return {
      ...turn,
      meta: { attempts: attempt, overridden, guardReasons, usedFallback: false, lintWarnings: lint.violations.map((v) => v.rule) },
    };
  }

  const action = requiredAction ?? applyTurnGuards(input.state, "follow_up").action;
  return {
    read: { answer_quality: "not_applicable", signals_hit: [], signals_missed: [], candidate_state: "neutral", claim_to_verify: null },
    action,
    probe_type: "none",
    difficulty_next: "same",
    say: fallbackLine(action, input.nextQuestionText),
    meta: { attempts: MAX_ATTEMPTS, overridden, guardReasons, usedFallback: true, lintWarnings: [] },
  };
}
