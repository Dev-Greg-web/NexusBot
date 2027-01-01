import { PCM_FORMAT, type VadConfig, type VadSegment, type VadStats } from './voiceTypes.ts';

export const DEFAULT_VAD_CONFIG: Required<VadConfig> = {
  sampleRate: PCM_FORMAT.sampleRate,
  rmsThreshold: 0.015,
  hangoverMs: 650,
  minSpeechMs: 250,
  maxUtteranceMs: 20_000,
  preRollMs: 0,
};

function toPcm16Buffer(input: Buffer | Int16Array): Buffer {
  if (Buffer.isBuffer(input)) {
    const evenLen = input.length - (input.length % 2);
    return evenLen === input.length ? input : input.subarray(0, evenLen);
  }
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

export function computeRmsPcm16(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2);
  if (samples <= 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples);
}

export class VadSegmenter {
  private readonly cfg: Required<VadConfig>;
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;
  private preRollChunks: Buffer[] = [];
  private preRollBytes = 0;
  private isSpeaking = false;
  private silenceMs = 0;
  private speechStartedAt = 0;
  private rmsPeak = 0;
  private droppedSilenceSegments = 0;
  private emittedSegments = 0;

  constructor(config?: VadConfig) {
    this.cfg = {
      sampleRate: config?.sampleRate ?? DEFAULT_VAD_CONFIG.sampleRate,
      rmsThreshold: config?.rmsThreshold ?? DEFAULT_VAD_CONFIG.rmsThreshold,
      hangoverMs: config?.hangoverMs ?? DEFAULT_VAD_CONFIG.hangoverMs,
      minSpeechMs: config?.minSpeechMs ?? DEFAULT_VAD_CONFIG.minSpeechMs,
      maxUtteranceMs: config?.maxUtteranceMs ?? DEFAULT_VAD_CONFIG.maxUtteranceMs,
      preRollMs: config?.preRollMs ?? DEFAULT_VAD_CONFIG.preRollMs,
    };
  }

  private bytesToMs(bytes: number): number {
    const samples = Math.floor(bytes / PCM_FORMAT.bytesPerSample);
    return (samples / this.cfg.sampleRate) * 1000;
  }

  /**
   * Pushes a 16kHz mono PCM16 chunk and returns any finalized speech segments.
   * Pure silence chunks are dropped and counted in `droppedSilenceSegments`.
   */
  pushPcm(input: Buffer | Int16Array, nowMs = Date.now()): {
    segments: VadSegment[];
    speechActive: boolean;
    speechStarted: boolean;
  } {
    const pcm = toPcm16Buffer(input);
    if (pcm.length < 2) {
      return { segments: [], speechActive: this.isSpeaking, speechStarted: false };
    }

    const chunkMs = this.bytesToMs(pcm.length);
    const rms = computeRmsPcm16(pcm);
    const threshold = this.isSpeaking ? this.cfg.rmsThreshold * 0.45 : this.cfg.rmsThreshold;
    const isVoice = rms >= threshold;
    const segments: VadSegment[] = [];
    let speechStarted = false;

    if (isVoice) {
      if (!this.isSpeaking) {
        this.isSpeaking = true;
        this.speechStartedAt = nowMs;
        this.rmsPeak = rms;
        speechStarted = true;
        for (const pre of this.preRollChunks) this.append(pre);
        this.preRollChunks = [];
        this.preRollBytes = 0;
      } else if (rms > this.rmsPeak) {
        this.rmsPeak = rms;
      }
      this.silenceMs = 0;
      this.append(pcm);

      if (this.bytesToMs(this.bufferedBytes) >= this.cfg.maxUtteranceMs) {
        const seg = this.finalize(nowMs);
        if (seg) segments.push(seg);
      }
      return { segments, speechActive: this.isSpeaking, speechStarted };
    }

    if (!this.isSpeaking) {
      if (this.cfg.preRollMs > 0) {
        const copy = Buffer.from(pcm);
        this.preRollChunks.push(copy);
        this.preRollBytes += copy.length;
        while (this.preRollChunks.length > 1 && this.bytesToMs(this.preRollBytes) > this.cfg.preRollMs) {
          const dropped = this.preRollChunks.shift()!;
          this.preRollBytes -= dropped.length;
        }
      }
      this.droppedSilenceSegments++;
      return { segments: [], speechActive: false, speechStarted: false };
    }

    // In active speech: append trailing silence up to hangover window.
    this.append(pcm);
    this.silenceMs += chunkMs;

    if (
      this.silenceMs >= this.cfg.hangoverMs ||
      this.bytesToMs(this.bufferedBytes) >= this.cfg.maxUtteranceMs
    ) {
      const seg = this.finalize(nowMs);
      if (seg) segments.push(seg);
    }

    return { segments, speechActive: this.isSpeaking, speechStarted: false };
  }

  bufferPreRoll(input: Buffer | Int16Array): void {
    const pcm = toPcm16Buffer(input);
    if (pcm.length < 2 || this.cfg.preRollMs <= 0) return;
    const copy = Buffer.from(pcm);
    this.preRollChunks.push(copy);
    this.preRollBytes += copy.length;
    while (this.preRollChunks.length > 1 && this.bytesToMs(this.preRollBytes) > this.cfg.preRollMs) {
      const dropped = this.preRollChunks.shift()!;
      this.preRollBytes -= dropped.length;
    }
  }

  /** Flushes any buffered speech immediately (if it meets `minSpeechMs`). */
  flush(nowMs = Date.now()): VadSegment | null {
    if (!this.isSpeaking || this.bufferedBytes === 0) {
      this.clearBuffer();
      return null;
    }
    return this.finalize(nowMs);
  }

  reset(): void {
    this.clearBuffer();
    this.preRollChunks = [];
    this.preRollBytes = 0;
    this.droppedSilenceSegments = 0;
    this.emittedSegments = 0;
  }

  getStats(): VadStats {
    return {
      droppedSilenceSegments: this.droppedSilenceSegments,
      emittedSegments: this.emittedSegments,
      isSpeaking: this.isSpeaking,
      bufferedMs: this.bytesToMs(this.bufferedBytes),
    };
  }

  private append(chunk: Buffer): void {
    this.chunks.push(Buffer.from(chunk));
    this.bufferedBytes += chunk.length;
  }

  private finalize(endedAt: number): VadSegment | null {
    const durationMs = this.bytesToMs(this.bufferedBytes);
    if (durationMs < this.cfg.minSpeechMs) {
      this.droppedSilenceSegments++;
      this.clearBuffer();
      return null;
    }
    const pcm = Buffer.concat(this.chunks, this.bufferedBytes);
    const segment: VadSegment = {
      pcm,
      samples: Math.floor(pcm.length / PCM_FORMAT.bytesPerSample),
      durationMs,
      rmsPeak: this.rmsPeak,
      startedAt: this.speechStartedAt,
      endedAt,
    };
    this.emittedSegments++;
    this.clearBuffer();
    return segment;
  }

  private clearBuffer(): void {
    this.chunks = [];
    this.bufferedBytes = 0;
    this.isSpeaking = false;
    this.silenceMs = 0;
    this.speechStartedAt = 0;
    this.rmsPeak = 0;
  }
}
