import { GoogleGenAI } from '@google/genai';
import { config } from '../../../config.js';
import type { InterviewSpeaker } from './formats.js';

export interface PanelSpeechSegment {
  speaker: InterviewSpeaker;
  text: string;
}

export interface PanelSpeechAudio {
  inputTokens: number;
  outputTokens: number;
}

const PANEL_VOICE_PROFILES: Record<string, { voice: string; style: string }> = {
  maya: { voice: 'Kore', style: 'clear, firm, measured, and focused on outcomes' },
  jordan: { voice: 'Puck', style: 'precise, analytical, and concise' },
  sam: { voice: 'Charon', style: 'calm, informative, and collaborative' },
};
const FALLBACK_VOICES = [
  { voice: 'Kore', style: 'clear and measured' },
  { voice: 'Puck', style: 'precise and conversational' },
  { voice: 'Charon', style: 'calm and informative' },
];

let ttsClient: GoogleGenAI | undefined;

function getTtsClient(): GoogleGenAI {
  ttsClient ??= new GoogleGenAI({
    apiKey: config.ai.geminiApiKey,
    vertexai: false,
    httpOptions: { apiVersion: 'v1beta' },
  });
  return ttsClient;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function splitPanelSpeech(text: string, speakers: InterviewSpeaker[]): PanelSpeechSegment[] {
  if (!speakers.length) return [];
  const byName = new Map(speakers.map((speaker) => [speaker.name.toLocaleLowerCase(), speaker]));
  const names = [...speakers].sort((left, right) => right.name.length - left.name.length).map(({ name }) => escapeRegExp(name));
  const cue = new RegExp(`(?:\\[\\s*)?\\b(${names.join('|')})\\s+speaking\\s*[.!?,;:]?\\s*(?:\\]\\s*)?`, 'giu');
  const matches = [...text.matchAll(cue)];
  if (!matches.length) {
    const fallbackText = text.trim();
    return fallbackText ? [{ speaker: speakers[0], text: fallbackText }] : [];
  }

  const segments: PanelSpeechSegment[] = [];
  const opening = text.slice(0, matches[0].index).trim();
  if (opening) segments.push({ speaker: speakers[0], text: opening });
  for (const [index, match] of matches.entries()) {
    const speaker = byName.get(match[1].toLocaleLowerCase());
    if (!speaker) continue;
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    const contribution = text.slice(start, end).trim();
    if (contribution) segments.push({ speaker, text: contribution });
  }
  return segments;
}

export function panelSentences(transcript: string, speakers: InterviewSpeaker[], finished: boolean): PanelSpeechSegment[] {
  const segments = splitPanelSpeech(transcript, speakers);
  return segments.flatMap((segment, index) => {
    const complete = index < segments.length - 1 || finished;
    const result: PanelSpeechSegment[] = [];
    const boundaries = /[.!?।。！？](?:["”’)]*)\s+|[!?।。！？](?:["”’)]*)$/gu;
    const endsInTitle = /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|e\.g|i\.e)\.$/iu;
    let start = 0;
    for (const boundary of segment.text.matchAll(boundaries)) {
      const end = (boundary.index ?? 0) + boundary[0].length;
      const sentence = segment.text.slice(start, end).trim();
      if (endsInTitle.test(sentence)) continue;
      if (sentence) result.push({ speaker: segment.speaker, text: sentence });
      start = end;
    }
    const tail = segment.text.slice(start).trim();
    if (tail && (complete || !endsInTitle.test(tail) && /[.!?।。！？]["”’)]*$/.test(tail))) result.push({ speaker: segment.speaker, text: tail });
    return result;
  });
}

export function getSpeakerVoiceProfile(name: string, speakers: InterviewSpeaker[]): { voice: string; style: string } {
  const speakerIndex = speakers.findIndex((speaker) => speaker.name === name);
  return PANEL_VOICE_PROFILES[name.toLocaleLowerCase()]
    ?? FALLBACK_VOICES[Math.max(0, speakerIndex) % FALLBACK_VOICES.length];
}

export async function synthesizePanelSpeech(
  segment: PanelSpeechSegment,
  speakers: InterviewSpeaker[],
  signal: AbortSignal,
  onAudio: (pcm: string) => Promise<void>,
): Promise<PanelSpeechAudio> {
  const profile = getSpeakerVoiceProfile(segment.speaker.name, speakers);
  const events = await getTtsClient().interactions.create({
    model: config.ai.models.gemini.tts,
    input: [{
      type: 'user_input',
      content: [{
        type: 'text',
        text: segment.text,
        annotations: [{ type: 'speech_metadata', style: profile.style }],
      }],
    }],
    response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24_000 },
    generation_config: { speech_config: [{ voice: profile.voice }] },
    store: false,
    stream: true,
    automatic_continuation: false,
  }, { signal, timeout_ms: 30_000 });
  let heard = false;
  let usage = { inputTokens: 0, outputTokens: 0 };
  for await (const event of events) {
    if (signal.aborted) break;
    if (event.event_type === 'step.delta' && event.delta.type === 'audio' && event.delta.data) {
      if ((event.delta.mime_type && !/^audio\/l16(?:;|$)/i.test(event.delta.mime_type))
        || (event.delta.sample_rate && event.delta.sample_rate !== 24_000)) {
        throw new Error('Unexpected panel audio format.');
      }
      heard = true;
      await onAudio(event.delta.data);
    } else if (event.event_type === 'interaction.completed') {
      usage = {
        inputTokens: event.interaction.usage?.total_input_tokens ?? 0,
        outputTokens: event.interaction.usage?.total_output_tokens ?? 0,
      };
    }
  }
  if (!heard && !signal.aborted) throw new Error(`No panel audio was returned for ${segment.speaker.name}.`);
  return usage;
}
