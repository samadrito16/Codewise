/**
 * Lint a real session: `npm run lint:transcript -- path/to/transcript.json`
 * The file is a JSON array of { "role": "interviewer" | "candidate", "text": "..." }.
 */
import { readFileSync } from "node:fs";
import { lintInterviewerMessage } from "../../src/ai/interview/realismLint.js";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run lint:transcript -- path/to/transcript.json");
  process.exit(2);
}
const transcript = JSON.parse(readFileSync(file, "utf8")) as { role: "interviewer" | "candidate"; text: string }[];

let errors = 0;
let warnings = 0;
const previous: string[] = [];
let lastCandidate: string | undefined;
transcript.forEach((turn, i) => {
  if (turn.role === "candidate") {
    lastCandidate = turn.text;
    return;
  }
  const res = lintInterviewerMessage(turn.text, { lastCandidateAnswer: lastCandidate, previousInterviewerMessages: previous });
  for (const v of res.violations) {
    console.log(`[turn ${i}] ${v.severity.toUpperCase()} ${v.rule}: ${v.detail}\n    "${turn.text}"`);
    if (v.severity === "error") errors++;
    else warnings++;
  }
  previous.push(turn.text);
});
const interviewerTurns = transcript.filter((t) => t.role === "interviewer").length;
console.log(`\n${interviewerTurns} interviewer turns, ${errors} errors, ${warnings} warnings`);
process.exit(errors > 0 ? 1 : 0);
