import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { getRuntimeConfig } from '../../../shared/config/runtimeMode.ts';
import { CloudflareR2Storage, getR2Config } from '../../../shared/storage/objectStorage.ts';
import type { ByteRange, MediaKind, StorageAdapter } from './mediaVaultTypes.ts';

const KIND_SUBDIRS: Record<MediaKind, string> = {
  image: 'images',
  video: 'videos',
  audio: 'audio',
  document: 'documents',
  presentation: 'presentations',
  archive: 'archives',
  other: 'documents',
};

export function getDefaultMediaRoot(): string {
  const mediaDir = process.env.NEXUS_MEDIA_DIR?.trim();
  if (mediaDir) return mediaDir;
  const dataDir = process.env.NEXUS_DATA_DIR?.trim();
  if (dataDir) return path.join(dataDir, 'media');
  return path.resolve(process.cwd(), 'data', 'media');
}

export function getMediaSubdir(kind: MediaKind): string {
  return KIND_SUBDIRS[kind] ?? 'documents';
}

const POLISH_CHAR_MAP: Record<string, string> = {
  ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
  Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z',
};

export function transliteratePolish(input: string): string {
  return input
    .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => POLISH_CHAR_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function normalizeRelativePath(relPath: string): string {
  const posix = path.posix.normalize(relPath.replace(/\\/g, '/').replace(/^\/+/, '').trim());
  return process.platform === 'win32' ? posix.toLowerCase() : posix;
}

export function sanitizeFilename(name: string): string {
  const transliterated = transliteratePolish(path.basename(name));
  const base = transliterated.replace(/[\0<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  const safe = base.replace(/^\.+/, '').slice(0, 140);
  return safe || 'file';
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly provider = 'local' as const;
  readonly rootDir: string;

  constructor(rootDir = getDefaultMediaRoot()) {
    this.rootDir = path.resolve(rootDir);
  }

  ensureDirs(): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    for (const dir of new Set(Object.values(KIND_SUBDIRS))) {
      fs.mkdirSync(path.join(this.rootDir, dir), { recursive: true });
    }
  }

  resolveSafePath(relativePath: string): string {
    if (!relativePath || typeof relativePath !== 'string' || relativePath.includes('\0')) {
      throw new Error('Invalid storage path.');
    }
    if (path.isAbsolute(relativePath)) {
      throw new Error('Path traversal blocked: absolute paths are not allowed.');
    }
    const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
    const resolvedRoot = fs.existsSync(this.rootDir) ? fs.realpathSync(this.rootDir) : path.resolve(this.rootDir);
    const candidate = path.resolve(resolvedRoot, normalized);
    const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
    if (candidate !== resolvedRoot && !candidate.startsWith(prefix)) {
      throw new Error('Path traversal blocked: path escapes media vault root.');
    }
    if (fs.existsSync(candidate)) {
      const realCandidate = fs.realpathSync(candidate);
      if (realCandidate !== resolvedRoot && !realCandidate.startsWith(prefix)) {
        throw new Error('Path traversal blocked: symlink escapes media vault root.');
      }
    }
    return candidate;
  }

  async put(relativePath: string, content: Buffer): Promise<{ sizeBytes: number }> {
    this.ensureDirs();
    const target = this.resolveSafePath(relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, content);
    return { sizeBytes: content.byteLength };
  }

  getStream(relativePath: string, range?: ByteRange): Readable {
    const target = this.resolveSafePath(relativePath);
    if (range) {
      return fs.createReadStream(target, { start: range.start, end: range.end });
    }
    return fs.createReadStream(target);
  }

  async delete(relativePath: string): Promise<boolean> {
    const target = this.resolveSafePath(relativePath);
    if (!fs.existsSync(target)) return false;
    await fs.promises.unlink(target);
    return true;
  }

  exists(relativePath: string): boolean {
    try {
      return fs.existsSync(this.resolveSafePath(relativePath));
    } catch {
      return false;
    }
  }
}

export function createDefaultStorageAdapter(): StorageAdapter {
  const r2 = getR2Config();
  const preferR2 = process.env.NEXUS_STORAGE_PROVIDER?.trim().toLowerCase() === 'r2' || getRuntimeConfig().isCloud;
  if (r2 && preferR2) {
    return new CloudflareR2Storage(r2);
  }
  return new LocalStorageAdapter(getDefaultMediaRoot());
}
