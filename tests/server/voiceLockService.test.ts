import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  VoiceLockService,
  cosineSimilarity,
  normalizeVector,
  pcm16ToFloat32,
} from '../../modules/nexus-live/voiceLockService.ts';

function makeTempVoiceprintPath(): string {
  return path.join(os.tmpdir(), `nexus-vl-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
}

describe('voiceLockService', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
    for (const f of tempFiles.splice(0)) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // Ignore cleanup failure
      }
    }
  });

  it('normalizes vectors and computes cosine similarity accurately', () => {
    const n = normalizeVector([3, 4]);
    expect(n[0]).toBeCloseTo(0.6, 5);
    expect(n[1]).toBeCloseTo(0.8, 5);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
  });

  it('converts PCM16LE buffer to normalized Float32Array', () => {
    const buf = Buffer.alloc(4);
    buf.writeInt16LE(16384, 0);
    buf.writeInt16LE(-16384, 2);
    const f = pcm16ToFloat32(buf);
    expect(f.length).toBe(2);
    expect(f[0]).toBeCloseTo(0.5, 4);
    expect(f[1]).toBeCloseTo(-0.5, 4);
  });

  it('fails open when no voiceprint is enrolled', () => {
    const vpPath = makeTempVoiceprintPath();
    tempFiles.push(vpPath);
    const svc = new VoiceLockService({
      voiceprintPath: vpPath,
      computeEmbeddingFn: () => [1, 0, 0],
    });
    const res = svc.verify(Buffer.alloc(32), 0.55);
    expect(res.allowed).toBe(true);
    expect(res.enrolled).toBe(false);
    expect(res.reason).toBe('not_enrolled');
  });

  it('enrolls 3 samples, accepts matching owner voice, and rejects foreign voice below threshold', () => {
    const vpPath = makeTempVoiceprintPath();
    tempFiles.push(vpPath);
    const svc = new VoiceLockService({
      voiceprintPath: vpPath,
      computeEmbeddingFn: (buf) => {
        const tag = buf.readUInt8(0);
        if (tag === 1) return [0.9, 0.1, 0];
        if (tag === 2) return [0.85, 0.15, 0];
        if (tag === 3) return [0.95, 0.05, 0];
        return [0, 0, 1]; // foreign speaker
      },
    });

    const s1 = Buffer.from([1, 0]);
    const s2 = Buffer.from([2, 0]);
    const s3 = Buffer.from([3, 0]);
    const foreign = Buffer.from([9, 0]);

    expect(svc.enrollSamples([s1, s2, s3])).toBe(true);
    expect(svc.getStatus().enrolled).toBe(true);

    const ownerCheck = svc.verify(s1, 0.55);
    expect(ownerCheck.allowed).toBe(true);
    expect(ownerCheck.score).toBeGreaterThan(0.95);

    const foreignCheck = svc.verify(foreign, 0.55);
    expect(foreignCheck.allowed).toBe(false);
    expect(foreignCheck.score).toBeLessThan(0.1);
  });

  it('masks out foreign speaker windows in a mixed 2-speaker clip', () => {
    const vpPath = makeTempVoiceprintPath();
    tempFiles.push(vpPath);
    const svc = new VoiceLockService({
      voiceprintPath: vpPath,
      computeEmbeddingFn: (buf) => {
        // First byte tags the speaker (1 = owner, 2 = foreign)
        const tag = buf.readUInt8(0);
        return tag === 1 ? [1, 0, 0] : [0, 1, 0];
      },
    });

    const ownerShort = Buffer.alloc(64, 1);
    expect(svc.enrollSamples([ownerShort, ownerShort, ownerShort])).toBe(true);

    // 4.2 seconds at 16kHz PCM16 (134400 bytes): first 2.1s owner (tag=1), last 2.1s foreign (tag=2)
    const mixed = Buffer.alloc(134400);
    mixed.fill(1, 0, 67200);
    mixed.fill(2, 67200, 134400);

    const masked = svc.maskNonOwnerAudio(mixed, 0.5);
    expect(masked.ok).toBe(true);
    expect(masked.keptRatio).toBeGreaterThan(0);
    expect(masked.keptRatio).toBeLessThan(0.8);
    expect(masked.pcm.length).toBeLessThan(mixed.length);
  });

  it('keeps continuation owner window (0.48) via dual-threshold hysteresis while cutting foreign window (0.01)', () => {
    const vpPath = makeTempVoiceprintPath();
    tempFiles.push(vpPath);
    const windowScores = [0.72, 0.72, 0.48, 0.01, 0.01, 0.01];
    let callIdx = 0;
    const svc = new VoiceLockService({
      voiceprintPath: vpPath,
      computeEmbeddingFn: (buf) => {
        if (buf.length < 1000) return [1, 0, 0];
        const s = windowScores[Math.min(callIdx++, windowScores.length - 1)];
        return [s, Math.sqrt(Math.max(0, 1 - s * s)), 0];
      },
    });

    const ownerShort = Buffer.alloc(64, 1);
    expect(svc.enrollSamples([ownerShort, ownerShort, ownerShort])).toBe(true);

    // 4.2s at 16kHz PCM16 -> 6 windows
    const clip = Buffer.alloc(134400, 1);
    const masked = svc.maskNonOwnerAudio(clip, 0.5);
    expect(masked.ok).toBe(true);
    expect(masked.scores).toEqual([0.72, 0.72, 0.48, 0.01, 0.01, 0.01]);
    // Keeps windows 0,1,2 (with 0.48 continuation) and cuts windows 3,4,5 (0.01)
    expect(masked.keptRatio).toBeGreaterThan(0.25);
    expect(masked.keptRatio).toBeLessThan(0.8);
  });
});
