import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChromeSessionManager } from '../../browser/chromeSessionManager.ts';
import type { AuthBarrierDetection } from '../../browser/chromeAuthBarrier.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { resolveVideoProjectsDir } from '../../motion-studio/projectStore.ts';
import { pasteAndSubmitGeminiPrompt } from './geminiCdpActions.ts';
import type { GeneratePromptbookResult } from './geminiPromptbook.ts';
import type { FinalizeGeminiVideoResult } from './geminiStudioMedia.ts';
import type { GeminiLang, GeminiWorkflowState } from './geminiStudioTypes.ts';

export const GEMINI_APP_URL = 'https://gemini.google.com/app';
const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;

export interface GeminiChromeLike {
  getStatus: () => { port: number };
  openOrFocusUrl: ChromeSessionManager['openOrFocusUrl'];
  cdp: Pick<ChromeSessionManager['cdp'], 'evaluate'> & Partial<Pick<ChromeSessionManager['cdp'], 'send'>>;
}

export interface GeminiAuthBarrierLike {
  inspectTarget: (
    manager: ChromeSessionManager,
    targetId: string,
    opts?: { taskId?: string; expectedOrigin?: string },
  ) => Promise<AuthBarrierDetection>;
  clearAwaiting: (taskId: string, opts?: { emitResume?: boolean; url?: string }) => unknown;
}

export interface GeminiWorkflowDeps {
  chromeManager?: GeminiChromeLike;
  authBarrier?: GeminiAuthBarrierLike;
  projectsBaseDir?: string;
  downloadsDir?: string;
  approvedDirs?: string[];
  editorWaitTimeoutMs?: number;
  responseWaitTimeoutMs?: number;
  responseStableMs?: number;
  responsePollMs?: number;
  musicLibraryDir?: string;
  lyriaWaitTimeoutMs?: number;
  mp4WaitTimeoutMs?: number;
  downloadPollMs?: number;
  autoLyriaGenerate?: (params: {
    chrome: import('./geminiCdpActions.ts').GeminiCdpLike;
    targetId: string;
    musicPrompt: string;
    projectDir: string;
    rootDir: string;
    downloadsDir?: string;
    timeoutMs?: number;
  }) => Promise<{ ok: boolean; musicPath?: string; reason?: string }>;
  waitForMp4Download?: (params: {
    sinceMs: number;
    projectDir: string;
    downloadsDir?: string;
    timeoutMs: number;
  }) => Promise<string | null>;
  synthesizeVoiceover?: (params: {
    text: string;
    lang: GeminiLang;
    outputPath: string;
    approvedDirs: string[];
  }) => Promise<{ ok: boolean; path?: string; error?: string }>;
  generatePromptbook?: (params: {
    projectId: string;
    config: GeminiWorkflowState['config'];
    sceneConcept?: string;
    musicPrompt?: string;
    voiceoverScript?: string;
    socialCaptions?: GeminiWorkflowState['socialCaptions'];
    approvedDirs: string[];
    projectsBaseDir?: string;
  }) => Promise<GeneratePromptbookResult>;
  downloadGeminiPdf?: (params: {
    chrome: GeminiChromeLike;
    targetId: string;
    projectId: string;
    topic: string;
    sinceMs: number;
    downloadsDir?: string;
    projectsBaseDir?: string;
    approvedDirs: string[];
  }) => Promise<GeneratePromptbookResult & { source?: 'gemini_pdf' }>;
  finalizeVideo?: (params: {
    projectId: string;
    state: GeminiWorkflowState;
    rawVideoPath: string;
    approvedDirs: string[];
    projectsBaseDir?: string;
  }) => Promise<FinalizeGeminiVideoResult>;
}

export function getApprovedDirs(deps?: GeminiWorkflowDeps): string[] {
  const rootDir = resolveVideoProjectsDir({ baseDir: deps?.projectsBaseDir });
  const downloads = path.resolve(deps?.downloadsDir ?? path.join(os.homedir(), 'Downloads'));
  const extras = (deps?.approvedDirs ?? []).map((d) => path.resolve(d));
  return [rootDir, downloads, path.resolve(process.cwd(), 'data'), path.resolve(os.tmpdir()), ...extras];
}

export function resolveWorkflowFile(projectId: string, baseDir?: string): { rootDir: string; projectDir: string; workflowPath: string } {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid video projectId: "${projectId}"`);
  }
  const rootDir = resolveVideoProjectsDir({ baseDir });
  const projectDir = validateApprovedPath(path.join(rootDir, projectId), [rootDir]);
  const workflowPath = validateApprovedPath(path.join(projectDir, 'geminiWorkflow.json'), [rootDir]);
  return { rootDir, projectDir, workflowPath };
}

export function saveGeminiWorkflow(state: GeminiWorkflowState, opts?: { projectsBaseDir?: string }): GeminiWorkflowState {
  const { projectDir, workflowPath } = resolveWorkflowFile(state.projectId, opts?.projectsBaseDir);
  const next: GeminiWorkflowState = { ...state, updatedAt: new Date().toISOString() };
  fs.mkdirSync(projectDir, { recursive: true });
  const tmpPath = `${workflowPath}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, workflowPath);
  return next;
}

export function loadGeminiWorkflow(projectId: string, opts?: { projectsBaseDir?: string }): GeminiWorkflowState | null {
  const { workflowPath } = resolveWorkflowFile(projectId, opts?.projectsBaseDir);
  if (!fs.existsSync(workflowPath)) return null;
  return JSON.parse(fs.readFileSync(workflowPath, 'utf8')) as GeminiWorkflowState;
}

export function requireGeminiWorkflow(projectId: string, deps?: GeminiWorkflowDeps): GeminiWorkflowState {
  const found = loadGeminiWorkflow(projectId, { projectsBaseDir: deps?.projectsBaseDir });
  if (!found) throw new Error(`Nie znaleziono przepływu Gemini dla projektu "${projectId}".`);
  return found;
}

export interface GeminiWorkflowSummary {
  projectId: string;
  title: string;
  day?: number;
  step: number;
  stage: GeminiWorkflowState['stage'];
  status: 'active' | 'awaiting_user' | 'error' | 'completed';
  updatedAt: string;
  hasPromptbook: boolean;
  hasMusic: boolean;
  hasVideo: boolean;
  lastError?: string;
}

const STAGE_TO_STEP: Record<GeminiWorkflowState['stage'], number> = {
  idle: 0, awaiting_human_auth: 0, step_1_concept: 1, step_2_lyria_music: 2, step_3_task_render: 3, completed: 4, failed: 3,
};

export function listGeminiWorkflows(opts?: { projectsBaseDir?: string }): GeminiWorkflowSummary[] {
  const rootDir = resolveVideoProjectsDir({ baseDir: opts?.projectsBaseDir });
  if (!fs.existsSync(rootDir)) return [];
  const items: GeminiWorkflowSummary[] = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SAFE_PROJECT_ID_RE.test(entry.name)) continue;
    const wfPath = path.join(rootDir, entry.name, 'geminiWorkflow.json');
    if (!fs.existsSync(wfPath)) continue;
    try {
      const wf = JSON.parse(fs.readFileSync(wfPath, 'utf8')) as GeminiWorkflowState;
      const status: GeminiWorkflowSummary['status'] = wf.stage === 'completed' ? 'completed'
        : wf.stage === 'failed' || Boolean(wf.error) ? 'error'
          : wf.awaitingUserAction ? 'awaiting_user' : 'active';
      items.push({
        projectId: wf.projectId || entry.name,
        title: wf.config?.topic || entry.name,
        day: wf.config?.source === 'plan_90' ? wf.config?.day : undefined,
        step: STAGE_TO_STEP[wf.stage] ?? 0,
        stage: wf.stage,
        status,
        updatedAt: wf.updatedAt || wf.createdAt || new Date(0).toISOString(),
        hasPromptbook: Boolean(wf.promptbookAssetId || wf.promptbookPath),
        hasMusic: Boolean(wf.musicPath),
        hasVideo: Boolean(wf.mediaAssetId || wf.finalVideoPath || wf.rawVideoPath),
        lastError: wf.error || wf.promptbookError,
      });
    } catch { /* skip unreadable manifest without deleting it */ }
  }
  return items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function deleteGeminiWorkflow(projectId: string, opts?: { projectsBaseDir?: string }): { ok: boolean; deleted: boolean; projectId: string } {
  const { rootDir, projectDir } = resolveWorkflowFile(projectId, opts?.projectsBaseDir);
  const safeDir = validateApprovedPath(projectDir, [rootDir]);
  if (!fs.existsSync(safeDir)) return { ok: true, deleted: false, projectId };
  fs.rmSync(safeDir, { recursive: true, force: true });
  return { ok: true, deleted: true, projectId };
}

export async function tryPastePromptIntoTab(
  chrome: GeminiChromeLike,
  targetId: string,
  text: string,
  waitTimeoutMs?: number,
  skipSubmit?: boolean,
): Promise<{ pasted: boolean; submitted: boolean; reason?: string }> {
  const res = await pasteAndSubmitGeminiPrompt(chrome, targetId, text, { waitTimeoutMs, skipSubmit });
  return { pasted: res.ok, submitted: res.submitted, reason: res.reason };
}
