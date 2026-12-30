import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { generateImageCascade, generateVideoCascade } from './mediaGenRouter.ts';
import { attachApprovedBroll, suggestBrollCues, type TranscriptSegment } from './brollSuggestions.ts';
import type { BrollSuggestion } from './mediaGenTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleMediaGenRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/media/generate/') && !pathname.startsWith('/api/media/broll/')) {
    return false;
  }
  const db = getDatabase();

  if (method === 'POST' && pathname === '/api/media/generate/image') {
    const b = await readJsonBody(req);
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt) { sendJson(res, 400, { error: 'prompt is required.' }); return true; }
    const result = await generateImageCascade(db, {
      prompt,
      aspectRatio: typeof b.aspectRatio === 'string' ? b.aspectRatio : undefined,
    });
    sendJson(res, result.ok ? 200 : 503, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/generate/video') {
    const b = await readJsonBody(req);
    if (b.confirmedCost !== true) {
      sendJson(res, 409, {
        ok: false,
        code: 'COST_CONFIRMATION_REQUIRED',
        error: 'Video generation consumes Flow credits. Pass confirmedCost: true after user approval.',
      });
      return true;
    }
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt) { sendJson(res, 400, { error: 'prompt is required.' }); return true; }
    const result = await generateVideoCascade(db, {
      prompt,
      durationSec: typeof b.durationSec === 'number' ? b.durationSec : undefined,
      aspectRatio: typeof b.aspectRatio === 'string' ? b.aspectRatio : undefined,
      confirmedCost: true,
      recover: Boolean(b.recover),
    });
    sendJson(res, result.ok ? 200 : 503, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/broll/suggest') {
    const b = await readJsonBody(req);
    const segments = Array.isArray(b.segments) ? (b.segments as TranscriptSegment[]) : [];
    sendJson(res, 200, { suggestions: suggestBrollCues(segments) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/broll/attach') {
    const b = await readJsonBody(req);
    const planPath = String(b.planPath ?? '').trim();
    const videoAssetId = String(b.videoAssetId ?? '').trim();
    const suggestion = b.suggestion as BrollSuggestion | undefined;
    if (!planPath || !videoAssetId || !suggestion) {
      sendJson(res, 400, { error: 'planPath, videoAssetId, and suggestion are required.' });
      return true;
    }
    const result = attachApprovedBroll(planPath, suggestion, videoAssetId);
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  return false;
}
