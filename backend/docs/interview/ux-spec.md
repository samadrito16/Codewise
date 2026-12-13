# Experience Spec: making it feel like a real interview, not a quiz

Principles: **calm, human, fast, honest.** Every screen should lower anxiety before the interview and raise clarity after it.

## 1. First 60 seconds
- One primary button on the landing page: **"Try a 5-minute interview"**. No account wall before value.
- Ask for three things only: target role, level, interview type. Smart defaults for everything else.
- Offer a sample resume so people can try it before uploading their own.
- Ask for microphone permission only when the user picks voice, with one sentence on why. Offer text as an equal choice, not a fallback.

## 2. The lobby (before the interview starts)
- **Interviewer card:** name, title, a one-line style ("Warm, structured"), and a pressure indicator. Users pick or are shown a persona.
- **What to expect:** length, number of topics, whether hints are on.
- **Mic check:** live level meter, a two-second test recording, and clear "I can hear you" feedback.
- **Mode choice**
  - *Realistic:* no hints, no counters, no pausing, strict timing. For the week before a real interview.
  - *Coach:* hints allowed, pause button, gentle pacing tips. For learning.
- **Warm-up question** that is never scored ("Say your name and where you're from") to settle nerves and test audio.
- Reassurance copy: "This is practice. Nothing is judged until the end."
- The interview starts only when the user presses Start. Never auto-start.

## 3. Inside the interview room
**Presence**
- Interviewer avatar with three clear states: *listening*, *thinking*, *speaking*. Subtle motion only.
- Text mode: reply delay of 600-1200 ms before the typing indicator, and typing time that scales with message length. Instant walls of text feel robotic.
- Optional live captions; transcript drawer collapsed by default.

**Controls (always visible, never loud)**
- "I need a moment" (Coach mode pauses the clock; Realistic mode has the interviewer say "Sure, take your time" and allows ~20 seconds).
- "Repeat the question."
- "Skip" (counts against the score, with a confirm).
- "End early" with a confirm that explains what the report will include.

**Realistic mode hides** question counters and progress bars. The interviewer gives a verbal time check instead ("We've got about ten minutes left").

**Voice behaviour**
- End-of-speech detection starts at about 1.2 s of silence and adapts to the user's own pausing. Phrases like "let me think" extend it to about 4 s.
- Barge-in: the user can interrupt the interviewer and the audio stops within 200 ms.
- Pre-cached neutral acknowledgements in each persona's voice ("Mm-hm.") can play instantly while the real reply is generated. Only neutral ones; never anything that could contradict what follows.
- Handle noise and dropouts gracefully: "Sorry, I didn't catch that," then a retry. If voice fails, switch to text without losing the session.

## 4. After the interview
1. **"Your interviewer is writing up notes..."** with real progress stages (analysing answers, checking evidence, building report). Target under 25 s at p90.
2. **Report layout**
   - Hero: overall band and one honest sentence ("Likely a borderline pass for an intern role: solid fundamentals, thin examples").
   - Two strengths and three priorities, each with a real quote from the user.
   - Question-by-question accordion: their answer with evidence highlighted, scores, the stronger answer with **[fill-in]** placeholders, and a next drill.
   - **Primary button: "Redo this answer."** After the redo, animate before/after (for example 2.8 to 3.9) and show what changed.
   - Voice sessions add delivery stats: pace, filler words, long pauses, each with an example moment.
   - Seven-day plan, each item under 20 minutes.
3. **Share card:** band, streak, and a skill radar. Never any transcript or resume content. Off by default.

## 5. Retention loops
- Daily five-minute drill: one question, instant feedback, a streak counter (with one freeze per week).
- "Interview in N days" mode: builds a day-by-day plan and a final mock the day before.
- Weak questions return on a spaced schedule until the user's score on them improves.
- Weekly summary: "Structure went from 2.6 to 3.4. Next focus: giving numbers." Notifications only when they carry real information.

## 6. Trust and honesty
- Always visible: "AI interviewer, for practice. Scores are estimates."
- A "How scoring works" page showing the four dimensions and anchors.
- Recordings are **off by default**; audio is deleted after transcription unless the user opts in.
- One-click deletion of resume, transcripts and recordings.
- Fairness note: "We score what you say, not your accent or grammar."
- Never invent facts in feedback. Placeholders instead of made-up numbers.

## 7. Accessibility and inclusion
- Full keyboard use and screen-reader labels; captions for all audio.
- Adjustable speech speed; a dyslexia-friendly font option; reduced-motion setting; WCAG AA contrast.
- Low-bandwidth mode: compressed audio, text fallback.
- Mixed-language speech (such as Hindi and English) must transcribe well and never be penalised.

## 8. Performance budget
| Moment | Target |
|---|---|
| Interviewer text starts streaming | under 800 ms |
| First audio of a spoken reply | under 1.2 s |
| Report ready | under 25 s (p90) |
| Page load on a mid-range phone | LCP under 2.5 s |
| Sessions finishing without a technical failure | 99% or better |

## 9. Microcopy: honest encouragement without fake praise
- Before: "Take a breath. There's no wrong way to start."
- Skip confirm: "Skipping counts as no answer for this question. Skip anyway?"
- After a weak session: "This one was tough, and that's useful. Here's the fastest way to improve it."
- Redo success: "Same question, +1.1. Notice what you added: a number and your own role."

## 10. Events to log (so you can measure the experience)
`lobby_viewed`, `mic_check_passed`, `interview_started` (mode, persona), `question_skipped`, `pause_used`, `voice_fallback_to_text`, `interview_completed`, `report_viewed`, `redo_started`, `redo_completed` (score delta), `second_interview_started_within_7d`, plus per-turn `realism_lint_error_rule`, `guard_override_reason`, `fallback_line_used`, and thumbs up/down on each question and each piece of feedback.
