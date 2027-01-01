import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

export interface AtomicWriteOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  renameFn?: (from: string, to: string) => Promise<void>;
}

function isRetryableFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return Boolean(code && RETRYABLE_FS_CODES.has(code));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* bounded short spin for sync fallback */
  }
}

/**
 * Atomically writes a file via temp file + rename with retry/backoff for Windows Defender
 * transient locks (`EBUSY`, `EPERM`, `EACCES`). Always cleans up `.tmp` on failure.
 */
export async function writeFileAtomicWithRetry(
  filePath: string,
  content: string | Buffer,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const retries = options.retries ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 100;
  const maxDelayMs = options.maxDelayMs ?? 400;
  const doRename = options.renameFn ?? fsp.rename;

  const dir = path.dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;

  try {
    await fsp.writeFile(tmpPath, content);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        await doRename(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (!isRetryableFsError(err) || attempt === retries) {
          throw err;
        }
        const delay = Math.min(maxDelayMs, baseDelayMs * (attempt + 1));
        await sleepMs(delay);
      }
    }
    if (lastErr) throw lastErr;
  } finally {
    if (existsSync(tmpPath)) {
      try {
        await fsp.unlink(tmpPath);
      } catch {
        // Best-effort temp cleanup
      }
    }
  }
}

/**
 * Synchronous atomic write with retry/backoff for `EBUSY`/`EPERM`/`EACCES`.
 */
export function writeFileAtomicSyncWithRetry(
  filePath: string,
  content: string,
  options: { retries?: number; baseDelayMs?: number; maxDelayMs?: number; onBeforeRename?: (tmpPath: string) => void } = {},
): void {
  const retries = options.retries ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 100;
  const maxDelayMs = options.maxDelayMs ?? 400;
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  let fd: number | null = null;

  try {
    fd = openSync(tmpPath, 'w', 0o600);
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;

    options.onBeforeRename?.(tmpPath);

    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (!isRetryableFsError(err) || attempt === retries) throw err;
        sleepSync(Math.min(maxDelayMs, baseDelayMs * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch { /* ignore */ }
    throw err;
  }
}
