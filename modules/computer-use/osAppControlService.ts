import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { spawnDetachedSafe } from './processSpawn.ts';
import { wrapUntrustedScreenContent } from './screenContentGuard.ts';

export const PROTECTED_PROCESS_NAMES = new Set([
  'system', 'idle', 'csrss', 'wininit', 'winlogon', 'services',
  'lsass', 'smss', 'svchost', 'dwm', 'explorer', 'fontdrvhost', 'registry',
]);

export function isProtectedProcess(nameOrPid: string | number): boolean {
  if (typeof nameOrPid === 'number') {
    return nameOrPid === process.pid || nameOrPid === process.ppid;
  }
  const normalized = String(nameOrPid).trim().toLowerCase().replace(/\.exe$/i, '');
  if (!normalized) return true;
  if (PROTECTED_PROCESS_NAMES.has(normalized)) return true;
  const num = Number(normalized);
  if (Number.isInteger(num) && (num === process.pid || num === process.ppid)) return true;
  return false;
}

export interface WindowInfo {
  pid: number;
  processName: string;
  title: string;
  hwnd: number;
  bounds: { x: number; y: number; w: number; h: number };
}

export interface OsOpenAppResult {
  ok: boolean;
  verified: boolean;
  pid?: number;
  processName?: string;
  windowTitle?: string;
  executablePath?: string;
  error?: string;
}

export interface OsCloseAppResult {
  ok: boolean;
  verified: boolean;
  stillRunning?: boolean;
  remainingPids?: number[];
  closedCount?: number;
  error?: string;
}

const KNOWN_APP_ALIASES: Record<string, string> = {
  notepad: 'notepad.exe',
  notatnik: 'notepad.exe',
  calc: 'calc.exe',
  kalkulator: 'calc.exe',
  paint: 'mspaint.exe',
  chrome: 'chrome.exe',
  edge: 'msedge.exe',
  firefox: 'firefox.exe',
  code: 'code.exe',
  vscode: 'code.exe',
  davinci: 'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
  'davinci resolve': 'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
};

function runPsJson<T>(script: string, extraEnv: Record<string, string> = {}, timeoutMs = 6000): T | null {
  if (process.platform !== 'win32') return null;
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
  });
  const out = (res.stdout ?? '').trim();
  if (!out) return null;
  try {
    return JSON.parse(out) as T;
  } catch {
    return null;
  }
}

export function listVisibleWindowsRaw(): WindowInfo[] {
  const ps = [
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect); public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }" -Name WinRect -Namespace N -ErrorAction SilentlyContinue | Out-Null',
    '$items = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object {',
    '  $r = New-Object N.WinRect+RECT; [void][N.WinRect]::GetWindowRect($_.MainWindowHandle, [ref]$r)',
    '  [PSCustomObject]@{ pid=$_.Id; processName=$_.ProcessName; title=$_.MainWindowTitle; hwnd=[int64]$_.MainWindowHandle; bounds=@{ x=$r.Left; y=$r.Top; w=[Math]::Max(0,$r.Right-$r.Left); h=[Math]::Max(0,$r.Bottom-$r.Top) } }',
    '})',
    '$items | ConvertTo-Json -Depth 4 -Compress',
  ].join('; ');
  const raw = runPsJson<WindowInfo | WindowInfo[]>(ps, {}, 5000);
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

export function osListWindows(): { ok: boolean; verified: boolean; windows: WindowInfo[]; wrappedText: string } {
  killSwitch.assertAuthorized();
  const windows = listVisibleWindowsRaw().map((w) => ({
    ...w,
    title: w.title,
  }));
  const wrappedText = wrapUntrustedScreenContent('os_list_windows', JSON.stringify(windows));
  return { ok: true, verified: true, windows, wrappedText };
}

function resolveExecutable(appNameOrPath: string): string | null {
  const trimmed = appNameOrPath.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;
  if (path.isAbsolute(trimmed) && fs.existsSync(trimmed)) return trimmed;
  const alias = KNOWN_APP_ALIASES[trimmed.toLowerCase()];
  if (alias) {
    if (path.isAbsolute(alias) && fs.existsSync(alias)) return alias;
    const whereAlias = spawnSync('where.exe', [alias], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const first = (whereAlias.stdout ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    if (first) return first;
    if (!path.isAbsolute(alias)) return alias;
  }
  const regPs = [
    '$n = $env:NEXUS_APP_Q; $keys = @("HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*", "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*")',
    '$hit = Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match $n } | Select-Object -First 1 -ExpandProperty "(default)"',
    'if ($hit) { $hit }',
  ].join('; ');
  const regRes = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', regPs], {
    env: { ...process.env, NEXUS_APP_Q: trimmed.replace(/\.exe$/i, '') },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 4000,
  });
  const regPath = (regRes.stdout ?? '').trim().replace(/^"|"$/g, '');
  if (regPath && fs.existsSync(regPath)) return regPath;

  const whereRes = spawnSync('where.exe', [trimmed], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
  const whereHit = (whereRes.stdout ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  return whereHit || null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function osOpenApp(opts: { appNameOrPath: string; args?: string[]; waitForWindowMs?: number }): Promise<OsOpenAppResult> {
  killSwitch.assertAuthorized();
  const executablePath = resolveExecutable(opts.appNameOrPath);
  if (!executablePath) {
    return { ok: false, verified: false, error: `Nie znaleziono aplikacji: ${opts.appNameOrPath}` };
  }
  const waitMs = Math.min(Math.max(opts.waitForWindowMs ?? 8000, 300), 20_000);
  const spawnRes = spawnDetachedSafe(executablePath, opts.args ?? [], { windowsHide: false });
  if (!spawnRes.ok) {
    return { ok: false, verified: false, executablePath, error: spawnRes.error ?? 'Nie udało się uruchomić procesu.' };
  }
  const needle = path.basename(executablePath, path.extname(executablePath)).toLowerCase();
  const deadline = Date.now() + waitMs;
  while (Date.now() <= deadline) {
    killSwitch.assertAuthorized();
    const wins = listVisibleWindowsRaw();
    const match = wins.find((w) => (spawnRes.pid && w.pid === spawnRes.pid) || w.processName.toLowerCase().includes(needle) || w.title.toLowerCase().includes(needle));
    if (match) {
      return {
        ok: true,
        verified: true,
        pid: match.pid,
        processName: match.processName,
        windowTitle: wrapUntrustedScreenContent('os_list_windows', match.title),
        executablePath,
      };
    }
    await sleep(300);
  }
  return {
    ok: false,
    verified: false,
    executablePath,
    error: `Aplikacja nie uruchomiła się lub okno nie pojawiło się w czasie ${waitMs} ms.`,
  };
}

export async function osCloseApp(opts: { processNameOrTitle: string; force?: boolean; timeoutMs?: number }): Promise<OsCloseAppResult> {
  killSwitch.assertAuthorized();
  const target = String(opts.processNameOrTitle ?? '').trim();
  if (!target) return { ok: false, verified: false, error: 'Brak nazwy procesu lub tytułu okna.' };
  if (isProtectedProcess(target)) {
    return { ok: false, verified: false, error: `Zablokowano zamknięcie chronionego procesu systemowego: ${target}` };
  }
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 3000, 300), 15_000);
  const psMatch = [
    '$q = $env:NEXUS_CLOSE_Q.ToLower()',
    '$blocked = @("system","idle","csrss","wininit","winlogon","services","lsass","smss","svchost","dwm","explorer","fontdrvhost","registry")',
    `$selfPids = @(${process.pid}, ${process.ppid})`,
    '$procs = @(Get-Process | Where-Object { ($blocked -notcontains $_.ProcessName.ToLower()) -and ($selfPids -notcontains $_.Id) -and ($_.ProcessName.ToLower().Contains($q) -or ($_.MainWindowTitle -and $_.MainWindowTitle.ToLower().Contains($q))) })',
  ].join('; ');
  const psFind = `${psMatch}; @($procs | Select-Object -ExpandProperty Id) | ConvertTo-Json -Compress`;
  const foundRaw = runPsJson<number | number[]>(psFind, { NEXUS_CLOSE_Q: target }, 5000);
  const targetPids = foundRaw === null ? [] : Array.isArray(foundRaw) ? foundRaw : [foundRaw];
  if (targetPids.length === 0) {
    return { ok: false, verified: false, error: `Nie znaleziono uruchomionej aplikacji: ${target}` };
  }
  if (targetPids.some((pid) => isProtectedProcess(pid))) {
    return { ok: false, verified: false, error: `Zablokowano zamknięcie chronionego PID.` };
  }
  const closeCmd = opts.force
    ? `${psMatch}; $procs | ForEach-Object { $_.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 300; $procs | Where-Object { -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue`
    : `${psMatch}; $procs | ForEach-Object { $_.CloseMainWindow() | Out-Null }`;
  runPsJson(closeCmd, { NEXUS_CLOSE_Q: target }, 5000);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const remRaw = runPsJson<number | number[]>(psFind, { NEXUS_CLOSE_Q: target }, 4000);
    const remainingPids = remRaw === null ? [] : Array.isArray(remRaw) ? remRaw : [remRaw];
    if (remainingPids.length === 0) {
      return { ok: true, verified: true, stillRunning: false, closedCount: targetPids.length };
    }
    if (Date.now() + 250 > deadline) {
      return {
        ok: false,
        verified: false,
        stillRunning: true,
        remainingPids,
        error: 'Okno nadal jest otwarte (możliwy dialog potwierdzenia zapisu).',
      };
    }
    await sleep(250);
  }
  return { ok: false, verified: false, stillRunning: true, error: 'Okno nadal jest otwarte (możliwy dialog potwierdzenia zapisu).' };
}

export function osFocusWindow(opts: { titleOrProcess: string }): { ok: boolean; verified: boolean; windowTitle?: string; pid?: number; error?: string } {
  killSwitch.assertAuthorized();
  const q = String(opts.titleOrProcess ?? '').trim();
  if (!q) return { ok: false, verified: false, error: 'Brak tytułu lub nazwy procesu.' };
  const ps = [
    'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern IntPtr GetForegroundWindow(); [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);" -Name WinFoc -Namespace N -ErrorAction SilentlyContinue | Out-Null',
    '$q = $env:NEXUS_FOC_Q.ToLower()',
    '$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName.ToLower().Contains($q) -or ($_.MainWindowTitle -and $_.MainWindowTitle.ToLower().Contains($q))) } | Select-Object -First 1',
    'if (-not $p) { [PSCustomObject]@{ ok=$false; error="Nie znaleziono okna" } | ConvertTo-Json -Compress; exit 0 }',
    '[void][N.WinFoc]::SetForegroundWindow($p.MainWindowHandle); Start-Sleep -Milliseconds 150',
    '$fg = [N.WinFoc]::GetForegroundWindow(); $fgPid = [uint32]0; [void][N.WinFoc]::GetWindowThreadProcessId($fg, [ref]$fgPid)',
    '[PSCustomObject]@{ ok=($fgPid -eq $p.Id); verified=($fgPid -eq $p.Id); pid=$p.Id; title=$p.MainWindowTitle } | ConvertTo-Json -Compress',
  ].join('; ');
  const res = runPsJson<{ ok: boolean; verified?: boolean; pid?: number; title?: string; error?: string }>(ps, { NEXUS_FOC_Q: q }, 5000);
  if (!res?.ok || !res.verified) {
    return { ok: false, verified: false, error: res?.error ?? `Nie udało się przenieść fokusu na: ${q}` };
  }
  return { ok: true, verified: true, pid: res.pid, windowTitle: wrapUntrustedScreenContent('os_focus_window', res.title ?? '') };
}

export const OS_APP_CONTROL_TOOLS: NormalizedComputerTool[] = [
  { name: 'os_open_app', description: 'Uruchamia aplikację Windows i weryfikuje pojawienie się procesu i okna.', source: 'local_fs', requiredPermission: 'computer.windows', mutating: true, sensitive: false, inputSchema: { type: 'object', required: ['appNameOrPath'], properties: { appNameOrPath: { type: 'string' }, args: { type: 'array' }, waitForWindowMs: { type: 'number' } } } },
  { name: 'os_close_app', description: 'Bezpiecznie zamyka aplikację (blokada procesów chronionych) i weryfikuje zamknięcie.', source: 'local_fs', requiredPermission: 'computer.windows', mutating: true, sensitive: true, inputSchema: { type: 'object', required: ['processNameOrTitle'], properties: { processNameOrTitle: { type: 'string' }, force: { type: 'boolean' }, timeoutMs: { type: 'number' } } } },
  { name: 'os_list_windows', description: 'Zwraca listę widocznych okien Windows (owiniętą w untrusted guard).', source: 'local_fs', requiredPermission: 'computer.observe', mutating: false, sensitive: false, inputSchema: { type: 'object', properties: {} } },
  { name: 'os_focus_window', description: 'Przełącza fokus na okno i weryfikuje przez GetForegroundWindow.', source: 'local_fs', requiredPermission: 'computer.windows', mutating: true, sensitive: false, inputSchema: { type: 'object', required: ['titleOrProcess'], properties: { titleOrProcess: { type: 'string' } } } },
];

export async function executeOsAppControlTool(toolName: string, args: Record<string, unknown>): Promise<ComputerToolResult> {
  const started = Date.now();
  const res = toolName === 'os_open_app'
    ? await osOpenApp({ appNameOrPath: String(args.appNameOrPath ?? ''), args: Array.isArray(args.args) ? args.args.map(String) : undefined, waitForWindowMs: typeof args.waitForWindowMs === 'number' ? args.waitForWindowMs : undefined })
    : toolName === 'os_close_app'
      ? await osCloseApp({ processNameOrTitle: String(args.processNameOrTitle ?? ''), force: Boolean(args.force), timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined })
      : toolName === 'os_focus_window'
        ? osFocusWindow({ titleOrProcess: String(args.titleOrProcess ?? '') })
        : osListWindows();
  return {
    toolName, source: 'local_fs', ok: res.ok, status: res.ok ? 'verified' : 'error',
    text: 'wrappedText' in res ? res.wrappedText : JSON.stringify(res),
    error: res.ok ? undefined : ('error' in res ? res.error : undefined),
    verified: Boolean(res.verified), durationMs: Date.now() - started,
  };
}
