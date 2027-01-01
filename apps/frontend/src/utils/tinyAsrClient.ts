import type { SttLanguageMode, TinyAsrPackInfo } from './voiceSettingsApi';
import type { TinyAsrWorkerResponse } from '../workers/tinyAsrWorker';

const DEFAULT_WASM_URL = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr.wasm';
const DEFAULT_VAD_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz';

interface PendingJob {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onStatus?: (message: string) => void;
}

let sharedWorker: Worker | null = null;
const pending = new Map<string, PendingJob>();
let seq = 0;

function getWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const worker = new Worker(new URL('../workers/tinyAsrWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<TinyAsrWorkerResponse>) => {
    const msg = ev.data;
    if (!msg || !('id' in msg) || !msg.id) return;
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === 'status') {
      job.onStatus?.(msg.message);
      return;
    }
    if (msg.type === 'transcript') {
      pending.delete(msg.id);
      job.resolve(msg.text);
      return;
    }
    if (msg.type === 'error') {
      pending.delete(msg.id);
      job.reject(new Error(msg.message));
    }
  };
  worker.onerror = (ev) => {
    const err = new Error(ev.message || 'Błąd Web Workera TinyASR WASM.');
    for (const [, job] of pending) job.reject(err);
    pending.clear();
  };
  sharedWorker = worker;
  return worker;
}

function resolvePackAndLang(languageMode: SttLanguageMode, packs: TinyAsrPackInfo[]): { pack: TinyAsrPackInfo; lang: string } {
  if (languageMode === 'en') {
    const enPack = packs.find((p) => p.languages.includes('en')) ?? packs[0];
    return { pack: enPack, lang: 'en' };
  }
  const plPack = packs.find((p) => p.languages.includes('pl')) ?? packs[0];
  return { pack: plPack, lang: 'pl' };
}

export function transcribeWithTinyAsr(opts: {
  samples: Float32Array;
  sampleRate: number;
  languageMode: SttLanguageMode;
  packs: TinyAsrPackInfo[];
  wasmUrl?: string;
  vadUrl?: string;
  vadEnabled?: boolean;
  onStatus?: (message: string) => void;
}): Promise<string> {
  if (typeof WebAssembly !== 'object') {
    return Promise.reject(new Error('Przeglądarka nie obsługuje WebAssembly (WASM).'));
  }
  if (!opts.packs.length) {
    return Promise.reject(new Error('Brak dostępnych paczek modeli TinyASR.'));
  }
  const { pack, lang } = resolvePackAndLang(opts.languageMode, opts.packs);
  const id = `tasr-${++seq}-${Date.now()}`;
  const worker = getWorker();
  return new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject, onStatus: opts.onStatus });
    const copy = new Float32Array(opts.samples);
    worker.postMessage(
      {
        type: 'transcribe',
        id,
        packId: pack.id,
        lang,
        modelUrl: pack.url,
        wasmUrl: opts.wasmUrl || DEFAULT_WASM_URL,
        vadUrl: opts.vadUrl || DEFAULT_VAD_URL,
        minBytes: pack.minBytes,
        samples: copy,
        sampleRate: opts.sampleRate,
        rmsThreshold: opts.vadEnabled === false ? 0 : 0.015,
      },
      [copy.buffer],
    );
  });
}
