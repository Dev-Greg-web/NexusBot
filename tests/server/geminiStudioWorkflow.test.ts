import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmergencyStopError, killSwitch } from '../../shared/security/killSwitch.ts';
import { clickGeminiTaskMode, pasteAndSubmitGeminiPrompt, selectGeminiTaskMode } from '../../modules/integrations/gemini/geminiCdpActions.ts';
import { downloadGeminiTaskVideoMp4 } from '../../modules/integrations/gemini/geminiVideoDownload.ts';
import { triggerGeminiPdfDownload, setChromeDownloadBehavior } from '../../modules/integrations/gemini/geminiPdfDownload.ts';
import { extractTaggedBlock, buildAutonomous3DReelPrompt, parseSocialCaptionsFromText } from '../../modules/integrations/gemini/geminiStudioPrompt.ts';
import { buildPromptbookMarkdown } from '../../modules/integrations/gemini/geminiPromptbook.ts';
import { CloudUnavailableError, type GeminiStudioConfig } from '../../modules/integrations/gemini/geminiStudioTypes.ts';
import { deleteGeminiWorkflow, listGeminiWorkflows } from '../../modules/integrations/gemini/geminiStudioStore.ts';
import {
  advanceToStage2Music, attachMusicAndAdvanceToStage3, completeStage3Finalize,
  loadGeminiWorkflow, resumeAfterAuth, saveGeminiWorkflow, startGeminiWebWorkflow, type GeminiWorkflowDeps,
} from '../../modules/integrations/gemini/geminiStudioWorkflow.ts';
import { loadNexusReelDirectorSkill } from '../../modules/integrations/gemini/nexusReelDirectorSkill.ts';
import { handleGeminiStudioRoutes } from '../../modules/motion-studio/geminiStudioRoutes.ts';
import { loadReelsPlan, parseReelsPlanMarkdown, setReelsPlanDayDone } from '../../modules/motion-studio/reelsPlanParser.ts';
import { VIDEO_STYLE_PRESETS, VIDEO_STYLE_PRESET_LIST } from '../../modules/motion-studio/videoStylePresets.ts';

function makeBaseConfig(overrides: Partial<GeminiStudioConfig> = {}): GeminiStudioConfig {
  return {
    source: 'plan_90', day: 1, dayType: 'Demo', topic: 'NEXUS autonomous desktop agent builds a 3D reel',
    cta: 'DEMO', captions: true, captionStyle: 'kinetic_center', voiceover: true, voiceoverLang: 'PL',
    musicMode: 'lyria_web', sfx: true, aspect: '9:16', durationSec: 20, language: 'EN', ...overrides,
  };
}

describe('reelsPlanParser & videoStylePresets & built-in skill', () => {
  let tmpDir: string;
  beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-plan-test-')); });
  afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  it('parses markdown table rows for Day 1..90 and falls back with persisted done state', () => {
    const md = ['| Day | Type | CTA | Topic | Status |', '| --- | --- | --- | --- | --- |', '| Day 1 | Demo | DEMO | Autonomous agent in Chrome CDP | [ ] |', '| Day 2 | Workflow | FEEDBACK | Local Piper TTS + FFmpeg ducking | [x] |', '| 90 | Community | CONTRIBUTORS | Open source roadmap reveal | |'].join('\n');
    const parsed = parseReelsPlanMarkdown(md);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual({ day: 1, type: 'Demo', cta: 'DEMO', topic: 'Autonomous agent in Chrome CDP', done: false });
    expect(parsed[1].done).toBe(true);
    expect(parsed[2].cta).toBe('CONTRIBUTORS');

    const planPath = path.join(tmpDir, 'MISSING.md');
    const statePath = path.join(tmpDir, 'reels-plan-state.json');
    expect(loadReelsPlan({ planPath, statePath }).source).toBe('fallback');
    expect(setReelsPlanDayDone(1, true, { planPath, statePath }).done).toBe(true);
    expect(loadReelsPlan({ planPath, statePath }).days[0].done).toBe(true);
  });

  it('loads built-in Nexus Reel Director skill and exposes 15 unique style presets', () => {
    const skill = loadNexusReelDirectorSkill();
    expect(skill).toContain('NEXUS');
    expect(skill).toContain('4.0s');
    expect(skill).toContain('### Prompt do Lyria 3.5');
    expect(VIDEO_STYLE_PRESET_LIST).toHaveLength(15);
    expect(new Set(VIDEO_STYLE_PRESETS.map((p) => p.id)).size).toBe(17);
  });
});

describe('geminiStudioPrompt & CDP Input.insertText', () => {
  it('injects built-in skill, style preset, and all flags into the prompt', () => {
    const prompt = buildAutonomous3DReelPrompt(makeBaseConfig({
      day: 7, dayType: 'Comparison', cta: 'CONTRIBUTORS', stylePresetId: 'aave_fintech',
      customStyle: 'extra crisp tabular numbers', quality: 'uhd_1440p_4k', backgroundMode: 'solid_light',
      pacing: 'hyper_cut', threeDLevel: 'subtle', captionStyle: 'ass_srt', musicMode: 'custom_upload',
      sfx: true, sfxIntensity: 'punchy', aspect: '16:9', durationSec: 30, language: 'PL',
    }));
    expect(prompt).toContain('4.0s');
    expect(prompt).toContain('Aave Fintech (aave_fintech)');
    expect(prompt).toContain('extra crisp tabular numbers');
    expect(prompt).toContain('Custom uploaded audio');
    expect(prompt).toContain('SFX: ENABLED (punchy');
    expect(prompt).toContain('Markdown Promptbook');
    expect(prompt).toContain('### Prompt do Lyria 3.5');
    const mdPl = buildPromptbookMarkdown({
      projectId: 'gem-day1-pl',
      config: makeBaseConfig({ language: 'PL', topic: 'Świetna rolka — automatyzacja ąęćłńóśźż' }),
      sceneConcept: 'Scena 1: Dynamiczne otwarcie z polskimi znakami ąćęłńóśźż\n\n### Prompt do Lyria 3.5\n```plaintext\nCinematic synth 128 BPM\n```',
    });
    expect(mdPl).toContain('ąćęłńóśźż');
    expect(extractTaggedBlock(mdPl, 'LYRIA_MUSIC_PROMPT')).toBe('Cinematic synth 128 BPM');
    expect(prompt).toContain('```plaintext');
    expect(prompt).toContain('### Voiceover Script');
    expect(prompt).toContain('### YouTube Shorts');
    const mdSample = [
      '### Prompt do Lyria 3.5', '```plaintext', 'Synthwave 128 BPM drop at 4s', '```',
      '### YouTube Shorts', '```plaintext', 'YT MD', '```',
      '### TikTok', '```plaintext', 'TT MD', '```',
      '### Instagram Reels', '```plaintext', 'IG MD', '```',
    ].join('\n');
    expect(extractTaggedBlock(mdSample, 'LYRIA_MUSIC_PROMPT')).toBe('Synthwave 128 BPM drop at 4s');
    const renderedDomSample = [
      'Prompt do Lyria 3.5', 'Plaintext', 'High-energy dark cyberpunk 128 BPM drop at 0:04', '',
      'YouTube Shorts', 'Plaintext', 'YT Rendered', '',
      'TikTok', 'Plaintext', 'TT Rendered',
    ].join('\n');
    expect(extractTaggedBlock(renderedDomSample, 'LYRIA_MUSIC_PROMPT')).toBe('High-energy dark cyberpunk 128 BPM drop at 0:04');
    expect(extractTaggedBlock(renderedDomSample, 'YT_CAPTION')).toBe('YT Rendered');
    expect(extractTaggedBlock(renderedDomSample, 'TIKTOK_CAPTION')).toBe('TT Rendered');
    expect(parseSocialCaptionsFromText(mdSample, makeBaseConfig())).toEqual({ youtube: 'YT MD', tiktok: 'TT MD', instagram: 'IG MD' });
    const noVoBrief = buildAutonomous3DReelPrompt(makeBaseConfig({ voiceover: false })).split('=== PROJECT BRIEF')[1] ?? '';
    expect(noVoBrief).not.toContain('### Voiceover Script');
    expect(parseSocialCaptionsFromText('[YT_CAPTION]YT[/YT_CAPTION][TIKTOK_CAPTION]TT[/TIKTOK_CAPTION][IG_CAPTION]IG[/IG_CAPTION]', makeBaseConfig()))
      .toEqual({ youtube: 'YT', tiktok: 'TT', instagram: 'IG' });
  });

  it('uses CDP Input.insertText to paste and click send, verifies non-empty editor, and handles missing Task mode safely', async () => {
    const send = vi.fn().mockResolvedValue({});
    const evaluate = vi.fn().mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('querySelector(sel)')) return { found: true, selector: '.ql-editor[contenteditable="true"]' };
      if (expr.includes('selectAll')) return { userCount: 0 };
      if (expr.includes('raw.trim().length')) return { found: true, len: 13 };
      if (expr.includes('user-query-container') && !expr.includes('Stop')) return 0;
      if (expr.includes('Stop')) return { len: 0, stop: true, users: 1 };
      return { clicked: true };
    });
    const chrome = { getStatus: () => ({ port: 9229 }), cdp: { evaluate, send } };

    const res = await pasteAndSubmitGeminiPrompt(chrome, 'tab-1', 'Hello Gemini!', { submitDelayMs: 0, waitTimeoutMs: 500, verifyTimeoutMs: 200 });
    expect(res.ok).toBe(true);
    expect(res.submitted).toBe(true);
    expect(send).toHaveBeenCalledWith(9229, 'tab-1', 'Input.insertText', { text: 'Hello Gemini!' }, 12_000);

    const emptyEval = vi.fn().mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('querySelector(sel)')) return { found: true, selector: '.ql-editor[contenteditable="true"]' };
      return { len: 0, userCount: 0 };
    });
    const emptyRes = await pasteAndSubmitGeminiPrompt({ getStatus: () => ({ port: 9229 }), cdp: { evaluate: emptyEval, send } }, 'tab-1', 'Hello Gemini!', { submitDelayMs: 0, waitTimeoutMs: 500, maxAttempts: 1 });
    expect(emptyRes).toEqual({ ok: false, submitted: false, awaitingUser: true, reason: 'editor_empty_after_paste' });

    const noTask = await selectGeminiTaskMode({ getStatus: () => ({ port: 9229 }), cdp: { evaluate: vi.fn().mockResolvedValue({ available: false }) } }, 'tab-1');
    expect(noTask).toEqual({ taskModeAvailable: false, selected: true, reason: undefined });
    const unified = await clickGeminiTaskMode({ getStatus: () => ({ port: 9229 }), cdp: { evaluate: vi.fn().mockResolvedValue({ available: false }) } }, 'tab-1');
    expect(unified).toEqual({ ok: true, found: false, unified: true });
  });

  it('triggers two-click Export -> PDF download and sets CDP Browser.setDownloadBehavior', async () => {
    const send = vi.fn().mockResolvedValue({});
    const evaluate = vi.fn()
      .mockResolvedValueOnce({ clicked: true })
      .mockResolvedValueOnce({ clicked: true });
    const chrome = { getStatus: () => ({ port: 9229 }), cdp: { evaluate, send } };

    const dlOk = await setChromeDownloadBehavior(chrome, 'tab-1', 'D:/tmp/proj');
    expect(dlOk).toBe(true);
    expect(send).toHaveBeenCalledWith(9229, 'tab-1', 'Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: 'D:/tmp/proj', eventsEnabled: true }, 5_000);

    const clickRes = await triggerGeminiPdfDownload(chrome, 'tab-1');
    expect(clickRes).toEqual({ clicked: true, kind: 'export_dropdown_pdf' });
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(String(evaluate.mock.calls[0][2])).toContain('eksportuj');
    expect(String(evaluate.mock.calls[1][2])).toContain('^PDF$');
  });
});

describe('geminiStudioWorkflow state machine & guards', () => {
  let tmpDir: string;
  let projectsDir: string;
  let downloadsDir: string;
  const origMode = process.env.NEXUS_RUNTIME_MODE;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gem-wf-'));
    projectsDir = path.join(tmpDir, 'video-projects');
    downloadsDir = path.join(tmpDir, 'downloads');
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(downloadsDir, { recursive: true });
    delete process.env.NEXUS_RUNTIME_MODE;
    killSwitch.release();
  });

  afterEach(() => {
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
    killSwitch.release();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function createMockDeps(authBlockedSequence: boolean[], taskAvailable = true, editorFound = true): { deps: GeminiWorkflowDeps; sendSpy: ReturnType<typeof vi.fn> } {
    let inspectIdx = 0;
    const sendSpy = vi.fn().mockResolvedValue({});
    const evaluateSpy = vi.fn().mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('task_mode_not_visible')) return { available: taskAvailable, selected: taskAvailable };
      if (expr.includes('editor_not_found') || expr.includes('querySelector(sel)')) return editorFound ? { found: true, selector: 'textarea' } : { found: false };
      if (expr.includes('clicked')) return { clicked: true };
      return {};
    });
    const deps: GeminiWorkflowDeps = {
      projectsBaseDir: projectsDir,
      downloadsDir,
      editorWaitTimeoutMs: 100,
      responseWaitTimeoutMs: 60,
      responseStableMs: 0,
      responsePollMs: 5,
      lyriaWaitTimeoutMs: 80,
      mp4WaitTimeoutMs: 80,
      autoLyriaGenerate: vi.fn().mockResolvedValue({ ok: false, reason: 'mock_lyria_disabled' }),
      waitForMp4Download: vi.fn().mockResolvedValue(null),
      chromeManager: {
        getStatus: () => ({ port: 9229 }),
        openOrFocusUrl: vi.fn().mockResolvedValue({ target: { id: 'tab-1', type: 'page', title: 'Gemini', url: 'https://gemini.google.com/app' }, reused: false }),
        cdp: { evaluate: evaluateSpy, send: sendSpy },
      },
      authBarrier: {
        inspectTarget: vi.fn().mockImplementation(async () => {
          const blocked = authBlockedSequence[Math.min(inspectIdx++, authBlockedSequence.length - 1)];
          return blocked
            ? { blocked: true, kind: 'login_required', url: 'https://accounts.google.com/', reason: 'Please sign in' }
            : { blocked: false, url: 'https://gemini.google.com/app' };
        }),
        clearAwaiting: vi.fn(),
      },
      synthesizeVoiceover: vi.fn().mockImplementation(async ({ outputPath }) => {
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        fs.writeFileSync(outputPath, 'RIFFWAVEFAKE');
        return { ok: true, path: outputPath };
      }),
      downloadGeminiPdf: vi.fn().mockResolvedValue({ ok: false, reason: 'mock_no_gemini_pdf' }),
      generatePromptbook: vi.fn().mockImplementation(async ({ projectId, projectsBaseDir }) => {
        const pdfPath = path.join(projectsBaseDir ?? projectsDir, projectId, 'Promptbook_Day1_test.pdf');
        fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
        fs.writeFileSync(pdfPath, '%PDF-1.4 FAKE PROMPTBOOK CONTENT');
        return { ok: true, pdfPath, sizeBytes: fs.statSync(pdfPath).size, mediaAssetId: 'med-pb-1', previewUrl: '/api/media/med-pb-1/preview', downloadUrl: '/api/media/med-pb-1/download' };
      }),
      finalizeVideo: vi.fn().mockImplementation(async ({ rawVideoPath }) => ({
        finalVideoPath: rawVideoPath, mediaAssetId: 'med-test-123',
        previewUrl: '/api/media/med-test-123/preview', downloadUrl: '/api/media/med-test-123/download',
        qualityReport: { passed: true, issues: [], warnings: [] },
      })),
    };
    return { deps, sendSpy };
  }

  it('proceeds in unified Gemini mode without blocking when Task button is absent, and reloads on resume', async () => {
    const { deps, sendSpy } = createMockDeps([false], false, true);
    const s0 = await startGeminiWebWorkflow(makeBaseConfig(), deps);
    expect(s0.stage).toBe('step_1_concept');
    expect(s0.taskModeAvailable).toBe(false);
    expect(s0.skillText).toContain('NEXUS');

    const s1 = await resumeAfterAuth(s0.projectId, deps, { reload: true });
    expect(sendSpy).toHaveBeenCalledWith(9229, 'tab-1', 'Page.reload', { ignoreCache: false }, 10_000);
    expect(s1.stage).toBe('step_1_concept');
  });

  it('transitions full Lyria workflow and skips Lyria on custom_upload', async () => {
    const { deps } = createMockDeps([true, false], true, false);
    const mp3File = path.join(downloadsDir, 'track.mp3');
    const mp4File = path.join(downloadsDir, 'render.mp4');
    fs.writeFileSync(mp3File, 'FAKE_MP3');
    fs.writeFileSync(mp4File, 'FAKE_MP4');

    const s0 = await startGeminiWebWorkflow(makeBaseConfig(), deps);
    expect(s0.stage).toBe('awaiting_human_auth');
    const s1 = await resumeAfterAuth(s0.projectId, deps);
    expect(s1.stage).toBe('step_1_concept');
    expect(s1.awaitingUserAction).toBe(true);

    const s2 = await advanceToStage2Music(s0.projectId, { responseText: '[LYRIA_MUSIC_PROMPT]Dark synth 128 BPM[/LYRIA_MUSIC_PROMPT]\n[YT_CAPTION]Day 1 YT[/YT_CAPTION]' }, deps);
    expect(s2.stage).toBe('step_2_lyria_music');
    const s3 = await attachMusicAndAdvanceToStage3(s0.projectId, { musicFilePath: mp3File }, deps);
    expect(s3.stage).toBe('step_3_task_render');
    const s4 = await completeStage3Finalize(s0.projectId, { videoFilePath: mp4File, captionsText: '[TIKTOK_CAPTION]TT Final[/TIKTOK_CAPTION]' }, deps);
    expect(s4.stage).toBe('completed');
    expect(s4.socialCaptions?.youtube).toBe('Day 1 YT');
    expect(s4.socialCaptions?.tiktok).toBe('TT Final');
    expect(loadGeminiWorkflow(s0.projectId, { projectsBaseDir: projectsDir })?.stage).toBe('completed');

    // custom_upload skips Stage 2 Lyria and jumps straight to Stage 3
    const custom = await startGeminiWebWorkflow(makeBaseConfig({ musicMode: 'custom_upload', customMusicPath: mp3File }), deps);
    const skipped = await advanceToStage2Music(custom.projectId, { responseText: '' }, deps);
    expect(skipped.stage).toBe('step_3_task_render');
    expect(skipped.musicPath?.endsWith('lyria.mp3')).toBe(true);
  });

  it('never deletes Gemini chat when MP4 finalize fails, and handles DOM fallback gracefully after success', async () => {
    const mp4File = path.join(downloadsDir, 'render-fail.mp4');
    fs.writeFileSync(mp4File, 'FAKE_MP4');
    const { deps } = createMockDeps([false], true, true);
    const evalSpy = deps.chromeManager!.cdp.evaluate as ReturnType<typeof vi.fn>;

    const wf = await startGeminiWebWorkflow(makeBaseConfig({ autoDeleteBothChats: true }), deps);
    const evalCallsBeforeFail = evalSpy.mock.calls.length;
    deps.finalizeVideo = vi.fn().mockRejectedValue(new Error('mediaProbe failed'));
    await expect(completeStage3Finalize(wf.projectId, { videoFilePath: mp4File }, deps)).rejects.toThrow('mediaProbe failed');
    const callsAfterFail = evalSpy.mock.calls.slice(evalCallsBeforeFail).map((c) => String(c[2]));
    expect(callsAfterFail.some((code) => code.includes('conversation-actions-menu-button'))).toBe(false);

    deps.finalizeVideo = vi.fn().mockResolvedValue({
      finalVideoPath: mp4File, mediaAssetId: 'med-ok-1',
      previewUrl: '/api/media/med-ok-1/preview', downloadUrl: '/api/media/med-ok-1/download',
      qualityReport: { passed: true, issues: [], warnings: [] },
    });
    evalSpy.mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('conversation-actions-menu-button')) return { clicked: false };
      return {};
    });
    const wfWithPb = await advanceToStage2Music(wf.projectId, { responseText: '### Prompt do Lyria 3.5\n```plaintext\nExact Lyria Prompt\n```' }, deps);
    expect(wfWithPb.musicPrompt).toBe('Exact Lyria Prompt');
    const done = await completeStage3Finalize(wf.projectId, { videoFilePath: mp4File }, deps);
    expect(done.stage).toBe('completed');
    expect(done.chatDeleted).toBe(false);
    expect(done.chat2Deleted).toBe(false);
    expect(done.fallbackMessage).toContain('Nie udało się automatycznie usunąć');
  });

  it('auto-reads Gemini response into Promptbook.pdf without overwriting Lyria prompt, switches to Task on MP3, and deletes both chats only after PDF + MP4 verification', async () => {
    const mp3File = path.join(downloadsDir, 'lyria-ok.mp3');
    const mp4File = path.join(downloadsDir, 'task-ok.mp4');
    fs.writeFileSync(mp3File, 'FAKE_MP3_DATA');
    fs.writeFileSync(mp4File, 'FAKE_MP4_DATA');

    const geminiAnswer = [
      '### Prompt do Lyria 3.5', '```plaintext', 'Dark cinematic analog synth 128 BPM exact drop at 4.0s', '```',
      '### YouTube Shorts', '```plaintext', 'YT from Gemini', '```',
    ].join('\n');

    const { deps, sendSpy } = createMockDeps([false], true, true);
    const evalSpy = deps.chromeManager!.cdp.evaluate as ReturnType<typeof vi.fn>;
    const openSpy = deps.chromeManager!.openOrFocusUrl as ReturnType<typeof vi.fn>;
    sendSpy.mockImplementation(async (_p: number, _t: string, method: string) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') return { nodeId: 42 };
      return {};
    });
    evalSpy.mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('task_mode_not_visible')) return { available: true, selected: true };
      if (expr.includes('querySelector(sel)')) return { found: true, selector: '.ql-editor[contenteditable="true"]' };
      if (expr.includes('selectAll')) return { userCount: 0 };
      if (expr.includes('raw.trim().length')) return { found: true, len: 10_000 };
      if (expr.includes('isGenerating')) return { generating: false, text: geminiAnswer, url: 'https://gemini.google.com/app/chat-1' };
      if (expr.includes('bodyText.includes(name)')) return { visible: true };
      if (expr.includes('location.href')) return 'https://gemini.google.com/app/chat-1';
      if (expr.includes('Stop')) return { len: 0, stop: true, users: 1 };
      if (expr.includes('clicked')) return { clicked: true };
      return 0;
    });

    const wfFailPdf = await startGeminiWebWorkflow(makeBaseConfig({ autoDeleteBothChats: true }), deps);
    deps.generatePromptbook = vi.fn().mockResolvedValue({ ok: false, error: 'pdf failed' });
    const s2Fail = await advanceToStage2Music(wfFailPdf.projectId, { responseText: geminiAnswer }, deps);
    expect(s2Fail.promptbookAssetId).toBeUndefined();
    expect(s2Fail.musicPrompt).toBe('Dark cinematic analog synth 128 BPM exact drop at 4.0s');
    const doneNoPdf = await completeStage3Finalize(s2Fail.projectId, { videoFilePath: mp4File }, deps);
    expect(doneNoPdf.stage).toBe('completed');
    expect(doneNoPdf.mediaAssetId).toBe('med-test-123');
    expect(doneNoPdf.chat2Deleted).toBe(true);

    deps.generatePromptbook = vi.fn().mockImplementation(async ({ projectId }) => {
      const pdfPath = path.join(projectsDir, projectId, 'Promptbook_Day1_ok.pdf');
      fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
      fs.writeFileSync(pdfPath, '%PDF-1.4 OK');
      return { ok: true, pdfPath, sizeBytes: fs.statSync(pdfPath).size, mediaAssetId: 'med-pb-ok', previewUrl: '/api/media/med-pb-ok/preview', downloadUrl: '/api/media/med-pb-ok/download' };
    });

    // Step 1 auto-reads DOM response, saves Promptbook.pdf, preserves exact Lyria prompt, keeps Chat #1 OPEN for Step 2
    const s2Auto = await startGeminiWebWorkflow(makeBaseConfig({ autoDeleteBothChats: true }), deps);
    expect(s2Auto.stage).toBe('step_2_lyria_music');
    expect(s2Auto.promptbookAssetId).toBe('med-pb-ok');
    expect(s2Auto.promptbookUrl).toBe('/api/media/med-pb-ok/preview');
    expect(s2Auto.musicPrompt).toBe('Dark cinematic analog synth 128 BPM exact drop at 4.0s');
    expect(s2Auto.chat1Deleted).toBeUndefined(); // MUST stay open in Step 1 & Step 2!

    // Fallback with empty responseText NEVER fabricates a fake musicPrompt & still keeps Chat #1 open
    const s2Empty = await advanceToStage2Music(s2Auto.projectId, { responseText: '' }, deps);
    expect(s2Empty.musicPrompt).toBeUndefined();
    expect(s2Empty.chat1Deleted).toBeUndefined();

    // Attaching MP3 opens NEW Chat #2, auto-attaches .mp3 via DOM.setFileInputFiles, pastes prompt, keeps BOTH chats until MP4 is verified
    const s3 = await attachMusicAndAdvanceToStage3(s2Auto.projectId, { musicFilePath: mp3File }, deps);
    expect(s3.stage).toBe('step_3_task_render');
    expect(s3.taskModeAvailable).toBe(true);
    expect(s3.chat1Deleted).toBeUndefined();
    expect(s3.chat2Deleted).toBeUndefined();
    expect(openSpy).toHaveBeenCalledWith('https://gemini.google.com/app', expect.objectContaining({ appKey: 'gemini_web_pro_task' }));
    expect(sendSpy).toHaveBeenCalledWith(9229, 'tab-1', 'DOM.setFileInputFiles', expect.objectContaining({ nodeId: 42 }), 8_000);

    // Finalizing MP4 deletes BOTH chats ONLY after MP4 is verified in Media Vault and exposes direct links
    const done = await completeStage3Finalize(s2Auto.projectId, { videoFilePath: mp4File }, deps);
    expect(done.stage).toBe('completed');
    expect(done.previewUrl).toBe('/api/media/med-test-123/preview');
    expect(done.promptbookUrl).toBe('/api/media/med-pb-ok/preview');
    expect(done.chat1Deleted).toBe(true);
    expect(done.chat2Deleted).toBe(true);
    expect(done.chatDeleted).toBe(true);
  });

  it('enforces cloud 503, killSwitch, and validateApprovedPath', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const { deps } = createMockDeps([false]);
    await expect(startGeminiWebWorkflow(makeBaseConfig(), deps)).rejects.toBeInstanceOf(CloudUnavailableError);

    let status = 0;
    let payload: Record<string, unknown> | null = null;
    await handleGeminiStudioRoutes('POST', '/api/motion/gemini-web/start', {} as IncomingMessage, {} as ServerResponse, async () => ({}), (_r, s, p) => { status = s; payload = p as Record<string, unknown>; });
    expect(status).toBe(503);
    expect(payload?.status).toBe('unavailable_in_cloud');

    delete process.env.NEXUS_RUNTIME_MODE;
    const started = await startGeminiWebWorkflow(makeBaseConfig(), deps);
    await expect(attachMusicAndAdvanceToStage3(started.projectId, { musicFilePath: '../../secret.mp3' }, deps)).rejects.toThrow();
    killSwitch.activate('test-emergency-stop');
    await expect(startGeminiWebWorkflow(makeBaseConfig(), deps)).rejects.toBeInstanceOf(EmergencyStopError);
  });

  it('lists unfinished step_2 and error workflows from disk and deletes safely (blocking traversal)', () => {
    const now = new Date().toISOString();
    const older = new Date(Date.now() - 60_000).toISOString();
    saveGeminiWorkflow({
      projectId: 'gem-unfinished-1', stage: 'step_2_lyria_music', config: makeBaseConfig({ day: 3 }),
      awaitingUserAction: true, promptbookAssetId: 'pb-1', createdAt: older, updatedAt: older,
    }, { projectsBaseDir: projectsDir });
    saveGeminiWorkflow({
      projectId: 'gem-failed-2', stage: 'failed', config: makeBaseConfig({ day: 4 }),
      awaitingUserAction: false, error: 'FFmpeg crash', createdAt: now, updatedAt: now,
    }, { projectsBaseDir: projectsDir });

    const list = listGeminiWorkflows({ projectsBaseDir: projectsDir });
    expect(list.map((x) => x.projectId)).toEqual(['gem-failed-2', 'gem-unfinished-1']);
    expect(list[0]).toMatchObject({ status: 'error', lastError: 'FFmpeg crash', step: 3 });
    expect(list[1]).toMatchObject({ status: 'awaiting_user', hasPromptbook: true, step: 2, day: 3 });

    expect(() => deleteGeminiWorkflow('../escape', { projectsBaseDir: projectsDir })).toThrow();
    expect(deleteGeminiWorkflow('gem-failed-2', { projectsBaseDir: projectsDir })).toEqual({ ok: true, deleted: true, projectId: 'gem-failed-2' });
    expect(listGeminiWorkflows({ projectsBaseDir: projectsDir }).map((x) => x.projectId)).toEqual(['gem-unfinished-1']);
  });

  it('runs autonomous happy-path end-to-end with zero manual pauses (music_library & lyria_web) and escalates only on real errors', async () => {
    const libDir = path.join(tmpDir, 'music-library');
    fs.mkdirSync(libDir, { recursive: true });
    fs.writeFileSync(path.join(libDir, 'fresh_beat.mp3'), 'LIB_MP3');
    const mp4Auto = path.join(downloadsDir, 'auto-render.mp4');
    fs.writeFileSync(mp4Auto, 'AUTO_MP4');
    const geminiAnswer = [
      '### Prompt do Lyria 3.5', '```plaintext', 'Punchy futuristic techno 128 BPM with sharp drop at 4.0s and sub bass pulse', '```',
      '### YouTube Shorts', '```plaintext', 'YT Auto', '```',
    ].join('\n');

    const { deps, sendSpy } = createMockDeps([false], true, true);
    const evalSpy = deps.chromeManager!.cdp.evaluate as ReturnType<typeof vi.fn>;
    sendSpy.mockImplementation(async (_p: number, _t: string, method: string) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelectorAll') return { nodeIds: [42] };
      return {};
    });
    evalSpy.mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('task_mode_not_visible')) return { available: true, selected: true };
      if (expr.includes('querySelector(sel)')) return { found: true, selector: '.ql-editor[contenteditable="true"]' };
      if (expr.includes('selectAll')) return { userCount: 0 };
      if (expr.includes('raw.trim().length')) return { found: true, len: 10_000 };
      if (expr.includes('isGenerating')) return { generating: false, text: geminiAnswer, url: 'https://gemini.google.com/app/auto-1' };
      if (expr.includes('bodyText.includes(name)')) return { visible: true };
      if (expr.includes('location.href')) return 'https://gemini.google.com/app/auto-1';
      if (expr.includes('Stop')) return { len: 0, stop: true, users: 1 };
      if (expr.includes('clicked')) return { clicked: true };
      return 0;
    });

    deps.musicLibraryDir = libDir;
    deps.waitForMp4Download = vi.fn().mockResolvedValue(mp4Auto);

    // 1. music_library full autonomous run: 0 manual pauses -> completed + both chats deleted
    const libDone = await startGeminiWebWorkflow(makeBaseConfig({ musicMode: 'music_library', autoDeleteBothChats: true }), deps);
    expect(libDone.stage).toBe('completed');
    expect(libDone.awaitingUserAction).toBe(false);
    expect(libDone.musicPath?.endsWith('lyria.mp3')).toBe(true);
    expect(libDone.chat1Deleted).toBe(true);
    expect(libDone.chat2Deleted).toBe(true);

    // 2. lyria_web full autonomous run: autoLyriaGenerate + waitForMp4Download -> completed
    deps.autoLyriaGenerate = vi.fn().mockResolvedValue({ ok: true, musicPath: path.join(libDir, 'fresh_beat.mp3') });
    const lyriaDone = await startGeminiWebWorkflow(makeBaseConfig({ musicMode: 'lyria_web', autoDeleteBothChats: true }), deps);
    expect(lyriaDone.stage).toBe('completed');
    expect(lyriaDone.awaitingUserAction).toBe(false);
    expect(deps.autoLyriaGenerate).toHaveBeenCalledTimes(1);

    // 3. Error-only escalation: lyria timeout pauses on step_2_lyria_music with awaitingUserAction: true
    deps.autoLyriaGenerate = vi.fn().mockResolvedValue({ ok: false, reason: 'lyria_audio_download_timeout' });
    const lyriaTimeout = await startGeminiWebWorkflow(makeBaseConfig({ musicMode: 'lyria_web' }), deps);
    expect(lyriaTimeout.stage).toBe('step_2_lyria_music');
    expect(lyriaTimeout.awaitingUserAction).toBe(true);
    expect(lyriaTimeout.fallbackMessage).toContain('Nie udało się auto-pobrać');
  });

  it('downloads Stage 3 MP4 via Download video button fallback fetch into video/output.mp4 (>100KB)', async () => {
    const fakeMp4 = Buffer.alloc(120 * 1024, 1);
    const evaluate = vi.fn().mockImplementation(async (_p: number, _t: string, expr: string) => {
      if (expr.includes('button[aria-label*="Stop"')) return false;
      if (expr.includes('siblingLeft')) return { clicked: true };
      if (expr.includes('arrayBuffer')) return { b64: fakeMp4.toString('base64') };
      return null;
    });
    const send = vi.fn().mockResolvedValue({});
    const projDir = path.join(projectsDir, 'gem-dl-test');
    const saved = await downloadGeminiTaskVideoMp4({
      chrome: { getStatus: () => ({ port: 9229 }), cdp: { evaluate, send } },
      targetId: 'tab-dl',
      projectDir: projDir,
      rootDir: projectsDir,
      downloadsDir,
      timeoutMs: 2_000,
      pollMs: 20,
      clickWaitMs: 30,
      minBytes: 100 * 1024,
    });
    expect(saved).toBe(path.join(projDir, 'video', 'output.mp4'));
    expect(fs.existsSync(saved!)).toBe(true);
    expect(fs.statSync(saved!).size).toBe(120 * 1024);
    expect(send).toHaveBeenCalledWith(9229, 'tab-dl', 'Browser.setDownloadBehavior', expect.objectContaining({ behavior: 'allow' }), 5_000);
  });
});
