import type { ServerResponse } from 'node:http';
import type {
  WorkflowConnection,
  WorkflowNode,
  WorkflowNodeType,
} from '../../shared/contracts/workflowTypes.ts';
import {
  WorkflowGraphError,
  WorkflowGraphManager,
  type GraphActor,
} from './workflowGraphManager.ts';
import type { WorkflowNodeOutputEntry } from './workflowExpressionResolver.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

const FLAT_CONFIG_KEYS = [
  'prompt', 'systemPrompt', 'agentId', 'botId', 'model', 'modelId', 'modelOverride',
  'provider', 'effort', 'memoryMode', 'attachedTools', 'connectorId', 'toolName',
  'toolArgs', 'outputSchemaJson', 'template', 'mode', 'docFormat', 'docTheme',
  'quizType', 'quizCount', 'quizDifficulty', 'outputTarget', 'outputTitle',
  'aspect', 'aspectRatio', 'resolution', 'durationSec', 'videoMode', 'recoverCheckpoint',
  'httpMethod', 'httpUrl', 'httpHeadersJson', 'httpBodyJson', 'switchRules',
  'loopSeparator', 'loopMaxIterations', 'waitDuration', 'waitUnit',
  'transformMode', 'transformExpr', 'transformPattern', 'transformReplacement',
  'filterField', 'filterOp', 'filterValue', 'mergeMode', 'mergeSeparator',
  'triggerMode', 'scheduleTime', 'watchPath', 'conditionMode', 'conditionExpr',
  'approvalPolicy', 'approvalThreshold', 'injectMemory', 'sourceValue',
  'notebookId', 'audioFormat', 'outPath',
];

export function normalizeCanvasNodeToWorkflowNode(raw: Record<string, unknown>): WorkflowNode {
  const existingData = raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : null;
  const nodeType = String(existingData?.type ?? raw.type ?? raw.kind ?? '').trim() as WorkflowNodeType;
  const cfg: Record<string, unknown> = {
    ...(existingData?.config && typeof existingData.config === 'object' ? (existingData.config as Record<string, unknown>) : {}),
  };
  if (raw.config && typeof raw.config === 'object') {
    Object.assign(cfg, raw.config as Record<string, unknown>);
  }
  for (const key of FLAT_CONFIG_KEYS) {
    if (raw[key] !== undefined && cfg[key] === undefined) {
      cfg[key] = raw[key];
    }
  }

  // Canonical field aliases expected by workflowAgentNode, workflowContentNodes, workflowAutomationNodes
  if (cfg.agentId && !cfg.botId) cfg.botId = cfg.agentId;
  if (cfg.model && !cfg.modelId) cfg.modelId = cfg.model;
  if (cfg.docFormat && !cfg.format) cfg.format = cfg.docFormat;
  if (cfg.docTheme && !cfg.theme) cfg.theme = cfg.docTheme;
  if (cfg.aspect && !cfg.aspectRatio) cfg.aspectRatio = cfg.aspect;
  if (cfg.quizType && !cfg.mode) cfg.mode = cfg.quizType;
  if (cfg.quizCount !== undefined && cfg.count === undefined) cfg.count = cfg.quizCount;
  if (cfg.outputTarget && !cfg.target) cfg.target = cfg.outputTarget;
  if (cfg.outputTitle && !cfg.title) cfg.title = cfg.outputTitle;
  if (cfg.httpMethod && !cfg.method) cfg.method = cfg.httpMethod;
  if (cfg.httpUrl && !cfg.url) cfg.url = cfg.httpUrl;
  if (cfg.httpHeadersJson && !cfg.headersJson) cfg.headersJson = cfg.httpHeadersJson;
  if (cfg.httpBodyJson && !cfg.bodyJson) cfg.bodyJson = cfg.httpBodyJson;
  if (cfg.conditionExpr && !cfg.expression) cfg.expression = cfg.conditionExpr;
  if (cfg.conditionMode && !cfg.mode) cfg.mode = cfg.conditionMode;
  if (cfg.triggerMode && !cfg.mode) cfg.mode = cfg.triggerMode;
  if (cfg.waitDuration !== undefined && cfg.duration === undefined) cfg.duration = cfg.waitDuration;
  if (cfg.waitUnit && !cfg.unit) cfg.unit = cfg.waitUnit;
  if (cfg.filterField && !cfg.field) cfg.field = cfg.filterField;
  if (cfg.filterOp && !cfg.operator) cfg.operator = cfg.filterOp;
  if (cfg.filterValue !== undefined && cfg.value === undefined) cfg.value = cfg.filterValue;
  if (cfg.transformMode && !cfg.mode) cfg.mode = cfg.transformMode;
  if (cfg.transformExpr && !cfg.expression) cfg.expression = cfg.transformExpr;
  if (cfg.transformPattern && !cfg.pattern) cfg.pattern = cfg.transformPattern;
  if (cfg.transformReplacement !== undefined && cfg.replacement === undefined) cfg.replacement = cfg.transformReplacement;
  if (cfg.loopSeparator && !cfg.separator) cfg.separator = cfg.loopSeparator;
  if (cfg.loopMaxIterations !== undefined && cfg.maxIterations === undefined) cfg.maxIterations = cfg.loopMaxIterations;
  if (cfg.mergeMode && !cfg.mode) cfg.mode = cfg.mergeMode;
  if (cfg.mergeSeparator && !cfg.separator) cfg.separator = cfg.mergeSeparator;
  if (cfg.sourceValue && !cfg.path) cfg.path = cfg.sourceValue;
  if (nodeType === 'prompt' && cfg.prompt && !cfg.template) cfg.template = cfg.prompt;

  return {
    id: String(raw.id ?? `node-${nodeType || 'unknown'}`),
    type: nodeType,
    title: String(raw.label ?? raw.title ?? nodeType),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    locked: Boolean(raw.locked),
    data: { type: nodeType, config: cfg } as WorkflowNode['data'],
  };
}

export function buildPreviewNode(b: Record<string, unknown>): {
  node: WorkflowNode;
  inputs: Record<string, unknown>;
  nodes?: Record<string, WorkflowNodeOutputEntry>;
  variables?: Record<string, unknown>;
  approved?: boolean;
} {
  const rawNode = b.node && typeof b.node === 'object' ? (b.node as Record<string, unknown>) : b;
  const node = normalizeCanvasNodeToWorkflowNode(rawNode);
  const inputs: Record<string, unknown> = b.inputs && typeof b.inputs === 'object' ? { ...(b.inputs as Record<string, unknown>) } : {};
  if (b.prompt !== undefined && inputs.prompt === undefined) inputs.prompt = b.prompt;

  return {
    node,
    inputs,
    nodes: (b.upstreamOutputs && typeof b.upstreamOutputs === 'object' ? b.upstreamOutputs : undefined) as Record<string, WorkflowNodeOutputEntry> | undefined,
    variables: (b.variables && typeof b.variables === 'object' ? b.variables : undefined) as Record<string, unknown> | undefined,
    approved: b.approved === true,
  };
}

export function handleGraphOperation(
  manager: WorkflowGraphManager,
  workflowId: string,
  body: Record<string, unknown>,
  res: ServerResponse,
  sendJson: SendJson,
): boolean {
  const op = String(body.op ?? '');
  const actor: GraphActor = body.actor === 'ai' ? 'ai' : 'user';
  try {
    if (op === 'add_node') {
      sendJson(res, 200, manager.addNode(workflowId, body.type as WorkflowNodeType, (body.config as Record<string, unknown>) ?? {}, (body.position as { x: number; y: number }) ?? { x: 0, y: 0 }, body.options as Parameters<WorkflowGraphManager['addNode']>[4]));
      return true;
    }
    if (op === 'update_node_config') {
      sendJson(res, 200, manager.updateNodeConfig(workflowId, String(body.nodeId ?? ''), (body.patch as Record<string, unknown>) ?? {}, actor));
      return true;
    }
    if (op === 'set_node_lock') {
      sendJson(res, 200, manager.setNodeLock(workflowId, String(body.nodeId ?? ''), Boolean(body.locked), actor));
      return true;
    }
    if (op === 'remove_node') {
      sendJson(res, 200, { workflow: manager.removeNode(workflowId, String(body.nodeId ?? ''), actor, Boolean(body.forceDeleteApproval)) });
      return true;
    }
    if (op === 'connect_nodes') {
      sendJson(res, 200, { workflow: manager.connectNodes(workflowId, body.connection as WorkflowConnection) });
      return true;
    }
    if (op === 'disconnect_nodes') {
      sendJson(res, 200, { workflow: manager.disconnectNodes(workflowId, String(body.connectionId ?? ''), actor) });
      return true;
    }
    if (op === 'update_position') {
      sendJson(res, 200, manager.updateNodePosition(workflowId, String(body.nodeId ?? ''), Number(body.x ?? 0), Number(body.y ?? 0)));
      return true;
    }
    if (op === 'validate') {
      sendJson(res, 200, manager.validateGraph(workflowId));
      return true;
    }
    sendJson(res, 400, { error: `Nieznana operacja: ${op}` });
    return true;
  } catch (err) {
    if (err instanceof WorkflowGraphError) {
      const status = err.code === 'FORBIDDEN_PROTECTED_NODE' ? 403 : err.code.endsWith('NOT_FOUND') ? 404 : 400;
      sendJson(res, status, { error: err.message, code: err.code });
      return true;
    }
    throw err;
  }
}
