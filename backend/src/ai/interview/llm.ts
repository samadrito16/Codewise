import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { z } from "zod";

export type LlmProvider = "gemini" | "groq";

export interface CallArgs<T> {
  schema: z.ZodType<T>;
  system: string;
  user: string;
  /** "strong" for analysis and evaluation, "fast" for live interview turns. Models come from env vars. */
  model: "strong" | "fast";
  maxTokens?: number;
  temperature?: number;
}

/** Every AI step takes this function, so tests can inject a fake and you can swap providers in one place. */
export type CallJson = <T>(args: CallArgs<T>) => Promise<T>;

export interface LlmCallerDeps {
  geminiClient?: GoogleGenAI;
  openaiClient?: OpenAI;
}

export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) throw new Error("No JSON object found in the model reply");
  return JSON.parse(body.slice(start, end + 1));
}

function modelFor(kind: "strong" | "fast"): string {
  const name = (kind === "strong" ? process.env.LLM_MODEL_STRONG : process.env.LLM_MODEL_FAST)?.trim();
  if (!name) throw new Error(`Set ${kind === "strong" ? "LLM_MODEL_STRONG" : "LLM_MODEL_FAST"} (see .env.example)`);
  return name;
}

export function resolveMaxOutputTokens(
  provider: LlmProvider,
  modelName: string,
  kind: "strong" | "fast",
  requestedMaxTokens?: number,
): number {
  const floor = kind === "strong" ? 4000 : 2000;
  const isReasoningOrPro =
    (provider === "groq" && /qwen|deepseek|r1|reasoning|gpt-oss/i.test(modelName)) ||
    (provider === "gemini" && /gemini.*pro/i.test(modelName));
  if (isReasoningOrPro) {
    return Math.max(requestedMaxTokens ?? 0, floor);
  }
  return requestedMaxTokens ?? floor;
}

export function makeLlmCaller(deps?: LlmCallerDeps): CallJson {
  const rawProvider = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (rawProvider !== "gemini" && rawProvider !== "groq") {
    throw new Error('Set LLM_PROVIDER to "gemini" or "groq" (see .env.example)');
  }
  const provider: LlmProvider = rawProvider;

  let geminiClient: GoogleGenAI | undefined = deps?.geminiClient;
  let openaiClient: OpenAI | undefined = deps?.openaiClient;

  if (provider === "gemini") {
    if (!geminiClient) {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) throw new Error("Set GEMINI_API_KEY (see .env.example)");
      geminiClient = new GoogleGenAI({ apiKey });
    }
  } else {
    if (!openaiClient) {
      const apiKey = process.env.GROQ_API_KEY?.trim();
      if (!apiKey) throw new Error("Set GROQ_API_KEY (see .env.example)");
      openaiClient = new OpenAI({
        apiKey,
        baseURL: "https://api.groq.com/openai/v1",
      });
    }
  }

  return async function callJson<T>(args: CallArgs<T>): Promise<T> {
    const modelName = modelFor(args.model);
    const maxOutputTokens = resolveMaxOutputTokens(provider, modelName, args.model, args.maxTokens);

    let user = args.user;
    let lastError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      let text = "";
      if (provider === "gemini") {
        const response = await geminiClient!.models.generateContent({
          model: modelName,
          contents: user,
          config: {
            systemInstruction: args.system,
            responseMimeType: "application/json",
            maxOutputTokens,
            ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
          },
        });
        text = response.text ?? "";
      } else {
        const hasJsonKeyword = /\bjson\b/i.test(args.system) || /\bjson\b/i.test(user);
        const systemContent = hasJsonKeyword ? args.system : `${args.system}\nReturn valid JSON.`;
        const completion = await openaiClient!.chat.completions.create({
          model: modelName,
          messages: [
            { role: "system", content: systemContent },
            { role: "user", content: user },
          ],
          response_format: { type: "json_object" },
          max_tokens: maxOutputTokens,
          ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
        });
        text = completion.choices[0]?.message?.content ?? "";
      }

      try {
        return args.schema.parse(extractJson(text));
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        user = `${args.user}\n\nYour previous reply was not valid: ${lastError}\nReturn ONLY the JSON object, matching the required format exactly.`;
      }
    }
    throw new Error(`Model did not return valid JSON after a retry: ${lastError}`);
  };
}
