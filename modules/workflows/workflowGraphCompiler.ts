import type { WorkflowStepInput } from './workflowTypes.ts';

export type WorkflowNodeKind =
  | 'trigger'
  | 'prompt'
  | 'resource'
  | 'llm'
  | 'agent'
  | 'image'
  | 'video'
  | 'tool'
  | 'connector'
  | 'document'
  | 'presentation'
  | 'notebooklm'
  | 'quiz'
  | 'condition'
  | 'approval'
  | 'loop'
  | 'output';

export interface WorkflowGraphNode {
  id: string;
  kind: WorkflowNodeKind;
  label: string;
  x: number;
  y: number;
  prompt?: string;
  agentId?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
}

export interface WorkflowGraphEdge {
  id: string;
  from: string;
  to: string;
  sourceHandle?: 'yes' | 'no';
}

/**
 * Compiles visual DAG nodes + edges into topologically ordered WorkflowStepInput[]
 * with dependsOnKeys, rejecting cycles explicitly.
 */
export function compileWorkflowGraph(
  nodes: WorkflowGraphNode[],
  edges: WorkflowGraphEdge[],
): { ok: true; steps: WorkflowStepInput[] } | { ok: false; error: string } {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to)) continue;
    if (e.from === e.to) return { ok: false, error: `Self-cycle detected on node "${e.from}".` };
    outgoing.get(e.from)!.push(e.to);
    incoming.get(e.to)!.push(e.from);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const ordered: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    ordered.push(id);
    for (const next of outgoing.get(id) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (ordered.length !== nodes.length) {
    return { ok: false, error: 'Cycle detected in workflow graph. Remove circular connections.' };
  }

  const steps: WorkflowStepInput[] = ordered.map((id) => {
    const n = nodeMap.get(id)!;
    return {
      key: n.id,
      prompt: n.prompt?.trim() || `${n.label} (${n.kind})`,
      agentId: n.agentId || undefined,
      dependsOnKeys: incoming.get(id) ?? [],
      parallelSafe: true,
    };
  });

  return { ok: true, steps };
}
