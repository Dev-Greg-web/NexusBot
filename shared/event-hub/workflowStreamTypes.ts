export type WorkflowStreamEvent =
  | {
      type: 'workflow.node.started';
      workflowId: string;
      runId: string;
      nodeId: string;
      title?: string;
    }
  | {
      type: 'workflow.node.completed';
      workflowId: string;
      runId: string;
      nodeId: string;
      title?: string;
      durationMs: number;
      outputPreview?: string;
    }
  | {
      type: 'workflow.node.failed';
      workflowId: string;
      runId: string;
      nodeId: string;
      title?: string;
      durationMs: number;
      error?: string;
    };
