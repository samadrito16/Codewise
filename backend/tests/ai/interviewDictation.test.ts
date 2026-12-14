import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InterviewDictation } from '../../src/services/ai/interviewDictation.js';

const voice = Buffer.alloc(1600, 12).toString('base64');
const quiet = Buffer.alloc(1600).toString('base64');
const result = (transcript: string) => ({
  transcript, model: 'test', inputTokens: 1, outputTokens: 1, reasoningTokens: 0, costMicroUsd: 0,
});

test('dictation keeps repetitions and languages across a pause without accepting live paraphrases', async () => {
  const events: [string, boolean][] = [];
  const clips: number[] = [];
  const turn = new InterviewDictation(1, new AbortController().signal, async pcm => {
    clips.push(Buffer.from(pcm, 'base64').length);
    return result(clips.length === 1 ? 'Um, I, I built' : 'একটা app.');
  }, (...event) => events.push(event));
  for (let i = 0; i < 56; i++) turn.push(voice);
  for (let i = 0; i < 4; i++) turn.push(quiet);
  await new Promise(resolve => setImmediate(resolve));
  turn.liveText('I created an application.');
  turn.push(voice);
  await turn.end();
  turn.liveText('I created a new application.');
  assert.deepEqual(clips, [96000, 1600]);
  assert.deepEqual(events, [['Um, I, I built', false], ['Um, I, I built একটা app.', true]]);
});

test('failed recognition uses the confirmed live text and closing twice does not duplicate it', async () => {
  const events: string[] = [];
  const turn = new InterviewDictation(2, new AbortController().signal, async () => {
    throw new Error('timeout');
  }, text => events.push(text));
  turn.push(voice);
  turn.liveText('I wrote the code.');
  await turn.end();
  await turn.end();
  assert.deepEqual(events, ['I wrote the code.']);
});

test('a closed session discards pending microphone work', async () => {
  const controller = new AbortController();
  const turn = new InterviewDictation(3, controller.signal, async () => assert.fail(), () => assert.fail());
  turn.push(voice);
  controller.abort();
  await turn.end();
});
