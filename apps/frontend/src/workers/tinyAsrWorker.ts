// Web Worker for TinyASR (Apache 2.0) browser-side 16 kHz mono PCM resampling,
// energy-based VAD / silence gating, Cache API model management, and real WASM decoding.

import { fetchCachedBinary, TinyAsrWasmEngine } from './tinyAsrRuntime';

export type TinyAsrWorkerRequest =
  | { type: 'download'; packId: string; url: string; minBytes?: number; wasmUrl?: string; vadUrl?: string }
  | { type: 'cancel'; packId: string }
  | { type: 'resample'; id: string; samples: Float32Array; sampleRate: number; rmsThreshold?: number }
  | {
      type: 'transcribe';
      id: string;
      packId: string;
      lang: string;
      modelUrl: string;
      wasmUrl: string;
      vadUrl: string;
      minBytes?: number;
      samples: Float32Array;
      sampleRate: number;
      rmsThreshold?: number;
    };

export type TinyAsrWorkerResponse =
  | { type: 'progress'; packId: string; percent: number; receivedBytes: number; totalBytes: number }
  | { type: 'downloaded'; packId: string; sizeBytes: number }
  | { type: 'status'; id: string; message: string }
  | { type: 'transcript'; id: string; text: string; durationMs: number; rmsPeak: number; hasSpeech: boolean }
  | { type: 'error'; packId?: string; id?: string; message: string }
  | { type: 'pcm16'; id: string; pcm: ArrayBuffer; hasSpeech: boolean; rmsPeak: number; durationMs: number };

const DEFAULT_WASM_URL = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr.wasm';
const DEFAULT_VAD_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz';
const controllers = new Map<string, AbortController>();
const engine = new TinyAsrWasmEngine();

function resampleTo16kMonoFloat(samples: Float32Array, inputRate: number): { float32: Float32Array; rmsPeak: number } {
  const ratio = Math.max(0.1, inputRate / 16000);
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const float32 = new Float32Array(outLen);
  let rmsPeak = 0;

  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      const v = samples[j];
      sum += v;
      const abs = Math.abs(v);
      if (abs > rmsPeak) rmsPeak = abs;
      count++;
    }
    float32[i] = Math.max(-1, Math.min(1, count > 0 ? sum / count : 0));
  }
  return { float32, rmsPeak };
}

function floatToPcm16(float32: Float32Array): Int16Array {
  const pcm = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = float32[i];
    pcm[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return pcm;
}

async function handleDownload(
  packId: string,
  url: string,
  minBytes = 1024,
  wasmUrl = DEFAULT_WASM_URL,
  vadUrl = DEFAULT_VAD_URL,
): Promise<void> {
  const ac = new AbortController();
  controllers.set(packId, ac);
  try {
    const [modelBytes] = await Promise.all([
      fetchCachedBinary(url, {
        minBytes,
        signal: ac.signal,
        onProgress: (percent, receivedBytes, totalBytes) => {
          self.postMessage({ type: 'progress', packId, percent, receivedBytes, totalBytes } satisfies TinyAsrWorkerResponse);
        },
      }),
      fetchCachedBinary(wasmUrl, { minBytes: 10_000, signal: ac.signal }),
      fetchCachedBinary(vadUrl, { minBytes: 100_000, signal: ac.signal }),
    ]);
    self.postMessage({ type: 'downloaded', packId, sizeBytes: modelBytes.byteLength } satisfies TinyAsrWorkerResponse);
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'AbortError'
        ? `Anulowano pobieranie paczki ${packId}.`
        : err instanceof Error
          ? err.message
          : 'Błąd pobierania paczki TinyASR.';
    self.postMessage({ type: 'error', packId, message: msg } satisfies TinyAsrWorkerResponse);
  } finally {
    controllers.delete(packId);
  }
}

async function handleTranscribe(req: Extract<TinyAsrWorkerRequest, { type: 'transcribe' }>): Promise<void> {
  try {
    const threshold = req.rmsThreshold ?? 0.015;
    const { float32, rmsPeak } = resampleTo16kMonoFloat(req.samples, req.sampleRate);
    const hasSpeech = rmsPeak >= threshold && float32.length >= 1600;
    const durationMs = Math.round((float32.length / 16000) * 1000);
    if (!hasSpeech) {
      self.postMessage({ type: 'transcript', id: req.id, text: '', durationMs, rmsPeak, hasSpeech: false } satisfies TinyAsrWorkerResponse);
      return;
    }
    self.postMessage({ type: 'status', id: req.id, message: `Ładowanie modelu TinyASR (${req.packId})…` } satisfies TinyAsrWorkerResponse);
    await engine.ensureModel({
      packId: req.packId,
      modelUrl: req.modelUrl,
      wasmUrl: req.wasmUrl || DEFAULT_WASM_URL,
      vadUrl: req.vadUrl || DEFAULT_VAD_URL,
      minBytes: req.minBytes,
      onProgress: (percent) => {
        self.postMessage({
          type: 'status',
          id: req.id,
          message: percent < 100 ? `Pobieranie TinyASR (${req.packId})… ${percent}%` : `Inicjalizacja TinyASR WASM…`,
        } satisfies TinyAsrWorkerResponse);
      },
    });
    self.postMessage({ type: 'status', id: req.id, message: 'Rozpoznaję mowę lokalnie (TinyASR WASM)…' } satisfies TinyAsrWorkerResponse);
    const text = engine.transcribeFloat32(float32, req.lang);
    self.postMessage({ type: 'transcript', id: req.id, text, durationMs, rmsPeak, hasSpeech: true } satisfies TinyAsrWorkerResponse);
  } catch (err) {
    self.postMessage({
      type: 'error',
      id: req.id,
      message: err instanceof Error ? err.message : 'Błąd dekodowania TinyASR WASM.',
    } satisfies TinyAsrWorkerResponse);
  }
}

self.addEventListener('message', (event: MessageEvent<TinyAsrWorkerRequest>) => {
  const data = event.data;
  if (!data) return;
  if (data.type === 'cancel') {
    controllers.get(data.packId)?.abort();
    return;
  }
  if (data.type === 'download') {
    void handleDownload(data.packId, data.url, data.minBytes, data.wasmUrl, data.vadUrl);
    return;
  }
  if (data.type === 'transcribe') {
    void handleTranscribe(data);
    return;
  }
  if (data.type === 'resample') {
    const threshold = data.rmsThreshold ?? 0.02;
    const { float32, rmsPeak } = resampleTo16kMonoFloat(data.samples, data.sampleRate);
    const pcm = floatToPcm16(float32);
    const hasSpeech = rmsPeak >= threshold && pcm.length >= 1600;
    const durationMs = Math.round((pcm.length / 16000) * 1000);
    const outBuf = new Uint8Array(pcm.buffer).slice().buffer;
    const payload: TinyAsrWorkerResponse = { type: 'pcm16', id: data.id, pcm: outBuf, hasSpeech, rmsPeak, durationMs };
    (self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }).postMessage(payload, [outBuf]);
  }
});
