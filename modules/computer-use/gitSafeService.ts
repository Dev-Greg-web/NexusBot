import { execFile } from 'node:child_process';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from './localFileService.ts';
import { buildSanitizedShellEnv } from './localShellService.ts';

const MAX_OUTPUT = 16_000;

export const GIT_SAFE_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'git_status',
    source: 'local_fs',
    title: 'Git Status',
    description: 'Inspect git status inside an approved repository directory (read-only).',
    inputSchema: {
      type: 'object',
      properties: { cwd: { type: 'string', description: 'Repository directory path.' } },
      required: ['cwd'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'git_diff',
    source: 'local_fs',
    title: 'Git Diff',
    description: 'Read git diff inside an approved repository directory (read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Repository directory path.' },
        staged: { type: 'boolean', description: 'Show staged diff.' },
      },
      required: ['cwd'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'git_log',
    source: 'local_fs',
    title: 'Git Log',
    description: 'Show recent git commits inside an approved repository directory (read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Repository directory path.' },
        limit: { type: 'number', description: 'Max commits (default 10, max 30).' },
      },
      required: ['cwd'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'git_branch',
    source: 'local_fs',
    title: 'Git Create/Switch Local Branch',
    description: 'Create or switch a local git branch inside an approved repository (never deletes remote branches).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Repository directory path.' },
        name: { type: 'string', description: 'Local branch name.' },
        create: { type: 'boolean', description: 'Create new branch with -b.' },
      },
      required: ['cwd', 'name'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'git_commit',
    source: 'local_fs',
    title: 'Git Commit',
    description: 'Stage specified files (or all tracked) and create a local commit. Requires explicit approval; never pushes.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Repository directory path.' },
        message: { type: 'string', description: 'Commit message.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Optional relative file paths to stage.' },
      },
      required: ['cwd', 'message'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: true,
  },
];

function runGit(cwd: string, args: string[], timeoutMs = 15_000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, env: buildSanitizedShellEnv(), timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || 'git command failed').trim().slice(0, 1000)));
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

export async function executeGitSafeTool(
  toolName: string,
  args: Record<string, unknown>,
  options: { approvedDirs: string[]; allowAllUserDirs?: boolean },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const finish = (partial: Omit<ComputerToolResult, 'toolName' | 'source' | 'durationMs'>): ComputerToolResult => ({
    ...partial,
    toolName,
    source: 'local_fs',
    durationMs: Date.now() - started,
  });

  try {
    killSwitch.assertAuthorized();
  } catch (err) {
    return finish({ ok: false, status: 'blocked', verified: false, text: '', error: err instanceof Error ? err.message : String(err) });
  }

  let cwd: string;
  try {
    const rawCwd = typeof args.cwd === 'string' ? args.cwd : '';
    cwd = validateApprovedPath(rawCwd, options.approvedDirs, { allowAllUserDirs: options.allowAllUserDirs });
  } catch (err) {
    return finish({ ok: false, status: 'blocked', verified: false, text: '', error: err instanceof Error ? err.message : String(err) });
  }

  try {
    if (toolName === 'git_status') {
      const { stdout } = await runGit(cwd, ['status', '--short', '--branch']);
      return finish({ ok: true, status: 'verified', verified: true, text: stdout.slice(0, MAX_OUTPUT) || '(clean working tree)' });
    }
    if (toolName === 'git_diff') {
      const gitArgs = ['diff'];
      if (args.staged) gitArgs.push('--staged');
      const { stdout } = await runGit(cwd, gitArgs);
      return finish({ ok: true, status: 'verified', verified: true, text: stdout.slice(0, MAX_OUTPUT) || '(no diff)' });
    }
    if (toolName === 'git_log') {
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(30, Math.max(1, Math.round(args.limit))) : 10;
      const { stdout } = await runGit(cwd, ['log', `-n`, String(limit), '--oneline']);
      return finish({ ok: true, status: 'verified', verified: true, text: stdout.slice(0, MAX_OUTPUT) || '(no commits)' });
    }
    if (toolName === 'git_branch') {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name || !/^[a-zA-Z0-9._/-]+$/.test(name) || name.startsWith('-')) {
        return finish({ ok: false, status: 'error', verified: false, text: '', error: 'Invalid local branch name.' });
      }
      const gitArgs = args.create ? ['checkout', '-b', name] : ['checkout', name];
      const { stdout, stderr } = await runGit(cwd, gitArgs);
      return finish({ ok: true, status: 'verified', verified: true, text: (stdout || stderr || `Switched to ${name}`).slice(0, MAX_OUTPUT) });
    }
    if (toolName === 'git_commit') {
      const message = typeof args.message === 'string' ? args.message.trim() : '';
      if (!message) {
        return finish({ ok: false, status: 'error', verified: false, text: '', error: 'Commit message is required.' });
      }
      if (Array.isArray(args.files) && args.files.length > 0) {
        const safeFiles = args.files.filter((f): f is string => typeof f === 'string' && !f.startsWith('-') && !f.includes('..'));
        if (safeFiles.length > 0) await runGit(cwd, ['add', '--', ...safeFiles]);
      }
      const { stdout } = await runGit(cwd, ['commit', '-m', message]);
      return finish({ ok: true, status: 'verified', verified: true, text: stdout.slice(0, MAX_OUTPUT) });
    }
    return finish({ ok: false, status: 'error', verified: false, text: '', error: `Unknown git tool: ${toolName}` });
  } catch (err) {
    return finish({ ok: false, status: 'error', verified: false, text: '', error: err instanceof Error ? err.message : String(err) });
  }
}

const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

function sanitizeRefSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64) || 'task';
}

export async function createShadowCheckpoint(workspaceDir: string, taskId: string): Promise<string | null> {
  try {
    killSwitch.assertAuthorized();
    const { stdout: insideTree } = await runGit(workspaceDir, ['rev-parse', '--is-inside-work-tree'], 5_000);
    if (insideTree.trim() !== 'true') return null;

    let hash = '';
    try {
      const { stdout: stashOut } = await runGit(workspaceDir, ['stash', 'create', `nexus-checkpoint-${taskId}`], 10_000);
      hash = stashOut.trim();
    } catch {
      hash = '';
    }
    if (!hash) {
      const { stdout: headOut } = await runGit(workspaceDir, ['rev-parse', 'HEAD'], 5_000);
      hash = headOut.trim();
    }
    if (!COMMIT_HASH_RE.test(hash)) return null;

    const refName = `refs/nexus-checkpoints/${sanitizeRefSegment(taskId)}-${Date.now()}`;
    try {
      await runGit(workspaceDir, ['update-ref', refName, hash], 5_000);
    } catch {
      // Non-fatal: hash is still usable for rollback
    }
    return hash;
  } catch {
    return null;
  }
}

import { randomUUID } from 'node:crypto';
import { copyFile, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function backupSingleFile(filePath: string): Promise<string | null> {
  try {
    const resolved = path.resolve(filePath);
    const backupPath = path.join(os.tmpdir(), `nexus-backup-${randomUUID()}-${path.basename(resolved)}`);
    await copyFile(resolved, backupPath);
    return backupPath;
  } catch {
    return null;
  }
}

export async function restoreSingleFile(backupPath: string, filePath: string): Promise<boolean> {
  try {
    await copyFile(backupPath, path.resolve(filePath));
    return true;
  } catch {
    return false;
  } finally {
    await unlink(backupPath).catch(() => {});
  }
}

export async function rollbackToCheckpoint(_workspaceDir: string, _checkpointHash: string): Promise<boolean> {
  // Destructive `git reset --hard` / `git clean -fd` rollback is disabled to protect user files.
  return false;
}
