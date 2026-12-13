import { apiFetch, apiRequest } from '../lib/api';

export interface LiveCoachVoice {
  id: string;
  name: string;
  description?: string;
  language?: string;
  accent?: string;
  style?: string;
}

export function getLiveCoachVoices(search: string, page: number, selected: string, signal: AbortSignal) {
  const query = new URLSearchParams({ search, page: String(page), selected });
  return apiRequest<{
    voices: LiveCoachVoice[];
    hasNextPage: boolean;
    defaultVoice: string;
    selectedVoice: LiveCoachVoice | null;
  }>(`/ai/live/voices?${query}`, { signal, silent: true });
}

export type CoachMode = 'learn' | 'fix' | 'mastery' | 'find_bug' | 'repo_fix' | 'counterexample';
export type AiMode = CoachMode | 'editor' | 'debrief' | 'concept' | 'live_coach' | 'autocomplete' | 'adaptive_coach';
export interface InlineCompletionRequest {
  language: string;
  fileName?: string;
  prefix: string;
  suffix: string;
  completionStyle: 'smart' | 'single_line';
  triggerKind: 'automatic' | 'explicit';
}

export function requestInlineCompletion(payload: InlineCompletionRequest, signal: AbortSignal) {
  return apiRequest<{ completion: string; cached: boolean }>('/ai/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
    silent: true,
  });
}

export interface TopicSuggestionItem {
  id: string;
  label: string;
  category: 'Concept' | 'Problem' | 'Path' | 'Feature';
  prompt: string;
}

export interface TopicSuggestResponse {
  onTopic: boolean;
  suggestions: TopicSuggestionItem[];
  cached: boolean;
}

export function requestTopicSuggestions(
  payload: { mode: 'concept'; query: string },
  signal: AbortSignal,
) {
  return apiRequest<TopicSuggestResponse>('/ai/suggest', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
    silent: true,
  });
}

export type HintLevel = 0 | 1 | 2 | 3 | 4;
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
export type AiChatModelId =
  | 'auto'
  | 'gemini-4-hydrogen'
  | 'gemini-3.8-flash'
  | 'gemini-3.5-flash-lite'
  | 'openai/gpt-oss-120b'
  | 'openai/gpt-oss-20b';

export interface AiChatModelOption {
  id: AiChatModelId;
  label: string;
  providerLabel: string;
  description: string;
  supportedEfforts: readonly ReasoningEffort[];
}

export const AI_CHAT_MODEL_OPTIONS: readonly AiChatModelOption[] = [
  {
    id: 'auto',
    label: 'Auto',
    providerLabel: 'Smart routing',
    description: 'Automatically selects the best model and reasoning depth using minimal tokens.',
    supportedEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    providerLabel: 'Google',
    description: 'Flagship Gemini reasoning model (supports up to XHigh).',
    supportedEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    providerLabel: 'Google',
    description: 'Fast balanced Gemini model (up to High).',
    supportedEfforts: ['minimal', 'low', 'medium', 'high'],
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    providerLabel: 'Google',
    description: 'Lightweight high-speed Gemini model (up to High).',
    supportedEfforts: ['minimal', 'low', 'medium', 'high'],
  },
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    providerLabel: 'Groq',
    description: 'OpenAI 120B open-weight model on Groq (Low to High).',
    supportedEfforts: ['low', 'medium', 'high'],
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    providerLabel: 'Groq',
    description: 'OpenAI 20B fast open-weight model on Groq (Low to High).',
    supportedEfforts: ['low', 'medium', 'high'],
  },
] as const;

export function getChatModelOption(modelId?: AiChatModelId): AiChatModelOption {
  return AI_CHAT_MODEL_OPTIONS.find((item) => item.id === modelId) ?? AI_CHAT_MODEL_OPTIONS[0];
}

export function clampReasoningEffortForModel(
  modelId: AiChatModelId | undefined,
  effort: ReasoningEffort,
): ReasoningEffort {
  const supported = getChatModelOption(modelId).supportedEfforts;
  if (supported.includes(effort)) return effort;
  if (effort === 'xhigh') return supported.includes('high') ? 'high' : supported[supported.length - 1];
  if (effort === 'minimal') return supported.includes('low') ? 'low' : supported[0];
  return supported[supported.length - 1];
}

export type FeedbackRating = 'up' | 'down' | 'flag';
export type StudioTask = 'clue' | 'hint' | 'drill' | 'benchmark' | 'patch';
export interface StudioFile { path: string; content: string }
export interface StudioEdit { path: string; oldText: string; newText: string }

export interface HintLadder {
  allowedHintLevel: HintLevel;
  isAssisted: boolean;
  masteryDiagnosed?: boolean;
  hints: Array<{ level: HintLevel; body: string }>;
}

export interface AiDryRunRow {
  step: string;
  state: string;
  note?: string;
}

export interface AiCounterexampleInsight {
  input: string;
  expected: string;
  actual: string;
  reason: string;
  verified: boolean;
  dryRunRows?: AiDryRunRow[];
}

export interface AiTraceMarker {
  stepIndex?: number;
  line: number;
  label: string;
  detail?: string;
}

export interface AiComplexityComparison {
  userBigO: string;
  targetBigO: string;
  summary: string;
}

export interface AiStructuredInsights {
  counterexample?: AiCounterexampleInsight;
  traceMarkers?: AiTraceMarker[];
  complexityComparison?: AiComplexityComparison;
  recommendedProblemIds?: string[];
}

export interface CoachResult {
  text: string;
  ok: boolean;
  verified: boolean | null;
  suggestedCode?: string | null;
  suggestedEdits?: StudioEdit[];
  insights?: AiStructuredInsights;
  sources?: Array<{ title: string; path: string }>;
  isAssisted: boolean;
  effectiveHintLevel: HintLevel;
  allowedHintLevel: HintLevel;
  maskedSecrets: string[];
  cacheStatus: string;
  usageId?: string;
  model?: string;
}

export interface CoachRequest {
  prompt: string;
  model?: AiChatModelId;
  problemId?: string;
  language?: string;
  contestId?: string;
  roundId?: string;
  assessmentId?: string;
  completionReceipt?: string;
  code?: string;
  logs?: string;
  studioTask?: StudioTask;
  drillLine?: number;
  files?: StudioFile[];
  requestedHintLevel?: HintLevel;
  confirmAssistedReveal?: boolean;
  deeperReasoning?: boolean;
  reasoningEffort?: ReasoningEffort;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface CoachStatus {
  globalEnabled: boolean;
  plan?: 'free' | 'pro' | 'premium';
  isProctoredSession?: boolean;
  liveAvailable: boolean;
  liveCoach?: {
    enabled: boolean;
    voiceCreditPerMinute: number;
    screenCreditPerMinute: number;
    supportsDeeperReasoning: boolean;
    maxSessionSeconds: number;
  };
  disabledModes: Partial<Record<AiMode, boolean>>;
  creditCosts: Record<AiMode, number>;
  credits: { limit: number; used: number; remaining: number };
}

export interface AdaptiveBrainAxis {
  id: string;
  label: string;
  score: number;
  attempts: number;
  solved: number;
  status: 'strong' | 'building' | 'gap';
}

export interface AdaptiveBrainFailureSignature {
  outcome: string;
  count: number;
  label: string;
  guidance: string;
}

export interface AdaptiveBrainRecommendation {
  problemId: string;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  topic: string;
  reason: string;
  estimatedMinutes: number;
}

export interface AdaptiveBrainProfile {
  plan: 'free' | 'pro' | 'premium';
  overallReadiness: number;
  axes: AdaptiveBrainAxis[];
  failureSignatures: AdaptiveBrainFailureSignature[];
  recommendations: AdaptiveBrainRecommendation[];
  aiAssistStats: {
    recentCoachCalls: number;
    verifiedFixesCount: number;
    deepRoadmapUnlocked: boolean;
  };
  generatedAt: string;
}

export const getCoachStatus = (signal?: AbortSignal) =>
  apiRequest<CoachStatus>('/ai/status', { signal, silent: true });

export const getAdaptiveBrainProfile = (signal?: AbortSignal) =>
  apiRequest<AdaptiveBrainProfile>('/ai/brain/profile', { signal, silent: true });

export const getHintLadder = (problemId: string, signal?: AbortSignal) =>
  apiRequest<HintLadder>('/ai/hints/' + encodeURIComponent(problemId), { signal, silent: true });

export function recordMasteryCoachDiagnosis(problemId: string, pattern: string, signal?: AbortSignal) {
  return apiRequest('/ai/mastery/' + encodeURIComponent(problemId) + '/diagnosis', {
    method: 'POST',
    body: JSON.stringify({ pattern }),
    signal,
    silent: true,
  });
}

export function sendCoachFeedback(feedback: {
  usageId?: string;
  feature: CoachMode;
  problemId: string;
  rating: FeedbackRating;
  reason?: string;
}) {
  return apiRequest('/ai/feedback', { method: 'POST', body: JSON.stringify(feedback), silent: true });
}

export interface EditorDiagnostic {
  lineNumber: number;
  severity: 'error' | 'warning';
  comment: string;
}

export interface EditorRewrite {
  startLine: number;
  endLine: number;
  oldText: string;
  newText: string;
  explanation: string;
  lineNotes?: { lineNumber: number; comment: string }[];
}

export type EditorAgentAction =
  | { type: 'debug'; diagnostics: EditorDiagnostic[] }
  | { type: 'rewrite'; edits: EditorRewrite[]; autoRun?: boolean; stdin?: string }
  | { type: 'execute'; stdin?: string; appendToPending?: boolean };

export interface EditorAgentRequest {
  prompt: string;
  code: string;
  language: string;
  singleAttempt?: boolean;
  selection?: { startLine: number; endLine: number };
  fileName?: string;
  problem?: { title: string; statement: string; constraints?: string[] };
  testResults?: { summary: string; failures: { name: string; input?: string; expected?: string; actual?: string; error?: string }[] };
  assistMode?: 'coach' | 'full';
  consoleOutput?: string;
  consoleError?: string;
  pendingInputPrompt?: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  trackedMarkers: Pick<EditorDiagnostic, 'lineNumber' | 'severity'>[];
}

interface EditorAgentResult {
  summary: string;
  actions: EditorAgentAction[];
  maskedSecrets: string[];
  status: 'ok' | 'refused';
}

export async function streamEditorAgent(
  request: EditorAgentRequest,
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<EditorAgentResult> {
  const response = await apiFetch('/ai/editor/agent', {
    method: 'POST', headers: { Accept: 'text/event-stream' }, body: JSON.stringify(request), signal, silent: true,
  });
  for await (const { event, data } of readCoachEvents(response)) {
    if (event === 'delta') onDelta((data as { delta: string }).delta);
    if (event === 'done') return data as EditorAgentResult;
  }
  throw new Error('The editor assistant stream ended early. Please try again.');
}

export async function streamCoach(
  mode: AiMode,
  request: CoachRequest,
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<CoachResult> {
  const response = await apiFetch('/ai/' + mode, {
    method: 'POST',
    headers: { Accept: 'text/event-stream' },
    body: JSON.stringify(request),
    signal,
    silent: true,
  });
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const payload = await response.json().catch(() => null) as (CoachResult & { error?: { message?: string } }) | null;
    if (response.ok && payload && typeof payload.text === 'string') {
      if (payload.text) onDelta(payload.text);
      return payload;
    }
    throw new Error(payload?.error?.message || payload?.text || 'AI coaching is temporarily unavailable.');
  }
  for await (const { event, data } of readCoachEvents(response)) {
    if (event === 'delta') onDelta((data as { text: string }).text);
    if (event === 'done') return data as CoachResult;
  }
  throw new Error('The coaching stream ended early. Please try again.');
}

async function* readCoachEvents(response: Response) {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('The server did not return a coaching stream.');
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const lines = frame.split(/\r?\n/);
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (event && data) {
          const parsed: unknown = JSON.parse(data);
          if (event === 'error') {
            throw new Error((parsed as { message?: string }).message || 'AI coaching failed mid-stream. Please try again.');
          }
          yield { event, data: parsed };
        }
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
