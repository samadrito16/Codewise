import type { transcribeDictation } from './dictation.js';

type Result = Awaited<ReturnType<typeof transcribeDictation>>;

// One candidate utterance. Never include the interviewer prompt or conversation
// in a dictation request. PCM is 16 kHz, signed 16-bit mono (32 bytes/ms).
export class InterviewDictation {
  private frames: Buffer[] = [];
  private bytes = 0;
  private quietBytes = 0;
  private text = '';
  private fallback = '';
  private failed = false;
  private closed = false;
  private pending = 0;
  private queue = Promise.resolve();

  constructor(
    readonly id: number,
    private readonly signal: AbortSignal,
    private readonly recognize: (pcm: string, signal: AbortSignal) => Promise<Result>,
    private readonly publish: (text: string, finished: boolean) => void,
  ) {}

  liveText(text: string) {
    this.fallback = text;
    if (this.failed && this.closed) this.publish(text, true);
  }

  push(data: string) {
    if (this.closed || this.failed) return;
    const frame = Buffer.from(data, 'base64');
    if (!frame.length || frame.length % 2) return;
    this.frames.push(frame);
    this.bytes += frame.length;
    let energy = 0;
    for (let i = 0; i < frame.length; i += 2) energy += frame.readInt16LE(i) ** 2;
    this.quietBytes = energy < 300 ** 2 * frame.length / 2 ? this.quietBytes + frame.length : 0;
    // Prefer a pause, keeping each clip below the dictation service's 20s limit.
    if (this.bytes >= 32 * 16000 || (this.bytes >= 32 * 3000 && this.quietBytes >= 32 * 200)) {
      this.flush();
    }
  }

  private flush() {
    // Bound queued audio when recognition falls behind sustained speech.
    if (this.pending >= 2) {
      this.failed = true;
      this.frames = [];
      return;
    }
    this.pending++;
    const clip = Buffer.concat(this.frames);
    this.frames = [];
    this.bytes = this.quietBytes = 0;
    this.queue = this.queue.then(async () => {
      if (this.failed || this.signal.aborted) return;
      try {
        const signal = AbortSignal.any([this.signal, AbortSignal.timeout(6000)]);
        const { transcript } = await this.recognize(clip.toString('base64'), signal);
        if (!transcript.trim()) throw new Error('Empty dictation');
        this.text = [this.text, transcript.trim()].filter(Boolean).join(' ');
        if (!this.closed && !this.signal.aborted) this.publish(this.text, false);
      } catch {
        this.failed = true;
      }
    }).finally(() => { this.pending--; });
  }

  end() {
    if (this.closed) return this.queue;
    this.closed = true;
    if (this.bytes > this.quietBytes) this.flush();
    this.frames = [];
    this.queue = this.queue.then(() => {
      if (this.signal.aborted) return;
      this.failed ||= !this.text;
      this.publish(this.failed ? this.fallback || this.text : this.text, true);
    });
    return this.queue;
  }
}
