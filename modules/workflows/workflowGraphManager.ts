import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AnyNodeConfig, NodeOrigin, ProtectionLevel, WorkflowConnection, WorkflowNode, WorkflowNodeType,
} from '../../shared/contracts/workflowTypes.ts';
import { recordWorkflowRevision } from './workflowRevisions.ts';
import { syncWorkflowTriggers } from './workflowTriggerBridge.ts';

export type GraphActor = 'user' | 'ai';

export interface StoredWorkflowRecord {
  id: string;
  name: string;
  version: number;
  revisionHash: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
  createdAt: string;
  updatedAt: string;
}

export interface GraphValidationResult {
  valid: boolean;
  hasCycle: boolean;
  errors: string[];
  topologicalOrder: string[];
}

export class WorkflowGraphError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'WorkflowGraphError';
  }
}

interface WorkflowRow {
  id: string;
  name: string;
  version: number;
  revision_hash: string;
  nodes_json: string;
  connections_json: string;
  created_at: string;
  updated_at: string;
}

const computeRevisionHash = (nodes: WorkflowNode[], connections: WorkflowConnection[]): string =>
  createHash('sha256').update(JSON.stringify({ nodes, connections })).digest('hex').slice(0, 16);

const rowToRecord = (row: WorkflowRow): StoredWorkflowRecord => ({
  id: row.id,
  name: row.name,
  version: row.version,
  revisionHash: row.revision_hash,
  nodes: JSON.parse(row.nodes_json || '[]') as WorkflowNode[],
  connections: JSON.parse(row.connections_json || '[]') as WorkflowConnection[],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class WorkflowGraphManager {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private persist(workflow: StoredWorkflowRecord, actor: GraphActor = 'user'): StoredWorkflowRecord {
    const updatedAt = new Date().toISOString();
    const version = workflow.version + 1;
    const revisionHash = computeRevisionHash(workflow.nodes, workflow.connections);
    this.db
      .prepare(
        `UPDATE workflows SET name = ?, version = ?, revision_hash = ?, nodes_json = ?, connections_json = ?, updated_at = ? WHERE id = ?`,
      )
      .run(workflow.name, version, revisionHash, JSON.stringify(workflow.nodes), JSON.stringify(workflow.connections), updatedAt, workflow.id);
    recordWorkflowRevision(this.db, {
      workflowId: workflow.id,
      version,
      revisionHash,
      nodes: workflow.nodes,
      connections: workflow.connections,
      createdBy: actor,
      createdAt: updatedAt,
    });
    const updated = { ...workflow, version, revisionHash, updatedAt };
    void syncWorkflowTriggers(workflow.id, this.db);
    return updated;
  }

  createWorkflow(name: string): StoredWorkflowRecord {
    const id = `wf-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const cleanName = name.trim() || 'Nowy workflow';
    const revisionHash = computeRevisionHash([], []);
    this.db
      .prepare(`INSERT INTO workflows (id, name, version, revision_hash, nodes_json, connections_json, created_at, updated_at) VALUES (?, ?, 1, ?, '[]', '[]', ?, ?)`)
      .run(id, cleanName, revisionHash, now, now);
    recordWorkflowRevision(this.db, {
      workflowId: id, version: 1, revisionHash, nodes: [], connections: [], summary: 'Utworzono workflow', createdBy: 'user', createdAt: now,
    });
    return { id, name: cleanName, version: 1, revisionHash, nodes: [], connections: [], createdAt: now, updatedAt: now };
  }

  getWorkflow(id: string): StoredWorkflowRecord | null {
    const row = this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as WorkflowRow | undefined;
    return row ? rowToRecord(row) : null;
  }

  listWorkflows(): StoredWorkflowRecord[] {
    const rows = this.db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all() as unknown as WorkflowRow[];
    return rows.map(rowToRecord);
  }

  addNode(
    workflowId: string,
    type: WorkflowNodeType,
    config: Record<string, unknown>,
    position: { x: number; y: number },
    options?: {
      id?: string; title?: string; origin?: NodeOrigin; owner?: string;
      protectionLevel?: ProtectionLevel; locked?: boolean; createdBy?: string;
    },
  ): { workflow: StoredWorkflowRecord; node: WorkflowNode } {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const node: WorkflowNode = {
      id: options?.id ?? `node-${randomUUID().slice(0, 8)}`,
      type,
      title: options?.title ?? type,
      x: position.x,
      y: position.y,
      data: { type, config } as AnyNodeConfig,
      origin: options?.origin ?? 'user',
      owner: options?.owner ?? 'user',
      protectionLevel: options?.protectionLevel ?? (options?.locked ? 'user_locked' : 'unlocked'),
      locked: options?.locked ?? false,
      createdBy: options?.createdBy ?? options?.origin ?? 'user',
      createdAt: new Date().toISOString(),
      status: 'idle',
    };
    wf.nodes.push(node);
    const actor: GraphActor = options?.origin === 'ai' || options?.createdBy === 'ai' ? 'ai' : 'user';
    return { workflow: this.persist(wf, actor), node };
  }

  updateNodeConfig(
    workflowId: string,
    nodeId: string,
    patch: Record<string, unknown>,
    actor: GraphActor,
  ): { workflow: StoredWorkflowRecord; node: WorkflowNode } {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const idx = wf.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) throw new WorkflowGraphError('NODE_NOT_FOUND', `Node not found: ${nodeId}`);
    const node = wf.nodes[idx];
    if (actor === 'ai' && (node.locked === true || node.protectionLevel === 'system_protected' || node.protectionLevel === 'user_locked')) {
      throw new WorkflowGraphError('FORBIDDEN_PROTECTED_NODE', `FORBIDDEN_PROTECTED_NODE: AI cannot modify protected or locked node "${nodeId}".`);
    }
    const existingConfig = (node.data?.config ?? {}) as Record<string, unknown>;
    const updatedNode: WorkflowNode = { ...node, data: { ...node.data, config: { ...existingConfig, ...patch } } as AnyNodeConfig };
    wf.nodes[idx] = updatedNode;
    return { workflow: this.persist(wf, actor), node: updatedNode };
  }

  setNodeLock(workflowId: string, nodeId: string, locked: boolean, actor: GraphActor): { workflow: StoredWorkflowRecord; node: WorkflowNode } {
    if (actor === 'ai') throw new WorkflowGraphError('FORBIDDEN_PROTECTED_NODE', 'AI cannot change node lock state.');
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const idx = wf.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) throw new WorkflowGraphError('NODE_NOT_FOUND', `Node not found: ${nodeId}`);
    const node = wf.nodes[idx];
    const updatedNode: WorkflowNode = {
      ...node, locked,
      protectionLevel: node.protectionLevel === 'system_protected' ? 'system_protected' : locked ? 'user_locked' : 'unlocked',
    };
    wf.nodes[idx] = updatedNode;
    return { workflow: this.persist(wf, actor), node: updatedNode };
  }

  updateNodePosition(workflowId: string, nodeId: string, x: number, y: number): { workflow: StoredWorkflowRecord; node: WorkflowNode } {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const idx = wf.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) throw new WorkflowGraphError('NODE_NOT_FOUND', `Node not found: ${nodeId}`);
    const updatedNode: WorkflowNode = { ...wf.nodes[idx], x, y };
    wf.nodes[idx] = updatedNode;
    return { workflow: this.persist(wf, 'user'), node: updatedNode };
  }

  removeNode(workflowId: string, nodeId: string, actor: GraphActor, forceDeleteApproval = false): StoredWorkflowRecord {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const node = wf.nodes.find((n) => n.id === nodeId);
    if (!node) throw new WorkflowGraphError('NODE_NOT_FOUND', `Node not found: ${nodeId}`);
    if (actor === 'ai' && (node.origin === 'user' || node.locked === true || node.protectionLevel === 'system_protected') && !forceDeleteApproval) {
      throw new WorkflowGraphError('FORBIDDEN_PROTECTED_NODE', `FORBIDDEN_PROTECTED_NODE: AI cannot delete protected/user node "${nodeId}" without explicit approval.`);
    }
    wf.nodes = wf.nodes.filter((n) => n.id !== nodeId);
    wf.connections = wf.connections.filter((c) => c.fromNodeId !== nodeId && c.toNodeId !== nodeId);
    return this.persist(wf, actor);
  }

  connectNodes(workflowId: string, connection: WorkflowConnection): StoredWorkflowRecord {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const exists = wf.connections.some(
      (c) => c.id === connection.id || (c.fromNodeId === connection.fromNodeId && c.fromPortId === connection.fromPortId && c.toNodeId === connection.toNodeId && c.toPortId === connection.toPortId),
    );
    if (!exists) {
      wf.connections.push(connection);
      return this.persist(wf, 'user');
    }
    return wf;
  }

  disconnectNodes(workflowId: string, connectionId: string, actor: GraphActor): StoredWorkflowRecord {
    const wf = this.getWorkflow(workflowId);
    if (!wf) throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
    const conn = wf.connections.find((c) => c.id === connectionId);
    if (!conn) return wf;
    if (actor === 'ai') {
      const fromNode = wf.nodes.find((n) => n.id === conn.fromNodeId);
      const toNode = wf.nodes.find((n) => n.id === conn.toNodeId);
      if (fromNode?.locked || toNode?.locked || fromNode?.protectionLevel === 'system_protected' || toNode?.protectionLevel === 'system_protected') {
        throw new WorkflowGraphError('FORBIDDEN_PROTECTED_NODE', 'FORBIDDEN_PROTECTED_NODE: AI cannot disconnect locked or system-protected node.');
      }
    }
    wf.connections = wf.connections.filter((c) => c.id !== connectionId);
    return this.persist(wf, actor);
  }

  validateGraph(workflowId: string): GraphValidationResult {
    const wf = this.getWorkflow(workflowId);
    if (!wf) return { valid: false, hasCycle: false, errors: [`Workflow not found: ${workflowId}`], topologicalOrder: [] };
    const errors: string[] = [];
    const nodeIds = new Set(wf.nodes.map((n) => n.id));
    const inDegree = new Map<string, number>();
    const adjacency = new Map<string, string[]>();
    for (const id of nodeIds) { inDegree.set(id, 0); adjacency.set(id, []); }
    for (const conn of wf.connections) {
      if (!nodeIds.has(conn.fromNodeId)) { errors.push(`Connection "${conn.id}" references missing source node "${conn.fromNodeId}".`); continue; }
      if (!nodeIds.has(conn.toNodeId)) { errors.push(`Connection "${conn.id}" references missing target node "${conn.toNodeId}".`); continue; }
      if (!conn.fromPortId || !conn.toPortId) errors.push(`Connection "${conn.id}" is missing required port identifier.`);
      adjacency.get(conn.fromNodeId)!.push(conn.toNodeId);
      inDegree.set(conn.toNodeId, (inDegree.get(conn.toNodeId) ?? 0) + 1);
    }
    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) if (deg === 0) queue.push(id);
    const topologicalOrder: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      topologicalOrder.push(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        const nextDeg = (inDegree.get(neighbor) ?? 1) - 1;
        inDegree.set(neighbor, nextDeg);
        if (nextDeg === 0) queue.push(neighbor);
      }
    }
    const hasCycle = topologicalOrder.length < nodeIds.size;
    if (hasCycle) errors.push('Cycle detected in workflow graph.');
    return { valid: errors.length === 0 && !hasCycle, hasCycle, errors, topologicalOrder };
  }

  updateWorkflow(
    workflowId: string,
    patch: { name?: string; description?: string; nodes?: WorkflowNode[]; connections?: WorkflowConnection[]; enabled?: boolean },
  ): StoredWorkflowRecord | null {
    const wf = this.getWorkflow(workflowId);
    if (!wf) return null;
    if (patch.name !== undefined) wf.name = patch.name.trim() || wf.name;
    if (Array.isArray(patch.nodes)) wf.nodes = patch.nodes;
    if (Array.isArray(patch.connections)) wf.connections = patch.connections;
    return this.persist(wf, 'user');
  }

  deleteWorkflow(workflowId: string): boolean {
    const res = this.db.prepare('DELETE FROM workflows WHERE id = ?').run(workflowId);
    return Number(res.changes) > 0;
  }
}
