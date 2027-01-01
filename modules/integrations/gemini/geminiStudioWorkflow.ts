import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getRuntimeConfig } from '../../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { chromeAuthBarrier } from '../../browser/chromeAuthBarrier.ts';
import { chromeSessionManager, type ChromeSessionManager } from '../../browser/chromeSessionManager.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { ensureProjectDownloadDir, resolveAutonomousStage2Music } from './geminiAutonomous.ts';
import { downloadGeminiTaskVideoMp4 } from './geminiVideoDownload.ts';
import { attachFileToGeminiComposer, detectAndSelectTaskModeIfPresent, openNewGeminiChat } from './geminiCdpAttach.ts';
import { clickGeminiTaskMode, deleteActiveGeminiChat, reloadGeminiTab, selectGeminiTaskMode } from './geminiCdpActions.ts';
import { getActiveGeminiUrl, waitForGeminiResponseAndRead } from './geminiCdpReader.ts';
import { emitGeminiGuide } from './geminiGuideEmitter.ts';
import { deleteGeminiChatByUrl } from './geminiPdfDownload.ts';
import { saveGeminiPromptbookMarkdown } from './geminiPromptbook.ts';
import { finalizeGeminiWebVideo, findLatestDownloadedFile, synthesizeLocalVoiceover } from './geminiStudioMedia.ts';
import { buildAutonomous3DReelPrompt, buildStep3RenderPrompt, extractTaggedBlock, parseSocialCaptionsFromText } from './geminiStudioPrompt.ts';
import {
  GEMINI_APP_URL, getApprovedDirs, loadGeminiWorkflow, requireGeminiWorkflow, resolveWorkflowFile,
  saveGeminiWorkflow, tryPastePromptIntoTab, type GeminiAuthBarrierLike, type GeminiChromeLike, type GeminiWorkflowDeps,
} from './geminiStudioStore.ts';
import { CloudUnavailableError, type GeminiSocialCaptions, type GeminiStudioConfig, type GeminiWorkflowState } from './geminiStudioTypes.ts';
import { loadNexusReelDirectorSkill } from './nexusReelDirectorSkill.ts';

export { loadGeminiWorkflow, saveGeminiWorkflow };
export type { GeminiAuthBarrierLike, GeminiChromeLike, GeminiWorkflowDeps };

const VPN_AUTH_GUIDE = 'Zaloguj się i włącz VPN (np. USA), następnie kliknij „Sprawdź i Start”.';

function assertLocalAndAuthorized(): void {
  if (getRuntimeConfig().isCloud) throw new CloudUnavailableError();
  killSwitch.assertAuthorized();
}

function saveAuthBlocked(state: GeminiWorkflowState, targetId: string, kind: NonNullable<GeminiWorkflowState['authState']>['kind'], url: string, reason: string | undefined, deps?: GeminiWorkflowDeps) {
  emitGeminiGuide(state.projectId, 'auth');
  return saveGeminiWorkflow({
    ...state, stage: 'awaiting_human_auth', taskTargetId: targetId, chat1TargetId: targetId, taskModeAvailable: false, awaitingUserAction: true,
    authState: { kind, reason: reason ?? VPN_AUTH_GUIDE, url, targetId }, fallbackMessage: VPN_AUTH_GUIDE,
  }, { projectsBaseDir: deps?.projectsBaseDir });
}

async function buildPromptbookFields(
  state: GeminiWorkflowState,
  responseText: string,
  overrides: { musicPrompt?: string; voiceoverScript?: string },
  _chrome: GeminiChromeLike | undefined,
  _sinceMs: number,
  deps?: GeminiWorkflowDeps,
) {
  const approvedDirs = getApprovedDirs(deps);
  const { projectDir, rootDir } = resolveWorkflowFile(state.projectId, deps?.projectsBaseDir);
  const raw = responseText.trim();
  const sceneConcept = raw || state.config.topic;
  // NEVER invent a fake Lyria prompt — use strictly what came from Gemini (or explicit override).
  const musicPrompt = overrides.musicPrompt?.trim() || extractTaggedBlock(raw, 'LYRIA_MUSIC_PROMPT');
  const voiceoverScript = overrides.voiceoverScript?.trim() || extractTaggedBlock(raw, 'VOICEOVER_SCRIPT');
  const socialCaptions = raw ? parseSocialCaptionsFromText(raw, state.config) : state.socialCaptions;

  emitGeminiGuide(state.projectId, 'step1_pdf');
  const pbGen = deps?.generatePromptbook ?? saveGeminiPromptbookMarkdown;
  const pb = await pbGen({ projectId: state.projectId, config: state.config, sceneConcept, musicPrompt, voiceoverScript, socialCaptions, approvedDirs, projectsBaseDir: deps?.projectsBaseDir })
    .catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) } as Awaited<ReturnType<typeof pbGen>>));
  const pbPath = pb.mdPath ?? pb.pdfPath;
  const pbVerified = Boolean(pb.ok && pbPath && fs.existsSync(pbPath) && (pb.sizeBytes ?? 0) > 0 && pb.mediaAssetId);

  let voiceoverPath = state.voiceoverPath; let voiceoverError: string | undefined;
  if (state.config.voiceover) {
    const voDest = validateApprovedPath(path.join(projectDir, 'audio', 'voiceover.wav'), [rootDir]);
    const voRes = await (deps?.synthesizeVoiceover ?? synthesizeLocalVoiceover)({ text: voiceoverScript || state.config.topic, lang: state.config.voiceoverLang, outputPath: voDest, approvedDirs });
    if (voRes.ok && voRes.path) voiceoverPath = voRes.path; else voiceoverError = voRes.error;
  }

  return {
    sceneConcept, musicPrompt, voiceoverScript, socialCaptions, voiceoverPath, voiceoverError,
    promptbookSource: pbVerified ? ('gemini_md' as const) : undefined,
    promptbookMarkdown: pbVerified ? pb.markdown : undefined,
    promptbookAssetId: pbVerified ? pb.mediaAssetId : undefined, promptbookPath: pbVerified ? pbPath : undefined,
    promptbookUrl: pbVerified ? (pb.previewUrl ?? pb.downloadUrl) : undefined,
    promptbookPreviewUrl: pbVerified ? pb.previewUrl : undefined, promptbookDownloadUrl: pbVerified ? pb.downloadUrl : undefined,
    promptbookError: pbVerified ? undefined : (pb.error ?? 'Promptbook.md nie został zweryfikowany.'),
  };
}

async function enterStage1Concept(
  state: GeminiWorkflowState, chrome: GeminiChromeLike, targetId: string, taskModeAvailable: boolean, deps?: GeminiWorkflowDeps,
): Promise<GeminiWorkflowState> {
  emitGeminiGuide(state.projectId, 'step1_chat');
  const sinceMs = Date.now() - 5_000;
  const { projectDir, rootDir } = resolveWorkflowFile(state.projectId, deps?.projectsBaseDir);
  await ensureProjectDownloadDir(chrome, targetId, projectDir);
  const prompt = state.generatedSkillPrompt ?? buildAutonomous3DReelPrompt(state.config);
  const paste = await tryPastePromptIntoTab(chrome, targetId, prompt, deps?.editorWaitTimeoutMs);
  const promptbookChatUrl = await getActiveGeminiUrl(chrome, targetId);
  const baseState: GeminiWorkflowState = {
    ...state, stage: 'step_1_concept', taskTargetId: targetId, chat1TargetId: targetId, promptbookChatUrl,
    taskModeAvailable, skillText: state.skillText ?? loadNexusReelDirectorSkill(), generatedSkillPrompt: prompt, authState: undefined,
  };

  if (paste.submitted) {
    const read = await waitForGeminiResponseAndRead(chrome, targetId, {
      timeoutMs: deps?.responseWaitTimeoutMs ?? 120_000, stableMs: deps?.responseStableMs ?? 2_500, pollMs: deps?.responsePollMs ?? 500,
    });
    if (read.ok && read.text.trim().length > 0) {
      const fields = await buildPromptbookFields(baseState, read.text, {}, chrome, sinceMs, deps);
      const nextBase: GeminiWorkflowState = { ...baseState, ...fields, promptbookChatUrl: read.url ?? promptbookChatUrl, autoReadFailed: false };
      if (state.config.musicMode === 'custom_upload' || state.config.musicMode === 'custom_file' || state.config.musicMode === 'none') {
        return enterStage3TaskRender(nextBase, chrome, state.config.musicMode === 'none' ? undefined : state.config.customMusicPath, deps);
      }
      if (state.config.musicMode === 'music_library' || state.config.musicMode === 'lyria_web') {
        const musicRes = await resolveAutonomousStage2Music({
          musicMode: state.config.musicMode, customMusicPath: state.config.customMusicPath, musicPrompt: fields.musicPrompt,
          chrome, targetId, projectDir, rootDir, downloadsDir: deps?.downloadsDir, musicLibraryDir: deps?.musicLibraryDir,
          lyriaWaitTimeoutMs: deps?.lyriaWaitTimeoutMs, autoLyriaGenerate: deps?.autoLyriaGenerate,
        });
        if (musicRes.ok && musicRes.musicPath) return enterStage3TaskRender(nextBase, chrome, musicRes.musicPath, deps);
        emitGeminiGuide(state.projectId, 'step2_lyria');
        return saveGeminiWorkflow({ ...nextBase, stage: 'step_2_lyria_music', awaitingUserAction: true, fallbackMessage: 'Nie udało się auto-pobrać `.mp3` — wrzuć plik tutaj lub wygeneruj w oknie Gemini.' }, { projectsBaseDir: deps?.projectsBaseDir });
      }
      emitGeminiGuide(state.projectId, 'step2_lyria');
      return saveGeminiWorkflow({ ...nextBase, stage: 'step_2_lyria_music', awaitingUserAction: false, fallbackMessage: fields.promptbookError ? `Promptbook.md: ${fields.promptbookError}` : undefined }, { projectsBaseDir: deps?.projectsBaseDir });
    }
  }
  return saveGeminiWorkflow({
    ...baseState, autoReadFailed: true, awaitingUserAction: true,
    fallbackMessage: paste.pasted ? 'Nie udało się automatycznie odczytać odpowiedzi z DOM Chrome. Wklej odpowiedź ręcznie poniżej.' : 'Nie wykryto pola promptu na gemini.google.com — użyj „Skopiuj prompt” i wklej ręcznie.',
  }, { projectsBaseDir: deps?.projectsBaseDir });
}

async function enterStage3TaskRender(
  state: GeminiWorkflowState, chrome: GeminiChromeLike, musicPath: string | undefined, deps?: GeminiWorkflowDeps,
): Promise<GeminiWorkflowState> {
  emitGeminiGuide(state.projectId, 'step3_opening');
  const draft: GeminiWorkflowState = { ...state, musicPath, stage: 'step_3_task_render' };
  const step3Prompt = buildStep3RenderPrompt(draft);
  const { projectDir, rootDir } = resolveWorkflowFile(state.projectId, deps?.projectsBaseDir);
  const opened = await chrome.openOrFocusUrl(GEMINI_APP_URL, { taskId: `${state.projectId}-task`, appKey: 'gemini_web_pro_task', pinned: true });
  const targetId = opened.target.id;
  await ensureProjectDownloadDir(chrome, targetId, projectDir);
  const newChat = await openNewGeminiChat(chrome, targetId, state.promptbookChatUrl, deps?.editorWaitTimeoutMs);
  const taskChatUrl = newChat.url ?? (await getActiveGeminiUrl(chrome, targetId));
  const taskMode = await detectAndSelectTaskModeIfPresent(chrome, targetId);

  let attachedOk = !musicPath;
  if (musicPath) attachedOk = (await attachFileToGeminiComposer(chrome, targetId, musicPath, 12_000)).attached;
  const sinceMs = Date.now() - 2_000;
  // Fail-closed: NEVER auto-click Send (↑) if musicPath exists but attachment was not verified in DOM.
  const paste = await tryPastePromptIntoTab(chrome, targetId, step3Prompt, deps?.editorWaitTimeoutMs, Boolean(musicPath && !attachedOk));
  const fallbackMessage = !attachedOk ? `Nie udało się auto-załączyć \`${path.basename(musicPath!)}\`. Kliknij \`+\` → \`Files\`, wskaż plik i kliknij \`↑\`.`
    : paste.submitted ? 'Czekam na gotowy plik .mp4…' : 'Skopiuj prompt renderu do Gemini Task, załącz plik .mp3 i kliknij Enter.';
  const saved = saveGeminiWorkflow({ ...draft, taskTargetId: targetId, taskChatUrl, taskModeAvailable: taskMode.found, step3Prompt, awaitingUserAction: !paste.submitted || !attachedOk, fallbackMessage }, { projectsBaseDir: deps?.projectsBaseDir });
  // Autonomous-First: wait for MP4 download (click Download video ↓ + 8s fetch fallback) and finalize automatically
  if (attachedOk && paste.submitted) {
    emitGeminiGuide(state.projectId, 'step3_waiting_mp4');
    const mp4 = deps?.waitForMp4Download
      ? await deps.waitForMp4Download({ sinceMs, projectDir, downloadsDir: deps?.downloadsDir, timeoutMs: deps?.mp4WaitTimeoutMs ?? 300_000 })
      : await downloadGeminiTaskVideoMp4({ chrome, targetId, projectDir, rootDir, downloadsDir: deps?.downloadsDir, timeoutMs: deps?.mp4WaitTimeoutMs ?? 300_000 });
    if (mp4) return completeStage3Finalize(state.projectId, { videoFilePath: mp4 }, deps);
    return saveGeminiWorkflow({ ...saved, awaitingUserAction: true, fallbackMessage: 'Timeout pobierania `.mp4` — wskaż pobrany plik ręcznie poniżej.' }, { projectsBaseDir: deps?.projectsBaseDir });
  }
  emitGeminiGuide(state.projectId, 'step3_waiting_mp4');
  return saved;
}

export async function startGeminiWebWorkflow(config: GeminiStudioConfig, deps?: GeminiWorkflowDeps): Promise<GeminiWorkflowState> {
  assertLocalAndAuthorized();
  const chrome = deps?.chromeManager ?? chromeSessionManager;
  const auth = deps?.authBarrier ?? chromeAuthBarrier;
  const shortId = randomUUID().slice(0, 6);
  const projectId = config.source === 'plan_90' && config.day ? `gem-day${config.day}-${shortId}` : `gem-web-${shortId}`;
  const now = new Date().toISOString();
  const state = saveGeminiWorkflow({
    projectId, stage: 'idle', config, awaitingUserAction: false, skillText: loadNexusReelDirectorSkill(),
    generatedSkillPrompt: buildAutonomous3DReelPrompt(config), createdAt: now, updatedAt: now,
  }, { projectsBaseDir: deps?.projectsBaseDir });

  const opened = await chrome.openOrFocusUrl(GEMINI_APP_URL, { taskId: projectId, appKey: 'gemini_web_pro', pinned: true });
  const detection = await auth.inspectTarget(chrome as ChromeSessionManager, opened.target.id, { taskId: projectId, expectedOrigin: GEMINI_APP_URL });
  if (detection.blocked && detection.kind) return saveAuthBlocked(state, opened.target.id, detection.kind, detection.url ?? GEMINI_APP_URL, detection.reason, deps);
  // Unified Gemini no longer requires a separate Chat|Task switcher — click Task only if present.
  const taskMode = await clickGeminiTaskMode(chrome, opened.target.id);
  return enterStage1Concept(state, chrome, opened.target.id, taskMode.found, deps);
}

export async function resumeAfterAuth(projectId: string, deps?: GeminiWorkflowDeps, opts?: { reload?: boolean }): Promise<GeminiWorkflowState> {
  assertLocalAndAuthorized();
  const chrome = deps?.chromeManager ?? chromeSessionManager;
  const auth = deps?.authBarrier ?? chromeAuthBarrier;
  const state = requireGeminiWorkflow(projectId, deps);
  const targetId = state.taskTargetId
    ?? (await chrome.openOrFocusUrl(GEMINI_APP_URL, { taskId: projectId, appKey: 'gemini_web_pro', pinned: true })).target.id;
  if (opts?.reload) await reloadGeminiTab(chrome, targetId);
  const detection = await auth.inspectTarget(chrome as ChromeSessionManager, targetId, { taskId: projectId, expectedOrigin: GEMINI_APP_URL });
  if (detection.blocked && detection.kind) return saveAuthBlocked(state, targetId, detection.kind, detection.url ?? GEMINI_APP_URL, detection.reason, deps);
  const taskMode = await selectGeminiTaskMode(chrome, targetId);
  auth.clearAwaiting(projectId, { emitResume: true, url: detection.url ?? GEMINI_APP_URL });
  return enterStage1Concept(state, chrome, targetId, taskMode.taskModeAvailable, deps);
}

export async function advanceToStage2Music(
  projectId: string,
  input: { responseText?: string; musicPrompt?: string; voiceoverScript?: string; customMusicPath?: string },
  deps?: GeminiWorkflowDeps,
): Promise<GeminiWorkflowState> {
  assertLocalAndAuthorized();
  const chrome = deps?.chromeManager ?? chromeSessionManager;
  const state = requireGeminiWorkflow(projectId, deps);
  const approvedDirs = getApprovedDirs(deps);
  const { projectDir, rootDir } = resolveWorkflowFile(projectId, deps?.projectsBaseDir);
  const fields = await buildPromptbookFields(state, input.responseText ?? '', input, chrome, Date.parse(state.createdAt) - 5_000, deps);
  const nextState: GeminiWorkflowState = { ...state, ...fields, chat1TargetId: state.chat1TargetId ?? state.taskTargetId, autoReadFailed: false };

  if (state.config.musicMode === 'custom_upload' || state.config.musicMode === 'custom_file') {
    let musicPath = state.musicPath;
    const src = input.customMusicPath || state.config.customMusicPath;
    if (src) {
      const safeSrc = validateApprovedPath(src, approvedDirs);
      const ext = path.extname(safeSrc).toLowerCase() || '.mp3';
      const dest = validateApprovedPath(path.join(projectDir, 'audio', `lyria${ext}`), [rootDir]);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (path.resolve(safeSrc) !== path.resolve(dest)) fs.copyFileSync(safeSrc, dest);
      musicPath = dest;
    }
    return enterStage3TaskRender(nextState, chrome, musicPath, deps);
  }

  emitGeminiGuide(projectId, 'step2_lyria');
  return saveGeminiWorkflow({
    ...nextState, stage: 'step_2_lyria_music', awaitingUserAction: false,
    fallbackMessage: fields.promptbookError ? `Promptbook.pdf: ${fields.promptbookError}` : undefined,
  }, { projectsBaseDir: deps?.projectsBaseDir });
}

export async function attachMusicAndAdvanceToStage3(
  projectId: string,
  input: { musicFilePath?: string; autoDetectDownload?: boolean } = {},
  deps?: GeminiWorkflowDeps,
): Promise<GeminiWorkflowState> {
  assertLocalAndAuthorized();
  const chrome = deps?.chromeManager ?? chromeSessionManager;
  const state = requireGeminiWorkflow(projectId, deps);
  const approvedDirs = getApprovedDirs(deps);
  const { projectDir, rootDir } = resolveWorkflowFile(projectId, deps?.projectsBaseDir);

  let musicPath = state.musicPath;
  if (state.config.musicMode !== 'none') {
    const candidate = input.musicFilePath
      || (input.autoDetectDownload ? findLatestDownloadedFile(['.mp3', '.wav', '.m4a'], Date.parse(state.createdAt) - 60_000, deps?.downloadsDir) : null);
    if (candidate) {
      const safeSrc = validateApprovedPath(candidate, approvedDirs);
      const ext = path.extname(safeSrc).toLowerCase() || '.mp3';
      const dest = validateApprovedPath(path.join(projectDir, 'audio', `lyria${ext}`), [rootDir]);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (path.resolve(safeSrc) !== path.resolve(dest)) fs.copyFileSync(safeSrc, dest);
      musicPath = dest;
    }
  }
  return enterStage3TaskRender(state, chrome, musicPath, deps);
}

export async function completeStage3Finalize(
  projectId: string,
  input: { videoFilePath?: string; autoDetectDownload?: boolean; captionsText?: string; socialCaptions?: GeminiSocialCaptions } = {},
  deps?: GeminiWorkflowDeps,
): Promise<GeminiWorkflowState> {
  assertLocalAndAuthorized();
  const state = requireGeminiWorkflow(projectId, deps);
  const approvedDirs = getApprovedDirs(deps);
  const rawVideoPath = input.videoFilePath
    || (input.autoDetectDownload ? findLatestDownloadedFile(['.mp4', '.mov', '.webm'], Date.parse(state.createdAt) - 60_000, deps?.downloadsDir) : null);
  if (!rawVideoPath) throw new Error('Nie wskazano pliku .mp4 do finalizacji (ani nie wykryto nowego pliku w Pobranych).');
  const safeVideo = validateApprovedPath(rawVideoPath, approvedDirs);

  const parsed: GeminiSocialCaptions = input.captionsText ? { youtube: extractTaggedBlock(input.captionsText, 'YT_CAPTION'), tiktok: extractTaggedBlock(input.captionsText, 'TIKTOK_CAPTION'), instagram: extractTaggedBlock(input.captionsText, 'IG_CAPTION') } : {};
  const socialCaptions: GeminiSocialCaptions = { ...(state.socialCaptions ?? parseSocialCaptionsFromText('', state.config)), ...(parsed.youtube ? { youtube: parsed.youtube } : {}), ...(parsed.tiktok ? { tiktok: parsed.tiktok } : {}), ...(parsed.instagram ? { instagram: parsed.instagram } : {}), ...input.socialCaptions };

  const result = await (deps?.finalizeVideo ?? finalizeGeminiWebVideo)({ projectId, state: { ...state, socialCaptions }, rawVideoPath: safeVideo, approvedDirs, projectsBaseDir: deps?.projectsBaseDir }).catch((err) => { emitGeminiGuide(projectId, 'error', { errorMessage: err instanceof Error ? err.message : String(err) }); throw err; });
  const shouldDelete = Boolean(state.config.autoDeleteBothChats ?? state.config.autoDeleteChat);
  let chat1Deleted = state.chat1Deleted; let chat2Deleted: boolean | undefined; let chatDeleted: boolean | undefined; let fallbackMessage: string | undefined;
  if (shouldDelete && result.mediaAssetId) {
    const chrome = deps?.chromeManager ?? chromeSessionManager;
    const tDel = state.taskTargetId ?? state.chat1TargetId;
    if (!chat1Deleted && (state.chat1TargetId || state.promptbookChatUrl) && tDel) {
      const del1 = await deleteGeminiChatByUrl(chrome, state.chat1TargetId ?? tDel, state.promptbookChatUrl, deleteActiveGeminiChat).catch(() => ({ ok: false, deleted: false }));
      chat1Deleted = del1.ok || del1.deleted;
    }
    const del2 = state.taskTargetId ? await deleteGeminiChatByUrl(chrome, state.taskTargetId, state.taskChatUrl, deleteActiveGeminiChat).catch(() => ({ ok: false, deleted: false })) : { ok: false, deleted: false };
    chat2Deleted = del2.ok || del2.deleted; chatDeleted = Boolean((chat1Deleted ?? true) && chat2Deleted);
    if (!chat2Deleted || (Boolean(state.promptbookChatUrl) && !chat1Deleted)) fallbackMessage = 'Film zapisany! Nie udało się automatycznie usunąć wszystkich czatów — usuń je ręcznie w Gemini.';
  }
  emitGeminiGuide(projectId, 'done');
  return saveGeminiWorkflow({ ...state, stage: 'completed', awaitingUserAction: false, fallbackMessage, chatDeleted, chat1Deleted, chat2Deleted, rawVideoPath: safeVideo, finalVideoPath: result.finalVideoPath, mediaAssetId: result.mediaAssetId, previewUrl: result.previewUrl, downloadUrl: result.downloadUrl, qualityReport: result.qualityReport, socialCaptions }, { projectsBaseDir: deps?.projectsBaseDir });
}
