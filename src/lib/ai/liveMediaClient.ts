const MAX_JPEG_BYTES = 256 * 1024;

function encodeBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop());
}

export class LiveMediaClient {
  private microphone?: MediaStream;
  private capture?: AudioWorkletNode;
  private screen?: MediaStream;
  private screenTimer?: number;
  private screenVideo?: HTMLVideoElement;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly speechGain: GainNode;
  private nextPlayback = 0;
  private disposed = false;

  constructor(private readonly onPlaybackChange?: (playing: boolean) => void, private readonly audio = new AudioContext()) {
    this.speechGain = this.audio.createGain();
    this.speechGain.gain.value = 1.7;
    const compressor = this.audio.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 16;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.18;
    this.speechGain.connect(compressor).connect(this.audio.destination);
  }

  get isPlaying() {
    return this.sources.size > 0;
  }

  async startMic(onFrame: (base64: string, rms: number) => void) {
    const resume = this.audio.resume();
    void resume.catch(() => {});
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.disposed) return stopTracks(stream);
    this.microphone = stream;
    await resume;
    if (this.disposed) return;
    await this.audio.audioWorklet.addModule('/audio/pcm-capture-processor.js');
    if (this.disposed) return;
    const source = this.audio.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(this.audio, 'codewise-pcm-capture');
    this.capture = worklet;
    worklet.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (!this.disposed && stream.getAudioTracks().some(track => track.enabled && track.readyState === 'live')) {
        onFrame(encodeBytes(data.pcm), data.rms);
      }
    };
    const silent = this.audio.createGain();
    silent.gain.value = 0;
    source.connect(worklet).connect(silent).connect(this.audio.destination);
  }

  setMuted(muted: boolean) {
    this.microphone?.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }

  play(data: string) {
    if (this.disposed) return;
    const binary = atob(data);
    const length = Math.floor(binary.length / 2);
    if (!length) return;
    const buffer = this.audio.createBuffer(1, length, 24_000);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const value = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
      samples[i] = (value << 16 >> 16) / 32768;
    }
    const source = this.audio.createBufferSource();
    source.buffer = buffer;
    source.connect(this.speechGain);
    source.onended = () => {
      source.disconnect();
      if (this.sources.delete(source) && this.sources.size === 0) this.onPlaybackChange?.(false);
    };
    const wasPlaying = this.sources.size > 0;
    this.sources.add(source);
    const start = this.nextPlayback > this.audio.currentTime
      ? this.nextPlayback : this.audio.currentTime + 0.1;
    this.nextPlayback = start + buffer.duration;
    source.start(start);
    if (!wasPlaying) this.onPlaybackChange?.(true);
    return (start - this.audio.currentTime) * 1000 + (this.audio.outputLatency || 0) * 1000;
  }

  interrupt() {
    const wasPlaying = this.sources.size > 0;
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.nextPlayback = 0;
    if (wasPlaying) this.onPlaybackChange?.(false);
  }

  async startScreen(onFrame: (data: string) => boolean, onEnded: () => void) {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { max: 1280 }, height: { max: 720 }, frameRate: { ideal: 1, max: 2 } }, audio: false,
    });
    if (this.disposed) {
      stopTracks(stream);
      return;
    }

    this.screen = stream;
    const track = stream.getVideoTracks()[0];
    if (!track) {
      this.stopScreen();
      throw new Error('No screen or window was selected.');
    }
    track.addEventListener('ended', onEnded, { once: true });
    const video = document.createElement('video');
    this.screenVideo = video;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    try {
      await video.play();
    } catch (error) {
      this.stopScreen();
      throw error;
    }
    if (this.screen !== stream || track.readyState !== 'live') return;

    const canvas = document.createElement('canvas');
    const painter = canvas.getContext('2d');
    if (!painter) {
      this.stopScreen();
      throw new Error('Screen frames could not be prepared.');
    }
    let lastFrame = '';
    let encoding = false;
    this.screenTimer = window.setInterval(() => {
      if (encoding || this.screen !== stream || !video.videoWidth) return;
      const ratio = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
      canvas.width = Math.max(1, Math.floor(video.videoWidth * ratio));
      canvas.height = Math.max(1, Math.floor(video.videoHeight * ratio));
      painter.drawImage(video, 0, 0, canvas.width, canvas.height);
      encoding = true;
      canvas.toBlob(blob => {
        const encode = async () => {
          if (!blob || blob.size > MAX_JPEG_BYTES || this.screen !== stream) return;
          const frame = encodeBytes(await blob.arrayBuffer());
          if (this.screen === stream && frame !== lastFrame && onFrame(frame)) {
            lastFrame = frame;
          }
        };
        void encode().catch(() => {}).finally(() => { encoding = false; });
      }, 'image/jpeg', 0.72);
    }, 1000);
    return stream;
  }

  stopScreen() {
    window.clearInterval(this.screenTimer);
    stopTracks(this.screen);
    this.screen = undefined;
    if (this.screenVideo) this.screenVideo.srcObject = null;
    this.screenVideo = undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopScreen();
    stopTracks(this.microphone);
    this.capture?.port.close();
    this.capture?.disconnect();
    this.interrupt();
    void this.audio.close().catch(() => {});
  }
}
