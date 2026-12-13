import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type { CallArgs, CallJson } from "../src/ai/interview/llm.js";
import type { Turn } from "../src/ai/interview/schemas.js";
import { defaultTurnState } from "../src/ai/interview/turnGuards.js";
import {
  createInterviewRouter,
  DEMO_OPENING_PROMPT,
  InMemorySessionStore,
  type InterviewSession,
} from "../src/routes/interview.js";

function makeTurnReply(over: Partial<Turn> = {}): Turn {
  return {
    read: {
      answer_quality: "solid",
      signals_hit: ["Named concrete architecture"],
      signals_missed: [],
      candidate_state: "confident",
      claim_to_verify: null,
    },
    action: "follow_up",
    probe_type: "depth",
    difficulty_next: "same",
    say: "Walk me through how you handled concurrent updates in that service.",
    ...over,
  };
}

function makeFakeCallJson(replies: Array<Turn | Error>): {
  callJson: CallJson;
  calls: Array<CallArgs<unknown>>;
} {
  const queue = [...replies];
  const calls: Array<CallArgs<unknown>> = [];
  const callJson = (async <T>(args: CallArgs<T>): Promise<T> => {
    calls.push(args as CallArgs<unknown>);
    const next = queue.shift();
    if (!next) throw new Error("No more scripted replies");
    if (next instanceof Error) throw next;
    return args.schema.parse(next);
  }) as CallJson;
  return { callJson, calls };
}

async function withServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/api/interview", router);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/interview`;

  try {
    await fn(baseUrl);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}

test("POST /api/interview/:id/answer validates body text length (1..2000)", async () => {
  const store = new InMemorySessionStore();
  const { callJson, calls } = makeFakeCallJson([
    makeTurnReply({ say: "What part of that system did you build yourself?" }),
    makeTurnReply({ say: "How did you verify that behavior under load?" }),
  ]);
  const router = createInterviewRouter({ store, callJson });

  await withServer(router, async (base) => {
    for (const invalidBody of [
      {},
      { text: "" },
      { text: "    \t\n  " },
      { text: 123 },
      { text: "a".repeat(2001) },
    ]) {
      const res = await fetch(`${base}/demo/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invalidBody),
      });
      assert.equal(res.status, 400);
      const json = (await res.json()) as { error: string };
      assert.equal(typeof json.error, "string");
      assert.ok(json.error.length > 0);
    }
    assert.equal(calls.length, 0);

    // Boundary lengths 1 and 2000 succeed
    for (const text of ["x", "a".repeat(2000)]) {
      const res = await fetch(`${base}/demo/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      assert.equal(res.status, 200);
    }
    assert.equal(calls.length, 2);
  });
});

test("InMemorySessionStore([]) does not seed demo and returns 404 for unknown sessions", async () => {
  const emptyStore = new InMemorySessionStore([]);
  assert.equal(emptyStore.get("demo"), null);

  const { callJson, calls } = makeFakeCallJson([]);
  const router = createInterviewRouter({ store: emptyStore, callJson });

  await withServer(router, async (base) => {
    const demoRes = await fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "I built an API gateway." }),
    });
    assert.equal(demoRes.status, 404);
    assert.deepEqual(await demoRes.json(), { error: "Interview session not found." });

    const missingRes = await fetch(`${base}/does-not-exist/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello" }),
    });
    assert.equal(missingRes.status, 404);
    assert.equal(calls.length, 0);
  });
});

test("POST /api/interview/demo/answer runs a turn, advances state, saves transcript, and returns 200", async () => {
  const store = new InMemorySessionStore();
  const reply = makeTurnReply({
    action: "follow_up",
    say: "What bottleneck did you hit first when traffic spiked?",
  });
  const { callJson } = makeFakeCallJson([reply]);
  const router = createInterviewRouter({ store, callJson });

  await withServer(router, async (base) => {
    const res = await fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "I built a real-time chat backend with Node and Redis." }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      say: "What bottleneck did you hit first when traffic spiked?",
      action: "follow_up",
      done: false,
    });

    const updated = store.get("demo");
    assert.ok(updated);
    assert.equal(updated.state.followUpsOnCurrent, 1);
    assert.equal(updated.transcript.length, 3);
    assert.deepEqual(updated.transcript[0], { role: "interviewer", text: DEMO_OPENING_PROMPT });
    assert.deepEqual(updated.transcript[1], {
      role: "candidate",
      text: "I built a real-time chat backend with Node and Redis.",
    });
    assert.deepEqual(updated.transcript[2], {
      role: "interviewer",
      text: "What bottleneck did you hit first when traffic spiked?",
    });

    // Only POST /:id/answer is exposed
    const getRes = await fetch(`${base}/demo`);
    assert.equal(getRes.status, 404);
    const getAnswerRes = await fetch(`${base}/demo/answer`);
    assert.equal(getAnswerRes.status, 404);
  });
});

test("POST /api/interview/:id/answer returns done: true when action is end_interview", async () => {
  const closingSession: InterviewSession = {
    id: "closing-1",
    personaId: "priya",
    interviewType: "project",
    level: "intern",
    role: "Software Engineer",
    language: "English",
    candidateProfile: null,
    jobDescription: "",
    companyContext: "",
    plan: { questions: [{ id: "proj-001", text: "Tell me about your project." }] },
    memory: null,
    state: { ...defaultTurnState(1, 5), closingStarted: true },
    mode: "coach",
    transcript: [
      { role: "interviewer", text: "Do you have any questions for me?" },
    ],
  };
  const store = new InMemorySessionStore([closingSession]);
  const { callJson } = makeFakeCallJson([
    makeTurnReply({
      action: "end_interview",
      probe_type: "none",
      say: "Thanks for walking me through your work today. Take care.",
    }),
  ]);
  const router = createInterviewRouter({ store, callJson });

  await withServer(router, async (base) => {
    const res = await fetch(`${base}/closing-1/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "No further questions, thanks!" }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      say: "Thanks for walking me through your work today. Take care.",
      action: "end_interview",
      done: true,
    });
  });
});

test("POST /api/interview/:id/answer returns 503 without mutating state when LLM fails or env is unset", async () => {
  const prevProvider = process.env.LLM_PROVIDER;
  delete process.env.LLM_PROVIDER;

  try {
    // 1. Missing LLM_PROVIDER must not throw at router creation time; fails safely inside handler with 503
    const storeUnset = new InMemorySessionStore();
    const routerUnset = createInterviewRouter({ store: storeUnset });

    await withServer(routerUnset, async (base) => {
      const res = await fetch(`${base}/demo/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "I built a distributed task queue." }),
      });
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), {
        error: "The interviewer is busy. Please try again.",
      });
      const after = storeUnset.get("demo");
      assert.ok(after);
      assert.equal(after.transcript.length, 1);
      assert.equal(after.state.followUpsOnCurrent, 0);
    });

    // 2. Model call failure returns 503 with no stack trace and leaves session untouched
    const storeFail = new InMemorySessionStore();
    const { callJson } = makeFakeCallJson([new Error("Upstream provider error: rate limit")]);
    const routerFail = createInterviewRouter({ store: storeFail, callJson });

    await withServer(routerFail, async (base) => {
      const res = await fetch(`${base}/demo/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "I built a caching proxy." }),
      });
      assert.equal(res.status, 503);
      const bodyText = await res.text();
      assert.deepEqual(JSON.parse(bodyText), {
        error: "The interviewer is busy. Please try again.",
      });
      assert.equal(bodyText.includes("Upstream provider error"), false);
      assert.equal(bodyText.includes("Error:"), false);

      const after = storeFail.get("demo");
      assert.ok(after);
      assert.equal(after.transcript.length, 1);
      assert.equal(after.state.followUpsOnCurrent, 0);
    });
  } finally {
    if (prevProvider !== undefined) process.env.LLM_PROVIDER = prevProvider;
    else delete process.env.LLM_PROVIDER;
  }
});

test("POST /api/interview/:id/answer serializes concurrent requests for the same session without losing updates", async () => {
  const store = new InMemorySessionStore();
  const seenCalls: Array<CallArgs<unknown>> = [];

  let markFirstStarted!: () => void;
  const firstTurnStarted = new Promise<void>((resolve) => {
    markFirstStarted = resolve;
  });
  let releaseFirstTurn!: () => void;
  const firstTurnGate = new Promise<void>((release) => {
    releaseFirstTurn = release;
  });

  const callJson = (async <T>(args: CallArgs<T>): Promise<T> => {
    seenCalls.push(args as CallArgs<unknown>);
    if (seenCalls.length === 1) {
      markFirstStarted();
      await firstTurnGate;
      return args.schema.parse(
        makeTurnReply({
          action: "follow_up",
          say: "How did you partition the Redis streams?",
        }),
      );
    }
    if (seenCalls.length === 2) {
      return args.schema.parse(
        makeTurnReply({
          action: "follow_up",
          say: "What happened when a consumer crashed mid-batch?",
        }),
      );
    }
    if (seenCalls.length === 3) {
      throw new Error("Transient failure");
    }
    return args.schema.parse(
      makeTurnReply({
        action: "next_question",
        say: "Okay. Looking back at that project, which technical decision would you change now, and why?",
      }),
    );
  }) as CallJson;

  const router = createInterviewRouter({ store, callJson });

  await withServer(router, async (base) => {
    const req1 = fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "I used Redis streams for the chat message queue." }),
    });

    await firstTurnStarted;

    const req2 = fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "We partitioned streams by conversation ID." }),
    });

    // Give the server a tick to receive req2; it must wait for req1's lock before calling callJson
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(seenCalls.length, 1);

    releaseFirstTurn();

    const [res1, res2] = await Promise.all([req1, req2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.equal(seenCalls.length, 2);

    // Second callJson invocation must see first turn's candidate & interviewer entries and updated state
    const secondUserPayload = JSON.parse(seenCalls[1]!.user) as {
      transcript: Array<{ role: string; text: string }>;
      latest_candidate_message: string;
    };
    assert.deepEqual(secondUserPayload.transcript, [
      { role: "interviewer", text: DEMO_OPENING_PROMPT },
      { role: "candidate", text: "I used Redis streams for the chat message queue." },
      { role: "interviewer", text: "How did you partition the Redis streams?" },
      { role: "candidate", text: "We partitioned streams by conversation ID." },
    ]);
    assert.equal(secondUserPayload.latest_candidate_message, "We partitioned streams by conversation ID.");
    assert.match(seenCalls[1]!.system, /"followUpsOnCurrent": 1/);

    const finalSession = store.get("demo");
    assert.ok(finalSession);
    assert.equal(finalSession.state.followUpsOnCurrent, 2);
    assert.deepEqual(finalSession.transcript, [
      { role: "interviewer", text: DEMO_OPENING_PROMPT },
      { role: "candidate", text: "I used Redis streams for the chat message queue." },
      { role: "interviewer", text: "How did you partition the Redis streams?" },
      { role: "candidate", text: "We partitioned streams by conversation ID." },
      { role: "interviewer", text: "What happened when a consumer crashed mid-batch?" },
    ]);

    // A failing turn must not block subsequent turns on the same session
    const failRes = await fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "We used consumer groups." }),
    });
    assert.equal(failRes.status, 503);
    assert.equal(store.get("demo")?.transcript.length, 5);

    const recoverRes = await fetch(`${base}/demo/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "We acknowledged messages after persisting them." }),
    });
    assert.equal(recoverRes.status, 200);
    assert.equal(store.get("demo")?.transcript.length, 7);
  });
});
