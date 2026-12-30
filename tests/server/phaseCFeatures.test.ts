import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import {
  createApprovalRequest,
  listApprovalRequests,
  resolveApprovalRequest,
} from '../../modules/approvals/approvalInboxService.ts';
import {
  createWorkspace,
  deleteWorkspace,
  ensureStarterWorkspaces,
  listWorkspaces,
} from '../../modules/workspaces/workspaceRepo.ts';
import { WorkflowGraphManager } from '../../modules/workflows/workflowGraphManager.ts';
import { listRevisions, restoreRevision } from '../../modules/workflows/workflowRevisions.ts';

const tempDirs: string[] = [];

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-phasec-test-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'nexus.db'));
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase C Features', () => {
  it('supports approvalInboxService create, resolve with edited payload, and reject', () => {
    const db = makeDb();
    const req1 = createApprovalRequest(db, {
      kind: 'flow_video_credits',
      title: 'Generate clip',
      summary: '12 credits',
      payload: { prompt: 'initial prompt', duration: 8 },
      costLabel: '12 kr',
      sourceId: 'mcp_flow_generate_video',
    });
    expect(req1.status).toBe('pending');
    expect(listApprovalRequests(db, 'pending')).toHaveLength(1);

    const approved = resolveApprovalRequest(db, req1.id, {
      decision: 'approved',
      editedPayload: { prompt: 'edited prompt', duration: 6 },
      note: 'OK with shorter clip',
    });
    expect(approved?.status).toBe('approved');
    expect(approved?.editedPayload).toEqual({ prompt: 'edited prompt', duration: 6 });
    expect(approved?.decisionNote).toBe('OK with shorter clip');
    expect(listApprovalRequests(db, 'pending')).toHaveLength(0);

    const req2 = createApprovalRequest(db, {
      kind: 'approval_step',
      title: 'Send email',
      summary: 'Outbound email',
      payload: { to: 'test@example.com' },
    });
    const rejected = resolveApprovalRequest(db, req2.id, {
      decision: 'rejected',
      note: 'Not ready',
    });
    expect(rejected?.status).toBe('rejected');
    expect(rejected?.decisionNote).toBe('Not ready');
  });

  it('supports workspaceRepo idempotent starter seed, create, and blocks deleting default ws-general', () => {
    const db = makeDb();
    ensureStarterWorkspaces(db);
    ensureStarterWorkspaces(db);
    const list1 = listWorkspaces(db);
    expect(list1).toHaveLength(4);
    expect(list1.map((w) => w.id)).toContain('ws-general');
    expect(list1.map((w) => w.id)).toContain('ws-dev');
    expect(list1.map((w) => w.id)).toContain('ws-media');
    expect(list1.map((w) => w.id)).toContain('ws-study');

    const created = createWorkspace(db, {
      name: 'Client X',
      defaultDir: 'D:/Projects/ClientX',
      favoriteBotIds: ['forge-coder'],
      memoryTag: 'client-x',
    });
    expect(created.name).toBe('Client X');
    expect(listWorkspaces(db)).toHaveLength(5);

    const blockDelete = deleteWorkspace(db, 'ws-general');
    expect(blockDelete.ok).toBe(false);
    expect(blockDelete.status).toBe(400);

    const delCustom = deleteWorkspace(db, created.id);
    expect(delCustom.ok).toBe(true);
    expect(listWorkspaces(db)).toHaveLength(4);
  });

  it('records workflow revisions, computes diff, and restores an older version as a new version', () => {
    const db = makeDb();
    const mgr = new WorkflowGraphManager(db);
    const wf = mgr.createWorkflow('Test Rev WF');
    const { node: n1 } = mgr.addNode(wf.id, 'prompt', { prompt: 'v1' }, { x: 0, y: 0 }, { id: 'n1', title: 'Step 1' });
    mgr.addNode(wf.id, 'output', { text: 'out' }, { x: 200, y: 0 }, { id: 'n2', title: 'Step 2' });
    mgr.updateNodeConfig(wf.id, n1.id, { prompt: 'v2' }, 'user');
    mgr.removeNode(wf.id, 'n2', 'user');

    const revs = listRevisions(db, wf.id);
    // v1 create, v2 add n1, v3 add n2, v4 update n1, v5 remove n2
    expect(revs.map((r) => r.version)).toEqual([5, 4, 3, 2, 1]);
    expect(revs.find((r) => r.version === 2)?.diffSummary.added).toBe(1);
    expect(revs.find((r) => r.version === 4)?.diffSummary.updated).toBe(1);
    expect(revs.find((r) => r.version === 5)?.diffSummary.removed).toBe(1);

    const restored = restoreRevision(db, wf.id, 3, 'user');
    expect(restored?.version).toBe(6);
    const restoredNodes = JSON.parse(restored!.nodes_json) as Array<{ id: string }>;
    expect(restoredNodes.map((n) => n.id).sort()).toEqual(['n1', 'n2']);
    expect(listRevisions(db, wf.id)).toHaveLength(6);
  });
});
