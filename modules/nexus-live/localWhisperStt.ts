import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { killProcessTreeSafe } from '../computer-use/processSpawn.ts';
import { listInstalledAppNames } from './liveInstantActions.ts';
import { PCM_FORMAT, WHISPER_DOWNLOAD_SPEC, type SttResult } from './voiceTypes.ts';
import {
  ensureWhisperReadyPromise,
  ensureWhisperServerStarted,
  transcribeViaWhisperServer,
} from './whisperServerClient.ts';

export const DEFAULT_WHISPER_THREADS = 8;
export const MAX_WHISPER_THREADS = 64;

export interface WhisperSttOptions {
  binaryPath?: string;
  modelPath?: string;
  language?: string;
  threads?: number;
  timeoutMs?: number;
  spawnFn?: typeof spawn;
  existsFn?: (p: string) => boolean;
}

const DEFAULT_BIN_CANDIDATES = [
  'whisper-cli.exe', 'whisper-cli', 'bin/whisper-cli.exe',
  'tools/whisper/whisper-cli.exe', 'data/whisper/whisper-cli.exe',
];
const DEFAULT_MODEL_CANDIDATES = [
  'models/ggml-large-v3-turbo-q5_0.bin', 'models/ggml-large-v3-turbo.bin',
  'models/whisper/ggml-large-v3-turbo-q5_0.bin', 'models/ggml-small-q5_1.bin',
  'models/whisper/ggml-small-q5_1.bin', 'models/whisper/ggml-small.bin',
  'models/ggml-small.bin', 'tools/whisper/ggml-small-q5_1.bin',
  'data/whisper/ggml-small-q5_1.bin',
];

const BASE_WHISPER_PROMPT =
  'Claude, Anthropic, ChatGPT, OpenAI, Gemini, YouTube, NotebookLM, Chrome, Edge, NexusBot, Voice Lock, DaVinci Resolve, VS Code, Spotify, Discord, Obsidian, Antigravity, Fizyka, przygotuj projekt pod montaż. ' +
  'Otwórz, zamknij kartę, zamknij przeglądarkę, znajdź film, włącz pierwszy film, drugi film, trzeci film, zatrzymaj film, wznów film, cofnij.';

const loggedMissingModels = new Set<string>();
const loggedMissingBins = new Set<string>();

export function resolveWhisperThreads(raw?: number | string): number {
  const candidate = raw ?? process.env.NEXUS_WHISPER_THREADS ?? process.env.WHISPER_CPP_THREADS;
  if (candidate === undefined || candidate === null || candidate === '') return DEFAULT_WHISPER_THREADS;
  const parsed = typeof candidate === 'number' ? candidate : Number(String(candidate).trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_WHISPER_THREADS) return DEFAULT_WHISPER_THREADS;
  return parsed;
}

function stripOuterQuotes(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function findFirstExisting(candidates: string[], exists: (p: string) => boolean): string | null {
  const resPath = (process as { resourcesPath?: string }).resourcesPath;
  const bases = resPath ? [process.cwd(), path.resolve(resPath)] : [process.cwd()];
  for (const base of bases) {
    for (const rel of candidates) {
      const abs = path.resolve(base, rel);
      if (exists(abs)) return abs;
    }
  }
  return null;
}

function findInPath(exeNames: string[], exists: (p: string) => boolean): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const cleanDir = stripOuterQuotes(dir);
    for (const name of exeNames) {
      const candidate = path.join(cleanDir, name);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

/** Builds a 44-byte RIFF/WAVE header wrapping raw 16kHz mono PCM16 bytes. */
export function buildWavBuffer(
  pcm16: Buffer,
  sampleRate: number = PCM_FORMAT.sampleRate,
  channels: number = PCM_FORMAT.channels,
): Buffer {
  const blockAlign = (channels * PCM_FORMAT.bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm16.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(PCM_FORMAT.bitDepth, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm16.length, 40);
  return Buffer.concat([header, pcm16]);
}

export async function warmupWhisperServer(): Promise<void> {
  const startedAt = Date.now();
  const exists = (p: string) => fs.existsSync(p);
  const { binaryPath, modelPath } = resolveWhisperPaths({ existsFn: exists });
  console.info('[nexus-live] whisper_warmup', JSON.stringify({
    binaryPath, modelPath,
    envModel: process.env.NEXUS_WHISPER_MODEL ?? process.env.WHISPER_CPP_MODEL ?? null,
    optModel: null,
  }));
  const url = ensureWhisperServerStarted(
    modelPath,
    () => findFirstExisting(['tools/whisper/whisper-server.exe', 'whisper-server.exe'], exists),
  );
  if (!url) return;
  const ready = await ensureWhisperReadyPromise(url);
  if (ready) {
    console.info('[nexus-live] whisper_server_ready', JSON.stringify({
      url, model: modelPath ? path.basename(modelPath) : null, startupMs: Date.now() - startedAt,
    }));
  }
}

export function resolveWhisperPaths(
  opts?: Pick<WhisperSttOptions, 'binaryPath' | 'modelPath' | 'existsFn'>,
): { binaryPath: string | null; modelPath: string | null } {
  const exists = opts?.existsFn ?? ((p: string) => fs.existsSync(p));
  const rawBin = opts?.binaryPath ?? process.env.NEXUS_WHISPER_BIN ?? process.env.WHISPER_CPP_BIN;
  const explicitBin = typeof rawBin === 'string' ? stripOuterQuotes(rawBin) : '';
  let binaryPath: string | null = null;
  if (explicitBin && exists(explicitBin)) {
    binaryPath = path.resolve(explicitBin);
  } else {
    if (explicitBin && !loggedMissingBins.has(explicitBin)) {
      loggedMissingBins.add(explicitBin);
      console.warn('[nexus-live] whisper_binary_fallback', JSON.stringify({ missing: explicitBin }));
    }
    binaryPath = findFirstExisting(DEFAULT_BIN_CANDIDATES, exists) ?? findInPath(['whisper-cli.exe', 'whisper-cli'], exists);
  }

  const rawModel = opts?.modelPath ?? process.env.NEXUS_WHISPER_MODEL ?? process.env.WHISPER_CPP_MODEL;
  const explicitModel = typeof rawModel === 'string' ? stripOuterQuotes(rawModel) : '';
  let modelPath: string | null = null;
  if (explicitModel && exists(explicitModel)) {
    modelPath = path.resolve(explicitModel);
  } else {
    if (explicitModel && !loggedMissingModels.has(explicitModel)) {
      loggedMissingModels.add(explicitModel);
      console.warn('[nexus-live] whisper_model_fallback', JSON.stringify({ missing: explicitModel }));
    }
    const envModel = process.env.NEXUS_WHISPER_MODEL ?? process.env.WHISPER_CPP_MODEL;
    const cleanEnvModel = typeof envModel === 'string' ? stripOuterQuotes(envModel) : '';
    modelPath = (cleanEnvModel && exists(cleanEnvModel))
      ? path.resolve(cleanEnvModel)
      : findFirstExisting(DEFAULT_MODEL_CANDIDATES, exists);
  }
  return { binaryPath, modelPath };
}

export function parseWhisperTimings(stderr: string): number | null {
  const m = stderr.match(/(?:total|processing)\s+time\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*ms/i);
  if (!m) return null;
  const val = Number.parseFloat(m[1]);
  return Number.isFinite(val) ? Math.round(val) : null;
}

function buildWhisperPrompt(): string {
  const apps = listInstalledAppNames(12).join(', ').slice(0, 120);
  return apps ? `${BASE_WHISPER_PROMPT} Aplikacje: ${apps}.` : BASE_WHISPER_PROMPT;
}

export class LocalWhisperStt {
  private readonly binaryPath?: string;
  private readonly modelPath?: string;
  private readonly language: string;
  private readonly threads: number;
  private readonly timeoutMs: number;
  private readonly spawnFn: typeof spawn;
  private readonly existsFn: (p: string) => boolean;

  constructor(opts?: WhisperSttOptions) {
    this.binaryPath = opts?.binaryPath;
    this.modelPath = opts?.modelPath;
    this.language = opts?.language ?? 'pl';
    this.threads = resolveWhisperThreads(opts?.threads);
    this.timeoutMs = opts?.timeoutMs ?? 60_000;
    this.spawnFn = opts?.spawnFn ?? spawn;
    this.existsFn = opts?.existsFn ?? ((p: string) => fs.existsSync(p));
  }

  probe(): {
    ready: boolean; binaryPath: string | null; modelPath: string | null;
    errorCode?: 'MISSING_BINARY' | 'MISSING_MODEL'; downloadSpec?: typeof WHISPER_DOWNLOAD_SPEC;
  } {
    const { binaryPath, modelPath } = resolveWhisperPaths({ binaryPath: this.binaryPath, modelPath: this.modelPath, existsFn: this.existsFn });
    if (!binaryPath) return { ready: false, binaryPath, modelPath, errorCode: 'MISSING_BINARY', downloadSpec: WHISPER_DOWNLOAD_SPEC };
    if (!modelPath) return { ready: false, binaryPath, modelPath, errorCode: 'MISSING_MODEL', downloadSpec: WHISPER_DOWNLOAD_SPEC };
    return { ready: true, binaryPath, modelPath };
  }

  async transcribe(pcm16: Buffer, opts?: { language?: string; threads?: number; signal?: AbortSignal; timeoutMs?: number }): Promise<SttResult> {
    const waitStarted = performance.now();
    const language = opts?.language ?? this.language;
    const threads = opts?.threads !== undefined ? resolveWhisperThreads(opts.threads) : this.threads;
    const timeoutMs = opts?.timeoutMs ?? this.timeoutMs;
    const elapsedWait = () => Math.round(performance.now() - waitStarted);
    if (!pcm16 || pcm16.length < 2) return { ok: false, text: '', language, modelProcessingMs: 0, totalWaitMs: elapsedWait(), errorCode: 'EMPTY_AUDIO', error: 'Audio buffer is empty.' };
    const probe = this.probe();
    const serverUrl = this.spawnFn === spawn ? ensureWhisperServerStarted(probe.modelPath, () => findFirstExisting(['tools/whisper/whisper-server.exe', 'whisper-server.exe'], this.existsFn)) : null;
    if (serverUrl) {
      try {
        const srv = await transcribeViaWhisperServer({ serverUrl, wavBuffer: buildWavBuffer(pcm16), language, prompt: buildWhisperPrompt(), modelPath: probe.modelPath, signal: opts?.signal });
        if (srv.ok) return { ok: true, text: srv.parsed.text, language, modelProcessingMs: srv.modelProcessingMs, totalWaitMs: elapsedWait(), lowConfidence: srv.parsed.lowConfidence, noSpeechProb: srv.parsed.noSpeechProb, avgLogprob: srv.parsed.avgLogprob };
      } catch {
        if (opts?.signal?.aborted) return { ok: false, text: '', language, modelProcessingMs: 0, totalWaitMs: elapsedWait(), errorCode: 'CANCELLED', error: 'Transcription cancelled.' };
      }
    }
    if (!probe.ready) {
      const error = probe.errorCode === 'MISSING_BINARY' ? 'whisper-cli binary not found. Set NEXUS_WHISPER_BIN or configure sttBinaryPath.' : 'Whisper GGML model not found. Set NEXUS_WHISPER_MODEL or configure sttModelPath.';
      return { ok: false, text: '', language, modelProcessingMs: 0, totalWaitMs: elapsedWait(), errorCode: probe.errorCode, error, binaryPath: probe.binaryPath ?? undefined, modelPath: probe.modelPath ?? undefined, downloadSpec: WHISPER_DOWNLOAD_SPEC };
    }

    const tmpWav = path.join(os.tmpdir(), `nexus-stt-${crypto.randomUUID()}.wav`);
    try {
      await writeFile(tmpWav, buildWavBuffer(pcm16));
      const args = ['-m', probe.modelPath!, '-l', language, '-t', String(threads), '--prompt', buildWhisperPrompt(), '-nt', '--no-prints', '-f', tmpWav];
      const modelStarted = performance.now();
      const exec = await this.runProcess(probe.binaryPath!, args, timeoutMs, opts?.signal);
      const modelProcessingMs = parseWhisperTimings(exec.stderr) ?? Math.round(performance.now() - modelStarted);
      const base = { language, modelProcessingMs, totalWaitMs: elapsedWait(), binaryPath: probe.binaryPath!, modelPath: probe.modelPath! };
      if (exec.cancelled) return { ok: false, text: '', ...base, errorCode: 'CANCELLED', error: 'Transcription cancelled.' };
      if (exec.timedOut) return { ok: false, text: '', ...base, errorCode: 'TIMEOUT', error: `whisper-cli timed out after ${timeoutMs}ms.` };
      if (exec.exitCode !== 0 || exec.spawnError) {
        return { ok: false, text: '', ...base, errorCode: 'PROCESS_ERROR', error: exec.spawnError ?? (exec.stderr.trim() || `whisper-cli exited with code ${exec.exitCode}`) };
      }
      return { ok: true, text: exec.stdout.trim(), ...base };
    } finally {
      await unlink(tmpWav).catch(() => {});
    }
  }

  private runProcess(
    command: string, args: string[], timeoutMs: number, signal?: AbortSignal,
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string; cancelled: boolean; timedOut: boolean; spawnError?: string }> {
    return new Promise((resolve) => {
      if (signal?.aborted) { resolve({ exitCode: null, stdout: '', stderr: '', cancelled: true, timedOut: false }); return; }
      let stdout = ''; let stderr = ''; let settled = false; let cancelled = false; let timedOut = false;
      let child: ChildProcess;
      try {
        child = this.spawnFn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        resolve({ exitCode: null, stdout: '', stderr: '', cancelled: false, timedOut: false, spawnError: err instanceof Error ? err.message : String(err) });
        return;
      }
      const finish = (exitCode: number | null, spawnError?: string) => {
        if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
        resolve({ exitCode, stdout, stderr, cancelled, timedOut, spawnError });
      };
      const onAbort = () => { cancelled = true; killProcessTreeSafe(child); };
      const timer = setTimeout(() => { timedOut = true; killProcessTreeSafe(child); }, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout?.on('data', (d: Buffer | string) => { stdout += d.toString(); });
      child.stderr?.on('data', (d: Buffer | string) => { stderr += d.toString(); });
      child.on('error', (err: Error) => finish(null, err.message));
      child.on('close', (code: number | null) => finish(code));
    });
  }
}
