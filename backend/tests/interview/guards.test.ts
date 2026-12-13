import assert from "node:assert/strict";
import test from "node:test";
import { auditEvaluation, extractNumbers, findInventedNumbers, isVerbatim, scrubUnverified } from "../../src/ai/interview/evalGuards.js";
import type { Action } from "../../src/ai/interview/schemas.js";
import { advanceState, applyTurnGuards, defaultTurnState, type TurnState } from "../../src/ai/interview/turnGuards.js";
import { makeEval } from "./helpers.js";

const ANSWER = "I built a small test showing that two browser tabs overwrote each other's counts. We demoed on time.";

test("isVerbatim ignores case and punctuation and supports ellipses", () => {
  assert.ok(isVerbatim(ANSWER, "two browser tabs overwrote each other's counts"));
  assert.ok(isVerbatim(ANSWER, "I BUILT a small test ... overwrote each other's counts"));
  assert.equal(isVerbatim(ANSWER, "two browser tabs corrupted all the counts"), false);
  assert.equal(isVerbatim(ANSWER, ""), false);
});

test("placeholders are ignored; invented numbers are caught", () => {
  assert.deepEqual(extractNumbers("Cut latency to 120 ms for 5,000 users [e.g. 99%]"), ["120", "5000"]);
  assert.deepEqual(findInventedNumbers("Reduced load time by 40% for 5,000 users", ["We had 5000 users"]), ["40"]);
  assert.deepEqual(findInventedNumbers("Improved things by [add your number, e.g. 30%]", ["no numbers here"]), []);
  assert.deepEqual(findInventedNumbers("It took ten days", ["It took 10 days"]), []);
});

test("auditEvaluation: high scores need verbatim evidence", () => {
  const good = makeEval({}, 4, "two browser tabs overwrote each other's counts");
  assert.deepEqual(auditEvaluation(good, ANSWER, []), []);

  const noEvidence = makeEval({}, 4, "");
  assert.ok(auditEvaluation(noEvidence, ANSWER, []).some((i) => i.kind === "missing_evidence"));

  const fake = makeEval({}, 4, "the candidate described a flawless distributed lock");
  const kinds = auditEvaluation(fake, ANSWER, []).map((i) => i.kind);
  assert.ok(kinds.includes("unverified_quote"));
  assert.ok(kinds.includes("missing_evidence"));
});

test("auditEvaluation flags invented numbers in the improved answer", () => {
  const ev = makeEval({ improved_answer: "I cut errors by 90% across 3 tabs." }, 2, "");
  assert.ok(auditEvaluation(ev, ANSWER, []).some((i) => i.kind === "invented_number"));
});

test("scrubUnverified removes fabricated quotes but keeps real ones", () => {
  const ev = makeEval({ strengths: [{ point: "x", quote: "made-up quote here" }, { point: "y", quote: "We demoed on time" }] }, 4, "two browser tabs overwrote each other's counts");
  ev.dimensions.depth_reasoning.evidence_quotes = ["totally invented sentence"];
  const clean = scrubUnverified(ev, ANSWER);
  assert.deepEqual(clean.dimensions.depth_reasoning.evidence_quotes, []);
  assert.equal(clean.dimensions.relevance_correctness.evidence_quotes.length, 1);
  assert.equal(clean.strengths[0]!.quote, undefined);
  assert.equal(clean.strengths[1]!.quote, "We demoed on time");
});

const base = (o: Partial<TurnState> = {}): TurnState => ({ ...defaultTurnState(6, 25), ...o });

test("turn guards: caps, closing, time", () => {
  assert.equal(applyTurnGuards(base({ followUpsOnCurrent: 2 }), "follow_up").action, "next_question");
  assert.equal(applyTurnGuards(base({ hintsOnCurrent: 2 }), "hint").action, "next_question");
  assert.equal(applyTurnGuards(base({ consecutiveWeakAnswers: 2 }), "follow_up").action, "next_question");
  assert.equal(applyTurnGuards(base({ consecutiveWeakAnswers: 2 }), "hint").action, "hint");
  assert.equal(applyTurnGuards(base({ questionIndex: 5 }), "next_question").action, "wrap_up");
  assert.equal(applyTurnGuards(base({ minutesLeft: 2 }), "follow_up").action, "wrap_up");
  assert.equal(applyTurnGuards(base(), "end_interview").action, "wrap_up");
  assert.equal(applyTurnGuards(base({ closingStarted: true }), "follow_up").action, "end_interview");
  assert.equal(applyTurnGuards(base({ closingStarted: true }), "answer_candidate").action, "answer_candidate");
  const cascade = applyTurnGuards(base({ questionIndex: 5, followUpsOnCurrent: 2 }), "follow_up");
  assert.equal(cascade.action, "wrap_up");
  assert.equal(cascade.overridden, true);
  assert.equal(applyTurnGuards(base(), "follow_up").overridden, false);
});

test("turn guards are idempotent for every action and a range of states", () => {
  const actions: Action[] = ["follow_up", "hint", "clarify_answer", "answer_candidate", "next_question", "wrap_up", "end_interview"];
  const states = [base(), base({ followUpsOnCurrent: 2 }), base({ questionIndex: 5, hintsOnCurrent: 2 }), base({ minutesLeft: 1 }), base({ closingStarted: true }), base({ consecutiveWeakAnswers: 3, questionIndex: 5 })];
  for (const s of states) {
    for (const a of actions) {
      const once = applyTurnGuards(s, a).action;
      assert.equal(applyTurnGuards(s, once).action, once, `${a} -> ${once}`);
    }
  }
});

test("advanceState tracks follow-ups, hints, questions and weak streaks", () => {
  let s = base();
  s = advanceState(s, "follow_up", "weak");
  assert.deepEqual([s.followUpsOnCurrent, s.consecutiveWeakAnswers], [1, 1]);
  s = advanceState(s, "hint", "weak");
  assert.deepEqual([s.followUpsOnCurrent, s.hintsOnCurrent, s.consecutiveWeakAnswers], [2, 1, 2]);
  s = advanceState(s, "next_question", "weak");
  assert.deepEqual([s.questionIndex, s.followUpsOnCurrent, s.hintsOnCurrent, s.consecutiveWeakAnswers], [1, 0, 0, 0]);
  s = advanceState(s, "follow_up", "solid");
  assert.equal(s.consecutiveWeakAnswers, 0);
  s = advanceState(s, "wrap_up");
  assert.equal(s.closingStarted, true);
});
