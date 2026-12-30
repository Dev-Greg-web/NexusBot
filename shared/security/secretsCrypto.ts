import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { resolve } from 'node:path';

export interface EncryptedPayload {
  iv: string;
  tag: string;
  data: string;
}

export class VaultCorruptedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultCorruptedError';
  }
}

export function getMasterKeyPath(): string {
  return process.env.NEXUS_MASTER_KEY_PATH
    ? resolve(process.env.NEXUS_MASTER_KEY_PATH)
    : resolve(process.cwd(), '.nexus-master.key');
}

export function getVaultPath(): string {
  return process.env.NEXUS_VAULT_PATH
    ? resolve(process.env.NEXUS_VAULT_PATH)
    : resolve(process.cwd(), '.nexus-secrets.enc.json');
}

const DPAPI_PREFIX = 'dpapi:';

let cachedMasterKey: { path: string; mtimeMs: number; key: Buffer } | null = null;
let vaultLockChain: Promise<void> = Promise.resolve();

export function clearMasterKeyCache(): void {
  cachedMasterKey = null;
}

export function withVaultLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const prev = vaultLockChain;
  let release!: () => void;
  vaultLockChain = new Promise<void>((r) => {
    release = r;
  });
  return prev.then(() => fn()).finally(() => release());
}

function applyOwnerOnlyAcl(filePath: string): void {
  if (process.platform !== 'win32') return;
  try {
    const user = process.env.USERNAME || '';
    if (!user) return;
    execFileSync('icacls', [filePath, '/inheritance:r', '/grant:r', `${user}:(R,W)`], {
      stdio: 'ignore',
      timeout: 5000,
    });
  } catch {
    // Non-fatal: ACL tightening is best-effort on restricted Windows environments
  }
}

export function writeFileAtomic(filePath: string, content: string, tightenAcl = false): void {
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  let fd: number | null = null;
  try {
    fd = openSync(tmpPath, 'w', 0o600);
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;

    if (tightenAcl) applyOwnerOnlyAcl(tmpPath);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        renameSync(tmpPath, filePath);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY') throw err;
        const waitUntil = Date.now() + 15 * (attempt + 1);
        while (Date.now() < waitUntil) {
          /* spin */
        }
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function dpapiProtect(hexKey: string): string {
  const script = [
    'Add-Type -AssemblyName System.Security',
    `$bytes = [System.Text.Encoding]::UTF8.GetBytes('${hexKey}')`,
    '$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Convert]::ToBase64String($enc)',
  ].join('; ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 10_000,
  }).trim();
  return `${DPAPI_PREFIX}${out}`;
}

function dpapiUnprotect(envelope: string): string {
  const b64 = envelope.slice(DPAPI_PREFIX.length).trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(b64)) {
    throw new VaultCorruptedError('Malformed DPAPI master key envelope.');
  }
  const script = [
    'Add-Type -AssemblyName System.Security',
    `$enc = [Convert]::FromBase64String('${b64}')`,
    '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[System.Text.Encoding]::UTF8.GetString($dec)',
  ].join('; ');
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 10_000,
  }).trim();
}

export function getOrCreateMasterKey(): Buffer {
  const keyPath = getMasterKeyPath();
  if (existsSync(keyPath)) {
    const mtimeMs = statSync(keyPath).mtimeMs;
    if (cachedMasterKey && cachedMasterKey.path === keyPath && cachedMasterKey.mtimeMs === mtimeMs) {
      return cachedMasterKey.key;
    }
    const raw = readFileSync(keyPath, 'utf8').trim();
    let keyBuf: Buffer;
    if (raw.startsWith(DPAPI_PREFIX)) {
      if (process.platform !== 'win32') {
        throw new VaultCorruptedError('DPAPI-protected master key cannot be unwrapped on this OS.');
      }
      const hex = dpapiUnprotect(raw);
      keyBuf = Buffer.from(hex, 'hex');
      if (keyBuf.length !== 32) {
        throw new VaultCorruptedError('Unwrapped DPAPI master key has invalid length.');
      }
    } else {
      if (!/^[a-f0-9]{64}$/i.test(raw)) {
        throw new VaultCorruptedError(
          `Master key file at "${keyPath}" is corrupted or has invalid format. Refusing to overwrite existing key.`,
        );
      }
      keyBuf = Buffer.from(raw, 'hex');
    }
    cachedMasterKey = { path: keyPath, mtimeMs, key: keyBuf };
    return keyBuf;
  }

  const key = randomBytes(32);
  const hex = key.toString('hex');
  if (process.platform === 'win32' && process.env.NEXUS_USE_DPAPI === '1') {
    writeFileAtomic(keyPath, dpapiProtect(hex), true);
  } else {
    writeFileAtomic(keyPath, hex, true);
  }
  const mtimeMs = statSync(keyPath).mtimeMs;
  cachedMasterKey = { path: keyPath, mtimeMs, key };
  return key;
}

export function protectMasterKeyWithDpapi(): { ok: boolean; mode: 'dpapi' | 'hex'; message: string } {
  if (process.platform !== 'win32') {
    return { ok: false, mode: 'hex', message: 'DPAPI is only available on Windows.' };
  }
  const keyPath = getMasterKeyPath();
  if (!existsSync(keyPath)) {
    getOrCreateMasterKey();
  }
  const raw = readFileSync(keyPath, 'utf8').trim();
  if (raw.startsWith(DPAPI_PREFIX)) {
    return { ok: true, mode: 'dpapi', message: 'Master key is already protected with DPAPI.' };
  }
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new VaultCorruptedError('Existing master key file is invalid or corrupted; refusing to overwrite.');
  }
  writeFileAtomic(keyPath, dpapiProtect(raw), true);
  clearMasterKeyCache();
  return { ok: true, mode: 'dpapi', message: 'Master key wrapped with Windows DPAPI (CurrentUser scope).' };
}

export function encryptPayload(plain: string): EncryptedPayload {
  const key = getOrCreateMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    data: encrypted.toString('hex'),
  };
}

export function decryptPayload(payload: EncryptedPayload): string | null {
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      getOrCreateMasterKey(),
      Buffer.from(payload.iv, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  } catch (err) {
    if (err instanceof VaultCorruptedError) throw err;
    return null;
  }
}

export function maskApiKey(raw: string): string {
  const s = raw.trim();
  if (s.length <= 8) return `${s.slice(0, 2)}...${s.slice(-2)}`;
  const prefix = s.startsWith('sk-or-') ? 'sk-or-' : s.slice(0, 4);
  return `${prefix}...${s.slice(-4)}`;
}
