import { useEffect, useRef } from 'react';
import { updateWorkflow, type WorkflowTemplate } from '../../utils/workflowsApi.ts';
import type { CanvasNode } from './WorkflowNodeCard.tsx';
import { compileWorkflowGraph, extractWorkflowVariables, type WorkflowGraphEdge } from './workflowGraphCompiler.ts';

/**
 * Applies a partial CanvasNode patch while keeping `data.config.modelId`,
 * `data.config.modelOverride`, and `data.config.provider` synchronized with
 * top-level `node.model` / `node.provider`.
 */
export function applyNodePatch(node: CanvasNode, patch: Partial<CanvasNode>): CanvasNode {
  const next: CanvasNode = { ...node, ...patch };
  if ('model' in patch || 'provider' in patch) {
    const rawAny = next as unknown as { data?: { config?: Record<string, unknown> } };
    const prevData = rawAny.data ?? {};
    const prevCfg = prevData.config ?? {};
    const nextCfg: Record<string, unknown> = { ...prevCfg };
    if ('model' in patch) {
      nextCfg.modelId = patch.model ?? '';
      nextCfg.modelOverride = patch.model ?? '';
    }
    if ('provider' in patch) {
      nextCfg.provider = patch.provider ?? 'auto';
    }
    (next as unknown as { data: { config: Record<string, unknown> } }).data = {
      ...prevData,
      config: nextCfg,
    };
  }
  return next;
}

const LAST_SAVED_WF_KEY = 'nexus.workflows.lastSavedId';

export function getLastSavedWorkflowId(): string | null {
  try { return window.localStorage.getItem(LAST_SAVED_WF_KEY); } catch { return null; }
}

export function setLastSavedWorkflowId(id: string): void {
  try { window.localStorage.setItem(LAST_SAVED_WF_KEY, id); } catch { /* noop */ }
}

export function hydrateSavedNodes(rawNodes: unknown): CanvasNode[] {
  if (!Array.isArray(rawNodes)) return [];
  return (rawNodes as CanvasNode[]).map((n) => {
    const rawCfg = (n as unknown as { data?: { config?: Record<string, unknown> } }).data?.config;
    const model = n.model ?? (typeof rawCfg?.modelId === 'string' ? rawCfg.modelId : typeof rawCfg?.modelOverride === 'string' ? rawCfg.modelOverride : undefined);
    const provider = n.provider ?? (typeof rawCfg?.provider === 'string' ? rawCfg.provider : undefined);
    return model !== undefined || provider !== undefined ? applyNodePatch(n, { model, provider }) : n;
  });
}

/**
 * Silent debounced (800ms) auto-save for an already-saved workflow (`savedId`).
 * Preserves the full CanvasNode objects (model, provider, memoryMode, attachedTools, subNodeOffsets).
 */
export function useWorkflowAutoSave(opts: {
  savedId?: string;
  name: string;
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
  onSaved?: (wf: WorkflowTemplate) => void;
}) {
  const { savedId, name, nodes, edges, onSaved } = opts;
  const lastSavedKeyRef = useRef<string>('');
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!savedId) return;
    const serialized = JSON.stringify({ name, nodes, edges });
    if (!lastSavedKeyRef.current) {
      lastSavedKeyRef.current = serialized;
      return;
    }
    if (serialized === lastSavedKeyRef.current) return;

    const timer = window.setTimeout(() => {
      const compiled = compileWorkflowGraph(nodes, edges);
      if (!compiled.ok) return;
      lastSavedKeyRef.current = serialized;
      updateWorkflow(savedId, {
        name,
        variables: extractWorkflowVariables(nodes),
        steps: compiled.steps,
        graph: {
          nodes: nodes as unknown as Array<Record<string, unknown>>,
          edges: edges as unknown as Array<Record<string, unknown>>,
        },
      })
        .then((wf) => onSavedRef.current?.(wf))
        .catch(() => {});
    }, 800);

    return () => window.clearTimeout(timer);
  }, [savedId, name, nodes, edges]);
}
