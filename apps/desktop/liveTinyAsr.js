(function (globalScope) {
  'use strict';

  const CACHE_NAME = 'nexus-tinyasr-models-v1';
  const DEFAULT_WASM_URL = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr.wasm';
  const DEFAULT_VAD_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz';
  const DEFAULT_PL_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/pl-cs-sk.tzf.gz';
  const DEFAULT_EN_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-ru-uk.tzf.gz';

  const textDecoder = new TextDecoder('utf-8');
  const textEncoder = new TextEncoder();

  async function gunzipIfNeeded(bytes) {
    if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
    if (typeof DecompressionStream !== 'function') {
      throw new Error('Brak obsługi DecompressionStream (gzip) w przeglądarce.');
    }
    const ds = new DecompressionStream('gzip');
    const ab = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(ab);
  }

  async function fetchCached(url, minBytes) {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(url);
        if (hit) {
          const ab = await hit.arrayBuffer();
          if (ab.byteLength >= (minBytes || 16)) return new Uint8Array(ab);
        }
      } catch {}
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url.split('/').pop()})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < (minBytes || 16)) throw new Error('Uszkodzony plik modelu TinyASR.');
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(url, new Response(bytes.slice().buffer, { headers: { 'Content-Type': 'application/octet-stream' } }));
      } catch {}
    }
    return bytes;
  }

  function readCString(mem, ptr) {
    if (!ptr) return '';
    const view = new Uint8Array(mem.buffer);
    let end = ptr;
    while (end < view.length && view[end] !== 0) end++;
    return textDecoder.decode(view.subarray(ptr, end));
  }

  function createLiveTinyAsr() {
    let exports = null;
    let modelsPtr = 0;
    let loadedLangKey = '';
    let loadingPromise = null;
    let active = false;

    async function ensureLoaded(langMode) {
      const lang = langMode === 'en' ? 'en' : 'pl';
      const modelUrl = lang === 'en' ? DEFAULT_EN_URL : DEFAULT_PL_URL;
      if (loadedLangKey === lang && modelsPtr && exports) return lang;
      if (loadingPromise) return loadingPromise;

      loadingPromise = (async () => {
        if (!exports) {
          const wasmBytes = await fetchCached(DEFAULT_WASM_URL, 10000);
          const inst = await WebAssembly.instantiate(wasmBytes.slice().buffer, {
            env: { now: () => performance.now() / 1000 },
          });
          exports = inst.instance.exports;
        }
        const [rawModel, rawVad] = await Promise.all([
          fetchCached(modelUrl, 1000000),
          fetchCached(DEFAULT_VAD_URL, 100000),
        ]);
        const [modelBytes, vadBytes] = await Promise.all([
          gunzipIfNeeded(rawModel),
          gunzipIfNeeded(rawVad),
        ]);
        if (modelsPtr) {
          exports.tinyasr_free(modelsPtr);
          modelsPtr = 0;
          loadedLangKey = '';
        }
        const errLen = 512;
        const asrPtr = exports.tinyasr_alloc(modelBytes.byteLength);
        const vadPtr = exports.tinyasr_alloc(vadBytes.byteLength);
        const errPtr = exports.tinyasr_alloc(errLen);
        try {
          new Uint8Array(exports.memory.buffer).set(modelBytes, asrPtr);
          new Uint8Array(exports.memory.buffer).set(vadBytes, vadPtr);
          new Uint8Array(exports.memory.buffer).fill(0, errPtr, errPtr + errLen);
          const ptr = exports.tinyasr_load(asrPtr, modelBytes.byteLength, vadPtr, vadBytes.byteLength, errPtr, errLen);
          if (!ptr) throw new Error(readCString(exports.memory, errPtr) || 'tinyasr_load failed');
          modelsPtr = ptr;
          loadedLangKey = lang;
          active = true;
          return lang;
        } finally {
          exports.tinyasr_dealloc(asrPtr, modelBytes.byteLength);
          exports.tinyasr_dealloc(vadPtr, vadBytes.byteLength);
          exports.tinyasr_dealloc(errPtr, errLen);
        }
      })().finally(() => { loadingPromise = null; });

      return loadingPromise;
    }

    function resampleTo16k(samples, inputSampleRate) {
      const rate = Number(inputSampleRate) || 16000;
      if (Math.abs(rate - 16000) < 1) return samples;
      const ratio = rate / 16000;
      const outLen = Math.max(1, Math.floor(samples.length / ratio));
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = samples[idx] || 0;
        const s1 = samples[Math.min(samples.length - 1, idx + 1)] || s0;
        out[i] = s0 + (s1 - s0) * frac;
      }
      return out;
    }

    async function transcribeFloat32(samples, langMode, inputSampleRate) {
      const lang = await ensureLoaded(langMode);
      const pcm16k = resampleTo16k(samples, inputSampleRate);
      const langBytes = textEncoder.encode(lang + '\0');
      const langPtr = exports.tinyasr_alloc(langBytes.byteLength);
      const errLen = 512;
      const errPtr = exports.tinyasr_alloc(errLen);
      const pcmPtr = exports.tinyasr_alloc(pcm16k.byteLength);
      let filePtr = 0;
      try {
        new Uint8Array(exports.memory.buffer).set(langBytes, langPtr);
        new Uint8Array(exports.memory.buffer).fill(0, errPtr, errPtr + errLen);
        filePtr = exports.tinyasr_file_new(modelsPtr, langPtr, 2, errPtr, errLen);
        if (!filePtr) throw new Error(readCString(exports.memory, errPtr) || 'tinyasr_file_new failed');
        new Float32Array(exports.memory.buffer, pcmPtr, pcm16k.length).set(pcm16k);
        exports.tinyasr_file_push(filePtr, pcmPtr, pcm16k.length);
        exports.tinyasr_file_finish(filePtr);
        const parts = [];
        for (let i = 0; i < 1024; i++) {
          const ptr = exports.tinyasr_file_next(filePtr);
          if (!ptr) break;
          try {
            const arr = JSON.parse(readCString(exports.memory, ptr));
            for (const item of arr) {
              if (item && typeof item.text === 'string' && item.text.trim()) parts.push(item.text.trim());
            }
          } catch {}
        }
        return parts.join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
      } finally {
        if (filePtr) exports.tinyasr_file_free(filePtr);
        exports.tinyasr_dealloc(pcmPtr, pcm16k.byteLength);
        exports.tinyasr_dealloc(langPtr, langBytes.byteLength);
        exports.tinyasr_dealloc(errPtr, errLen);
      }
    }

    return {
      isReady: () => active && Boolean(modelsPtr),
      ensureLoaded,
      transcribeFloat32,
    };
  }

  globalScope.nexusLiveTinyAsr = { createLiveTinyAsr };
})(typeof window !== 'undefined' ? window : globalThis);
