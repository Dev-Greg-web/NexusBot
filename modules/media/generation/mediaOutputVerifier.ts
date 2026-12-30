import { existsSync, readFileSync, statSync } from 'node:fs';

export interface VerifiedMediaResult {
  verified: boolean;
  sizeBytes: number;
  error?: string;
  format?: string;
}

function detectImageFormat(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function detectVideoFormat(buf: Buffer): string | null {
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'mp4';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return null;
}

export function verifyMediaOutput(filePath: string, kind: 'image' | 'video'): VerifiedMediaResult {
  if (!existsSync(filePath)) {
    return { verified: false, sizeBytes: 0, error: 'Output file does not exist.' };
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size === 0) {
    return { verified: false, sizeBytes: st.size, error: 'Output file is empty.' };
  }
  const header = readFileSync(filePath).subarray(0, 16);
  const format = kind === 'image' ? detectImageFormat(header) : detectVideoFormat(header);
  if (!format) {
    return { verified: false, sizeBytes: st.size, error: `Unrecognized ${kind} header.` };
  }
  return { verified: true, sizeBytes: st.size, format };
}
