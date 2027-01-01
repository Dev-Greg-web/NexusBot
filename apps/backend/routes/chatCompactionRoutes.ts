import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import {
  compactMessagesContext,
  estimateMessagesTokens,
  getCompactionCheckpoint,
  getCompactionSettings,
  resolveContextWindow,
  updateCompactionSettings,
  type CompactionMessage,
  type CompactionSettings,
} from '../../../modules/chat/contextCompaction.ts';
import { routeChatStream } from '../../../modules/router/router.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

function buildSummarizerPrompt(older: CompactionMessage[], previousSummary: string | null): string {
  const transcript = older
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 1200)}`)
    .join('\n\n')
    .slice(0, 12_000);
  return [
    'Streść wcześniejszą część rozmowy w tym samym języku, w którym rozmawiał użytkownik.',
    'Zachowaj zwięźle: kluczowe decyzje, fakty, ścieżki plików oraz otwarte zadania.',
    'Bez zbędnego wstępu, maksymalnie 10 krótkich punktów.',
    previousSummary ? `Poprzednie podsumowanie:\n${previousSummary}` : '',
    `Fragment do streszczenia:\n${transcript}`,
  ].filter(Boolean).join('\n\n');
}

export async function handleChatCompactionRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/chat/compaction') && !/^\/api\/chat\/threads\/[^/]+\/compact$/.test(pathname)) return false;
  if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('chat_compaction', 'Chat compaction settings require local SQLite storage and are unavailable in cloud mode.'));
    return true;
  }
  if (method === 'GET' && pathname === '/api/chat/compaction/settings') {
    const db = getDatabase();
    sendJson(res, 200, { settings: getCompactionSettings(db) });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/chat/compaction/settings') {
    const db = getDatabase();
    const body = await readJsonBody(req);
    const settings = updateCompactionSettings(db, body as Partial<CompactionSettings>);
    sendJson(res, 200, { settings });
    return true;
  }

  if (method === 'GET' && pathname === '/api/chat/compaction/status') {
    const db = getDatabase();
    const chatKey = searchParams.get('chatKey')?.trim() || '';
    const modelId = searchParams.get('modelId')?.trim() || null;
    const settings = getCompactionSettings(db);
    const checkpoint = chatKey ? getCompactionCheckpoint(db, chatKey) : null;
    const contextWindow = resolveContextWindow(modelId, settings.hardTokenLimit);
    sendJson(res, 200, { settings, checkpoint, contextWindow });
    return true;
  }

  const compactMatch = /^\/api\/chat\/threads\/([^/]+)\/compact$/.exec(pathname);
  if (method === 'POST' && compactMatch) {
    const db = getDatabase();
    const body = await readJsonBody(req);
    const threadId = decodeURIComponent(compactMatch[1]);
    const chatKey = typeof body.chatKey === 'string' && body.chatKey.trim() ? body.chatKey.trim() : threadId;
    const agentId = typeof body.agentId === 'string' && body.agentId.trim() ? body.agentId.trim() : 'nexus-orchestrator';
    const modelId = typeof body.modelId === 'string' ? body.modelId : null;
    const force = body.force === true;
    const rawMsgs = Array.isArray(body.messages) ? body.messages : [];
    const messages: CompactionMessage[] = rawMsgs
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m) => ({
        id: typeof m.id === 'string' ? m.id : undefined,
        role: m.role === 'user' || m.role === 'assistant' || m.role === 'system' ? m.role : 'user',
        content: typeof m.content === 'string' ? m.content : '',
      }));

    const settings = getCompactionSettings(db);
    const result = await compactMessagesContext({
      db,
      chatKey,
      agentId,
      messages,
      keepRecent: 6,
      force,
      summarizer: async (older, previousSummary) => {
        const prompt = buildSummarizerPrompt(older, previousSummary);
        try {
          let text = '';
          await routeChatStream(
            {
              botId: agentId,
              botName: 'NEXUS Compactor',
              mode: 'free_pool',
              primary: null,
              fallbacks: [],
              freePoolIds: [],
              useOpenRouterFreeAuto: true,
              messages: [{ role: 'user', content: prompt }],
              params: { temperature: 0.2, maxTokens: 600 },
            },
            (ev) => {
              if (ev.type === 'delta' && ev.text) text += ev.text;
            },
          );
          return text.trim();
        } catch {
          return '';
        }
      },
    });
    const contextWindow = resolveContextWindow(modelId, settings.hardTokenLimit);
    sendJson(res, 200, {
      ...result,
      estimatedTokens: estimateMessagesTokens(messages),
      contextWindow,
      settings,
    });
    return true;
  }

  return false;
}
