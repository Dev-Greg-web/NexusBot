import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { GEMINI_LIVE_WARNING_TEXT } from '../../modules/nexus-live/liveCostPolicy.ts';
import { attachTaskToLive, handoffLiveToOrchestrator } from '../../modules/nexus-live/liveOrchestratorHandoff.ts';
import { handleLiveRoutes } from '../../modules/nexus-live/liveRoutes.ts';
import { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { getOrCreateCompanionToken } from '../../shared/security/companionAuth.ts';
import { attachLiveWsServer } from '../../modules/nexus-live/liveWsServer.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import { TaskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';

const tempDirs: string[] = [];

function createEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-live-handoff-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const agentRepo = new SqliteAgentRepository(db);
  agentRepo.create({ id: 'worker-1', name: 'Worker 1' });
  agentRepo.create({ id: 'orchestrator', name: 'Orchestrator', role: 'orchestrator' });
  const taskRepo = new SqliteTaskRepository(db);
  const usageRepo = new SqliteUsageRepository(db);
  const resources = new TaskResourceCoordinator();
  const manager = new LiveSessionManager({
    usageRepo: () => usageRepo,
    resources,
  });
  return { db, taskRepo, usageRepo, resources, manager };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('liveOrchestratorHandoff', () => {
  it('releases desktop lock, enqueues task, and keeps Live ACTIVE', () => {
    const { manager, taskRepo, resources } = createEnv();
    try {
      manager.startOrRestore();
      expect(manager.setDesktopConsent(true).ok).toBe(true);
      expect(resources.isResourceHeld('desktop')).toBe(true);
      manager.addTranscript({ role: 'user', source: 'voice', text: 'Otwórz notatnik', final: true });

      const result = handoffLiveToOrchestrator({
        prompt: 'Uruchom test i zapisz wynik',
        agentId: 'worker-1',
        sessionManager: manager,
        taskRepo,
      });

      expect(result.created).toBe(true);
      expect(result.releasedDesktop).toBe(true);
      expect(result.liveRemainsActive).toBe(true);
      expect(resources.isResourceHeld('desktop')).toBe(false);
      expect(manager.getSnapshot().desktopConsentGranted).toBe(false);
      expect(manager.getSnapshot().state).toBe('ACTIVE');
      expect(manager.getSnapshot().activeHandoffTaskId).toBe(result.task.id);

      const stored = taskRepo.getById(result.task.id);
      expect(stored?.prompt).toBe('Uruchom test i zapisz wynik');
      expect(stored?.payload.source).toBe('live_mode');
    } finally {
      manager.dispose();
    }
  });

  it('blocks attachTaskToLive when desktop is busy unless acknowledgeReadOnly is true', () => {
    const { manager, taskRepo, resources } = createEnv();
    try {
      manager.startOrRestore();
      const { task } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Busy task' });
      resources.tryAcquire(task.id, ['desktop']);

      const blocked = attachTaskToLive({ taskId: task.id, sessionManager: manager, taskRepo, resources });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.code).toBe('DESKTOP_BUSY');

      const ro = attachTaskToLive({
        taskId: task.id,
        sessionManager: manager,
        taskRepo,
        resources,
        acknowledgeReadOnly: true,
      });
      expect(ro.ok).toBe(true);
      if (ro.ok) expect(ro.mode).toBe('read_only');

      resources.release(task.id);
      const interactive = attachTaskToLive({ taskId: task.id, sessionManager: manager, taskRepo, resources });
      expect(interactive.ok).toBe(true);
      if (interactive.ok) expect(interactive.mode).toBe('interactive');
    } finally {
      manager.dispose();
    }
  });
});

describe('liveWsServer & liveRoutes', () => {
  it('enforces loopback origin, validates JSON, and broadcasts on /api/live/ws', async () => {
    const server = createServer();
    const received: string[] = [];
    const wsHandle = attachLiveWsServer({
      server,
      onMessage: (msg) => {
        received.push(msg.type);
      },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const url = `ws://127.0.0.1:${addr.port}/api/live/ws`;

    try {
      // Non-loopback Origin rejected with 403
      await new Promise<void>((resolve) => {
        const bad = new WebSocket(url, { headers: { Origin: 'https://evil.example' } });
        bad.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(403);
          resolve();
        });
        bad.on('error', () => resolve());
      });

      // Valid loopback connection with companion token
      const token = getOrCreateCompanionToken();
      const client = new WebSocket(url, { headers: { Origin: `http://127.0.0.1:${addr.port}`, 'x-nexus-token': token } });
      await new Promise<void>((resolve, reject) => {
        client.on('open', resolve);
        client.on('error', reject);
      });

      const errors: string[] = [];
      client.on('message', (data) => {
        const parsed = JSON.parse(data.toString('utf8')) as { type: string; code?: string };
        if (parsed.type === 'error' && parsed.code) errors.push(parsed.code);
      });

      client.send('not-json');
      client.send(JSON.stringify({ type: 'barge_in' }));
      await new Promise((r) => setTimeout(r, 80));
      expect(errors).toContain('INVALID_JSON');
      expect(received).toContain('barge_in');
      client.close();
    } finally {
      await wsHandle.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('serves /api/live/warning, start, consent, handoff, and stop routes', async () => {
    const { manager } = createEnv();
    try {
      const invoke = async (method: string, path: string, body: Record<string, unknown> = {}) => {
        let status = 0;
        let payload: unknown = null;
        const req = {
          headers: {},
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as IncomingMessage;
        const res = {} as ServerResponse;
        const handled = await handleLiveRoutes(
          method,
          path,
          req,
          res,
          async () => body,
          (_r, s, p) => {
            status = s;
            payload = p;
          },
          { sessionManager: manager },
        );
        return { handled, status, payload: payload as Record<string, unknown> };
      };

      const warn = await invoke('GET', '/api/live/warning');
      expect(warn.handled).toBe(true);
      expect(warn.status).toBe(200);
      expect(warn.payload.warning).toBe(GEMINI_LIVE_WARNING_TEXT);

      const start = await invoke('POST', '/api/live/session/start');
      expect(start.status).toBe(200);

      const consent = await invoke('POST', '/api/live/consent', { granted: true });
      expect(consent.status).toBe(200);

      const handoff = await invoke('POST', '/api/live/handoff', { prompt: 'Check build' });
      expect(handoff.status).toBe(201);
      expect(handoff.payload.releasedDesktop).toBe(true);
      expect(handoff.payload.liveRemainsActive).toBe(true);

      const stop = await invoke('POST', '/api/live/session/stop');
      expect(stop.status).toBe(200);
    } finally {
      manager.dispose();
    }
  });
});
