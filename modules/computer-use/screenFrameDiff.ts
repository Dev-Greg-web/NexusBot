import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export interface PngFrameDiffResult {
  changed: boolean;
  diffPercent: number;
  beforeHash: string;
  afterHash: string;
}

function sha16(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/**
 * Extracts and inflates concatenated IDAT chunk bytes from a PNG buffer.
 * Returns null if the buffer is not a valid PNG or inflation fails.
 */
function extractInflatedIdat(png: Buffer): Buffer | null {
  if (!Buffer.isBuffer(png) || png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  const idatParts: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    const chunkType = png.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) return null;
    if (chunkType === 'IDAT') {
      idatParts.push(png.subarray(dataStart, dataEnd));
    }
    if (chunkType === 'IEND') break;
    offset = dataEnd + 4;
  }
  if (idatParts.length === 0) return null;
  try {
    return inflateSync(Buffer.concat(idatParts));
  } catch {
    return null;
  }
}

/**
 * Computes pixel/scanline difference percentage between two PNG buffers
 * using only Node stdlib (`node:zlib` + `node:crypto`).
 * Resistant to corrupt/empty buffers.
 */
export function computePngFrameDiff(beforePng: Buffer, afterPng: Buffer, thresholdPercent = 0.15): PngFrameDiffResult {
  const safeBefore = Buffer.isBuffer(beforePng) ? beforePng : Buffer.alloc(0);
  const safeAfter = Buffer.isBuffer(afterPng) ? afterPng : Buffer.alloc(0);
  const beforeHash = sha16(safeBefore);
  const afterHash = sha16(safeAfter);

  if (beforeHash === afterHash) {
    return { changed: false, diffPercent: 0, beforeHash, afterHash };
  }

  const rawA = extractInflatedIdat(safeBefore);
  const rawB = extractInflatedIdat(safeAfter);
  if (!rawA || !rawB) {
    // Fallback for non-PNG / corrupt buffers whose hashes differ
    return { changed: true, diffPercent: 100, beforeHash, afterHash };
  }

  const maxLen = Math.max(rawA.length, rawB.length);
  if (maxLen === 0) {
    return { changed: false, diffPercent: 0, beforeHash, afterHash };
  }

  const minLen = Math.min(rawA.length, rawB.length);
  let diffBytes = maxLen - minLen;
  for (let i = 0; i < minLen; i++) {
    if (rawA[i] !== rawB[i]) diffBytes++;
  }

  const diffPercent = Number(((diffBytes / maxLen) * 100).toFixed(4));
  return {
    changed: diffPercent >= thresholdPercent,
    diffPercent,
    beforeHash,
    afterHash,
  };
}
