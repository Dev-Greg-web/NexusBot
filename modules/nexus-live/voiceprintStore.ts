import fs from 'node:fs';
import path from 'node:path';
import { decryptPayload, encryptPayload, writeFileAtomic, type EncryptedPayload } from '../../shared/security/secretsCrypto.ts';

export interface StoredVoiceprint {
  embedding: number[];
  sampleRate?: number;
  samples?: number;
  createdAt?: string;
}

interface EncryptedVoiceprintEnvelope {
  encrypted: true;
  version: 1;
  payload: EncryptedPayload;
}

function isEncryptedEnvelope(raw: unknown): raw is EncryptedVoiceprintEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return obj.encrypted === true && Boolean(obj.payload && typeof obj.payload === 'object');
}

export function saveEncryptedVoiceprint(filePath: string, data: StoredVoiceprint): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const envelope: EncryptedVoiceprintEnvelope = {
    encrypted: true,
    version: 1,
    payload: encryptPayload(JSON.stringify(data)),
  };
  writeFileAtomic(filePath, JSON.stringify(envelope, null, 2), true);
}

/**
 * Loads voiceprint from disk, automatically migrating legacy plaintext JSON
 * files into encrypted storage on first read.
 */
export function loadEncryptedVoiceprint<T extends StoredVoiceprint>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (isEncryptedEnvelope(raw)) {
      const plain = decryptPayload(raw.payload);
      if (!plain) return null;
      const parsed = JSON.parse(plain) as T;
      return parsed && Array.isArray(parsed.embedding) && parsed.embedding.length > 0 ? parsed : null;
    }
    const legacy = raw as T;
    if (legacy && Array.isArray(legacy.embedding) && legacy.embedding.length > 0) {
      saveEncryptedVoiceprint(filePath, legacy);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

export function applyEdgeFade(out: Buffer, keptSamples: number, sampleRate: number, bytesPerSample = 2): void {
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.01), Math.floor(keptSamples / 4));
  if (fadeSamples <= 1) return;
  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / fadeSamples;
    const headSample = out.readInt16LE(i * bytesPerSample);
    out.writeInt16LE(Math.round(headSample * gain), i * bytesPerSample);
    const tailIdx = keptSamples - 1 - i;
    const tailSample = out.readInt16LE(tailIdx * bytesPerSample);
    out.writeInt16LE(Math.round(tailSample * gain), tailIdx * bytesPerSample);
  }
}
