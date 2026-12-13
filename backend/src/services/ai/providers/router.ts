import { config } from '../../../config.js';
import { logEvent } from '../../../observability.js';
import type { AiMode, AiProviderName, ModelTier, ServerFacts } from '../types.js';
import { GeminiProvider } from './geminiProvider.js';
import { GroqProvider } from './groqProvider.js';
import type { AiProvider, GenerateParams, GenerateResult, ReasoningEffort } from './types.js';

export const AI_CHAT_MODELS = [
  'auto',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
] as const;

export type AiChatModelId = (typeof AI_CHAT_MODELS)[number];

export const MODEL_REASONING_LEVELS: Record<AiChatModelId, readonly ReasoningEffort[]> = {
  auto: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  'gemini-4-hydrogen': ['minimal', 'low', 'medium', 'high', 'xhigh'],
  'gemini-3.8-flash': ['minimal', 'low', 'medium', 'high'],
  'gemini-3.5-flash-lite': ['minimal', 'low', 'medium', 'high'],
  'openai/gpt-oss-120b': ['low', 'medium', 'high'],
  'openai/gpt-oss-20b': ['low', 'medium', 'high'],
};

export function clampReasoningEffortForModel(
  modelId: AiChatModelId | undefined,
  effort: ReasoningEffort | undefined,
): ReasoningEffort | undefined {
  if (!effort) return undefined;
  const supported = MODEL_REASONING_LEVELS[modelId ?? 'auto'];
  if (supported.includes(effort)) return effort;
  if (effort === 'xhigh') return supported.includes('high') ? 'high' : supported[supported.length - 1];
  if (effort === 'minimal') return supported.includes('low') ? 'low' : supported[0];
  return supported[supported.length - 1];
}

const DEEP_QUERY_RE = /\b(dynamic programming|dp|segment tree|fenwick|bitmask|dijkstra|bellman|topological|proof|invariant|concurrency|deadlock|architecture|system design|optimi[sz]e|time complexity|space complexity|trade-?off|recursion|backtrack|np-?hard|trie|kmp|red-black|b-tree)\b/i;
const CODING_QUERY_RE = /\b(code|debug|bug|error|snippet|function|loop|array|string|hash|stack|queue|heap|tree|graph|python|javascript|typescript|java|c\+\+|rust|go|sql|implement|write)\b/i;

export function resolveChatModelSelection(params: {
  requestedModel?: AiChatModelId;
  prompt: string;
  codeLength?: number;
  historyLength?: number;
  deeperReasoning?: boolean;
  reasoningEffort?: ReasoningEffort;
  hasGemini: boolean;
  hasGroq: boolean;
}): { provider: AiProviderName; modelOverride: string; tier: ModelTier; reasoningEffort?: ReasoningEffort } {
  const {
    requestedModel,
    prompt,
    codeLength = 0,
    historyLength = 0,
    deeperReasoning = false,
    reasoningEffort,
    hasGemini,
    hasGroq,
  } = params;

  if (requestedModel && requestedModel !== 'auto') {
    if (requestedModel.startsWith('openai/')) {
      return {
        provider: 'groq',
        modelOverride: requestedModel,
        tier: requestedModel === 'openai/gpt-oss-120b' ? 'frontier' : 'small',
        reasoningEffort: clampReasoningEffortForModel(requestedModel, reasoningEffort),
      };
    }
    const modelOverride = requestedModel === 'gemini-4-hydrogen'
      ? config.ai.models.gemini.hydrogen
      : requestedModel === 'gemini-3.8-flash'
      ? config.ai.models.gemini.frontier
      : config.ai.models.gemini.small;
    return {
      provider: 'gemini',
      modelOverride,
      tier: requestedModel === 'gemini-4-hydrogen' ? 'frontier' : requestedModel === 'gemini-3.8-flash' ? 'mid' : 'small',
      reasoningEffort: clampReasoningEffortForModel(requestedModel, reasoningEffort),
    };
  }

  // Auto mode: prioritize minimal token usage without sacrificing answer quality.
  const isProofOrArchitecture = /\b(proof|invariant|architecture|system design|trade-?off)\b/i.test(prompt);
  const isDeepQuery = prompt.length > 320
    || codeLength > 1500
    || historyLength >= 4
    || DEEP_QUERY_RE.test(prompt);

  if (isDeepQuery) {
    if (deeperReasoning) {
      if (hasGemini && (isProofOrArchitecture || !hasGroq)) {
        return {
          provider: 'gemini',
          modelOverride: config.ai.models.gemini.hydrogen,
          tier: 'frontier',
          reasoningEffort: 'high',
        };
      }
      if (hasGroq) {
        return {
          provider: 'groq',
          modelOverride: 'openai/gpt-oss-120b',
          tier: 'frontier',
          reasoningEffort: 'high',
        };
      }
      return {
        provider: 'gemini',
        modelOverride: config.ai.models.gemini.hydrogen,
        tier: 'frontier',
        reasoningEffort: 'high',
      };
    }
    // Deeper reasoning OFF: keep quality high while minimizing reasoning tokens.
    if (hasGroq && !isProofOrArchitecture) {
      return {
        provider: 'groq',
        modelOverride: 'openai/gpt-oss-120b',
        tier: 'mid',
        reasoningEffort: 'low',
      };
    }
    if (hasGemini) {
      return {
        provider: 'gemini',
        modelOverride: config.ai.models.gemini.mid,
        tier: 'mid',
        reasoningEffort: 'low',
      };
    }
    return {
      provider: 'groq',
      modelOverride: 'openai/gpt-oss-120b',
      tier: 'mid',
      reasoningEffort: 'low',
    };
  }

  const isQuickQuery = prompt.length < 110
    && codeLength === 0
    && !DEEP_QUERY_RE.test(prompt);

  if (isQuickQuery) {
    if (hasGemini && (!deeperReasoning || !hasGroq)) {
      return {
        provider: 'gemini',
        modelOverride: config.ai.models.gemini.small,
        tier: 'small',
        reasoningEffort: deeperReasoning ? 'low' : 'minimal',
      };
    }
    if (hasGroq) {
      return {
        provider: 'groq',
        modelOverride: 'openai/gpt-oss-20b',
        tier: 'small',
        reasoningEffort: 'low',
      };
    }
    return {
      provider: 'gemini',
      modelOverride: config.ai.models.gemini.small,
      tier: 'small',
      reasoningEffort: deeperReasoning ? 'low' : 'minimal',
    };
  }

  // Standard coding / explanation query: leanest model + low/medium effort.
  if (hasGroq && CODING_QUERY_RE.test(prompt)) {
    const use120B = deeperReasoning && prompt.length > 180;
    return {
      provider: 'groq',
      modelOverride: use120B ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
      tier: use120B ? 'mid' : 'small',
      reasoningEffort: deeperReasoning ? 'medium' : 'low',
    };
  }
  if (hasGemini) {
    return {
      provider: 'gemini',
      modelOverride: deeperReasoning ? config.ai.models.gemini.mid : config.ai.models.gemini.small,
      tier: deeperReasoning ? 'mid' : 'small',
      reasoningEffort: deeperReasoning ? 'medium' : 'minimal',
    };
  }
  return {
    provider: 'groq',
    modelOverride: 'openai/gpt-oss-20b',
    tier: 'small',
    reasoningEffort: deeperReasoning ? 'medium' : 'low',
  };
}

export function selectTierForRequest(facts: ServerFacts, codeLength = 0): ModelTier {
  const isPaid = facts.userPlan === 'pro' || facts.userPlan === 'premium';
  if (facts.mode === 'repo_fix') {
    return codeLength > 4000 ? 'frontier' : 'mid';
  }
  if (isPaid && (facts.mode === 'counterexample' || facts.mode === 'adaptive_coach')) {
    return 'frontier';
  }
  if (facts.mode === 'concept') {
    return 'mid';
  }
  return 'mid';
}

export function selectReasoningEffort(mode: AiMode, tier: ModelTier): ReasoningEffort {
  if (tier === 'frontier' || mode === 'repo_fix') return 'high';
  if (mode === 'debrief' || mode === 'find_bug' || mode === 'fix' || mode === 'counterexample') return 'medium';
  return 'low';
}

export class ModelRouter {
  private providers: Record<AiProviderName, AiProvider>;

  constructor(customProviders?: Partial<Record<AiProviderName, AiProvider>>) {
    this.providers = {
      gemini: customProviders?.gemini ?? new GeminiProvider(),
      groq: customProviders?.groq ?? new GroqProvider(),
    };
  }

  public isProviderConfigured(name: AiProviderName): boolean {
    return Boolean(this.providers[name]?.isConfigured());
  }

  public getProviderOrder(preferred?: AiProviderName): AiProvider[] {
    const primaryName = preferred ?? config.ai.primaryProvider;
    const primary = this.providers[primaryName];
    const order: AiProvider[] = [];
    if (primary?.isConfigured()) order.push(primary);
    if (config.ai.fallbackProvider !== 'none') {
      const fallback = this.providers[config.ai.fallbackProvider];
      if (fallback && fallback !== primary && fallback.isConfigured()) {
        order.push(fallback);
      }
    }
    if (!preferred) return order;
    for (const candidate of Object.values(this.providers)) {
      if (candidate.isConfigured() && !order.includes(candidate)) {
        order.push(candidate);
      }
    }
    return order;
  }

  public hasAnyConfiguredProvider(): boolean {
    return this.getProviderOrder().length > 0;
  }

  public async generateWithFailover(params: GenerateParams, options?: { singleProvider?: boolean }): Promise<GenerateResult> {
    const order = this.getProviderOrder(params.providerOverride);
    if (order.length === 0) {
      throw new Error('NO_AI_PROVIDER_CONFIGURED');
    }

    let lastErr: unknown;
    for (const provider of options?.singleProvider ? order.slice(0, 1) : order) {
      if (params.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        return await provider.generate(params);
      } catch (err: any) {
        if (err?.name === 'AbortError' || params.signal?.aborted) {
          throw err;
        }
        lastErr = err;
        logEvent('warn', 'provider_failure', { provider: provider.name, operation: 'generate' });
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  public async embed(text: string, signal?: AbortSignal): Promise<number[] | null> {
    for (const provider of this.getProviderOrder()) {
      if (provider.embed) {
        try {
          signal?.throwIfAborted();
          return await provider.embed(text, signal);
        } catch {
          signal?.throwIfAborted();
          continue;
        }
      }
    }
    return null;
  }
}

export const defaultModelRouter = new ModelRouter();
