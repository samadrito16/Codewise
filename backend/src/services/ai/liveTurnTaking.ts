export const LONG_ANSWER_THRESHOLD_MS = 90_000;
export const BACKCHANNEL_THRESHOLD_MS = 20_000;

export function exceedsLongAnswerThreshold(durationMs: number): boolean {
  return durationMs > LONG_ANSWER_THRESHOLD_MS;
}

const SAMPLE_RATE = 16_000;
const PRE_ROLL_MS = 480;

/** A bounded energy detector for echo-cancelled PCM, with a rolling noise floor. */
export class InterviewTurnDetector {
  private noise = 0.003;
  private voicedMs = 0;
  private silenceMs = 0;
  private active = false;
  private thinking = false;
  private preRoll: Array<{ data: string; duration: number }> = [];

  push(data: string, interviewerSpeaking = false) {
    const pcm = Buffer.from(data, 'base64');
    if (pcm.length < 2 || pcm.length % 2 || pcm.length > 6_400) return null;
    const samples = pcm.length / 2;
    const duration = samples / SAMPLE_RATE * 1000;
    let energy = 0;
    let sum = 0;
    for (let offset = 0; offset < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset) / 32768;
      sum += sample;
      energy += sample * sample;
    }
    const rms = Math.sqrt(Math.max(0, energy / samples - (sum / samples) ** 2));
    const threshold = Math.max(interviewerSpeaking && !this.active ? 0.026 : 0.010, this.noise * 3.5);
    const voiced = rms >= threshold;
    if (!this.active) {
      this.preRoll.push({ data, duration });
      while (this.preRoll.length > 1 && this.preRoll.reduce((ms, frame) => ms + frame.duration, 0) > PRE_ROLL_MS) {
        this.preRoll.shift();
      }
      if (!voiced) this.noise = this.noise * 0.97 + Math.min(rms, 0.018) * 0.03;
      this.voicedMs = voiced ? this.voicedMs + duration : 0;
      if (this.voicedMs < (interviewerSpeaking ? 300 : 80)) return null;
      this.active = true;
      const audio = this.preRoll.map(frame => frame.data);
      this.preRoll = [];
      return { start: true, audio };
    }
    if (voiced) {
      this.voicedMs += duration;
      if (this.silenceMs >= 300) this.thinking = false;
      this.silenceMs = 0;
    } else {
      this.silenceMs += duration;
    }
    // Keep endpoint delay short. Explicit thinking cues hold the floor for three seconds.
    const wait = this.thinking ? 3_000 : this.voicedMs < 650 ? 500 : 750;
    if (this.silenceMs < wait) return { audio: [data] };
    const endSilenceMs = Math.round(this.silenceMs);
    this.flush();
    return { audio: [data], endSilenceMs };
  }

  holdThinkingPause() {
    if (this.active) this.thinking = true;
  }

  flush() {
    const active = this.active;
    this.active = false;
    this.thinking = false;
    this.voicedMs = 0;
    this.silenceMs = 0;
    this.preRoll = [];
    return active;
  }
}
