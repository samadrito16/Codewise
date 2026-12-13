import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exceedsLongAnswerThreshold, InterviewTurnDetector, LONG_ANSWER_THRESHOLD_MS } from '../../src/services/ai/liveTurnTaking.js';
import { getSpeakerVoiceProfile, panelSentences } from '../../src/services/ai/mockInterview/panelAudio.js';
import { getInterviewSpeakers } from '../../src/services/ai/mockInterview/formats.js';

test('long-answer redirects trigger only after 90 seconds of continuous speech', () => {
  assert.equal(exceedsLongAnswerThreshold(LONG_ANSWER_THRESHOLD_MS - 1), false);
  assert.equal(exceedsLongAnswerThreshold(LONG_ANSWER_THRESHOLD_MS), false);
  assert.equal(exceedsLongAnswerThreshold(LONG_ANSWER_THRESHOLD_MS + 1), true);
});

function frame(amplitude: number) {
  const samples = Buffer.alloc(1600);
  for (let index = 0; index < 800; index++) samples.writeInt16LE(Math.round(amplitude * Math.sin(index * 0.08)), index * 2);
  return samples.toString('base64');
}
const quiet = frame(40);
const speech = frame(3000);

test('short answers hand off after 500 ms and preserve the leading audio', () => {
  const detector = new InterviewTurnDetector();
  assert.equal(detector.push(quiet), null);
  assert.equal(detector.push(speech), null);
  assert.deepEqual(detector.push(speech), { start: true, audio: [quiet, speech, speech] });
  for (let index = 0; index < 9; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 500);
  assert.equal(detector.flush(), false);
});

test('a request for thinking time extends the pause without ending the turn', () => {
  const detector = new InterviewTurnDetector();
  detector.push(speech);
  detector.push(speech);
  detector.holdThinkingPause();
  for (let index = 0; index < 40; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  detector.push(speech);
  for (let index = 0; index < 9; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 500);
});

test('normal length answers hand off after 750 ms', () => {
  const detector = new InterviewTurnDetector();
  detector.push(speech);
  detector.push(speech);
  for (let index = 0; index < 18; index++) detector.push(speech);
  for (let index = 0; index < 14; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 750);
});

test('long answers hand off after 750 ms and onset ignores brief noise during playback', () => {
  const detector = new InterviewTurnDetector();
  assert.equal(detector.push(speech, true), null);
  assert.equal(detector.push(quiet, true), null);
  for (let index = 0; index < 64; index++) detector.push(speech, true);
  for (let index = 0; index < 14; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 750);
  assert.equal(detector.flush(), false);
});

test('an explicit thinking hold protects a long pause, then resumes short turn detection', () => {
  const detector = new InterviewTurnDetector();
  detector.push(speech);
  detector.push(speech);
  detector.holdThinkingPause();
  for (let index = 0; index < 40; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  detector.push(speech);
  for (let index = 0; index < 9; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 500);
});

test('a long thinking hold expires at three seconds rather than ending early', () => {
  const detector = new InterviewTurnDetector();
  detector.push(speech);
  detector.push(speech);
  detector.holdThinkingPause();
  for (let index = 0; index < 59; index++) assert.equal(detector.push(quiet)?.endSilenceMs, undefined);
  assert.equal(detector.push(quiet)?.endSilenceMs, 3_000);
});

test('panel speech releases the first complete sentence before the rest of the turn', () => {
  const speakers = getInterviewSpeakers('panel', 2);
  assert.deepEqual(panelSentences('Maya speaking. Can you explain the trade-off? Jordan', speakers, false),
    [{ speaker: speakers[0], text: 'Can you explain the trade-off?' }]);
  assert.deepEqual(panelSentences('Maya speaking. Can you explain the trade-off? Jordan speaking. One example is enough.', speakers, true), [
    { speaker: speakers[0], text: 'Can you explain the trade-off?' },
    { speaker: speakers[1], text: 'One example is enough.' },
  ]);
});

test('speaker roster maps Maya, Jordan, and Sam to three distinct TTS voices', () => {
  const speakers = getInterviewSpeakers('group_discussion');
  const voices = speakers.map((speaker) => getSpeakerVoiceProfile(speaker.name, speakers).voice);
  assert.equal(speakers.length, 3);
  assert.equal(new Set(voices).size, 3);
});

test('playback ignores short noise but retains a sustained interruption from onset', () => {
  const detector = new InterviewTurnDetector();
  for (let i = 0; i < 5; i++) assert.equal(detector.push(speech, true), null);
  assert.deepEqual(detector.push(speech, true), { start: true, audio: Array(6).fill(speech) });
});

test('partial and completed panel titles never become standalone speech clips', () => {
  const speakers = getInterviewSpeakers('panel', 2);
  assert.deepEqual(panelSentences("Maya speaking. I'm Mr.", speakers, false), []);
  assert.deepEqual(panelSentences("Maya speaking. I'm Mr. Rao. Your name?", speakers, true)
    .map(segment => segment.text), ["I'm Mr. Rao.", "Your name?"]);
});
