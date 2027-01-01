import { EventEmitter } from 'node:events';
import type { ChildProcess, spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { LiveVoicePipeline } from '../../modules/nexus-live/liveVoicePipeline.ts';
import { buildWavBuffer, LocalWhisperStt, parseWhisperTimings } from '../../modules/nexus-live/localWhisperStt.ts';
import { listInstalledWindowsVoices, LocalWindowsTts } from '../../modules/nexus-live/localWindowsTts.ts';
import { VadSegmenter } from '../../modules/nexus-live/vadSegmenter.ts';
import { PCM_FORMAT, WHISPER_DOWNLOAD_SPEC } from '../../modules/nexus-live/voiceTypes.ts';

function makePcmChunk(ms: number, amplitude: number, sampleRate = PCM_FORMAT.sampleRate): Buffer {
  const samples = Math.floor((ms / 1000) * sampleRate);
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), i * 2);
  }
  return buf;
}

function createFakeChild() {
  const child = new EventEmitter() as ChildProcess & EventEmitter;
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  (child as unknown as { stdout: EventEmitter }).stdout = stdout;
  (child as unknown as { stderr: EventEmitter }).stderr = stderr;
  (child as unknown as { pid: number | undefined }).pid = undefined;
  const kill = vi.fn(() => {
    queueMicrotask(() => child.emit('close', 1));
    return true;
  });
  (child as unknown as { kill: typeof kill }).kill = kill;
  return { child, stdout, stderr, kill };
}

describe('voiceTypes & WHISPER_DOWNLOAD_SPEC', () => {
  it('defines exact PCM16 format and download specs', () => {
    expect(PCM_FORMAT.sampleRate).toBe(16_000);
    expect(PCM_FORMAT.channels).toBe(1);
    expect(PCM_FORMAT.bitDepth).toBe(16);
    expect(WHISPER_DOWNLOAD_SPEC.modelSmallQ5_1.sizeMb).toBe(190);
    expect(WHISPER_DOWNLOAD_SPEC.modelSmallQ5_1.url).toContain('ggml-small-q5_1.bin');
    expect(WHISPER_DOWNLOAD_SPEC.optionalPiperPolish.sizeMb).toBe(63);
    expect(WHISPER_DOWNLOAD_SPEC.binaryWindowsCpu.license).toBe('MIT');
    expect(WHISPER_DOWNLOAD_SPEC.binaryWindowsCuda.vramMb).toBeGreaterThan(0);
  });
});

describe('VadSegmenter', () => {
  it('drops pure silence chunks and increments droppedSilenceSegments', () => {
    const vad = new VadSegmenter();
    const silence = makePcmChunk(200, 0);
    expect(vad.pushPcm(silence).segments).toHaveLength(0);
    expect(vad.pushPcm(silence).segments).toHaveLength(0);
    expect(vad.getStats().droppedSilenceSegments).toBe(2);
    expect(vad.getStats().emittedSegments).toBe(0);
  });

  it('emits speech segment after 650ms hangover silence', () => {
    const vad = new VadSegmenter();
    const speech = makePcmChunk(300, 0.25);
    const silence = makePcmChunk(200, 0);
    const r1 = vad.pushPcm(speech, 1000);
    expect(r1.speechStarted).toBe(true);
    expect(r1.segments).toHaveLength(0);
    expect(vad.pushPcm(silence, 1200).segments).toHaveLength(0);
    expect(vad.pushPcm(silence, 1400).segments).toHaveLength(0);
    expect(vad.pushPcm(silence, 1600).segments).toHaveLength(0);
    const r5 = vad.pushPcm(silence, 1800);
    expect(r5.segments).toHaveLength(1);
    expect(r5.segments[0].durationMs).toBeGreaterThanOrEqual(900);
    expect(r5.segments[0].rmsPeak).toBeGreaterThan(0.1);
  });

  it('drops bursts shorter than minSpeechMs (250ms)', () => {
    const vad = new VadSegmenter();
    vad.pushPcm(makePcmChunk(100, 0.3));
    expect(vad.flush()).toBeNull();
    expect(vad.getStats().droppedSilenceSegments).toBe(1);
  });

  it('splits continuous speech at maxUtteranceMs (20s)', () => {
    const vad = new VadSegmenter({ maxUtteranceMs: 1000, minSpeechMs: 250 });
    const r1 = vad.pushPcm(makePcmChunk(600, 0.2), 0);
    expect(r1.segments).toHaveLength(0);
    const r2 = vad.pushPcm(makePcmChunk(500, 0.2), 600);
    expect(r2.segments).toHaveLength(1);
    expect(r2.segments[0].durationMs).toBeGreaterThanOrEqual(1000);
  });
});

describe('LocalWhisperStt', () => {
  it('writes a valid 44-byte RIFF/WAVE header', () => {
    const pcm = makePcmChunk(100, 0.1);
    const wav = buildWavBuffer(pcm);
    expect(wav.length).toBe(44 + pcm.length);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
  });

  it('parses whisper.cpp processing timing from stderr', () => {
    expect(parseWhisperTimings('whisper_print_timings: total time = 412.75 ms')).toBe(413);
    expect(parseWhisperTimings('no timing here')).toBeNull();
  });

  it('returns MISSING_BINARY with download spec when binary is absent', async () => {
    const stt = new LocalWhisperStt({ existsFn: () => false });
    const res = await stt.transcribe(makePcmChunk(300, 0.2));
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('MISSING_BINARY');
    expect(res.downloadSpec?.modelSmallQ5_1.sizeMb).toBe(190);
  });

  it('returns MISSING_MODEL when binary exists but model is absent', async () => {
    const stt = new LocalWhisperStt({
      binaryPath: 'C:/bin/whisper-cli.exe',
      modelPath: 'C:/models/missing.bin',
      existsFn: (p) => p.includes('whisper-cli'),
    });
    const res = await stt.transcribe(makePcmChunk(300, 0.2));
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('MISSING_MODEL');
    expect(res.downloadSpec?.optionalPiperPolish.sizeMb).toBe(63);
  });

  it('separates modelProcessingMs from totalWaitMs and returns transcript', async () => {
    const fakeSpawn = vi.fn((_cmd: string, _args: string[]) => {
      const { child, stdout, stderr } = createFakeChild();
      queueMicrotask(() => {
        stderr.emit('data', Buffer.from('whisper_print_timings: total time = 250.4 ms\n'));
        stdout.emit('data', Buffer.from('Cześć, Nexus!\n'));
        child.emit('close', 0);
      });
      return child;
    }) as unknown as typeof spawn;

    const stt = new LocalWhisperStt({
      binaryPath: 'C:/bin/whisper-cli.exe',
      modelPath: 'C:/models/ggml-small-q5_1.bin',
      existsFn: () => true,
      spawnFn: fakeSpawn,
    });
    const res = await stt.transcribe(makePcmChunk(300, 0.2));
    expect(res.ok).toBe(true);
    expect(res.text).toBe('Cześć, Nexus!');
    expect(res.modelProcessingMs).toBe(250);
    expect(res.totalWaitMs).toBeGreaterThanOrEqual(0);
    expect(fakeSpawn).toHaveBeenCalledOnce();
  });

  it('supports AbortSignal cancellation', async () => {
    const ac = new AbortController();
    const fakeSpawn = vi.fn(() => {
      const { child } = createFakeChild();
      return child;
    }) as unknown as typeof spawn;

    const stt = new LocalWhisperStt({
      binaryPath: 'C:/bin/whisper-cli.exe',
      modelPath: 'C:/models/ggml-small-q5_1.bin',
      existsFn: () => true,
      spawnFn: fakeSpawn,
    });
    const promise = stt.transcribe(makePcmChunk(300, 0.2), { signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    const res = await promise;
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('CANCELLED');
  });
});

describe('LocalWindowsTts', () => {
  it('passes text via env var (no shell interpolation) and measures latencyMs', async () => {
    let capturedArgs: string[] = [];
    let capturedEnv: NodeJS.ProcessEnv | undefined;
    const fakeSpawn = vi.fn((_cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
      capturedArgs = args;
      capturedEnv = opts.env;
      const { child, stdout } = createFakeChild();
      queueMicrotask(() => {
        stdout.emit('data', Buffer.from('VOICE:Microsoft Paulina Desktop\nSTARTED\n'));
        child.emit('close', 0);
      });
      return child;
    }) as unknown as typeof spawn;

    const tts = new LocalWindowsTts({ spawnFn: fakeSpawn });
    const dangerousText = 'Hej $(Remove-Item foo) "test"';
    const res = await tts.speak(dangerousText);
    expect(res.ok).toBe(true);
    expect(res.voice).toBe('Microsoft Paulina Desktop');
    expect(res.interrupted).toBe(false);
    expect(capturedArgs.join(' ')).not.toContain('Remove-Item');
    expect(capturedEnv?.NEXUS_TTS_TEXT).toBe(dangerousText);
  });

  it('interrupts active TTS immediately', async () => {
    const fake = createFakeChild();
    const fakeSpawn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const tts = new LocalWindowsTts({ spawnFn: fakeSpawn });
    const speakPromise = tts.speak('Długa wypowiedź testowa');
    expect(tts.isSpeaking()).toBe(true);
    expect(tts.interrupt()).toBe(true);
    const res = await speakPromise;
    expect(res.interrupted).toBe(true);
    expect(res.ok).toBe(false);
    expect(fake.kill).toHaveBeenCalledOnce();
  });

  it('parses installed Windows voices JSON', async () => {
    const fakeSpawn = vi.fn(() => {
      const { child, stdout } = createFakeChild();
      queueMicrotask(() => {
        stdout.emit(
          'data',
          Buffer.from(
            JSON.stringify([
              { name: 'Microsoft Paulina Desktop', culture: 'pl-PL', gender: 'Female', age: 'Adult', description: 'PL' },
            ]),
          ),
        );
        child.emit('close', 0);
      });
      return child;
    }) as unknown as typeof spawn;

    const voices = await listInstalledWindowsVoices({ spawnFn: fakeSpawn });
    expect(voices).toHaveLength(1);
    expect(voices[0].name).toBe('Microsoft Paulina Desktop');
  });
});

describe('LiveVoicePipeline', () => {
  it('barges in on speech, transcribes, invokes onUtterance, and speaks reply', async () => {
    let speaking = true;
    const interrupt = vi.fn(() => {
      const was = speaking;
      speaking = false;
      return was;
    });
    const speak = vi.fn(async () => ({
      ok: true,
      voice: 'Microsoft Paulina Desktop',
      latencyMs: 42,
      durationMs: 300,
      interrupted: false,
    }));
    const transcribe = vi.fn(async () => ({
      ok: true,
      text: 'Otwórz notatnik',
      language: 'pl',
      modelProcessingMs: 120,
      totalWaitMs: 145,
    }));
    const onUtterance = vi.fn(async () => 'Otwieram Notatnik.');
    const statuses: string[] = [];

    const pipeline = new LiveVoicePipeline({
      allowVoiceBargeIn: true,
      vadConfig: { hangoverMs: 200, minSpeechMs: 250 },
      stt: { transcribe, probe: () => ({ ready: true, binaryPath: 'b', modelPath: 'm' }) },
      tts: { speak, interrupt, isSpeaking: () => speaking },
      onUtterance,
      onStatus: (s) => statuses.push(s),
    });

    pipeline.pushPcm(makePcmChunk(300, 0.3), 100);
    pipeline.pushPcm(makePcmChunk(300, 0.3), 250);
    pipeline.pushPcm(makePcmChunk(300, 0.3), 400);
    expect(interrupt).toHaveBeenCalledOnce();
    pipeline.pushPcm(makePcmChunk(250, 0), 700);
    await pipeline.waitForIdle();

    expect(transcribe).toHaveBeenCalledOnce();
    expect(onUtterance).toHaveBeenCalledWith('Otwórz notatnik', expect.any(Object), expect.any(Object), expect.any(AbortSignal));
    expect(speak).toHaveBeenCalledWith('Otwieram Notatnik.', expect.any(Object));
    const m = pipeline.getMetrics();
    expect(m.bargeIns).toBe(1);
    expect(m.utterancesProcessed).toBe(1);
    expect(m.lastModelProcessingMs).toBe(120);
    expect(m.lastTotalWaitMs).toBe(145);
    expect(m.lastTtsLatencyMs).toBe(42);
    expect(statuses).toContain('transcribing');
    expect(statuses).toContain('speaking');
    pipeline.stop();
  });
});
