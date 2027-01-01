import type { DatabaseSync } from 'node:sqlite';
import type { ApprovalRequestRecord } from '../approvals/approvalInboxService.ts';
import { WorkflowGraphManager } from './workflowGraphManager.ts';
import { runWorkflowDagWaves, type DagNodeState, type DagRunResult } from './workflowDagRunner.ts';

export async function resumeWorkflowFromApproval(
  db: DatabaseSync,
  approval: ApprovalRequestRecord,
): Promise<DagRunResult | null> {
  if (approval.kind !== 'workflow_approval') return null;
  const payload = approval.payload ?? {};
  const workflowId = typeof payload.workflowId === 'string' ? payload.workflowId.trim() : '';
  const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
  if (!workflowId || !runId) return null;

  const row = db
    .prepare('SELECT status, node_states_json FROM workflow_runs WHERE id = ? AND workflow_id = ?')
    .get(runId, workflowId) as { status?: string; node_states_json?: string } | undefined;
  if (!row || row.status !== 'waiting_approval') return null;

  if (approval.status === 'rejected') {
    db.prepare('UPDATE workflow_runs SET status = ?, updated_at = ? WHERE id = ?').run(
      'failed',
      new Date().toISOString(),
      runId,
    );
    return null;
  }

  if (approval.status !== 'approved') return null;
  const manager = new WorkflowGraphManager(db);
  const wf = manager.getWorkflow(workflowId);
  if (!wf) return null;

  let completedStates: Record<string, DagNodeState> = {};
  try {
    const parsed = JSON.parse(row.node_states_json || '{}') as Record<string, DagNodeState>;
    if (parsed && typeof parsed === 'object') completedStates = parsed;
  } catch {
    completedStates = {};
  }

  return runWorkflowDagWaves({
    db,
    workflowId,
    nodes: wf.nodes,
    connections: wf.connections,
    completedStates,
    existingRunId: runId,
    approved: true,
  });
}
