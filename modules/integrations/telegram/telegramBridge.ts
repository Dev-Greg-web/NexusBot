import { fetchPublicHttp } from '../../browser/ssrfFetch.ts';
import { resolveApprovalRequest } from '../../approvals/approvalInboxService.ts';
import { acceptProposal, dismissProposal } from '../../proactive/proactiveProposalExecutor.ts';
import { routeChatStream } from '../../router/router.ts';
import { getPgRepos, isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import {
  getTelegramBotToken,
  getTelegramConfig,
  saveTelegramConfig,
  verifyAndConsumePairingCode,
} from './telegramConfigStore.ts';

export type TelegramFetcher = typeof fetchPublicHttp;

export interface TelegramUpdate {
  update_id?: number;
  message?: { chat?: { id?: number | string }; text?: string };
  callback_query?: {
    id?: string;
    data?: string;
    message?: { chat?: { id?: number | string }; message_id?: number };
  };
}

export interface SendTelegramOptions {
  approvalId?: string;
  proposalId?: string;
  replyMarkup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
  fetcher?: TelegramFetcher;
  forceSend?: boolean;
  signal?: AbortSignal;
}

export interface HandleUpdateResult {
  handled: boolean;
  rejected?: boolean;
  reason?: string;
  action?: string;
  replyText?: string;
}

let pollingController: AbortController | null = null;
let pollingActive = false;
let lastUpdateOffset = 0;

async function callTelegramApi(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetcher: TelegramFetcher = fetchPublicHttp,
  signal?: AbortSignal,
): Promise<{ ok: boolean; result?: unknown; status: number }> {
  const res = await fetcher(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: method === 'getUpdates' ? 30_000 : 10_000,
    signal,
  });
  if (!res.ok) return { ok: false, status: res.status };
  try {
    const data = res.json<{ ok?: boolean; result?: unknown }>();
    return { ok: Boolean(data.ok), result: data.result, status: res.status };
  } catch {
    return { ok: false, status: res.status };
  }
}

export async function sendTelegramProactiveMessage(
  text: string,
  opts: SendTelegramOptions = {},
): Promise<{ ok: boolean; skipped?: boolean; status?: number }> {
  const cfg = getTelegramConfig();
  const token = getTelegramBotToken();
  if (!token || !cfg.allowedChatId) return { ok: false, skipped: true };
  if (!opts.forceSend && !cfg.enabled) return { ok: false, skipped: true };

  const targetId = opts.approvalId || opts.proposalId;
  const replyMarkup = opts.replyMarkup ?? (targetId
    ? {
        inline_keyboard: [[
          { text: '✅ Zatwierdź', callback_data: `approve:${targetId}` },
          { text: '❌ Odrzuć', callback_data: `dismiss:${targetId}` },
        ]],
      }
    : undefined);

  const payload: Record<string, unknown> = {
    chat_id: cfg.allowedChatId,
    text: text.slice(0, 4000),
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;

  try {
    const res = await callTelegramApi(token, 'sendMessage', payload, opts.fetcher, opts.signal);
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false };
  }
}

async function resolveCallbackAction(
  action: 'approve' | 'dismiss',
  targetId: string,
): Promise<string> {
  try {
    if (targetId.startsWith('apr-')) {
      const updated = resolveApprovalRequest(getDatabase(), targetId, {
        decision: action === 'approve' ? 'approved' : 'rejected',
        note: 'Telegram',
      });
      if (!updated) return `Nie znaleziono prośby ${targetId}.`;
      return action === 'approve' ? `✅ Zatwierdzono ${targetId}.` : `❌ Odrzucono ${targetId}.`;
    }
    if (isCloudPostgresActive()) {
      const repo = getPgRepos().proactivePulse;
      const res = action === 'approve'
        ? await repo.acceptProposal(targetId)
        : await repo.dismissProposal(targetId, 'Telegram');
      return res.ok
        ? (action === 'approve' ? `✅ Zatwierdzono ${targetId}.` : `❌ Odrzucono ${targetId}.`)
        : `⚠️ ${res.error || 'Błąd'}`;
    }
    const res = action === 'approve'
      ? acceptProposal(getDatabase(), targetId)
      : dismissProposal(getDatabase(), targetId, 'Telegram');
    return res.ok
      ? (action === 'approve' ? `✅ Zatwierdzono ${targetId}.` : `❌ Odrzucono ${targetId}.`)
      : `⚠️ ${res.error || 'Błąd'}`;
  } catch (err) {
    return `⚠️ ${err instanceof Error ? err.message : 'Błąd akcji'}`;
  }
}

async function defaultChatRunner(agentId: string, userText: string): Promise<string> {
  let reply = '';
  await routeChatStream(
    {
      botId: agentId,
      botName: 'NEXUS',
      mode: 'auto_fallback',
      primary: null,
      fallbacks: [],
      freePoolIds: [],
      useOpenRouterFreeAuto: true,
      params: { temperature: 0.4, maxTokens: 800 },
      messages: [
        { role: 'system', content: 'Odpowiadaj zwięźle po polsku (wiadomość na Telegram).' },
        { role: 'user', content: userText },
      ],
    },
    (ev) => {
      if (ev.type === 'delta') reply += ev.text;
    },
  );
  return reply.trim() || 'Brak odpowiedzi od modelu.';
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  opts?: {
    fetcher?: TelegramFetcher;
    chatRunner?: (agentId: string, text: string) => Promise<string>;
  },
): Promise<HandleUpdateResult> {
  const fetcher = opts?.fetcher ?? fetchPublicHttp;
  const token = getTelegramBotToken();
  const cfg = getTelegramConfig();

  const chatIdRaw = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
  if (chatIdRaw === undefined || chatIdRaw === null) {
    return { handled: false, rejected: true, reason: 'missing_chat_id' };
  }
  const chatId = String(chatIdRaw);
  const text = (update.message?.text ?? '').trim();

  // 1) One-time pairing command: /start <CODE>
  if (text.startsWith('/start ')) {
    const code = text.slice(7).trim();
    if (!verifyAndConsumePairingCode(code)) {
      return { handled: false, rejected: true, reason: 'invalid_pairing_code' };
    }
    saveTelegramConfig({ allowedChatId: chatId, enabled: true });
    const replyText = '✅ Sparowano! Ten czat jest teraz jedynym autoryzowanym kanałem NEXUS.';
    if (token) {
      await callTelegramApi(token, 'sendMessage', { chat_id: chatId, text: replyText }, fetcher).catch(() => {});
    }
    return { handled: true, action: 'paired', replyText };
  }

  // 2) HARD AUTHORIZATION GATE — reject every message and callback_query from unknown chat.id
  if (!cfg.allowedChatId || chatId !== cfg.allowedChatId) {
    return { handled: false, rejected: true, reason: 'unauthorized_chat' };
  }

  // 3) Inline button callback_query: approve:<id> / dismiss:<id>
  if (update.callback_query?.data) {
    const match = update.callback_query.data.match(/^(approve|dismiss):(.+)$/);
    if (!match) return { handled: false, reason: 'unknown_callback' };
    const action = match[1] as 'approve' | 'dismiss';
    const targetId = match[2].trim();
    const replyText = await resolveCallbackAction(action, targetId);
    if (token && update.callback_query.id) {
      await callTelegramApi(token, 'answerCallbackQuery', {
        callback_query_id: update.callback_query.id,
        text: replyText.slice(0, 180),
      }, fetcher).catch(() => {});
    }
    if (token) {
      await callTelegramApi(token, 'sendMessage', { chat_id: chatId, text: replyText }, fetcher).catch(() => {});
    }
    return { handled: true, action: `${action}:${targetId}`, replyText };
  }

  // 4) Authorized plain text message -> Smart Router
  if (text) {
    const runner = opts?.chatRunner ?? defaultChatRunner;
    const replyText = await runner(cfg.defaultAgentId, text);
    if (token) {
      await callTelegramApi(token, 'sendMessage', { chat_id: chatId, text: replyText.slice(0, 4000) }, fetcher).catch(() => {});
    }
    return { handled: true, action: 'chat', replyText };
  }

  return { handled: false, reason: 'empty_update' };
}

export function stopTelegramPolling(): void {
  pollingActive = false;
  if (pollingController) {
    pollingController.abort();
    pollingController = null;
  }
}

export function startTelegramPolling(): boolean {
  const cfg = getTelegramConfig();
  const token = getTelegramBotToken();
  if (!cfg.enabled || !token || !cfg.allowedChatId) return false;
  if (pollingActive) return true;
  pollingActive = true;
  pollingController = new AbortController();
  const signal = pollingController.signal;

  void (async () => {
    while (pollingActive && !signal.aborted) {
      try {
        const res = await callTelegramApi(
          token,
          'getUpdates',
          { offset: lastUpdateOffset, timeout: 20, allowed_updates: ['message', 'callback_query'] },
          fetchPublicHttp,
          signal,
        );
        if (res.ok && Array.isArray(res.result)) {
          for (const upd of res.result as TelegramUpdate[]) {
            if (typeof upd.update_id === 'number') lastUpdateOffset = upd.update_id + 1;
            await handleTelegramUpdate(upd);
          }
        } else {
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch {
        if (signal.aborted) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    pollingActive = false;
  })();
  return true;
}
