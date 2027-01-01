import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { authorizeReadRequest, authorizeStateChangingRequest } from '../../shared/security/sessionAuth.ts';
import { GEMINI_LIVE_WARNING_TEXT } from './liveCostPolicy.ts';
import { handoffLiveToOrchestrator } from './liveOrchestratorHandoff.ts';
import { liveSessionManager, type LiveSessionManager } from './liveSessionManager.ts';
import { LocalWhisperStt } from './localWhisperStt.ts';
import { handleLiveVoiceSettingsRoutes } from './liveVoiceSettingsRoutes.ts';
import { isRecord, type LiveAnnotation, type LiveSessionConfig } from './liveTypes.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export interface LiveRouteDeps {
  sessionManager?: LiveSessionManager;
}

function isValidAnnotation(raw: unknown): raw is LiveAnnotation {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.id === 'string' &&
    (raw.kind === 'box' || raw.kind === 'arrow' || raw.kind === 'label' || raw.kind === 'pulse') &&
    typeof raw.x === 'number' &&
    Number.isFinite(raw.x) &&
    typeof raw.y === 'number' &&
    Number.isFinite(raw.y)
  );
}

export async function handleLiveRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  deps: LiveRouteDeps = {},
): Promise<boolean> {
  if (!path.startsWith('/api/live/')) return false;
  const manager = deps.sessionManager ?? liveSessionManager;

  if (!getRuntimeConfig().isCloud) {
    const isRead = method === 'GET';
    const auth = isRead ? authorizeReadRequest(req) : authorizeStateChangingRequest(req);
    if (!auth.ok) {
      sendJson(res, auth.status, { error: auth.error });
      return true;
    }
  }

  if (await handleLiveVoiceSettingsRoutes(method, path, req, res, readJsonBody, sendJson)) return true;

  if (method === 'GET' && path === '/api/live/status') {
    sendJson(res, 200, {
      snapshot: manager.getSnapshot(),
      annotations: manager.getAnnotations(),
      transcript: manager.getTranscript(50),
    });
    return true;
  }

  if (method === 'GET' && path === '/api/live/warning') {
    sendJson(res, 200, { warning: GEMINI_LIVE_WARNING_TEXT });
    return true;
  }

  if (method === 'POST' && path === '/api/live/session/start') {
    const body = await readJsonBody(req);
    const config = isRecord(body.config) ? (body.config as Partial<LiveSessionConfig>) : undefined;
    const retry = body.retry === true;
    const snapshot = manager.startOrRestore(config, { retry });
    sendJson(res, 200, { snapshot });
    return true;
  }

  if (method === 'POST' && path === '/api/live/session/stop') {
    const body = await readJsonBody(req);
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'stopped_by_user';
    const snapshot = manager.stop(reason);
    sendJson(res, 200, { snapshot });
    return true;
  }

  if (method === 'PUT' && path === '/api/live/config') {
    const body = await readJsonBody(req);
    const patch = isRecord(body.patch) ? body.patch : body;
    const snapshot = manager.updateConfig(patch as Partial<LiveSessionConfig>);
    sendJson(res, 200, { snapshot });
    return true;
  }

  if (method === 'POST' && path === '/api/live/barge-in') {
    const body = await readJsonBody(req);
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'user_barge_in';
    const snapshot = manager.bargeIn(reason);
    sendJson(res, 200, { snapshot });
    return true;
  }

  if (method === 'POST' && path === '/api/live/consent') {
    const body = await readJsonBody(req);
    if (typeof body.granted !== 'boolean') {
      sendJson(res, 400, { error: 'Pole "granted" (boolean) jest wymagane.' });
      return true;
    }
    const result = manager.setDesktopConsent(body.granted);
    sendJson(res, result.ok ? 200 : 409, {
      ok: result.ok,
      snapshot: result.snapshot,
      ...(result.reason ? { error: result.reason } : {}),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/live/handoff') {
    const body = await readJsonBody(req);
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      sendJson(res, 400, { error: 'Pole "prompt" jest wymagane do przekazania zadania.' });
      return true;
    }
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : undefined;
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined;
    const result = handoffLiveToOrchestrator({
      prompt,
      agentId,
      idempotencyKey,
      sessionManager: manager,
    });
    sendJson(res, 201, {
      taskId: result.task.id,
      task: result.task,
      created: result.created,
      releasedDesktop: result.releasedDesktop,
      liveRemainsActive: result.liveRemainsActive,
      snapshot: manager.getSnapshot(),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/live/text') {
    const body = await readJsonBody(req);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      sendJson(res, 400, { error: 'Pole "text" nie może być puste.' });
      return true;
    }
    if (manager.getSnapshot().state === 'IDLE' || manager.getSnapshot().state === 'ENDED') {
      manager.startOrRestore();
    }
    const entry = manager.addTranscript({
      role: 'user',
      source: 'text',
      text,
      final: true,
    });
    sendJson(res, 200, { entry, snapshot: manager.getSnapshot() });
    return true;
  }

  if (method === 'POST' && path === '/api/live/annotate') {
    const body = await readJsonBody(req);
    const candidate = isRecord(body.annotation) ? body.annotation : body;
    if (!isValidAnnotation(candidate)) {
      sendJson(res, 400, { error: 'Nieprawidłowy format adnotacji (wymagane: id, kind, x, y).' });
      return true;
    }
    const annotation = manager.addAnnotation(candidate);
    sendJson(res, 200, { annotation, annotations: manager.getAnnotations() });
    return true;
  }

  if (method === 'POST' && path === '/api/live/annotations/clear') {
    manager.clearAnnotations();
    sendJson(res, 200, { annotations: [] });
    return true;
  }

  if (method === 'POST' && path === '/api/live/transcribe') {
    if (!getRuntimeConfig().capabilities.localVoiceBinariesEnabled) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'local_voice_binaries',
          'Lokalne binaria głosowe (Piper/Whisper) są niedostępne w trybie chmurowym.',
        ),
      );
      return true;
    }
    const body = await readJsonBody(req);
    const b64 = typeof body.pcm16Base64 === 'string' ? body.pcm16Base64.trim() : '';
    const language = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : 'pl';
    if (!b64) {
      sendJson(res, 400, { ok: false, error: 'Missing pcm16Base64 audio payload.' });
      return true;
    }
    const pcm16 = Buffer.from(b64, 'base64');
    const stt = new LocalWhisperStt({ language });
    const result = await stt.transcribe(pcm16, { language });
    sendJson(res, result.ok ? 200 : 503, result);
    return true;
  }

  sendJson(res, 404, { error: `Unknown live endpoint: ${method} ${path}` });
  return true;
}
