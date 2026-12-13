import { createHash } from 'node:crypto';
import { ApiError, GoogleGenAI, ThinkingLevel, type GenerateContentConfig } from '@google/genai';
import { config } from '../../../config.js';
import { estimateTokens } from '../contextBuilder.js';
import type { ModelTier } from '../types.js';
import {
  calculateCostMicroUsd,
  type AiProvider,
  type GenerateParams,
  type GenerateResult,
} from './types.js';

const PREFIX_TTL_MS = 60_000;
const MAX_TRACKED_PREFIXES = 128;

interface PrefixCacheEntry {
  expiresAt: number;
  name?: Promise<string | undefined>;
}

export class GeminiProvider implements AiProvider {
  public readonly name = 'gemini' as const;
  private client: GoogleGenAI | null = null;
  private readonly promptPrefixes = new Map<string, PrefixCacheEntry>();
  private readonly failedModels = new Map<string, number>();
  private cacheCreationBlockedUntil = 0;

  public isConfigured(): boolean {
    return Boolean(config.ai.geminiApiKey);
  }

  private getClient(): GoogleGenAI {
    if (!config.ai.geminiApiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }
    this.client ??= new GoogleGenAI({ apiKey: config.ai.geminiApiKey });
    return this.client;
  }

  private resolveModels(tier: ModelTier, modelOverride?: string): string[] {
    const primary = modelOverride || config.ai.models.gemini[tier];
    const fallbacks = tier === 'frontier'
      ? ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
      : ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
    const now = Date.now();
    const candidates = [...new Set([primary, ...fallbacks].filter(Boolean))];
    const active = candidates.filter((model) => (this.failedModels.get(model) ?? 0) <= now);
    return active.length > 0 ? active : candidates;
  }

  private cachedPrefix(client: GoogleGenAI, model: string, instruction: string): PrefixCacheEntry | undefined {
    // Use headroom above Gemini's token minimum because the local estimate is character based.
    if (!/^(?:models\/)?gemini-(?:2\.5|3\.)/.test(model) || estimateTokens(instruction) < 1150) return;
    const now = Date.now();
    const key = createHash('sha256').update(JSON.stringify([model, instruction])).digest('hex');
    const entry = this.promptPrefixes.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (now < this.cacheCreationBlockedUntil) return;
      this.promptPrefixes.delete(key);
      if (this.promptPrefixes.size >= MAX_TRACKED_PREFIXES) {
        const oldest = this.promptPrefixes.keys().next();
        if (!oldest.done) this.promptPrefixes.delete(oldest.value);
      }
      // Record the first request and create remote storage only when the same prefix repeats.
      this.promptPrefixes.set(key, { expiresAt: now + PREFIX_TTL_MS });
      return;
    }
    if (!entry.name) {
      if (now < this.cacheCreationBlockedUntil) return;
      entry.expiresAt = now + PREFIX_TTL_MS - 5_000;
      entry.name = client.caches.create({
        model,
        config: {
          systemInstruction: instruction,
          ttl: '60s',
          httpOptions: { apiVersion: 'v1beta' },
          abortSignal: AbortSignal.timeout(4000),
        },
      }).then(cache => cache.name).catch(error => {
        if (error instanceof ApiError && [403, 429].includes(error.status)) {
          this.cacheCreationBlockedUntil = Date.now() + 300_000;
        }
        return undefined;
      });
    }
    return entry;
  }

  public async generate(params: GenerateParams): Promise<GenerateResult> {
    const client = this.getClient();
    const resolvedCandidates = this.resolveModels(params.tier, params.modelOverride);
    const maxModelAttempts = Number.isSafeInteger(params.maxModelAttempts) && (params.maxModelAttempts ?? 0) > 0
      ? params.maxModelAttempts!
      : resolvedCandidates.length;
    const candidates = resolvedCandidates.slice(0, maxModelAttempts);

    const systemParts = [params.systemStaticPrefix];
    if (params.problemStaticContext) {
      systemParts.push(params.problemStaticContext);
    }

    const contents = params.dynamicMessages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const thinkingBudget =
      params.reasoningEffort === 'xhigh' ? 4096
        : params.reasoningEffort === 'high' ? 2048
        : params.reasoningEffort === 'medium' ? 512 : 0;

    const systemInstruction = systemParts.join('\n\n');

    let lastErr: unknown;
    for (let idx = 0; idx < candidates.length; idx++) {
      const model = candidates[idx];
      if (params.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const generationConfig: GenerateContentConfig = {
        systemInstruction,
        maxOutputTokens: params.maxOutputTokens,
        temperature: params.temperature ?? 0.2,
        abortSignal: params.signal,
        stopSequences: params.stopSequences,
      };

      if (/^(?:models\/)?gemini-(?:3|4)[.-]/.test(model)) {
        const isGemini4 = /^(?:models\/)?gemini-4[.-]/.test(model);
        const thinkingLevel = params.reasoningEffort === 'minimal' && !model.includes('pro') ? ThinkingLevel.MINIMAL
          : params.reasoningEffort === 'xhigh' ? (isGemini4 ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH)
          : params.reasoningEffort === 'high' ? ThinkingLevel.HIGH
          : params.reasoningEffort === 'medium' && !model.includes('3.1-pro') ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
        generationConfig.thinkingConfig = { thinkingLevel };
        // Gemini 3/4 draws reasoning tokens and visible output from the same output budget.
        const reasoningAllowance = thinkingLevel === ThinkingLevel.XHIGH ? 4096
          : thinkingLevel === ThinkingLevel.HIGH ? 3072
          : thinkingLevel === ThinkingLevel.MEDIUM ? 1536 : thinkingLevel === ThinkingLevel.MINIMAL ? 0 : 512;
        generationConfig.maxOutputTokens = params.maxOutputTokens + reasoningAllowance;
      } else if (!model.includes('lite') || params.reasoningEffort === 'minimal') {
        generationConfig.thinkingConfig = { thinkingBudget };
      }
      if (params.jsonSchema) {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseJsonSchema = params.jsonSchema;
      }

      let emittedAnyToken = false;
      try {
        const prefix = params.cacheSystemPrefix && !params.signal?.aborted
          ? this.cachedPrefix(client, model, systemInstruction) : undefined;
        const cachedContent = await prefix?.name;
        const runRequest = async (generationOptions: GenerateContentConfig) => {
          const request = { model, contents, config: generationOptions };
          return params.onToken
            ? await client.models.generateContentStream(request)
            : [await client.models.generateContent(request)];
        };
        let responses;
        try {
          responses = await runRequest(cachedContent
            ? { ...generationConfig, systemInstruction: undefined, cachedContent, httpOptions: { apiVersion: 'v1beta' } }
            : generationConfig);
        } catch (error) {
          if (!prefix || !cachedContent || params.signal?.aborted
            || !(error instanceof ApiError) || ![400, 403, 404].includes(error.status)) throw error;
          prefix.name = Promise.resolve(undefined);
          responses = await runRequest(generationConfig);
        }

        let fullText = '';
        let inputTokens = 0;
        let cachedInputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;

        for await (const chunk of responses) {
          if (params.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const delta = chunk.text || '';
          if (delta) {
            emittedAnyToken = true;
            fullText += delta;
            params.onToken?.(delta);
          }
          const usage = chunk.usageMetadata;
          if (usage) {
            inputTokens = usage.promptTokenCount ?? inputTokens;
            cachedInputTokens = usage.cachedContentTokenCount ?? cachedInputTokens;
            outputTokens = usage.candidatesTokenCount ?? outputTokens;
            reasoningTokens = usage.thoughtsTokenCount ?? reasoningTokens;
          }
        }

        if (!fullText.trim()) {
          throw new Error(`Gemini model '${model}' returned an empty response`);
        }

        return {
          text: fullText,
          provider: 'gemini',
          model,
          tier: params.tier,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningTokens,
          costMicroUsd: calculateCostMicroUsd(
            model,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            reasoningTokens,
          ),
        };
      } catch (err: any) {
        if (err?.name === 'AbortError' || params.signal?.aborted || emittedAnyToken) {
          throw err;
        }
        lastErr = err;
        const status = err instanceof ApiError ? err.status : undefined;
        if (status === 404) {
          this.failedModels.set(model, Date.now() + 600_000);
        } else if (status === 429) {
          this.failedModels.set(model, Date.now() + 60_000);
        }
        const retryable = status === undefined || [404, 429, 500, 502, 503, 504].includes(status);
        if (!retryable || idx === candidates.length - 1) {
          throw err;
        }
        console.warn(`[GeminiProvider] Model '${model}' failed (${status ?? 'error'}), falling back to next candidate.`);
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  public async embed(text: string, signal?: AbortSignal): Promise<number[]> {
    const client = this.getClient();
    const model = config.ai.models.gemini.embedding;
    const usesTaskPrompt = /^(?:models\/)?gemini-embedding-2(?:$|-)/.test(model);
    const res = await client.models.embedContent({
      model,
      contents: usesTaskPrompt ? 'task: sentence similarity | query: ' + text : text,
      config: { outputDimensionality: 1024, abortSignal: signal,
        ...(!usesTaskPrompt && { taskType: 'SEMANTIC_SIMILARITY' }) },
    });
    const values = res.embeddings?.[0]?.values;
    if (!values || values.length === 0) {
      throw new Error('Gemini embedding returned empty vector');
    }
    return values;
  }
}
