import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { writeFileAtomicSyncWithRetry } from '../../shared/utils/atomicWrite.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { cdpBrowserAction } from '../nexus-live/cdpBrowserActions.ts';
import { executeLiveWorkflowIntent } from '../nexus-live/liveWorkflowPilot.ts';
import { launchAppFast } from './startupAppIndex.ts';
import { closeWindowGracefullyFast, createFolderStructureFast, focusWindowFast } from './windowsDirectControl.ts';

export type InstantCommandStep =
  | { type: 'create_folders'; baseDir: string; folderNameTemplate?: string; subfolders: string[] }
  | { type: 'open_app'; appQueryOrPath: string }
  | { type: 'close_app'; appQuery: string }
  | { type: 'focus_window'; windowQuery: string }
  | { type: 'open_url'; url: string }
  | { type: 'open_folder'; path: string }
  | { type: 'run_workflow'; workflowId: string };

export interface CustomInstantCommand {
  id: string;
  name: string;
  enabled: boolean;
  triggers: string[];
  spokenReply: string;
  steps: InstantCommandStep[];
  createdAt: string;
  updatedAt: string;
}

export interface StepExecutionResult {
  type: InstantCommandStep['type'];
  ok: boolean;
  summary: string;
  durationMs: number;
  error?: string;
}

export interface CommandRunResult {
  ok: boolean;
  commandId: string;
  commandName: string;
  spokenReply: string;
  durationMs: number;
  steps: StepExecutionResult[];
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'data', 'custom-instant-commands.json');

export function normalizePolishText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[„”"'`.,!?;:()\[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) dp[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[b.length];
}

function stringSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshtein(a, b) / maxLen;
}

function tokenSimilarity(inputNorm: string, triggerNorm: string): number {
  const aTokens = inputNorm.split(' ').filter(Boolean);
  const bTokens = triggerNorm.split(' ').filter(Boolean);
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  let score = 0;
  for (const bt of bTokens) {
    let best = 0;
    for (const at of aTokens) {
      const sim = at === bt ? 1 : stringSimilarity(at, bt);
      if (sim > best) best = sim;
    }
    score += best;
  }
  const recall = score / bTokens.length;
  const precision = Math.min(1, bTokens.length / aTokens.length);
  return recall * 0.78 + precision * 0.22;
}

export function loadCustomInstantCommands(storePath = DEFAULT_STORE_PATH): CustomInstantCommand[] {
  try {
    if (!existsSync(storePath)) return [];
    const parsed = JSON.parse(readFileSync(storePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as CustomInstantCommand[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomInstantCommands(commands: CustomInstantCommand[], storePath = DEFAULT_STORE_PATH): void {
  const dir = path.dirname(storePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileAtomicSyncWithRetry(storePath, JSON.stringify(commands, null, 2));
}

export function upsertCustomInstantCommand(
  input: Omit<CustomInstantCommand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  storePath = DEFAULT_STORE_PATH,
): CustomInstantCommand {
  const commands = loadCustomInstantCommands(storePath);
  const now = new Date().toISOString();
  const id = input.id?.trim() || `cmd-${randomUUID().slice(0, 8)}`;
  const existingIdx = commands.findIndex((c) => c.id === id);
  const cleanTriggers = input.triggers.map((t) => t.trim()).filter(Boolean);
  const record: CustomInstantCommand = {
    id,
    name: input.name.trim(),
    enabled: Boolean(input.enabled),
    triggers: cleanTriggers,
    spokenReply: input.spokenReply.trim() || 'Gotowe.',
    steps: input.steps,
    createdAt: existingIdx >= 0 ? commands[existingIdx].createdAt : now,
    updatedAt: now,
  };
  if (existingIdx >= 0) commands[existingIdx] = record;
  else commands.push(record);
  saveCustomInstantCommands(commands, storePath);
  return record;
}

export function deleteCustomInstantCommand(id: string, storePath = DEFAULT_STORE_PATH): boolean {
  const commands = loadCustomInstantCommands(storePath);
  const next = commands.filter((c) => c.id !== id);
  if (next.length === commands.length) return false;
  saveCustomInstantCommands(next, storePath);
  return true;
}

export function matchCustomInstantCommand(
  transcript: string,
  commands?: CustomInstantCommand[],
  minScore = 0.82,
): { command: CustomInstantCommand; trigger: string; score: number } | null {
  const inputNorm = normalizePolishText(transcript);
  if (!inputNorm) return null;
  const list = (commands ?? loadCustomInstantCommands()).filter((c) => c.enabled);
  let best: { command: CustomInstantCommand; trigger: string; score: number } | null = null;

  for (const command of list) {
    for (const trigger of command.triggers) {
      const trigNorm = normalizePolishText(trigger);
      if (!trigNorm) continue;
      if (inputNorm === trigNorm) {
        return { command, trigger, score: 1 };
      }
      const charSim = stringSimilarity(inputNorm, trigNorm);
      const tokSim = tokenSimilarity(inputNorm, trigNorm);
      const score = Math.max(charSim, tokSim);
      if (score >= minScore && (!best || score > best.score)) {
        best = { command, trigger, score };
      }
    }
  }
  return best;
}

async function runSingleStep(step: InstantCommandStep): Promise<StepExecutionResult> {
  const started = performance.now();
  const isCloud = getRuntimeConfig().isCloud;
  try {
    switch (step.type) {
      case 'create_folders': {
        const res = createFolderStructureFast(step.baseDir, step.subfolders, step.folderNameTemplate);
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: res.durationMs, error: res.error };
      }
      case 'open_app': {
        const res = launchAppFast(step.appQueryOrPath);
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: res.durationMs, error: res.error };
      }
      case 'close_app': {
        const res = closeWindowGracefullyFast(step.appQuery);
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: res.durationMs, error: res.error };
      }
      case 'focus_window': {
        const res = focusWindowFast(step.windowQuery);
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: res.durationMs, error: res.error };
      }
      case 'open_url': {
        const res = await cdpBrowserAction('browser_open_url', { url: step.url });
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: Math.round(performance.now() - started) };
      }
      case 'open_folder': {
        if (isCloud || process.platform !== 'win32') {
          return { type: step.type, ok: false, summary: 'Otwieranie folderów jest niedostępne w trybie chmurowym.', durationMs: Math.round(performance.now() - started), error: 'unavailable_in_cloud' };
        }
        killSwitch.assertAuthorized();
        const settings = computerUseService.getSettings();
        const safePath = validateApprovedPath(step.path, settings.approvedDirs, { allowAllUserDirs: settings.allowAllUserDirs });
        const child = spawn('explorer.exe', [safePath], { detached: true, stdio: 'ignore', shell: false });
        child.unref();
        return { type: step.type, ok: true, summary: `Otwarto folder ${path.basename(safePath)}.`, durationMs: Math.round(performance.now() - started) };
      }
      case 'run_workflow': {
        const res = await executeLiveWorkflowIntent(getDatabase(), { kind: 'run', workflowQuery: step.workflowId, topic: '' });
        return { type: step.type, ok: res.ok, summary: res.summary, durationMs: Math.round(performance.now() - started) };
      }
      default:
        return { type: (step as { type: string }).type as InstantCommandStep['type'], ok: false, summary: 'Nieznany krok.', durationMs: 0, error: 'unknown_step' };
    }
  } catch (err) {
    return {
      type: step.type,
      ok: false,
      summary: `Błąd kroku: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeCustomInstantCommand(command: CustomInstantCommand): Promise<CommandRunResult> {
  const started = performance.now();
  const steps: StepExecutionResult[] = [];
  for (const step of command.steps) {
    steps.push(await runSingleStep(step));
  }
  const allOk = steps.every((s) => s.ok);
  const failed = steps.find((s) => !s.ok);
  return {
    ok: allOk,
    commandId: command.id,
    commandName: command.name,
    spokenReply: allOk ? command.spokenReply : (failed?.summary || `Nie udało się wykonać komendy ${command.name}.`),
    durationMs: Math.round(performance.now() - started),
    steps,
  };
}
