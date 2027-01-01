import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { createMotionJob, finishMotionJob, updateMotionJobStage } from './motionJobStore.ts';
import { runMotionStudioJob } from './motionStudioRunner.ts';
import {
  listProjectRevisions,
  recordProjectRevision,
  undoProjectRevision,
} from './projectRevisions.ts';
import { saveProjectUploadedFile } from './motionStudioUpload.ts';
import { deleteVideoProject, listVideoProjects, loadVideoProject, loadVideoProjectMeta, saveVideoProject } from './projectStore.ts';
import { analyzeProjectReferences } from './referenceAnalyzer.ts';
import { getSceneStableId } from './sceneCache.ts';
import { CinematicSceneIRSchema, CinematicSceneSchema, type CinematicSceneIR } from './sceneIrSchema.ts';
import { DEFAULT_MOTION_EFFORT, DEFAULT_MOTION_MODEL } from './motionTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

function startSegmentedRerender(projectId: string, ir: CinematicSceneIR, prompt: string) {
  const { record, controller } = createMotionJob({
    prompt,
    modelId: DEFAULT_MOTION_MODEL,
    effort: DEFAULT_MOTION_EFFORT,
    maxVisionIterations: 1,
  });

  void runMotionStudioJob(
    {
      prompt,
      aspectRatio: ir.project.aspect,
      durationSec: ir.project.durationSec,
      fps: ir.project.fps,
      profile: ir.project.profile,
      enableSfx: ir.sfx.length > 0 || (ir.audioTracks?.length ?? 0) > 0,
      projectId,
      segmented: true,
    },
    {
      jobId: record.id,
      signal: controller.signal,
      onStage: (ev) => updateMotionJobStage(record.id, ev),
      deps: {
        directSceneIr: async () => ({
          ir,
          provider: 'gemini',
          modelId: DEFAULT_MOTION_MODEL,
          repairAttempts: 0,
        }),
        skipRevisions: true,
      },
    },
  )
    .then((result) => finishMotionJob(record.id, result))
    .catch((err) =>
      finishMotionJob(record.id, { ok: false, error: err instanceof Error ? err.message : String(err) }),
    );

  return record;
}

export async function handleMotionProjectRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/motion/projects')) return false;

  if (method === 'GET' && pathname === '/api/motion/projects') {
    const projects = listVideoProjects();
    sendJson(res, 200, { ok: true, projects });
    return true;
  }

  const getMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)$/);
  if (method === 'GET' && getMatch) {
    const projectId = decodeURIComponent(getMatch[1]);
    try {
      const ir = loadVideoProject(projectId);
      if (!ir) {
        sendJson(res, 404, { ok: false, error: 'Nie znaleziono projektu wideo.' });
        return true;
      }
      const revisions = listProjectRevisions(projectId);
      const meta = loadVideoProjectMeta(projectId);
      sendJson(res, 200, {
        ok: true,
        projectId,
        project: ir,
        revisions,
        lastRenderAssetId: meta?.lastRenderAssetId,
        previewUrl: meta?.previewUrl,
        downloadUrl: meta?.downloadUrl,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const patchSceneMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)\/scenes\/([^/]+)$/);
  if (method === 'PATCH' && patchSceneMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'motion-studio',
          'Edycja i ponowny render scen Motion Studio są niedostępne w trybie chmurowym.',
        ),
      );
      return true;
    }

    const projectId = decodeURIComponent(patchSceneMatch[1]);
    const sceneId = decodeURIComponent(patchSceneMatch[2]);
    const body = await readJsonBody(req);

    try {
      const current = loadVideoProject(projectId);
      if (!current) {
        sendJson(res, 404, { ok: false, error: 'Nie znaleziono projektu wideo.' });
        return true;
      }
      const idx = current.scenes.findIndex((s, i) => getSceneStableId(s, i) === sceneId);
      if (idx === -1) {
        sendJson(res, 404, { ok: false, error: `Nie znaleziono sceny "${sceneId}".` });
        return true;
      }
      const patchRaw = (body.scene && typeof body.scene === 'object' ? body.scene : body) as Record<string, unknown>;
      const mergedScene = { ...current.scenes[idx], ...patchRaw, id: sceneId };
      const parsedScene = CinematicSceneSchema.safeParse(mergedScene);
      if (!parsedScene.success) {
        sendJson(res, 400, {
          ok: false,
          error: parsedScene.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
        return true;
      }
      const nextScenes = [...current.scenes];
      nextScenes[idx] = parsedScene.data;
      const nextIr = CinematicSceneIRSchema.parse({ ...current, scenes: nextScenes });
      const saved = saveVideoProject(projectId, nextIr);
      const summary = typeof body.summary === 'string' && body.summary.trim()
        ? body.summary.trim()
        : `Updated scene ${sceneId}`;
      const rev = recordProjectRevision(projectId, nextIr, summary);
      const rerenderJob = body.rerender === true
        ? startSegmentedRerender(projectId, nextIr, `Re-render scene ${sceneId}`)
        : undefined;

      sendJson(res, 200, {
        ok: true,
        projectId,
        saved,
        revision: rev.receipt,
        project: nextIr,
        jobId: rerenderJob?.id,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const undoMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)\/undo$/);
  if (method === 'POST' && undoMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'motion-studio',
          'Cofanie zmian z re-renderem Motion Studio jest niedostępne w trybie chmurowym.',
        ),
      );
      return true;
    }

    const projectId = decodeURIComponent(undoMatch[1]);
    const body = await readJsonBody(req);
    try {
      const result = undoProjectRevision(projectId);
      if (!result.ok) {
        sendJson(res, 409, { ok: false, error: result.error });
        return true;
      }
      const rerenderJob = body.rerender === true
        ? startSegmentedRerender(projectId, result.ir, `Undo to rev ${result.restoredRev}`)
        : undefined;
      sendJson(res, 200, {
        ok: true,
        projectId,
        undoneRev: result.undoneRev,
        restoredRev: result.restoredRev,
        receipt: result.receipt,
        project: result.ir,
        jobId: rerenderJob?.id,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const analyzeMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)\/analyze-reference$/);
  if (method === 'POST' && analyzeMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'motion-studio',
          'Analiza referencji wideo (FFmpeg/multimodal) jest niedostępna w trybie chmurowym.',
        ),
      );
      return true;
    }

    const projectId = decodeURIComponent(analyzeMatch[1]);
    const body = await readJsonBody(req);
    const referencePaths = Array.isArray(body.referencePaths)
      ? body.referencePaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : [];
    try {
      const styleProfile = await analyzeProjectReferences({ projectId, referencePaths });
      sendJson(res, 200, { ok: true, projectId, styleProfile });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const uploadMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)\/upload$/);
  if (method === 'POST' && uploadMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(res, 503, unavailableInCloudPayload('motion-studio', 'Przesyłanie plików wideo/audio jest niedostępne w trybie chmurowym.'));
      return true;
    }
    const projectId = decodeURIComponent(uploadMatch[1]);
    const body = await readJsonBody(req);
    const kind = body.kind === 'music' ? 'music' : 'reference';
    const fileName = typeof body.fileName === 'string' ? body.fileName : '';
    const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';
    try {
      const uploaded = saveProjectUploadedFile({ projectId, kind, fileName, dataBase64 });
      sendJson(res, 200, { ok: true, ...uploaded });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const deleteMatch = pathname.match(/^\/api\/motion\/projects\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(res, 503, unavailableInCloudPayload('motion-studio', 'Usuwanie projektów Motion Studio jest niedostępne w trybie chmurowym.'));
      return true;
    }
    const projectId = decodeURIComponent(deleteMatch[1]);
    try {
      const deleted = deleteVideoProject(projectId);
      sendJson(res, deleted ? 200 : 404, { ok: deleted, projectId, error: deleted ? undefined : 'Nie znaleziono projektu wideo.' });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
}
