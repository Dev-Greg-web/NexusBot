import crypto from 'node:crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { LocalWindowsTts } from './localWindowsTts.ts';
import type { TtsSpeakResult } from './voiceTypes.ts';

const DEFAULT_EDGE_VOICE = 'pl-PL-ZofiaNeural';

export interface EdgeNeuralTtsOptions {
  voice?: string;
  sendAudio: (payload: { playbackId: string; mimeType: string; dataBase64: string }) => boolean;
  sendStop: () => void;
  fallbackTts?: LocalWindowsTts;
}

export class EdgeNeuralTts {
  private readonly defaultVoice: string;
  private readonly sendAudio: EdgeNeuralTtsOptions['sendAudio'];
  private readonly sendStop: EdgeNeuralTtsOptions['sendStop'];
  private readonly fallback: LocalWindowsTts;
  private activePlaybackId: string | null = null;
  private resolvePlayback: ((interrupted: boolean) => void) | null = null;

  constructor(opts: EdgeNeuralTtsOptions) {
    this.defaultVoice = this.normalizeVoice(opts.voice);
    this.sendAudio = opts.sendAudio;
    this.sendStop = opts.sendStop;
    this.fallback = opts.fallbackTts ?? new LocalWindowsTts();
  }

  private normalizeVoice(voice?: string): string {
    if (voice && /^(pl-PL|en-US|en-GB)-\w+Neural$/i.test(voice.trim())) return voice.trim();
    return DEFAULT_EDGE_VOICE;
  }

  isSpeaking(): boolean {
    return this.activePlaybackId !== null || this.fallback.isSpeaking();
  }

  notifyPlaybackEnded(playbackId?: string): void {
    if (!this.activePlaybackId) return;
    if (playbackId && playbackId !== this.activePlaybackId) return;
    const resolve = this.resolvePlayback;
    this.activePlaybackId = null;
    this.resolvePlayback = null;
    resolve?.(false);
  }

  interrupt(): boolean {
    let interrupted = false;
    if (this.activePlaybackId) {
      const resolve = this.resolvePlayback;
      this.activePlaybackId = null;
      this.resolvePlayback = null;
      this.sendStop();
      resolve?.(true);
      interrupted = true;
    }
    if (this.fallback.interrupt()) interrupted = true;
    return interrupted;
  }

  async speak(text: string, opts?: { voice?: string; rate?: number }): Promise<TtsSpeakResult> {
    const clean = text
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const voice = this.normalizeVoice(opts?.voice ?? this.defaultVoice);
    if (!clean) {
      return { ok: true, voice, latencyMs: 0, durationMs: 0, interrupted: false };
    }

    const startedAt = performance.now();
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(clean);
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const mp3 = Buffer.concat(chunks);
      if (mp3.length < 100) throw new Error('Empty MP3 from Edge TTS');

      const playbackId = `tts-${crypto.randomUUID().slice(0, 8)}`;
      const latencyMs = Math.round(performance.now() - startedAt);
      console.info('[nexus-live] edge_tts_synthesized', JSON.stringify({ voice, bytes: mp3.length, latencyMs }));
      const sent = this.sendAudio({
        playbackId,
        mimeType: 'audio/mpeg',
        dataBase64: mp3.toString('base64'),
      });
      if (!sent) throw new Error('No active WebSocket client for Edge TTS playback');

      const interrupted = await new Promise<boolean>((resolve) => {
        this.activePlaybackId = playbackId;
        const timeoutMs = Math.min(60_000, Math.max(8_000, clean.length * 140 + 6_000));
        const timer = setTimeout(() => {
          if (this.activePlaybackId === playbackId) {
            this.activePlaybackId = null;
            this.resolvePlayback = null;
            resolve(true);
          }
        }, timeoutMs);
        timer.unref?.();
        this.resolvePlayback = (interrupted) => {
          clearTimeout(timer);
          resolve(interrupted);
        };
      });

      return {
        ok: true,
        voice,
        latencyMs,
        durationMs: Math.round(performance.now() - startedAt),
        interrupted,
      };
    } catch {
      return this.fallback.speak(clean, { voice: opts?.voice, rate: opts?.rate });
    }
  }
}
