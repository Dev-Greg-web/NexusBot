import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  checkPriceWatchersOnce,
  createPriceWatcher,
  deletePriceWatcher,
  listPriceWatchers,
} from '../../../modules/proactive/priceWatcher.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleProactiveWatcherRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (pathname === '/api/proactive/watchers') {
    if (method === 'GET') {
      const watchers = await listPriceWatchers();
      sendJson(res, 200, { watchers });
      return true;
    }
    if (method === 'POST') {
      const b = await readJsonBody(req);
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const url = typeof b.url === 'string' ? b.url.trim() : '';
      if (!url) {
        sendJson(res, 400, { error: 'Pole url jest wymagane.' });
        return true;
      }
      const targetPrice =
        typeof b.targetPrice === 'number'
          ? b.targetPrice
          : typeof b.targetPrice === 'string' && b.targetPrice.trim() !== ''
            ? Number(b.targetPrice)
            : null;
      const currency = typeof b.currency === 'string' ? b.currency : 'PLN';
      try {
        const watcher = await createPriceWatcher({
          title,
          url,
          targetPrice: targetPrice !== null && Number.isFinite(targetPrice) ? targetPrice : null,
          currency,
        });
        sendJson(res, 201, { watcher });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Nieprawidłowy URL.' });
      }
      return true;
    }
  }

  if (method === 'POST' && pathname === '/api/proactive/watchers/check') {
    const result = await checkPriceWatchersOnce();
    sendJson(res, 200, result);
    return true;
  }

  const deleteMatch = pathname.match(/^\/api\/proactive\/watchers\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const deleted = await deletePriceWatcher(decodeURIComponent(deleteMatch[1]));
    sendJson(res, deleted ? 200 : 404, deleted ? { ok: true } : { error: 'Nie znaleziono obserwatora.' });
    return true;
  }

  return false;
}
