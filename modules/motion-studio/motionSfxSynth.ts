import fs from 'node:fs';
import path from 'node:path';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { discoverVideoEnvironment } from '../media/video/resolveDiscovery.ts';
import type { MotionSfxCue, MotionSfxType } from './motionTypes.ts';

const SAMPLE_RATE = 44100;
const CHANNELS = 2;
const BITS_PER_SAMPLE = 16;

function createRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

function mixSample(
  left: Float32Array,
  right: Float32Array,
  idx: number,
  valL: number,
  valR: number,
): void {
  if (idx < 0 || idx >= left.length) return;
  left[idx] += valL;
  right[idx] += valR;
}

function synthesizeCueInto(
  left: Float32Array,
  right: Float32Array,
  startIdx: number,
  type: MotionSfxType,
  volume: number,
  seed: number,
): void {
  const rng = createRng(seed);
  const gain = Math.max(0.05, Math.min(1, volume));

  if (type === 'whoosh') {
    const len = Math.floor(SAMPLE_RATE * 0.44);
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const env = Math.sin(p * Math.PI) ** 1.45;
      const cutoff = 0.04 + 0.38 * Math.sin(p * Math.PI);
      const nL = rng();
      const nR = rng();
      lpL += cutoff * (nL - lpL);
      lpR += cutoff * (nR - lpR);
      const pan = 0.35 + 0.3 * p;
      mixSample(left, right, startIdx + i, lpL * env * gain * (1 - pan * 0.45) * 0.9, lpR * env * gain * (0.55 + pan * 0.45) * 0.9);
    }
    return;
  }

  if (type === 'pop') {
    const len = Math.floor(SAMPLE_RATE * 0.12);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const env = Math.exp(-p * 26) * Math.min(1, i / 120);
      const freq = 520 * Math.pow(140 / 520, p);
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const s = Math.sin(phase) * env * gain * 0.65;
      mixSample(left, right, startIdx + i, s, s);
    }
    return;
  }

  if (type === 'tick') {
    const len = Math.floor(SAMPLE_RATE * 0.032);
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const env = Math.exp(-p * 48) * Math.min(1, i / 20);
      const t = i / SAMPLE_RATE;
      const tone = 0.65 * Math.sin(2 * Math.PI * 2200 * t) + 0.35 * Math.sin(2 * Math.PI * 4800 * t);
      const s = tone * env * gain * 0.5;
      mixSample(left, right, startIdx + i, s, s);
    }
    return;
  }

  if (type === 'click') {
    const len = Math.floor(SAMPLE_RATE * 0.048);
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-p * 38) * Math.min(1, i / 16);
      const body = 0.55 * Math.sin(2 * Math.PI * 920 * t) + 0.35 * Math.sin(2 * Math.PI * 3400 * t);
      const snap = i < 60 ? rng() * (1 - i / 60) * 0.6 : 0;
      const s = (body + snap) * env * gain * 0.6;
      mixSample(left, right, startIdx + i, s, s);
    }
    return;
  }

  if (type === 'riser') {
    const len = Math.floor(SAMPLE_RATE * 1.35);
    let phase = 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const env = (p ** 1.9) * (1 - Math.max(0, (p - 0.94) / 0.06));
      const freq = 110 * Math.pow(980 / 110, p);
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const harmonic = 0.6 * Math.sin(phase) + 0.25 * Math.sin(phase * 1.5);
      const cutoff = 0.03 + 0.42 * p;
      lp += cutoff * (rng() - lp);
      const s = (harmonic * 0.45 + lp * 0.55) * env * gain * 0.48;
      mixSample(left, right, startIdx + i, s * (0.85 + 0.15 * Math.sin(p * 18)), s * (0.85 + 0.15 * Math.cos(p * 18)));
    }
    return;
  }

  // impact
  const len = Math.floor(SAMPLE_RATE * 0.68);
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const p = i / len;
    const env = Math.exp(-p * 6.8) * Math.min(1, i / 90);
    const freq = 115 * Math.pow(36 / 115, Math.min(1, p * 2.2));
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const sub = Math.sin(phase) * env;
    const punchEnv = Math.exp(-p * 22);
    lp += 0.18 * (rng() - lp);
    const s = (sub * 0.78 + lp * punchEnv * 0.45) * gain * 0.85;
    mixSample(left, right, startIdx + i, s, s);
  }
}

export function buildDefaultSfxCues(durationSec: number): MotionSfxCue[] {
  const cues: MotionSfxCue[] = [
    { timeSec: 0.12, type: 'whoosh', volume: 0.55 },
    { timeSec: Math.min(durationSec - 0.5, 0.9), type: 'pop', volume: 0.48 },
  ];
  if (durationSec >= 4) {
    cues.push({ timeSec: Number((durationSec * 0.35).toFixed(2)), type: 'click', volume: 0.58 });
    cues.push({ timeSec: Number((durationSec * 0.52).toFixed(2)), type: 'tick', volume: 0.42 });
  }
  if (durationSec >= 5) {
    cues.push({ timeSec: Number((durationSec * 0.62).toFixed(2)), type: 'riser', volume: 0.5 });
    cues.push({ timeSec: Number((durationSec * 0.84).toFixed(2)), type: 'impact', volume: 0.68 });
  }
  return cues.filter((c) => c.timeSec >= 0 && c.timeSec < durationSec - 0.05);
}

function encodeStereoWav(left: Float32Array, right: Float32Array): Buffer {
  const frameCount = left.length;
  const dataBytes = frameCount * CHANNELS * (BITS_PER_SAMPLE / 8);
  const buf = Buffer.allocUnsafe(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(CHANNELS, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8), 28);
  buf.writeUInt16LE(CHANNELS * (BITS_PER_SAMPLE / 8), 32);
  buf.writeUInt16LE(BITS_PER_SAMPLE, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const l = Math.max(-1, Math.min(1, Math.tanh(left[i])));
    const r = Math.max(-1, Math.min(1, Math.tanh(right[i])));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }
  return buf;
}

export async function renderSfxTrackWav(
  cues: MotionSfxCue[],
  durationSec: number,
  outputWavPath: string,
): Promise<{ wavPath: string; sizeBytes: number; cueCount: number; durationSec: number }> {
  const safeDur = Math.max(0.5, durationSec);
  const totalSamples = Math.ceil(safeDur * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const effectiveCues = cues.length > 0 ? cues : buildDefaultSfxCues(safeDur);

  effectiveCues.forEach((cue, idx) => {
    const startIdx = Math.floor(Math.max(0, cue.timeSec) * SAMPLE_RATE);
    synthesizeCueInto(left, right, startIdx, cue.type, cue.volume, 1337 + idx * 97);
  });

  const wavBuffer = encodeStereoWav(left, right);
  fs.mkdirSync(path.dirname(outputWavPath), { recursive: true });
  await fs.promises.writeFile(outputWavPath, wavBuffer);
  return {
    wavPath: outputWavPath,
    sizeBytes: wavBuffer.byteLength,
    cueCount: effectiveCues.length,
    durationSec: safeDur,
  };
}

export async function muxVideoWithSfx(
  rawMp4Path: string,
  wavPath: string,
  finalMp4Path: string,
  durationSec: number,
  signal?: AbortSignal,
): Promise<{ ok: boolean; error?: string }> {
  killSwitch.assertAuthorized();
  const env = discoverVideoEnvironment();
  const ffmpegBin = env.ffmpegPath ?? 'ffmpeg';
  fs.mkdirSync(path.dirname(finalMp4Path), { recursive: true });

  const res = await runProcessAsync(
    ffmpegBin,
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', rawMp4Path,
      '-i', wavPath,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      '-t', durationSec.toFixed(3),
      finalMp4Path,
    ],
    { timeoutMs: 90_000, signal },
  );
  if (!res.ok || !fs.existsSync(finalMp4Path)) {
    return { ok: false, error: res.stderr || `FFmpeg muxing exited with code ${res.code}` };
  }
  return { ok: true };
}
