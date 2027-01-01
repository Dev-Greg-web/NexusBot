import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearEdgeTtsCache,
  EdgeNeuralTts,
  getEdgeTtsCacheSize,
} from '../../modules/nexus-live/edgeNeuralTts.ts';
import { LiveVoicePipeline } from '../../modules/nexus-live/liveVoicePipeline.ts';
import {
  findOllamaVisionModels,
  resetVisionProviderCaches,
  runVisionProviders,
} from '../../modules/nexus-live/visionProviders.ts';
import * as secrets from '../../shared/security/secrets.ts';

afterEach(() => {
  clearEdgeTtsCache();
  resetVisionProviderCaches();
  vi.restoreAllMocks();
});

describe('EdgeNeuralTts RAM LRU cache', () => {
  it('returns cached audio on second call with 0 synthesize calls and latencyMs 0', async () => {
    const fakeMp3 = Buffer.alloc(256, 0xaa);
    const synthesize = vi.fn(async () => fakeMp3);
    const sent: string[] = [];
    const tts = new EdgeNeuralTts({
      synthesize,
      sendAudio: ({ playbackId }) => {
        sent.push(playbackId);
        queueMicrotask(() => tts.notifyPlaybackEnded(playbackId));
        return true;
      },
      sendStop: () => {},
    });

    const first = await tts.speak('Gotowe.');
    const second = await tts.speak('Gotowe.');
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(second.latencyMs).toBe(0);
    expect(sent).toHaveLength(2);
    expect(getEdgeTtsCacheSize()).toBe(1);
  });

  it('does not cache phrases longer than 90 chars and caps LRU at 40 entries', async () => {
    const fakeMp3 = Buffer.alloc(200, 0xbb);
    const synthesize = vi.fn(async () => fakeMp3);
    const tts = new EdgeNeuralTts({
      synthesize,
      sendAudio: ({ playbackId }) => {
        queueMicrotask(() => tts.notifyPlaybackEnded(playbackId));
        return true;
      },
      sendStop: () => {},
    });

    const longText = 'A'.repeat(95);
    await tts.speak(longText);
    await tts.speak(longText);
    expect(synthesize).toHaveBeenCalledTimes(2);
    expect(getEdgeTtsCacheSize()).toBe(0);

    for (let i = 0; i < 42; i++) {
      await tts.speak(`Fraza numer ${i}.`);
    }
    expect(getEdgeTtsCacheSize()).toBe(40);
  });
});

describe('LiveVoicePipeline.extendThinkingWatchdog', () => {
  it('returns false when idle and extends active thinking watchdog to avoid premature timeout', async () => {
    const statuses: string[] = [];
    let pipelineRef!: LiveVoicePipeline;
    const pipeline = new LiveVoicePipeline({
      localStt: true,
      localTts: false,
      thinkingTimeoutMs: 120,
      stt: {
        probe: async () => ({ ok: true, binaryPath: 'fake', modelPath: 'fake' }),
        transcribe: async () => ({
          ok: true,
          text: 'Co widzisz na ekranie?',
          modelProcessingMs: 10,
          totalWaitMs: 10,
        }),
      },
      onStatus: (s) => statuses.push(s),
      onUtterance: async () => {
        const extended = pipelineRef.extendThinkingWatchdog(600);
        expect(extended).toBe(true);
        await new Promise((r) => setTimeout(r, 220));
        return 'Widzę pulpit.';
      },
    });
    pipelineRef = pipeline;

    expect(pipeline.extendThinkingWatchdog(500)).toBe(false);

    // Push voiced PCM chunk (16kHz, 16-bit mono, ~400ms) and flush
    const samples = 6400;
    const buf = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) {
      buf.writeInt16LE(Math.round(Math.sin(i / 8) * 12000), i * 2);
    }
    pipeline.pushPcm(buf, 1000);
    await pipeline.flush(2000);

    expect(statuses).not.toContain('error');
    pipeline.stop();
  });
});

describe('visionProviders priority & caching', () => {
  it('uses gemini-helium with MINIMAL thinking as provider #1 before Ollama or OpenRouter', async () => {
    vi.spyOn(secrets, 'getUsableKeys').mockReturnValue([
      { id: 'gem-1', value: 'fake-gemini-key', label: 'test', provider: 'gemini', createdAt: '' } as never,
    ]);
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      calls.push({ url, body });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Na ekranie jest edytor kodu.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const res = await runVisionProviders('Co widzisz?', 'ZmFrZQ==', 'screen');
    expect(res).toEqual({
      provider: 'gemini/gemini-helium',
      text: 'Na ekranie jest edytor kodu.',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('gemini-helium:generateContent');
    const genCfg = calls[0].body?.generationConfig as { thinkingConfig?: { thinkingLevel?: string } };
    expect(genCfg?.thinkingConfig?.thinkingLevel).toBe('MINIMAL');
  });

  it('caches findOllamaVisionModels() for 5 minutes and skips gemma-4-31b-it:free on OpenRouter fallback', async () => {
    vi.spyOn(secrets, 'getUsableKeys').mockReturnValue([]);
    vi.spyOn(secrets, 'getSecret').mockImplementation((p) => (p === 'openrouter' ? 'fake-or-key' : null));
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llama3:8b' }] }), { status: 200 });
      }
      if (url.includes('openrouter.ai')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
        expect(body.model).toBe('openrouter/free');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Opis z OpenRouter.' } }] }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const m1 = await findOllamaVisionModels();
    const m2 = await findOllamaVisionModels();
    expect(m1).toEqual([]);
    expect(m2).toEqual([]);
    expect(urls.filter((u) => u.endsWith('/api/tags'))).toHaveLength(1);

    const res = await runVisionProviders('Co widzisz?', 'ZmFrZQ==', 'screen');
    expect(res).toEqual({ provider: 'openrouter/openrouter/free', text: 'Opis z OpenRouter.' });
    // Still only 1 /api/tags call thanks to 5-minute cache
    expect(urls.filter((u) => u.endsWith('/api/tags'))).toHaveLength(1);
  });
});
