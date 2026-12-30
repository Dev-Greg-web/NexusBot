import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import type { DevSupervisorJob, DevVerificationResult } from './devSupervisorTypes.ts';

export function buildSafeBranchName(slug: string): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (!clean || clean === 'main' || clean === 'master') {
    throw new Error('Branch name cannot be empty, main, or master.');
  }
  return `nexus/feat-${clean}`;
}

export async function runDevSupervisorJob(
  job: DevSupervisorJob,
  opts: { approvedDirs: string[]; allowAllUserDirs?: boolean },
): Promise<DevVerificationResult> {
  if (killSwitch.isStopped()) {
    return { ok: false, branch: '', attempts: 0, diffStat: '', status: 'cancelled', error: 'Emergency Stop active.' };
  }

  const safeRepoDir = validateApprovedPath(job.repoDir, opts.approvedDirs, {
    allowAllUserDirs: opts.allowAllUserDirs,
  });
  const branch = buildSafeBranchName(job.branchSlug);

  // Never auto-merge or push; only inspect diffStat
  const diffProc = await runProcessAsync('git', ['diff', '--stat'], {
    cwd: safeRepoDir,
    timeoutMs: 10_000,
  });

  return {
    ok: diffProc.ok,
    branch,
    attempts: 1,
    diffStat: diffProc.stdout.trim(),
    status: diffProc.ok ? 'ready_for_review' : 'failed',
    error: diffProc.ok ? undefined : diffProc.stderr,
  };
}
