/**
 * Code-enforced realism checks for one interviewer message.
 * Prompts ask the model to sound human; this makes sure it actually did before the user sees it.
 */
export type Severity = "error" | "warn";
export interface Violation {
  rule: string;
  severity: Severity;
  detail: string;
}
export interface LintContext {
  lastCandidateAnswer?: string;
  previousInterviewerMessages?: string[];
  /** Soft word limit. Above it is a warning; above 1.6x it is an error. Default 45. */
  maxWords?: number;
  /** When true, a message with no question or request is flagged. */
  expectQuestion?: boolean;
}
export interface LintResult {
  ok: boolean;
  violations: Violation[];
}

const SUPERLATIVE_PRAISE =
  /\b(great|excellent|fantastic|wonderful|amazing|brilliant|superb|perfect|awesome)\b[^.?!]{0,20}\b(answer|point|response|example|explanation|job|work)\b|^\s*(great|excellent|fantastic|wonderful|amazing|brilliant|superb|perfect|awesome|well done|good job|nice one)\b/i;
const MILD_PRAISE = /\bthat'?s (a |an )?(really |very )?(good|interesting|nice|solid) (answer|point|example|question)\b/i;
const AI_TELLS =
  /\b(?:i appreciate (?:you|your)|thank you for (?:sharing|that|your|explaining)|thanks for sharing|let'?s dive|delve|i'?d be happy to|great question)\b|\b(?:certainly|absolutely|of course)[!,.]/i;
const AI_SELF = /\b(as an ai|i'?m an ai|i am an ai|language model)\b/i;
const ASKED_IF_AI = /\b(are you|r u)\b[^.?!]{0,25}\b(ai|bot|robot|human|real person|chatgpt|claude)\b/i;
const EVAL_LEAK =
  /\b(your (score|rating|performance)|i('d| would| will)? (rate|score|give you)|you (did|answered|performed) (really |very )?(well|poorly|badly|great)|that was (a |an )?(weak|strong|poor|good|bad) answer)\b/i;
const BULLET = /^\s*([-*\u2022]|\d+[.)])\s+\S/m;
const MARKDOWN = /(\*\*|__|`|^#{1,6}\s)/m;
const EMOJI = /\p{Extended_Pictographic}/u;
const STAGE_DIRECTION = /\([^)]*\b(smiles|nods|laughs|pauses|sighs|leans)\b[^)]*\)|\*[^*\n]+\*/i;
const REQUEST_WORDS = /\b(walk me through|tell me|describe|explain|talk me through|take me through|say more|go on)\b/i;

const wordsOf = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
const firstSentence = (t: string) => t.trim().split(/(?<=[.!?])\s+/)[0] ?? "";

function shingles(tokens: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= tokens.length; i++) out.add(tokens.slice(i, i + n).join(" "));
  return out;
}

function ackOf(t: string): string {
  const s = firstSentence(t);
  return wordsOf(s).length <= 4 && !s.trim().endsWith("?") ? norm(s).join(" ") : "";
}

function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  const union = new Set([...A, ...B]).size;
  return union === 0 ? 0 : inter / union;
}

export function lintInterviewerMessage(text: string, ctx: LintContext = {}): LintResult {
  const v: Violation[] = [];
  const add = (rule: string, severity: Severity, detail: string) => v.push({ rule, severity, detail });

  if (!text.trim()) {
    add("empty", "error", "The message is empty.");
    return { ok: false, violations: v };
  }

  // Tone
  if (SUPERLATIVE_PRAISE.test(text)) add("praise_inflation", "error", "Remove praise such as \"great answer\". Real interviewers rarely gush.");
  if (MILD_PRAISE.test(text)) add("mild_praise", "warn", "Avoid evaluating the answer out loud; just ask the next thing.");
  if (AI_TELLS.test(text)) add("ai_tell", "error", "Remove customer-service phrasing (\"thank you for sharing\", \"certainly\", \"I appreciate\").");
  if (AI_SELF.test(text) && !ASKED_IF_AI.test(ctx.lastCandidateAnswer ?? "")) add("ai_self_reference", "error", "Do not mention being an AI unless the candidate asked.");
  if (EVAL_LEAK.test(text)) add("evaluation_leak", "error", "Do not comment on the candidate's score or performance during the interview.");

  // Spoken-language format
  if (BULLET.test(text)) add("list_format", "error", "No bullet or numbered lists; speak in sentences.");
  if (MARKDOWN.test(text)) add("markdown", "error", "No markdown; this is spoken aloud.");
  if (EMOJI.test(text)) add("emoji", "error", "No emoji.");
  if (STAGE_DIRECTION.test(text)) add("stage_direction", "error", "No stage directions such as (smiles) or *nods*.");

  // Length and shape
  const maxWords = ctx.maxWords ?? 45;
  const n = wordsOf(text).length;
  if (n > maxWords * 1.6) add("too_long", "error", `${n} words; keep it under about ${maxWords}.`);
  else if (n > maxWords) add("long", "warn", `${n} words; shorter sounds more natural aloud.`);
  const sentences = text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
  if (sentences > 3) add("many_sentences", "warn", `${sentences} sentences; aim for one or two.`);
  const qMarks = (text.match(/\?/g) ?? []).length;
  if (qMarks >= 3) add("stacked_questions", "error", "Ask one question at a time.");
  else if (qMarks === 2) add("double_question", "warn", "Two questions in one turn; prefer a single question.");
  if (ctx.expectQuestion && qMarks === 0 && !REQUEST_WORDS.test(text)) add("no_question", "warn", "Nothing for the candidate to respond to.");

  // Parroting the candidate
  if (ctx.lastCandidateAnswer) {
    const cand = shingles(norm(ctx.lastCandidateAnswer), 6);
    const mine = [...shingles(norm(text), 6)].filter((s) => cand.has(s));
    if (mine.length >= 4) add("parroting", "error", "You repeated the candidate's own words back at length; refer to one detail instead.");
    else if (mine.length >= 1) add("parroting", "warn", `Echoes the candidate closely: "${mine[0]}".`);
  }

  // Repetition across turns
  const prev = ctx.previousInterviewerMessages ?? [];
  const ack = ackOf(text);
  if (ack && prev.slice(-2).some((p) => ackOf(p) === ack)) add("repeated_ack", "warn", `The acknowledgement "${ack}" was used very recently; vary it or skip it.`);
  for (const p of prev) {
    if (jaccard(norm(text), norm(p)) > 0.7) {
      add("near_duplicate", "error", "This is nearly identical to an earlier interviewer message.");
      break;
    }
  }

  return { ok: !v.some((x) => x.severity === "error"), violations: v };
}

export function formatViolations(violations: Violation[]): string[] {
  return violations.filter((x) => x.severity === "error").map((x) => `${x.rule}: ${x.detail}`);
}
