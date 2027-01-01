// Apache-2.0 TinyASR (dkaraush/tinyasr) single-threaded WebAssembly runtime wrapper.
// Uses only tinyasr.wasm (no SharedArrayBuffer / COOP / COEP headers required).

interface TinyAsrWasmExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc: (n: number) => number;
  tinyasr_dealloc: (ptr: number, n: number) => void;
  tinyasr_load: (asrPtr: number, asrLen: number, vadPtr: number, vadLen: number, errPtr: number, errLen: number) => number;
  tinyasr_free: (modelsPtr: number) => void;
  tinyasr_file_new: (modelsPtr: number, langPtr: number, beam: number, errPtr: number, errLen: number) => number;
  tinyasr_file_push: (filePtr: number, pcmPtr: number, n: number) => void;
  tinyasr_file_finish: (filePtr: number) => void;
  tinyasr_file_next: (filePtr: number) => number;
  tinyasr_file_free: (filePtr: number) => void;
}

const CACHE_NAME = 'nexus-tinyasr-models-v1';
const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

export async function gunzipBytesIfNeeded(bytes: Uint8Array, url: string): Promise<Uint8Array> {
  const isGzipHeader = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzipHeader && !url.endsWith('.gz')) return bytes;
  if (!isGzipHeader) return bytes;
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Przeglądarka nie obsługuje DecompressionStream (gzip) dla modeli TinyASR.');
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function fetchCachedBinary(
  url: string,
  opts?: {
    minBytes?: number;
    signal?: AbortSignal;
    onProgress?: (percent: number, receivedBytes: number, totalBytes: number) => void;
  },
): Promise<Uint8Array> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) {
        const ab = await hit.arrayBuffer();
        if (ab.byteLength >= (opts?.minBytes ?? 16)) {
          opts?.onProgress?.(100, ab.byteLength, ab.byteLength);
          return new Uint8Array(ab);
        }
      }
    } catch {
      // Cache unavailable; fall back to network fetch
    }
  }

  const response = await fetch(url, { signal: opts?.signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} podczas pobierania ${url.split('/').pop() || 'modelu'}.`);
  }
  const totalBytes = Number(response.headers.get('content-length') ?? 0);
  const reader = response.body?.getReader();
  let rawBytes: Uint8Array;
  if (!reader) {
    rawBytes = new Uint8Array(await response.arrayBuffer());
  } else {
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedBytes += value.byteLength;
        const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
        opts?.onProgress?.(percent, receivedBytes, totalBytes);
      }
    }
    rawBytes = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const c of chunks) {
      rawBytes.set(c, offset);
      offset += c.byteLength;
    }
  }

  if (rawBytes.byteLength < (opts?.minBytes ?? 16)) {
    throw new Error(`Pobrany plik jest zbyt mały lub uszkodzony (${rawBytes.byteLength} B).`);
  }

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(rawBytes.slice().buffer, { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch {
      // Ignore quota / cache errors
    }
  }
  return rawBytes;
}

function readCString(mem: WebAssembly.Memory, ptr: number): string {
  if (!ptr) return '';
  const view = new Uint8Array(mem.buffer);
  let end = ptr;
  while (end < view.length && view[end] !== 0) end++;
  return textDecoder.decode(view.subarray(ptr, end));
}

export class TinyAsrWasmEngine {
  private exports: TinyAsrWasmExports | null = null;
  private modelsPtr = 0;
  private loadedPackId: string | null = null;

  private async ensureWasm(wasmUrl: string, signal?: AbortSignal): Promise<TinyAsrWasmExports> {
    if (this.exports) return this.exports;
    if (typeof WebAssembly !== 'object') {
      throw new Error('Twoja przeglądarka nie obsługuje WebAssembly (WASM).');
    }
    const wasmBytes = await fetchCachedBinary(wasmUrl, { minBytes: 10_000, signal });
    const instance = await WebAssembly.instantiate(wasmBytes.slice().buffer, {
      env: { now: () => performance.now() / 1000 },
    });
    this.exports = instance.instance.exports as unknown as TinyAsrWasmExports;
    return this.exports;
  }

  async ensureModel(opts: {
    packId: string;
    modelUrl: string;
    wasmUrl: string;
    vadUrl: string;
    minBytes?: number;
    signal?: AbortSignal;
    onProgress?: (percent: number, receivedBytes: number, totalBytes: number) => void;
  }): Promise<void> {
    if (this.loadedPackId === opts.packId && this.modelsPtr) return;
    const exp = await this.ensureWasm(opts.wasmUrl, opts.signal);
    const [rawModel, rawVad] = await Promise.all([
      fetchCachedBinary(opts.modelUrl, { minBytes: opts.minBytes ?? 1_000_000, signal: opts.signal, onProgress: opts.onProgress }),
      fetchCachedBinary(opts.vadUrl, { minBytes: 100_000, signal: opts.signal }),
    ]);
    const [modelBytes, vadBytes] = await Promise.all([
      gunzipBytesIfNeeded(rawModel, opts.modelUrl),
      gunzipBytesIfNeeded(rawVad, opts.vadUrl),
    ]);

    if (this.modelsPtr) {
      exp.tinyasr_free(this.modelsPtr);
      this.modelsPtr = 0;
      this.loadedPackId = null;
    }

    const errLen = 512;
    const asrPtr = exp.tinyasr_alloc(modelBytes.byteLength);
    const vadPtr = exp.tinyasr_alloc(vadBytes.byteLength);
    const errPtr = exp.tinyasr_alloc(errLen);
    try {
      new Uint8Array(exp.memory.buffer).set(modelBytes, asrPtr);
      new Uint8Array(exp.memory.buffer).set(vadBytes, vadPtr);
      new Uint8Array(exp.memory.buffer).fill(0, errPtr, errPtr + errLen);
      const ptr = exp.tinyasr_load(asrPtr, modelBytes.byteLength, vadPtr, vadBytes.byteLength, errPtr, errLen);
      if (!ptr) {
        const reason = readCString(exp.memory, errPtr) || 'nieznany błąd ładowania modelu';
        throw new Error(`TinyASR load failed: ${reason}`);
      }
      this.modelsPtr = ptr;
      this.loadedPackId = opts.packId;
    } finally {
      exp.tinyasr_dealloc(asrPtr, modelBytes.byteLength);
      exp.tinyasr_dealloc(vadPtr, vadBytes.byteLength);
      exp.tinyasr_dealloc(errPtr, errLen);
    }
  }

  transcribeFloat32(samples: Float32Array, lang: string): string {
    const exp = this.exports;
    if (!exp || !this.modelsPtr) {
      throw new Error('Silnik TinyASR WASM nie jest jeszcze załadowany.');
    }
    const langBytes = textEncoder.encode(`${lang}\0`);
    const langPtr = exp.tinyasr_alloc(langBytes.byteLength);
    const errLen = 512;
    const errPtr = exp.tinyasr_alloc(errLen);
    const pcmByteLen = samples.byteLength;
    const pcmPtr = exp.tinyasr_alloc(pcmByteLen);
    let filePtr = 0;
    try {
      new Uint8Array(exp.memory.buffer).set(langBytes, langPtr);
      new Uint8Array(exp.memory.buffer).fill(0, errPtr, errPtr + errLen);
      filePtr = exp.tinyasr_file_new(this.modelsPtr, langPtr, 2, errPtr, errLen);
      if (!filePtr) {
        const reason = readCString(exp.memory, errPtr) || `nieobsługiwany język "${lang}"`;
        throw new Error(`TinyASR session error: ${reason}`);
      }
      new Float32Array(exp.memory.buffer, pcmPtr, samples.length).set(samples);
      exp.tinyasr_file_push(filePtr, pcmPtr, samples.length);
      exp.tinyasr_file_finish(filePtr);

      const parts: string[] = [];
      for (let guard = 0; guard < 2048; guard++) {
        const nextPtr = exp.tinyasr_file_next(filePtr);
        if (!nextPtr) break;
        const json = readCString(exp.memory, nextPtr);
        if (!json) continue;
        try {
          const items = JSON.parse(json) as Array<{ text?: string }>;
          for (const item of items) {
            if (typeof item.text === 'string' && item.text.trim()) parts.push(item.text.trim());
          }
        } catch {
          // Skip malformed chunk JSON
        }
      }
      return parts.join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
    } finally {
      if (filePtr) exp.tinyasr_file_free(filePtr);
      exp.tinyasr_dealloc(pcmPtr, pcmByteLen);
      exp.tinyasr_dealloc(langPtr, langBytes.byteLength);
      exp.tinyasr_dealloc(errPtr, errLen);
    }
  }
}
