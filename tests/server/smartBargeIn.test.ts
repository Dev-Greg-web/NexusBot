import { describe, expect, it, vi } from 'vitest';
import { LiveVoicePipeline } from '../../modules/nexus-live/liveVoicePipeline.ts';

function makePcmChunk(amplitude: number, samples = 4096): Buffer {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(amplitude, i * 2);
  }
  return buf;
}

describe('Smart Barge-In in LiveVoicePipeline', () => {
  it('does not interrupt TTS on a single loud noise/click frame', () => {
    let speaking = true;
    const interruptSpy = vi.fn(() => {
      speaking = false;
      return true;
    });
    const pipeline = new LiveVoicePipeline({
      allowVoiceBargeIn: true,
      vadConfig: { rmsThreshold: 0.045, hangoverMs: 500, preRollMs: 256 },
      tts: {
        speak: async () => ({ ok: true, voice: 'test', latencyMs: 1, durationMs: 100, interrupted: false }),
        interrupt: interruptSpy,
        isSpeaking: () => speaking,
      },
      voiceLock: {
        isEnabled: () => false,
        getStatus: () => ({ enrolled: false, threshold: 0.55 }),
        verify: () => ({ allowed: true, score: 1, threshold: 0.55, enrolled: false }),
      },
    });

    const loud = makePcmChunk(12000, 2048); // ~0.36 RMS
    const quiet = makePcmChunk(0, 2048);
    pipeline.pushPcm(loud, 1000);
    pipeline.pushPcm(quiet, 1128);
    expect(interruptSpy).not.toHaveBeenCalled();

    // 2 consecutive loud frames trigger barge-in
    pipeline.pushPcm(loud, 1256);
    pipeline.pushPcm(loud, 1384);
    expect(interruptSpy).toHaveBeenCalledOnce();
  });

  it('rejects foreign voice during TTS when Voice Lock is enabled and keeps TTS playing', () => {
    let speaking = true;
    const interruptSpy = vi.fn(() => {
      speaking = false;
      return true;
    });
    const verifySpy = vi.fn(() => ({ allowed: false, score: 0.21, threshold: 0.55, enrolled: true }));
    const pipeline = new LiveVoicePipeline({
      allowVoiceBargeIn: true,
      vadConfig: { rmsThreshold: 0.045, hangoverMs: 500, preRollMs: 256 },
      tts: {
        speak: async () => ({ ok: true, voice: 'test', latencyMs: 1, durationMs: 100, interrupted: false }),
        interrupt: interruptSpy,
        isSpeaking: () => speaking,
      },
      voiceLock: {
        isEnabled: () => true,
        getStatus: () => ({ enrolled: true, threshold: 0.55 }),
        verify: verifySpy,
      },
    });

    const chunk = makePcmChunk(12000, 4096); // 8192 bytes each -> 3 chunks = 24576 >= 22400 bytes (~700ms)
    pipeline.pushPcm(chunk, 1000);
    pipeline.pushPcm(chunk, 1256);
    pipeline.pushPcm(chunk, 1512);

    expect(verifySpy).toHaveBeenCalledOnce();
    expect(interruptSpy).not.toHaveBeenCalled();
    expect(speaking).toBe(true);
  });

  it('accepts owner voice during TTS, interrupts immediately, preserves speech in VAD, and skips postTtsCooldownMs', async () => {
    let speaking = true;
    const interruptSpy = vi.fn(() => {
      speaking = false;
      return true;
    });
    const sttSpy = vi.fn(async () => ({
      ok: true as const,
      text: 'Stop otwórz YouTube',
      modelProcessingMs: 10,
      totalWaitMs: 10,
    }));
    const onUtterance = vi.fn();
    const pipeline = new LiveVoicePipeline({
      allowVoiceBargeIn: true,
      postTtsCooldownMs: 2000,
      vadConfig: { rmsThreshold: 0.045, hangoverMs: 300, preRollMs: 256 },
      stt: {
        transcribe: sttSpy,
        probe: async () => ({ ok: true, binaryPath: '', modelPath: '' }),
      },
      tts: {
        speak: async () => ({ ok: true, voice: 'test', latencyMs: 1, durationMs: 100, interrupted: true }),
        interrupt: interruptSpy,
        isSpeaking: () => speaking,
      },
      voiceLock: {
        isEnabled: () => true,
        getStatus: () => ({ enrolled: true, threshold: 0.55 }),
        verify: () => ({ allowed: true, score: 0.88, threshold: 0.55, enrolled: true }),
      },
      onUtterance,
    });

    const chunk = makePcmChunk(12000, 4096); // 3 chunks >= 700ms
    pipeline.pushPcm(chunk, 1000);
    pipeline.pushPcm(chunk, 1256);
    pipeline.pushPcm(chunk, 1512);

    expect(interruptSpy).toHaveBeenCalledOnce();
    expect(speaking).toBe(false);

    // Follow-up frames of the same sentence pass immediately without postTtsCooldownMs blocking
    pipeline.pushPcm(chunk, 1768);
    await pipeline.flush(2500);
    expect(sttSpy).toHaveBeenCalledOnce();
    expect(onUtterance).toHaveBeenCalledWith('Stop otwórz YouTube', expect.anything(), expect.anything(), expect.any(AbortSignal));
  });

  it('calls onVoiceLockRejected only when foreign voice is loud enough (rmsPeak >= 0.09)', async () => {
    const onVoiceLockRejected = vi.fn();
    const sttSpy = vi.fn(async () => ({
      ok: true as const,
      text: 'Test',
      modelProcessingMs: 5,
      totalWaitMs: 5,
    }));
    const pipeline = new LiveVoicePipeline({
      vadConfig: { rmsThreshold: 0.02, hangoverMs: 200, preRollMs: 128 },
      stt: {
        transcribe: sttSpy,
        probe: async () => ({ ok: true, binaryPath: '', modelPath: '' }),
      },
      voiceLock: {
        isEnabled: () => true,
        getStatus: () => ({ enrolled: true, threshold: 0.5 }),
        verify: () => ({ allowed: false, score: 0.15, threshold: 0.5, enrolled: true }),
      },
      onVoiceLockRejected,
    });

    // Quiet segment (rmsPeak ~0.06 < 0.09) -> rejected silently without callback
    const quiet = makePcmChunk(2000, 4096);
    pipeline.pushPcm(quiet, 1000);
    await pipeline.flush(1500);
    expect(onVoiceLockRejected).not.toHaveBeenCalled();
    expect(sttSpy).not.toHaveBeenCalled();

    // Loud segment (rmsPeak ~0.36 >= 0.09) -> triggers onVoiceLockRejected
    const loud = makePcmChunk(12000, 4096);
    pipeline.pushPcm(loud, 2000);
    await pipeline.flush(2500);
    expect(onVoiceLockRejected).toHaveBeenCalledOnce();
    expect(sttSpy).not.toHaveBeenCalled();
  });
});
