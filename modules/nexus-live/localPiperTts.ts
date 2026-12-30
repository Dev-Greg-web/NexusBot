import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { killProcessTreeSafe } from '../computer-use/processSpawn.ts';
import { EdgeNeuralTts } from './edgeNeuralTts.ts';
import type { TtsSpeakResult } from './voiceTypes.ts';

const DEFAULT_PIPER_BIN = 'tools/piper/piper.exe';
const DEFAULT_PIPER_MODEL = 'models/piper/pl_PL-gosia-medium.onnx';

export interface LocalPiperTtsOptions {
  binaryPath?: string;
  modelPath?: string;
  voice?: string;
  sendAudio: (payload: { playbackId: string; mimeType: string; dataBase64: string }) => boolean;
  sendStop: () => void;
  fallbackTts?: EdgeNeuralTts;
}

export class LocalPiperTts {
  private readonly binaryPath: string;
  private readonly modelPath: string;
  private readonly sendAudio: LocalPiperTtsOptions['sendAudio'];
  private readonly sendStop: LocalPiperTtsOptions['sendStop'];
  private readonly fallback: EdgeNeuralTts;
  private activeProcess: ChildProcess | null = null;
  private activePlaybackId: string | null = null;
  private resolvePlayback: ((interrupted: boolean) => void) | null = null;

  constructor(opts: LocalPiperTtsOptions) {
    this.binaryPath = opts.binaryPath ?? path.resolve(process.cwd(), DEFAULT_PIPER_BIN);
    this.modelPath = opts.modelPath ?? path.resolve(process.cwd(), DEFAULT_PIPER_MODEL);
    this.sendAudio = opts.sendAudio;
    this.sendStop = opts.sendStop;
    this.fallback = opts.fallbackTts ?? new EdgeNeuralTts({
      voice: opts.voice,
      sendAudio: opts.sendAudio,
      sendStop: opts.sendStop,
    });
  }

  isSpeaking(): boolean {
    return this.activePlaybackId !== null || this.activeProcess !== null || this.fallback.isSpeaking();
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
    this.fallback.notifyPlaybackEnded(playbackId);
  }

  interrupt(): boolean {
    let interrupted = false;
    if (this.activeProcess) {
      killProcessTreeSafe(this.activeProcess);
      this.activeProcess = null;
      interrupted = true;
    }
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
    const cleanText = text
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    text = cleanText;
    const clean = text.trim();
    if (!clean) {
      return { ok: true, voice: 'piper', latencyMs: 0, durationMs: 0, interrupted: false };
    }
    if (!fs.existsSync(this.binaryPath) || !fs.existsSync(this.modelPath)) {
      return this.fallback.speak(clean, opts);
    }

    const startedAt = performance.now();
    const tmpWav = path.join(os.tmpdir(), `nexus-piper-${crypto.randomUUID()}.wav`);
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(this.binaryPath, ['-m', this.modelPath, '-f', tmpWav], {
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'ignore', 'pipe'],
        });
        this.activeProcess = child;
        let stderr = '';
        child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
        child.on('error', (err) => {
          if (this.activeProcess === child) this.activeProcess = null;
          reject(err);
        });
        child.on('close', (code) => {
          if (this.activeProcess === child) this.activeProcess = null;
          if (code !== 0) reject(new Error(stderr.trim() || `piper exited with code ${code}`));
          else resolve();
        });
        child.stdin?.end(Buffer.from(clean, 'utf8'));
      });

      const wav = await readFile(tmpWav);
      if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.length % 2 !== 0) {
        throw new Error(`Invalid WAV from Piper TTS (bytes=${wav.length})`);
      }

      const playbackId = `tts-${crypto.randomUUID().slice(0, 8)}`;
      const latencyMs = Math.round(performance.now() - startedAt);
      console.info('[nexus-live] piper_tts_synthesized', JSON.stringify({ bytes: wav.length, latencyMs }));

      const sent = this.sendAudio({
        playbackId,
        mimeType: 'audio/wav',
        dataBase64: wav.toString('base64'),
      });
      if (!sent) throw new Error('No active WebSocket client for Piper TTS playback');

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
        voice: path.basename(this.modelPath),
        latencyMs,
        durationMs: Math.round(performance.now() - startedAt),
        interrupted,
      };
    } catch {
      return this.fallback.speak(clean, opts);
    } finally {
      await unlink(tmpWav).catch(() => {});
    }
  }
}
