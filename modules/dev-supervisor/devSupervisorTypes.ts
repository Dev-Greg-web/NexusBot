export type DevSupervisorStatus = 'ready_for_review' | 'failed' | 'cancelled';

export interface DevSupervisorJob {
  repoDir: string;
  taskPrompt: string;
  branchSlug: string;
  cli?: 'agy' | 'codex';
  maxAttempts?: number;
  testCommand?: string;
}

export interface DevVerificationResult {
  ok: boolean;
  branch: string;
  attempts: number;
  diffStat: string;
  status: DevSupervisorStatus;
  error?: string;
}
