/**
 * Code-enforced honesty checks for evaluations:
 *  - every quote used as evidence must appear verbatim in the candidate's answer
 *  - the "improved answer" must not contain numbers that were not in the answer or resume
 */
import { DIMENSIONS, type Evaluation } from "./schemas.js";

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function isVerbatim(answer: string, quote: string): boolean {
  const hay = norm(answer);
  const parts = quote.split(/\.\.\.|\u2026/).map(norm).filter((p) => p.length > 0);
  return parts.length > 0 && parts.every((p) => hay.includes(p));
}

export function verifyQuotes(answer: string, quotes: string[]): { verified: string[]; unverified: string[] } {
  const verified: string[] = [];
  const unverified: string[] = [];
  for (const q of quotes) (isVerbatim(answer, q) ? verified : unverified).push(q);
  return { verified, unverified };
}

const NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", fifteen: "15", twenty: "20", fifty: "50", hundred: "100", thousand: "1000", million: "1000000",
};

export function extractNumbers(text: string): string[] {
  const withoutPlaceholders = text.replace(/\[[^\]]*\]/g, " ");
  const digits = [...withoutPlaceholders.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => m[0].replace(/,/g, ""));
  const words = [...withoutPlaceholders.toLowerCase().matchAll(/\b[a-z]+\b/g)]
    .map((m) => NUMBER_WORDS[m[0]])
    .filter((x): x is string => Boolean(x));
  return [...digits, ...words];
}

export function findInventedNumbers(improvedAnswer: string, sources: string[]): string[] {
  const allowed = new Set(sources.flatMap(extractNumbers));
  const improvedDigits = [...improvedAnswer.replace(/\[[^\]]*\]/g, " ").matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => m[0].replace(/,/g, ""));
  return [...new Set(improvedDigits.filter((n) => !allowed.has(n)))];
}

export interface AuditIssue {
  kind: "unverified_quote" | "missing_evidence" | "invented_number";
  detail: string;
}

export function auditEvaluation(ev: Evaluation, answer: string, resumeFacts: string[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  for (const d of DIMENSIONS) {
    const r = ev.dimensions[d];
    const { verified, unverified } = verifyQuotes(answer, r.evidence_quotes);
    for (const q of unverified) issues.push({ kind: "unverified_quote", detail: `${d}: this quote is not verbatim in the answer: "${q}"` });
    if (r.score >= 3 && verified.length === 0) issues.push({ kind: "missing_evidence", detail: `${d}: a score of ${r.score} needs at least one verbatim quote from the answer` });
  }
  for (const s of ev.strengths) {
    if (s.quote && !isVerbatim(answer, s.quote)) issues.push({ kind: "unverified_quote", detail: `strengths: this quote is not verbatim in the answer: "${s.quote}"` });
  }
  const invented = findInventedNumbers(ev.improved_answer, [answer, ...resumeFacts]);
  if (invented.length) issues.push({ kind: "invented_number", detail: `improved_answer contains numbers that are not in the answer or resume: ${invented.join(", ")}. Use a [placeholder] instead.` });
  return issues;
}

/** Removes any quote that is not verbatim so the user never sees a fabricated "evidence" line. */
export function scrubUnverified(ev: Evaluation, answer: string): Evaluation {
  const copy: Evaluation = structuredClone(ev);
  for (const d of DIMENSIONS) copy.dimensions[d].evidence_quotes = verifyQuotes(answer, copy.dimensions[d].evidence_quotes).verified;
  copy.strengths = copy.strengths.map((s) => (s.quote && !isVerbatim(answer, s.quote) ? { point: s.point } : s));
  return copy;
}
