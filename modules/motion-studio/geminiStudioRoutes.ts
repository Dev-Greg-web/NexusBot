import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { EmergencyStopError } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import {
  CloudUnavailableError,
  type GeminiBackgroundMode,
  type GeminiCaptionStyle,
  type GeminiCtaType,
  type GeminiLang,
  type GeminiMusicMode,
  type GeminiPacing,
  type GeminiQualityPreset,
  type GeminiSfxIntensity,
  type GeminiSocialCaptions,
  type GeminiStudioConfig,
  type GeminiThreeDLevel,
} from '../integrations/gemini/geminiStudioTypes.ts';
import { deleteGeminiWorkflow, listGeminiWorkflows } from '../integrations/gemini/geminiStudioStore.ts';
import {
  advanceToStage2Music,
  attachMusicAndAdvanceToStage3,
  completeStage3Finalize,
  loadGeminiWorkflow,
  resumeAfterAuth,
  startGeminiWebWorkflow,
} from '../integrations/gemini/geminiStudioWorkflow.ts';
import { resolveVideoProjectsDir } from './projectStore.ts';
import { loadReelsPlan, setReelsPlanDayDone } from './reelsPlanParser.ts';
import { VALID_ASPECT_RATIOS, type MotionAspectRatio } from './motionTypes.ts';
import { getVideoStylePreset } from './videoStylePresets.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTS: Record<'music' | 'video' | 'reference', Set<string>> = {
  music: new Set(['.mp3', '.wav', '.m4a']),
  video: new Set(['.mp4', '.mov', '.webm']),
  reference: new Set(['.mp4', '.mov', '.webm', '.png', '.jpg', '.jpeg', '.webp']),
};

const VALID_QUALITIES = new Set<GeminiQualityPreset>(['preview_540p_30', 'fullhd_1080p_30', 'fullhd_1080p_60', 'uhd_1440p_4k']);
const VALID_BG_MODES = new Set<GeminiBackgroundMode>(['dynamic_contrast', 'solid_dark', 'solid_light', 'gradient_shader']);
const VALID_PACING = new Set<GeminiPacing>(['calm', 'balanced', 'viral', 'hyper_cut']);
const VALID_3D = new Set<GeminiThreeDLevel>(['off', 'subtle', 'full']);
const VALID_CTAS = new Set<GeminiCtaType>(['AUTO', 'DEMO', 'FEEDBACK', 'CONTRIBUTORS']);

function sendCloudUnavailable(res: ServerResponse, sendJson: SendJson): true {
  sendJson(res, 503, unavailableInCloudPayload(
    'gemini-video-studio',
    'Tryb Gemini Pro Web Video Studio (Chrome CDP + FFmpeg) jest niedostępny w trybie chmurowym. Uruchom lokalnie.',
  ));
  return true;
}

function handleRouteError(res: ServerResponse, sendJson: SendJson, err: unknown): void {
  if (err instanceof CloudUnavailableError) { sendCloudUnavailable(res, sendJson); return; }
  if (err instanceof EmergencyStopError) { sendJson(res, 423, { ok: false, error: err.message }); return; }
  sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
}

function parseStudioConfig(body: Record<string, unknown>): { ok: true; value: GeminiStudioConfig } | { ok: false; error: string } {
  const source = body.source === 'plan_90' ? 'plan_90' : 'custom';
  const day = body.day !== undefined ? Number(body.day) : undefined;
  let topic = String(body.topic ?? '').trim();
  let dayType = typeof body.dayType === 'string' ? body.dayType.trim() : undefined;
  let ctaRaw = String(body.cta ?? 'AUTO').toUpperCase();

  if (source === 'plan_90') {
    if (!Number.isInteger(day) || !day || day < 1 || day > 90) {
      return { ok: false, error: 'Wybierz poprawny dzień planu (Day 1–90).' };
    }
    if (!topic) {
      const match = loadReelsPlan().days.find((d) => d.day === day);
      if (match) {
        topic = match.topic;
        dayType = dayType || match.type;
        ctaRaw = String(body.cta ?? match.cta).toUpperCase();
      }
    }
  }
  if (topic.length < 3) return { ok: false, error: 'Temat rolki musi mieć minimum 3 znaki.' };

  const cta: GeminiCtaType = VALID_CTAS.has(ctaRaw as GeminiCtaType) ? (ctaRaw as GeminiCtaType) : 'AUTO';
  const aspectRaw = String(body.aspect ?? '9:16') as MotionAspectRatio;
  const aspect: MotionAspectRatio = VALID_ASPECT_RATIOS.includes(aspectRaw) ? aspectRaw : '9:16';
  const durRaw = Number(body.durationSec ?? 20);
  const durationSec = Number.isFinite(durRaw) ? Math.max(5, Math.min(120, Math.round(durRaw))) : 20;
  const language: GeminiLang = String(body.language ?? 'EN').toUpperCase() === 'PL' ? 'PL' : 'EN';
  const voiceoverLang: GeminiLang = String(body.voiceoverLang ?? language).toUpperCase() === 'PL' ? 'PL' : 'EN';
  const capRaw = String(body.captionStyle ?? 'kinetic_center');
  const captionStyle: GeminiCaptionStyle = capRaw === 'bottom_ass' || capRaw === 'ass_srt' ? capRaw : 'kinetic_center';
  const musicRaw = String(body.musicMode ?? 'lyria_web');
  const musicMode: GeminiMusicMode =
    musicRaw === 'custom_upload' || musicRaw === 'custom_file' || musicRaw === 'none' ? musicRaw : 'lyria_web';
  const sfxIntensity: GeminiSfxIntensity = body.sfxIntensity === 'subtle' ? 'subtle' : 'punchy';
  const qualityRaw = String(body.quality ?? 'fullhd_1080p_30') as GeminiQualityPreset;
  const quality: GeminiQualityPreset = VALID_QUALITIES.has(qualityRaw) ? qualityRaw : 'fullhd_1080p_30';
  const bgRaw = String(body.backgroundMode ?? 'dynamic_contrast') as GeminiBackgroundMode;
  const backgroundMode: GeminiBackgroundMode = VALID_BG_MODES.has(bgRaw) ? bgRaw : 'dynamic_contrast';
  const pacingRaw = String(body.pacing ?? 'viral') as GeminiPacing;
  const pacing: GeminiPacing = VALID_PACING.has(pacingRaw) ? pacingRaw : 'viral';
  const tdRaw = String(body.threeDLevel ?? 'full') as GeminiThreeDLevel;
  const threeDLevel: GeminiThreeDLevel = VALID_3D.has(tdRaw) ? tdRaw : 'full';
  const stylePresetId = getVideoStylePreset(typeof body.stylePresetId === 'string' ? body.stylePresetId : undefined).id;

  return {
    ok: true,
    value: {
      source, day: source === 'plan_90' ? day : undefined, dayType, topic, cta,
      captions: body.captions !== false, captionStyle,
      voiceover: body.voiceover === true, voiceoverLang,
      musicMode,
      customMusicPath: typeof body.customMusicPath === 'string' && body.customMusicPath.trim() ? body.customMusicPath.trim() : undefined,
      sfx: body.sfx !== false, sfxIntensity,
      aspect, durationSec, language, stylePresetId,
      customStyle: typeof body.customStyle === 'string' && body.customStyle.trim() ? body.customStyle.trim().slice(0, 600) : undefined,
      referenceFilePath: typeof body.referenceFilePath === 'string' && body.referenceFilePath.trim() ? body.referenceFilePath.trim() : undefined,
      quality, backgroundMode, pacing, threeDLevel,
      autoDeleteChat: body.autoDeleteBothChats !== false && body.autoDeleteChat !== false,
      autoDeleteBothChats: body.autoDeleteBothChats !== false && body.autoDeleteChat !== false,
    },
  };
}

function saveGeminiUpload(params: { projectId: string; kind: 'music' | 'video' | 'reference'; fileName: string; dataBase64: string }) {
  if (!SAFE_PROJECT_ID_RE.test(params.projectId)) throw new Error(`Invalid video projectId: "${params.projectId}"`);
  const cleanName = path.basename(params.fileName).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96) || 'upload.bin';
  const ext = path.extname(cleanName).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTS[params.kind].has(ext)) {
    throw new Error(`Nieobsługiwany format pliku "${ext}". Dozwolone: ${Array.from(ALLOWED_UPLOAD_EXTS[params.kind]).join(', ')}`);
  }
  const rawBase64 = params.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) throw new Error('Plik jest pusty.');
  const buf = Buffer.from(rawBase64, 'base64');
  if (buf.byteLength === 0 || buf.byteLength > MAX_UPLOAD_BYTES) throw new Error('Nieprawidłowy rozmiar pliku (limit 120 MB).');
  const rootDir = resolveVideoProjectsDir();
  const subdir = params.kind === 'music' ? 'audio' : params.kind === 'reference' ? 'refs' : 'raw';
  const targetDir = validateApprovedPath(path.join(rootDir, params.projectId, subdir), [rootDir]);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = validateApprovedPath(path.join(targetDir, `${randomUUID().slice(0, 8)}_${cleanName}`), [rootDir]);
  fs.writeFileSync(targetPath, buf);
  return { filePath: targetPath, fileName: cleanName, sizeBytes: buf.byteLength };
}

export async function handleGeminiStudioRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/motion/reels-plan') {
    const plan = loadReelsPlan();
    sendJson(res, 200, { ok: true, source: plan.source, days: plan.days });
    return true;
  }

  const planDayMatch = pathname.match(/^\/api\/motion\/reels-plan\/(\d+)$/);
  if (method === 'PATCH' && planDayMatch) {
    if (getRuntimeConfig().isCloud) return sendCloudUnavailable(res, sendJson);
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, { ok: true, day: setReelsPlanDayDone(Number(planDayMatch[1]), body.done === true) });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  if (!pathname.startsWith('/api/motion/gemini-web')) return false;

  if (method === 'GET' && pathname === '/api/motion/gemini-web/workflows') {
    try {
      sendJson(res, 200, { ok: true, workflows: listGeminiWorkflows() });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  const getWfMatch = pathname.match(/^\/api\/motion\/gemini-web\/workflows\/([^/]+)$/);
  if (method === 'GET' && getWfMatch) {
    try {
      const wf = loadGeminiWorkflow(decodeURIComponent(getWfMatch[1]));
      if (!wf) { sendJson(res, 404, { ok: false, error: 'Nie znaleziono przepływu Gemini Web.' }); return true; }
      sendJson(res, 200, { ok: true, workflow: wf });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  if (getRuntimeConfig().isCloud) return sendCloudUnavailable(res, sendJson);

  if (method === 'DELETE' && getWfMatch) {
    try {
      sendJson(res, 200, deleteGeminiWorkflow(decodeURIComponent(getWfMatch[1])));
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  if (method === 'POST' && pathname === '/api/motion/gemini-web/upload-staged') {
    try {
      const body = await readJsonBody(req);
      const kind = body.kind === 'reference' ? 'reference' : 'music';
      const uploaded = saveGeminiUpload({ projectId: '_staged', kind, fileName: String(body.fileName ?? ''), dataBase64: String(body.dataBase64 ?? '') });
      sendJson(res, 200, { ok: true, ...uploaded });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  if (method === 'POST' && pathname === '/api/motion/gemini-web/start') {
    try {
      const parsed = parseStudioConfig(await readJsonBody(req));
      if (!parsed.ok) { sendJson(res, 400, { ok: false, error: parsed.error }); return true; }
      const jobId = `gweb-${randomUUID().slice(0, 10)}`;
      sendJson(res, 202, { ok: true, accepted: true, jobId, status: 'started' });
      void startGeminiWebWorkflow(parsed.value)
        .then((workflow) => {
          emitTransientEvent({
            type: 'task.progress',
            taskId: jobId,
            agentId: 'gemini-web-studio',
            runId: jobId,
            summary: `Gemini Web workflow finished (${workflow.stage}).`,
          });
        })
        .catch((err) => {
          emitTransientEvent({
            type: 'task.progress',
            taskId: jobId,
            agentId: 'gemini-web-studio',
            runId: jobId,
            summary: `Gemini Web workflow error: ${err instanceof Error ? err.message : String(err)}`,
          });
        });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  const actionMatch = pathname.match(/^\/api\/motion\/gemini-web\/([^/]+)\/(resume-auth|stage-2|stage-3|finalize|upload)$/);
  if (method === 'POST' && actionMatch) {
    const projectId = decodeURIComponent(actionMatch[1]);
    const action = actionMatch[2];
    try {
      const body = await readJsonBody(req);
      if (action === 'upload') {
        const kind = body.kind === 'video' ? 'video' : body.kind === 'reference' ? 'reference' : 'music';
        sendJson(res, 200, { ok: true, ...saveGeminiUpload({ projectId, kind, fileName: String(body.fileName ?? ''), dataBase64: String(body.dataBase64 ?? '') }) });
        return true;
      }
      const workflow = action === 'resume-auth'
        ? await resumeAfterAuth(projectId, undefined, { reload: body.reload === true })
        : action === 'stage-2'
          ? await advanceToStage2Music(projectId, {
              responseText: typeof body.responseText === 'string' ? body.responseText : undefined,
              musicPrompt: typeof body.musicPrompt === 'string' ? body.musicPrompt : undefined,
              voiceoverScript: typeof body.voiceoverScript === 'string' ? body.voiceoverScript : undefined,
              customMusicPath: typeof body.customMusicPath === 'string' ? body.customMusicPath : undefined,
            })
          : action === 'stage-3'
            ? await attachMusicAndAdvanceToStage3(projectId, {
                musicFilePath: typeof body.musicFilePath === 'string' ? body.musicFilePath : undefined,
                autoDetectDownload: body.autoDetectDownload === true,
              })
            : await completeStage3Finalize(projectId, {
                videoFilePath: typeof body.videoFilePath === 'string' ? body.videoFilePath : undefined,
                autoDetectDownload: body.autoDetectDownload === true,
                captionsText: typeof body.captionsText === 'string' ? body.captionsText : undefined,
                socialCaptions: (body.socialCaptions && typeof body.socialCaptions === 'object') ? (body.socialCaptions as GeminiSocialCaptions) : undefined,
              });
      sendJson(res, 200, { ok: true, workflow });
    } catch (err) { handleRouteError(res, sendJson, err); }
    return true;
  }

  return false;
}
