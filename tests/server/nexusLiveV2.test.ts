import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGeminiLiveSetupPayload,
  DEFAULT_GEMINI_LIVE_MODEL,
  GEMINI_LIVE_MODELS,
  GEMINI_WS_ENDPOINT,
  GeminiLiveAdapter,
  type GeminiLiveWsLike,
} from '../../modules/nexus-live/geminiLiveAdapter.ts';
import { evaluateLiveModelAccess } from '../../modules/nexus-live/liveCostPolicy.ts';
import { parseSampleRateFromMime } from '../../modules/nexus-live/liveGeminiBridge.ts';
import { DEFAULT_LIVE_CONFIG } from '../../modules/nexus-live/liveTypes.ts';
import { BARGE_IN_RMS_THRESHOLD, LiveVoicePipeline } from '../../modules/nexus-live/liveVoicePipeline.ts';
import { evaluateSttConfidence } from '../../modules/nexus-live/sttNoiseFilter.ts';
import { LOW_CONFIDENCE_SPEECH_REPLY, PCM_FORMAT } from '../../modules/nexus-live/voiceTypes.ts';
import { parseVerboseWhisperJson } from '../../modules/nexus-live/whisperServerClient.ts';

function makePcm(ms: number, amplitude: number, sampleRate = PCM_FORMAT.sampleRate): Buffer {
  const samples = Math.floor((ms / 1000) * sampleRate);
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), i * 2);
  }
  return buf;
}

class FakeGeminiSocket extends EventEmitter implements GeminiLiveWsLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  send(data: string): void { this.sent.push(data); }
  close(): void { this.closed = true; this.readyState = 3; this.emit('close', 1000, Buffer.from('closed')); }
  openNow(): void { this.readyState = 1; this.emit('open'); }
  emitJson(payload: unknown): void { this.emit('message', JSON.stringify(payload)); }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('STT Confidence Gate (Blok A)', () => {
  it('parses verbose_json segments and flags high no_speech_prob or low avg_logprob', () => {
    const highNoSpeech = parseVerboseWhisperJson({
      segments: [{ text: 'Dziękuję za obejrzenie', no_speech_prob: 0.78, avg_logprob: -0.4 }],
    });
    expect(highNoSpeech.lowConfidence).toBe(true);
    expect(highNoSpeech.noSpeechProb).toBe(0.78);

    const lowLogprob = parseVerboseWhisperJson({
      segments: [{ text: 'coś tam', no_speech_prob: 0.1, avg_logprob: -1.35 }],
    });
    expect(lowLogprob.lowConfidence).toBe(true);
    expect(lowLogprob.avgLogprob).toBe(-1.35);

    const good = parseVerboseWhisperJson({
      segments: [{ text: 'Otwórz notatnik', no_speech_prob: 0.08, avg_logprob: -0.25 }],
    });
    expect(good.lowConfidence).toBe(false);
    expect(good.text).toBe('Otwórz notatnik');
  });

  it('silently ignores quiet noise and asks to repeat on clear low-confidence speech', () => {
    expect(evaluateSttConfidence({
      text: 'szum', rmsPeak: 0.03, durationMs: 600, noSpeechProb: 0.8,
    })).toEqual({ lowConfidence: true, action: 'ignore_silent', reason: 'no_speech_prob:0.80' });

    expect(evaluateSttConfidence({
      text: 'yhm ble', rmsPeak: 0.14, durationMs: 700, avgLogprob: -1.2,
    })).toEqual({ lowConfidence: true, action: 'ask_repeat', reason: 'avg_logprob:-1.20' });

    expect(evaluateSttConfidence({
      text: '', rmsPeak: 0.12, durationMs: 600,
    })).toEqual({ lowConfidence: true, action: 'ask_repeat', reason: 'empty_on_clear_speech' });
  });

  it('blocks low-confidence STT from reaching onUtterance/LLM and speaks repeat reply', async () => {
    const onUtterance = vi.fn();
    const onLowConfidence = vi.fn();
    const speak = vi.fn(async () => ({ ok: true, voice: 'edge', latencyMs: 10, durationMs: 100, interrupted: false }));
    const pipeline = new LiveVoicePipeline({
      vadConfig: { hangoverMs: 200, minSpeechMs: 250 },
      stt: {
        probe: () => ({ ready: true, binaryPath: 'b', modelPath: 'm' }),
        transcribe: async () => ({
          ok: true, text: 'zmyślony tekst', language: 'pl',
          modelProcessingMs: 80, totalWaitMs: 90,
          lowConfidence: true, noSpeechProb: 0.85,
        }),
      },
      tts: { speak, interrupt: () => false, isSpeaking: () => false },
      onUtterance,
      onLowConfidence,
    });

    pipeline.pushPcm(makePcm(500, 0.2), 100);
    await pipeline.flush(1200);

    expect(onUtterance).not.toHaveBeenCalled();
    expect(onLowConfidence).toHaveBeenCalledOnce();
    expect(speak).toHaveBeenCalledWith(LOW_CONFIDENCE_SPEECH_REPLY, expect.any(Object));
    pipeline.stop();
  });
});

describe('Zero Dead Points, Preemption & Watchdogs (Blok B)', () => {
  it('triggers voice barge-in at 0.022 RMS (3 frames) and preempts active THINKING turn immediately', async () => {
    expect(BARGE_IN_RMS_THRESHOLD).toBe(0.022);
    let abortedFirst = false;
    const onInterruptThinking = vi.fn();
    const pipeline = new LiveVoicePipeline({
      allowVoiceBargeIn: true,
      vadConfig: { hangoverMs: 150, minSpeechMs: 200, preRollMs: 520 },
      stt: {
        probe: () => ({ ready: true, binaryPath: 'b', modelPath: 'm' }),
        transcribe: async () => ({ ok: true, text: 'Cześć', language: 'pl', modelProcessingMs: 10, totalWaitMs: 10 }),
      },
      tts: { speak: async () => ({ ok: true, voice: 'v', latencyMs: 1, durationMs: 1, interrupted: false }), interrupt: () => false, isSpeaking: () => false },
      onInterruptThinking,
      onUtterance: (_text, _stt, _seg, signal) => new Promise((resolve) => {
        signal.addEventListener('abort', () => { abortedFirst = true; resolve(undefined); }, { once: true });
      }),
    });

    pipeline.pushPcm(makePcm(300, 0.25), 0);
    const flushPromise = pipeline.flush(500).catch(() => {});
    await new Promise((r) => setTimeout(r, 20));
    // Now turn is stuck in THINKING — send 3 frames with RMS ~0.028 (amplitude 0.04, simulates AEC ducking)
    pipeline.pushPcm(makePcm(100, 0.04), 600);
    pipeline.pushPcm(makePcm(100, 0.04), 700);
    expect(abortedFirst).toBe(false);
    pipeline.pushPcm(makePcm(100, 0.04), 800);

    expect(abortedFirst).toBe(true);
    expect(onInterruptThinking).toHaveBeenCalled();
    pipeline.stop();
    await flushPromise;
  });

  it('watchdog resets stuck TRANSCRIBING state back to listening', async () => {
    vi.useFakeTimers();
    const statuses: string[] = [];
    const pipeline = new LiveVoicePipeline({
      transcribingTimeoutMs: 200,
      vadConfig: { hangoverMs: 100, minSpeechMs: 200 },
      stt: {
        probe: () => ({ ready: true, binaryPath: 'b', modelPath: 'm' }),
        transcribe: (_pcm, opts) => new Promise((resolve) => {
          opts?.signal?.addEventListener('abort', () => resolve({ ok: false, text: '', language: 'pl', modelProcessingMs: 0, totalWaitMs: 0, errorCode: 'CANCELLED' }), { once: true });
        }),
      },
      tts: { speak: async () => ({ ok: true, voice: 'v', latencyMs: 1, durationMs: 1, interrupted: false }), interrupt: () => false, isSpeaking: () => false },
      onStatus: (s) => statuses.push(s),
    });

    pipeline.pushPcm(makePcm(300, 0.25), 0);
    pipeline.pushPcm(makePcm(200, 0), 400);
    expect(statuses).toContain('transcribing');

    await vi.advanceTimersByTimeAsync(250);
    expect(statuses).toContain('error');
    expect(statuses[statuses.length - 1]).toBe('listening');
    pipeline.stop();
  });
});

describe('Gemini Live 1 / Duplex 1 Adapter & Policy (Blok C)', () => {
  it('supports gemini-live-1, gemini-live-duplex-1, gemini-4-live on v1beta with AUDIO and pl-PL', () => {
    expect(DEFAULT_GEMINI_LIVE_MODEL).toBe('gemini-live-1');
    expect(GEMINI_LIVE_MODELS).toContain('gemini-live-duplex-1');
    expect(GEMINI_LIVE_MODELS).toContain('gemini-4-live');
    expect(GEMINI_WS_ENDPOINT).toContain('v1beta');

    const payload = buildGeminiLiveSetupPayload({ modelId: 'gemini-live-1', languageCode: 'pl-PL' }) as {
      setup: { model: string; generationConfig: { responseModalities: string[]; speechConfig: { languageCode: string; voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } } }; inputAudioTranscription: object; outputAudioTranscription: object };
    };
    expect(payload.setup.model).toBe('models/gemini-live-1');
    expect(payload.setup.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(payload.setup.generationConfig.speechConfig.languageCode).toBe('pl-PL');
    expect(payload.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Aoede');
    expect(payload.setup.inputAudioTranscription).toBeDefined();
    expect(payload.setup.outputAudioTranscription).toBeDefined();
  });

  it('allows gemini-live-1 on free tier when user explicitly selects Gemini Live mode', () => {
    const res = evaluateLiveModelAccess({
      config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY', conversationMode: 'gemini_live_1', geminiLiveOptIn: true, geminiMaxDurationSec: 300 },
      provider: 'gemini',
      modelId: 'gemini-live-1',
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
      currentSessionSpendUsd: 0,
      isRealtime: true,
    });
    expect(res.allowed).toBe(true);
    expect(parseSampleRateFromMime('audio/pcm;rate=24000')).toBe(24000);
  });

  it('emits interrupted on serverContent.interrupted for native barge-in', async () => {
    let sock!: FakeGeminiSocket;
    const events: Array<{ type: string; reason?: string; mimeType?: string }> = [];
    const adapter = new GeminiLiveAdapter({
      getApiKey: () => 'test-key',
      createSocket: () => { sock = new FakeGeminiSocket(); return sock; },
    });

    const p = adapter.connect({
      config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY', conversationMode: 'gemini_live_1', geminiLiveOptIn: true, geminiMaxDurationSec: 120 },
      modelId: 'gemini-live-1',
      currentSessionSpendUsd: 0,
      onEvent: (e) => events.push(e),
    });
    sock.openNow();
    await p;

    const sentSetup = JSON.parse(sock.sent[0]) as { setup: { generationConfig: { responseModalities: string[] } } };
    expect(sentSetup.setup.generationConfig.responseModalities).toEqual(['AUDIO']);

    sock.emitJson({ serverContent: { interrupted: true } });
    expect(events.some((e) => e.type === 'interrupted' && e.reason === 'server_interrupted')).toBe(true);
    await adapter.disconnect('done');
  });
});
