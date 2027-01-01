import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchPublicHttpResult } from '../../modules/browser/ssrfFetch.ts';
import { createApprovalRequest, getApprovalRequest } from '../../modules/approvals/approvalInboxService.ts';
import {
  clearPairingCodeForTests,
  createTelegramPairingCode,
  getTelegramConfig,
  getTelegramStatus,
  saveTelegramBotToken,
  saveTelegramConfig,
} from '../../modules/integrations/telegram/telegramConfigStore.ts';
import { handleTelegramUpdate, sendTelegramProactiveMessage } from '../../modules/integrations/telegram/telegramBridge.ts';
import { runProactiveBriefingTick } from '../../modules/proactive/proactiveBriefingEngine.ts';
import { ProactivePulseRepository } from '../../modules/proactive/proactivePulseRepo.ts';
import { closeDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { clearMasterKeyCache, setConnectorSecret } from '../../shared/security/secrets.ts';

function mockRes(body: unknown, status = 200): FetchPublicHttpResult {
  const str = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    url: 'https://api.telegram.org',
    headers: {},
    body: Buffer.from(str, 'utf8'),
    text: () => str,
    json: <T = unknown>() => JSON.parse(str) as T,
  };
}

describe('Cloud Proactive OS Krok C — Telegram Bot Bridge & allowedChatId Security', () => {
  let tmpDir: string;
  const origEnv = { ...process.env };
  const SECRET_TOKEN = '123456789:AAH_SUPER_SECRET_BOT_TOKEN_XYZ9';

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nexus-krokc-'));
    process.env.NEXUS_DATA_DIR = tmpDir;
    process.env.NEXUS_RUNTIME_MODE = 'local';
    delete process.env.DATABASE_URL;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_CHAT_ID;
    clearMasterKeyCache();
    clearPairingCodeForTests();
    closeDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    clearMasterKeyCache();
    clearPairingCodeForTests();
    process.env = { ...origEnv };
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores botToken exclusively in encrypted vault and never leaks it in status API', () => {
    saveTelegramBotToken(SECRET_TOKEN);
    saveTelegramConfig({ enabled: true, allowedChatId: '424242', botUsername: '@nexus_test_bot' });

    const status = getTelegramStatus();
    expect(status.configured).toBe(true);
    expect(status.last4).toBe('XYZ9');
    expect(status.botUsername).toBe('nexus_test_bot');
    expect(JSON.stringify(status)).not.toContain(SECRET_TOKEN);
    expect(JSON.stringify(getTelegramConfig())).not.toContain(SECRET_TOKEN);
  });

  it('pairs via one-time /start <code> and rejects invalid or reused codes', async () => {
    saveTelegramBotToken(SECRET_TOKEN);
    const { code } = createTelegramPairingCode();
    const fetcher = vi.fn(async () => mockRes({ ok: true, result: {} }));

    const bad = await handleTelegramUpdate({ message: { chat: { id: 999 }, text: '/start WRONG1' } }, { fetcher });
    expect(bad.handled).toBe(false);
    expect(bad.rejected).toBe(true);
    expect(getTelegramConfig().allowedChatId).toBeNull();

    const good = await handleTelegramUpdate({ message: { chat: { id: 777111 }, text: `/start ${code}` } }, { fetcher });
    expect(good.handled).toBe(true);
    expect(good.action).toBe('paired');
    expect(getTelegramConfig().allowedChatId).toBe('777111');

    // Reusing the same code from another chat must fail
    const reused = await handleTelegramUpdate({ message: { chat: { id: 999999 }, text: `/start ${code}` } }, { fetcher });
    expect(reused.handled).toBe(false);
    expect(reused.rejected).toBe(true);
    expect(getTelegramConfig().allowedChatId).toBe('777111');
  });

  it('hard-blocks messages and callback_query from unauthorized chat.id', async () => {
    saveTelegramBotToken(SECRET_TOKEN);
    saveTelegramConfig({ enabled: true, allowedChatId: '100100' });
    const chatRunner = vi.fn(async () => 'secret answer');
    const fetcher = vi.fn(async () => mockRes({ ok: true, result: {} }));

    const rMsg = await handleTelegramUpdate(
      { message: { chat: { id: '200200' }, text: 'Podaj moje hasła' } },
      { fetcher, chatRunner },
    );
    expect(rMsg.handled).toBe(false);
    expect(rMsg.rejected).toBe(true);
    expect(rMsg.reason).toBe('unauthorized_chat');
    expect(chatRunner).not.toHaveBeenCalled();

    const rCb = await handleTelegramUpdate(
      { callback_query: { id: 'cb1', data: 'approve:apr-123', message: { chat: { id: 200200 } } } },
      { fetcher, chatRunner },
    );
    expect(rCb.handled).toBe(false);
    expect(rCb.rejected).toBe(true);
    expect(rCb.reason).toBe('unauthorized_chat');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('handles approve:<id> and dismiss:<id> for Pulse proposals & Approval Inbox from allowedChatId', async () => {
    saveTelegramBotToken(SECRET_TOKEN);
    saveTelegramConfig({ enabled: true, allowedChatId: '555' });
    const db = getDatabase();
    const fetcher = vi.fn(async () => mockRes({ ok: true, result: {} }));

    const apr = createApprovalRequest(db, { kind: 'email', title: 'Wyślij mail', summary: 'Oferta PDF' });
    const rApr = await handleTelegramUpdate(
      { callback_query: { id: 'cb-a', data: `approve:${apr.id}`, message: { chat: { id: 555 } } } },
      { fetcher },
    );
    expect(rApr.handled).toBe(true);
    expect(getApprovalRequest(db, apr.id)?.status).toBe('approved');

    const prop = new ProactivePulseRepository(db).createProposal({
      senderAgentId: 'nexus-pulse',
      kind: 'morning_briefing',
      title: 'Test Pulse',
      message: 'Wiadomość',
      proposedActionType: 'info',
      proposedPayload: {},
      signalIds: [],
    });
    const rProp = await handleTelegramUpdate(
      { callback_query: { id: 'cb-p', data: `dismiss:${prop.id}`, message: { chat: { id: '555' } } } },
      { fetcher },
    );
    expect(rProp.handled).toBe(true);
    expect(new ProactivePulseRepository(db).getProposal(prop.id)?.status).toBe('dismissed');
  });

  it('pushes proactiveBriefingEngine notification via mocked fetchPublicHttp without leaking token', async () => {
    saveTelegramBotToken(SECRET_TOKEN);
    saveTelegramConfig({ enabled: true, allowedChatId: '888', notifyBriefings: true });
    setConnectorSecret('oauth-google', 'access_token', 'fake-google-token');
    setConnectorSecret('oauth-google', 'expires_at', new Date(Date.now() + 3600_000).toISOString());

    const sentPayloads: string[] = [];
    const fetcher = vi.fn(async (rawUrl: string, init?: { body?: string | Buffer }) => {
      if (rawUrl.includes('api.telegram.org')) {
        sentPayloads.push(String(init?.body ?? ''));
        return mockRes({ ok: true, result: { message_id: 1 } });
      }
      if (rawUrl.includes('calendar/v3')) {
        return mockRes({ items: [{ id: 'ev-9', summary: 'Spotkanie zarządu', start: { dateTime: '2027-01-02T10:00:00Z' } }] });
      }
      return mockRes({ messages: [] });
    });

    const tick = await runProactiveBriefingTick({ fetcher, now: new Date('2027-01-02T07:00:00Z') });
    expect(tick.skipped).toBe(false);
    // Allow fire-and-forget sendTelegramProactiveMessage to resolve
    await new Promise((r) => setTimeout(r, 20));
    expect(sentPayloads.length).toBeGreaterThanOrEqual(1);
    expect(sentPayloads[0]).toContain('Cześć Grzegorz');
    expect(sentPayloads[0]).toContain('approve:');
    expect(sentPayloads[0]).not.toContain(SECRET_TOKEN);

    const direct = await sendTelegramProactiveMessage('Ping', { fetcher });
    expect(direct.ok).toBe(true);
  });
});
