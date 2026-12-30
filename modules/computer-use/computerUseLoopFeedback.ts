import { routeChatStream, type RouteRequest, type RouterEvent } from '../router/router.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { hasModelCapability } from '../tasks/modelCapabilities.ts';
import type { ToolStepPayload } from '../tools/toolRunner.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { LiveDesktopObserver } from './liveDesktopObserver.ts';
import { sampleDesktopSnapshot } from './postActionExecution.ts';
import { wrapUntrustedScreenContent } from './screenContentGuard.ts';
import {
  handlePresentationToolResult,
  type PresentationLoopState,
} from '../presentations/presentationLoopGuard.ts';
import type { PresentationRequirementsContract } from '../presentations/presentationRequirements.ts';
import { withActiveModel } from './workflowContinuation.ts';

const OPENROUTER_VISION_MODEL_RE = /gemini|gpt-4o|gpt-4\.1|gpt-5|claude-(?:3|4|sonnet|opus)|qwen.*vl|llama.*vision|pixtral|llava|internvl|grok-2-vision/i;

export function supportsVision(provider?: ProviderId, modelId?: string): boolean {
  if (!provider || provider === 'antigravity') return false;
  if (modelId) {
    const cached = hasModelCapability(provider, modelId, 'vision');
    if (cached !== undefined) return cached;
    if (provider === 'openrouter') return OPENROUTER_VISION_MODEL_RE.test(modelId);
  }
  return provider === 'gemini';
}

export async function runFollowUpModelTurn(params: {
  routeConfig: Omit<RouteRequest, 'messages'>;
  messages: RouteRequest['messages'];
  taskId: string;
  agentId: string;
  runId?: string;
  executionId: string;
  completedOperationIds: string[];
  provider?: ProviderId;
  modelId?: string;
  lastCompletedAction?: string;
  stepNumber: number;
  completedSteps: number;
  emit: (event: RouterEvent) => void;
  signal: AbortSignal;
}): Promise<{ text: string; provider?: ProviderId; modelId?: string; errored: boolean; errorMessage?: string; finishReason?: string; rawFinishReason?: string; truncated?: boolean }> {
  let provider = params.provider;
  let modelId = params.modelId;
  let text = '';
  let errored = false;
  let errorMessage: string | undefined;
  let finishReason: string | undefined;
  let rawFinishReason: string | undefined;
  let truncated = false;
  const activeRouteConfig = withActiveModel(params.routeConfig, provider, modelId);
  await routeChatStream(
    { ...activeRouteConfig, messages: params.messages, taskId: params.taskId, executionId: params.executionId, completedOperationIds: params.completedOperationIds },
    (ev) => {
      if (ev.type === 'meta') { provider = ev.provider; modelId = ev.modelId; }
      if (ev.type === 'fallback') {
        emitTaskEvent({
          type: 'task.progress', taskId: params.taskId, agentId: params.agentId, runId: params.runId,
          phase: 'FALLBACK_ACTIVE', stage: 'plan_changed',
          summary: `Przełączono model: ${ev.fromModel} → ${ev.toModel}`,
          lastAction: params.lastCompletedAction, stepNumber: params.stepNumber, completedSteps: params.completedSteps,
        });
      }
      if (ev.type === 'done') {
        finishReason = ev.finishReason;
        rawFinishReason = ev.rawFinishReason;
        truncated = Boolean(ev.truncated);
      }
      if (ev.type === 'error') { errored = true; errorMessage = ev.message; return; }
      if (ev.type === 'delta') text = ev.replace ? ev.text : text + ev.text;
      params.emit(ev);
    },
    params.signal,
  );
  return { text, provider, modelId, errored, errorMessage, finishReason, rawFinishReason, truncated };
}

export function formatToolStepPayload(params: {
  stepId: string;
  toolName: string;
  originalName?: string;
  res: ComputerToolResult;
  startedAt: number;
}): ToolStepPayload {
  const { stepId, toolName, originalName, res, startedAt } = params;
  return {
    id: stepId,
    kind: res.ok ? 'tool_call' : 'tool_error',
    title: `${originalName && originalName !== toolName ? `${originalName} → ${toolName}` : toolName} [${res.status}]`,
    text: res.ok
      ? `${res.verified ? 'VERIFIED' : 'EXECUTED'}: ${res.text.slice(0, 260) || 'OK'}`
      : `${res.status.toUpperCase()}: ${res.error ?? 'Failed'}`,
    status: res.ok ? 'done' : 'error',
    timestamp: Date.now(),
    toolId: toolName,
    startedAt,
    verified: res.verified,
    resultSummary: (res.ok ? res.text : res.error ?? 'Failed').slice(0, 240),
  };
}

export function formatToolFeedbackLine(params: {
  toolName: string;
  res: ComputerToolResult;
  canSeeImages: boolean;
  feedbackImages: Array<{ mimeType: string; data: string }>;
}): string[] {
  const { toolName, res, canSeeImages, feedbackImages } = params;
  const statusLabel = res.ok ? (res.verified ? 'verified' : 'executed') : res.status;
  const rawBody = res.ok ? res.text || 'OK' : `ERROR: ${res.error}`;
  const guardedBody = res.ok ? wrapUntrustedScreenContent(toolName, rawBody) : rawBody;
  const lines = [`### Tool \`${toolName}\` -> status: ${statusLabel}\n${guardedBody}`];
  if (res.images?.length) {
    if (canSeeImages) feedbackImages.push(...res.images);
    else lines.push('[Note: Active model does not support vision input; PNG preview inspection cannot be claimed.]');
  }
  return lines;
}

export function maybeHandlePresentationResult(params: {
  state: PresentationLoopState;
  toolName: string;
  callArgs: Record<string, unknown>;
  callPayload: string;
  res: ComputerToolResult;
  taskId: string;
  canSeeImages: boolean;
  requirements?: PresentationRequirementsContract;
  emitToolStep: (step: ToolStepPayload) => void;
}): { failed: boolean; failureReason?: string; allowRepairTurn: boolean; stopAfterBatch: boolean } | null {
  if (
    params.toolName !== 'presentation_create'
    && params.toolName !== 'presentation_inspect'
    && params.toolName !== 'presentation_render_previews'
  ) {
    return null;
  }
  return handlePresentationToolResult(params);
}

export function createLoopDesktopObserver(
  taskId: string,
  signal: AbortSignal,
): LiveDesktopObserver | null {
  if (!deskMcpManager.isConnected() || !deskMcpManager.getTool('computer_active_window')) {
    return null;
  }
  const observer = new LiveDesktopObserver({
    taskId,
    pollIntervalMs: 1_500,
    sample: () => sampleDesktopSnapshot({ taskId, signal }),
  });
  observer.start();
  return observer;
}
