import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import type { GoogleGenAI } from "@google/genai";
import type OpenAI from "openai";
import { z } from "zod";
import { extractJson, makeLlmCaller, resolveMaxOutputTokens } from "../src/ai/interview/llm.js";

const ENV_KEYS = ["LLM_PROVIDER", "GEMINI_API_KEY", "GROQ_API_KEY", "LLM_MODEL_STRONG", "LLM_MODEL_FAST"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const SampleSchema = z.object({
  ok: z.boolean(),
  count: z.number().int(),
});

test("extractJson parses plain, fenced, and prose-wrapped JSON and rejects invalid replies", () => {
  assert.deepEqual(extractJson('{"ok":true,"count":1}'), { ok: true, count: 1 });
  assert.deepEqual(extractJson('Here you go:\n```json\n{"ok":false,"count":2}\n```'), { ok: false, count: 2 });
  assert.deepEqual(extractJson('Sure: {"ok":true,"count":3} thanks'), { ok: true, count: 3 });
  assert.throws(() => extractJson("no braces here"), /No JSON object found/);
  assert.throws(() => extractJson("{not valid json}"), SyntaxError);
});

test("makeLlmCaller validates LLM_PROVIDER and provider API keys lazily", () => {
  assert.throws(() => makeLlmCaller(), /Set LLM_PROVIDER to "gemini" or "groq"/);

  process.env.LLM_PROVIDER = "anthropic";
  assert.throws(() => makeLlmCaller(), /Set LLM_PROVIDER to "gemini" or "groq"/);

  process.env.LLM_PROVIDER = "gemini";
  assert.throws(() => makeLlmCaller(), /Set GEMINI_API_KEY/);

  process.env.LLM_PROVIDER = "groq";
  assert.throws(() => makeLlmCaller(), /Set GROQ_API_KEY/);
});

test("modelFor validates LLM_MODEL_STRONG and LLM_MODEL_FAST per call", async () => {
  process.env.LLM_PROVIDER = " Gemini ";
  const fakeGemini = {
    models: {
      generateContent: async () => ({ text: '{"ok":true,"count":1}' }),
    },
  } as unknown as GoogleGenAI;

  const call = makeLlmCaller({ geminiClient: fakeGemini });

  await assert.rejects(
    () => call({ schema: SampleSchema, system: "sys", user: "usr", model: "fast" }),
    /Set LLM_MODEL_FAST/,
  );
  await assert.rejects(
    () => call({ schema: SampleSchema, system: "sys", user: "usr", model: "strong" }),
    /Set LLM_MODEL_STRONG/,
  );
});

test("resolveMaxOutputTokens enforces floors for Groq reasoning models and Gemini Pro", () => {
  assert.equal(resolveMaxOutputTokens("groq", "llama-3.3-70b-versatile", "fast", 500), 500);
  assert.equal(resolveMaxOutputTokens("groq", "qwen/qwen3-32b", "fast", 500), 2000);
  assert.equal(resolveMaxOutputTokens("groq", "deepseek-r1-distill-llama-70b", "strong", 2500), 4000);
  assert.equal(resolveMaxOutputTokens("groq", "openai/gpt-oss-120b", "strong", 5000), 5000);

  assert.equal(resolveMaxOutputTokens("gemini", "gemini-2.5-flash", "fast", 500), 500);
  assert.equal(resolveMaxOutputTokens("gemini", "gemini-2.5-pro", "fast", 500), 2000);
  assert.equal(resolveMaxOutputTokens("gemini", "gemini-2.5-pro", "strong", 2500), 4000);
  assert.equal(resolveMaxOutputTokens("gemini", "gemini-2.5-flash", "strong"), 4000);
});

test("Gemini caller forwards systemInstruction, responseMimeType, maxOutputTokens, and temperature", async () => {
  process.env.LLM_PROVIDER = "gemini";
  process.env.LLM_MODEL_FAST = "gemini-2.5-pro";
  process.env.LLM_MODEL_STRONG = "gemini-2.5-flash";

  const captured: unknown[] = [];
  const fakeGemini = {
    models: {
      generateContent: async (params: unknown) => {
        captured.push(params);
        return { text: '{"ok":true,"count":7}' };
      },
    },
  } as unknown as GoogleGenAI;

  const call = makeLlmCaller({ geminiClient: fakeGemini });
  const res = await call({
    schema: SampleSchema,
    system: "System instructions",
    user: "User prompt",
    model: "fast",
    maxTokens: 500,
    temperature: 0.7,
  });

  assert.deepEqual(res, { ok: true, count: 7 });
  assert.equal(captured.length, 1);
  assert.deepEqual(captured[0], {
    model: "gemini-2.5-pro",
    contents: "User prompt",
    config: {
      systemInstruction: "System instructions",
      responseMimeType: "application/json",
      maxOutputTokens: 2000,
      temperature: 0.7,
    },
  });

  const res2 = await call({
    schema: SampleSchema,
    system: "Eval system",
    user: "Eval user",
    model: "strong",
    maxTokens: 2500,
  });
  assert.deepEqual(res2, { ok: true, count: 7 });
  assert.deepEqual(captured[1], {
    model: "gemini-2.5-flash",
    contents: "Eval user",
    config: {
      systemInstruction: "Eval system",
      responseMimeType: "application/json",
      maxOutputTokens: 2500,
    },
  });
});

test("Groq caller ensures 'json' appears in messages and forwards json_object response_format", async () => {
  process.env.LLM_PROVIDER = "GROQ";
  process.env.LLM_MODEL_FAST = "llama-3.3-70b-versatile";
  process.env.LLM_MODEL_STRONG = "qwen/qwen3-32b";

  const captured: unknown[] = [];
  const fakeOpenAI = {
    chat: {
      completions: {
        create: async (params: unknown) => {
          captured.push(params);
          return { choices: [{ message: { content: '{"ok":true,"count":4}' } }] };
        },
      },
    },
  } as unknown as OpenAI;

  const call = makeLlmCaller({ openaiClient: fakeOpenAI });

  await call({
    schema: SampleSchema,
    system: "Be concise.",
    user: "Give me an object.",
    model: "fast",
    maxTokens: 500,
  });
  assert.deepEqual(captured[0], {
    model: "llama-3.3-70b-versatile",
    messages: [
      { role: "system", content: "Be concise.\nReturn valid JSON." },
      { role: "user", content: "Give me an object." },
    ],
    response_format: { type: "json_object" },
    max_tokens: 500,
  });

  await call({
    schema: SampleSchema,
    system: "Return a JSON object.",
    user: "Evaluate.",
    model: "strong",
    maxTokens: 2500,
    temperature: 0,
  });
  assert.deepEqual(captured[1], {
    model: "qwen/qwen3-32b",
    messages: [
      { role: "system", content: "Return a JSON object." },
      { role: "user", content: "Evaluate." },
    ],
    response_format: { type: "json_object" },
    max_tokens: 4000,
    temperature: 0,
  });
});

test("caller retries once on invalid JSON or Zod validation error, and throws after second failure", async () => {
  process.env.LLM_PROVIDER = "groq";
  process.env.LLM_MODEL_FAST = "llama-3.3-70b-versatile";

  const calls: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const replies = ['{"ok":"not-a-bool","count":1}', '{"ok":true,"count":9}'];

  const fakeOpenAI = {
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          calls.push(params);
          return { choices: [{ message: { content: replies.shift() ?? "" } }] };
        },
      },
    },
  } as unknown as OpenAI;

  const call = makeLlmCaller({ openaiClient: fakeOpenAI });
  const res = await call({
    schema: SampleSchema,
    system: "Return json.",
    user: "Original prompt",
    model: "fast",
  });

  assert.deepEqual(res, { ok: true, count: 9 });
  assert.equal(calls.length, 2);
  assert.match(calls[1]!.messages[1]!.content, /^Original prompt\n\nYour previous reply was not valid:/);
  assert.match(calls[1]!.messages[1]!.content, /Return ONLY the JSON object, matching the required format exactly\.$/);

  const failingOpenAI = {
    chat: {
      completions: {
        create: async () => ({ choices: [{ message: { content: "not json" } }] }),
      },
    },
  } as unknown as OpenAI;

  const failCall = makeLlmCaller({ openaiClient: failingOpenAI });
  await assert.rejects(
    () => failCall({ schema: SampleSchema, system: "Return json.", user: "Prompt", model: "fast" }),
    /Model did not return valid JSON after a retry: No JSON object found in the model reply/,
  );
});
