import crypto from 'node:crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { sanitizeSpeechText } from './speechTextSanitizer.ts';
import type { TtsSpeakResult } from './voiceTypes.ts';

export const DEFAULT_EDGE_VOICE = 'pl-PL-ZofiaNeural';
const EDGE_TTS_CACHE_MAX = 40;
const EDGE_TTS_CACHE_MAX_CHARS = 90;
const edgeTtsAudioCache = new Map<string, Buffer>();

export function clearEdgeTtsCache(): void {
  edgeTtsAudioCache.clear();
}

export function getEdgeTtsCacheSize(): number {
  return edgeTtsAudioCache.size;
}

export const EDGE_VOICE_OPTIONS = [
  { id: 'pl-PL-ZofiaNeural', label: 'Zofia (PL, naturalny)', lang: 'pl' },
  { id: 'pl-PL-MarekNeural', label: 'Marek (PL, naturalny)', lang: 'pl' },
  { id: 'en-US-AriaNeural', label: 'Aria (EN, naturalny)', lang: 'en' },
] as const;

export interface TtsSpeakerLike {
  isSpeaking(): boolean;
  notifyPlaybackEnded?(playbackId?: string): void;
  interrupt(): boolean;
  speak(text: string, opts?: { voice?: string; rate?: number }): Promise<TtsSpeakResult>;
}

export interface EdgeNeuralTtsOptions {
  voice?: string;
  sendAudio: (payload: { playbackId: string; mimeType: string; dataBase64: string }) => boolean;
  sendStop: () => void;
  fallbackTts?: TtsSpeakerLike;
  synthesize?: (voice: string, text: string) => Promise<Buffer>;
}

export class EdgeNeuralTts {
  private defaultVoice: string;
  private readonly sendAudio: EdgeNeuralTtsOptions['sendAudio'];
  private readonly sendStop: EdgeNeuralTtsOptions['sendStop'];
  private readonly fallback: TtsSpeakerLike | null;
  private readonly synthesizeFn: (voice: string, text: string) => Promise<Buffer>;
  private activePlaybackId: string | null = null;
  private resolvePlayback: ((interrupted: boolean) => void) | null = null;
  private lastUsedEngine: 'edge' | 'piper' | 'windows' = 'edge';

  constructor(opts: EdgeNeuralTtsOptions) {
    this.defaultVoice = this.normalizeVoice(opts.voice);
    this.sendAudio = opts.sendAudio;
    this.sendStop = opts.sendStop;
    this.fallback = opts.fallbackTts ?? null;
    this.synthesizeFn = opts.synthesize ?? (async (voice, text) => {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text);
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    });
  }

  private normalizeVoice(voice?: string): string {
    if (voice && /^(pl-PL|en-US|en-GB)-\w+Neural$/i.test(voice.trim())) return voice.trim();
    return DEFAULT_EDGE_VOICE;
  }

  setDefaultVoice(voice?: string): void {
    this.defaultVoice = this.normalizeVoice(voice);
  }

  getDefaultVoice(): string {
    return this.defaultVoice;
  }

  getLastUsedEngine(): 'edge' | 'piper' | 'windows' {
    return this.lastUsedEngine;
  }

  isSpeaking(): boolean {
    return this.activePlaybackId !== null || Boolean(this.fallback?.isSpeaking());
  }

  notifyPlaybackEnded(playbackId?: string): void {
    if (this.activePlaybackId) {
      if (playbackId && playbackId !== this.activePlaybackId) return;
      const resolve = this.resolvePlayback;
      this.activePlaybackId = null;
      this.resolvePlayback = null;
      resolve?.(false);
      return;
    }
    this.fallback?.notifyPlaybackEnded?.(playbackId);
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
    if (this.fallback?.interrupt()) interrupted = true;
    return interrupted;
  }

  async speak(text: string, opts?: { voice?: string; rate?: number }): Promise<TtsSpeakResult> {
    const clean = sanitizeSpeechText(text);
    const voice = this.normalizeVoice(opts?.voice ?? this.defaultVoice);
    if (!clean) {
      return { ok: true, voice, latencyMs: 0, durationMs: 0, interrupted: false };
    }

    const startedAt = performance.now();
    try {
      const cacheEligible = clean.length <= EDGE_TTS_CACHE_MAX_CHARS;
      const cacheKey = `${voice}|${clean}`;
      let mp3: Buffer;
      let cacheHit = false;
      if (cacheEligible && edgeTtsAudioCache.has(cacheKey)) {
        mp3 = edgeTtsAudioCache.get(cacheKey)!;
        edgeTtsAudioCache.delete(cacheKey);
        edgeTtsAudioCache.set(cacheKey, mp3);
        cacheHit = true;
      } else {
        mp3 = await this.synthesizeFn(voice, clean);
        if (mp3.length < 100) throw new Error('Empty MP3 from Edge TTS');
        if (cacheEligible) {
          if (edgeTtsAudioCache.size >= EDGE_TTS_CACHE_MAX) {
            const oldestKey = edgeTtsAudioCache.keys().next().value;
            if (oldestKey !== undefined) edgeTtsAudioCache.delete(oldestKey);
          }
          edgeTtsAudioCache.set(cacheKey, mp3);
        }
      }

      const playbackId = `tts-${crypto.randomUUID().slice(0, 8)}`;
      const latencyMs = cacheHit ? 0 : Math.round(performance.now() - startedAt);
      console.info('[nexus-live] edge_tts_synthesized', JSON.stringify({ voice, bytes: mp3.length, latencyMs, cacheHit }));
      const sent = this.sendAudio({
        playbackId,
        mimeType: 'audio/mpeg',
        dataBase64: mp3.toString('base64'),
      });
      if (!sent) throw new Error('No active WebSocket client for Edge TTS playback');
      this.lastUsedEngine = 'edge';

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
        this.resolvePlayback = (flag) => {
          clearTimeout(timer);
          resolve(flag);
        };
      });

      return {
        ok: true,
        voice,
        latencyMs,
        durationMs: Math.round(performance.now() - startedAt),
        interrupted,
      };
    } catch (err) {
      console.warn('[nexus-live] edge_tts_fallback', err instanceof Error ? err.message : String(err));
      if (this.fallback) {
        const res = await this.fallback.speak(clean, { voice: opts?.voice, rate: opts?.rate });
        this.lastUsedEngine = res.voice === 'piper' ? 'piper' : 'windows';
        return res;
      }
      return { ok: false, voice, latencyMs: 0, durationMs: 0, interrupted: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
