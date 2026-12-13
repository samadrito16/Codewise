import assert from "node:assert/strict";
import test from "node:test";
import { lintInterviewerMessage } from "../../src/ai/interview/realismLint.js";

const rules = (text: string, ctx = {}) => lintInterviewerMessage(text, ctx).violations.map((v) => v.rule);

test("natural interviewer lines pass cleanly", () => {
  const good = [
    "Okay. Two people send a message at the same instant. How did you keep the order consistent?",
    "Who made that call, and why Mongo over Postgres?",
    "That's okay. Take a guess based on what you do know.",
    "Let me jump in for a second. In one sentence, what was your part?",
    "Right. Now say that table has fifty million rows and writes are heavy. What worries you?",
  ];
  for (const t of good) assert.deepEqual(lintInterviewerMessage(t).violations, [], t);
});

test("praise inflation is an error", () => {
  for (const t of ["Great answer! Can you tell me more about React?", "That's an excellent point. Why Mongo?", "Perfect. Next question."]) {
    assert.ok(rules(t).includes("praise_inflation"), t);
    assert.equal(lintInterviewerMessage(t).ok, false, t);
  }
});

test("customer-service phrasing is an error", () => {
  for (const t of ["Thank you for sharing that. What happened next?", "Certainly! Walk me through it.", "I appreciate your honesty. Go on."]) {
    assert.ok(rules(t).includes("ai_tell"), t);
  }
});

test("evaluation leaks are errors", () => {
  assert.ok(rules("You did well there. Next question.").includes("evaluation_leak"));
  assert.ok(rules("Your score is looking good so far.").includes("evaluation_leak"));
});

test("spoken-language formatting rules", () => {
  assert.ok(rules("Here are the points:\n- one\n- two").includes("list_format"));
  assert.ok(rules("**Question one:** tell me about it").includes("markdown"));
  assert.ok(rules("Tell me more \u{1F60A}").includes("emoji"));
  assert.ok(rules("(smiles) Go on.").includes("stage_direction"));
});

test("stacked questions: two warn, three error", () => {
  const two = lintInterviewerMessage("Why did you pick Mongo? And how did you handle indexing?");
  assert.ok(two.ok);
  assert.ok(two.violations.some((v) => v.rule === "double_question"));
  const three = lintInterviewerMessage("Why Mongo? And indexing? And backups?");
  assert.equal(three.ok, false);
  assert.ok(three.violations.some((v) => v.rule === "stacked_questions"));
});

test("length: warn above the soft limit, error far above it", () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ") + "?";
  assert.ok(lintInterviewerMessage(words(50)).ok);
  assert.ok(rules(words(50)).includes("long"));
  assert.equal(lintInterviewerMessage(words(80)).ok, false);
  assert.ok(rules(words(80)).includes("too_long"));
});

test("parroting the candidate at length is an error", () => {
  const candidate = "I built a chat application using React and Node and WebSockets for realtime messaging between users";
  const say = "So you built a chat application using React and Node and WebSockets for realtime messaging, but what about scale?";
  const res = lintInterviewerMessage(say, { lastCandidateAnswer: candidate });
  assert.equal(res.ok, false);
  assert.ok(res.violations.some((v) => v.rule === "parroting"));
});

test("repeating the same acknowledgement warns; near-duplicates error", () => {
  const prev = ["Okay. Why that approach?"];
  assert.ok(rules("Okay. What broke?", { previousInterviewerMessages: prev }).includes("repeated_ack"));
  const dup = lintInterviewerMessage("How did you keep the order of messages consistent between users", {
    previousInterviewerMessages: ["How did you keep the order of messages consistent between users?"],
  });
  assert.equal(dup.ok, false);
  assert.ok(dup.violations.some((v) => v.rule === "near_duplicate"));
});

test("saying it is an AI is allowed only when asked", () => {
  const say = "Yes, I'm an AI interviewer for practice, but let's treat it like the real thing. Shall we continue?";
  assert.equal(lintInterviewerMessage(say, { lastCandidateAnswer: "Wait, are you an AI?" }).ok, true);
  assert.ok(rules(say, { lastCandidateAnswer: "I used React." }).includes("ai_self_reference"));
});

test("empty message is an error", () => {
  assert.equal(lintInterviewerMessage("   ").ok, false);
});
