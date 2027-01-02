import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';

let server: Server | null = null;
const tempDirs: string[] = [];

async function startTestServer() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-reg-test-'));
  tempDirs.push(dir);
  server = createAppServer(join(dir, 'nexus.db'));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('API & Smart Router Regression', () => {
  it('exposes WAL database health and full durable agent/import/message HTTP lifecycle', async () => {
    const base = await startTestServer();
    const health = await (await fetch(`${base}/api/health`)).json() as { ok: boolean; db: { schemaVersion: number; journalMode: string }; scheduler: { running: boolean } };
    expect(health.ok).toBe(true);
    expect(health.db.schemaVersion).toBe(27);
    expect(health.db.journalMode).toBe('wal');
    expect(typeof health.scheduler.running).toBe('boolean');

    const createRes = await fetch(`${base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'http-bot', name: 'HTTP Bot', aiConfig: { mode: 'manual', primary: null } }),
    });
    expect(createRes.status).toBe(201);

    const impRes = await (await fetch(`${base}/api/agents/import-localstorage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bots: [{ id: 'http-bot', name: 'Duplicate' }, { id: 'imp-bot', name: 'Imported' }] }),
    })).json() as { report: { importedAgents: number; skippedAgents: number } };
    expect(impRes.report.importedAgents).toBe(1);
    expect(impRes.report.skippedAgents).toBe(1);

    const chatRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'http-bot',
        botName: 'HTTP Bot',
        mode: 'manual',
        primary: null,
        userMessageId: 'u-http-1',
        assistantMessageId: 'a-http-1',
        messages: [{ role: 'user', content: 'Hello durable chat' }],
      }),
    });
    const sseText = await chatRes.text();
    expect(sseText).toContain('data:');
    expect(sseText).toContain('No primary model selected');

    const msgs = await (await fetch(`${base}/api/agents/http-bot/messages`)).json() as { messages: { id: string; role: string; status: string }[] };
    expect(msgs.messages.map((m) => m.id)).toEqual(['u-http-1', 'a-http-1']);
    expect(msgs.messages[1].status).toBe('error');
  });

  it('preserves Smart Router error when manual mode has no primary model', async () => {
    await startTestServer();
    const events: RouterEvent[] = [];
    await routeChatStream(
      { botId: 'r1', botName: 'R1', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.7, maxTokens: 256 }, messages: [{ role: 'user', content: 'hi' }] },
      (e) => events.push(e),
    );
    expect(events[0]?.type).toBe('error');
  });
});
