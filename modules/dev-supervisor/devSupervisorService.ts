import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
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

  validateApprovedPath(job.repoDir, opts.approvedDirs, {
    allowAllUserDirs: opts.allowAllUserDirs,
  });
  const branch = buildSafeBranchName(job.branchSlug);

  return {
    ok: false,
    branch,
    attempts: 0,
    diffStat: '',
    status: 'failed',
    error: 'Dev Supervisor execution is not implemented yet (501 Not Implemented).',
  };
}
