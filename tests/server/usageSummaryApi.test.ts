import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { ConnectorRepository } from '../../modules/connectors/connectorRepo.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

let server: Server | null = null;
const tempDirs: string[] = [];

async function startTestServer() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-usage-api-'));
  tempDirs.push(dir);
  server = createAppServer(join(dir, 'nexus.db'));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  if (killSwitch.isStopped()) killSwitch.release();
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('GET /api/usage/summary (Live Cost & Quota Bar)', () => {
  it('returns accurate 24h freeSharePercent, todayCostUsd, connector counts, and leaks no secrets', async () => {
    const base = await startTestServer();
    const db = getDatabase();
    const now = new Date().toISOString();

    // 3 free requests + 1 paid request => freeSharePercent = 75
    const ins = db.prepare(`
      INSERT INTO usage_ledger
        (id, provider, model, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, cost_is_estimated, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run('u1', 'openrouter', 'meta-llama/llama-3.3-70b-instruct:free', 100, 50, 150, 0, 1, now);
    ins.run('u2', 'openrouter', 'qwen/qwen3-32b:free', 200, 100, 300, null, 0, now);
    ins.run('u3', 'gemini', 'gemini-2.5-flash', 100, 50, 150, 0, 1, now);
    ins.run('u4', 'openrouter', 'openai/gpt-4o', 500, 500, 1000, 0.025, 1, now);

    // Ensure connector count reflects DB accurately
    const connRepo = new ConnectorRepository(db);
    const totalConnectors = connRepo.list().length;
    const activeConnectors = connRepo.list().filter((c) => c.enabled).length;

    const rawRes = await fetch(`${base}/api/usage/summary`);
    expect(rawRes.status).toBe(200);
    const text = await rawRes.text();
    const data = JSON.parse(text) as {
      todayTokens: number;
      todayCostUsd: number;
      todayRequests: number;
      freeRequestsCount: number;
      freeSharePercent: number;
      activeConnectorsCount: number;
      totalConnectorsCount: number;
      activeTasksCount: number;
      emergencyStopped: boolean;
      summary: { totalRequests: number };
    };

    expect(data.summary.totalRequests).toBe(4);
    expect(data.todayRequests).toBe(4);
    expect(data.todayTokens).toBe(1600);
    expect(data.todayCostUsd).toBeCloseTo(0.025, 5);
    expect(data.freeRequestsCount).toBe(3);
    expect(data.freeSharePercent).toBe(75);
    expect(data.totalConnectorsCount).toBe(totalConnectors);
    expect(data.activeConnectorsCount).toBe(activeConnectors);
    expect(data.emergencyStopped).toBe(false);

    // Ensure no secrets or API keys leak in response
    expect(text).not.toMatch(/API_KEY|SECRET|BOT_TOKEN|ACCESS_TOKEN|password|sk-[a-z0-9]{10,}/i);
  });
});
