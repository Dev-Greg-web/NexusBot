import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildSanitizedProcessEnv } from '../../shared/security/processEnv.ts';

export const MAX_DIR_SIZE_DEPTH = 8;
export const MAX_DIR_SIZE_ENTRIES = 10_000;
export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;

export function calcDirSize(
  dir: string,
  opts: { maxDepth?: number; maxEntries?: number } = {},
  state: { count: number } = { count: 0 },
  depth = 0,
): number {
  const maxDepth = opts.maxDepth ?? MAX_DIR_SIZE_DEPTH;
  const maxEntries = opts.maxEntries ?? MAX_DIR_SIZE_ENTRIES;
  if (depth > maxDepth || state.count >= maxEntries) return 0;

  let total = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (state.count >= maxEntries) break;
    state.count += 1;
    if (e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    try {
      if (e.isFile()) total += statSync(full).size;
      else if (e.isDirectory()) total += calcDirSize(full, opts, state, depth + 1);
    } catch {
      /* ignore unreadable */
    }
  }
  return total;
}

/**
 * Validates that a ZIP archive entry name cannot escape its destination folder (Zip Slip).
 */
export function isSafeZipEntryName(entryName: string): boolean {
  if (!entryName || typeof entryName !== 'string') return false;
  if (entryName.includes('\0')) return false;
  const unified = entryName.replace(/\\/g, '/');
  if (unified.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(unified)) return false;
  const segments = unified.split('/');
  if (segments.some((s) => s === '..')) return false;
  return true;
}

export function validateZipArchiveEntries(zipPath: string): { ok: boolean; error?: string } {
  const script = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$zip = [System.IO.Compression.ZipFile]::OpenRead($env:NX_SRC)',
    'try {',
    '  $total = 0L',
    '  $names = New-Object System.Collections.Generic.List[string]',
    '  foreach ($e in $zip.Entries) {',
    '    $total += [int64]$e.Length',
    '    $names.Add($e.FullName)',
    '  }',
    '  @{ count = $zip.Entries.Count; totalBytes = $total; entries = $names } | ConvertTo-Json -Compress -Depth 3',
    '} finally { $zip.Dispose() }',
  ].join('; ');

  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: buildSanitizedProcessEnv({ NX_SRC: zipPath }),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
  });
  if (res.status !== 0) {
    return { ok: false, error: 'nie udało się zweryfikować zawartości archiwum ZIP' };
  }
  try {
    const parsed = JSON.parse((res.stdout ?? '').trim()) as {
      count?: number;
      totalBytes?: number;
      entries?: string[] | string;
    };
    const count = Number(parsed.count ?? 0);
    const totalBytes = Number(parsed.totalBytes ?? 0);
    if (count > MAX_ZIP_ENTRIES) {
      return { ok: false, error: `archiwum zawiera zbyt wiele plików (${count} > ${MAX_ZIP_ENTRIES})` };
    }
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      return { ok: false, error: 'archiwum przekracza bezpieczny limit rozmiaru po rozpakowaniu' };
    }
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries
      : typeof parsed.entries === 'string'
        ? [parsed.entries]
        : [];
    for (const name of entries) {
      if (!isSafeZipEntryName(name)) {
        return { ok: false, error: `zablokowano niebezpieczny wpis w archiwum ZIP: ${name}` };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'nieprawidłowa odpowiedź podczas weryfikacji ZIP' };
  }
}

export function resolveVsCodeExecutable(): string | null {
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const candidates = [
    localAppData ? path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') : '',
    'C:\\Program Files\\Microsoft VS Code\\Code.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  try {
    const out = execFileSync('where.exe', ['code'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    });
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.find((l) => /\.(exe|cmd)$/i.test(l) && existsSync(l)) ?? null;
  } catch {
    return null;
  }
}
