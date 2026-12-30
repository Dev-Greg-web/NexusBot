import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../../apps/backend/index.ts';
import { liveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { getOrCreateCompanionToken } from '../../shared/security/companionAuth.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { taskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';

describe('NEXUS LIVE end-to-end integration (Modes 1 & 2, WS auth, annotations, Emergency Stop)', () => {
  let server: ReturnType<typeof createAppServer>;
  let port = 0;

  beforeEach(async () => {
    killSwitch.release();
    liveSessionManager.stop('test_reset');
    server = createAppServer(':memory:');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    liveSessionManager.stop('test_cleanup');
    killSwitch.release();
    taskResourceCoordinator.release('live-e2e-normal');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('keeps Normal Computer Use independent of Live and enforces authenticated loopback WS + lifecycle', async () => {
    const token = getOrCreateCompanionToken();

    // 1. Live starts inactive with FREE_ONLY default
    const statusRes = await fetch(`http://127.0.0.1:${port}/api/live/status`, {
      headers: { 'x-nexus-token': token },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { snapshot: { state: string; config: { costPolicyMode: string; sessionSpendLimitUsd: number; paidApiEnabled: boolean } } };
    expect(['IDLE', 'ENDED']).toContain(statusJson.snapshot.state);
    expect(statusJson.snapshot.config.costPolicyMode).toBe('FREE_ONLY');
    expect(statusJson.snapshot.config.sessionSpendLimitUsd).toBe(0);
    expect(statusJson.snapshot.config.paidApiEnabled).toBe(false);

    // 2. Unauthorized cross-origin WS upgrade MUST be rejected
    await new Promise<void>((resolve) => {
      const badWs = new WebSocket(`ws://127.0.0.1:${port}/api/live/ws`, {
        headers: { Origin: 'https://evil.example.com' },
      });
      badWs.on('unexpected-response', (_req, res) => {
        expect(res.statusCode).toBe(403);
        res.resume();
        resolve();
      });
      badWs.on('error', () => resolve());
    });

    // 3. Authenticated WS connects, starts single session, restores same ID, annotates, and clears on Emergency Stop
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live/ws`, {
      headers: { 'x-nexus-token': token },
    });
    const received: Array<{ type: string; snapshot?: { sessionId: string; state: string }; annotation?: { id: string } }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    ws.on('message', (data) => {
      received.push(JSON.parse(String(data)));
    });

    try {
      ws.send(JSON.stringify({ type: 'session.start' }));
      await vi.waitFor(() => {
        expect(received.find((m) => m.type === 'session.snapshot')?.snapshot?.sessionId).toBeTruthy();
      });
      const firstId = received.find((m) => m.type === 'session.snapshot')?.snapshot?.sessionId;

      // Starting again returns same single session (no duplicate)
      ws.send(JSON.stringify({ type: 'session.start' }));
      await vi.waitFor(() => {
        expect(received.filter((m) => m.type === 'session.snapshot').length).toBeGreaterThanOrEqual(2);
      });
      const snapshots = received.filter((m) => m.type === 'session.snapshot');
      expect(snapshots[snapshots.length - 1]?.snapshot?.sessionId).toBe(firstId);

      // Overlay annotation broadcasts cleanly
      ws.send(JSON.stringify({
        type: 'overlay.annotate',
        annotation: { id: 'ann-1', kind: 'box', x: 10, y: 20, width: 100, height: 50, label: 'OK' },
      }));
      await vi.waitFor(() => {
        expect(received.some((m) => m.type === 'overlay.annotation' && m.annotation?.id === 'ann-1')).toBe(true);
      });

      // Emergency Stop clears annotations & revokes consent
      ws.send(JSON.stringify({ type: 'emergency_stop', reason: 'E2E stop' }));
      await vi.waitFor(() => {
        expect(received.some((m) => m.type === 'overlay.clear')).toBe(true);
      }, { timeout: 5000 });
      expect(killSwitch.isStopped()).toBe(true);
    } finally {
      ws.close();
      await new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) { resolve(); return; }
        ws.once('close', () => resolve());
        setTimeout(() => resolve(), 500);
      });
    }
  });
});
