import { appLifecycleManager } from './appLifecycleManager.ts';
import { evaluateObservationVerification } from './computerVerificationGuard.ts';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { desktopControlArbiter, type DesktopControlAuthorization } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { parseWindowInfo } from './desktopFocusGuard.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { humanActivityDetector, isAiMouseTool } from './humanActivityDetector.ts';
import {
  computeScreenHash,
  getLastDesktopSnapshot,
  reconcileUnknownOnObservation,
  recordDesktopSnapshot,
  sampleDesktopSnapshot,
  verifyAndConfirmOperation,
} from './postActionExecution.ts';
import { VERIFIED_EFFECT_TOOLS } from './postActionVerifier.ts';
import { formatSchemaHint } from './toolSchemaValidator.ts';

export interface DispatchDeskMcpParams {
  tool: NormalizedComputerTool;
  args: Record<string, unknown>;
  taskId?: string;
  desktopTaskId: string;
  executionId?: string;
  expectedEpoch: number;
  signal: AbortSignal;
  controlAuthorization?: DesktopControlAuthorization;
  activeWindow: string | null;
  started: number;
  onActiveWindow: (title: string) => void;
  onAiMouseActive?: (active: boolean) => void;
}

export async function dispatchDeskMcpTool(params: DispatchDeskMcpParams): Promise<ComputerToolResult> {
  const { tool, args, taskId, desktopTaskId, executionId, expectedEpoch, signal, controlAuthorization, started } = params;
  const isLaunch = tool.name === 'computer_launch';
  const isMouseTool = isAiMouseTool(tool.name);
  const canProbeWindow = Boolean(deskMcpManager.getTool('computer_active_window'));
  const shouldSampleBeforeAfter =
    tool.mutating
    && canProbeWindow
    && (VERIFIED_EFFECT_TOOLS.has(tool.name) || tool.name === 'computer_focus' || tool.name === 'computer_close_window');

  const priorSnapshot = getLastDesktopSnapshot(desktopTaskId);
  const beforeSample = shouldSampleBeforeAfter
    ? await sampleDesktopSnapshot({ taskId: desktopTaskId, signal, expectedEpoch, screenHash: priorSnapshot?.screenHash })
    : priorSnapshot;

  if (isMouseTool) {
    params.onAiMouseActive?.(true);
    humanActivityDetector.beginAiMouseAction();
  }
  const preLaunchSnap =
    isLaunch && taskId ? appLifecycleManager.snapshotBeforeLaunch(taskId, String(args.path ?? '')) : null;
  let output: Awaited<ReturnType<typeof deskMcpManager.callTool>>;
  try {
    output = await deskMcpManager.callTool(tool.name, args, {
      authorizedByNexus: true,
      signal,
      expectedEpoch,
      taskId: desktopTaskId,
      executionId: executionId ?? controlAuthorization?.executionId,
      controlAuthorization,
    });
  } finally {
    if (isMouseTool) {
      humanActivityDetector.endAiMouseAction();
      params.onAiMouseActive?.(false);
    }
  }

  if (!output.isError && isLaunch && taskId && preLaunchSnap) {
    appLifecycleManager.recordLaunchAfter(taskId, preLaunchSnap, String(args.path ?? ''), output.text);
  }

  const obsEval = evaluateObservationVerification(tool.name, args, output.text, output.isError);
  let verified = !output.isError && obsEval.verified && (tool.name === 'computer_verify_state' || !tool.mutating);
  let warning = obsEval.warning;
  let operationState = output.operationState;

  if (!output.isError && tool.name === 'computer_active_window' && output.text) {
    const parsed = parseWindowInfo(output.text);
    if (parsed) {
      params.onActiveWindow(parsed.title);
      if (taskId) {
        if (desktopControlArbiter.hasExpectedWindow(taskId)) desktopControlArbiter.verifyWindow(taskId, parsed.title, parsed.id, parsed.pid);
        else desktopControlArbiter.observeWindow(taskId, parsed.title, parsed.id, parsed.pid, parsed.process);
      }
      recordDesktopSnapshot(desktopTaskId, {
        activeWindow: parsed.title,
        windowId: parsed.id ?? null,
        pid: parsed.pid ?? null,
        screenHash: priorSnapshot?.screenHash ?? null,
        capturedAt: Date.now(),
      });
    }
  }

  if (!output.isError && tool.name === 'computer_screenshot' && output.images.length > 0) {
    const newHash = computeScreenHash(output.images[0].data);
    const nextSnap = {
      activeWindow: params.activeWindow,
      windowId: priorSnapshot?.windowId ?? null,
      pid: priorSnapshot?.pid ?? null,
      screenHash: newHash,
      capturedAt: Date.now(),
    };
    reconcileUnknownOnObservation(desktopTaskId, nextSnap, priorSnapshot);
    recordDesktopSnapshot(desktopTaskId, nextSnap);
  }

  if (tool.mutating && !output.isError && output.operationId) {
    const afterSample = shouldSampleBeforeAfter
      ? await sampleDesktopSnapshot({ taskId: desktopTaskId, signal, expectedEpoch })
      : null;
    if (afterSample?.activeWindow) params.onActiveWindow(afterSample.activeWindow);
    const confirmation = verifyAndConfirmOperation({
      toolName: tool.name,
      taskId: desktopTaskId,
      operationId: output.operationId,
      outputText: output.text,
      isError: output.isError,
      before: beforeSample,
      after: afterSample,
      args,
    });
    if (confirmation.operationState) operationState = confirmation.operationState;
    if (confirmation.verified) verified = true;
    else if (!warning && confirmation.warning) warning = confirmation.warning;
  }

  const outputTextWithWarning = warning ? `${output.text}\n[${warning}]` : output.text;
  const mcpErrorText = output.isError ? output.text : undefined;
  const enrichedError =
    mcpErrorText && /(-32602|Input validation error|Invalid arguments)/i.test(mcpErrorText)
      ? `${mcpErrorText}\nExpected schema for "${tool.name}": ${formatSchemaHint(tool.inputSchema) || '(object)'}.`
      : mcpErrorText;

  return {
    ok: !output.isError,
    status: output.isError ? 'error' : verified ? 'verified' : 'executed',
    toolName: tool.name,
    source: 'desk_mcp',
    text: outputTextWithWarning,
    images: output.images.length > 0 ? output.images : undefined,
    raw: output.raw,
    error: enrichedError,
    verified,
    durationMs: Date.now() - started,
    operationId: output.operationId,
    operationState,
  };
}
