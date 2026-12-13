# Human Calibration Protocol

The single biggest jump in quality comes from checking the AI against people who really interview. Run this before launch, after every major prompt or model change, and about once a month.

## 1. Recruit
- 3 reviewers: working engineers, senior students who have sat on campus panels, or TAs who have interviewed. Offer credit, a certificate, or a small payment.
- Brief them for 15 minutes using `rubrics/rubrics.md`. Everyone scores the same 4 dimensions, 1 to 5.

## 2. Round 1: score the answers (about 1 hour each)
1. Give reviewers the golden-set answers plus 30 or more real, anonymised answers from your beta users (remove names, employers and contact details first). Use `docs/human-scoring-template.csv`.
2. Reviewers score **blind**: they must not see AI scores.
3. Compute with `src/calibration.ts`:
   - Human-human agreement (quadratic weighted kappa between reviewers). If this is below about 0.6, your rubric anchors are too vague. Fix the anchors before judging the AI.
   - AI versus the **median human** score: kappa, within-one agreement, mean absolute error, and signed bias (positive means the AI is too generous).

| Metric | First target | Mature target |
|---|---|---|
| AI-human QWK | 0.60 or more | 0.75 or more |
| Within-one agreement | 90% | 95% |
| Signed bias | within +/-0.3 | within +/-0.2 |
| Golden-set pass rate | 85% | 95% |

4. For each dimension where the AI and the median human differ by two or more points, read both justifications and add the case, with the human's reasoning, to the rubric as a worked example. Add it to the golden set too.

## 3. Round 2: realism review of full transcripts
Each reviewer reads 10 full transcripts and tags every moment:

| Code | Meaning |
|---|---|
| F1 | Repetitive question or acknowledgement |
| F2 | Too much praise or reassurance |
| F3 | Ignored the resume or the candidate's last answer |
| F4 | Long-winded or lecturing |
| F5 | Unnatural transition or topic jump |
| F6 | Shallow follow-up (missed an obvious gap) |
| F7 | Interrupted or moved on at the wrong time |
| F8 | Factual error |
| F9 | Robotic or customer-service phrasing |
| F10 | Wrong difficulty for the candidate |
| G | A genuinely good, human moment (keep it) |

Target: **fewer than 1 fake moment per interview** (F-codes) at launch, and a growing number of G moments. Turn recurring F-codes into new rules in `src/realismLint.ts` or into new examples in the interviewer prompt, and re-run the tests.

## 4. Round 3: blind realism rating
Mix AI transcripts with a few real or human-played mock interviews, anonymised. Reviewers rate realism 1 to 5 without knowing which is which. Aim for 4.2 or more on average, and track the gap to the human ones.

## 5. Habits
- Re-run the golden set and the lint on every prompt or model change (`npm run eval:golden`).
- Keep a changelog of prompt versions next to the golden-set pass rate.
- Add every confirmed failure from real users to the golden set. It should keep growing toward 50 or more cases.
- Re-check fairness: score the same answer with different names, colleges and phrasing styles and confirm scores do not move.

## Scoring sheet
Copy `docs/human-scoring-template.csv`, one row per answer per reviewer.
