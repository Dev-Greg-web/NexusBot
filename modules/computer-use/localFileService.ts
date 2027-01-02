import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export function getUserProfileDir(): string {
  const home = os.homedir();
  try {
    return existsSync(home) ? realpathSync.native(home) : path.resolve(home);
  } catch {
    return path.resolve(home);
  }
}

export function getSuggestedUserDirs(): string[] {
  const home = getUserProfileDir();
  const names = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music'];
  const unique = new Set<string>();
  for (const name of names) {
    const candidate = path.join(home, name);
    if (existsSync(candidate)) {
      try {
        unique.add(realpathSync.native(candidate));
      } catch {
        unique.add(path.resolve(candidate));
      }
    }
  }
  return [...unique];
}

export function getDefaultApprovedDirs(): string[] {
  const home = os.homedir();
  const candidates = [
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    path.join(home, 'Downloads'),
  ];
  const unique = new Set<string>();
  for (const dir of candidates) {
    if (existsSync(dir)) {
      try {
        unique.add(realpathSync.native(dir));
      } catch {
        unique.add(path.resolve(dir));
      }
    } else {
      unique.add(path.resolve(dir));
    }
  }
  return [...unique];
}

const PROTECTED_SYSTEM_PATTERNS = [
  /^[a-z]:\\windows(\\|$)/i,
  /^[a-z]:\\program files(\\|$)/i,
  /^[a-z]:\\program files \(x86\)(\\|$)/i,
  /^[a-z]:\\programdata(\\|$)/i,
  /^[a-z]:\\system volume information(\\|$)/i,
  /^[a-z]:\\\$recycle\.bin(\\|$)/i,
  /^[a-z]:\\recovery(\\|$)/i,
  /^[a-z]:\\boot(\\|$)/i,
];

const PROTECTED_FILE_PATTERNS = [
  /\.nexus-master\.key$/i,
  /\.nexus-secrets\.enc\.json$/i,
  /\.nexus-companion\.token$/i,
  /[\\/]data[\\/]nexus\.db(-wal|-shm)?$/i,
  /[\\/]\.env(\.[^\\/]+)?$/i,
  /[\\/]\.ssh([\\/]|$)/i,
  /[\\/]\.aws([\\/]|$)/i,
  /[\\/]\.gnupg([\\/]|$)/i,
  /[\\/]\.git-credentials$/i,
  /[\\/]\.npmrc$/i,
  /[\\/]ntuser\.dat$/i,
  /[\\/]appdata[\\/](local|roaming)[\\/]microsoft[\\/](credentials|protect|vault)/i,
  /[\\/]sam$/i,
  /[\\/]system32[\\/]/i,
  // Browser credential & cookie databases (hard-blocked even when user profile is authorized)
  /[\\/](google|microsoft|bravesoftware)[\\/](chrome|edge|brave-browser)[\\/]user data[\\/].*(login data|cookies|web data|local state)$/i,
  /[\\/]mozilla[\\/]firefox[\\/]profiles[\\/].*(logins\.json|key4\.db|cookies\.sqlite|cert9\.db)$/i,
  // Other users' profiles (must not match the current user's profile)
];

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p).replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  const parts = resolved.split('\\').map((seg, i) => (i === 0 && /^[a-z]:$/.test(seg) ? seg : seg.replace(/[. ]+$/, '')));
  return parts.join('\\').replace(/\\+$/, '');
}

function hasNtfsAlternateDataStream(p: string): boolean {
  const withoutDrive = p.replace(/^[a-zA-Z]:/, '');
  return withoutDrive.includes(':');
}

function isUncOrDevicePath(p: string): boolean {
  return /^(\\\\|\/\/)/.test(p) || /^\\\\[.?]\\/.test(p);
}

function isInsideNexusRepo(canonicalPath: string): boolean {
  const normTarget = normalizeForCompare(canonicalPath);
  const normRepo = normalizeForCompare(process.cwd());
  return normTarget === normRepo || normTarget.startsWith(`${normRepo}\\`);
}

function isInsideHomeDir(canonicalPath: string): boolean {
  const normTarget = normalizeForCompare(canonicalPath);
  const normHome = normalizeForCompare(os.homedir());
  return normTarget === normHome || normTarget.startsWith(`${normHome}\\`);
}

function canonicalizeTargetPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) throw new Error('Path is required.');
  if (trimmed.includes('\0')) throw new Error('Invalid null byte in path.');
  if (isUncOrDevicePath(trimmed)) {
    throw new Error('Access denied: UNC network paths and device namespace paths are not permitted.');
  }
  if (hasNtfsAlternateDataStream(trimmed)) {
    throw new Error('Access denied: NTFS Alternate Data Streams are not permitted.');
  }
  const resolved = path.resolve(trimmed);

  // Walk up to the nearest existing ancestor to resolve symlinks/junctions
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (!existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }

  let base = cursor;
  if (existsSync(cursor)) {
    try {
      base = realpathSync.native(cursor);
    } catch {
      try {
        if (lstatSync(cursor).isSymbolicLink()) {
          throw new Error('Access denied: unreadable or dangling symbolic link.');
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Access denied:')) throw err;
      }
      base = path.resolve(cursor);
    }
  } else {
    try {
      if (lstatSync(cursor).isSymbolicLink()) {
        throw new Error('Access denied: dangling symbolic link is not permitted.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Access denied:')) throw err;
    }
  }
  if (isUncOrDevicePath(base)) {
    throw new Error('Access denied: path resolves to a UNC or device path.');
  }
  return missingSegments.length > 0 ? path.join(base, ...missingSegments) : base;
}

export function isProtectedPath(canonicalPath: string): boolean {
  const norm = normalizeForCompare(canonicalPath);
  for (const pattern of PROTECTED_SYSTEM_PATTERNS) {
    if (pattern.test(norm)) return true;
  }
  for (const pattern of PROTECTED_FILE_PATTERNS) {
    if (pattern.test(norm)) return true;
  }
  // Block access to other Windows users' private profiles (e.g. C:\Users\OtherUser)
  if (/^[a-z]:\\users\\[^\\]+(\\|$)/i.test(norm)) {
    const homeNorm = normalizeForCompare(getUserProfileDir());
    const isPublic = /^[a-z]:\\users\\public(\\|$)/i.test(norm);
    const isSelf = norm === homeNorm || norm.startsWith(`${homeNorm}\\`);
    const isUsersRoot = /^[a-z]:\\users$/i.test(norm);
    if (!isSelf && !isPublic && !isUsersRoot) return true;
  }
  return false;
}

export function validateApprovedPath(
  rawPath: string,
  approvedDirs: string[],
  options?: { allowAllUserDirs?: boolean },
): string {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('Path must be a non-empty string.');
  }
  const canonical = canonicalizeTargetPath(rawPath);
  if (isProtectedPath(canonical)) {
    throw new Error(`Access denied: "${rawPath}" is a protected system or secret path.`);
  }

  const normTarget = normalizeForCompare(canonical);
  const explicitlyApproved = approvedDirs.some((dir) => {
    const canonDir = canonicalizeTargetPath(dir);
    const normDir = normalizeForCompare(canonDir);
    return normTarget === normDir || normTarget.startsWith(`${normDir}\\`);
  });

  if (explicitlyApproved) {
    return canonical;
  }

  if (options?.allowAllUserDirs) {
    if (isInsideNexusRepo(canonical)) {
      throw new Error(
        `Access denied: "${rawPath}" is inside the NEXUS repository. Explicitly add it to approved directories to permit access.`,
      );
    }
    if (!isInsideHomeDir(canonical)) {
      throw new Error(
        `Access denied: "${rawPath}" is outside your user home directory. Add the folder explicitly in Computer Use → Permissions.`,
      );
    }
    return canonical;
  }

  throw new Error(
    `Access denied: "${rawPath}" is outside approved directories. Add the folder in Computer Use → Permissions.`,
  );
}

export const LOCAL_FS_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'fs_list_dir',
    source: 'local_fs',
    title: 'List Directory',
    description: 'List files and subdirectories inside an approved local directory.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Directory path inside approved directories.' } },
      required: ['path'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'fs_read_file',
    source: 'local_fs',
    title: 'Read File',
    description: 'Read UTF-8 text contents of a file inside an approved directory.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to read.' },
        maxBytes: { type: 'number', description: 'Optional max bytes to read (default 100000).' },
      },
      required: ['path'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'fs_write_file',
    source: 'local_fs',
    title: 'Write File',
    description: 'Create a file in an approved directory (refuses overwrite by default unless overwrite=true or onConflict="rename") and verify size and readability on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Destination file path.' },
        content: { type: 'string', description: 'Text content to write.' },
        createDirs: { type: 'boolean', description: 'Create parent directories if missing.' },
        overwrite: { type: 'boolean', description: 'Explicitly allow overwriting an existing file.' },
        onConflict: { type: 'string', enum: ['error', 'rename', 'overwrite'], description: 'Conflict strategy if file already exists (default error).' },
      },
      required: ['path', 'content'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'fs_edit_file',
    source: 'local_fs',
    title: 'Edit File',
    description: 'Replace an exact text snippet inside an approved file and verify the change.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        target: { type: 'string' },
        replacement: { type: 'string' },
      },
      required: ['path', 'target', 'replacement'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'fs_search',
    source: 'local_fs',
    title: 'Search Files',
    description: 'Search text across files inside an approved directory (capped results).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Root directory to search.' },
        query: { type: 'string', description: 'Case-insensitive substring to search for.' },
        maxResults: { type: 'number', description: 'Max matching lines (default 40, max 100).' },
      },
      required: ['path', 'query'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'fs_patch_preview',
    source: 'local_fs',
    title: 'Preview File Edit Diff',
    description: 'Preview a unified-style diff for an exact text replacement without modifying the file.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path.' },
        search: { type: 'string', description: 'Exact text to replace.' },
        replacement: { type: 'string', description: 'Replacement text.' },
      },
      required: ['path', 'search', 'replacement'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'fs_copy',
    source: 'local_fs',
    title: 'Copy File',
    description: 'Copy a file between two approved paths and verify the destination exists.',
    inputSchema: {
      type: 'object',
      properties: { source: { type: 'string' }, destination: { type: 'string' } },
      required: ['source', 'destination'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'fs_move',
    source: 'local_fs',
    title: 'Move or Rename',
    description: 'Move or rename a file or folder inside approved directories.',
    inputSchema: {
      type: 'object',
      properties: { source: { type: 'string' }, destination: { type: 'string' } },
      required: ['source', 'destination'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'fs_mkdir',
    source: 'local_fs',
    title: 'Create Directory',
    description: 'Create a directory inside an approved directory.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'fs_delete',
    source: 'local_fs',
    title: 'Delete File/Folder',
    description: 'Delete a file or directory inside an approved directory (requires delete permission).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, recursive: { type: 'boolean' } },
      required: ['path'],
    },
    requiredPermission: 'computer.files.delete',
    mutating: true,
    sensitive: true,
  },
];

export function executeLocalFsTool(
  toolName: string,
  args: Record<string, unknown>,
  approvedDirs: string[],
  options?: { allowAllUserDirs?: boolean },
): ComputerToolResult {
  const started = Date.now();
  const checkPath = (p: string) => validateApprovedPath(p, approvedDirs, options);
  const finish = (
    partial: Omit<ComputerToolResult, 'toolName' | 'source' | 'durationMs'>,
  ): ComputerToolResult => ({
    ...partial,
    toolName,
    source: 'local_fs',
    durationMs: Date.now() - started,
  });

  try {
    // Hard backend kill-switch gate on direct filesystem execution
    killSwitch.assertAuthorized();
    if (toolName === 'fs_list_dir') {
      const target = checkPath(String(args.path ?? ''));
      const entries = readdirSync(target, { withFileTypes: true }).map((e) => {
        const full = path.join(target, e.name);
        let size = 0;
        if (e.isFile()) {
          try {
            size = statSync(full).size;
          } catch {
            size = 0;
          }
        }
        return { name: e.name, type: e.isDirectory() ? 'dir' : 'file', size };
      });
      return finish({
        ok: true,
        status: 'verified',
        verified: true,
        text: JSON.stringify({ path: target, count: entries.length, entries }, null, 2),
        raw: { path: target, entries },
      });
    }

    if (toolName === 'fs_read_file') {
      const target = checkPath(String(args.path ?? ''));
      if (!existsSync(target)) throw new Error(`File not found: ${target}`);
      const stat = statSync(target);
      if (!stat.isFile()) throw new Error(`Not a file: ${target}`);
      const maxBytes = typeof args.maxBytes === 'number' && args.maxBytes > 0 ? Math.min(args.maxBytes, 512_000) : 100_000;
      const bytesToRead = Math.min(stat.size, maxBytes + 1);
      const buf = Buffer.alloc(bytesToRead);
      const fd = openSync(target, 'r');
      let readBytes = 0;
      try {
        readBytes = readSync(fd, buf, 0, bytesToRead, 0);
      } finally {
        closeSync(fd);
      }
      const truncated = stat.size > maxBytes || readBytes > maxBytes;
      const text = buf.subarray(0, Math.min(readBytes, maxBytes)).toString('utf8');
      return finish({
        ok: true,
        status: 'verified',
        verified: true,
        text: truncated ? `${text}\n\n[Truncated at ${maxBytes} of ${stat.size} bytes]` : text,
        raw: { path: target, bytes: stat.size, readBytes: Math.min(readBytes, maxBytes), truncated },
      });
    }

    if (toolName === 'fs_write_file') {
      let target = checkPath(String(args.path ?? ''));
      const content = typeof args.content === 'string' ? args.content : '';
      const createDirs = args.createDirs !== false;
      const parent = path.dirname(target);
      if (createDirs && !existsSync(parent)) {
        mkdirSync(parent, { recursive: true });
      }
      const onConflict = args.overwrite === true ? 'overwrite' : (typeof args.onConflict === 'string' ? args.onConflict : 'error');
      let conflictRenamed = false;
      if (existsSync(target)) {
        if (onConflict === 'rename') {
          const ext = path.extname(target);
          const stem = target.slice(0, target.length - ext.length);
          let n = 1;
          while (existsSync(`${stem} (${n})${ext}`)) n += 1;
          target = checkPath(`${stem} (${n})${ext}`);
          conflictRenamed = true;
        } else if (onConflict !== 'overwrite') {
          return finish({
            ok: false,
            status: 'blocked',
            verified: false,
            text: '',
            error: `FILE_CONFLICT: "${target}" already exists. Refusing to overwrite without consent. Pass overwrite=true or onConflict="rename".`,
          });
        }
      }
      writeFileSync(target, content, 'utf8');
      if (!existsSync(target)) {
        return finish({
          ok: false,
          status: 'error',
          verified: false,
          text: '',
          error: `Write attempted but file does not exist after write: ${target}`,
        });
      }
      const expectedBytes = Buffer.byteLength(content, 'utf8');
      const stat = statSync(target);
      const readBack = readFileSync(target, 'utf8');
      const verified = stat.size === expectedBytes && readBack === content;
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'error',
        verified,
        text: verified
          ? `Verified write${conflictRenamed ? ' (renamed on conflict)' : ''}: ${target} (${stat.size} bytes)`
          : `Write verification failed (size/content mismatch): ${target}`,
        error: verified ? undefined : `Write verification failed for ${target}`,
        raw: { path: target, size: stat.size, conflictRenamed },
      });
    }

    if (toolName === 'fs_edit_file') {
      const target = checkPath(String(args.path ?? ''));
      const search = typeof args.target === 'string' ? args.target : '';
      const replacement = typeof args.replacement === 'string' ? args.replacement : '';
      if (!search) throw new Error('target text is required for fs_edit_file.');
      const existing = readFileSync(target, 'utf8');
      if (!existing.includes(search)) {
        throw new Error(`Target snippet not found in ${target}.`);
      }
      const updated = existing.replace(search, () => replacement);
      const tmpPath = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      writeFileSync(tmpPath, updated, 'utf8');
      renameSync(tmpPath, target);
      const verify = readFileSync(target, 'utf8');
      const verified = verify === updated;
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'executed',
        verified,
        text: verified ? `Verified edit: ${target}` : `Edit executed but verification mismatch: ${target}`,
        raw: { path: target, size: Buffer.byteLength(updated, 'utf8') },
      });
    }

    if (toolName === 'fs_search') {
      const root = checkPath(String(args.path ?? ''));
      const query = String(args.query ?? '').toLowerCase();
      if (!query) return finish({ ok: false, status: 'error', verified: false, text: '', error: 'Search query is required.' });
      const maxResults = typeof args.maxResults === 'number' ? Math.min(100, Math.max(1, Math.round(args.maxResults))) : 40;
      const matches: string[] = [];
      const walk = (dir: string, depth: number) => {
        if (depth > 5 || matches.length >= maxResults) return;
        let items;
        try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const item of items) {
          if (matches.length >= maxResults) break;
          if (item.name === 'node_modules' || item.name === '.git' || item.name === 'dist') continue;
          const full = path.join(dir, item.name);
          if (isProtectedPath(full)) continue;
          if (item.isDirectory()) { walk(full, depth + 1); continue; }
          if (!item.isFile()) continue;
          let st;
          try { st = statSync(full); } catch { continue; }
          if (st.size > 200_000) continue;
          let content;
          try { content = readFileSync(full, 'utf8'); } catch { continue; }
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length && matches.length < maxResults; i++) {
            if (lines[i].toLowerCase().includes(query)) {
              matches.push(`${full}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
            }
          }
        }
      };
      walk(root, 0);
      return finish({
        ok: true,
        status: 'verified',
        verified: true,
        text: matches.length > 0 ? matches.join('\n') : `No matches found for "${query}" in ${root}.`,
      });
    }

    if (toolName === 'fs_patch_preview') {
      const target = checkPath(String(args.path ?? ''));
      const search = String(args.search ?? '');
      const replacement = String(args.replacement ?? '');
      if (!search) return finish({ ok: false, status: 'error', verified: false, text: '', error: 'search string is required.' });
      const existing = readFileSync(target, 'utf8');
      if (!existing.includes(search)) {
        return finish({ ok: false, status: 'error', verified: false, text: '', error: 'Target snippet not found in file.' });
      }
      const preview = [
        `--- ${target}`,
        `+++ ${target} (preview)`,
        ...search.split(/\r?\n/).map((l) => `- ${l}`),
        ...replacement.split(/\r?\n/).map((l) => `+ ${l}`),
      ].join('\n');
      return finish({ ok: true, status: 'verified', verified: true, text: preview });
    }

    if (toolName === 'fs_copy') {
      const src = checkPath(String(args.source ?? ''));
      const dst = checkPath(String(args.destination ?? ''));
      mkdirSync(path.dirname(dst), { recursive: true });
      copyFileSync(src, dst);
      const verified = existsSync(dst);
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'error',
        verified,
        text: verified ? `Verified copy: ${src} -> ${dst}` : `Copy failed verification: ${dst}`,
        raw: { source: src, destination: dst },
      });
    }

    if (toolName === 'fs_move') {
      const src = checkPath(String(args.source ?? ''));
      const dst = checkPath(String(args.destination ?? ''));
      mkdirSync(path.dirname(dst), { recursive: true });
      try {
        renameSync(src, dst);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EXDEV') throw err;
        copyFileSync(src, dst);
        if (!existsSync(dst) || statSync(dst).size !== statSync(src).size) {
          throw new Error(`Cross-device move verification failed: ${src} -> ${dst}`);
        }
        rmSync(src, { force: false });
      }
      const isCaseOnlyRename =
        process.platform === 'win32' && src.toLowerCase() === dst.toLowerCase() && src !== dst;
      let verified = false;
      if (isCaseOnlyRename) {
        const entries = readdirSync(path.dirname(dst));
        verified = entries.includes(path.basename(dst));
      } else {
        verified = existsSync(dst) && !existsSync(src);
      }
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'executed',
        verified,
        text: verified ? `Verified move: ${src} -> ${dst}` : `Move attempted: ${src} -> ${dst}`,
        raw: { source: src, destination: dst },
      });
    }

    if (toolName === 'fs_mkdir') {
      const target = checkPath(String(args.path ?? ''));
      mkdirSync(target, { recursive: true });
      const verified = existsSync(target) && statSync(target).isDirectory();
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'error',
        verified,
        text: verified ? `Verified directory created: ${target}` : `Directory creation failed: ${target}`,
        raw: { path: target },
      });
    }

    if (toolName === 'fs_delete') {
      const target = checkPath(String(args.path ?? ''));
      const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
      const targetNorm = norm(target);
      const homeNorm = norm(os.homedir());
      if (targetNorm === homeNorm || approvedDirs.some((d) => norm(d) === targetNorm)) {
        return {
          ok: false, status: 'blocked', toolName, source: 'local_fs', text: '',
          error: `Refusing to delete protected root directory "${target}".`,
          verified: false, durationMs: Date.now() - started,
        };
      }
      if (!existsSync(target)) throw new Error(`Target does not exist: ${target}`);
      rmSync(target, { recursive: Boolean(args.recursive), force: false });
      const verified = !existsSync(target);
      return finish({
        ok: verified,
        status: verified ? 'verified' : 'executed',
        verified,
        text: verified ? `Verified deletion: ${target}` : `Deletion attempted: ${target}`,
        raw: { path: target },
      });
    }

    throw new Error(`Unknown local filesystem tool: ${toolName}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const blocked = /access denied|emergency stop/i.test(message);
    return finish({
      ok: false,
      status: blocked ? 'blocked' : 'error',
      verified: false,
      text: '',
      error: message,
    });
  }
}
