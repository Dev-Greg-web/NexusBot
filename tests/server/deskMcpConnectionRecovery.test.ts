import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { DeskMcpManager, type DeskMcpClientLike } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { DiscoveredMcpTool } from '../../modules/computer-use/deskMcpClient.ts';

class FakeDeskMcpClient implements DeskMcpClientLike {
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  listToolsCalls = 0;
  tools: DiscoveredMcpTool[] = [
    { name: 'computer_screenshot', description: 'shot', inputSchema: { type: 'object' } },
    { name: 'computer_click', description: 'click', inputSchema: { type: 'object' } },
  ];
  failConnectError: Error | null = null;
  failListToolsError: Error | null = null;
  private onCloseCb?: () => void;

  setOnClose(cb: () => void) { this.onCloseCb = cb; }
  isConnected() { return this.connected; }
  async connect() {
    this.connectCalls += 1;
    if (this.failConnectError) throw this.failConnectError;
    this.connected = true;
  }
  async disconnect() {
    this.disconnectCalls += 1;
    this.connected = false;
  }
  async listTools() {
    this.listToolsCalls += 1;
    if (this.failListToolsError) throw this.failListToolsError;
    return this.tools;
  }
  async callTool() { return { isError: false, text: 'ok', images: [], raw: {} }; }
  triggerUnexpectedClose() {
    this.connected = false;
    this.onCloseCb?.();
  }
}

describe('Desk-MCP connection recovery & runtime state consistency', () => {
  beforeEach(() => { killSwitch.release(); });
  afterEach(() => { vi.useRealTimers(); killSwitch.release(); });

  it('initializes DesktopControlArbiter as disconnected and blocks Computer Use until handshake', async () => {
    const arbiter = new DesktopControlArbiter(undefined, () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }));
    expect(arbiter.snapshot().deskMcpConnected).toBe(false);
    await expect(arbiter.run('t1', 'computer_screenshot', undefined, async () => 'x')).rejects.toThrow('DESK_MCP_DISCONNECTED');
  });

  it('reports STOPPED when installed but not started, and NOT_INSTALLED when missing', async () => {
    const client = new FakeDeskMcpClient();
    const installedMgr = new DeskMcpManager({ client, isInstalledFn: () => true, autoReconnect: false });
    expect(installedMgr.isInstalled()).toBe(true);
    expect(installedMgr.isRunning()).toBe(false);
    expect(installedMgr.isConnected()).toBe(false);
    expect(installedMgr.getLifecycleState()).toBe('STOPPED');

    const missingMgr = new DeskMcpManager({ client, isInstalledFn: () => false, autoReconnect: false });
    expect(missingMgr.getLifecycleState()).toBe('NOT_INSTALLED');
    await expect(missingMgr.start()).rejects.toThrow(/not installed/i);
  });

  it('succeeds on start + handshake + tool registration and prevents double process launch', async () => {
    const client = new FakeDeskMcpClient();
    const mgr = new DeskMcpManager({ client, isInstalledFn: () => true, autoReconnect: false });
    const tools = await mgr.start();
    expect(mgr.isRunning()).toBe(true);
    expect(mgr.isConnected()).toBe(true);
    expect(mgr.getLifecycleState()).toBe('CONNECTED');
    expect(tools).toHaveLength(2);
    expect(mgr.getDiscoveredTools()).toHaveLength(2);

    // Calling start() again must NOT launch a second process
    await mgr.start();
    expect(client.connectCalls).toBe(1);
    await mgr.stop();
    expect(mgr.getLifecycleState()).toBe('STOPPED');
    expect(mgr.isConnected()).toBe(false);
    expect(mgr.getDiscoveredTools()).toHaveLength(0);
  });

  it('marks FAILED (never CONNECTED) when process start or handshake fails', async () => {
    const failStart = new FakeDeskMcpClient();
    failStart.failConnectError = new Error('spawn ENOENT');
    const m1 = new DeskMcpManager({ client: failStart, isInstalledFn: () => true, autoReconnect: false });
    await expect(m1.start()).rejects.toThrow('spawn ENOENT');
    expect(m1.getLifecycleState()).toBe('FAILED');
    expect(m1.isConnected()).toBe(false);
    expect(m1.getLastError()).toContain('spawn ENOENT');

    const failHandshake = new FakeDeskMcpClient();
    failHandshake.failListToolsError = new Error('handshake listTools failed');
    const m2 = new DeskMcpManager({ client: failHandshake, isInstalledFn: () => true, autoReconnect: false });
    await expect(m2.start()).rejects.toThrow('handshake listTools failed');
    expect(m2.getLifecycleState()).toBe('FAILED');
    expect(m2.isConnected()).toBe(false);
    expect(m2.getDiscoveredTools()).toHaveLength(0);
  });

  it('handles unexpected disconnect and bounded auto-reconnect without infinite loops', async () => {
    vi.useFakeTimers();
    const client = new FakeDeskMcpClient();
    const mgr = new DeskMcpManager({
      client,
      isInstalledFn: () => true,
      autoReconnect: true,
      reconnectBaseMs: 50,
      maxAutoReconnectAttempts: 2,
    });
    await mgr.start();
    expect(mgr.isConnected()).toBe(true);

    client.triggerUnexpectedClose();
    expect(mgr.isConnected()).toBe(false);
    expect(mgr.getLifecycleState()).toBe('DISCONNECTED');
    expect(mgr.getDiscoveredTools()).toHaveLength(0);

    // First auto-reconnect succeeds
    await vi.advanceTimersByTimeAsync(60);
    expect(mgr.isConnected()).toBe(true);
    expect(mgr.getLifecycleState()).toBe('CONNECTED');
    expect(client.connectCalls).toBe(2);

    // Repeated failure exhausts after 2 bounded attempts -> FAILED
    client.failConnectError = new Error('crash loop');
    client.triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(500);
    expect(mgr.isConnected()).toBe(false);
    expect(mgr.getLifecycleState()).toBe('FAILED');
    expect(client.connectCalls).toBe(4);
    expect(mgr.getLastError()).toContain('exhausted');
  });

  it('blocks Computer Use dispatch when disconnected and honors Emergency Stop', async () => {
    const client = new FakeDeskMcpClient();
    const mgr = new DeskMcpManager({ client, isInstalledFn: () => true, autoReconnect: false });
    await expect(mgr.callTool('computer_click', { x: 1, y: 1 })).rejects.toThrow('DESK_MCP_DISCONNECTED');

    await mgr.start();
    killSwitch.activate('test stop');
    await expect(mgr.start()).rejects.toThrow(/Emergency Stop/i);
    await expect(mgr.callTool('computer_click', { x: 1, y: 1 })).rejects.toThrow(/Emergency Stop/i);
    expect(mgr.isConnected()).toBe(false);
  });
});
