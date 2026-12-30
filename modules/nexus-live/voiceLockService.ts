import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const esmRequire = createRequire(import.meta.url);

export const DEFAULT_VOICE_LOCK_THRESHOLD = 0.5;
export const VOICEPRINT_FILE = path.resolve(process.cwd(), 'data', 'owner-voiceprint.json');
export const SPEAKER_MODEL_FILE = path.resolve(
  process.cwd(),
  'models',
  'speaker',
  'wespeaker_en_voxceleb_resnet34_LM.onnx',
);
export const ENROLL_SAMPLES_REQUIRED = 3;

export interface VoiceprintData {
  version: 1;
  model: 'wespeaker_en_voxceleb_resnet34_LM';
  samplesCount: number;
  createdAt: string;
  embedding: number[];
}

export interface VoiceLockVerifyResult {
  allowed: boolean;
  score: number;
  threshold: number;
  enrolled: boolean;
  reason?: string;
}

export interface MaskedAudioResult {
  ok: boolean;
  pcm: Buffer;
  keptRatio: number;
  scores: number[];
  minScore: number;
  maxScore: number;
}

export interface VoiceLockStatus {
  enabled: boolean;
  enrolled: boolean;
  enrolling: boolean;
  progress: number;
  total: number;
  lastScore: number | null;
  lastAllowed: boolean | null;
  modelReady: boolean;
  threshold: number;
}

export function pcm16ToFloat32(pcm: Buffer): Float32Array {
  const sampleCount = Math.floor(pcm.length / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = pcm.readInt16LE(i * 2) / 32768;
  }
  return out;
}

export function normalizeVector(v: number[] | Float32Array): number[] {
  let sumSq = 0;
  for (let i = 0; i < v.length; i++) sumSq += v[i] * v[i];
  const norm = Math.sqrt(sumSq);
  if (!norm || !Number.isFinite(norm)) return Array.from(v, () => 0);
  const out = new Array<number>(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norm;
  return out;
}

export function cosineSimilarity(a: number[] | Float32Array, b: number[] | Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

function computePcmRms(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples);
}

function trimSilenceEdges(pcm: Buffer, rmsThresh = 0.02): Buffer {
  const frameSamples = 320; // 20 ms at 16 kHz
  const frameBytes = frameSamples * 2;
  let startByte = 0;
  let endByte = pcm.length - (pcm.length % 2);
  while (startByte + frameBytes <= endByte && computePcmRms(pcm.subarray(startByte, startByte + frameBytes)) < rmsThresh) {
    startByte += frameBytes;
  }
  while (endByte - frameBytes >= startByte && computePcmRms(pcm.subarray(endByte - frameBytes, endByte)) < rmsThresh) {
    endByte -= frameBytes;
  }
  if (endByte - startByte < frameBytes * 4) return pcm;
  return pcm.subarray(startByte, endByte);
}

type SherpaExtractor = {
  createStream: () => {
    acceptWaveform: (input: { sampleRate: number; samples: Float32Array }) => void;
    inputFinished: () => void;
  };
  compute: (stream: unknown, normalize?: boolean) => Float32Array | number[];
};

export interface VoiceLockServiceOptions {
  modelPath?: string;
  voiceprintPath?: string;
  computeEmbeddingFn?: (pcm16: Buffer) => number[] | null;
}

export class VoiceLockService {
  private readonly modelPath: string;
  private readonly voiceprintPath: string;
  private readonly computeEmbeddingOverride?: (pcm16: Buffer) => number[] | null;
  private extractor: SherpaExtractor | null = null;
  private extractorLoadFailed = false;
  private enabled = false;
  private threshold = DEFAULT_VOICE_LOCK_THRESHOLD;
  private enrolling = false;
  private enrolledBuffers: Buffer[] = [];
  private cachedVoiceprint: VoiceprintData | null = null;
  private lastScore: number | null = null;
  private lastAllowed: boolean | null = null;

  constructor(opts?: VoiceLockServiceOptions) {
    this.modelPath = opts?.modelPath ?? SPEAKER_MODEL_FILE;
    this.voiceprintPath = opts?.voiceprintPath ?? VOICEPRINT_FILE;
    this.computeEmbeddingOverride = opts?.computeEmbeddingFn;
    this.loadVoiceprint();
  }

  private isModelPresent(): boolean {
    if (this.computeEmbeddingOverride) return true;
    return fs.existsSync(this.modelPath);
  }

  private ensureExtractor(): SherpaExtractor | null {
    if (this.extractor) return this.extractor;
    if (this.extractorLoadFailed || !fs.existsSync(this.modelPath)) return null;
    try {
      // Lazy load sherpa-onnx-node on CPU only
      const sherpa = esmRequire('sherpa-onnx-node') as {
        SpeakerEmbeddingExtractor?: new (config: {
          model: string;
          numThreads: number;
          debug: number;
          provider: string;
        }) => SherpaExtractor;
        default?: {
          SpeakerEmbeddingExtractor?: new (config: {
            model: string;
            numThreads: number;
            debug: number;
            provider: string;
          }) => SherpaExtractor;
        };
      };
      const ExtractorCtor = sherpa.SpeakerEmbeddingExtractor ?? sherpa.default?.SpeakerEmbeddingExtractor;
      if (!ExtractorCtor) {
        throw new Error('SpeakerEmbeddingExtractor export not found in sherpa-onnx-node');
      }
      this.extractor = new ExtractorCtor({
        model: this.modelPath,
        numThreads: 2,
        debug: 0,
        provider: 'cpu',
      });
      return this.extractor;
    } catch (err) {
      this.extractorLoadFailed = true;
      console.warn('[nexus-live] voice_lock_load_failed', err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  private loadVoiceprint(): void {
    try {
      if (!fs.existsSync(this.voiceprintPath)) {
        this.cachedVoiceprint = null;
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.voiceprintPath, 'utf8')) as VoiceprintData;
      if (raw && Array.isArray(raw.embedding) && raw.embedding.length > 0) {
        this.cachedVoiceprint = raw;
      }
    } catch {
      this.cachedVoiceprint = null;
    }
  }

  private saveVoiceprint(data: VoiceprintData): void {
    fs.mkdirSync(path.dirname(this.voiceprintPath), { recursive: true });
    fs.writeFileSync(this.voiceprintPath, JSON.stringify(data, null, 2), 'utf8');
    this.cachedVoiceprint = data;
  }

  computeEmbedding(pcm16: Buffer): number[] | null {
    if (this.computeEmbeddingOverride) {
      const vec = this.computeEmbeddingOverride(pcm16);
      return vec ? normalizeVector(vec) : null;
    }
    const extractor = this.ensureExtractor();
    if (!extractor) return null;
    const samples = pcm16ToFloat32(pcm16);
    if (samples.length === 0) return null;
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: 16000, samples });
    stream.inputFinished();
    const raw = extractor.compute(stream, false);
    if (!raw || raw.length === 0) return null;
    return normalizeVector(raw);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setThreshold(threshold: number): void {
    if (Number.isFinite(threshold) && threshold >= 0.1 && threshold <= 0.99) {
      this.threshold = threshold;
    }
  }

  isEnrolling(): boolean {
    return this.enrolling;
  }

  startEnrollment(): VoiceLockStatus {
    this.enrolling = true;
    this.enrolledBuffers = [];
    return this.getStatus();
  }

  cancelEnrollment(): VoiceLockStatus {
    this.enrolling = false;
    this.enrolledBuffers = [];
    return this.getStatus();
  }

  addEnrollmentSample(pcm16: Buffer): { done: boolean; progress: number; total: number; status: VoiceLockStatus } {
    if (!this.enrolling) {
      return { done: false, progress: 0, total: ENROLL_SAMPLES_REQUIRED, status: this.getStatus() };
    }
    this.enrolledBuffers.push(Buffer.from(pcm16));
    const progress = this.enrolledBuffers.length;
    if (progress >= ENROLL_SAMPLES_REQUIRED) {
      const ok = this.enrollSamples(this.enrolledBuffers);
      this.enrolling = false;
      this.enrolledBuffers = [];
      if (ok) this.enabled = true;
      return { done: ok, progress: ENROLL_SAMPLES_REQUIRED, total: ENROLL_SAMPLES_REQUIRED, status: this.getStatus() };
    }
    return { done: false, progress, total: ENROLL_SAMPLES_REQUIRED, status: this.getStatus() };
  }

  enrollSamples(samples: Buffer[]): boolean {
    const embeddings: number[][] = [];
    for (const pcm of samples) {
      const emb = this.computeEmbedding(pcm);
      if (emb && emb.length > 0) embeddings.push(emb);
    }
    if (embeddings.length === 0) return false;
    const dim = embeddings[0].length;
    const avg = new Array<number>(dim).fill(0);
    for (const emb of embeddings) {
      for (let i = 0; i < dim; i++) avg[i] += emb[i] / embeddings.length;
    }
    const normalized = normalizeVector(avg);
    this.saveVoiceprint({
      version: 1,
      model: 'wespeaker_en_voxceleb_resnet34_LM',
      samplesCount: embeddings.length,
      createdAt: new Date().toISOString(),
      embedding: normalized,
    });
    console.info('[nexus-live] voice_lock_enrolled', JSON.stringify({
      samplesCount: embeddings.length,
      dim: normalized.length,
    }));
    return true;
  }

  clearVoiceprint(): VoiceLockStatus {
    this.cachedVoiceprint = null;
    this.enabled = false;
    this.enrolling = false;
    this.enrolledBuffers = [];
    this.lastScore = null;
    this.lastAllowed = null;
    try {
      if (fs.existsSync(this.voiceprintPath)) fs.unlinkSync(this.voiceprintPath);
    } catch {
      // Ignore unlink errors
    }
    return this.getStatus();
  }

  verify(pcm16: Buffer, threshold = this.threshold): VoiceLockVerifyResult {
    if (!this.isModelPresent()) {
      if (this.enabled && this.cachedVoiceprint) {
        return { allowed: false, score: 0, threshold, enrolled: true, reason: 'missing_model_fail_closed' };
      }
      return { allowed: true, score: 1, threshold, enrolled: Boolean(this.cachedVoiceprint), reason: 'missing_model' };
    }
    if (!this.cachedVoiceprint) {
      return { allowed: true, score: 1, threshold, enrolled: false, reason: 'not_enrolled' };
    }
    const emb = this.computeEmbedding(pcm16);
    if (!emb) {
      if (this.enabled) {
        return { allowed: false, score: 0, threshold, enrolled: true, reason: 'embedding_unavailable_fail_closed' };
      }
      return { allowed: true, score: 1, threshold, enrolled: true, reason: 'embedding_unavailable' };
    }
    const score = Number(cosineSimilarity(emb, this.cachedVoiceprint.embedding).toFixed(4));
    const allowed = score >= threshold;
    this.lastScore = score;
    this.lastAllowed = allowed;
    console.info('[nexus-live] voice_lock_check', JSON.stringify({ score, threshold, allowed }));
    if (!allowed) {
      console.warn('[nexus-live] voice_lock_rejected', JSON.stringify({ score, threshold }));
    }
    return { allowed, score, threshold, enrolled: true };
  }

  maskNonOwnerAudio(pcm16: Buffer, threshold = this.threshold): MaskedAudioResult {
    const sampleRate = 16000;
    const bytesPerSample = 2;
    const shortLimitBytes = Math.floor(sampleRate * bytesPerSample * 3.0); // 96000 bytes (3.0 s)
    if (!this.isModelPresent() || !this.cachedVoiceprint) {
      return { ok: true, pcm: pcm16, keptRatio: 1, scores: [1], minScore: 1, maxScore: 1 };
    }
    if (pcm16.length <= shortLimitBytes) {
      const trimmed = trimSilenceEdges(pcm16, 0.02);
      const check = this.verify(trimmed, threshold);
      return {
        ok: check.allowed,
        pcm: check.allowed ? pcm16 : Buffer.alloc(0),
        keptRatio: check.allowed ? 1 : 0,
        scores: [check.score],
        minScore: check.score,
        maxScore: check.score,
      };
    }

    const windowBytes = Math.floor(sampleRate * bytesPerSample * 1.2); // 38400 bytes
    const stepBytes = Math.floor(sampleRate * bytesPerSample * 0.6); // 19200 bytes
    const totalSamples = Math.floor(pcm16.length / bytesPerSample);
    const keepMask = new Uint8Array(totalSamples);
    const windows: Array<{ startSample: number; endSample: number; score: number }> = [];
    const scores: number[] = [];

    for (let offset = 0; offset < pcm16.length; offset += stepBytes) {
      const alignedStart = offset - (offset % 2);
      const end = Math.min(pcm16.length, alignedStart + windowBytes);
      const alignedEnd = end - (end % 2);
      if (alignedEnd - alignedStart < Math.floor(sampleRate * bytesPerSample * 0.4)) break;
      const slice = pcm16.subarray(alignedStart, alignedEnd);
      const emb = this.computeEmbedding(slice);
      const score = emb
        ? Number(cosineSimilarity(emb, this.cachedVoiceprint.embedding).toFixed(4))
        : 1;
      scores.push(score);
      windows.push({
        startSample: alignedStart / bytesPerSample,
        endSample: alignedEnd / bytesPerSample,
        score,
      });
      if (alignedEnd >= pcm16.length) break;
    }

    if (windows.length === 0) {
      return { ok: true, pcm: pcm16, keptRatio: 1, scores: [1], minScore: 1, maxScore: 1 };
    }

    const hasStrongOwner = windows.some((w) => w.score >= threshold);
    const continuationThreshold = Math.max(0.32, Number((threshold - 0.16).toFixed(4)));
    const keepWindow = new Array<boolean>(windows.length).fill(false);

    if (hasStrongOwner) {
      for (let i = 0; i < windows.length; i++) {
        if (windows[i].score >= threshold) keepWindow[i] = true;
      }
      // Expand to adjacent continuation windows down to continuationThreshold
      for (let i = 0; i < windows.length; i++) {
        if (keepWindow[i]) continue;
        const nearKept = (i > 0 && keepWindow[i - 1]) || (i + 1 < windows.length && keepWindow[i + 1]);
        if (nearKept && windows[i].score >= continuationThreshold) {
          keepWindow[i] = true;
        }
      }
    }

    const marginSamples = Math.floor(sampleRate * 0.3); // ~300 ms margin on both sides
    for (let i = 0; i < windows.length; i++) {
      if (keepWindow[i]) {
        const startWithMargin = Math.max(0, windows[i].startSample - marginSamples);
        const endWithMargin = Math.min(totalSamples, windows[i].endSample + marginSamples);
        keepMask.fill(1, startWithMargin, endWithMargin);
      }
    }
    // Strictly reject samples falling in rejected windows (only where not overridden by kept window's core)
    for (let i = 0; i < windows.length; i++) {
      if (!keepWindow[i] && windows[i].score < continuationThreshold) {
        keepMask.fill(0, windows[i].startSample, windows[i].endSample);
      }
    }

    let keptSamples = 0;
    for (let i = 0; i < totalSamples; i++) {
      if (keepMask[i] === 1) keptSamples++;
    }
    const keptRatio = Number((keptSamples / Math.max(1, totalSamples)).toFixed(3));
    const minScore = Math.min(...scores);
    const maxScore = Math.max(...scores);
    this.lastScore = maxScore;
    this.lastAllowed = keptRatio > 0;

    console.info('[nexus-live] voice_lock_windows', JSON.stringify({
      windows: scores.length,
      scores,
      keptRatio,
      threshold,
      continuationThreshold,
    }));

    if (keptRatio === 0) {
      return { ok: false, pcm: Buffer.alloc(0), keptRatio: 0, scores, minScore, maxScore };
    }
    const out = Buffer.alloc(keptSamples * bytesPerSample);
    let outIdx = 0;
    for (let i = 0; i < totalSamples; i++) {
      if (keepMask[i] === 1) {
        out.writeInt16LE(pcm16.readInt16LE(i * bytesPerSample), outIdx * bytesPerSample);
        outIdx++;
      }
    }
    return { ok: true, pcm: out, keptRatio, scores, minScore, maxScore };
  }

  getStatus(): VoiceLockStatus {
    return {
      enabled: this.enabled,
      enrolled: Boolean(this.cachedVoiceprint),
      enrolling: this.enrolling,
      progress: this.enrolledBuffers.length,
      total: ENROLL_SAMPLES_REQUIRED,
      lastScore: this.lastScore,
      lastAllowed: this.lastAllowed,
      modelReady: this.isModelPresent(),
      threshold: this.threshold,
    };
  }
}

export const voiceLockService = new VoiceLockService();
