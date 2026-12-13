import type { AiProviderName, ModelTier } from '../types.js';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface GenerateParams {
  tier: ModelTier;
  systemStaticPrefix: string;
  problemStaticContext?: string;
  cacheSystemPrefix?: boolean;
  dynamicMessages: AiMessage[];
  maxOutputTokens: number;
  reasoningEffort?: ReasoningEffort;
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
  stopSequences?: string[];
  /** Caps provider-specific model retries for latency-sensitive requests such as autocomplete. */
  maxModelAttempts?: number;
  modelOverride?: string;
  providerOverride?: AiProviderName;
  signal?: AbortSignal;
  onToken?: (chunk: string) => void;
}

export interface GenerateResult {
  text: string;
  provider: AiProviderName;
  model: string;
  tier: ModelTier;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costMicroUsd: number;
}

export interface AiProvider {
  readonly name: AiProviderName;
  isConfigured(): boolean;
  generate(params: GenerateParams): Promise<GenerateResult>;
  embed?(text: string, signal?: AbortSignal): Promise<number[]>;
}

interface TokenRatesUsdPerMillion {
  input: number;
  cachedRead: number;
  output: number;
}

/**
 * Reference per-million token rates used for real-time cost ledger & daily circuit-breaker.
 */
const MODEL_RATES: Record<string, TokenRatesUsdPerMillion> = {
  // Gemini family
  'gemini-2.5-flash-lite': { input: 0.1, cachedRead: 0.025, output: 0.4 },
  'gemini-2.5-flash': { input: 0.3, cachedRead: 0.075, output: 2.5 },
  'gemini-2.5-pro': { input: 1.25, cachedRead: 0.31, output: 10.0 },
  'gemini-3.1-flash-lite': { input: 0.25, cachedRead: 0.025, output: 1.5 },
  'gemini-3.5-flash-lite': { input: 0.25, cachedRead: 0.025, output: 1.5 },
  'gemini-3.6-flash': { input: 1.5, cachedRead: 0.15, output: 7.5 },
  'gemini-3.7-flash': { input: 1.5, cachedRead: 0.15, output: 7.5 },
  'gemini-3.8-flash': { input: 1.5, cachedRead: 0.15, output: 7.5 },
  'gemini-3.8-flash-lite-tts': { input: 1.0, cachedRead: 0.1, output: 12.0 },
  'gemini-4-hydrogen': { input: 2.0, cachedRead: 0.2, output: 12.0 },
  // Groq GPT-OSS family
  'openai/gpt-oss-20b': { input: 0.075, cachedRead: 0.075, output: 0.30 },
  'openai/gpt-oss-120b': { input: 0.15, cachedRead: 0.15, output: 0.60 },
};

export function calculateCostMicroUsd(
  model: string,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
  reasoningTokens = 0,
): number {
  const modelId = model.replace(/^models\//, '');
  const rates = MODEL_RATES[modelId] || { input: 1.0, cachedRead: 0.25, output: 5.0 };
  const introductoryRate = (modelId === 'gemini-3.6-flash' || modelId === 'gemini-3.8-flash'
    || modelId === 'gemini-3.8-flash-lite-tts')
    && Date.now() < Date.UTC(2027, 0, 1) ? 0.5 : 1;
  const uncachedInput = Math.max(0, inputTokens - cachedInputTokens);
  const usd =
    (uncachedInput * rates.input +
      cachedInputTokens * rates.cachedRead +
      (outputTokens + reasoningTokens) * rates.output) /
    1_000_000;
  return Math.max(0, Math.round(usd * 1_000_000 * introductoryRate));
}
