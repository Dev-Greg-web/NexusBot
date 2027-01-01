import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildSanitizedProcessEnv } from '../../shared/security/processEnv.ts';
import { isProtectedProcess } from '../computer-use/osAppControlService.ts';
import { launchAppFast } from '../desktop/startupAppIndex.ts';
import { closeWindowGracefullyFast } from '../desktop/windowsDirectControl.ts';

export function runPsSafe(script: string, extraEnv: Record<string, string>, timeoutMs = 6000) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: buildSanitizedProcessEnv(extraEnv),
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
  });
}

function sanitizeAppSegment(raw: string): string {
  return raw.replace(/[\\/]|(\.\.)|\0/g, '').trim();
}

export function executeLiveOpenApp(opts: {
  app: string;
  allowedApps: Record<string, string>;
  openChrome: () => { ok: boolean };
  scanShortcuts: () => Array<{ name: string; path: string }>;
  findFuzzy: (q: string, names: string[]) => string | null;
}): { ok: boolean; summary: string; error?: string } {
  const rawApp = String(opts.app || '').trim();
  const key = rawApp.toLowerCase();
  if (key === 'chrome') {
    const session = opts.openChrome();
    if (session.ok) return { ok: true, summary: 'Uruchomiono przeglądarkę Chrome (sesja Nexus).' };
  }
  const exe = opts.allowedApps[key];
  if (exe) {
    const child = spawn(exe, [], { windowsHide: false, detached: true, stdio: 'ignore', shell: false });
    child.on('error', () => {});
    child.unref();
    return { ok: true, summary: `Uruchomiono program: ${exe}` };
  }
  const normTarget = key.replace(/\s+/g, '');
  const shortcuts = opts.scanShortcuts();
  let found = shortcuts.find((sc) => {
    const base = sc.name.toLowerCase().replace(/\s+/g, '');
    return base === normTarget || base.includes(normTarget);
  })?.path ?? null;
  if (!found) {
    const fuzzyName = opts.findFuzzy(rawApp, shortcuts.map((s) => s.name));
    if (fuzzyName) found = shortcuts.find((s) => s.name === fuzzyName)?.path ?? null;
  }
  if (!found) {
    const safeSeg = sanitizeAppSegment(rawApp);
    const localAppData = process.env.LOCALAPPDATA ?? '';
    if (safeSeg && localAppData) {
      const candidates = [
        path.join(localAppData, safeSeg, `${safeSeg}.exe`),
        path.join(localAppData, 'Programs', safeSeg, `${safeSeg}.exe`),
      ];
      found = candidates.find((c) => fs.existsSync(c)) ?? null;
    }
  }
  if (!found) return { ok: false, summary: `Nie znaleziono aplikacji: ${rawApp}`, error: 'UNKNOWN_APP' };
  const launched = launchAppFast(found);
  if (launched.ok) return { ok: true, summary: `Uruchomiono aplikację: ${path.basename(found)}` };
  return { ok: false, summary: launched.summary, error: launched.error ?? 'LAUNCH_FAILED' };
}

export function executeLiveCloseApp(opts: {
  app: string;
  scanShortcuts: () => Array<{ name: string; path: string }>;
  findFuzzy: (q: string, names: string[]) => string | null;
}): { ok: boolean; summary: string; error?: string } {
  const rawApp = String(opts.app || '').trim();
  const key = rawApp.toLowerCase().replace(/\s+/g, '');
  if (key.length < 3) {
    return { ok: false, summary: 'Nazwa aplikacji do zamknięcia jest zbyt krótka (minimum 3 znaki).', error: 'APP_NAME_TOO_SHORT' };
  }
  if (isProtectedProcess(key)) {
    return { ok: false, summary: `Zablokowano zamknięcie procesu systemowego: ${rawApp}`, error: 'BLOCKED_PROCESS' };
  }

  // First try graceful Win32 WM_CLOSE matched by processName/window
  const graceful = closeWindowGracefullyFast(rawApp);
  if (graceful.ok) {
    return { ok: true, summary: `Zamknięto aplikację: ${rawApp}.` };
  }

  const shortcuts = opts.scanShortcuts();
  const fuzzy = opts.findFuzzy(rawApp, shortcuts.map((s) => s.name));
  const matched = shortcuts.find((s) => s.name.toLowerCase().replace(/\s+/g, '') === key || (fuzzy && s.name === fuzzy));
  const lnkPath = matched && /\.lnk$/i.test(matched.path) ? matched.path : '';
  const ps = [
    '$blocked = @("electron","node","tsx","explorer","csrss","winlogon","services","lsass","system","powershell","cmd","whisper-server","piper","ollama","svchost","dwm","smss","wininit","conhost")',
    '$key = $env:NEXUS_APP_KEY; $lnk = $env:NEXUS_APP_LNK; $names = @($key)',
    'if ($lnk) { try { $t = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).TargetPath; if ($t) { $names += [System.IO.Path]::GetFileNameWithoutExtension($t).ToLower().Replace(" ","") } } catch {} }',
    '$procs = @(Get-Process | Where-Object { $pn = $_.ProcessName.ToLower().Replace(" ",""); ($blocked -notcontains $_.ProcessName.ToLower()) -and ($names -contains $pn) })',
    'if ($procs.Count -eq 0) { Write-Output "NOT_FOUND"; exit 0 }',
    '$procs | ForEach-Object { [void]$_.CloseMainWindow() }',
    'Write-Output ("CLOSED:" + $procs.Count)',
  ].join('; ');
  const res = runPsSafe(ps, { NEXUS_APP_KEY: key, NEXUS_APP_LNK: lnkPath }, 8000);
  const out = (res.stdout || '').trim();
  if (out.includes('CLOSED:')) {
    return { ok: true, summary: `Wysłano prośbę o zamknięcie aplikacji: ${rawApp} (${Number(out.split('CLOSED:')[1]) || 1} proc.).` };
  }
  return { ok: false, summary: `Nie znaleziono uruchomionej aplikacji: ${rawApp}.`, error: 'PROCESS_NOT_FOUND' };
}
