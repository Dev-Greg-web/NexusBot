import type { DatabaseSync } from 'node:sqlite';
import { getDatabase } from '../../shared/database/db/connection.ts';
import type { WorkflowConnection, WorkflowNode, WorkflowNodeType } from '../../shared/contracts/workflowTypes.ts';
import { routeChatStream } from '../router/router.ts';
import { WorkflowGraphError, WorkflowGraphManager, type StoredWorkflowRecord } from './workflowGraphManager.ts';

export type AiGraphAction =
  | {
      op: 'add_node';
      id?: string;
      type: WorkflowNodeType;
      title?: string;
      config?: Record<string, unknown>;
      position?: { x: number; y: number };
    }
  | { op: 'update_node'; nodeId: string; patch: Record<string, unknown> }
  | { op: 'remove_node'; nodeId: string }
  | { op: 'connect_nodes'; connection: WorkflowConnection }
  | { op: 'disconnect_nodes'; connectionId: string };

export interface WorkflowAiResult {
  workflow: StoredWorkflowRecord;
  addedNodes: WorkflowNode[];
  updatedNodes: WorkflowNode[];
  removedNodeIds: string[];
  warnings: string[];
  rawResponse?: string;
}

const SYSTEM_PROMPT = `Jesteś botem "workflow-architect" (Workflow Architect & Automation Builder) w systemie NEXUS.
Projektujesz i modyfikujesz automatyzacje workflow wyłącznie za pomocą operacji JSON:
add_node, update_node, remove_node, connect_nodes, disconnect_nodes.
BEZWZGLĘDNIE ZABRONIONE jest usuwanie lub nadpisywanie węzłów chronionych/zablokowanych przez użytkownika (origin: 'user', locked: true) bez wyraźnej zgody.
Zwróć poprawny obiekt JSON w formacie:
{ "actions": [ ... ] }`;

function extractActionsFromJson(text: string): AiGraphAction[] {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as { actions?: unknown } | unknown[];
    if (Array.isArray(parsed)) return parsed as AiGraphAction[];
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { actions?: unknown }).actions)) {
      return (parsed as { actions: AiGraphAction[] }).actions;
    }
  } catch {
    // ignore malformed output
  }
  return [];
}

export async function processWorkflowAiInstruction(
  workflowId: string,
  userInstruction: string,
  opts: {
    db?: DatabaseSync;
    actions?: AiGraphAction[];
    signal?: AbortSignal;
  } = {},
): Promise<WorkflowAiResult> {
  const db = opts.db ?? getDatabase();
  const manager = new WorkflowGraphManager(db);
  let workflow = manager.getWorkflow(workflowId);
  if (!workflow) {
    throw new WorkflowGraphError('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflowId}`);
  }

  let actions: AiGraphAction[] = opts.actions ?? [];
  let rawResponse: string | undefined;

  if (!opts.actions) {
    let outputText = '';
    await routeChatStream(
      {
        botId: 'workflow-architect',
        botName: 'Workflow Architect & Automation Builder',
        mode: 'auto_fallback',
        primary: null,
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: true,
        params: { temperature: 0.2, maxTokens: 2048 },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Aktualny graf (${workflow.nodes.length} węzłów, ${workflow.connections.length} połączeń):\n${JSON.stringify({ nodes: workflow.nodes, connections: workflow.connections })}\n\nInstrukcja użytkownika:\n${userInstruction}`,
          },
        ],
      },
      (ev) => {
        if (ev.type === 'delta') outputText = ev.replace ? ev.text : outputText + ev.text;
      },
      opts.signal,
    );
    rawResponse = outputText;
    actions = extractActionsFromJson(outputText);
  }

  const addedNodes: WorkflowNode[] = [];
  const updatedNodes: WorkflowNode[] = [];
  const removedNodeIds: string[] = [];
  const warnings: string[] = [];

  for (const action of actions) {
    try {
      if (action.op === 'add_node') {
        const res = manager.addNode(
          workflowId,
          action.type,
          action.config ?? {},
          action.position ?? { x: 100 + addedNodes.length * 260, y: 120 },
          {
            id: action.id,
            title: action.title ?? action.type,
            origin: 'ai',
            owner: 'ai',
            protectionLevel: 'unlocked',
            locked: false,
            createdBy: 'workflow-architect',
          },
        );
        workflow = res.workflow;
        addedNodes.push(res.node);
      } else if (action.op === 'update_node') {
        const res = manager.updateNodeConfig(workflowId, action.nodeId, action.patch, 'ai');
        workflow = res.workflow;
        updatedNodes.push(res.node);
      } else if (action.op === 'remove_node') {
        workflow = manager.removeNode(workflowId, action.nodeId, 'ai', false);
        removedNodeIds.push(action.nodeId);
      } else if (action.op === 'connect_nodes') {
        workflow = manager.connectNodes(workflowId, action.connection);
      } else if (action.op === 'disconnect_nodes') {
        workflow = manager.disconnectNodes(workflowId, action.connectionId, 'ai');
      }
    } catch (err) {
      if (err instanceof WorkflowGraphError) {
        warnings.push(err.message);
      } else {
        warnings.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  return {
    workflow,
    addedNodes,
    updatedNodes,
    removedNodeIds,
    warnings,
    rawResponse,
  };
}
