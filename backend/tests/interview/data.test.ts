import assert from "node:assert/strict";
import test from "node:test";
import { loadPersonas, renderPersona } from "../../src/ai/interview/persona.js";
import { GoldenSet, QuestionBankItem } from "../../src/ai/interview/schemas.js";
import { PROMPT_VARS, findPlaceholders, fill, readPromptFile, readJson, readRubric, type PromptName } from "../../src/ai/interview/template.js";

const bank = QuestionBankItem.array().parse(readJson("data/interview/question-bank.json"));
const golden = GoldenSet.parse(readJson("data/interview/golden-set.json"));

test("question bank validates, ids are unique, and every type is covered", () => {
  assert.equal(new Set(bank.map((q) => q.id)).size, bank.length);
  for (const t of ["intro", "behavioral", "project", "technical", "hr"] as const) assert.ok(bank.some((q) => q.type === t), t);
  assert.ok(bank.length >= 30);
});

test("golden set validates, references real bank questions, and has unique ids", () => {
  const ids = new Set(bank.map((q) => q.id));
  assert.equal(new Set(golden.cases.map((c) => c.id)).size, golden.cases.length);
  for (const c of golden.cases) assert.ok(ids.has(c.bank_id), `${c.id} -> ${c.bank_id}`);
  const caseIds = new Set(golden.cases.map((c) => c.id));
  for (const [hi, lo] of golden.ordering) assert.ok(caseIds.has(hi) && caseIds.has(lo), `${hi}/${lo}`);
});

test("golden expectations are internally consistent", () => {
  for (const c of golden.cases) {
    const d = c.expect.dimensions;
    const lo = Object.values(d).reduce((s, r) => s + r[0], 0) / 4;
    const hi = Object.values(d).reduce((s, r) => s + r[1], 0) / 4;
    assert.ok(c.expect.mean[0] >= lo - 1e-9 && c.expect.mean[1] <= hi + 1e-9, `${c.id}: mean range ${c.expect.mean} not within dimension bounds ${lo}-${hi}`);
  }
});

test("every prompt contains exactly the placeholders the code fills", () => {
  for (const name of Object.keys(PROMPT_VARS) as PromptName[]) {
    assert.deepEqual(findPlaceholders(readPromptFile(name)), [...PROMPT_VARS[name]].sort(), name);
  }
});

test("fill is single-pass: user text containing {{x}} stays inert, and missing vars throw", () => {
  const vars = Object.fromEntries(PROMPT_VARS.planner.map((k) => [k, k === "role" ? "{{interview_type}}" : "x"]));
  const out = fill("planner", vars);
  assert.ok(out.includes("{{interview_type}}"));
  assert.throws(() => fill("planner", { role: "x" }), /Missing prompt vars/);
});

test("personas validate and render", () => {
  const personas = loadPersonas();
  assert.equal(new Set(personas.map((p) => p.id)).size, personas.length);
  assert.ok(personas.length >= 6);
  for (const p of personas) {
    const block = renderPersona(p);
    assert.ok(block.includes(p.voice_style));
    assert.ok(!/\{\{/.test(block));
  }
});

test("rubric covers every dimension and the key rules", () => {
  const r = readRubric();
  for (const d of ["relevance_correctness", "depth_reasoning", "specificity_ownership", "structure_clarity"]) assert.ok(r.includes(d), d);
  assert.ok(/non_answer/.test(r) && /hint/i.test(r) && /accent/i.test(r));
});
