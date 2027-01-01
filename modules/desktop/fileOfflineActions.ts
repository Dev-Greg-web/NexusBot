import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import {
  offlineCloudUnavailable,
  offlineConfirmationRequired,
  offlineEmergencyStop,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';

const FOLDER_ALIASES: Array<{ re: RegExp; resolve: () => string }> = [
  { re: /^(?:pulpit|desktop)$/i, resolve: () => path.join(os.homedir(), 'Desktop') },
  { re: /^(?:pobrane|downloads)$/i, resolve: () => path.join(os.homedir(), 'Downloads') },
  { re: /^(?:dokumenty|documents)$/i, resolve: () => path.join(os.homedir(), 'Documents') },
  { re: /^(?:obrazy|pictures|zdj[ęe]cia)$/i, resolve: () => path.join(os.homedir(), 'Pictures') },
  { re: /^(?:wideo|videos|filmy)$/i, resolve: () => path.join(os.homedir(), 'Videos') },
  { re: /^(?:muzyka|music)$/i, resolve: () => path.join(os.homedir(), 'Music') },
  { re: /^(?:nexus|projekt(?:\s+nexus)?)$/i, resolve: () => process.cwd() },
];

const SORT_GROUPS: Array<{ folder: string; exts: ReadonlySet<string> }> = [
  { folder: 'Obrazy', exts: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.heic']) },
  { folder: 'Dokumenty', exts: new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf', '.odt']) },
  { folder: 'Wideo', exts: new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm', '.wmv', '.m4v']) },
  { folder: 'Audio', exts: new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma']) },
  { folder: 'Archiwa', exts: new Set(['.zip', '.rar', '.7z', '.tar', '.gz']) },
  { folder: 'Instalatory', exts: new Set(['.exe', '.msi', '.msix', '.appx']) },
];

export interface FileActionOptions {
  overrideApprovedDirs?: string[];
  allowAllUserDirs?: boolean;
  downloadsDirOverride?: string;
}

function guardLocal(action: string, started: number): OfflineActionResult | null {
  if (getRuntimeConfig().isCloud) return offlineCloudUnavailable(action, performance.now() - started);
  try { killSwitch.assertAuthorized(); } catch { return offlineEmergencyStop(action, performance.now() - started); }
  return null;
}

function getSafePath(rawPath: string, opts?: FileActionOptions): string {
  const settings = computerUseService.getSettings();
  const approved = opts?.overrideApprovedDirs ?? settings.approvedDirs;
  const allowAll = opts?.allowAllUserDirs ?? (opts?.overrideApprovedDirs ? false : settings.allowAllUserDirs);
  return validateApprovedPath(rawPath, approved, { allowAllUserDirs: allowAll });
}

export function resolvePolishFolderAlias(raw: string, opts?: FileActionOptions): string {
  const clean = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (/^(?:pobrane|downloads)$/i.test(clean) && opts?.downloadsDirOverride) return opts.downloadsDirOverride;
  for (const entry of FOLDER_ALIASES) {
    if (entry.re.test(clean)) return entry.resolve();
  }
  return clean;
}

function uniqueDestPath(dir: string, fileName: string): string {
  const candidate = path.join(dir, fileName);
  if (!existsSync(candidate)) return candidate;
  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  for (let i = 1; i < 1000; i++) {
    const next = path.join(dir, `${stem}_${i}${ext}`);
    if (!existsSync(next)) return next;
  }
  return path.join(dir, `${stem}_${Date.now()}${ext}`);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function getLatestFiles(dir: string, limit = 5): Array<{ name: string; fullPath: string; mtimeMs: number }> {
  const items = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => {
      const fullPath = path.join(dir, d.name);
      return { name: d.name, fullPath, mtimeMs: statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items.slice(0, limit);
}

import { buildSanitizedProcessEnv } from '../../shared/security/processEnv.ts';
import { calcDirSize, resolveVsCodeExecutable, validateZipArchiveEntries } from './fileArchiveHelper.ts';

function searchFilesRecursive(dir: string, queryLower: string, out: string[], depth = 0): void {
  if (depth > 3 || out.length >= 10 || !existsSync(dir)) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (out.length >= 10) return;
    const full = path.join(dir, e.name);
    if (e.name.toLowerCase().includes(queryLower)) out.push(full);
    if (e.isDirectory()) searchFilesRecursive(full, queryLower, out, depth + 1);
  }
}

export function sortDownloadsByType(opts?: FileActionOptions): OfflineActionResult {
  const started = performance.now();
  const action = 'file:sort_downloads_by_type';
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  try {
    const base = getSafePath(resolvePolishFolderAlias('Pobrane', opts), opts);
    if (!existsSync(base)) return offlineError(action, 'ACTION_FAILED', 'folder Pobrane nie istnieje', performance.now() - started);
    let moved = 0;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isFile()) continue; // never touch subfolders
      const ext = path.extname(entry.name).toLowerCase();
      const group = SORT_GROUPS.find((g) => g.exts.has(ext));
      if (!group) continue;
      const destDir = path.join(base, group.folder);
      getSafePath(destDir, opts);
      mkdirSync(destDir, { recursive: true });
      const destFile = uniqueDestPath(destDir, entry.name);
      renameSync(path.join(base, entry.name), destFile);
      moved++;
    }
    return offlineFact(action, moved > 0 ? `Posortowano ${moved} plików.` : 'Brak plików do sortowania.', performance.now() - started, { moved });
  } catch (err) {
    return offlineError(action, 'UNAPPROVED_PATH', err instanceof Error ? err.message : String(err), performance.now() - started, false);
  }
}

export function executeFileOfflineAction(
  op: 'open_folder' | 'open_latest_file' | 'list_recent' | 'search_file' | 'create_folder' | 'create_file'
    | 'open_in_vscode' | 'open_terminal_here' | 'copy_latest' | 'move_latest' | 'zip_folder' | 'unzip_latest'
    | 'folder_size' | 'delete_to_trash',
  params: { folder?: string; destFolder?: string; name?: string; query?: string; targetPath?: string; limit?: number },
  opts?: FileActionOptions,
): OfflineActionResult {
  const started = performance.now();
  const action = `file:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  try {
    if (op === 'delete_to_trash') {
      const rawTarget = params.targetPath
        ? resolvePolishFolderAlias(params.targetPath, opts)
        : resolvePolishFolderAlias(params.folder || 'Pobrane', opts);
      const safeTarget = getSafePath(rawTarget, opts);
      if (!existsSync(safeTarget)) return offlineError(action, 'ACTION_FAILED', 'plik lub folder nie istnieje', performance.now() - started);
      if (statSync(safeTarget).isDirectory()) {
        return offlineConfirmationRequired(action, `usunięcie folderu „${path.basename(safeTarget)}” do kosza`, performance.now() - started);
      }
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:NX_DEL,'OnlyErrorDialogs','SendToRecycleBin')`], { env: buildSanitizedProcessEnv({ NX_DEL: safeTarget }), windowsHide: true, timeout: 6000 });
      return r.status === 0 ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', 'nie udało się przenieść pliku do kosza', performance.now() - started);
    }
    const dir = getSafePath(resolvePolishFolderAlias(params.folder || 'Pobrane', opts), opts);
    if (op === 'open_folder') {
      spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      return offlineOk(action, performance.now() - started);
    }
    if (op === 'list_recent') {
      const files = getLatestFiles(dir, Math.max(1, Math.min(10, params.limit ?? 5)));
      return offlineFact(action, files.length ? files.map((f) => f.name).join(', ') : 'Brak plików.', performance.now() - started, { files: files.map((f) => f.name) });
    }
    if (op === 'open_latest_file') {
      const latest = getLatestFiles(dir, 1)[0];
      if (!latest) return offlineError(action, 'ACTION_FAILED', 'brak plików w folderze', performance.now() - started);
      spawn('explorer.exe', [latest.fullPath], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      return offlineOk(action, performance.now() - started);
    }
    if (op === 'search_file') {
      const hits: string[] = [];
      searchFilesRecursive(dir, String(params.query || '').toLowerCase(), hits);
      return offlineFact(action, hits.length ? hits.slice(0, 5).map((h) => path.basename(h)).join(', ') : 'Nie znaleziono.', performance.now() - started, { hits });
    }
    if (op === 'create_folder') {
      const safeName = String(params.name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
      if (!safeName) return offlineError(action, 'ACTION_FAILED', 'nie podano nazwy folderu', performance.now() - started);
      const target = getSafePath(path.join(dir, safeName), opts);
      mkdirSync(target, { recursive: true });
      return offlineOk(action, performance.now() - started, { data: { path: target } });
    }
    if (op === 'create_file') {
      const safeName = String(params.name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
      if (!safeName) return offlineError(action, 'ACTION_FAILED', 'nie podano nazwy pliku', performance.now() - started);
      const finalName = /\.(md|txt)$/i.test(safeName) ? safeName : `${safeName}.md`;
      const target = getSafePath(path.join(dir, finalName), opts);
      if (!existsSync(target)) writeFileSync(target, '', 'utf8');
      return offlineOk(action, performance.now() - started, { data: { path: target } });
    }
    if (op === 'open_in_vscode') {
      const codeExe = resolveVsCodeExecutable();
      if (!codeExe) return offlineError(action, 'ACTION_FAILED', 'nie znaleziono VS Code', performance.now() - started);
      spawn(codeExe, [dir], { detached: true, stdio: 'ignore', shell: false, windowsHide: true }).unref();
      return offlineOk(action, performance.now() - started);
    }
    if (op === 'open_terminal_here') {
      spawn('wt.exe', ['-d', dir], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      return offlineOk(action, performance.now() - started);
    }
    if (op === 'copy_latest' || op === 'move_latest') {
      const latest = getLatestFiles(dir, 1)[0];
      if (!latest) return offlineError(action, 'ACTION_FAILED', 'brak plików do przeniesienia', performance.now() - started);
      const destDir = getSafePath(resolvePolishFolderAlias(params.destFolder || 'Dokumenty', opts), opts);
      mkdirSync(destDir, { recursive: true });
      const dest = uniqueDestPath(destDir, latest.name);
      if (op === 'copy_latest') copyFileSync(latest.fullPath, dest);
      else renameSync(latest.fullPath, dest);
      return offlineOk(action, performance.now() - started, { data: { dest } });
    }
    if (op === 'folder_size') {
      const size = calcDirSize(dir);
      return offlineFact(action, `Rozmiar: ${formatBytes(size)}.`, performance.now() - started, { bytes: size });
    }
    if (op === 'zip_folder') {
      const zipPath = uniqueDestPath(path.dirname(dir), `${path.basename(dir)}.zip`);
      getSafePath(zipPath, opts);
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path $env:NX_SRC -DestinationPath $env:NX_DST -Force`], { env: buildSanitizedProcessEnv({ NX_SRC: dir, NX_DST: zipPath }), windowsHide: true, timeout: 15_000 });
      return r.status === 0 ? offlineOk(action, performance.now() - started, { data: { path: zipPath } }) : offlineError(action, 'ACTION_FAILED', 'nie udało się spakować folderu', performance.now() - started);
    }
    if (op === 'unzip_latest') {
      const latestZip = getLatestFiles(dir, 20).find((f) => /\.zip$/i.test(f.name));
      if (!latestZip) return offlineError(action, 'ACTION_FAILED', 'brak archiwum ZIP', performance.now() - started);
      const check = validateZipArchiveEntries(latestZip.fullPath);
      if (!check.ok) return offlineError(action, 'ACTION_FAILED', check.error || 'niebezpieczne archiwum ZIP', performance.now() - started);
      const outDir = getSafePath(path.join(dir, path.basename(latestZip.name, '.zip')), opts);
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -Path $env:NX_SRC -DestinationPath $env:NX_DST -Force`], { env: buildSanitizedProcessEnv({ NX_SRC: latestZip.fullPath, NX_DST: outDir }), windowsHide: true, timeout: 15_000 });
      return r.status === 0 ? offlineOk(action, performance.now() - started, { data: { path: outDir } }) : offlineError(action, 'ACTION_FAILED', 'nie udało się rozpakować archiwum', performance.now() - started);
    }
    return offlineError(action, 'ACTION_FAILED', `nieobsługiwana operacja: ${op}`, performance.now() - started);
  } catch (err) {
    return offlineError(action, 'UNAPPROVED_PATH', err instanceof Error ? err.message : String(err), performance.now() - started, false);
  }
}

export function matchFileOfflineCommand(rawText: string): OfflineActionResult | null {
  const t = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (/^posortuj\s+(?:pobrane|downloads)(?:\s+wed[łl]ug\s+typu)?$/i.test(t)) return sortDownloadsByType();
  let m = /^otw[óo]rz\s+folder\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('open_folder', { folder: m[1] });
  m = /^otw[óo]rz\s+najnowszy\s+plik\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('open_latest_file', { folder: m[1] });
  m = /^poka[żz]\s+(\d+)\s+najnowszych?\s+plik[óo]w?\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('list_recent', { limit: Number(m[1]), folder: m[2] });
  m = /^znajd[źz]\s+plik\s+(.+?)\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('search_file', { query: m[1], folder: m[2] });
  m = /^utw[óo]rz\s+folder\s+(.+?)\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('create_folder', { name: m[1], folder: m[2] });
  m = /^utw[óo]rz\s+plik\s+(.+?)\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('create_file', { name: m[1], folder: m[2] });
  m = /^otw[óo]rz\s+(.+?)\s+w\s+vs\s*code$/i.exec(t);
  if (m) return executeFileOfflineAction('open_in_vscode', { folder: m[1] });
  m = /^otw[óo]rz\s+terminal\s+w\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('open_terminal_here', { folder: m[1] });
  m = /^przenie[śs]\s+najnowszy\s+plik\s+z\s+(.+?)\s+do\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('move_latest', { folder: m[1], destFolder: m[2] });
  m = /^skopiuj\s+najnowszy\s+plik\s+z\s+(.+?)\s+do\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('copy_latest', { folder: m[1], destFolder: m[2] });
  m = /^spakuj\s+(?:folder\s+)?(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('zip_folder', { folder: m[1] });
  m = /^rozpakuj\s+najnowszy\s+(?:zip|archiwum)(?:\s+w\s+(.+))?$/i.exec(t);
  if (m) return executeFileOfflineAction('unzip_latest', { folder: m[1] || 'Pobrane' });
  m = /^ile\s+wa[żz]y\s+folder\s+(.+)$/i.exec(t);
  if (m) return executeFileOfflineAction('folder_size', { folder: m[1] });
  m = /^usu[ńn]\s+(?:do\s+kosza\s+)?(.+)$/i.exec(t);
  if (m && /[\\/]|pobrane|pulpit|dokumenty/i.test(m[1])) return executeFileOfflineAction('delete_to_trash', { targetPath: m[1] });
  return null;
}
