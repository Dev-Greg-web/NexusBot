import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export type TaskTerminalOutcome = 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'STOPPED';

export interface ProcessSnapshotEntry {
  pid: number;
  parentPid: number;
  name: string;
  executablePath: string;
  startedAtMs?: number;
  windowHandles: number[];
  windowTitles: string[];
}

export interface WindowInfo {
  hwnd: number;
  pid: number;
  title: string;
  className: string;
  visible: boolean;
}

export interface OfficeSafetyResult {
  hasUnsaved: boolean;
  savedCount: number;
  unsavedDetails: string[];
  error?: string;
}

export interface ProcessController {
  listProcesses(): ProcessSnapshotEntry[];
  listWindows(pids?: number[]): WindowInfo[];
  isProcessAlive(pid: number): boolean;
  sendCloseWindow(hwnd: number): boolean;
  closeMainWindow(pid: number): boolean;
  terminateProcessById(pid: number, expectedName?: string): boolean;
  checkAndSaveOffice(
    processName: string,
    pid: number,
    allowSave: boolean,
  ): OfficeSafetyResult;
  sleep(ms: number): Promise<void>;
}

export interface LaunchPreSnapshot {
  capturedAtMs: number;
  targetPath: string;
  pids: Set<number>;
  hwnds: Set<number>;
}

export interface TrackedAppRecord {
  id: string;
  taskId: string;
  pid: number;
  childPids: number[];
  executablePath: string;
  processName: string;
  windowHandles: number[];
  windowTitles: string[];
  launchedAt: string;
  launchedAtMs: number;
  status: 'running' | 'closing' | 'closed' | 'left_open' | 'error';
  closeReason?: string;
  isNewProcess: boolean;
  userTakenOver?: boolean;
}

export interface TaskCleanupAppReport {
  id: string;
  pid: number;
  processName: string;
  executablePath: string;
  status: TrackedAppRecord['status'];
  closeReason: string;
  verifiedClosed: boolean;
}

export interface TaskCleanupFileReport {
  path: string;
  exists: boolean;
  sizeBytes?: number;
  detail: string;
}

export interface TaskCleanupReport {
  taskId: string;
  outcome: TaskTerminalOutcome;
  skippedDueToEmergencyStop: boolean;
  verifiedFiles: TaskCleanupFileReport[];
  apps: TaskCleanupAppReport[];
  summary: string;
}

interface TaskLifecycleState {
  taskId: string;
  startedAtMs: number;
  baselinePids: Set<number>;
  baselineHwnds: Set<number>;
  trackedApps: TrackedAppRecord[];
  expectedOutputFiles: Set<string>;
}

const SINGLE_INSTANCE_PROCESS_NAMES = new Set(['winword', 'powerpnt', 'excel', 'outlook', 'msedge', 'chrome']);
const OFFICE_PROCESS_NAMES = new Set(['winword', 'powerpnt', 'excel']);
const BLOCKING_DIALOG_TITLE_PATTERN =
  /(save|don't save|unsaved|zapisz|nie zapisuj|czy chcesz zapisa|confirm|warning|uwaga|ostrze|microsoft word|microsoft powerpoint|microsoft excel|replace|zastąp|discard|odrzuć)/i;
const DIRTY_TITLE_PATTERN = /(^\*\s|\s\*$|\s-\s\*|\*\.\w+$|\(modified\)|\(zmodyfikowano\))/i;

function normalizeProcessName(name: string): string {
  return path.basename(name || '').replace(/\.exe$/i, '').trim().toLowerCase();
}

function parsePidFromOutput(text?: string): number | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { pid?: unknown; processId?: unknown; process_id?: unknown };
    const candidate = parsed?.pid ?? parsed?.processId ?? parsed?.process_id;
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate;
    if (typeof candidate === 'string' && /^\d+$/.test(candidate.trim())) return Number(candidate.trim());
  } catch {
    // Fallback regex extraction
  }
  const m = text.match(/(?:"?pid"?|"?processId"?|"?process_id"?)\s*[:=]\s*(\d{2,8})/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

function collectChildPids(rootPid: number, processes: ProcessSnapshotEntry[], protectedPids: Set<number>): number[] {
  const byParent = new Map<number, number[]>();
  for (const p of processes) {
    if (p.parentPid <= 0 || p.pid === p.parentPid) continue;
    const list = byParent.get(p.parentPid) ?? [];
    list.push(p.pid);
    byParent.set(p.parentPid, list);
  }
  const visited = new Set<number>([rootPid]);
  const children: number[] = [];
  const stack: number[] = [rootPid];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const kids = byParent.get(current) ?? [];
    for (const kid of kids) {
      if (visited.has(kid) || protectedPids.has(kid)) continue;
      visited.add(kid);
      children.push(kid);
      stack.push(kid);
    }
  }
  return children;
}

function runPowerShellJson<T>(script: string, env: Record<string, string> = {}, timeoutMs = 8000): T | null {
  if (process.platform !== 'win32') return null;
  try {
    const raw = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function runPowerShellBool(script: string, env: Record<string, string> = {}, timeoutMs = 6000): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const raw = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
    return /^true$/i.test(raw);
  } catch {
    return false;
  }
}

const WIN32_ENUM_WINDOWS_PS = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public class NexusWinEnum {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public static List<object> List(HashSet<int> filter) {
    var list = new List<object>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint upid;
      GetWindowThreadProcessId(h, out upid);
      int pid = (int)upid;
      if (filter != null && filter.Count > 0 && !filter.Contains(pid)) return true;
      var t = new StringBuilder(512);
      GetWindowText(h, t, t.Capacity);
      var c = new StringBuilder(128);
      GetClassName(h, c, c.Capacity);
      string title = t.ToString();
      string cls = c.ToString();
      if (title.Length == 0 && cls != "#32770") return true;
      list.Add(new { hwnd = h.ToInt64(), pid = pid, title = title, className = cls, visible = true });
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static bool SendClose(long hwnd) {
    return PostMessage(new IntPtr(hwnd), 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
}
"@ -ErrorAction SilentlyContinue
`;

export class WindowsProcessController implements ProcessController {
  listProcesses(): ProcessSnapshotEntry[] {
    if (process.platform !== 'win32') return [];
    const script = `
$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath
$out = @()
foreach ($p in $procs) {
  $out += [PSCustomObject]@{
    pid = [int]$p.ProcessId
    parentPid = [int]$p.ParentProcessId
    name = [string]$p.Name
    executablePath = [string]$p.ExecutablePath
  }
}
ConvertTo-Json -InputObject $out -Compress -Depth 3
`;
    const rows = runPowerShellJson<Array<{ pid: number; parentPid: number; name: string; executablePath: string }>>(
      script,
      {},
      10_000,
    );
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => ({
      pid: Number(r.pid) || 0,
      parentPid: Number(r.parentPid) || 0,
      name: String(r.name || ''),
      executablePath: String(r.executablePath || ''),
      windowHandles: [],
      windowTitles: [],
    })).filter((r) => r.pid > 0);
  }

  listWindows(pids?: number[]): WindowInfo[] {
    if (process.platform !== 'win32') return [];
    const pidFilter = pids && pids.length > 0 ? pids.filter((n) => Number.isInteger(n) && n > 0).join(',') : '';
    const script = `
${WIN32_ENUM_WINDOWS_PS}
$filter = New-Object 'System.Collections.Generic.HashSet[int]'
$rawPids = $env:NEXUS_FILTER_PIDS
if ($rawPids) {
  foreach ($s in ($rawPids -split ',')) {
    $v = 0
    if ([int]::TryParse($s.Trim(), [ref]$v)) { [void]$filter.Add($v) }
  }
}
$items = [NexusWinEnum]::List($filter)
if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $items -Compress -Depth 3 }
`;
    const rows = runPowerShellJson<WindowInfo[]>(script, { NEXUS_FILTER_PIDS: pidFilter }, 8000);
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((w) => w && typeof w.hwnd === 'number' && typeof w.pid === 'number')
      .map((w) => ({
        hwnd: Number(w.hwnd),
        pid: Number(w.pid),
        title: String(w.title || ''),
        className: String(w.className || ''),
        visible: Boolean(w.visible),
      }));
  }

  isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    if (process.platform !== 'win32') {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    }
    const script = `
$p = Get-Process -Id ([int]$env:NEXUS_TARGET_PID) -ErrorAction SilentlyContinue
if ($p -and -not $p.HasExited) { 'true' } else { 'false' }
`;
    return runPowerShellBool(script, { NEXUS_TARGET_PID: String(pid) }, 4000);
  }

  sendCloseWindow(hwnd: number): boolean {
    if (process.platform !== 'win32' || !Number.isFinite(hwnd) || hwnd <= 0) return false;
    const script = `
${WIN32_ENUM_WINDOWS_PS}
if ([NexusWinEnum]::SendClose([int64]$env:NEXUS_HWND)) { 'true' } else { 'false' }
`;
    return runPowerShellBool(script, { NEXUS_HWND: String(Math.trunc(hwnd)) }, 5000);
  }

  closeMainWindow(pid: number): boolean {
    if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return false;
    const script = `
$p = Get-Process -Id ([int]$env:NEXUS_TARGET_PID) -ErrorAction SilentlyContinue
if (-not $p) { 'false'; exit 0 }
if ($p.CloseMainWindow()) { 'true' } else { 'false' }
`;
    return runPowerShellBool(script, { NEXUS_TARGET_PID: String(pid) }, 5000);
  }

  terminateProcessById(pid: number, expectedName?: string): boolean {
    if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return false;
    const script = `
$targetPid = [int]$env:NEXUS_TARGET_PID
$expected = ($env:NEXUS_EXPECTED_NAME + '').Trim().ToLower()
$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
if (-not $p) { 'true'; exit 0 }
if ($expected -and $p.ProcessName.ToLower() -ne $expected) { 'false'; exit 0 }
Stop-Process -Id $targetPid -Force -ErrorAction Stop
'true'
`;
    return runPowerShellBool(
      script,
      {
        NEXUS_TARGET_PID: String(pid),
        NEXUS_EXPECTED_NAME: expectedName ? normalizeProcessName(expectedName) : '',
      },
      6000,
    );
  }

  checkAndSaveOffice(processName: string, _pid: number, allowSave: boolean): OfficeSafetyResult {
    if (process.platform !== 'win32') {
      return { hasUnsaved: false, savedCount: 0, unsavedDetails: [] };
    }
    const norm = normalizeProcessName(processName);
    const progId =
      norm === 'winword'
        ? 'Word.Application'
        : norm === 'powerpnt'
          ? 'PowerPoint.Application'
          : norm === 'excel'
            ? 'Excel.Application'
            : '';
    if (!progId) return { hasUnsaved: false, savedCount: 0, unsavedDetails: [] };

    const script = `
$progId = $env:NEXUS_OFFICE_PROGID
$allowSave = ($env:NEXUS_ALLOW_SAVE -eq '1')
$result = [PSCustomObject]@{ hasUnsaved = $false; savedCount = 0; unsavedDetails = @(); error = '' }
try {
  $app = [System.Runtime.InteropServices.Marshal]::GetActiveObject($progId)
} catch {
  ConvertTo-Json -InputObject $result -Compress
  exit 0
}
try {
  $items = @()
  if ($progId -eq 'Word.Application') {
    foreach ($d in $app.Documents) { $items += $d }
  } elseif ($progId -eq 'PowerPoint.Application') {
    foreach ($p in $app.Presentations) { $items += $p }
  } elseif ($progId -eq 'Excel.Application') {
    foreach ($w in $app.Workbooks) { $items += $w }
  }
  foreach ($it in $items) {
    $saved = $true
    try { $saved = [bool]$it.Saved } catch { $saved = $true }
    if (-not $saved) {
      $full = ''
      $itemPath = ''
      $name = ''
      try { $name = [string]$it.Name } catch {}
      try { $full = [string]$it.FullName } catch {}
      try { $itemPath = [string]$it.Path } catch {}
      if ($allowSave -and $itemPath -and $full -and (Test-Path -LiteralPath $full)) {
        try {
          $it.Save()
          $result.savedCount = [int]$result.savedCount + 1
        } catch {
          $result.hasUnsaved = $true
          $result.unsavedDetails += ("Save failed: " + $name)
        }
      } else {
        $result.hasUnsaved = $true
        $result.unsavedDetails += ("Unsaved: " + $name)
      }
    }
  }
} catch {
  $result.error = $_.Exception.Message
}
ConvertTo-Json -InputObject $result -Compress -Depth 3
`;
    const res = runPowerShellJson<OfficeSafetyResult>(
      script,
      { NEXUS_OFFICE_PROGID: progId, NEXUS_ALLOW_SAVE: allowSave ? '1' : '0' },
      8000,
    );
    if (!res) {
      return { hasUnsaved: false, savedCount: 0, unsavedDetails: [], error: 'Office COM inspection unavailable' };
    }
    return {
      hasUnsaved: Boolean(res.hasUnsaved),
      savedCount: Number(res.savedCount) || 0,
      unsavedDetails: Array.isArray(res.unsavedDetails) ? res.unsavedDetails.map(String) : [],
      error: res.error ? String(res.error) : undefined,
    };
  }

  async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export class AppLifecycleManager {
  private tasks = new Map<string, TaskLifecycleState>();
  private controller: ProcessController;

  constructor(controller?: ProcessController) {
    this.controller = controller ?? new WindowsProcessController();
  }

  setControllerForTesting(controller: ProcessController): void {
    this.controller = controller;
  }

  private static readonly MAX_TRACKED_TASKS = 200;
  private static readonly TASK_TTL_MS = 6 * 60 * 60_000;

  resetForTesting(): void {
    this.tasks.clear();
  }

  releaseTask(taskId: string): boolean {
    return this.tasks.delete(taskId);
  }

  clearAllTasks(): void {
    this.tasks.clear();
  }

  getTrackedTaskCount(): number {
    return this.tasks.size;
  }

  private pruneTasks(now = Date.now()): void {
    for (const [id, st] of this.tasks) {
      if (now - st.startedAtMs > AppLifecycleManager.TASK_TTL_MS) {
        this.tasks.delete(id);
      }
    }
    while (this.tasks.size >= AppLifecycleManager.MAX_TRACKED_TASKS) {
      const oldest = this.tasks.keys().next().value;
      if (oldest === undefined) break;
      this.tasks.delete(oldest);
    }
  }

  beginTask(taskId: string): void {
    if (!taskId || this.tasks.has(taskId)) return;
    this.pruneTasks();
    const procs = this.safeListProcesses();
    const wins = this.safeListWindows();
    this.tasks.set(taskId, {
      taskId,
      startedAtMs: Date.now(),
      baselinePids: new Set(procs.map((p) => p.pid)),
      baselineHwnds: new Set(wins.map((w) => w.hwnd)),
      trackedApps: [],
      expectedOutputFiles: new Set(),
    });
  }

  private ensureTask(taskId: string): TaskLifecycleState {
    let state = this.tasks.get(taskId);
    if (!state) {
      this.beginTask(taskId);
      state = this.tasks.get(taskId)!;
    }
    return state;
  }

  private getPidsOwnedByOtherTasks(taskId: string): Set<number> {
    const owned = new Set<number>();
    for (const [id, state] of this.tasks.entries()) {
      if (id === taskId) continue;
      for (const app of state.trackedApps) {
        if (app.status !== 'closed') {
          if (app.isNewProcess) owned.add(app.pid);
          for (const cpid of app.childPids) owned.add(cpid);
        }
      }
    }
    return owned;
  }

  private safeListProcesses(): ProcessSnapshotEntry[] {
    try {
      return this.controller.listProcesses();
    } catch {
      return [];
    }
  }

  private safeListWindows(pids?: number[]): WindowInfo[] {
    try {
      return this.controller.listWindows(pids);
    } catch {
      return [];
    }
  }

  snapshotBeforeLaunch(taskId: string, targetPath = ''): LaunchPreSnapshot {
    this.ensureTask(taskId);
    const procs = this.safeListProcesses();
    const wins = this.safeListWindows();
    return {
      capturedAtMs: Date.now(),
      targetPath,
      pids: new Set(procs.map((p) => p.pid)),
      hwnds: new Set(wins.map((w) => w.hwnd)),
    };
  }

  recordLaunchAfter(
    taskId: string,
    preSnapshot: LaunchPreSnapshot,
    targetPath: string,
    toolOutputText?: string,
  ): TrackedAppRecord | null {
    const state = this.ensureTask(taskId);
    const procs = this.safeListProcesses();
    const wins = this.safeListWindows();
    const otherTaskPids = this.getPidsOwnedByOtherTasks(taskId);
    const targetNorm = normalizeProcessName(targetPath || preSnapshot.targetPath);
    const explicitPid = parsePidFromOutput(toolOutputText);

    const winsByPid = new Map<number, WindowInfo[]>();
    for (const w of wins) {
      const list = winsByPid.get(w.pid) ?? [];
      list.push(w);
      winsByPid.set(w.pid, list);
    }

    // 1. Prefer explicit PID returned by desk-mcp if it is genuinely new and not owned by another task
    let chosen: ProcessSnapshotEntry | undefined;
    if (explicitPid && !preSnapshot.pids.has(explicitPid) && !state.baselinePids.has(explicitPid) && !otherTaskPids.has(explicitPid)) {
      chosen = procs.find((p) => p.pid === explicitPid) ?? {
        pid: explicitPid,
        parentPid: 0,
        name: targetNorm ? `${targetNorm}.exe` : 'unknown.exe',
        executablePath: targetPath,
        windowHandles: [],
        windowTitles: [],
      };
    }

    // 2. Diff newly created processes matching target executable name
    if (!chosen) {
      const newProcs = procs.filter(
        (p) => !preSnapshot.pids.has(p.pid) && !state.baselinePids.has(p.pid) && !otherTaskPids.has(p.pid),
      );
      if (targetNorm) {
        chosen = newProcs.find((p) => normalizeProcessName(p.name) === targetNorm || normalizeProcessName(p.executablePath) === targetNorm);
      }
      if (!chosen && newProcs.length === 1) {
        chosen = newProcs[0];
      } else if (!chosen && targetNorm) {
        // Fallback: any newly spawned GUI process with a new visible window
        const withNewWindow = newProcs.find((p) => (winsByPid.get(p.pid) ?? []).some((w) => !preSnapshot.hwnds.has(w.hwnd)));
        if (withNewWindow) chosen = withNewWindow;
      }
    }

    if (chosen) {
      const existing = state.trackedApps.find((a) => a.pid === chosen!.pid && a.isNewProcess);
      if (existing) return existing;

      const protectedPids = new Set<number>([...state.baselinePids, ...otherTaskPids]);
      const childPids = collectChildPids(chosen.pid, procs, protectedPids);
      const ownedWins = (winsByPid.get(chosen.pid) ?? []).filter((w) => !state.baselineHwnds.has(w.hwnd));
      const now = Date.now();
      const record: TrackedAppRecord = {
        id: `app-${randomUUID().slice(0, 8)}`,
        taskId,
        pid: chosen.pid,
        childPids,
        executablePath: chosen.executablePath || targetPath,
        processName: chosen.name || (targetNorm ? `${targetNorm}.exe` : 'unknown.exe'),
        windowHandles: ownedWins.map((w) => w.hwnd),
        windowTitles: ownedWins.map((w) => w.title).filter(Boolean),
        launchedAt: new Date(now).toISOString(),
        launchedAtMs: now,
        status: 'running',
        isNewProcess: true,
      };
      state.trackedApps.push(record);
      return record;
    }

    // 3. Single-instance apps (e.g., Word/PowerPoint already open before task):
    // Track ONLY the newly opened window handles with isNewProcess: false so the pre-existing PID is NEVER killed!
    if (targetNorm && SINGLE_INSTANCE_PROCESS_NAMES.has(targetNorm)) {
      const newWindows = wins.filter((w) => {
        if (preSnapshot.hwnds.has(w.hwnd) || state.baselineHwnds.has(w.hwnd)) return false;
        const owner = procs.find((p) => p.pid === w.pid);
        return owner && normalizeProcessName(owner.name) === targetNorm;
      });
      if (newWindows.length > 0) {
        const ownerPid = newWindows[0].pid;
        const ownerProc = procs.find((p) => p.pid === ownerPid);
        const now = Date.now();
        const record: TrackedAppRecord = {
          id: `app-${randomUUID().slice(0, 8)}`,
          taskId,
          pid: ownerPid,
          childPids: [],
          executablePath: ownerProc?.executablePath || targetPath,
          processName: ownerProc?.name || `${targetNorm}.exe`,
          windowHandles: newWindows.map((w) => w.hwnd),
          windowTitles: newWindows.map((w) => w.title).filter(Boolean),
          launchedAt: new Date(now).toISOString(),
          launchedAtMs: now,
          status: 'running',
          isNewProcess: false,
        };
        state.trackedApps.push(record);
        return record;
      }
    }

    return null;
  }

  registerProgrammaticApp(
    taskId: string,
    info: {
      pid: number;
      executablePath: string;
      processName: string;
      windowHandles?: number[];
      windowTitles?: string[];
      isNewProcess?: boolean;
    },
  ): TrackedAppRecord | null {
    if (!Number.isInteger(info.pid) || info.pid <= 0) return null;
    const state = this.ensureTask(taskId);
    const otherTaskPids = this.getPidsOwnedByOtherTasks(taskId);
    const isPreExisting = state.baselinePids.has(info.pid) || otherTaskPids.has(info.pid);
    const isNewProcess = isPreExisting ? false : (info.isNewProcess ?? true);
    if (isPreExisting && (!info.windowHandles || info.windowHandles.length === 0)) {
      return null;
    }
    const existing = state.trackedApps.find((a) => a.pid === info.pid && a.isNewProcess === isNewProcess);
    if (existing) {
      if (info.windowHandles) {
        for (const h of info.windowHandles) {
          if (!existing.windowHandles.includes(h)) existing.windowHandles.push(h);
        }
      }
      return existing;
    }
    const now = Date.now();
    const record: TrackedAppRecord = {
      id: `app-${randomUUID().slice(0, 8)}`,
      taskId,
      pid: info.pid,
      childPids: [],
      executablePath: info.executablePath,
      processName: info.processName,
      windowHandles: info.windowHandles ? [...info.windowHandles] : [],
      windowTitles: info.windowTitles ? [...info.windowTitles] : [],
      launchedAt: new Date(now).toISOString(),
      launchedAtMs: now,
      status: 'running',
      isNewProcess,
    };
    state.trackedApps.push(record);
    return record;
  }

  registerExpectedOutputFile(taskId: string, filePath: string): void {
    if (!taskId || !filePath?.trim()) return;
    const state = this.ensureTask(taskId);
    state.expectedOutputFiles.add(filePath.trim());
  }

  markProcessTakenOverByUser(pid: number, reason = 'Process taken over by user — preserved.'): number {
    let marked = 0;
    for (const state of this.tasks.values()) {
      for (const app of state.trackedApps) {
        if (app.pid === pid || app.childPids.includes(pid)) {
          app.userTakenOver = true;
          app.closeReason = reason;
          marked += 1;
        }
      }
    }
    return marked;
  }

  getTrackedApps(taskId: string): TrackedAppRecord[] {
    const state = this.tasks.get(taskId);
    return state ? state.trackedApps.map((a) => ({ ...a, childPids: [...a.childPids], windowHandles: [...a.windowHandles], windowTitles: [...a.windowTitles] })) : [];
  }

  getAllActiveTrackedApps(): TrackedAppRecord[] {
    const all: TrackedAppRecord[] = [];
    for (const state of this.tasks.values()) {
      for (const a of state.trackedApps) {
        all.push({ ...a, childPids: [...a.childPids], windowHandles: [...a.windowHandles], windowTitles: [...a.windowTitles] });
      }
    }
    return all;
  }

  private detectBlockingDialog(windows: WindowInfo[]): WindowInfo | null {
    for (const w of windows) {
      if (!w.visible) continue;
      if (w.className === '#32770') return w;
      if (BLOCKING_DIALOG_TITLE_PATTERN.test(w.title) && w.title.length > 0 && w.title.length < 120) {
        // Ignore main Office document windows like "Document1 - Microsoft Word"
        if (/\s-\s(Microsoft\s+)?(Word|PowerPoint|Excel)$/i.test(w.title)) continue;
        return w;
      }
    }
    return null;
  }

  async cleanupTaskApps(
    taskId: string,
    outcome: TaskTerminalOutcome,
    opts?: { gracefulTimeoutMs?: number; allowForceAfterTimeout?: boolean },
  ): Promise<TaskCleanupReport> {
    const state = this.tasks.get(taskId);
    const verifiedFiles: TaskCleanupFileReport[] = [];

    if (!state) {
      return {
        taskId,
        outcome,
        skippedDueToEmergencyStop: outcome === 'STOPPED' || killSwitch.isStopped(),
        verifiedFiles,
        apps: [],
        summary: 'No tracked applications for this task.',
      };
    }

    // Emergency Stop invariant: NEVER block Emergency Stop with cleanup
    if (outcome === 'STOPPED' || killSwitch.isStopped()) {
      const skippedApps: TaskCleanupAppReport[] = state.trackedApps.map((app) => {
        app.status = 'left_open';
        app.closeReason = 'Emergency Stop active — cleanup bypassed to avoid blocking stop or losing data';
        return {
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        };
      });
      this.tasks.delete(taskId);
      return {
        taskId,
        outcome: 'STOPPED',
        skippedDueToEmergencyStop: true,
        verifiedFiles,
        apps: skippedApps,
        summary: skippedApps.length
          ? `Emergency Stop active: bypassed cleanup for ${skippedApps.length} tracked app(s).`
          : 'Emergency Stop active: no tracked apps to clean up.',
      };
    }

    // Verify registered output files exist before closing apps
    for (const filePath of state.expectedOutputFiles) {
      if (existsSync(filePath)) {
        try {
          const st = statSync(filePath);
          verifiedFiles.push({
            path: filePath,
            exists: st.isFile() && st.size > 0,
            sizeBytes: st.size,
            detail: st.isFile() && st.size > 0 ? `Verified (${st.size} bytes)` : 'File exists but is empty',
          });
        } catch (err) {
          verifiedFiles.push({
            path: filePath,
            exists: false,
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        verifiedFiles.push({
          path: filePath,
          exists: false,
          detail: 'Expected output file not found on disk',
        });
      }
    }

    const otherTaskPids = this.getPidsOwnedByOtherTasks(taskId);
    const protectedPids = new Set<number>([...state.baselinePids, ...otherTaskPids]);
    const gracefulTimeoutMs = opts?.gracefulTimeoutMs ?? 4000;
    const allowForce = opts?.allowForceAfterTimeout !== false;
    const appReports: TaskCleanupAppReport[] = [];

    for (const app of state.trackedApps) {
      if (killSwitch.isStopped()) {
        app.status = 'left_open';
        app.closeReason = 'Emergency Stop triggered during cleanup — halted immediately';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      // Guard: never close a process that the user explicitly took over
      if (app.userTakenOver) {
        app.status = 'left_open';
        app.closeReason = app.closeReason || 'Process taken over by user — preserved.';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      // Case A: Pre-existing single-instance process — ONLY close owned new window handles
      if (!app.isNewProcess) {
        const ownedHwnds = app.windowHandles.filter((h) => !state.baselineHwnds.has(h));
        if (ownedHwnds.length === 0) {
          app.status = 'left_open';
          app.closeReason = 'Pre-existing process preserved; no task-owned window handle recorded';
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: false,
          });
          continue;
        }
        const liveWins = this.safeListWindows([app.pid]).filter((w) => ownedHwnds.includes(w.hwnd));
        if (liveWins.length === 0) {
          app.status = 'closed';
          app.closeReason = 'Task-owned window(s) already closed; pre-existing process preserved';
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: true,
          });
          continue;
        }
        const hasDirtyTitle = liveWins.some((w) => DIRTY_TITLE_PATTERN.test(w.title));
        if (hasDirtyTitle) {
          app.status = 'left_open';
          app.closeReason = 'Task-owned window appears to have unsaved changes; pre-existing process preserved';
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: false,
          });
          continue;
        }
        app.status = 'closing';
        for (const w of liveWins) this.controller.sendCloseWindow(w.hwnd);
        const deadline = Date.now() + gracefulTimeoutMs;
        let remaining = liveWins;
        while (Date.now() < deadline && !killSwitch.isStopped()) {
          await this.controller.sleep(250);
          remaining = this.safeListWindows([app.pid]).filter((w) => ownedHwnds.includes(w.hwnd));
          if (remaining.length === 0) break;
        }
        if (remaining.length === 0) {
          app.status = 'closed';
          app.closeReason = 'Closed task-owned window(s) gracefully; pre-existing process preserved';
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: true,
          });
        } else {
          app.status = 'left_open';
          app.closeReason = 'Task-owned window did not close gracefully; pre-existing process was NOT terminated';
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: false,
          });
        }
        continue;
      }

      // Guard: never touch protected PIDs
      if (protectedPids.has(app.pid)) {
        app.status = 'left_open';
        app.closeReason = 'Protected PID (pre-existing or owned by another active task)';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      // Refresh live children & windows
      const liveProcs = this.safeListProcesses();
      const dynamicChildren = collectChildPids(app.pid, liveProcs, protectedPids);
      const allOwnedChildPids = [...new Set([...app.childPids.filter((id) => !protectedPids.has(id)), ...dynamicChildren])];
      app.childPids = allOwnedChildPids;

      const alive = this.controller.isProcessAlive(app.pid);
      if (!alive) {
        // Still clean up any orphaned owned children
        for (const cpid of allOwnedChildPids) {
          if (!protectedPids.has(cpid) && this.controller.isProcessAlive(cpid)) {
            this.controller.closeMainWindow(cpid);
          }
        }
        app.status = 'closed';
        app.closeReason = 'Process already exited before cleanup';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: true,
        });
        continue;
      }

      // Check Office unsaved documents & dirty title indicators
      const normName = normalizeProcessName(app.processName);
      const ownedWindows = this.safeListWindows([app.pid, ...allOwnedChildPids]);
      let unsavedRisk = ownedWindows.some((w) => DIRTY_TITLE_PATTERN.test(w.title));

      if (OFFICE_PROCESS_NAMES.has(normName)) {
        const allowSave = outcome === 'COMPLETED';
        const officeCheck = this.controller.checkAndSaveOffice(normName, app.pid, allowSave);
        if (officeCheck.hasUnsaved) {
          unsavedRisk = true;
          app.status = 'left_open';
          app.closeReason =
            outcome === 'COMPLETED'
              ? `Unsaved document could not be safely saved automatically (${officeCheck.unsavedDetails.join(', ')})`
              : `Left open to prevent losing unsaved changes after task ${outcome} (${officeCheck.unsavedDetails.join(', ')})`;
          appReports.push({
            id: app.id,
            pid: app.pid,
            processName: app.processName,
            executablePath: app.executablePath,
            status: app.status,
            closeReason: app.closeReason,
            verifiedClosed: false,
          });
          continue;
        }
      } else if (unsavedRisk) {
        app.status = 'left_open';
        app.closeReason = 'Unsaved document indicator detected in window title; left open to prevent data loss';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      // Graceful close first
      app.status = 'closing';
      const sentMainClose = this.controller.closeMainWindow(app.pid);
      if (!sentMainClose) {
        const candidateHwnds = ownedWindows.length > 0 ? ownedWindows.map((w) => w.hwnd) : app.windowHandles;
        for (const hwnd of candidateHwnds) {
          this.controller.sendCloseWindow(hwnd);
        }
      }

      let blockingDialog: WindowInfo | null = null;
      const deadline = Date.now() + gracefulTimeoutMs;
      let stillAlive = this.controller.isProcessAlive(app.pid);
      while (stillAlive && Date.now() < deadline) {
        if (killSwitch.isStopped()) break;
        await this.controller.sleep(250);
        stillAlive = this.controller.isProcessAlive(app.pid);
        if (stillAlive) {
          const currentWins = this.safeListWindows([app.pid, ...allOwnedChildPids]);
          blockingDialog = this.detectBlockingDialog(currentWins);
          if (blockingDialog) break;
        }
      }

      if (!stillAlive) {
        // Confirm owned children are also gone
        for (const cpid of allOwnedChildPids) {
          if (!protectedPids.has(cpid) && this.controller.isProcessAlive(cpid)) {
            this.controller.closeMainWindow(cpid);
          }
        }
        app.status = 'closed';
        app.closeReason = 'Closed gracefully';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: true,
        });
        continue;
      }

      if (killSwitch.isStopped()) {
        app.status = 'left_open';
        app.closeReason = 'Emergency Stop triggered during graceful close wait';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      if (blockingDialog) {
        app.status = 'left_open';
        app.closeReason = `Blocking dialog detected (possible unsaved work): ${blockingDialog.title || blockingDialog.className}`;
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      // Controlled forced close (ONLY owned PID + children, never taskkill /IM /F, never when unsaved/dialog detected)
      if (!allowForce || unsavedRisk || protectedPids.has(app.pid)) {
        app.status = 'left_open';
        app.closeReason = 'Did not exit within graceful timeout; force close disabled or unsafe';
        appReports.push({
          id: app.id,
          pid: app.pid,
          processName: app.processName,
          executablePath: app.executablePath,
          status: app.status,
          closeReason: app.closeReason,
          verifiedClosed: false,
        });
        continue;
      }

      for (const cpid of [...allOwnedChildPids].reverse()) {
        if (!protectedPids.has(cpid) && this.controller.isProcessAlive(cpid)) {
          this.controller.terminateProcessById(cpid);
        }
      }
      this.controller.terminateProcessById(app.pid, app.processName);
      await this.controller.sleep(200);
      const gone = !this.controller.isProcessAlive(app.pid);
      app.status = gone ? 'closed' : 'error';
      app.closeReason = gone
        ? 'Force-closed by owned PID after graceful timeout (no unsaved work or dialog detected)'
        : 'Process remained alive after controlled PID termination attempt';
      appReports.push({
        id: app.id,
        pid: app.pid,
        processName: app.processName,
        executablePath: app.executablePath,
        status: app.status,
        closeReason: app.closeReason,
        verifiedClosed: gone,
      });
    }

    this.tasks.delete(taskId);
    const closedCount = appReports.filter((a) => a.status === 'closed').length;
    const leftOpenCount = appReports.filter((a) => a.status === 'left_open').length;
    const errorCount = appReports.filter((a) => a.status === 'error').length;
    const summary =
      appReports.length === 0
        ? 'No task-launched applications to close.'
        : `Cleanup complete (${outcome}): ${closedCount} closed, ${leftOpenCount} left open, ${errorCount} error(s).`;

    return {
      taskId,
      outcome,
      skippedDueToEmergencyStop: false,
      verifiedFiles,
      apps: appReports,
      summary,
    };
  }
}

export const appLifecycleManager = new AppLifecycleManager();
