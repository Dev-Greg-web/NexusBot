import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import type { MediaAssetRecord, StorageAdapter, ZipEntryInfo } from './mediaVaultTypes.ts';
import { sanitizeFilename } from './mediaStorageAdapter.ts';

const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024; // 250 MB

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isSafeZipEntryName(name: string): boolean {
  if (!name || name.includes('\0') || name.startsWith('/') || name.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(name)) return false;
  const parts = name.replace(/\\/g, '/').split('/');
  return !parts.some((p) => p === '..');
}

export function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let totalRaw = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!isSafeZipEntryName(cleanName)) {
      throw new Error(`Unsafe zip entry path blocked: ${entry.name}`);
    }
    totalRaw += entry.data.byteLength;
    if (totalRaw > MAX_ARCHIVE_BYTES) {
      throw new Error(`Archive exceeds maximum allowed size (${MAX_ARCHIVE_BYTES} bytes).`);
    }

    const nameBuf = Buffer.from(cleanName, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, compressed);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export async function buildZipFromAssets(
  assets: MediaAssetRecord[],
  storage: StorageAdapter,
): Promise<Buffer> {
  const estTotal = assets.reduce((sum, a) => sum + (Number.isFinite(a.sizeBytes) ? Math.max(0, a.sizeBytes) : 0), 0);
  if (estTotal > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive exceeds maximum size limit (${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB).`);
  }
  const entries: Array<{ name: string; data: Buffer }> = [];
  const usedNames = new Map<string, number>();
  let totalRead = 0;

  for (const asset of assets) {
    if (!(await storage.exists(asset.relativePath))) continue;
    const chunks: Buffer[] = [];
    for await (const chunk of await storage.getStream(asset.relativePath)) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalRead += buf.byteLength;
      if (totalRead > MAX_ARCHIVE_BYTES) {
        throw new Error(`Archive exceeds maximum size limit (${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB).`);
      }
      chunks.push(buf);
    }
    const baseName = sanitizeFilename(asset.filename);
    const seen = usedNames.get(baseName) ?? 0;
    usedNames.set(baseName, seen + 1);
    const finalName = seen === 0
      ? baseName
      : `${path.parse(baseName).name}_${seen}${path.parse(baseName).ext}`;
    entries.push({ name: finalName, data: Buffer.concat(chunks) });
  }

  if (entries.length === 0) {
    throw new Error('No readable assets found to archive.');
  }
  return buildZipBuffer(entries);
}

export function listZipEntries(zipPath: string): ZipEntryInfo[] {
  const buf = fs.readFileSync(zipPath);
  const entries: ZipEntryInfo[] = [];

  // Locate End of Central Directory (EOCD) signature
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return entries;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cursor = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries && cursor + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const compressedBytes = buf.readUInt32LE(cursor + 20);
    const sizeBytes = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    if (isSafeZipEntryName(name)) {
      entries.push({
        name,
        sizeBytes,
        compressedBytes,
        isDirectory: name.endsWith('/'),
      });
    }
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}
