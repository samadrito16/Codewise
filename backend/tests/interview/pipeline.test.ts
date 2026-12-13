import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAnswer } from "../../src/ai/interview/evaluate.js";
import { runGolden } from "../../src/ai/interview/harness.js";
import { nextInterviewerTurn, fallbackLine, type TurnInput } from "../../src/ai/interview/interviewTurn.js";
import type { CallJson } from "../../src/ai/interview/llm.js";
import { getPersona } from "../../src/ai/interview/persona.js";
import { GoldenSet, QuestionBankItem, DIMENSIONS } from "../../src/ai/interview/schemas.js";
import { readJson } from "../../src/ai/interview/template.js";
import { defaultTurnState } from "../../src/ai/interview/turnGuards.js";
import { makeEval, makeTurn, scripted } from "./helpers.js";

const ANSWER = "I built a small test showing that two browser tabs overwrote each other's counts. We demoed on time.";
const evalInput = {
  interviewType: "behavioral" as const,
  level: "intern" as const,
  question: "Tell me about a disagreement.",
  intent: "collaboration",
  signalsGood: ["a", "b", "c"],
  redFlags: ["x"],
  candidateFacts: [],
  thread: ANSWER,
  hintLevel: 0 as const,
};

test("evaluateAnswer: a clean first pass needs no repair", async () => {
  const call = scripted([makeEval({}, 4, "two browser tabs overwrote each other's counts")]);
  const res = await evaluateAnswer(call, evalInput);
  assert.equal(res.quality.repaired, false);
  assert.equal(res.mean, 4);
  assert.equal(res.overall, 75);
  assert.equal(res.band, "Strong");
  assert.equal(call.calls.length, 1);
});

test("evaluateAnswer: fabricated evidence triggers one repair call that lists the problem", async () => {
  const call = scripted([makeEval({}, 4, "a quote the candidate never said"), makeEval({}, 4, "We demoed on time")]);
  const res = await evaluateAnswer(call, evalInput);
  assert.equal(res.quality.repaired, true);
  assert.equal(call.calls.length, 2);
  assert.ok(call.calls[1]!.user.includes("not verbatim"));
  assert.deepEqual(res.quality.remainingIssues, []);
});

test("evaluateAnswer: unresolved fabrication is scrubbed and reported", async () => {
  const bad = makeEval({}, 4, "still not in the answer");
  const call = scripted([bad, structuredClone(bad)]);
  const res = await evaluateAnswer(call, evalInput);
  assert.ok(res.quality.remainingIssues.length > 0);
  for (const d of DIMENSIONS) assert.deepEqual(res.evaluation.dimensions[d].evidence_quotes, []);
});

const turnInput = (over: Partial<TurnInput> = {}): TurnInput => ({
  persona: getPersona("priya"),
  interviewType: "project",
  level: "intern",
  role: "Backend Developer",
  language: "English",
  candidateProfile: { name: "A" },
  jobDescription: "",
  companyContext: "",
  plan: { questions: [] },
  memory: null,
  state: defaultTurnState(6, 25),
  mode: "realistic",
  transcript: [
    { role: "interviewer", text: "Walk me through your project." },
    { role: "candidate", text: "I built a chat app with React, Node and WebSockets." },
  ],
  nextQuestionText: "How is the data stored in your project?",
  ...over,
});

test("nextInterviewerTurn: a natural reply passes through untouched", async () => {
  const call = scripted([makeTurn()]);
  const res = await nextInterviewerTurn(call, turnInput());
  assert.equal(res.meta.attempts, 1);
  assert.equal(res.meta.usedFallback, false);
  assert.ok(call.calls[0]!.system.includes("Priya Nair"));
  assert.ok(call.calls[0]!.user.includes("latest_candidate_message"));
});

test("nextInterviewerTurn: praise triggers a re-ask that quotes the exact problem", async () => {
  const call = scripted([makeTurn({ say: "Great answer! Tell me more about React." }), makeTurn()]);
  const res = await nextInterviewerTurn(call, turnInput());
  assert.equal(res.meta.attempts, 2);
  assert.ok(call.calls[1]!.user.includes("praise_inflation"));
});

test("nextInterviewerTurn: a guard override forces the required action", async () => {
  const state = { ...defaultTurnState(6, 25), followUpsOnCurrent: 2 };
  const call = scripted([makeTurn({ action: "follow_up" }), makeTurn({ action: "next_question", say: "Okay. How is the data stored in your project?" })]);
  const res = await nextInterviewerTurn(call, turnInput({ state }));
  assert.equal(res.action, "next_question");
  assert.equal(res.meta.overridden, true);
  assert.ok(call.calls[1]!.user.includes("REQUIRED ACTION: next_question"));
});

test("nextInterviewerTurn: three bad attempts fall back to a safe line", async () => {
  const bad = makeTurn({ say: "Excellent! Absolutely wonderful answer." });
  const call = scripted([bad, bad, bad]);
  const res = await nextInterviewerTurn(call, turnInput());
  assert.equal(res.meta.usedFallback, true);
  assert.ok(res.say.length > 0);
  assert.equal(fallbackLine("next_question", "Why Mongo?"), "Okay. Why Mongo?");
});

test("golden harness: a faithful evaluator passes; an always-5 evaluator is caught", async () => {
  const golden = GoldenSet.parse(readJson("data/interview/golden-set.json"));
  const bank = QuestionBankItem.array().parse(readJson("data/interview/question-bank.json"));
  const answerOf = (user: string) => JSON.parse(user.split("\n\n")[0]!).candidate_answer as string;

  const faithful: CallJson = (async (args: { schema: { parse: (x: unknown) => unknown }; user: string }) => {
    const c = golden.cases.find((x) => x.answer === answerOf(args.user))!;
    const mid = (r: readonly number[]) => Math.round((r[0]! + r[1]!) / 2);
    const quote = c.answer.split(/\s+/).slice(0, 4).join(" ");
    const ev = makeEval({ flags: [...c.expect.flags_all, ...(c.expect.flags_any[0] ? [c.expect.flags_any[0]] : [])] }, 3, quote);
    for (const d of DIMENSIONS) {
      const s = mid(c.expect.dimensions[d]);
      ev.dimensions[d] = { score: s, evidence_quotes: s >= 3 ? [quote] : [], reason: "test" };
    }
    return args.schema.parse(ev);
  }) as unknown as CallJson;
  const good = await runGolden(faithful, golden, bank);
  assert.ok(good.passRate >= 0.85, `pass rate ${good.passRate}`);
  assert.equal(good.remainingIssueCount, 0);

  const inflated: CallJson = (async (args: { schema: { parse: (x: unknown) => unknown }; user: string }) => {
    const quote = answerOf(args.user).split(/\s+/).slice(0, 3).join(" ");
    return args.schema.parse(makeEval({}, 5, quote));
  }) as unknown as CallJson;
  const bad = await runGolden(inflated, golden, bank);
  assert.equal(bad.passed, false);
  assert.ok(bad.signedBias > 1, `bias ${bad.signedBias}`);
  assert.ok(bad.orderingFailures.length > 0);
});
