import type { StepPreviewPayload } from '../../utils/workflowsApi.ts';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import type { CanvasNode } from './workflowTypes.ts';

export function buildUpstreamOutputs(
  nodeId: string,
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
): {
  upstreamNodes: CanvasNode[];
  upstreamOutputs: Record<string, { output?: unknown; json?: unknown; label?: string }>;
  firstInput: unknown;
} {
  const incomingIds = edges.filter((e) => e.to === nodeId).map((e) => e.from);
  const upstreamNodes = incomingIds
    .map((id) => nodes.find((n) => n.id === id))
    .filter((n): n is CanvasNode => Boolean(n));

  const upstreamOutputs: Record<string, { output?: unknown; json?: unknown; label?: string }> = {};
  let firstInput: unknown = undefined;
  for (const n of nodes) {
    if (n.id === nodeId) continue;
    if (n.lastOutput !== undefined || n.lastJson !== undefined) {
      upstreamOutputs[n.id] = { output: n.lastOutput, json: n.lastJson ?? n.lastOutput, label: n.label };
    }
  }
  for (const up of upstreamNodes) {
    if (firstInput === undefined && (up.lastOutput !== undefined || up.lastJson !== undefined)) {
      firstInput = up.lastJson ?? up.lastOutput;
    }
  }
  return { upstreamNodes, upstreamOutputs, firstInput };
}

export function buildNodeExprCtx(
  nodeId: string,
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
  variables: Record<string, unknown>,
): PreviewExpressionContext {
  const { upstreamOutputs, firstInput } = buildUpstreamOutputs(nodeId, nodes, edges);
  return { input: firstInput, nodes: upstreamOutputs, variables };
}

export function buildNodeConfig(n: CanvasNode): Record<string, unknown> {
  return {
    mode: n.kind === 'trigger' ? n.triggerMode : n.kind === 'condition' ? n.conditionMode : n.kind === 'transform_set' ? n.transformMode : n.kind === 'merge_aggregator' ? n.mergeMode : undefined,
    cronExpr: n.scheduleTime,
    watchPath: n.watchPath,
    expression: n.conditionExpr,
    template: n.kind === 'prompt' ? n.prompt : n.transformExpr ?? n.prompt,
    jsonPath: n.transformMode === 'json_path' ? n.transformExpr : undefined,
    pattern: n.transformPattern,
    replacement: n.transformReplacement,
    method: n.httpMethod,
    url: n.httpUrl,
    headersJson: n.httpHeadersJson,
    bodyJson: n.httpBodyJson,
    rules: n.switchRules,
    separator: n.loopSeparator ?? n.mergeSeparator,
    maxIterations: n.loopMaxIterations,
    duration: n.waitDuration,
    unit: n.waitUnit,
    field: n.filterField,
    operator: n.filterOp,
    value: n.filterValue,
    aspectRatio: n.aspect,
    resolution: n.resolution,
    durationSec: n.durationSec,
    recoverCheckpoint: n.recoverCheckpoint,
    notebookId: n.notebookId,
    format: n.audioFormat,
    sourceValue: n.sourceValue,
    docFormat: n.docFormat,
    docTheme: n.docTheme,
    quizType: n.quizType,
    quizCount: n.quizCount,
    outputTarget: n.outputTarget,
    outputTitle: n.outputTitle,
  };
}

export function buildStepPreviewPayload(
  n: CanvasNode,
  nodes: CanvasNode[],
  edges: WorkflowGraphEdge[],
  variables: Record<string, unknown>,
  approved?: boolean,
): StepPreviewPayload {
  const { upstreamOutputs, firstInput } = buildUpstreamOutputs(n.id, nodes, edges);
  return {
    id: n.id,
    kind: n.kind,
    label: n.label,
    prompt: n.prompt,
    systemPrompt: n.systemPrompt,
    agentId: n.agentId,
    model: n.model,
    provider: n.provider,
    effort: n.effort,
    memoryMode: n.memoryMode,
    attachedTools: n.attachedTools,
    connectorId: n.connectorId,
    toolName: n.toolName,
    toolArgs: n.toolArgs,
    config: buildNodeConfig(n),
    upstreamOutputs,
    variables: firstInput !== undefined ? { ...variables, input: firstInput } : variables,
    approved,
  };
}
