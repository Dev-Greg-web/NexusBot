import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { createHash } from 'node:crypto';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { PresentationRequirementsContract } from './presentationRequirements.ts';
import type { PresentationInspectResult } from './presentationTypes.ts';

export interface PresentationArtifactProof {
  taskId: string;
  executionId: string;
  outputPath: string;
  startedAt: string;
  createdAt: string;
  sha256: string;
  createResult: { ok: true; slideCount: number; contentQa: 'passed' };
}

const artifactsByTaskAndPath = new Map<string, PresentationArtifactProof>();
const requirementsByTaskId = new Map<string, PresentationRequirementsContract>();

function artifactKey(taskId: string, filePath: string): string {
  return `${taskId}\n${path.resolve(filePath).toLowerCase()}`;
}

export function clearTaskArtifacts(taskId?: string): void {
  if (!taskId) return;
  const prefix = `${taskId}\n`;
  for (const key of artifactsByTaskAndPath.keys()) {
    if (key.startsWith(prefix)) artifactsByTaskAndPath.delete(key);
  }
}

export function beginPresentationCreateAttempt(taskId?: string): void {
  clearTaskArtifacts(taskId);
}

export function recordTaskArtifact(taskId: string, filePath: string, proof: PresentationArtifactProof): void {
  artifactsByTaskAndPath.set(artifactKey(taskId, filePath), proof);
}

export function setTaskPresentationRequirements(
  taskId: string | undefined,
  requirements: PresentationRequirementsContract | undefined,
): void {
  if (!taskId) return;
  if (requirements) requirementsByTaskId.set(taskId, requirements);
  else requirementsByTaskId.delete(taskId);
}

export function getTaskPresentationRequirements(
  taskId: string | undefined,
): PresentationRequirementsContract | undefined {
  return taskId ? requirementsByTaskId.get(taskId) : undefined;
}

export function clearTaskPresentationRequirements(taskId: string | undefined): void {
  if (taskId) requirementsByTaskId.delete(taskId);
}

export function verifyFreshArtifact(
  taskId: string | undefined,
  filePath: string,
): { ok: true; proof?: PresentationArtifactProof } | { ok: false; error: string } {
  if (!taskId) return { ok: true };
  const proof = artifactsByTaskAndPath.get(artifactKey(taskId, filePath));
  if (!proof) {
    return {
      ok: false,
      error: 'No successful presentation_create artifact was recorded for this task and path. Stale files cannot be inspected or rendered as this task result.',
    };
  }
  if (!existsSync(filePath)) {
    return { ok: false, error: 'The current task presentation artifact no longer exists.' };
  }
  const sha256 = createHash('sha256').update(readFileSync(filePath)).digest('hex');
  if (sha256 !== proof.sha256) {
    return {
      ok: false,
      error: 'The presentation artifact changed after create; inspect/render is blocked until a fresh create succeeds.',
    };
  }
  return { ok: true, proof };
}

export function resolveEngineScriptPath(): string {
  return path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');
}

export function formatContentQaError(qaResult: PresentationInspectResult): string {
  const allIssues = Array.isArray(qaResult.issues) ? qaResult.issues : [];
  const critical = allIssues.filter((i) => i.severity === 'error');
  const list = critical.length > 0 ? critical : allIssues;
  if (list.length === 0) {
    return 'Generated PPTX failed content QA (no detailed issues returned). It cannot be marked COMPLETED.';
  }
  const lines = list
    .slice(0, 12)
    .map((i) => `${i.slide > 0 ? `Slide ${i.slide}` : 'Deck'} [${i.code}]: ${i.message}`);
  const extra = list.length > 12 ? `\n- ...and ${list.length - 12} more issue(s).` : '';
  return `Generated PPTX failed content QA:\n- ${lines.join('\n- ')}${extra}\nFix these issues and rebuild before marking COMPLETED.`;
}

export function parsePythonJsonOutput<T = Record<string, unknown>>(
  stdout: string,
): { ok: true; value: T } | { ok: false; error: string } {
  const trimmed = (stdout ?? '').trim();
  if (!trimmed) return { ok: false, error: 'Python engine returned empty stdout.' };
  try {
    return { ok: true, value: JSON.parse(trimmed) as T };
  } catch {
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].startsWith('{') || lines[i].startsWith('[')) {
        try {
          return { ok: true, value: JSON.parse(lines[i]) as T };
        } catch {
          continue;
        }
      }
    }
    return { ok: false, error: `Invalid JSON from Python engine: ${trimmed.slice(0, 200)}` };
  }
}

export async function runPythonEngine(
  subcommand: 'build' | 'inspect' | 'render-previews',
  args: string[],
  timeoutMs = 90_000,
  extraEnv?: Record<string, string>,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const scriptPath = resolveEngineScriptPath();
  if (!existsSync(scriptPath)) {
    return { ok: false, stdout: '', stderr: `Presentation engine script not found: ${scriptPath}` };
  }
  const result = await runProcessAsync(resolvePythonBin(), [scriptPath, subcommand, ...args], {
    timeoutMs,
    maxOutputBytes: 16 * 1024 * 1024,
    extraEnv: { ...(extraEnv ?? {}), PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  return { ok: result.ok, stdout: result.stdout, stderr: result.stderr };
}
