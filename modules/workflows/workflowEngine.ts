import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import {
  resolveWorkflowExpression,
  resolveWorkflowTemplate,
  type ExpressionContext,
  type WorkflowNodeOutputEntry,
} from './workflowExpressionResolver.ts';
import { evaluateComparison, executeAutomationNode, isAutomationNodeType } from './workflowAutomationNodes.ts';
import { callResolvedMcpTool, resolveNotebookLmTool } from './workflowMcpHelper.ts';
import { createApprovalRequest } from '../approvals/approvalInboxService.ts';
import { executeAgentOrLlmNode } from './workflowAgentNode.ts';
import {
  executeDocumentWorkflowNode,
  executeOutputWorkflowNode,
  executePresentationWorkflowNode,
  executeQuizWorkflowNode,
} from './workflowContentNodes.ts';

export interface StepExecutionContext {
  node: WorkflowNode;
  inputs: Record<string, unknown>;
  workflowId: string;
  runId?: string;
  db: DatabaseSync;
  signal?: AbortSignal;
  nodes?: Record<string, WorkflowNodeOutputEntry>;
  variables?: Record<string, unknown>;
  approved?: boolean;
}

export interface StepExecutionResult {
  ok: boolean;
  output: unknown;
  json?: unknown;
  status?: string;
  costEstimate?: number;
  error?: string;
}

export async function executeWorkflowStep(ctx: StepExecutionContext): Promise<StepExecutionResult> {
  if (killSwitch.isStopped()) {
    return { ok: false, output: null, error: 'Emergency Stop jest aktywny.' };
  }

  const { node, inputs, db, signal } = ctx;
  const exprCtx: ExpressionContext = {
    input: inputs.input ?? inputs.text ?? inputs,
    inputs,
    nodes: ctx.nodes,
    variables: ctx.variables,
  };
  const nodeType = String((node.data as { type?: string } | undefined)?.type ?? node.type);

  // Fast path: trigger (NEVER calls LLM)
  if (nodeType === 'trigger') {
    const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
    const out = {
      triggeredAt: new Date().toISOString(),
      mode: cfg.mode ?? 'manual',
      topic: ctx.variables?.topic ?? inputs.topic ?? null,
      ...inputs,
    };
    return { ok: true, output: out, json: out, costEstimate: 0 };
  }

  // Fast path: automation nodes (n8n/Make)
  if (isAutomationNodeType(nodeType)) {
    return executeAutomationNode(node, inputs, exprCtx, signal);
  }

  // Fast path: prompt, asset, condition, approval
  if (nodeType === 'prompt') {
    const cfg = (node.data?.config ?? {}) as { template?: string };
    return { ok: true, output: resolveWorkflowTemplate(cfg.template ?? '', exprCtx), costEstimate: 0 };
  }

  if (nodeType === 'asset' || nodeType === 'resource') {
    const cfg = (node.data?.config ?? {}) as { sourceType?: string; path?: string; assetId?: string };
    const resolvedPath = cfg.path ? resolveWorkflowTemplate(cfg.path, exprCtx) : undefined;
    const out = { sourceType: cfg.sourceType ?? 'local_file', path: resolvedPath, assetId: cfg.assetId };
    return { ok: true, output: out, json: out, costEstimate: 0 };
  }

  if (nodeType === 'condition') {
    const cfg = (node.data?.config ?? {}) as { mode?: string; expression?: string; operator?: string; value?: string };
    if (cfg.mode === 'deterministic' || !cfg.mode) {
      if (cfg.expression?.trim()) {
        const val = resolveWorkflowExpression(cfg.expression, exprCtx);
        const passed = cfg.operator
          ? evaluateComparison(val, cfg.operator, cfg.value ?? '')
          : Boolean(val && val !== 'false' && val !== '0');
        return { ok: true, output: passed ? 'Tak' : 'Nie', costEstimate: 0 };
      }
      const passed = Boolean(inputs.input ?? exprCtx.input);
      return { ok: true, output: passed ? 'Tak' : 'Nie', costEstimate: 0 };
    }
    return { ok: true, output: 'Tak', costEstimate: 0 };
  }

  if (nodeType === 'approval') {
    if (!ctx.approved) {
      const approval = createApprovalRequest(db, {
        kind: 'workflow_approval',
        title: node.title || `Zatwierdzenie kroku workflow (${node.id})`,
        summary: `Workflow "${ctx.workflowId}" oczekuje na zatwierdzenie węzła "${node.title || node.id}".`,
        payload: {
          workflowId: ctx.workflowId,
          runId: ctx.runId ?? null,
          nodeId: node.id,
          input: inputs.input ?? exprCtx.input,
        },
        sourceId: ctx.runId ?? ctx.workflowId,
      });
      return {
        ok: false,
        status: 'waiting_approval',
        output: { approvalId: approval.id, input: inputs.input ?? exprCtx.input },
        error: 'Oczekuje na zatwierdzenie w Approval Inbox.',
      };
    }
    return { ok: true, output: inputs.input ?? exprCtx.input, costEstimate: 0 };
  }

  // Generic MCP / Connector / Tool node
  if (nodeType === 'mcp_tool' || nodeType === 'connector' || nodeType === 'tool') {
    const cfg = (node.data?.config ?? {}) as {
      connectorId?: string;
      toolName?: string;
      toolArgs?: Record<string, unknown>;
    };
    const rawTool = cfg.toolName || String(inputs.toolName ?? '');
    const rawArgs = cfg.toolArgs ?? (inputs.toolArgs as Record<string, unknown> | undefined) ?? {};
    return callResolvedMcpTool({
      db,
      toolName: rawTool,
      connectorId: cfg.connectorId,
      toolArgs: rawArgs,
      exprCtx,
      approved: ctx.approved,
    });
  }

  // Google Flow Image / Video
  if (nodeType === 'image' || nodeType === 'flow_image') {
    const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
    const prompt = resolveWorkflowTemplate(String(inputs.text || inputs.prompt || cfg.prompt || ''), exprCtx);
    const outPath = path.join(path.resolve(process.cwd(), 'data', 'media', 'workflow-outputs'), `img_${Date.now()}.png`);
    const res = await callResolvedMcpTool({
      db,
      toolName: 'flow_generate_image',
      connectorId: 'google-flow',
      toolArgs: {
        prompt,
        out_path: outPath,
        model: cfg.model,
        aspect: cfg.aspectRatio,
        resolution: cfg.resolution,
        images: inputs.image ? [String(inputs.image)] : [],
      },
      exprCtx,
      approved: ctx.approved,
    });
    return res.ok ? { ok: true, output: outPath, costEstimate: 0 } : res;
  }

  if (nodeType === 'video' || nodeType === 'flow_video') {
    const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
    const prompt = resolveWorkflowTemplate(String(inputs.text || inputs.prompt || cfg.prompt || ''), exprCtx);
    const outPath = path.join(path.resolve(process.cwd(), 'data', 'media', 'workflow-outputs'), `video_${Date.now()}.mp4`);
    const durationSec = Number(cfg.durationSec ?? 8);
    const toolArgs: Record<string, unknown> = {
      prompt,
      out_path: outPath,
      duration: durationSec,
      aspect: cfg.aspectRatio,
      recover: Boolean(cfg.recoverCheckpoint),
    };
    if (inputs.image || inputs.start_frame) toolArgs.start_image = String(inputs.image || inputs.start_frame);
    if (inputs.end_frame) toolArgs.end_image = String(inputs.end_frame);
    const res = await callResolvedMcpTool({
      db,
      toolName: 'flow_generate_video',
      connectorId: 'google-flow',
      toolArgs,
      exprCtx,
      approved: ctx.approved,
      durationSec,
    });
    if (!res.ok) return res;
    const creditCostMap: Record<number, number> = { 4: 7, 6: 10, 8: 12, 10: 15 };
    return { ok: true, output: outPath, costEstimate: (creditCostMap[durationSec] ?? 12) * 0.01 };
  }

  // NotebookLM nodes (dynamically mapped to active connector)
  if (nodeType.startsWith('notebooklm_')) {
    const fullTool = resolveNotebookLmTool(db, nodeType);
    if (!fullTool) {
      return { ok: false, output: null, error: `Brak aktywnego konektora NotebookLM dla typu "${nodeType}".` };
    }
    const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
    const args: Record<string, unknown> = { notebook_id: cfg.notebookId };
    if (nodeType === 'notebooklm_query') {
      args.query = String(inputs.query || inputs.text || cfg.query || '');
      if (cfg.sourceIds) args.source_ids = cfg.sourceIds;
    } else if (nodeType === 'notebooklm_audio') {
      args.format = cfg.format;
      args.focus_prompt = cfg.focusPrompt;
    } else if (nodeType === 'notebooklm_source') {
      args.source_type = cfg.sourceType;
      args.source = String(inputs.url || inputs.text || cfg.sourceValue || '');
      args.title = cfg.title;
    } else if (nodeType === 'notebooklm_notes') {
      args.instruction = String(inputs.instruction || inputs.text || cfg.instruction || '');
      args.title = cfg.title;
    }
    return callResolvedMcpTool({ db, toolName: fullTool, toolArgs: args, exprCtx, approved: ctx.approved });
  }

  // Content & Output nodes
  if (nodeType === 'document') {
    return executeDocumentWorkflowNode({ node, inputs, exprCtx, db, signal });
  }
  if (nodeType === 'quiz' || nodeType === 'flashcards') {
    return executeQuizWorkflowNode({ node, inputs, exprCtx, db, signal });
  }
  if (nodeType === 'presentation') {
    return executePresentationWorkflowNode({ node, inputs, exprCtx, signal });
  }
  if (nodeType === 'output') {
    return executeOutputWorkflowNode({ node, inputs, workflowId: ctx.workflowId });
  }

  // Agent & LLM nodes
  if (nodeType === 'agent' || nodeType === 'llm') {
    return executeAgentOrLlmNode({ node, nodeType, inputs, exprCtx, db, nodes: ctx.nodes, signal });
  }

  return {
    ok: false,
    output: null,
    error: `Nieobsługiwany typ węzła: ${nodeType || '(brak)'}`,
    costEstimate: 0,
  };
}
