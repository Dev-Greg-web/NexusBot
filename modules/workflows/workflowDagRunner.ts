import type { DatabaseSync } from 'node:sqlite';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import { executeWorkflowStep, type StepExecutionResult } from './workflowEngine.ts';
import type { WorkflowNodeOutputEntry } from './workflowExpressionResolver.ts';

export interface DagNodeState {
  status: 'completed' | 'error' | 'filtered' | 'skipped' | 'waiting_approval';
  durationMs: number;
  output?: unknown;
  json?: unknown;
  costEstimate?: number;
  error?: string;
}

export interface DagRunResult {
  runId: string;
  workflowId: string;
  status: 'completed' | 'failed' | 'waiting_approval';
  waves: string[][];
  nodeStates: Record<string, DagNodeState>;
}

/**
 * Groups DAG nodes into topological waves (Kahn's algorithm).
 * Nodes in the same wave have no dependencies on each other and can run in parallel.
 */
export function computeTopologicalWaves(
  nodes: WorkflowNode[],
  connections: WorkflowConnection[],
): { ok: true; waves: string[][] } | { ok: false; error: string } {
  const uniqueNodes = new Map<string, WorkflowNode>();
  for (const n of nodes) {
    if (!uniqueNodes.has(n.id)) uniqueNodes.set(n.id, n);
  }
  const nodeIds = new Set(uniqueNodes.keys());
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const id of nodeIds) {
    inDegree.set(id, 0);
    outgoing.set(id, []);
  }

  const seenEdges = new Set<string>();
  for (const c of connections) {
    if (!nodeIds.has(c.fromNodeId) || !nodeIds.has(c.toNodeId)) continue;
    if (c.fromNodeId === c.toNodeId) {
      return { ok: false, error: `Self-cycle detected on node "${c.fromNodeId}".` };
    }
    const edgeKey = `${c.fromNodeId}->${c.toNodeId}`;
    if (seenEdges.has(edgeKey)) continue;
    seenEdges.add(edgeKey);
    outgoing.get(c.fromNodeId)!.push(c.toNodeId);
    inDegree.set(c.toNodeId, (inDegree.get(c.toNodeId) ?? 0) + 1);
  }

  const waves: string[][] = [];
  let visited = 0;
  let currentWave: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) currentWave.push(id);
  }

  while (currentWave.length > 0) {
    waves.push(currentWave);
    visited += currentWave.length;
    const nextWave: string[] = [];
    for (const id of currentWave) {
      for (const nxt of outgoing.get(id) ?? []) {
        const nextDeg = (inDegree.get(nxt) ?? 1) - 1;
        inDegree.set(nxt, nextDeg);
        if (nextDeg === 0) nextWave.push(nxt);
      }
    }
    currentWave = nextWave;
  }

  if (visited !== uniqueNodes.size) {
    return { ok: false, error: 'Cycle detected in workflow graph.' };
  }
  return { ok: true, waves };
}

function edgeMatchesSourceResult(
  conn: WorkflowConnection,
  sourceNode: WorkflowNode,
  sourceState: DagNodeState,
): boolean {
  if (sourceState.status === 'filtered' || sourceState.status === 'skipped' || sourceState.status === 'error') {
    return false;
  }
  const handle = String(conn.fromPortId ?? '').toLowerCase();
  if (!handle || handle === 'out' || handle === 'output' || handle === 'default_out') {
    return true;
  }
  const srcType = String((sourceNode.data as { type?: string } | undefined)?.type ?? sourceNode.type);
  if (srcType === 'condition') {
    const out = String(sourceState.output ?? '').toLowerCase();
    const isYes = out === 'tak' || out === 'yes' || out === 'true';
    if (handle === 'yes' || handle === 'tak' || handle === 'true' || handle === 'out_yes') return isYes;
    if (handle === 'no' || handle === 'nie' || handle === 'false' || handle === 'out_no') return !isYes;
    return true;
  }
  if (srcType === 'switch_router' && sourceState.output && typeof sourceState.output === 'object') {
    const branch = String((sourceState.output as { branch?: string }).branch ?? '').toLowerCase();
    return handle === branch;
  }
  return true;
}

export async function runWorkflowDagWaves(opts: {
  db: DatabaseSync;
  workflowId: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
  variables?: Record<string, unknown>;
  approved?: boolean;
  signal?: AbortSignal;
  completedStates?: Record<string, DagNodeState>;
  existingRunId?: string;
}): Promise<DagRunResult> {
  const { db, workflowId, nodes, connections, variables = {}, approved, signal, completedStates, existingRunId } = opts;
  const waveRes = computeTopologicalWaves(nodes, connections);
  if (!waveRes.ok) {
    throw new Error(waveRes.error);
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const incomingMap = new Map<string, WorkflowConnection[]>();
  for (const n of nodes) incomingMap.set(n.id, []);
  for (const c of connections) {
    if (incomingMap.has(c.toNodeId)) {
      incomingMap.get(c.toNodeId)!.push(c);
    }
  }

  const runId = existingRunId ?? `wfrun-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  if (!existingRunId) {
    try {
      db.prepare(
        `INSERT INTO workflow_runs (id, workflow_id, status, current_node_id, node_states_json, created_at, updated_at)
         VALUES (?, ?, 'running', ?, '{}', ?, ?)`,
      ).run(runId, workflowId, waveRes.waves[0]?.[0] ?? null, now, now);
    } catch {
      // Allow running ad-hoc graphs even if workflow_id isn't in `workflows` FK table
    }
  }

  const nodeStates: Record<string, DagNodeState> = {};
  const nodeOutputs: Record<string, WorkflowNodeOutputEntry> = {};
  const executedNodeIds = new Set<string>();
  if (completedStates) {
    for (const [id, st] of Object.entries(completedStates)) {
      if (st?.status === 'completed') {
        nodeStates[id] = st;
        nodeOutputs[id] = { output: st.output, json: st.json ?? st.output, label: nodeMap.get(id)?.title ?? id };
        executedNodeIds.add(id);
      }
    }
  }
  let overallStatus: 'completed' | 'failed' | 'waiting_approval' = 'completed';

  for (const wave of waveRes.waves) {
    const activeNodes = wave
      .filter((id) => !executedNodeIds.has(id))
      .map((id) => nodeMap.get(id))
      .filter((n): n is WorkflowNode => Boolean(n));
    for (const n of activeNodes) executedNodeIds.add(n.id);
    if (activeNodes.length === 0) continue;

    const results = await Promise.all(
      activeNodes.map(async (node) => {
        const incoming = incomingMap.get(node.id) ?? [];
        if (incoming.length > 0) {
          const anyActive = incoming.some((conn) => {
            const srcNode = nodeMap.get(conn.fromNodeId);
            const srcState = nodeStates[conn.fromNodeId];
            return srcNode && srcState && edgeMatchesSourceResult(conn, srcNode, srcState);
          });
          if (!anyActive) {
            return {
              node,
              skipped: true,
              durationMs: 0,
              res: { ok: true, output: null, status: 'skipped' } as StepExecutionResult,
            };
          }
        }

        const inputs: Record<string, unknown> = { ...variables };
        if (incoming.length > 0) {
          let firstVal: unknown = undefined;
          for (const conn of incoming) {
            const srcNode = nodeMap.get(conn.fromNodeId);
            const srcState = nodeStates[conn.fromNodeId];
            if (!srcNode || !srcState || !edgeMatchesSourceResult(conn, srcNode, srcState)) continue;
            const val = srcState.output;
            inputs[conn.fromNodeId] = val;
            if (firstVal === undefined) firstVal = val;
          }
          inputs.input = firstVal;
        }

        const started = Date.now();
        emitTransientEvent({
          type: 'workflow.node.started',
          workflowId,
          runId,
          nodeId: node.id,
          title: node.title,
        });
      const res = await executeWorkflowStep({ node, inputs, workflowId, runId, db, signal, nodes: { ...nodeOutputs }, variables, approved });
        const durationMs = Date.now() - started;
        const previewRaw = typeof res.output === 'string' ? res.output : res.output != null ? JSON.stringify(res.output) : '';
        if (res.ok) emitTransientEvent({ type: 'workflow.node.completed', workflowId, runId, nodeId: node.id, title: node.title, durationMs, outputPreview: previewRaw.slice(0, 160) });
        else emitTransientEvent({ type: 'workflow.node.failed', workflowId, runId, nodeId: node.id, title: node.title, durationMs, error: res.error });
        return { node, skipped: false, durationMs, res };
      }),
    );

    for (const { node, skipped, durationMs, res } of results) {
      if (skipped) {
        nodeStates[node.id] = { status: 'skipped', durationMs: 0 };
        continue;
      }
      const status: DagNodeState['status'] =
        res.status === 'filtered'
          ? 'filtered'
          : res.status === 'waiting_approval'
            ? 'waiting_approval'
            : res.ok
              ? 'completed'
              : 'error';
      nodeStates[node.id] = {
        status,
        durationMs,
        output: res.output,
        json: res.json,
        costEstimate: res.costEstimate,
        error: res.error,
      };
      nodeOutputs[node.id] = {
        output: res.output,
        json: res.json ?? res.output,
        label: node.title,
      };

      emitTransientEvent({
        type: 'task.progress',
        taskId: runId,
        agentId: 'workflow-engine',
        runId,
        summary: `Workflow node ${node.title} (${node.id}): ${status} (${durationMs}ms)`,
      });

      if (status === 'waiting_approval') {
        overallStatus = 'waiting_approval';
      } else if (status === 'error') {
        overallStatus = 'failed';
      }
    }

    if (overallStatus !== 'completed') break;
  }

  try {
    db.prepare(
      `UPDATE workflow_runs SET status = ?, current_node_id = NULL, node_states_json = ?, updated_at = ? WHERE id = ?`,
    ).run(overallStatus, JSON.stringify(nodeStates), new Date().toISOString(), runId);
  } catch {
    // ignore if ad-hoc run row was not inserted
  }

  return { runId, workflowId, status: overallStatus, waves: waveRes.waves, nodeStates };
}
