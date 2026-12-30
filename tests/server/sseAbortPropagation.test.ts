import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';

let capturedSignal: AbortSignal | undefined;
let streamerStarted: (() => void) | null = null;

vi.mock('../../modules/router/router.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/router/router.ts')>('../../modules/router/router.ts');
  return {
    ...actual,
    routeChatStream: vi.fn(async (_req, emit, signal?: AbortSignal) => {
      capturedSignal = signal;
      emit({ type: 'meta', provider: 'gemini', modelId: 'gemini-2.5-flash', mode: 'manual' });
      emit({ type: 'delta', text: 'partial-' });
      streamerStarted?.();
      await new Promise<void>((resolve) => {
        if (signal?.aborted) { resolve(); return; }
        const timer = setTimeout(resolve, 10_000);
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }),
  };
});

const { handleChat } = await import('../../apps/backend/routes/chatRoute.ts');

describe('SSE abort propagation (Wave 5)', () => {
  afterEach(() => {
    capturedSignal = undefined;
    streamerStarted = null;
    closeDatabase();
  });

  it('aborts active routeChatStream and persists assistant status="aborted" when client socket closes mid-stream', async () => {
    initDatabase(':memory:');
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const bot = agentRepo.create({
      id: 'sse-abort-bot',
      name: 'SSE Abort Bot',
      role: 'specialist',
      description: 'test',
      aiConfig: { mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.7, maxTokens: 4096 } },
    });

    const started = new Promise<void>((resolve) => { streamerStarted = resolve; });
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        void handleChat(req, res, body);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const assistantMessageId = 'a-sse-abort-1';
    const chatKey = `${bot.id}::gemini-2.5-flash`;
    const payload = JSON.stringify({
      botId: bot.id,
      botName: bot.name,
      chatKey,
      assistantMessageId,
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      messages: [{ role: 'user', content: 'Hello slow stream' }],
    });

    const clientReq = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/chat',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    });
    clientReq.on('error', () => { /* expected on destroy */ });
    clientReq.write(payload);
    clientReq.end();

    await started;
    await new Promise((r) => setTimeout(r, 40));

    clientReq.destroy();
    await new Promise((r) => setTimeout(r, 120));

    expect(capturedSignal?.aborted).toBe(true);

    const msgRepo = new SqliteMessageRepository(db);
    const messages = msgRepo.listByAgent(bot.id, undefined, chatKey);
    const assistant = messages.find((m) => m.id === assistantMessageId);
    expect(assistant).toBeDefined();
    expect(assistant?.status).toBe('aborted');
    expect(assistant?.content).toContain('partial-');

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
