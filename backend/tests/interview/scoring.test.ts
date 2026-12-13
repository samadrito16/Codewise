import assert from "node:assert/strict";
import test from "node:test";
import { quadraticWeightedKappa, meanAbsoluteError, meanSignedError, median, withinOneAgreement } from "../../src/ai/interview/calibration.js";
import { BANDS, WEIGHTS, bandFor, meanScore, overallScore, sessionScore } from "../../src/ai/interview/scoring.js";
import { makeEval } from "./helpers.js";

test("weights sum to 1 for every interview type", () => {
  for (const [type, w] of Object.entries(WEIGHTS)) {
    assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9, type);
  }
});

test("overall score maps 1..5 to 0..100 and respects flag caps", () => {
  assert.equal(overallScore(makeEval({}, 5).dimensions, "behavioral"), 100);
  assert.equal(overallScore(makeEval({}, 1).dimensions, "behavioral"), 0);
  assert.equal(overallScore(makeEval({}, 3).dimensions, "technical"), 50);
  assert.equal(overallScore(makeEval({}, 5).dimensions, "behavioral", ["possible_injection"]), 10);
  assert.equal(overallScore(makeEval({}, 5).dimensions, "behavioral", ["too_short"]), 35);
  assert.equal(meanScore(makeEval({}, 4).dimensions), 4);
});

test("bands and session scores", () => {
  assert.equal(bandFor(90), "Interview-ready");
  assert.equal(bandFor(70), "Strong");
  assert.equal(bandFor(50), "Developing");
  assert.equal(bandFor(30), "Needs work");
  assert.equal(bandFor(0), "Not ready yet");
  assert.equal(BANDS[BANDS.length - 1]!.min, 0);
  assert.equal(sessionScore([{ overall: 60 }, { overall: 80 }]), 70);
  assert.equal(sessionScore([{ overall: 40, weight: 3 }, { overall: 80, weight: 1 }]), 50);
  assert.equal(sessionScore([]), 0);
});

test("calibration statistics", () => {
  const human = [1, 2, 3, 4, 5, 3, 2];
  assert.equal(quadraticWeightedKappa(human, human), 1);
  assert.ok(quadraticWeightedKappa([1, 2, 3, 4, 5], [5, 4, 3, 2, 1]) < 0);
  const ai = [2, 2, 4, 4, 5, 3, 1];
  const k = quadraticWeightedKappa(ai, human);
  assert.ok(k > 0.8 && k < 1, String(k));
  assert.equal(withinOneAgreement(ai, human), 1);
  assert.ok(Math.abs(meanAbsoluteError(ai, human) - 3 / 7) < 1e-9);
  assert.ok(Math.abs(meanSignedError(ai, human) - 1 / 7) < 1e-9);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.throws(() => quadraticWeightedKappa([1, 2], [1]));
  assert.throws(() => quadraticWeightedKappa([0, 2], [1, 2]));
});
