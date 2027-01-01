import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { runProcessAsync } from '../../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { probeMediaFile } from '../../media/video/mediaProbe.ts';
import { discoverVideoEnvironment } from '../../media/video/resolveDiscovery.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../media/vault/mediaVaultRepo.ts';
import { resolveVideoProjectsDir, saveVideoProject, saveVideoProjectMeta } from '../../motion-studio/projectStore.ts';
import type { CinematicSceneIR } from '../../motion-studio/sceneIrSchema.ts';
import { runVideoQualityGate } from '../../motion-studio/videoQualityGate.ts';
import { EdgeNeuralTts } from '../../nexus-live/edgeNeuralTts.ts';
import { LocalPiperTts } from '../../nexus-live/localPiperTts.ts';
import type { GeminiLang, GeminiWorkflowQualitySummary, GeminiWorkflowState } from './geminiStudioTypes.ts';

export async function synthesizeLocalVoiceover(params: {
  text: string;
  lang: GeminiLang;
  outputPath: string;
  approvedDirs: string[];
}): Promise<{ ok: boolean; path?: string; error?: string }> {
  killSwitch.assertAuthorized();
  const safeOut = validateApprovedPath(params.outputPath, params.approvedDirs);
  const cleanText = params.text.trim();
  if (!cleanText) return { ok: false, error: 'Empty voiceover script.' };

  let captured: { mimeType: string; buf: Buffer } | null = null;
  let notifyEnd: ((id?: string) => void) | null = null;

  const sendAudio = (payload: { playbackId: string; mimeType: string; dataBase64: string }) => {
    captured = { mimeType: payload.mimeType, buf: Buffer.from(payload.dataBase64, 'base64') };
    queueMicrotask(() => notifyEnd?.(payload.playbackId));
    return true;
  };
  const sendStop = () => undefined;

  const voice = params.lang === 'PL' ? 'pl-PL-ZofiaNeural' : 'en-US-AndrewNeural';
  const edge = new EdgeNeuralTts({ voice, sendAudio, sendStop });
  if (params.lang === 'PL') {
    const piper = new LocalPiperTts({ voice, sendAudio, sendStop, fallbackTts: edge });
    notifyEnd = (id) => piper.notifyPlaybackEnded(id);
    await piper.speak(cleanText, { voice });
  } else {
    notifyEnd = (id) => edge.notifyPlaybackEnded(id);
    await edge.speak(cleanText, { voice });
  }

  const audio = captured as { mimeType: string; buf: Buffer } | null;
  if (!audio || audio.buf.byteLength < 64) {
    return { ok: false, error: 'Local TTS did not produce audio output (verify Edge TTS / Piper).' };
  }

  fs.mkdirSync(path.dirname(safeOut), { recursive: true });
  if (audio.mimeType.includes('wav')) {
    fs.writeFileSync(safeOut, audio.buf);
    return { ok: true, path: safeOut };
  }

  const tmpMp3 = `${safeOut}.${randomUUID().slice(0, 6)}.mp3`;
  fs.writeFileSync(tmpMp3, audio.buf);
  try {
    const ffmpegBin = discoverVideoEnvironment().ffmpegPath ?? 'ffmpeg';
    const conv = await runProcessAsync(
      ffmpegBin,
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', tmpMp3, '-ar', '44100', '-ac', '1', safeOut],
      { timeoutMs: 60_000 },
    );
    if (!conv.ok || !fs.existsSync(safeOut)) {
      return { ok: false, error: conv.stderr || `FFmpeg WAV convert failed (code ${conv.code})` };
    }
    return { ok: true, path: safeOut };
  } finally {
    try { if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3); } catch { /* ignore */ }
  }
}

export function findLatestDownloadedFile(
  extensions: string[],
  sinceMs: number,
  downloadsDir?: string,
): string | null {
  const dir = path.resolve(downloadsDir ?? path.join(os.homedir(), 'Downloads'));
  if (!fs.existsSync(dir)) return null;
  const exts = new Set(extensions.map((e) => e.toLowerCase()));
  let best: { filePath: string; mtimeMs: number } | null = null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!exts.has(ext)) continue;
    const full = path.join(dir, entry.name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < sinceMs) continue;
    if (!best || stat.mtimeMs > best.mtimeMs) {
      best = { filePath: full, mtimeMs: stat.mtimeMs };
    }
  }
  return best?.filePath ?? null;
}

export interface FinalizeGeminiVideoResult {
  finalVideoPath: string;
  mediaAssetId: string;
  previewUrl: string;
  downloadUrl: string;
  qualityReport: GeminiWorkflowQualitySummary;
}

export async function finalizeGeminiWebVideo(params: {
  projectId: string;
  state: GeminiWorkflowState;
  rawVideoPath: string;
  approvedDirs: string[];
  projectsBaseDir?: string;
}): Promise<FinalizeGeminiVideoResult> {
  killSwitch.assertAuthorized();
  const safeRaw = validateApprovedPath(params.rawVideoPath, params.approvedDirs);
  if (!fs.existsSync(safeRaw)) {
    throw new Error(`Brak pliku wideo: ${path.basename(safeRaw)}`);
  }

  const rootDir = resolveVideoProjectsDir({ baseDir: params.projectsBaseDir });
  const projectDir = validateApprovedPath(path.join(rootDir, params.projectId), [rootDir]);
  fs.mkdirSync(projectDir, { recursive: true });
  const ffmpegBin = discoverVideoEnvironment().ffmpegPath ?? 'ffmpeg';
  const inputProbe = await probeMediaFile(safeRaw);

  let workingVideo = safeRaw;
  const hasVoiceover = params.state.config.voiceover
    && Boolean(params.state.voiceoverPath)
    && fs.existsSync(params.state.voiceoverPath!);

  if (hasVoiceover) {
    killSwitch.assertAuthorized();
    const safeVo = validateApprovedPath(params.state.voiceoverPath!, params.approvedDirs);
    const muxedPath = validateApprovedPath(path.join(projectDir, 'final_mixed.mp4'), [rootDir]);
    const args = inputProbe.hasAudio
      ? [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', workingVideo, '-i', safeVo,
          '-filter_complex', '[0:a]volume=-6dB[bg];[1:a]volume=1.0[vo];[bg][vo]amix=inputs=2:duration=first:dropout_transition=0[aout]',
          '-map', '0:v:0', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
          muxedPath,
        ]
      : [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', workingVideo, '-i', safeVo,
          '-map', '0:v:0', '-map', '1:a:0',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart',
          muxedPath,
        ];
    const mixRes = await runProcessAsync(ffmpegBin, args, { timeoutMs: 120_000 });
    if (mixRes.ok && fs.existsSync(muxedPath)) workingVideo = muxedPath;
  }

  const assPath = path.join(projectDir, 'captions.ass');
  const srtPath = path.join(projectDir, 'captions.srt');
  const subPath = fs.existsSync(assPath) ? assPath : fs.existsSync(srtPath) ? srtPath : null;
  if (params.state.config.captions && params.state.config.captionStyle === 'ass_srt' && subPath) {
    killSwitch.assertAuthorized();
    const burnedPath = validateApprovedPath(path.join(projectDir, 'final_subtitled.mp4'), [rootDir]);
    const escapedSub = subPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const subRes = await runProcessAsync(
      ffmpegBin,
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', workingVideo, '-vf', `subtitles='${escapedSub}'`, '-c:a', 'copy', '-movflags', '+faststart', burnedPath],
      { timeoutMs: 180_000 },
    );
    if (subRes.ok && fs.existsSync(burnedPath)) workingVideo = burnedPath;
  }

  const finalProbe = await probeMediaFile(workingVideo);
  const qa = await runVideoQualityGate({
    filePath: workingVideo,
    expectedWidth: finalProbe.width ?? 1080,
    expectedHeight: finalProbe.height ?? 1920,
    expectedFps: finalProbe.fps ?? 30,
    expectedDurationSec: finalProbe.durationSec ?? params.state.config.durationSec,
    expectAudio: Boolean(params.state.config.musicMode !== 'none' || hasVoiceover || finalProbe.hasAudio),
  });

  const storage = createDefaultStorageAdapter();
  const safeBase = sanitizeFilename(params.projectId).slice(0, 48) || 'gemini_reel';
  const filename = `${safeBase}_${randomUUID().slice(0, 6)}.mp4`;
  const relativePath = path.posix.join(getMediaSubdir('video'), `${randomUUID().slice(0, 8)}_${filename}`);
  const mp4Buf = await fs.promises.readFile(workingVideo);
  await storage.put(relativePath, mp4Buf, 'video/mp4');

  const asset = new MediaVaultRepository(getDatabase()).create({
    kind: 'video',
    filename,
    mimeType: 'video/mp4',
    sizeBytes: mp4Buf.byteLength,
    relativePath,
    storageProvider: storage.provider,
    prompt: params.state.config.topic,
    provider: 'gemini-web-pro',
  });
  const previewUrl = `/api/media/${asset.id}/preview`;
  const downloadUrl = `/api/media/${asset.id}/download`;

  const ir: CinematicSceneIR = {
    schemaVersion: 2,
    project: {
      title: params.state.config.topic.slice(0, 78) || params.projectId,
      durationSec: Math.min(30, Math.max(6, Math.round(finalProbe.durationSec ?? params.state.config.durationSec))),
      fps: 30,
      aspect: params.state.config.aspect,
      profile: 'standard_1080p',
    },
    style: { preset: 'maplibre_neon', primaryColor: '#38BDF8', accentColor: '#A78BFA', bgColor: '#060811', fontFamily: 'SF Pro Display' },
    scenes: [
      { type: 'kinetic_title', durationWeight: 1, headline: params.state.config.topic.slice(0, 60) || 'NEXUS Reel', backgroundStyle: 'aurora' },
      { type: 'progress_reveal', durationWeight: 1, label: 'Gemini Pro Web', fromPct: 0, toPct: 100, doneText: params.state.config.cta },
    ],
    transitions: ['zoom_blur'],
    sfx: [],
    socialCaptions: params.state.socialCaptions,
  };
  saveVideoProject(params.projectId, ir, { baseDir: params.projectsBaseDir });
  saveVideoProjectMeta(params.projectId, { lastRenderAssetId: asset.id, previewUrl, downloadUrl }, { baseDir: params.projectsBaseDir });

  return {
    finalVideoPath: workingVideo,
    mediaAssetId: asset.id,
    previewUrl,
    downloadUrl,
    qualityReport: { passed: qa.passed, issues: qa.issues, warnings: qa.warnings },
  };
}
