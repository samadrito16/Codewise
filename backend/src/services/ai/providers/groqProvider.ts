import { config } from '../../../config.js';
import type { ModelTier } from '../types.js';
import {
  calculateCostMicroUsd,
  type AiProvider,
  type GenerateParams,
  type GenerateResult,
} from './types.js';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';

interface GroqChatResponse {
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    delta?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

export class GroqProvider implements AiProvider {
  public readonly name = 'groq' as const;

  public isConfigured(): boolean {
    return Boolean(config.ai.groqApiKey);
  }

  private resolveModel(tier: ModelTier, modelOverride?: string): string {
    if (modelOverride) return modelOverride;
    return config.ai.models.groq[tier];
  }

  public async generate(params: GenerateParams): Promise<GenerateResult> {
    if (!config.ai.groqApiKey) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    const model = this.resolveModel(params.tier, params.modelOverride);
    const systemParts = [params.systemStaticPrefix];
    if (params.problemStaticContext) {
      systemParts.push(params.problemStaticContext);
    }
    if (params.jsonSchema) {
      systemParts.push(`Respond strictly with valid JSON matching this schema:\n${JSON.stringify(params.jsonSchema)}`);
    }

    // Groq GPT-OSS models accept only 'low' | 'medium' | 'high'.
    const reasoningEffort =
      params.reasoningEffort === 'minimal' ? 'low'
        : params.reasoningEffort === 'xhigh' ? 'high'
        : params.reasoningEffort ?? 'medium';

    const messages = [
      { role: 'system', content: systemParts.join('\n\n') },
      ...params.dynamicMessages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ];

    const stream = Boolean(params.onToken);
    const body: Record<string, unknown> = {
      model,
      messages,
      max_completion_tokens: params.maxOutputTokens + (reasoningEffort === 'high' ? 2048 : reasoningEffort === 'medium' ? 1024 : 512),
      temperature: params.temperature ?? 0.2,
      reasoning_effort: reasoningEffort,
      reasoning_format: 'hidden',
      stream,
      ...(params.stopSequences?.length ? { stop: params.stopSequences } : {}),
      ...(params.jsonSchema ? { response_format: { type: 'json_object' } } : {}),
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };

    const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.ai.groqApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`Groq request failed (${response.status}): ${errorText.slice(0, 200)}`);
    }

    if (!stream) {
      const payload = (await response.json()) as GroqChatResponse;
      const text = payload.choices?.[0]?.message?.content?.trim() || '';
      if (!text) {
        throw new Error(`Groq model '${model}' returned an empty response`);
      }
      const inputTokens = payload.usage?.prompt_tokens ?? 0;
      const cachedInputTokens = payload.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      const outputTokens = payload.usage?.completion_tokens ?? 0;
      const reasoningTokens = payload.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      const resolvedModel = payload.model || model;
      return {
        text,
        provider: 'groq',
        model: resolvedModel,
        tier: params.tier,
        inputTokens,
        cachedInputTokens,
        outputTokens,
        reasoningTokens,
        costMicroUsd: calculateCostMicroUsd(resolvedModel, inputTokens, cachedInputTokens, outputTokens, reasoningTokens),
      };
    }

    if (!response.body) {
      throw new Error('Groq stream did not return a response body');
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let fullText = '';
    let resolvedModel = model;
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let reasoningTokens = 0;

    try {
      while (true) {
        if (params.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);
          newlineIdx = buffer.indexOf('\n');
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let parsed: GroqChatResponse | undefined;
          try {
            parsed = JSON.parse(data) as GroqChatResponse;
          } catch {
            continue;
          }
          if (parsed.model) resolvedModel = parsed.model;
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            fullText += delta;
            params.onToken?.(delta);
          }
          if (parsed.usage) {
            inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
            cachedInputTokens = parsed.usage.prompt_tokens_details?.cached_tokens ?? cachedInputTokens;
            outputTokens = parsed.usage.completion_tokens ?? outputTokens;
            reasoningTokens = parsed.usage.completion_tokens_details?.reasoning_tokens ?? reasoningTokens;
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }

    if (!fullText.trim()) {
      throw new Error(`Groq model '${model}' returned an empty stream`);
    }

    return {
      text: fullText,
      provider: 'groq',
      model: resolvedModel,
      tier: params.tier,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningTokens,
      costMicroUsd: calculateCostMicroUsd(resolvedModel, inputTokens, cachedInputTokens, outputTokens, reasoningTokens),
    };
  }
}
