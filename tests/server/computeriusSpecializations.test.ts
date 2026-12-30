import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAudioCapabilitySnapshot } from '../../modules/media/audio/audioService.ts';
import { parseComputerUseCommand } from '../../modules/computer-use/computerUseCommand.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { executeGeminiTool, getGeminiCapabilitySnapshot } from '../../modules/integrations/gemini/geminiService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildSpecializationsSnapshot } from '../../modules/computer-use/specializationsSnapshot.ts';
import { executeNotebookLmTool } from '../../modules/integrations/notebooklm/notebooklmService.ts';
import { verifyRenderedVideo } from '../../modules/media/video/mediaProbe.ts';
import { discoverVideoEnvironment } from '../../modules/media/video/resolveDiscovery.ts';
import { executeVideoEditingTool } from '../../modules/media/video/videoEditingService.ts';
import { getRegisteredTool, listRegisteredTools } from '../../modules/tools/toolRegistry.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';

describe('Computerius specializations: command parsing & registry', () => {
  it('reports implemented capabilities and does not advertise unavailable media generators', () => {
    const snapshot = buildSpecializationsSnapshot(null);
    const byId = new Map(snapshot.map((item) => [item.id, item]));
    expect(byId.get('coding')?.available).toBe(true);
    expect(byId.get('documents')?.capabilities).toContain('read');
    expect(byId.get('image-studio')).toMatchObject({ available: false, capabilities: [] });
    const audioSnap = getAudioCapabilitySnapshot();
    expect(byId.get('audio-voice')?.available).toBe(audioSnap.available);
    expect(byId.get('audio-voice')?.capabilities).toEqual(audioSnap.capabilities);
    expect(byId.get('gemini')?.available).toBe(getGeminiCapabilitySnapshot().available);
  }, 15_000);

  it('registers notebooklm, gemini, video_editing, davinci_resolve, and browser in registry & service', () => {
    for (const id of ['notebooklm', 'gemini', 'video_editing', 'davinci_resolve', 'browser']) {
      expect(getRegisteredTool(id)).toBeDefined();
    }
    const toolNames = new Set(computerUseService.listTools().map((t) => t.name));
    expect(toolNames.has('notebooklm_prepare_sources')).toBe(true);
    expect(toolNames.has('notebooklm_open')).toBe(true);
    expect(toolNames.has('notebooklm_verify_output')).toBe(true);
    expect(toolNames.has('gemini_inspect_session')).toBe(true);
    expect(toolNames.has('gemini_analyze_files')).toBe(true);
    expect(toolNames.has('gemini_verify_report')).toBe(true);
    expect(toolNames.has('video_probe_media')).toBe(true);
    expect(toolNames.has('video_plan_edit')).toBe(true);
    expect(toolNames.has('davinci_probe_environment')).toBe(true);
    expect(toolNames.has('davinci_project_action')).toBe(true);
    expect(toolNames.has('davinci_import_media')).toBe(true);
    expect(toolNames.has('davinci_build_timeline')).toBe(true);
    expect(toolNames.has('davinci_render_export')).toBe(true);
    expect(toolNames.has('video_verify_export')).toBe(true);
    expect(listRegisteredTools().length).toBeGreaterThanOrEqual(15);
  });

  it('parses @computerius specializations and keeps @computer-use alias compatible', () => {
    expect(parseComputerUseCommand('@computerius notebooklm Prepare study guide')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'notebooklm',
      task: 'Prepare study guide',
    });
    expect(parseComputerUseCommand('@computerius davinci-resolve Build 60s reel')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'davinci-resolve',
      task: 'Build 60s reel',
    });
    expect(parseComputerUseCommand('@computerius gemini Compare docs')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'gemini',
      task: 'Compare docs',
    });
    expect(parseComputerUseCommand('@computerius browser Open site')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'browser',
      task: 'Open site',
    });
    expect(parseComputerUseCommand('@computerius desktop-control Click button')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'desktop-control',
      task: 'Click button',
    });
    expect(parseComputerUseCommand('@computerius video-editing Cut clips')).toEqual({
      invoked: true,
      aliasUsed: 'computerius',
      specialization: 'video-editing',
      task: 'Cut clips',
    });
    expect(parseComputerUseCommand('@computer-use Open Notepad')).toEqual({
      invoked: true,
      aliasUsed: 'computer-use',
      specialization: 'auto',
      task: 'Open Notepad',
    });
    expect(parseComputerUseCommand('`@computerius notebooklm` in code')).toEqual({
      invoked: false,
      task: '',
    });
    expect(parseComputerUseCommand('@computerius notebooklm').error).toBeTruthy();
  });

  it('routes multi-module NotebookLM -> Gemini -> Documents and Gemini -> Video Editing -> DaVinci Resolve workflows', () => {
    const plan1 = planToolRouting({
      text: 'Otwórz NotebookLM, przeanalizuj materiały PDF w Google Gemini i przygotuj raport DOCX',
    });
    expect(plan1.selectedToolIds).toContain('notebooklm');
    expect(plan1.selectedToolIds).toContain('gemini');
    expect(plan1.selectedToolIds).toContain('document');
    const docStep = plan1.steps.find((s) => s.toolId === 'document');
    expect(docStep?.dependsOn).toContain('notebooklm');
    expect(docStep?.dependsOn).toContain('gemini');

    const plan2 = planToolRouting({
      text: 'W Gemini zaplanuj koncepcję filmu, a potem zmontuj go w DaVinci Resolve i zapisz plik',
    });
    expect(plan2.selectedToolIds).toContain('gemini');
    expect(plan2.selectedToolIds).toContain('video_editing');
    expect(plan2.selectedToolIds).toContain('davinci_resolve');
    expect(plan2.steps.find((s) => s.toolId === 'davinci_resolve')?.dependsOn).toContain('video_editing');
  });
});

describe('Computerius specializations: execution, safety & Emergency Stop', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-computerius-'));
    killSwitch.release();
  });

  afterEach(() => {
    killSwitch.release();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks NotebookLM, Gemini, and Video tools when Emergency Stop is active', async () => {
    killSwitch.activate('test stop');
    const nlm = await executeNotebookLmTool('notebooklm_prepare_sources', { paths: [path.join(tmpDir, 'a.pdf')] }, { approvedDirs: [tmpDir] });
    const gem = await executeGeminiTool('gemini_inspect_session', {}, { approvedDirs: [tmpDir] });
    const vid = await executeVideoEditingTool('davinci_probe_environment', {}, { approvedDirs: [tmpDir] });
    expect(nlm.ok).toBe(false);
    expect(nlm.status).toBe('blocked');
    expect(gem.ok).toBe(false);
    expect(gem.status).toBe('blocked');
    expect(vid.ok).toBe(false);
    expect(vid.status).toBe('blocked');
  });

  it('validates NotebookLM source manifests, rejects disallowed URLs, and verifies saved output', async () => {
    const validPdf = path.join(tmpDir, 'notes.pdf');
    writeFileSync(validPdf, '%PDF-1.4 sample content');
    const prep = await executeNotebookLmTool('notebooklm_prepare_sources', { paths: [validPdf] }, { approvedDirs: [tmpDir] });
    expect(prep.ok).toBe(true);
    expect(prep.verified).toBe(true);

    const badUrl = await executeNotebookLmTool('notebooklm_open', { notebookUrl: 'https://evil.example.com' }, { approvedDirs: [tmpDir] });
    expect(badUrl.ok).toBe(false);
    expect(badUrl.status).toBe('blocked');

    const summary = path.join(tmpDir, 'summary.md');
    writeFileSync(summary, '# Egzamin ósmoklasisty\nNajważniejsze zagadnienia z matematyki i języka polskiego.');
    const verOk = await executeNotebookLmTool('notebooklm_verify_output', { outputPath: summary, expectedKeywords: ['Egzamin'] }, { approvedDirs: [tmpDir] });
    expect(verOk.ok).toBe(true);
    expect(verOk.verified).toBe(true);
  });

  it('validates Gemini report formats strictly (rejects fake .docx)', async () => {
    const fakeDocx = path.join(tmpDir, 'fake.docx');
    writeFileSync(fakeDocx, 'not a real docx');
    const res = await executeGeminiTool('gemini_verify_report', { outputPath: fakeDocx }, { approvedDirs: [tmpDir] });
    expect(res.ok).toBe(false);
    expect(res.verified).toBe(false);

    const validMd = path.join(tmpDir, 'report.md');
    writeFileSync(validMd, '# Report\nVerified comparison findings.');
    const mdRes = await executeGeminiTool('gemini_verify_report', { outputPath: validMd }, { approvedDirs: [tmpDir] });
    expect(mdRes.ok).toBe(true);
    expect(mdRes.verified).toBe(true);
  });

  it('respects AbortSignal cancellation in video/NotebookLM tools', async () => {
    const ac = new AbortController();
    ac.abort();
    const res = await executeVideoEditingTool('video_probe_media', { filePaths: [path.join(tmpDir, 'x.mp4')] }, { approvedDirs: [tmpDir], signal: ac.signal });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('cancelled');
  });

  it('runs real ffmpeg/ffprobe media probe, black-frame QA failure, and preview PNG extraction when ffmpeg exists', async () => {
    const env = discoverVideoEnvironment();
    if (!env.ffmpegPath || !env.ffprobePath) return;

    const goodMp4 = path.join(tmpDir, 'good.mp4');
    const blackMp4 = path.join(tmpDir, 'black.mp4');
    execFileSync(env.ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', goodMp4,
    ], { timeout: 20_000 });
    execFileSync(env.ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', blackMp4,
    ], { timeout: 20_000 });

    const goodQa = await verifyRenderedVideo({ filePath: goodMp4, expectedMinDurationSec: 1.5, expectedMaxDurationSec: 3, expectAudio: true });
    expect(goodQa.verified).toBe(true);
    expect(goodQa.isAllBlack).toBe(false);
    expect(goodQa.previewPaths.length).toBeGreaterThan(0);

    const blackQa = await verifyRenderedVideo({ filePath: blackMp4, expectedMinDurationSec: 1.5, expectedMaxDurationSec: 3, expectAudio: true });
    expect(blackQa.verified).toBe(false);
    expect(blackQa.isAllBlack).toBe(true);
  }, 30_000);
});
