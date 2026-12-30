import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { syncWorkflowTriggers } from './workflowTriggerBridge.ts';

export interface WorkflowDiffSummary {
  added: number;
  updated: number;
  removed: number;
  edgesAdded: number;
  edgesRemoved: number;
}

export interface WorkflowRevisionRecord {
  id: string;
  workflowId: string;
  version: number;
  revisionHash: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
  summary: string;
  diffSummary: WorkflowDiffSummary;
  createdBy: string;
  createdAt: string;
}

interface RevisionRow {
  id: string;
  workflow_id: string;
  version: number;
  revision_hash: string;
  nodes_json: string;
  connections_json: string;
  summary: string;
  created_by: string;
  created_at: string;
}

interface WorkflowRowMinimal {
  id: string;
  name: string;
  version: number;
  revision_hash: string;
  nodes_json: string;
  connections_json: string;
  created_at: string;
  updated_at: string;
}

export function computeWorkflowDiff(
  prevNodes: WorkflowNode[],
  prevConns: WorkflowConnection[],
  nextNodes: WorkflowNode[],
  nextConns: WorkflowConnection[],
): WorkflowDiffSummary {
  const prevMap = new Map(prevNodes.map((n) => [n.id, JSON.stringify(n)]));
  const nextMap = new Map(nextNodes.map((n) => [n.id, JSON.stringify(n)]));

  let added = 0;
  let updated = 0;
  let removed = 0;

  for (const [id, json] of nextMap.entries()) {
    if (!prevMap.has(id)) added++;
    else if (prevMap.get(id) !== json) updated++;
  }
  for (const id of prevMap.keys()) {
    if (!nextMap.has(id)) removed++;
  }

  const prevEdgeKeys = new Set(prevConns.map((c) => `${c.fromNodeId}:${c.fromPortId}->${c.toNodeId}:${c.toPortId}`));
  const nextEdgeKeys = new Set(nextConns.map((c) => `${c.fromNodeId}:${c.fromPortId}->${c.toNodeId}:${c.toPortId}`));
  let edgesAdded = 0;
  let edgesRemoved = 0;
  for (const k of nextEdgeKeys) if (!prevEdgeKeys.has(k)) edgesAdded++;
  for (const k of prevEdgeKeys) if (!nextEdgeKeys.has(k)) edgesRemoved++;

  return { added, updated, removed, edgesAdded, edgesRemoved };
}

export function formatDiffSummary(diff: WorkflowDiffSummary): string {
  const parts: string[] = [];
  if (diff.added > 0) parts.push(`+${diff.added} węzłów`);
  if (diff.updated > 0) parts.push(`~${diff.updated} zmian`);
  if (diff.removed > 0) parts.push(`-${diff.removed} usunięto`);
  if (diff.edgesAdded > 0) parts.push(`+${diff.edgesAdded} poł.`);
  if (diff.edgesRemoved > 0) parts.push(`-${diff.edgesRemoved} poł.`);
  return parts.length > 0 ? parts.join(', ') : 'Brak zmian strukturalnych';
}

export function recordWorkflowRevision(
  db: DatabaseSync,
  opts: {
    workflowId: string;
    version: number;
    revisionHash: string;
    nodes: WorkflowNode[];
    connections: WorkflowConnection[];
    summary?: string;
    createdBy?: string;
    createdAt?: string;
  },
): void {
  const prevRow = db
    .prepare('SELECT nodes_json, connections_json FROM workflow_revisions WHERE workflow_id = ? ORDER BY version DESC LIMIT 1')
    .get(opts.workflowId) as { nodes_json: string; connections_json: string } | undefined;

  const prevNodes = prevRow ? (JSON.parse(prevRow.nodes_json || '[]') as WorkflowNode[]) : [];
  const prevConns = prevRow ? (JSON.parse(prevRow.connections_json || '[]') as WorkflowConnection[]) : [];
  const diff = computeWorkflowDiff(prevNodes, prevConns, opts.nodes, opts.connections);
  const summary = opts.summary?.trim() || formatDiffSummary(diff);

  db.prepare(
    `INSERT INTO workflow_revisions
       (id, workflow_id, version, revision_hash, nodes_json, connections_json, summary, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `rev-${randomUUID().slice(0, 12)}`,
    opts.workflowId,
    opts.version,
    opts.revisionHash,
    JSON.stringify(opts.nodes),
    JSON.stringify(opts.connections),
    summary,
    opts.createdBy ?? 'user',
    opts.createdAt ?? new Date().toISOString(),
  );
}

export function listRevisions(db: DatabaseSync, workflowId: string): WorkflowRevisionRecord[] {
  const rows = db
    .prepare('SELECT * FROM workflow_revisions WHERE workflow_id = ? ORDER BY version DESC')
    .all(workflowId) as unknown as RevisionRow[];

  const parsed = rows.map((row) => ({
    row,
    nodes: JSON.parse(row.nodes_json || '[]') as WorkflowNode[],
    connections: JSON.parse(row.connections_json || '[]') as WorkflowConnection[],
  }));

  return parsed.map((item, idx) => {
    const older = parsed[idx + 1];
    const diffSummary = computeWorkflowDiff(
      older ? older.nodes : [],
      older ? older.connections : [],
      item.nodes,
      item.connections,
    );
    return {
      id: item.row.id,
      workflowId: item.row.workflow_id,
      version: item.row.version,
      revisionHash: item.row.revision_hash,
      nodes: item.nodes,
      connections: item.connections,
      summary: item.row.summary,
      diffSummary,
      createdBy: item.row.created_by,
      createdAt: item.row.created_at,
    };
  });
}

export function restoreRevision(
  db: DatabaseSync,
  workflowId: string,
  version: number,
  createdBy = 'user',
): WorkflowRowMinimal | null {
  const target = db
    .prepare('SELECT * FROM workflow_revisions WHERE workflow_id = ? AND version = ?')
    .get(workflowId, version) as RevisionRow | undefined;
  if (!target) return null;

  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRowMinimal | undefined;
  if (!wf) return null;

  const nextVersion = wf.version + 1;
  const now = new Date().toISOString();
  const nodes = JSON.parse(target.nodes_json || '[]') as WorkflowNode[];
  const connections = JSON.parse(target.connections_json || '[]') as WorkflowConnection[];
  const revisionHash = createHash('sha256')
    .update(JSON.stringify({ nodes, connections }))
    .digest('hex')
    .slice(0, 16);

  db.prepare(
    `UPDATE workflows
     SET version = ?, revision_hash = ?, nodes_json = ?, connections_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextVersion, revisionHash, target.nodes_json, target.connections_json, now, workflowId);

  recordWorkflowRevision(db, {
    workflowId,
    version: nextVersion,
    revisionHash,
    nodes,
    connections,
    summary: `Przywrócono wersję v${version}`,
    createdBy,
    createdAt: now,
  });

  void syncWorkflowTriggers(workflowId, db);

  return db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as unknown as WorkflowRowMinimal;
}
