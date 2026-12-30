import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChromeSessionManager } from '../../modules/browser/chromeSessionManager.ts';
import { ChromeTabRegistry } from '../../modules/browser/chromeTabRegistry.ts';
import { ChromeCdpClient } from '../../modules/browser/chromeCdpClient.ts';

describe('ChromeTabRegistry', () => {
  it('isolates task ownership and preserves pinned tabs on task release', () => {
    const reg = new ChromeTabRegistry();
    reg.registerTab({
      targetId: 't1',
      url: 'https://notebooklm.google.com/',
      title: 'NotebookLM',
      taskId: 'task-a',
      appKey: 'notebooklm',
      pinned: true,
    });
    reg.registerTab({
      targetId: 't2',
      url: 'https://example.com/',
      title: 'Example',
      taskId: 'task-b',
    });

    expect(reg.getTabForTask('task-a')?.targetId).toBe('t1');
    expect(reg.getTabForTask('task-b')?.targetId).toBe('t2');

    reg.releaseTask('task-a');
    expect(reg.getTabForTask('task-a')).toBeUndefined();
    expect(reg.findByAppKey('notebooklm')?.targetId).toBe('t1');
    expect(reg.getRecoveryUrls()).toContain('https://notebooklm.google.com/');
  });

  it('serializes concurrent operations on the same target', async () => {
    const reg = new ChromeTabRegistry();
    const order: string[] = [];

    const p1 = reg.runSerialized('t1', async () => {
      order.push('start-1');
      await new Promise((r) => setTimeout(r, 25));
      order.push('end-1');
    });
    const p2 = reg.runSerialized('t1', async () => {
      order.push('start-2');
      order.push('end-2');
    });

    await Promise.all([p1, p2]);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });
});

describe('ChromeSessionManager', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'nexus-chrome-test-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('reuses a live CDP instance without spawning a second Chrome', async () => {
    const cdp = new ChromeCdpClient();
    vi.spyOn(cdp, 'getVersion').mockResolvedValue({ Browser: 'Chrome/132.0' });
    vi.spyOn(cdp, 'listTargets').mockResolvedValue([
      { id: 'tab-1', type: 'page', title: 'NotebookLM', url: 'https://notebooklm.google.com/' },
    ]);
    const launchProcess = vi.fn();

    const mgr = new ChromeSessionManager({
      cdp,
      defaultProfileDir: join(tempDir, 'NexusChromeProfile'),
      metadataPath: join(tempDir, 'session.json'),
      defaultPort: 9231,
      launchProcess,
      findExecutable: () => 'C:\\fake\\chrome.exe',
    });

    const status = await mgr.ensureConnected({ startIfMissing: true });
    expect(status.connected).toBe(true);
    expect(status.browserVersion).toBe('Chrome/132.0');
    expect(status.tabCount).toBe(1);
    expect(launchProcess).not.toHaveBeenCalled();
  });

  it('detects live non-CDP profile lock conflict without spawning another Chrome', async () => {
    const profileDir = join(tempDir, 'NexusChromeProfile');
    const metaPath = join(tempDir, 'session.json');
    const fs = await import('node:fs');
    fs.mkdirSync(profileDir, { recursive: true });
    writeFileSync(join(profileDir, 'SingletonLock'), '1234', 'utf8');
    writeFileSync(metaPath, JSON.stringify({ pid: 4242, port: 9232, userDataDir: profileDir }), 'utf8');

    const cdp = new ChromeCdpClient();
    vi.spyOn(cdp, 'getVersion').mockRejectedValue(new Error('ECONNREFUSED'));
    const launchProcess = vi.fn();

    const mgr = new ChromeSessionManager({
      cdp,
      defaultProfileDir: profileDir,
      metadataPath: metaPath,
      defaultPort: 9232,
      isPidAlive: () => true,
      launchProcess,
      findExecutable: () => 'C:\\fake\\chrome.exe',
    });

    await expect(mgr.ensureConnected({ startIfMissing: true })).rejects.toThrow(/locked/i);
    expect(mgr.getStatus().lockConflict).toBe(true);
    expect(launchProcess).not.toHaveBeenCalled();
  });

  it('clears stale lock when previous PID is dead and launches with recovery flags', async () => {
    const profileDir = join(tempDir, 'NexusChromeProfile');
    const metaPath = join(tempDir, 'session.json');
    const fs = await import('node:fs');
    fs.mkdirSync(profileDir, { recursive: true });
    const lockPath = join(profileDir, 'SingletonLock');
    writeFileSync(lockPath, 'dead', 'utf8');
    writeFileSync(metaPath, JSON.stringify({ pid: 99999, port: 9233, userDataDir: profileDir }), 'utf8');

    const cdp = new ChromeCdpClient();
    let probeCount = 0;
    vi.spyOn(cdp, 'getVersion').mockImplementation(async () => {
      probeCount++;
      if (probeCount === 1) throw new Error('offline');
      return { Browser: 'Chrome/132.0' };
    });
    vi.spyOn(cdp, 'listTargets').mockResolvedValue([]);

    const launchProcess = vi.fn(() => ({ pid: 5555, unref: vi.fn() }));
    const mgr = new ChromeSessionManager({
      cdp,
      defaultProfileDir: profileDir,
      metadataPath: metaPath,
      defaultPort: 9233,
      isPidAlive: () => false,
      launchProcess,
      findExecutable: () => 'C:\\fake\\chrome.exe',
    });

    const status = await mgr.ensureConnected({ startIfMissing: true });
    expect(existsSync(lockPath)).toBe(false);
    expect(launchProcess).toHaveBeenCalledTimes(1);
    const launchedArgs = (launchProcess.mock.calls[0] as unknown[])[1] as string[];
    expect(launchedArgs).toContain('--remote-debugging-address=127.0.0.1');
    expect(launchedArgs).toContain('--remote-debugging-port=9233');
    expect(launchedArgs.some((a) => a.includes('no-sandbox'))).toBe(false);
    expect(status.connected).toBe(true);
    expect(status.pid).toBe(5555);
  });

  it('reuses existing origin tab via openOrFocusUrl', async () => {
    const cdp = new ChromeCdpClient();
    vi.spyOn(cdp, 'getVersion').mockResolvedValue({ Browser: 'Chrome/132.0' });
    vi.spyOn(cdp, 'listTargets').mockResolvedValue([
      { id: 't-nlm', type: 'page', title: 'NotebookLM', url: 'https://notebooklm.google.com/notebook/abc' },
    ]);
    const activateSpy = vi.spyOn(cdp, 'activateTarget').mockResolvedValue(true);
    const createSpy = vi.spyOn(cdp, 'createTarget');

    const mgr = new ChromeSessionManager({
      cdp,
      defaultProfileDir: join(tempDir, 'NexusChromeProfile'),
      metadataPath: join(tempDir, 'session.json'),
      defaultPort: 9234,
    });

    const res = await mgr.openOrFocusUrl('https://notebooklm.google.com/', { taskId: 'task-1', appKey: 'notebooklm' });
    expect(res.reused).toBe(true);
    expect(res.target.id).toBe('t-nlm');
    expect(activateSpy).toHaveBeenCalledWith(9234, 't-nlm');
    expect(createSpy).not.toHaveBeenCalled();
  });
});
