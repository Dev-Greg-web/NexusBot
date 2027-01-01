import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { resolveVideoProjectsDir, type ProjectStoreOptions } from './projectStore.ts';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const ALLOWED_EXTS: Record<'reference' | 'music', Set<string>> = {
  reference: new Set(['.mp4', '.mov', '.webm', '.png', '.jpg', '.jpeg', '.webp']),
  music: new Set(['.mp3', '.wav', '.m4a']),
};

export interface ProjectUploadResult {
  filePath: string;
  fileName: string;
  kind: 'reference' | 'music';
  sizeBytes: number;
}

function sanitizeUploadName(rawName: string): string {
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return base.slice(0, 96) || 'upload.bin';
}

export function saveProjectUploadedFile(params: {
  projectId: string;
  kind: 'reference' | 'music';
  fileName: string;
  dataBase64: string;
  storeOpts?: ProjectStoreOptions;
}): ProjectUploadResult {
  if (!SAFE_PROJECT_ID_RE.test(params.projectId)) {
    throw new Error(`Invalid video projectId: "${params.projectId}"`);
  }
  const cleanName = sanitizeUploadName(params.fileName);
  const ext = path.extname(cleanName).toLowerCase();
  if (!ALLOWED_EXTS[params.kind].has(ext)) {
    const allowed = Array.from(ALLOWED_EXTS[params.kind]).join(', ');
    throw new Error(`Nieobsługiwany format pliku "${ext}". Dozwolone: ${allowed}`);
  }
  const rawBase64 = params.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) throw new Error('Plik jest pusty.');
  const buf = Buffer.from(rawBase64, 'base64');
  if (buf.byteLength === 0) throw new Error('Nieprawidłowa zawartość pliku (base64).');
  if (buf.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Plik przekracza maksymalny rozmiar 50 MB.');
  }

  const rootDir = resolveVideoProjectsDir(params.storeOpts);
  const subdir = params.kind === 'music' ? 'audio' : 'refs';
  const targetDir = validateApprovedPath(path.join(rootDir, params.projectId, subdir), [rootDir]);
  fs.mkdirSync(targetDir, { recursive: true });
  const storedName = `${randomUUID().slice(0, 8)}_${cleanName}`;
  const targetPath = validateApprovedPath(path.join(targetDir, storedName), [rootDir]);
  fs.writeFileSync(targetPath, buf);

  return {
    filePath: targetPath,
    fileName: cleanName,
    kind: params.kind,
    sizeBytes: buf.byteLength,
  };
}
