import React from 'react';
import { WorkflowNodePicker } from './WorkflowNodePicker.tsx';
import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import type { CanvasNode } from './workflowTypes.ts';

interface WorkflowEdgeInsertModalProps {
  edgeId: string;
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
  onInsert: (nextNodes: CanvasNode[], nextEdges: WorkflowGraphEdge[], newNodeId: string) => void;
  onClose: () => void;
}

export const WorkflowEdgeInsertModal: React.FC<WorkflowEdgeInsertModalProps> = ({
  edgeId, nodes, edges, onInsert, onClose,
}) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/45" onClick={onClose}>
    <WorkflowNodePicker
      title="Wstaw węzeł na kablu"
      onClose={onClose}
      onPick={(kind, label, extra) => {
        const target = edges.find((ed) => ed.id === edgeId);
        if (!target) return;
        const a = nodes.find((x) => x.id === target.from);
        const b = nodes.find((x) => x.id === target.to);
        const id = `n-${Date.now().toString(36)}`;
        const mx = a && b ? Math.round((a.x + b.x) / 2) : 260;
        const my = a && b ? Math.round((a.y + b.y) / 2) : 160;
        const newNode: CanvasNode = { id, kind, label, x: mx, y: my, ...(extra ?? {}) };
        const nextEdges: WorkflowGraphEdge[] = [
          ...edges.filter((ed) => ed.id !== target.id),
          { id: `e-${Date.now()}-a`, from: target.from, to: id, sourceHandle: target.sourceHandle },
          { id: `e-${Date.now()}-b`, from: id, to: target.to },
        ];
        onInsert([...nodes, newNode], nextEdges, id);
      }}
    />
  </div>
);
