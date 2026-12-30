import { describe, it, expect, vi, afterEach } from 'vitest';
import path from 'node:path';
import {
  DEFAULT_WHISPER_THREADS,
  LocalWhisperStt,
  resolveWhisperPaths,
  resolveWhisperThreads,
} from '../../modules/nexus-live/localWhisperStt.ts';
import { LiveVoicePipeline } from '../../modules/nexus-live/liveVoicePipeline.ts';

describe('resolveWhisperPaths & LocalWhisperStt', () => {
  const prevBin = process.env.NEXUS_WHISPER_BIN;
  const prevModel = process.env.NEXUS_WHISPER_MODEL;
  const prevThreads = process.env.NEXUS_WHISPER_THREADS;
  const prevAliasThreads = process.env.WHISPER_CPP_THREADS;

  afterEach(() => {
    if (prevBin === undefined) delete process.env.NEXUS_WHISPER_BIN;
    else process.env.NEXUS_WHISPER_BIN = prevBin;
    if (prevModel === undefined) delete process.env.NEXUS_WHISPER_MODEL;
    else process.env.NEXUS_WHISPER_MODEL = prevModel;
    if (prevThreads === undefined) delete process.env.NEXUS_WHISPER_THREADS;
    else process.env.NEXUS_WHISPER_THREADS = prevThreads;
    if (prevAliasThreads === undefined) delete process.env.WHISPER_CPP_THREADS;
    else process.env.WHISPER_CPP_THREADS = prevAliasThreads;
  });

  it('finds binary via explicit sttBinaryPath (including spaces & outer quotes)', () => {
    const bin = 'C:\\Program Files\\Whisper CLI\\whisper-cli.exe';
    const model = 'C:\\My Models\\ggml-small-q5_1.bin';
    const res = resolveWhisperPaths({
      binaryPath: `"${bin}"`,
      modelPath: `"${model}"`,
      existsFn: (p) => p === bin || p === model,
    });
    expect(res.binaryPath).toBe(path.resolve(bin));
    expect(res.modelPath).toBe(path.resolve(model));
  });

  it('finds binary via NEXUS_WHISPER_BIN and distinguishes missing model', () => {
    const bin = 'C:\\Tools With Spaces\\whisper-cli.exe';
    process.env.NEXUS_WHISPER_BIN = `"${bin}"`;
    delete process.env.NEXUS_WHISPER_MODEL;
    const stt = new LocalWhisperStt({ existsFn: (p) => p === bin });
    const probe = stt.probe();
    expect(probe.ready).toBe(false);
    expect(probe.errorCode).toBe('MISSING_MODEL');
    expect(probe.binaryPath).toBe(path.resolve(bin));
  });

  it('returns MISSING_BINARY when neither config, env, nor PATH contains whisper-cli', () => {
    delete process.env.NEXUS_WHISPER_BIN;
    delete process.env.NEXUS_WHISPER_MODEL;
    const stt = new LocalWhisperStt({ existsFn: () => false });
    const probe = stt.probe();
    expect(probe.ready).toBe(false);
    expect(probe.errorCode).toBe('MISSING_BINARY');
  });

  it('surfaces PROCESS_ERROR when binary exists but spawn throws', async () => {
    const bin = 'C:\\Whisper\\whisper-cli.exe';
    const model = 'C:\\Whisper\\ggml-small-q5_1.bin';
    const spawnFn = vi.fn(() => { throw new Error('ENOEXEC: bad executable'); });
    const stt = new LocalWhisperStt({
      binaryPath: bin,
      modelPath: model,
      existsFn: (p) => p === bin || p === model,
      spawnFn: spawnFn as unknown as typeof import('node:child_process').spawn,
    });
    const res = await stt.transcribe(Buffer.alloc(320));
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('PROCESS_ERROR');
    expect(res.error).toContain('ENOEXEC');
  });

  it('latches MISSING_BINARY so repeated segments do not spam errors until resetSttError()', async () => {
    const transcribe = vi.fn(async () => ({
      ok: false,
      text: '',
      language: 'pl',
      modelProcessingMs: 0,
      totalWaitMs: 1,
      errorCode: 'MISSING_BINARY' as const,
      error: 'whisper-cli binary not found.',
    }));
    const statuses: string[] = [];
    const pipeline = new LiveVoicePipeline({
      stt: { transcribe, probe: () => ({ ready: false, binaryPath: null, modelPath: null, errorCode: 'MISSING_BINARY' }) },
      localTts: false,
      onStatus: (s) => statuses.push(s),
    });

    const loud = Buffer.alloc(16000);
    for (let i = 0; i < loud.length; i += 2) loud.writeInt16LE(12000, i);

    pipeline.pushPcm(loud, 0);
    await pipeline.flush(1200);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(statuses.filter((s) => s === 'missing_binary')).toHaveLength(1);

    // Second segment must NOT re-run transcribe or re-emit missing_binary
    pipeline.pushPcm(loud, 2000);
    await pipeline.flush(3200);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(statuses.filter((s) => s === 'missing_binary')).toHaveLength(1);

    // Explicit reset (new session / config update) allows retry
    pipeline.resetSttError();
    pipeline.pushPcm(loud, 4000);
    await pipeline.flush(5200);
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('autodetects models/whisper/ggml-small.bin and models/ggml-small.bin', () => {
    delete process.env.NEXUS_WHISPER_BIN;
    delete process.env.NEXUS_WHISPER_MODEL;

    const binPath = path.resolve(process.cwd(), 'tools/whisper/whisper-cli.exe');
    const nestedModel = path.resolve(process.cwd(), 'models/whisper/ggml-small.bin');
    const rootModel = path.resolve(process.cwd(), 'models/ggml-small.bin');

    const resNested = resolveWhisperPaths({
      existsFn: (p) => p === binPath || p === nestedModel,
    });
    expect(resNested.binaryPath).toBe(binPath);
    expect(resNested.modelPath).toBe(nestedModel);

    const resRoot = resolveWhisperPaths({
      existsFn: (p) => p === binPath || p === rootModel,
    });
    expect(resRoot.modelPath).toBe(rootModel);
  });

  it('prioritizes explicit config over env vars and autodetection', () => {
    const envModel = path.resolve('C:\\Env\\ggml-small-q5_1.bin');
    const explicitModel = path.resolve('C:\\Explicit\\ggml-small.bin');
    const autoModel = path.resolve(process.cwd(), 'models/whisper/ggml-small.bin');
    process.env.NEXUS_WHISPER_MODEL = envModel;

    const existsFn = (p: string) => p === envModel || p === explicitModel || p === autoModel;
    expect(resolveWhisperPaths({ modelPath: explicitModel, existsFn }).modelPath).toBe(explicitModel);
    expect(resolveWhisperPaths({ existsFn }).modelPath).toBe(envModel);
  });

  it('resolves whisper threads with default 8, allows 12, and rejects invalid values', () => {
    delete process.env.NEXUS_WHISPER_THREADS;
    delete process.env.WHISPER_CPP_THREADS;
    expect(resolveWhisperThreads()).toBe(DEFAULT_WHISPER_THREADS);
    expect(resolveWhisperThreads(12)).toBe(12);
    expect(resolveWhisperThreads(0)).toBe(8);
    expect(resolveWhisperThreads(-4)).toBe(8);
    expect(resolveWhisperThreads(3.5)).toBe(8);
    expect(resolveWhisperThreads(999)).toBe(8);
    expect(resolveWhisperThreads('abc')).toBe(8);

    process.env.NEXUS_WHISPER_THREADS = '12';
    expect(resolveWhisperThreads()).toBe(12);
    expect(resolveWhisperThreads(4)).toBe(4);
  });

  it('passes -t 8 by default and -t 12 when configured (exactly once)', async () => {
    const { EventEmitter } = await import('node:events');
    const makeSpawn = () => vi.fn((_cmd: string, _args: string[]) => {
      const child = new EventEmitter() as import('node:child_process').ChildProcess & EventEmitter;
      (child as unknown as { stdout: EventEmitter }).stdout = new EventEmitter();
      (child as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
      (child as unknown as { kill: () => boolean }).kill = () => true;
      queueMicrotask(() => child.emit('close', 0));
      return child;
    });

    const bin = 'C:\\Whisper\\whisper-cli.exe';
    const model = 'C:\\Whisper\\ggml-small.bin';

    const spawnDefault = makeSpawn();
    await new LocalWhisperStt({
      binaryPath: bin,
      modelPath: model,
      existsFn: () => true,
      spawnFn: spawnDefault as unknown as typeof import('node:child_process').spawn,
    }).transcribe(Buffer.alloc(320));
    const argsDefault = spawnDefault.mock.calls[0][1] as string[];
    expect(argsDefault.filter((a) => a === '-t')).toHaveLength(1);
    expect(argsDefault[argsDefault.indexOf('-t') + 1]).toBe('8');

    const spawnTwelve = makeSpawn();
    await new LocalWhisperStt({
      binaryPath: bin,
      modelPath: model,
      threads: 12,
      existsFn: () => true,
      spawnFn: spawnTwelve as unknown as typeof import('node:child_process').spawn,
    }).transcribe(Buffer.alloc(320));
    const argsTwelve = spawnTwelve.mock.calls[0][1] as string[];
    expect(argsTwelve.filter((a) => a === '-t')).toHaveLength(1);
    expect(argsTwelve[argsTwelve.indexOf('-t') + 1]).toBe('12');
  });
});
