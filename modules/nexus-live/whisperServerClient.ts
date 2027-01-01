import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { killProcessTreeSafe } from '../computer-use/processSpawn.ts';
import { AVG_LOGPROB_THRESHOLD, NO_SPEECH_PROB_THRESHOLD } from './sttNoiseFilter.ts';

const DEFAULT_SERVER_PORT = 8178;
const DEFAULT_SERVER_URL = `http://127.0.0.1:${DEFAULT_SERVER_PORT}`;

let autoWhisperServer: ChildProcess | null = null;
let autoWhisperHooked = false;
let autoWhisperReadyPromise: Promise<boolean> | null = null;

export interface WhisperVerboseSegment {
  text?: string;
  no_speech_prob?: number;
  avg_logprob?: number;
}

export interface WhisperVerboseJson {
  text?: string;
  no_speech_prob?: number;
  avg_logprob?: number;
  segments?: WhisperVerboseSegment[];
}

export interface ParsedWhisperConfidence {
  text: string;
  noSpeechProb?: number;
  avgLogprob?: number;
  lowConfidence: boolean;
}

export function parseVerboseWhisperJson(json: WhisperVerboseJson): ParsedWhisperConfidence {
  const segments = Array.isArray(json.segments) ? json.segments : [];
  let maxNoSpeech: number | undefined = typeof json.no_speech_prob === 'number' && Number.isFinite(json.no_speech_prob)
    ? json.no_speech_prob
    : undefined;
  let minLogprob: number | undefined = typeof json.avg_logprob === 'number' && Number.isFinite(json.avg_logprob)
    ? json.avg_logprob
    : undefined;

  for (const seg of segments) {
    if (typeof seg.no_speech_prob === 'number' && Number.isFinite(seg.no_speech_prob)) {
      maxNoSpeech = maxNoSpeech === undefined ? seg.no_speech_prob : Math.max(maxNoSpeech, seg.no_speech_prob);
    }
    if (typeof seg.avg_logprob === 'number' && Number.isFinite(seg.avg_logprob)) {
      minLogprob = minLogprob === undefined ? seg.avg_logprob : Math.min(minLogprob, seg.avg_logprob);
    }
  }

  const rawText = (typeof json.text === 'string' && json.text.trim())
    ? json.text.trim()
    : segments.map((s) => (s.text ?? '').trim()).filter(Boolean).join(' ').trim();

  const lowConfidence = Boolean(
    (maxNoSpeech !== undefined && maxNoSpeech > NO_SPEECH_PROB_THRESHOLD)
    || (minLogprob !== undefined && minLogprob < AVG_LOGPROB_THRESHOLD),
  );

  return {
    text: rawText,
    noSpeechProb: maxNoSpeech,
    avgLogprob: minLogprob,
    lowConfidence,
  };
}

export async function waitForWhisperServerReady(url: string, maxWaitMs = 8000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/`, { method: 'GET' });
      if (res.ok || res.status < 500) return true;
    } catch {
      // Not ready yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

export function ensureWhisperServerStarted(
  modelPath: string | null,
  findServerExe: () => string | null,
): string | null {
  const envUrl = process.env.NEXUS_WHISPER_SERVER_URL?.trim();
  if (envUrl) return envUrl;
  if (autoWhisperServer && !autoWhisperServer.killed && autoWhisperServer.exitCode === null) {
    return DEFAULT_SERVER_URL;
  }
  if (!modelPath) return null;
  const serverExe = findServerExe();
  if (!serverExe) return null;
  try {
    const child = spawn(
      serverExe,
      ['-m', modelPath, '-l', 'pl', '--host', '127.0.0.1', '--port', String(DEFAULT_SERVER_PORT)],
      { windowsHide: true, shell: false, stdio: 'ignore' },
    );
    autoWhisperServer = child;
    child.on('exit', () => {
      if (autoWhisperServer === child) autoWhisperServer = null;
    });
    if (!autoWhisperHooked) {
      autoWhisperHooked = true;
      const cleanup = () => {
        if (autoWhisperServer) {
          killProcessTreeSafe(autoWhisperServer);
          autoWhisperServer = null;
        }
      };
      process.once('exit', cleanup);
      process.once('SIGINT', cleanup);
      process.once('SIGTERM', cleanup);
    }
    console.info('[nexus-live] whisper_server_autostarted', JSON.stringify({ url: DEFAULT_SERVER_URL, modelPath }));
    return DEFAULT_SERVER_URL;
  } catch {
    return null;
  }
}

export async function ensureWhisperReadyPromise(serverUrl: string): Promise<boolean> {
  if (!autoWhisperReadyPromise) {
    autoWhisperReadyPromise = waitForWhisperServerReady(serverUrl).then((ok) => {
      if (!ok) autoWhisperReadyPromise = null;
      return ok;
    });
  }
  return autoWhisperReadyPromise;
}

export async function transcribeViaWhisperServer(params: {
  serverUrl: string;
  wavBuffer: Buffer;
  language: string;
  prompt: string;
  modelPath: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: true; parsed: ParsedWhisperConfidence; modelProcessingMs: number } | { ok: false }> {
  await ensureWhisperReadyPromise(params.serverUrl);
  const modelStarted = performance.now();
  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(params.wavBuffer)], { type: 'audio/wav' }), 'audio.wav');
    form.append('language', params.language);
    form.append('temperature', '0.0');
    form.append('no_speech_thold', String(NO_SPEECH_PROB_THRESHOLD));
    form.append('prompt', params.prompt);
    form.append('response_format', 'verbose_json');
    const res = await fetch(`${params.serverUrl.replace(/\/$/, '')}/inference`, {
      method: 'POST',
      body: form,
      signal: params.signal,
    });
    if (!res.ok) {
      console.warn('[nexus-live] whisper_server_error', JSON.stringify({ status: res.status, serverUrl: params.serverUrl }));
      return { ok: false };
    }
    const json = (await res.json()) as WhisperVerboseJson;
    const parsed = parseVerboseWhisperJson(json);
    const modelProcessingMs = Math.round(performance.now() - modelStarted);
    console.info('[nexus-live] whisper_backend', JSON.stringify({
      mode: 'server',
      model: params.modelPath ? path.basename(params.modelPath) : null,
      modelProcessingMs,
      lowConfidence: parsed.lowConfidence,
      noSpeechProb: parsed.noSpeechProb,
      avgLogprob: parsed.avgLogprob,
    }));
    return { ok: true, parsed, modelProcessingMs };
  } catch (err) {
    if (params.signal?.aborted) {
      throw err;
    }
    console.warn('[nexus-live] whisper_server_error', JSON.stringify({
      serverUrl: params.serverUrl,
      error: err instanceof Error ? err.message : String(err),
    }));
    return { ok: false };
  }
}
