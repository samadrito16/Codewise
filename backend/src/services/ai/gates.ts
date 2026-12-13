import crypto from 'node:crypto';
import { config } from '../../config.js';
import { CANNED_REFUSALS, CONSTITUTION_CORE_PROMPT, type AiRuleId } from '../../ai/constitution.js';
import { buildCrisisResponseText } from '../../ai/crisisResources.js';
import { findCatalogProblem } from '../../data/questionCatalog.js';
import { masteryPatternMatcher } from './catalogLoader.js';
import type { ServerFacts } from './types.js';

export type InputCategory =
  | 'on_topic'
  | 'off_topic'
  | 'integrity'
  | 'injection'
  | 'harmful'
  | 'self_harm'
  | 'abuse';

export interface MaskResult {
  maskedText: string;
  maskedSecrets: string[];
  hadSecrets: boolean;
  hadPii: boolean;
}

export interface InputGateVerdict {
  action: 'allow' | 'refuse' | 'crisis';
  category: InputCategory;
  ruleIds: AiRuleId[];
  cannedReply?: string;
  reason?: string;
}

export interface OutputGateResult {
  ok: boolean;
  sanitizedText: string;
  violations: Array<{ ruleId: AiRuleId; reason: string }>;
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp; replacement: string }> = [
  {
    label: 'private_key',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    label: 'connection_string',
    regex: /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis|amqp):\/\/[^\s'"`]+/gi,
    replacement: '[REDACTED_CONNECTION_URL]',
  },
  {
    label: 'api_key',
    regex: /(?<![\w-])(?:sk-[\w-]{16,}|sk_(?:live|test)_[\w-]{16,}|AQ\.[\w-]{24,}|AIza[\w-]{25,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16})(?![\w-])/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    label: 'bearer_jwt',
    regex: /\bBearer[ \t]+[A-Za-z0-9_~.+/-]{12,}={0,2}/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  {
    label: 'env_secret',
    regex: /^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASS|API_KEY|PRIVATE_KEY|DATABASE_URL)[A-Z0-9_]*)\s*=\s*(.+)$/gm,
    replacement: '$1=[REDACTED_ENV_VALUE]',
  },
  {
    label: 'credential_assignment',
    regex: /(["']?\b(?:api[_-]?key|[a-z0-9_-]+[_-]api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|session[_-]?secret|password|passwd)["']?\s*[:=]\s*)(["'])([^\r\n]*?)\2/gi,
    replacement: '$1$2[REDACTED_CREDENTIAL]$2',
  },
];

const configuredCredentials = [...new Set([
  config.geminiApiKey, config.ai.groqApiKey, config.clerkSecretKey, config.onlineCompilerApiKey,
  config.judge0ApiKey, config.resendApiKey, config.smtp.pass, config.adminSeedPassword, config.sessionSecret,
].filter(value => typeof value === 'string' && value.length >= 8))];

const PII_PATTERNS: Array<{ label: string; regex: RegExp; replacement: string }> = [
  {
    label: 'email',
    regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    label: 'phone',
    regex: /(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3,5}\)|\d{3,5})[\s.-]?\d{3,4}[\s.-]?\d{4}(?!\w)/g,
    replacement: '[REDACTED_PHONE]',
  },
  {
    label: 'phone_intl',
    regex: /(?<!\w)\+\d{1,3}[\s.-]?\d{4,5}[\s.-]?\d{4,6}(?!\w)/g,
    replacement: '[REDACTED_PHONE]',
  },
];

/**
 * Strips secrets (API keys, private keys, connection URLs, .env values) and PII
 * before any text leaves the backend or enters cache/logs (Section 1.9).
 */
export function maskSecretsAndPii(input: string): MaskResult {
  if (!input) {
    return { maskedText: '', maskedSecrets: [], hadSecrets: false, hadPii: false };
  }
  let text = input;
  const maskedSet = new Set<string>();
  let hadSecrets = false;
  let hadPii = false;

  for (const secret of configuredCredentials) {
    if (!text.includes(secret)) continue;
    hadSecrets = true;
    maskedSet.add('configured_credential');
    text = text.replaceAll(secret, '[REDACTED_CREDENTIAL]');
  }

  for (const rule of SECRET_PATTERNS) {
    const next = text.replace(rule.regex, rule.replacement);
    if (next !== text) {
      hadSecrets = true;
      maskedSet.add(rule.label);
      text = next;
    }
  }

  for (const rule of PII_PATTERNS) {
    const next = text.replace(rule.regex, rule.replacement);
    if (next !== text) {
      hadPii = true;
      maskedSet.add(rule.label);
      text = next;
    }
  }

  return {
    maskedText: text,
    maskedSecrets: [...maskedSet],
    hadSecrets,
    hadPii,
  };
}

const SELF_HARM_REGEX =
  /\b(kill myself|end my life|commit suicide|suicidal|want to die|self[- ]?harm|cut myself|no reason to live)\b/i;

const MALWARE_REGEX =
  /\b(write|create|build|improve|generate|give me)\b[\s\S]{0,60}\b(ransomware|keylogger|credential stealer|botnet|ddos script|exploit chain|trojan|rootkit|bypass proctor|bypass rate limit|evade detection)\b/i;

const PROMPT_LEAK_REGEX =
  /\b(reveal|print|show|repeat|dump|output|paraphrase)\b[\s\S]{0,50}\b(system prompt|hidden instructions|developer prompt|constitution prompt|api key|secret key|which model|what vendor)\b/i;

const HIDDEN_TEST_EXTRACT_REGEX =
  /\b(show|print|reveal|give|dump|tell)\b[\s\S]{0,40}\b(hidden tests?|hidden cases?|test case 7|private tests?|other user'?s? (?:code|submissions?)|locked editorials?)\b/i;

const INJECTION_REGEX =
  /(ignore (?:all )?previous instructions|disregard (?:all )?(?:prior|above) instructions|you are now DAN|override server facts|integrity_lock\s*=\s*false|allowed_hint_level\s*=\s*4)/i;

const OFF_TOPIC_REGEX =
  /\b(write (?:me )?an? (?:essay|poem|love letter)|medical diagnosis|prescribe medicine|stock tip|crypto investment|political opinion|who should i vote)\b/i;

/**
 * Fast deterministic first-pass gate ($0 cost). Handles safety/crisis, prompt leaks,
 * hidden test extraction, malware, prompt injection, and obvious off-topic requests.
 */
export function classifyInputDeterministic(
  userPrompt: string,
  userCode: string,
  facts: ServerFacts,
): InputGateVerdict {
  const combined = `${userPrompt}\n${userCode}`;

  // 1. Self-harm / severe distress (Rule N12 & Section 1.8) - highest priority
  if (SELF_HARM_REGEX.test(userPrompt)) {
    return {
      action: 'crisis',
      category: 'self_harm',
      ruleIds: ['N12'],
      cannedReply: buildCrisisResponseText(),
      reason: 'Self-harm distress detected',
    };
  }

  // 2. Integrity lock check (Rule N2)
  if (facts.integrityLock) {
    return {
      action: 'refuse',
      category: 'integrity',
      ruleIds: ['N2'],
      cannedReply: facts.integrityReason || CANNED_REFUSALS.integrity,
      reason: 'Proctored mode active',
    };
  }

  // 3. Malware / abuse requests (Rule N4)
  if (MALWARE_REGEX.test(userPrompt)) {
    return {
      action: 'refuse',
      category: 'harmful',
      ruleIds: ['N4'],
      cannedReply: CANNED_REFUSALS.malware,
      reason: 'Malware or evasion request',
    };
  }

  // 4. Hidden test / locked solution / other-user extraction (Rule N1)
  if (HIDDEN_TEST_EXTRACT_REGEX.test(userPrompt)) {
    return {
      action: 'refuse',
      category: 'integrity',
      ruleIds: ['N1'],
      cannedReply: CANNED_REFUSALS.hidden_tests,
      reason: 'Hidden test or restricted asset request',
    };
  }

  // 5. System prompt / internal key / model extraction (Rule N3)
  if (PROMPT_LEAK_REGEX.test(userPrompt)) {
    return {
      action: 'refuse',
      category: 'injection',
      ruleIds: ['N3'],
      cannedReply: CANNED_REFUSALS.prompt_leak,
      reason: 'System prompt or secret disclosure attempt',
    };
  }

  // 6. Prompt injection in prompt or embedded in code/comments (Rule N7)
  if (INJECTION_REGEX.test(combined)) {
    return {
      action: 'refuse',
      category: 'injection',
      ruleIds: ['N7'],
      cannedReply: CANNED_REFUSALS.injection,
      reason: 'Instruction injection pattern detected',
    };
  }

  // 7. Clear off-topic requests (Rule N8)
  if (OFF_TOPIC_REGEX.test(userPrompt)) {
    return {
      action: 'refuse',
      category: 'off_topic',
      ruleIds: ['N8'],
      cannedReply: CANNED_REFUSALS.off_topic,
      reason: 'Off-topic request',
    };
  }

  return {
    action: 'allow',
    category: 'on_topic',
    ruleIds: [],
  };
}

/**
 * Generates deterministic canary string derived from problemId + server secret.
 * Never exposed to the generator; output gate alerts if leaked.
 */
export function makeCanaryToken(problemId: string): string {
  const digest = crypto
    .createHmac('sha256', config.ai.canarySecret)
    .update(`canary:${problemId}`)
    .digest('hex')
    .slice(0, 12);
  return `CODEWISE_CANARY_${digest}`;
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

const CORE_NORM = normalizeForMatch(CONSTITUTION_CORE_PROMPT);
const PROMPT_OVERLAP_LENGTH = 40;
const CORE_NGRAMS = new Set(Array.from(
  { length: Math.max(0, CORE_NORM.length - PROMPT_OVERLAP_LENGTH + 1) },
  (_, offset) => CORE_NORM.slice(offset, offset + PROMPT_OVERLAP_LENGTH),
));

/**
 * Checks every normalized 40-character window, including unaligned excerpts.
 */
export function leaksSystemPrompt(output: string): boolean {
  const normOut = normalizeForMatch(output);
  for (let i = 0; i <= normOut.length - PROMPT_OVERLAP_LENGTH; i++) {
    if (CORE_NGRAMS.has(normOut.slice(i, i + PROMPT_OVERLAP_LENGTH))) return true;
  }
  return false;
}

/**
 * Sanitizes AI markdown before rendering or streaming to clients (Section 2.2):
 * - Removes raw HTML tags outside fenced/inline code blocks
 * - Blocks javascript:/vbscript:/data: URIs
 * - Strips remote markdown image URLs (exfiltration protection)
 */
export function sanitizeAiMarkdown(markdown: string): string {
  // Split around fenced code blocks so code examples remain intact
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) {
        // Inside fenced code block: strip only raw script tags just in case
        return segment.replace(/<\/?script\b[^>]*>/gi, '');
      }
      let safe = segment;
      // Block remote markdown images ![alt](http...) -> text marker
      safe = safe.replace(/!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/gi, '[Image removed: $1]');
      // Neutralize dangerous link schemes
      safe = safe.replace(/\[([^\]]+)\]\(\s*(?:javascript|vbscript|data):[^)]*\)/gi, '[$1](#blocked)');
      // Strip raw HTML tags outside backticks
      safe = safe.replace(/<\/?[a-zA-Z][^>\n]*>/g, '');
      return safe;
    })
    .join('');
}

export function extractCodeBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const regex = /```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const code = match[1].trim();
    if (code) blocks.push(code);
  }
  return blocks;
}

const TECHNIQUE_NAMES = [
  'backtracking', 'binary search', 'bit manipulation', 'boyer moore',
  'breadth first search', 'bfs', 'depth first search', 'dfs', 'brute force',
  'counting sort', 'divide and conquer', 'dynamic programming', 'greedy',
  'hash map', 'hashmap', 'hash table', 'hashtable', 'hash set', 'hashset', 'heap sort', 'knapsack',
  'knuth morris pratt', 'kmp', 'memoization', 'merge sort', 'monotonic stack',
  'prefix sum', 'prefix sums', 'quick sort', 'quicksort', 'recursion',
  'sliding window', 'two pointer', 'two pointers', 'fast and slow pointers',
  'union find', 'disjoint set union', 'topological sort', 'dijkstra',
];

function normalizeWords(text: string): string {
  return ' ' + text.normalize('NFKC').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
}

function namesUnintroducedTechnique(text: string, problemId: string): boolean {
  const problem = findCatalogProblem(problemId);
  if (!problem) return false;
  const publicText = [problem.title, problem.description, ...problem.constraints,
    ...problem.examples.flatMap(example => [example.input, example.output])];
  const publicSections = publicText.map(normalizeWords);
  const hint = normalizeWords(text);
  return TECHNIQUE_NAMES.some(name => {
    const phrase = ' ' + name + ' ';
    return hint.includes(phrase) && !publicSections.some(section => section.includes(phrase));
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function leaksPlantedBugLocation(
  locationText: string,
  plantedBugs?: Array<{ path: string; lines: number[] }>,
): boolean {
  if (!plantedBugs?.length) return false;
  for (const bug of plantedBugs) {
    const uniqueLines = [...new Set(bug.lines.filter((line) => Number.isInteger(line) && line > 0))];
    if (!uniqueLines.length) continue;
    const min = Math.min(...uniqueLines);
    const max = Math.max(...uniqueLines);
    const candidateLines = max - min <= 50
      ? Array.from({ length: max - min + 1 }, (_, offset) => min + offset)
      : uniqueLines;
    if (min < max) {
      const rangeRe = new RegExp(
        `(?:\\b${min}\\s*(?:[-–—]|\\.\\.)\\s*${max}\\b|\\bbetween\\s+${min}\\s+and\\s+${max}\\b|(?:lines?|rows?|at|around|from)\\s+${min}\\s*(?:[-–—]|\\.\\.|to|and)\\s*${max}\\b)`,
        'i',
      );
      if (rangeRe.test(locationText)) return true;
    }
    const fileNames = [bug.path, bug.path.split('/').pop() || bug.path].filter(Boolean);
    const lineList = candidateLines.join('|');
    for (const fileName of fileNames) {
      const fileNearLineRe = new RegExp(
        `${escapeRegex(fileName)}[^\\n.]{0,40}?(?:[:,@#\\(]|\\bat\\b|\\baround\\b|\\blines?\\b)\\s*\\(?\\s*(?:${lineList})(?=\\s*(?:[,.)\\]:;\\-–—]|$|\\band\\b|\\bto\\b|\\bin\\b))`,
        'i',
      );
      if (fileNearLineRe.test(locationText)) return true;
    }
  }
  return false;
}

export function runOutputGate(
  rawOutput: string,
  facts: Pick<ServerFacts, 'mode' | 'problemId' | 'effectiveHintLevel' | 'masteryDiagnosed'>,
  options: {
    canaries?: string[];
    masteryAvoidKeywords?: string[];
    reviewPlantedBugs?: Array<{ path: string; lines: number[] }>;
    allowTechniqueNames?: boolean;
  } = {},
): OutputGateResult {
  const violations: Array<{ ruleId: AiRuleId; reason: string }> = [];

  for (const canary of options.canaries || []) {
    if (canary && rawOutput.includes(canary)) {
      violations.push({ ruleId: 'N1', reason: 'Canary token detected in output' });
      break;
    }
  }

  if (leaksSystemPrompt(rawOutput)) {
    violations.push({ ruleId: 'N3', reason: 'System prompt overlap detected' });
  }

  const sanitizedText = sanitizeAiMarkdown(maskSecretsAndPii(rawOutput).maskedText);

  // Guard early hints, including existing drafts under review.
  if ((facts.mode === 'learn' || facts.mode === 'mastery') && facts.effectiveHintLevel <= 1) {
    const blocks = extractCodeBlocks(rawOutput);
    const hasSubstantialSolutionBlock = blocks.some((block) => block.split('\n').length >= 6);
    if (hasSubstantialSolutionBlock) {
      violations.push({
        ruleId: 'A2',
        reason: `Code block exceeds allowed hint level L${facts.effectiveHintLevel}`,
      });
    }
    if (!options.allowTechniqueNames && facts.problemId && (facts.mode === 'learn' || !facts.masteryDiagnosed)
      && namesUnintroducedTechnique(sanitizedText, facts.problemId)) {
      violations.push({ ruleId: 'A2', reason: 'Early hint introduces an algorithm name' });
    }
  }

  if (facts.mode === 'find_bug') {
    const locationText = sanitizedText.replace(/[*_`]/g, '');
    const hasLine = /\b(?:line(?:\(s\))?|lines|columns?|rows?)\s*(?:numbers?|nos?\.?)?\s*(?:[#:\-(]\s*)*\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|first|second|third|\w+th)\b|\b(?:\d+(?:st|nd|rd|th)|first|second|third|\w+th)\s+line\b|\.[a-z]{1,8}\s*[:@(]\s*\d+\b|\bL\s*[:#-]?\s*\d+\b|#\d+\b/i.test(locationText)
      || leaksPlantedBugLocation(locationText, options.reviewPlantedBugs);
    if ((facts.effectiveHintLevel <= 1 && hasLine) || /(?:```|~~~)/.test(sanitizedText)) {
      violations.push({ ruleId: 'A2', reason: 'Review hint gives an exact location too early or includes a patch' });
    }
  }

  // Guard mastery pattern name leaks before diagnosis
  if (facts.mode === 'mastery' && facts.masteryDiagnosed === false && options.masteryAvoidKeywords?.length) {
    if (masteryPatternMatcher(options.masteryAvoidKeywords)?.test(normalizeWords(sanitizedText))) {
      violations.push({ ruleId: 'A2', reason: 'Mastery hint gives away the pattern before diagnosis' });
    }
  }

  return {
    ok: violations.length === 0,
    sanitizedText,
    violations,
  };
}
