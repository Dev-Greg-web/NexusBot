import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppLifecycleManager,
  type OfficeSafetyResult,
  type ProcessController,
  type ProcessSnapshotEntry,
  type WindowInfo,
} from '../../modules/computer-use/appLifecycleManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

class FakeProcessController implements ProcessController {
  processes: ProcessSnapshotEntry[] = [];
  windows: WindowInfo[] = [];
  closedHwnds: number[] = [];
  closedMainPids: number[] = [];
  terminatedPids: Array<{ pid: number; expectedName?: string }> = [];
  exitOnGracefulClose = new Set<number>();
  exitHwndOnClose = new Set<number>();
  officeResponses = new Map<string, OfficeSafetyResult>();
  officeAllowSaveCalls: Array<{ name: string; allowSave: boolean }> = [];

  listProcesses(): ProcessSnapshotEntry[] {
    return this.processes.map((p) => ({ ...p }));
  }
  listWindows(pids?: number[]): WindowInfo[] {
    const filtered = pids && pids.length > 0 ? this.windows.filter((w) => pids.includes(w.pid)) : this.windows;
    return filtered.map((w) => ({ ...w }));
  }
  isProcessAlive(pid: number): boolean {
    return this.processes.some((p) => p.pid === pid);
  }
  sendCloseWindow(hwnd: number): boolean {
    this.closedHwnds.push(hwnd);
    if (this.exitHwndOnClose.has(hwnd)) {
      this.windows = this.windows.filter((w) => w.hwnd !== hwnd);
    }
    return true;
  }
  closeMainWindow(pid: number): boolean {
    this.closedMainPids.push(pid);
    if (this.exitOnGracefulClose.has(pid)) {
      this.processes = this.processes.filter((p) => p.pid !== pid);
      this.windows = this.windows.filter((w) => w.pid !== pid);
    }
    return true;
  }
  terminateProcessById(pid: number, expectedName?: string): boolean {
    this.terminatedPids.push({ pid, expectedName });
    this.processes = this.processes.filter((p) => p.pid !== pid);
    this.windows = this.windows.filter((w) => w.pid !== pid);
    return true;
  }
  checkAndSaveOffice(processName: string, _pid: number, allowSave: boolean): OfficeSafetyResult {
    this.officeAllowSaveCalls.push({ name: processName, allowSave });
    return (
      this.officeResponses.get(processName) ?? {
        hasUnsaved: false,
        savedCount: 0,
        unsavedDetails: [],
      }
    );
  }
  async sleep(_ms: number): Promise<void> {
    // instant in unit tests
  }
}

describe('AppLifecycleManager', () => {
  let fake: FakeProcessController;
  let mgr: AppLifecycleManager;

  beforeEach(() => {
    fake = new FakeProcessController();
    mgr = new AppLifecycleManager(fake);
    if (killSwitch.isStopped()) killSwitch.release();
  });

  it('tracks launched PID/windows/exe and closes gracefully without touching pre-existing apps', async () => {
    // Pre-existing Word open before task
    fake.processes.push({ pid: 100, parentPid: 1, name: 'WINWORD.EXE', executablePath: 'C:\\Office\\WINWORD.EXE', windowHandles: [], windowTitles: [] });
    fake.windows.push({ hwnd: 1001, pid: 100, title: 'ExistingDoc.docx - Word', className: 'OpusApp', visible: true });

    mgr.beginTask('task-a');
    const pre = mgr.snapshotBeforeLaunch('task-a', 'C:\\Windows\\System32\\notepad.exe');

    // Launch Notepad
    fake.processes.push({ pid: 200, parentPid: 1, name: 'notepad.exe', executablePath: 'C:\\Windows\\System32\\notepad.exe', windowHandles: [], windowTitles: [] });
    fake.windows.push({ hwnd: 2001, pid: 200, title: 'Untitled - Notepad', className: 'Notepad', visible: true });
    fake.exitOnGracefulClose.add(200);

    const tracked = mgr.recordLaunchAfter('task-a', pre, 'C:\\Windows\\System32\\notepad.exe', JSON.stringify({ pid: 200 }));
    expect(tracked).not.toBeNull();
    expect(tracked?.pid).toBe(200);
    expect(tracked?.isNewProcess).toBe(true);
    expect(tracked?.windowHandles).toEqual([2001]);

    const report = await mgr.cleanupTaskApps('task-a', 'COMPLETED', { gracefulTimeoutMs: 500 });
    expect(report.apps).toHaveLength(1);
    expect(report.apps[0].status).toBe('closed');
    expect(report.apps[0].verifiedClosed).toBe(true);
    expect(fake.closedMainPids).toContain(200);
    expect(fake.terminatedPids).toHaveLength(0);
    // Pre-existing Word MUST remain untouched
    expect(fake.isProcessAlive(100)).toBe(true);
    expect(fake.closedMainPids).not.toContain(100);
  });

  it('isolates multiple concurrent tasks so Task A cleanup never closes Task B apps', async () => {
    mgr.beginTask('task-a');
    mgr.beginTask('task-b');

    const preA = mgr.snapshotBeforeLaunch('task-a', 'notepad.exe');
    fake.processes.push({ pid: 301, parentPid: 1, name: 'notepad.exe', executablePath: 'notepad.exe', windowHandles: [], windowTitles: [] });
    fake.exitOnGracefulClose.add(301);
    mgr.recordLaunchAfter('task-a', preA, 'notepad.exe', '{"pid": 301}');

    const preB = mgr.snapshotBeforeLaunch('task-b', 'WINWORD.EXE');
    fake.processes.push({ pid: 302, parentPid: 1, name: 'WINWORD.EXE', executablePath: 'WINWORD.EXE', windowHandles: [], windowTitles: [] });
    fake.exitOnGracefulClose.add(302);
    mgr.recordLaunchAfter('task-b', preB, 'WINWORD.EXE', '{"pid": 302}');

    const reportA = await mgr.cleanupTaskApps('task-a', 'COMPLETED', { gracefulTimeoutMs: 500 });
    expect(reportA.apps.map((a) => a.pid)).toEqual([301]);
    expect(fake.isProcessAlive(301)).toBe(false);
    expect(fake.isProcessAlive(302)).toBe(true);
  });

  it('leaves Office app open when unsaved document cannot be saved automatically', async () => {
    mgr.beginTask('task-unsaved');
    const pre = mgr.snapshotBeforeLaunch('task-unsaved', 'WINWORD.EXE');
    fake.processes.push({ pid: 400, parentPid: 1, name: 'WINWORD.EXE', executablePath: 'WINWORD.EXE', windowHandles: [], windowTitles: [] });
    fake.windows.push({ hwnd: 4001, pid: 400, title: 'Document1 - Word', className: 'OpusApp', visible: true });
    mgr.recordLaunchAfter('task-unsaved', pre, 'WINWORD.EXE', '{"pid": 400}');

    fake.officeResponses.set('winword', {
      hasUnsaved: true,
      savedCount: 0,
      unsavedDetails: ['Unsaved: Document1'],
    });

    const report = await mgr.cleanupTaskApps('task-unsaved', 'COMPLETED', { gracefulTimeoutMs: 500 });
    expect(report.apps[0].status).toBe('left_open');
    expect(report.apps[0].verifiedClosed).toBe(false);
    expect(report.apps[0].closeReason).toMatch(/Unsaved/i);
    expect(fake.isProcessAlive(400)).toBe(true);
    expect(fake.terminatedPids).toHaveLength(0);
    expect(fake.officeAllowSaveCalls[0]).toEqual({ name: 'winword', allowSave: true });
  });

  it('does NOT auto-save or force-close unsaved Office document on FAILED/CANCELLED outcome', async () => {
    mgr.beginTask('task-fail');
    const pre = mgr.snapshotBeforeLaunch('task-fail', 'POWERPNT.EXE');
    fake.processes.push({ pid: 410, parentPid: 1, name: 'POWERPNT.EXE', executablePath: 'POWERPNT.EXE', windowHandles: [], windowTitles: [] });
    mgr.recordLaunchAfter('task-fail', pre, 'POWERPNT.EXE', '{"pid": 410}');

    fake.officeResponses.set('powerpnt', {
      hasUnsaved: true,
      savedCount: 0,
      unsavedDetails: ['Unsaved: Presentation1'],
    });

    const report = await mgr.cleanupTaskApps('task-fail', 'FAILED', { gracefulTimeoutMs: 500 });
    expect(report.apps[0].status).toBe('left_open');
    expect(fake.officeAllowSaveCalls[0]).toEqual({ name: 'powerpnt', allowSave: false });
    expect(fake.isProcessAlive(410)).toBe(true);
  });

  it('detects blocking save dialog and refuses to force-kill', async () => {
    mgr.beginTask('task-dlg');
    const pre = mgr.snapshotBeforeLaunch('task-dlg', 'app.exe');
    fake.processes.push({ pid: 500, parentPid: 1, name: 'app.exe', executablePath: 'app.exe', windowHandles: [], windowTitles: [] });
    fake.windows.push({ hwnd: 5001, pid: 500, title: 'My App', className: 'MainWin', visible: true });
    mgr.recordLaunchAfter('task-dlg', pre, 'app.exe', '{"pid": 500}');

    // Simulate dialog appearing on close attempt
    const origClose = fake.closeMainWindow.bind(fake);
    fake.closeMainWindow = (pid: number) => {
      origClose(pid);
      fake.windows.push({ hwnd: 5002, pid: 500, title: 'Czy chcesz zapisać zmiany?', className: '#32770', visible: true });
      return true;
    };

    const report = await mgr.cleanupTaskApps('task-dlg', 'COMPLETED', { gracefulTimeoutMs: 500 });
    expect(report.apps[0].status).toBe('left_open');
    expect(report.apps[0].closeReason).toMatch(/Blocking dialog/i);
    expect(fake.terminatedPids).toHaveLength(0);
    expect(fake.isProcessAlive(500)).toBe(true);
  });

  it('terminates owned child processes and parent PID only after timeout when safe', async () => {
    mgr.beginTask('task-children');
    const pre = mgr.snapshotBeforeLaunch('task-children', 'parent.exe');
    fake.processes.push(
      { pid: 600, parentPid: 1, name: 'parent.exe', executablePath: 'parent.exe', windowHandles: [], windowTitles: [] },
      { pid: 601, parentPid: 600, name: 'child.exe', executablePath: 'child.exe', windowHandles: [], windowTitles: [] },
    );
    mgr.recordLaunchAfter('task-children', pre, 'parent.exe', '{"pid": 600}');

    const report = await mgr.cleanupTaskApps('task-children', 'COMPLETED', { gracefulTimeoutMs: 250 });
    expect(report.apps[0].status).toBe('closed');
    expect(report.apps[0].verifiedClosed).toBe(true);
    // Child terminated before parent
    expect(fake.terminatedPids.map((t) => t.pid)).toEqual([601, 600]);
  });

  it('bypasses cleanup immediately when Emergency Stop is active', async () => {
    mgr.beginTask('task-estop');
    const pre = mgr.snapshotBeforeLaunch('task-estop', 'notepad.exe');
    fake.processes.push({ pid: 700, parentPid: 1, name: 'notepad.exe', executablePath: 'notepad.exe', windowHandles: [], windowTitles: [] });
    mgr.recordLaunchAfter('task-estop', pre, 'notepad.exe', '{"pid": 700}');

    killSwitch.activate('test stop');
    const report = await mgr.cleanupTaskApps('task-estop', 'STOPPED');
    expect(report.skippedDueToEmergencyStop).toBe(true);
    expect(report.apps[0].status).toBe('left_open');
    expect(fake.closedMainPids).toHaveLength(0);
    expect(fake.terminatedPids).toHaveLength(0);
    killSwitch.release();
  });

  it('preserves pre-existing single-instance Office process and only closes newly opened window', async () => {
    fake.processes.push({ pid: 800, parentPid: 1, name: 'WINWORD.EXE', executablePath: 'WINWORD.EXE', windowHandles: [], windowTitles: [] });
    fake.windows.push({ hwnd: 8001, pid: 800, title: 'UserDoc.docx - Word', className: 'OpusApp', visible: true });

    mgr.beginTask('task-single');
    const pre = mgr.snapshotBeforeLaunch('task-single', 'WINWORD.EXE');
    // Same PID opened a new window
    fake.windows.push({ hwnd: 8002, pid: 800, title: 'AgentDoc.docx - Word', className: 'OpusApp', visible: true });
    fake.exitHwndOnClose.add(8002);

    const tracked = mgr.recordLaunchAfter('task-single', pre, 'WINWORD.EXE');
    expect(tracked?.isNewProcess).toBe(false);
    expect(tracked?.windowHandles).toEqual([8002]);

    const report = await mgr.cleanupTaskApps('task-single', 'COMPLETED', { gracefulTimeoutMs: 500 });
    expect(report.apps[0].status).toBe('closed');
    expect(fake.closedHwnds).toEqual([8002]);
    expect(fake.closedHwnds).not.toContain(8001);
    expect(fake.isProcessAlive(800)).toBe(true);
    expect(fake.terminatedPids).toHaveLength(0);
  });
});
