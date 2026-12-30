import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AppLifecycleManager,
  type ProcessController,
  type ProcessSnapshotEntry,
  type WindowInfo,
} from '../../modules/computer-use/appLifecycleManager.ts';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { executeLocalFsTool } from '../../modules/computer-use/localFileService.ts';
import { OperationLifecycleTracker } from '../../modules/computer-use/operationLifecycle.ts';

class MockProcController implements ProcessController {
  processes: ProcessSnapshotEntry[] = [];
  windows: WindowInfo[] = [];
  closedMain: number[] = [];
  terminated: number[] = [];
  exitOnClose = new Set<number>();
  failTerminate = new Set<number>();

  listProcesses() { return this.processes.map((p) => ({ ...p })); }
  listWindows(pids?: number[]) { return (pids?.length ? this.windows.filter((w) => pids.includes(w.pid)) : this.windows).map((w) => ({ ...w })); }
  isProcessAlive(pid: number) { return this.processes.some((p) => p.pid === pid); }
  sendCloseWindow() { return true; }
  closeMainWindow(pid: number) {
    this.closedMain.push(pid);
    if (this.exitOnClose.has(pid)) {
      this.processes = this.processes.filter((p) => p.pid !== pid);
      this.windows = this.windows.filter((w) => w.pid !== pid);
    }
    return true;
  }
  terminateProcessById(pid: number) {
    this.terminated.push(pid);
    if (this.failTerminate.has(pid)) return false;
    this.processes = this.processes.filter((p) => p.pid !== pid);
    return true;
  }
  checkAndSaveOffice() { return { hasUnsaved: false, savedCount: 0, unsavedDetails: [] }; }
  async sleep() {}
}

describe('Desk-MCP execution lifecycle, cancellation & resource management', () => {
  let tracker: OperationLifecycleTracker;
  let tempDir: string;

  beforeEach(() => {
    tracker = new OperationLifecycleTracker();
    killSwitch.release();
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-lifecycle-'));
  });

  afterEach(() => {
    killSwitch.release();
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('tracks CREATED -> VALIDATED -> DISPATCHED -> RUNNING -> SUCCEEDED and refuses unverified SUCCEEDED', () => {
    const op = tracker.create({ taskId: 't1', toolName: 'computer_click', args: { x: 10, y: 20 }, mutating: true });
    expect(op.state).toBe('CREATED');
    expect(tracker.markValidated(op.operationId).state).toBe('VALIDATED');
    const dispatched = tracker.markDispatched(op.operationId);
    expect(dispatched.state).toBe('DISPATCHED');
    expect(dispatched.verified).toBe(false);
    expect(tracker.markRunning(op.operationId).state).toBe('RUNNING');

    // Unverified completion MUST become UNKNOWN, never SUCCEEDED
    const unverified = tracker.markSucceeded(op.operationId, { verified: false });
    expect(unverified.state).toBe('UNKNOWN');

    // Confirmed completion succeeds cleanly
    const op2 = tracker.create({ taskId: 't2', toolName: 'computer_click', args: { x: 10, y: 20 }, mutating: true });
    tracker.markValidated(op2.operationId);
    tracker.markDispatched(op2.operationId);
    tracker.markRunning(op2.operationId);
    const ok = tracker.markSucceeded(op2.operationId, { verified: true, evidence: 'button toggled' });
    expect(ok.state).toBe('SUCCEEDED');
    expect(ok.transitions).toEqual(['CREATED', 'VALIDATED', 'DISPATCHED', 'RUNNING', 'SUCCEEDED']);
  });

  it('blocks double dispatch and blocks blind retry of UNKNOWN operations until confirmed', () => {
    const first = tracker.create({ taskId: 't-dup', toolName: 'fs_write_file', args: { path: 'a.txt', content: 'x' }, mutating: true });
    tracker.markValidated(first.operationId);
    tracker.markDispatched(first.operationId);
    tracker.markRunning(first.operationId);

    const dup = tracker.create({ taskId: 't-dup', toolName: 'fs_write_file', args: { path: 'a.txt', content: 'x' }, mutating: true });
    expect(() => tracker.markValidated(dup.operationId)).toThrow('DUPLICATE_DISPATCH');

    // Transition first to UNKNOWN -> retry must stay blocked
    tracker.markUnknown(first.operationId, 'Desk-MCP disconnected mid-write');
    const retryBeforeCheck = tracker.create({ taskId: 't-dup', toolName: 'fs_write_file', args: { path: 'a.txt', content: 'x' }, mutating: true });
    expect(() => tracker.markValidated(retryBeforeCheck.operationId)).toThrow('UNKNOWN_OUTCOME_RETRY_BLOCKED');

    // Confirm real effect as FAILED -> retry is now allowed
    tracker.confirmUnknownOutcome(first.operationId, 'FAILED', 'File not created');
    const retryAfterCheck = tracker.create({ taskId: 't-dup', toolName: 'fs_write_file', args: { path: 'a.txt', content: 'x' }, mutating: true });
    expect(tracker.markValidated(retryAfterCheck.operationId).state).toBe('VALIDATED');
  });

  it('handles FAILED (with partial), cancellation during RUNNING, and Emergency Stop priority', () => {
    const partialOp = tracker.create({ taskId: 't-fail', toolName: 'presentation_create', args: { p: 'x' }, mutating: true });
    tracker.markValidated(partialOp.operationId);
    tracker.markDispatched(partialOp.operationId);
    tracker.markRunning(partialOp.operationId);
    const failed = tracker.markFailed(partialOp.operationId, 'partial render error', { partial: true });
    expect(failed).toMatchObject({ state: 'FAILED', partial: true, verified: false });

    const running = tracker.create({ taskId: 't-cancel', toolName: 'computer_type', args: { text: 'abc' }, mutating: true });
    const pending = tracker.create({ taskId: 't-cancel', toolName: 'computer_click', args: { x: 1, y: 1 }, mutating: true });
    tracker.markValidated(running.operationId);
    tracker.markDispatched(running.operationId);
    tracker.markRunning(running.operationId);
    tracker.markValidated(pending.operationId);

    const cancelledPending = tracker.cancelTaskPending('t-cancel', 'user cancelled');
    expect(cancelledPending).toBe(1);
    expect(tracker.get(pending.operationId)?.state).toBe('CANCELLED');
    expect(tracker.markCancelled(running.operationId, 'abort while running', { uncertainSideEffect: true }).state).toBe('UNKNOWN');

    killSwitch.activate('stop now');
    const blocked = tracker.create({ taskId: 't-stop', toolName: 'computer_click', args: { x: 2, y: 2 }, mutating: true });
    expect(() => tracker.markValidated(blocked.operationId)).toThrow('EMERGENCY_STOP_ACTIVE');
    expect(tracker.get(blocked.operationId)?.state).toBe('CANCELLED');
  });

  it('manages PowerPoint opened by NEXUS vs user-owned vs user-taken-over and reports failed close honestly', async () => {
    const proc = new MockProcController();
    const mgr = new AppLifecycleManager(proc);
    // User-owned PowerPoint already open
    proc.processes.push({ pid: 10, parentPid: 1, name: 'POWERPNT.EXE', executablePath: 'POWERPNT.EXE', windowHandles: [], windowTitles: [] });
    mgr.beginTask('t-ppt');

    // NEXUS opens its own PowerPoint PID 20 (closes gracefully)
    const pre1 = mgr.snapshotBeforeLaunch('t-ppt', 'POWERPNT.EXE');
    proc.processes.push({ pid: 20, parentPid: 1, name: 'POWERPNT.EXE', executablePath: 'POWERPNT.EXE', windowHandles: [], windowTitles: [] });
    proc.exitOnClose.add(20);
    mgr.recordLaunchAfter('t-ppt', pre1, 'POWERPNT.EXE', '{"pid":20}');

    // NEXUS opens PID 30, then user takes it over -> MUST NOT be closed
    const pre2 = mgr.snapshotBeforeLaunch('t-ppt', 'POWERPNT.EXE');
    proc.processes.push({ pid: 30, parentPid: 1, name: 'POWERPNT.EXE', executablePath: 'POWERPNT.EXE', windowHandles: [], windowTitles: [] });
    mgr.recordLaunchAfter('t-ppt', pre2, 'POWERPNT.EXE', '{"pid":30}');
    expect(mgr.markProcessTakenOverByUser(30)).toBe(1);

    // NEXUS opens PID 40, close + terminate fail -> MUST report verifiedClosed: false
    const pre3 = mgr.snapshotBeforeLaunch('t-ppt', 'notepad.exe');
    proc.processes.push({ pid: 40, parentPid: 1, name: 'notepad.exe', executablePath: 'notepad.exe', windowHandles: [], windowTitles: [] });
    proc.failTerminate.add(40);
    mgr.recordLaunchAfter('t-ppt', pre3, 'notepad.exe', '{"pid":40}');

    const report = await mgr.cleanupTaskApps('t-ppt', 'COMPLETED', { gracefulTimeoutMs: 50 });
    expect(proc.isProcessAlive(10)).toBe(true);
    expect(proc.isProcessAlive(20)).toBe(false);
    expect(proc.isProcessAlive(30)).toBe(true);
    expect(report.apps.find((a) => a.pid === 20)?.verifiedClosed).toBe(true);
    expect(report.apps.find((a) => a.pid === 30)).toMatchObject({ status: 'left_open', verifiedClosed: false });
    expect(report.apps.find((a) => a.pid === 40)?.verifiedClosed).toBe(false);
    expect(report.apps.find((a) => a.pid === 40)?.status).not.toBe('closed');
  });

  it('prevents blind file overwrite, supports rename/overwrite, and verifies size & readability', () => {
    const filePath = path.join(tempDir, 'report.txt');
    writeFileSync(filePath, 'original', 'utf8');

    const conflict = executeLocalFsTool('fs_write_file', { path: filePath, content: 'new' }, [tempDir]);
    expect(conflict.ok).toBe(false);
    expect(conflict.status).toBe('blocked');
    expect(conflict.error).toContain('FILE_CONFLICT');
    expect(readFileSync(filePath, 'utf8')).toBe('original');

    const renamed = executeLocalFsTool('fs_write_file', { path: filePath, content: 'renamed-data', onConflict: 'rename' }, [tempDir]);
    expect(renamed.ok).toBe(true);
    expect(renamed.verified).toBe(true);
    expect((renamed.raw as { path: string }).path).toContain('report (1).txt');
    expect(readFileSync(filePath, 'utf8')).toBe('original');

    const overwritten = executeLocalFsTool('fs_write_file', { path: filePath, content: 'updated', overwrite: true }, [tempDir]);
    expect(overwritten.ok).toBe(true);
    expect(overwritten.verified).toBe(true);
    expect(readFileSync(filePath, 'utf8')).toBe('updated');
  });

  it('recovers cleanly after Desk-MCP disconnect with UNKNOWN op gating', async () => {
    const arbiter = new DesktopControlArbiter(undefined, () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }));
    const op = tracker.create({ taskId: 't-disc', toolName: 'computer_click', args: { x: 5, y: 5 }, mutating: true });
    tracker.markValidated(op.operationId);
    tracker.markDispatched(op.operationId);
    tracker.markRunning(op.operationId);

    arbiter.handleDeskMcpDisconnect('stdio EOF');
    tracker.markUnknown(op.operationId, 'desk-mcp disconnected during RUNNING');
    expect(arbiter.snapshot().owner).toBe('PAUSED');
    expect(arbiter.snapshot().deskMcpConnected).toBe(false);

    arbiter.handleDeskMcpConnected();
    expect(arbiter.snapshot().deskMcpConnected).toBe(true);
    await expect(arbiter.run('t-disc', 'computer_click', undefined, async () => 'x')).rejects.toThrow('GUI_PERMISSION_REQUIRED');
    expect(tracker.get(op.operationId)?.state).toBe('UNKNOWN');
  });
});
