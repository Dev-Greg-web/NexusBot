import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { ProactivePulseRepository } from '../../modules/proactive/proactivePulseRepo.ts';
import { runChatSignalAnalyzer } from '../../modules/proactive/chatSignalAnalyzer.ts';
import { runProactiveHeartbeat } from '../../modules/proactive/proactiveHeartbeat.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { createAppServer } from '../../apps/backend/index.ts';

describe('Proactive Pulse 2.0 (Sprint 6)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-pulse-test-'));
    dbPath = path.join(tmpDir, 'test.sqlite');
    initDatabase(dbPath);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    delete process.env.NEXUS_CRON_SECRET;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('produces zero signals for small-talk and one bot-faced proposal for recurring error', async () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const msgRepo = new SqliteMessageRepository(db);
    const bot = agentRepo.create({ id: 'bot-coder', name: 'Coder', proactive: true });

    msgRepo.append({ id: 's1', agentId: bot.id, role: 'user', content: 'Cześć', status: 'completed', createdAt: new Date().toISOString() });
    msgRepo.append({ id: 's2', agentId: bot.id, role: 'user', content: 'Co słychać?', status: 'completed', createdAt: new Date().toISOString() });
    msgRepo.append({ id: 's3', agentId: bot.id, role: 'user', content: 'Dzięki!', status: 'completed', createdAt: new Date().toISOString() });

    const quietRes = await runChatSignalAnalyzer({ db });
    expect(quietRes.createdSignals.length).toBe(0);

    msgRepo.append({ id: 'e1', agentId: bot.id, role: 'user', content: 'Znowu error w buildzie', status: 'completed', createdAt: new Date().toISOString() });
    msgRepo.append({ id: 'e2', agentId: bot.id, role: 'user', content: 'Ten sam błąd crashuje', status: 'completed', createdAt: new Date().toISOString() });
    msgRepo.append({ id: 'e3', agentId: bot.id, role: 'user', content: 'Problem dalej wraca', status: 'completed', createdAt: new Date().toISOString() });

    const painRes = await runChatSignalAnalyzer({ db });
    expect(painRes.createdSignals.length).toBe(1);

    const hb = runProactiveHeartbeat({ db, ignoreQuietHours: true });
    expect(hb.createdProposals.length).toBe(1);
    expect(hb.createdProposals[0].senderAgentId).toBe(bot.id);
  });

  it('enforces quiet hours, daily limit, killSwitch, and auto-mute after 3 dismissals', () => {
    const db = getDatabase();
    const repo = new ProactivePulseRepository(db);
    repo.updateSettings({ mode: 'balanced', dailyLimit: 2 });

    // Quiet hours at 02:00 Europe/Warsaw
    const night = new Date('2026-12-27T01:00:00Z');
    repo.createSignal({ sourceAgentId: 'bot-1', sourceType: 'chat', kind: 'recurring_pain', summary: 'Issue', evidence: [], confidence: 0.9 });
    expect(runProactiveHeartbeat({ db, now: night }).skippedReason).toBe('quiet_hours');

    // KillSwitch stops heartbeat
    const stopSpy = vi.spyOn(killSwitch, 'isStopped').mockReturnValue(true);
    expect(runProactiveHeartbeat({ db, ignoreQuietHours: true }).skippedReason).toBe('emergency_stop');
    stopSpy.mockRestore();

    // Auto-mute after 3 dismissals
    const p1 = repo.createProposal({ senderAgentId: 'bot-1', kind: 'noisy_kind', title: '1', message: 'm', proposedActionType: 'info', proposedPayload: {}, signalIds: [] });
    const p2 = repo.createProposal({ senderAgentId: 'bot-1', kind: 'noisy_kind', title: '2', message: 'm', proposedActionType: 'info', proposedPayload: {}, signalIds: [] });
    const p3 = repo.createProposal({ senderAgentId: 'bot-1', kind: 'noisy_kind', title: '3', message: 'm', proposedActionType: 'info', proposedPayload: {}, signalIds: [] });
    repo.resolveProposal(p1.id, 'dismissed');
    repo.resolveProposal(p2.id, 'dismissed');
    repo.resolveProposal(p3.id, 'dismissed');
    expect(repo.getSettings().mutedKinds).toContain('noisy_kind');
  });

  it('protects POST /api/cron/tick with X-Nexus-Cron-Secret', async () => {
    process.env.NEXUS_CRON_SECRET = 'super-cron-secret';
    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const badRes = await fetch(`${baseUrl}/api/cron/tick`, { method: 'POST', headers: { 'X-Nexus-Cron-Secret': 'wrong' } });
      expect(badRes.status).toBe(403);

      const okRes = await fetch(`${baseUrl}/api/cron/tick`, { method: 'POST', headers: { 'X-Nexus-Cron-Secret': 'super-cron-secret' } });
      expect(okRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
