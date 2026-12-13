/**
 * Rules the model must not be trusted to follow on its own.
 * The prompt asks for them; this file guarantees them.
 */
import type { Action, AnswerQuality } from "./schemas.js";

export interface TurnState {
  questionIndex: number; // 0-based index of the current main question
  totalQuestions: number;
  followUpsOnCurrent: number;
  maxFollowUps: number;
  hintsOnCurrent: number;
  maxHints: number;
  consecutiveWeakAnswers: number;
  minutesLeft: number;
  wrapUpAtMinutes: number;
  closingStarted: boolean;
}

export interface GuardResult {
  action: Action;
  overridden: boolean;
  reasons: string[];
}

function step(s: TurnState, a: Action): { action: Action; reason: string } {
  if (s.closingStarted) {
    if (a === "answer_candidate" || a === "end_interview") return { action: a, reason: "" };
    return { action: "end_interview", reason: "the closing has already started" };
  }
  if (a === "end_interview") return { action: "wrap_up", reason: "invite the candidate's questions before ending" };

  const advancing = a === "follow_up" || a === "hint" || a === "clarify_answer" || a === "next_question";
  if (advancing && s.minutesLeft <= s.wrapUpAtMinutes) return { action: "wrap_up", reason: "time is nearly up" };
  if (a === "follow_up" && s.followUpsOnCurrent >= s.maxFollowUps) return { action: "next_question", reason: "follow-up limit reached for this question" };
  if (a === "hint" && s.hintsOnCurrent >= s.maxHints) return { action: "next_question", reason: "hint limit reached for this question" };
  if (a === "follow_up" && s.consecutiveWeakAnswers >= 2) return { action: "next_question", reason: "two weak answers in a row; move on kindly instead of grinding" };
  if (a === "next_question" && s.questionIndex + 1 >= s.totalQuestions) return { action: "wrap_up", reason: "the plan is complete" };
  return { action: a, reason: "" };
}

/** Applies the rules repeatedly until the action is stable, so the result is idempotent. */
export function applyTurnGuards(state: TurnState, proposed: Action): GuardResult {
  let action = proposed;
  const reasons: string[] = [];
  for (let i = 0; i < 6; i++) {
    const next = step(state, action);
    if (next.action === action) break;
    reasons.push(next.reason);
    action = next.action;
  }
  return { action, overridden: action !== proposed, reasons };
}

/** Returns the state after an interviewer action. Call once per completed turn. */
export function advanceState(state: TurnState, action: Action, quality?: AnswerQuality): TurnState {
  const n: TurnState = { ...state };
  if (quality === "weak") n.consecutiveWeakAnswers = state.consecutiveWeakAnswers + 1;
  else if (quality && quality !== "not_applicable") n.consecutiveWeakAnswers = 0;

  switch (action) {
    case "follow_up":
    case "clarify_answer":
      n.followUpsOnCurrent = state.followUpsOnCurrent + 1;
      break;
    case "hint":
      n.hintsOnCurrent = state.hintsOnCurrent + 1;
      n.followUpsOnCurrent = state.followUpsOnCurrent + 1;
      break;
    case "next_question":
      n.questionIndex = state.questionIndex + 1;
      n.followUpsOnCurrent = 0;
      n.hintsOnCurrent = 0;
      n.consecutiveWeakAnswers = 0;
      break;
    case "wrap_up":
      n.closingStarted = true;
      break;
    default:
      break;
  }
  return n;
}

export function defaultTurnState(totalQuestions: number, minutes: number): TurnState {
  return {
    questionIndex: 0,
    totalQuestions,
    followUpsOnCurrent: 0,
    maxFollowUps: 2,
    hintsOnCurrent: 0,
    maxHints: 2,
    consecutiveWeakAnswers: 0,
    minutesLeft: minutes,
    wrapUpAtMinutes: 3,
    closingStarted: false,
  };
}
