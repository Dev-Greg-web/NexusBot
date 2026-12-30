import type { WorkflowStep } from '../../utils/workflowsApi.ts';
import type { CanvasNode } from './WorkflowNodeCard.tsx';

export interface WorkflowGraphEdge {
  id: string;
  from: string;
  to: string;
  sourceHandle?: 'yes' | 'no';
}

export interface WorkflowGraphData {
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
}

export function extractWorkflowVariables(nodes: CanvasNode[]): string[] {
  const vars = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  for (const n of nodes) {
    const text = `${n.label} ${n.prompt ?? ''}`;
    for (const m of text.matchAll(re)) {
      if (m[1]) vars.add(m[1]);
    }
  }
  return [...vars];
}

export function compileWorkflowGraph(
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
): { ok: true; steps: WorkflowStep[] } | { ok: false; error: string } {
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
    if (e.from === e.to) return { ok: false, error: `Wykryto pętlę na węźle "${e.from}".` };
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
    return { ok: false, error: 'Wykryto cykl w grafie przepływu. Usuń zapętlone połączenia.' };
  }

  const steps: WorkflowStep[] = ordered.map((id) => {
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
