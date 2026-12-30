import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import type { CanvasNode } from './workflowTypes.ts';

export function deleteSelectedNodes(
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
  selectedIds: string[],
): { nodes: CanvasNode[]; edges: WorkflowGraphEdge[]; remainingSelectedIds: string[]; deletedCount: number } {
  const delSet = new Set(nodes.filter((n) => selectedIds.includes(n.id) && !n.locked).map((n) => n.id));
  if (delSet.size === 0) {
    return { nodes, edges, remainingSelectedIds: selectedIds, deletedCount: 0 };
  }
  return {
    nodes: nodes.filter((n) => !delSet.has(n.id)),
    edges: edges.filter((ed) => !delSet.has(ed.from) && !delSet.has(ed.to)),
    remainingSelectedIds: selectedIds.filter((id) => !delSet.has(id)),
    deletedCount: delSet.size,
  };
}

export function duplicateSelectedNodes(
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
  selectedIds: string[],
): { nodes: CanvasNode[]; edges: WorkflowGraphEdge[]; newSelectedIds: string[] } {
  const sel = nodes.filter((n) => selectedIds.includes(n.id));
  if (!sel.length) return { nodes, edges, newSelectedIds: selectedIds };
  const stamp = Date.now().toString(36);
  const idMap = new Map<string, string>();
  const clones = sel.map((n, i) => {
    const nid = `n-${stamp}-${i}`;
    idMap.set(n.id, nid);
    return { ...n, id: nid, x: n.x + 60, y: n.y + 60, locked: false };
  });
  const clonedEdges = edges
    .filter((ed) => idMap.has(ed.from) && idMap.has(ed.to))
    .map((ed, i) => ({
      ...ed,
      id: `e-${stamp}-${i}`,
      from: idMap.get(ed.from)!,
      to: idMap.get(ed.to)!,
    }));
  return {
    nodes: [...nodes, ...clones],
    edges: [...edges, ...clonedEdges],
    newSelectedIds: clones.map((c) => c.id),
  };
}

export function alignSelectedNodes(nodes: CanvasNode[], selectedIds: string[]): CanvasNode[] {
  const sel = nodes.filter((n) => selectedIds.includes(n.id));
  if (sel.length < 2) return nodes;
  const minY = Math.min(...sel.map((n) => n.y));
  return nodes.map((n) => (selectedIds.includes(n.id) && !n.locked ? { ...n, y: minY } : n));
}

export function toggleLockSelectedNodes(nodes: CanvasNode[], selectedIds: string[]): CanvasNode[] {
  const anyUnlocked = nodes.some((n) => selectedIds.includes(n.id) && !n.locked);
  return nodes.map((n) => (selectedIds.includes(n.id) ? { ...n, locked: anyUnlocked } : n));
}
