import { useEffect } from 'react';
import { subscribeSse } from '../../utils/sseClient.ts';
import type { CanvasNode } from './WorkflowNodeCard.tsx';

export function useWorkflowLiveSse(opts: {
  workflowId?: string;
  updateNodes: (fn: (list: CanvasNode[]) => CanvasNode[]) => void;
  addLog: (msg: string) => void;
}) {
  const { workflowId, updateNodes, addLog } = opts;

  useEffect(() => {
    const unsub = subscribeSse((ev) => {
      const payload = (ev.payload && typeof ev.payload === 'object'
        ? ev.payload
        : ev) as Record<string, unknown>;
      const type = String(payload.type ?? ev.type ?? '');
      if (
        type !== 'workflow.node.started' &&
        type !== 'workflow.node.completed' &&
        type !== 'workflow.node.failed'
      ) {
        return;
      }
      const evWfId = payload.workflowId ? String(payload.workflowId) : '';
      if (workflowId && evWfId && evWfId !== workflowId) return;
      const nodeId = String(payload.nodeId ?? '');
      if (!nodeId) return;
      const title = String(payload.title ?? nodeId);
      const durationMs = typeof payload.durationMs === 'number' ? payload.durationMs : undefined;

      if (type === 'workflow.node.started') {
        updateNodes((list) =>
          list.map((n) => (n.id === nodeId ? { ...n, runState: 'running', lastError: undefined } : n)),
        );
        addLog(`▶ ${title} — uruchomiono…`);
      } else if (type === 'workflow.node.completed') {
        const preview = typeof payload.outputPreview === 'string' ? payload.outputPreview : undefined;
        updateNodes((list) =>
          list.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  runState: 'completed',
                  lastDurationMs: durationMs,
                  lastOutput: preview ?? n.lastOutput,
                }
              : n,
          ),
        );
        addLog(`✓ ${title} (${durationMs ?? 0} ms)`);
      } else if (type === 'workflow.node.failed') {
        const error = typeof payload.error === 'string' ? payload.error : 'Błąd kroku';
        updateNodes((list) =>
          list.map((n) =>
            n.id === nodeId
              ? { ...n, runState: 'failed', lastDurationMs: durationMs, lastError: error }
              : n,
          ),
        );
        addLog(`✕ ${title}: ${error}`);
      }
    });
    return unsub;
  }, [workflowId, updateNodes, addLog]);
}
