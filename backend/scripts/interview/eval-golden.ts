/** Run the golden set against the real evaluator: `npm run eval:golden` (needs .env values exported). */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runGolden } from "../../src/ai/interview/harness.js";
import { makeLlmCaller } from "../../src/ai/interview/llm.js";
import { GoldenSet, QuestionBankItem } from "../../src/ai/interview/schemas.js";
import { ROOT, readJson } from "../../src/ai/interview/template.js";

const golden = GoldenSet.parse(readJson("data/interview/golden-set.json"));
const bank = QuestionBankItem.array().parse(readJson("data/interview/question-bank.json"));

const report = await runGolden(makeLlmCaller(), golden, bank, { concurrency: 3 });

console.table(
  report.outcomes.map((o) => ({
    id: o.id,
    label: o.label,
    mean: Number(o.mean.toFixed(2)),
    pass: o.pass ? "PASS" : "FAIL",
    notes: o.notes.join("; "),
  })),
);
console.log(`Pass rate: ${(report.passRate * 100).toFixed(0)}% (threshold ${(golden.pass_threshold * 100).toFixed(0)}%)`);
console.log(`Bias vs expected midpoints: ${report.signedBias >= 0 ? "+" : ""}${report.signedBias.toFixed(2)} (positive = too generous)`);
console.log(`Mean absolute error: ${report.meanAbsoluteErrorToMidpoint.toFixed(2)}`);
console.log(`Evaluations that needed a repair pass: ${(report.repairRate * 100).toFixed(0)}%`);
console.log(`Unresolved evidence/invention issues: ${report.remainingIssueCount}`);
if (report.orderingFailures.length) console.log(`Ordering failures:\n- ${report.orderingFailures.join("\n- ")}`);

mkdirSync(join(ROOT, "reports"), { recursive: true });
const file = join(ROOT, "reports", `golden-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(report, null, 2));
console.log(`Saved ${file}`);
process.exit(report.passed ? 0 : 1);
