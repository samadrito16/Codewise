import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { MODE_MAX_OUTPUT_TOKENS } from '../../ai/constitution.js';
import { buildAutocompletePrompt } from '../../ai/prompts.js';
import { config } from '../../config.js';
import { db } from '../../db/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { normalizeLanguageId } from '../languageRegistry.js';
import { classifyInputDeterministic, maskSecretsAndPii, runOutputGate } from './gates.js';
import { defaultModelRouter, type ModelRouter } from './providers/router.js';
import { getAiRepository, type AiRepository } from './repository.js';
import { loadServerFacts, type ServerFactsInput } from './serverFacts.js';

export const autocompleteRequestSchema = z.object({
  language: z.string().min(1).max(40),
  fileName: z.string().min(1).max(80).optional(),
  prefix: z.string().max(12_000),
  suffix: z.string().max(4_000).default(''),
  completionStyle: z.enum(['smart', 'single_line']).default('single_line'),
  triggerKind: z.enum(['automatic', 'explicit']).default('automatic'),
});

type AutocompleteRequest = z.output<typeof autocompleteRequestSchema>;
type CompletionStyle = AutocompleteRequest['completionStyle'];
type AutocompleteInput = AutocompleteRequest & Pick<ServerFactsInput, 'user' | 'catalogUserId'> & { signal?: AbortSignal };

export function normalizeAutocompleteLanguage(language: string): string | undefined {
  const id = language.trim().toLowerCase();
  if (['html', 'css', 'json'].includes(id)) return id;
  if (id === 'python_pandas') return 'python';
  if (id === 'duckdb') return 'sql';
  return normalizeLanguageId(id);
}

const memoryCaches = new WeakMap<AiRepository, Map<string, { completion: string; expiresAt: number }>>();

function getRepoMemoryCache(repo: AiRepository) {
  let cache = memoryCaches.get(repo);
  if (!cache) {
    cache = new Map();
    memoryCaches.set(repo, cache);
  }
  return cache;
}

function readMemoryCache(repo: AiRepository, key: string, nowMs: number): string | undefined {
  const cache = getRepoMemoryCache(repo);
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= nowMs) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.completion;
}

function writeMemoryCache(repo: AiRepository, key: string, completion: string, nowMs: number): void {
  const cache = getRepoMemoryCache(repo);
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { completion, expiresAt: nowMs + 300_000 });
  if (cache.size > 400) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function allowsBlock(prefix: string, language: string): boolean {
  const lines = prefix.split(/\r?\n/);
  const rawLine = lines.at(-1) ?? '';
  const line = rawLine.trim();
  if (!line) {
    if (/^[ \t]+$/.test(rawLine)) return true;
    for (let i = lines.length - 2; i >= 0; i--) {
      const prev = lines[i].trim();
      if (!prev) continue;
      return /[{:]$/.test(prev)
        || /=>\s*$/.test(prev)
        || /\b(?:then|do|else|try|finally)\s*$/.test(prev)
        || /^(?:if|elif|else|for|while|switch|try|except|catch|def|class|struct|function|async\s+function|fn|func)\b/.test(prev);
    }
    return false;
  }
  const header = /^(?:#(?:\s*(?:include|define|if\w*|pragma)\b.*|\w*)|(?:import|from|using|use|package)\b.*)$/;
  const keywordSignature = /\b(?:def|function|async\s+function|fn|func|class|struct|interface|impl)\s+[A-Za-z_]\w*(?:\s*\(.*)?$/;
  const typedDeclaration = !/^(?:return|throw|new|yield|await|var|let|const)\s/.test(line)
    && /^(?:(?:public|private|protected|static|inline|virtual|constexpr|async|export|default)\s+)*(?:[\w*&:<>,\[\]]+\s+)+[A-Za-z_]\w*(?:\s*\([^;{}]*)?$/.test(line);
  return /[{:][ \t]*$/.test(line)
    || /=>\s*$/.test(line)
    || keywordSignature.test(line)
    || typedDeclaration
    || (language !== 'python' || !line.startsWith('#')) && header.test(line);
}

export function cleanAutocompleteOutput(raw: string, prefix: string, suffix: string, style: CompletionStyle): string {
  const normalized = raw.replace(/\r\n?|\u2028|\u2029/g, '\n');
  const fenced = normalized.match(/^[\t \n]*(?:`{3,}|~{3,})[^\n]*\n([\s\S]*)$/);
  let text = fenced ? fenced[1].replace(/\n[\t ]*(?:`{3,}|~{3,})[\t \n]*$/, '') : normalized;
  const markerAt = text.search(/<\/?(?:prefix|suffix|cursor|completion)\s*>|<\|(?:fim[_-](?:prefix|suffix|middle)|endoftext)\|>|<fim_(?:prefix|suffix|middle)>/i);
  if (markerAt >= 0) text = text.slice(0, markerAt);
  if (/^[\t ]*(?:`{3,}|~{3,})/.test(text)) return '';

  const line = prefix.split(/\r?\n/).at(-1) ?? '';
  const fragment = line.match(/[\w$]+$/)?.[0] ?? '';
  for (const echoedPrefix of [prefix, line, line.trimStart(), fragment]) {
    if (echoedPrefix.trim() && text.startsWith(echoedPrefix)) {
      text = text.slice(echoedPrefix.length);
      break;
    }
  }
  if (style === 'single_line') {
    const trimmedLeading = text.replace(/^\n+/, '');
    const firstNonEmpty = trimmedLeading.split('\n').find((part) => part.trim().length > 0) ?? '';
    text = line.trim().length > 0 ? firstNonEmpty : (trimmedLeading.split('\n')[0] || firstNonEmpty);
  } else {
    text = text.split('\n').slice(0, 16).join('\n');
  }
  for (let length = Math.min(text.length, suffix.length); length > 0; length--) {
    const overlap = suffix.slice(0, length);
    if (overlap.trim() && text.endsWith(overlap)) {
      text = text.slice(0, -length);
      break;
    }
  }

  const masked = maskSecretsAndPii(text);
  return text.trim() && masked.maskedText === text && !/\[REDACTED_[A-Z_]+\]/.test(text) ? text : '';
}

const unavailable = () => new AppError('AI autocomplete is temporarily unavailable.', 503, 'AUTOCOMPLETE_UNAVAILABLE');

export async function executeAutocompleteRequest(input: AutocompleteInput, deps: {
  repo?: AiRepository;
  router?: Pick<ModelRouter, 'hasAnyConfiguredProvider' | 'generateWithFailover'>;
  now?: () => number;
} = {}): Promise<{ completion: string; cached: boolean }> {
  const now = deps.now ?? Date.now;
  const started = now();
  const assertIntegrity = () => {
    if (db.hasActiveAiProctorSession(input.catalogUserId, now())) {
      throw new AppError('AI autocomplete is disabled during an active proctored session.', 403, 'INTEGRITY_LOCK');
    }
  };
  assertIntegrity();
  const repo = deps.repo ?? getAiRepository();
  const router = deps.router ?? defaultModelRouter;
  if (!config.ai.enabled || !router.hasAnyConfiguredProvider()) throw unavailable();
  const [flags, todaySpend, facts] = await Promise.all([
    repo.getRuntimeFlags(),
    repo.getTodaySpendMicroUsd(),
    loadServerFacts({ catalogUserId: input.catalogUserId, user: input.user, mode: 'autocomplete', nowMs: started }),
  ]);
  assertIntegrity();
  if (!flags.globalEnabled || flags.disabledModes.autocomplete || todaySpend >= flags.dailySpendCapMicroUsd) {
    throw unavailable();
  }

  const language = normalizeAutocompleteLanguage(input.language);
  if (!language) throw new AppError('Unsupported autocomplete language.', 400, 'UNSUPPORTED_LANGUAGE');
  const maskedPrefix = maskSecretsAndPii(input.prefix).maskedText;
  const maskedSuffix = maskSecretsAndPii(input.suffix).maskedText;
  // A cursor inside a secret or personal identifier can split a single match across both fields.
  if (maskSecretsAndPii(input.prefix + input.suffix).maskedText !== maskedPrefix + maskedSuffix) {
    return { completion: '', cached: false };
  }
  const prefix = maskedPrefix.slice(-4_000);
  const suffix = maskedSuffix.slice(0, 1_500);
  const fileName = input.fileName ? maskSecretsAndPii(input.fileName).maskedText : undefined;
  const completionStyle = input.completionStyle === 'smart' && allowsBlock(prefix, language) ? 'smart' : 'single_line';
  const context = { language, fileName, prefix, suffix, completionStyle } as const;
  const safe = classifyInputDeterministic(`${fileName ?? ''}\n${prefix}\n${suffix}`, '', facts);
  const usage = { userId: facts.userId, feature: 'autocomplete' as const, policyVersion: facts.policyVersion,
    verified: null, escalated: false };
  const recordLocal = (cacheStatus: 'exact_hit' | 'canned_refusal', ruleIds: typeof safe.ruleIds = []) => repo.recordUsage({
    ...usage, provider: 'none', model: 'none', tier: 'small', ruleIds, cacheStatus,
    inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, costMicroUsd: 0,
    latencyMs: now() - started,
  });
  if (safe.action !== 'allow') {
    await recordLocal('canned_refusal', safe.ruleIds);
    return { completion: '', cached: false };
  }
  if (!prefix.trim() && !suffix.trim() && input.triggerKind === 'automatic') return { completion: '', cached: false };

  const hash = createHash('sha256').update(JSON.stringify([facts.userId, context])).digest('hex');
  const key = `autocomplete-v2:${facts.policyVersion}:${completionStyle}:${language}:${hash}`;
  const memHit = readMemoryCache(repo, key, started);
  const cachedCompletion = memHit ?? (await repo.getExactCache(key))?.response.completion;
  if (typeof cachedCompletion === 'string') {
    if (memHit === undefined) writeMemoryCache(repo, key, cachedCompletion, started);
    await recordLocal('exact_hit');
    assertIntegrity();
    return { completion: cachedCompletion, cached: true };
  }

  input.signal?.throwIfAborted();
  assertIntegrity();
  const utcDay = new Date(started).toISOString().slice(0, 10);
  const limit = config.ai.dailyAutocompleteLimits[facts.isAuthenticated ? facts.userPlan : 'guest'];
  const quota = await repo.reserveAutocompleteQuotaAtomic(facts.userId, utcDay, Number.isSafeInteger(limit) ? Math.max(0, limit) : 0);
  if (!quota.allowed) throw new AppError('Daily autocomplete limit reached. It resets at midnight UTC.', 429, 'AUTOCOMPLETE_LIMIT_REACHED');
  input.signal?.throwIfAborted();
  assertIntegrity();

  const nonce = randomBytes(12).toString('hex');
  const { text, ...generation } = await router.generateWithFailover({
    ...buildAutocompletePrompt({ ...context, nonce }),
    tier: 'small', reasoningEffort: 'minimal', temperature: 0.1,
    maxModelAttempts: 2,
    maxOutputTokens: completionStyle === 'single_line' ? 64 : MODE_MAX_OUTPUT_TOKENS.autocomplete,
    signal: input.signal,
  }).catch((err) => {
    if (err?.name === 'AbortError' || input.signal?.aborted) throw err;
    throw unavailable();
  });

  const gate = runOutputGate(text, facts, { canaries: [nonce] });
  const safety = classifyInputDeterministic(text, '', facts);
  const completion = gate.ok && safety.action === 'allow' && maskSecretsAndPii(text).maskedText === text
    && !/\[REDACTED_[A-Z_]+\]/.test(text)
    ? cleanAutocompleteOutput(text, prefix, suffix, completionStyle) : '';
  const shouldCache = gate.ok && safety.action === 'allow';
  if (shouldCache) writeMemoryCache(repo, key, completion, now());
  await Promise.all([
    repo.recordUsage({
      ...usage, ...generation, cacheStatus: 'miss', latencyMs: now() - started,
      ruleIds: [...new Set([...safety.ruleIds, ...gate.violations.map(violation => violation.ruleId)])],
    }),
    shouldCache ? repo.setExactCache(key, { completion }, facts.policyVersion, 300) : Promise.resolve(),
  ]);
  input.signal?.throwIfAborted();
  assertIntegrity();
  return { completion, cached: false };
}
