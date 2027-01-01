import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  sendTelegramProactiveMessage,
  startTelegramPolling,
  stopTelegramPolling,
} from '../../../modules/integrations/telegram/telegramBridge.ts';
import {
  createTelegramPairingCode,
  getTelegramStatus,
  saveTelegramBotToken,
  saveTelegramConfig,
} from '../../../modules/integrations/telegram/telegramConfigStore.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleTelegramRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  sendJson: SendJson,
  readJsonBody: ReadJsonBody,
): Promise<boolean> {
  if (!pathname.startsWith('/api/integrations/telegram/')) return false;

  if (method === 'GET' && pathname === '/api/integrations/telegram/status') {
    sendJson(res, 200, getTelegramStatus());
    return true;
  }

  if (method === 'PUT' && pathname === '/api/integrations/telegram/config') {
    const body = await readJsonBody(req);
    if (typeof body.botToken === 'string' && body.botToken.trim()) {
      saveTelegramBotToken(body.botToken.trim());
    }
    saveTelegramConfig({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      allowedChatId: body.allowedChatId === null || typeof body.allowedChatId === 'string'
        ? body.allowedChatId
        : undefined,
      botUsername: body.botUsername === null || typeof body.botUsername === 'string'
        ? body.botUsername
        : undefined,
      notifyBriefings: typeof body.notifyBriefings === 'boolean' ? body.notifyBriefings : undefined,
      notifyApprovals: typeof body.notifyApprovals === 'boolean' ? body.notifyApprovals : undefined,
      defaultAgentId: typeof body.defaultAgentId === 'string' ? body.defaultAgentId : undefined,
    });
    const status = getTelegramStatus();
    if (status.enabled && status.configured && status.allowedChatId) {
      startTelegramPolling();
    } else {
      stopTelegramPolling();
    }
    sendJson(res, 200, status);
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/telegram/pair') {
    const pairing = createTelegramPairingCode();
    sendJson(res, 200, pairing);
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/telegram/test') {
    const result = await sendTelegramProactiveMessage('Cześć Grzegorz 👋 Połączenie z NEXUS działa!', {
      forceSend: true,
    });
    sendJson(res, result.ok ? 200 : 400, result.ok
      ? { ok: true }
      : { ok: false, error: result.skipped ? 'Skonfiguruj botToken oraz allowedChatId.' : 'Telegram API odrzuciło wysyłkę.' });
    return true;
  }

  return false;
}
