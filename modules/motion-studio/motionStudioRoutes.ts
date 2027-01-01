import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import {
  cancelMotionJob,
  createMotionJob,
  finishMotionJob,
  getMotionJob,
  subscribeMotionJob,
  updateMotionJobStage,
} from './motionJobStore.ts';
import { handleGeminiStudioRoutes } from './geminiStudioRoutes.ts';
import { handleMotionProjectRoutes } from './motionStudioProjectRoutes.ts';
import { runMotionStudioJob } from './motionStudioRunner.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  DEFAULT_MOTION_PROFILE,
  DEFAULT_MOTION_PROVIDER,
  VALID_ASPECT_RATIOS,
  VALID_FPS,
  VALID_QUALITY_PROFILES,
  type MotionAspectRatio,
  type MotionFps,
  type MotionGenerateRequest,
  type MotionQualityProfile,
} from './motionTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

const VALID_PROVIDERS = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'antigravity', 'ollama']);
const VALID_EFFORTS = new Set<ReasoningEffort>(['minimal', 'low', 'medium', 'high', 'xhigh']);

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function attachSseStream(req: IncomingMessage, res: ServerResponse, jobId: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  const current = getMotionJob(jobId);
  if (current) {
    writeSse(res, 'job', current);
    if (current.stage === 'done' || current.stage === 'failed') {
      writeSse(res, 'result', current.result ?? { ok: false, error: current.error ?? 'Unknown error' });
      res.end();
      return;
    }
  }
  const unsubscribe = subscribeMotionJob(jobId, (event, record) => {
    if (event === 'stage') {
      writeSse(res, 'stage', record);
    } else {
      writeSse(res, 'result', record.result ?? { ok: false, error: record.error ?? 'Unknown error' });
      unsubscribe();
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });
  req.on('close', () => {
    unsubscribe();
  });
}

function parseGenerateRequest(body: Record<string, unknown>): { ok: true; value: MotionGenerateRequest } | { ok: false; error: string } {
  const prompt = String(body.prompt ?? '').trim();
  if (prompt.length < 3) {
    return { ok: false, error: 'Pole „Opisz film / pomysł” musi mieć minimum 3 znaki.' };
  }
  const rawAspect = String(body.aspectRatio ?? '9:16').trim() as MotionAspectRatio;
  if (!VALID_ASPECT_RATIOS.includes(rawAspect)) {
    return { ok: false, error: `Nieobsługiwany format: ${rawAspect}. Dozwolone: 9:16, 16:9, 1:1.` };
  }
  const rawDuration = Number(body.durationSec ?? 12);
  if (!Number.isFinite(rawDuration) || rawDuration < 6 || rawDuration > 30) {
    return { ok: false, error: `Nieobsługiwana długość: ${rawDuration}s. Dozwolone: 6–30s.` };
  }
  const durationSec = Math.round(rawDuration);
  const rawFps = Number(body.fps ?? 30) as MotionFps;
  if (!VALID_FPS.includes(rawFps)) {
    return { ok: false, error: `Nieobsługiwane FPS: ${rawFps}. Dozwolone: 30 lub 60.` };
  }
  const rawProfile = typeof body.profile === 'string' ? body.profile.trim() : '';
  const profile: MotionQualityProfile = VALID_QUALITY_PROFILES.includes(rawProfile as MotionQualityProfile)
    ? (rawProfile as MotionQualityProfile)
    : DEFAULT_MOTION_PROFILE;
  const rawProvider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
  const provider: ProviderId = VALID_PROVIDERS.has(rawProvider as ProviderId)
    ? (rawProvider as ProviderId)
    : DEFAULT_MOTION_PROVIDER;
  const modelId = typeof body.modelId === 'string' && body.modelId.trim()
    ? body.modelId.trim()
    : DEFAULT_MOTION_MODEL;
  const rawEffort = typeof body.effort === 'string' ? body.effort.trim().toLowerCase() : '';
  const effort: ReasoningEffort = VALID_EFFORTS.has(rawEffort as ReasoningEffort)
    ? (rawEffort as ReasoningEffort)
    : DEFAULT_MOTION_EFFORT;
  const maxIterRaw = Number(body.maxVisionIterations ?? 3);
  const maxVisionIterations = Number.isFinite(maxIterRaw) ? Math.max(1, Math.min(3, Math.round(maxIterRaw))) : 3;
  const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : undefined;
  const musicPath = typeof body.musicPath === 'string' && body.musicPath.trim() ? body.musicPath.trim() : undefined;
  const segmented = body.segmented === true;

  return {
    ok: true,
    value: {
      prompt,
      aspectRatio: rawAspect,
      durationSec,
      fps: rawFps,
      profile,
      enableSfx: body.enableSfx !== false,
      provider,
      modelId,
      effort,
      maxVisionIterations,
      projectId,
      musicPath,
      segmented,
    },
  };
}

export async function handleMotionStudioRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/motion')) return false;

  if (await handleMotionProjectRoutes(method, pathname, req, res, readJsonBody, sendJson)) {
    return true;
  }
  if (await handleGeminiStudioRoutes(method, pathname, req, res, readJsonBody, sendJson)) {
    return true;
  }

  if (method === 'POST' && pathname === '/api/motion/generate') {
    if (getRuntimeConfig().isCloud) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'motion-studio',
          'NEXUS Motion Studio (render Remotion/Chromium) jest niedostępny w trybie chmurowym (limit pamięci Render). Uruchom lokalnie.',
        ),
      );
      return true;
    }

    const body = await readJsonBody(req);
    const parsed = parseGenerateRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error });
      return true;
    }

    const jobReq = parsed.value;
    const { record, controller } = createMotionJob({
      prompt: jobReq.prompt,
      modelId: jobReq.modelId ?? DEFAULT_MOTION_MODEL,
      effort: jobReq.effort ?? DEFAULT_MOTION_EFFORT,
      maxVisionIterations: jobReq.maxVisionIterations ?? 3,
    });

    void runMotionStudioJob(jobReq, {
      jobId: record.id,
      signal: controller.signal,
      onStage: (ev) => updateMotionJobStage(record.id, ev),
    })
      .then((result) => finishMotionJob(record.id, result))
      .catch((err) => finishMotionJob(record.id, { ok: false, error: err instanceof Error ? err.message : String(err) }));

    const wantStream = body.stream === true || String(req.headers.accept ?? '').includes('text/event-stream');
    if (wantStream) {
      attachSseStream(req, res, record.id);
      return true;
    }

    sendJson(res, 202, {
      ok: true,
      jobId: record.id,
      statusUrl: `/api/motion/status/${record.id}`,
      job: record,
    });
    return true;
  }

  const statusMatch = pathname.match(/^\/api\/motion\/status\/([^/]+)$/);
  if (method === 'GET' && statusMatch) {
    const jobId = decodeURIComponent(statusMatch[1]);
    const record = getMotionJob(jobId);
    if (!record) {
      sendJson(res, 404, { ok: false, error: 'Nie znaleziono zadania Motion Studio.' });
      return true;
    }
    const wantStream = searchParams.get('stream') === '1' || String(req.headers.accept ?? '').includes('text/event-stream');
    if (wantStream) {
      attachSseStream(req, res, jobId);
      return true;
    }
    sendJson(res, 200, { ok: true, job: record });
    return true;
  }

  const cancelMatch = pathname.match(/^\/api\/motion\/cancel\/([^/]+)$/);
  if (method === 'POST' && cancelMatch) {
    const jobId = decodeURIComponent(cancelMatch[1]);
    const cancelled = cancelMotionJob(jobId);
    sendJson(res, cancelled ? 200 : 404, { ok: cancelled, jobId });
    return true;
  }

  return false;
}
