import type { AgentRecord } from '../../../shared/database/repositories/interfaces.ts';
import type { ProviderId } from '../../../shared/contracts/types.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import type { DelegationBatchResult } from '../../../modules/agents/delegationDispatcher.ts';
import type { ParsedDelegateTag } from '../../../modules/agents/delegationParser.ts';
import { runComputerUseLoop } from '../../../modules/computer-use/computerUseLoop.ts';
import { parseComputerToolCallsDetailed } from '../../../modules/computer-use/computerUseToolCalls.ts';
import { parseComputerToolCallsWithDiscovery } from '../../../modules/computer-use/computerUseToolDiscovery.ts';
import { buildComputerToolRepairPrompt, logInvalidAttributeDiagnostic } from '../../../modules/computer-use/computerToolParseDiagnostics.ts';
import { logIncompleteTagDiagnostic, recoverIncompleteComputerTag } from '../../../modules/computer-use/incompleteTagRecovery.ts';
import { computerUseService } from '../../../modules/computer-use/computerUseService.ts';
import { continueProseOnlyWorkflow, taskRequiresToolExecution, withActiveModel } from '../../../modules/computer-use/workflowContinuation.ts';
import { formatVisualQaStatusNote } from '../../../modules/presentations/presentationRequirements.ts';
import { routeChatStream, type RouterEvent, type RouteRequest } from '../../../modules/router/router.ts';
import type { ToolStepPayload } from '../../../modules/tools/toolRunner.ts';
import type { ToolRoutingPlan } from '../../../modules/tools/universalToolRouter.ts';
import type { PresentationRequirementsContract } from '../../../modules/presentations/presentationRequirements.ts';

export interface ComputerUseChatPhaseInput {
  agent: AgentRecord | null;
  assistantMessageId: string;
  routeConfig: Omit<RouteRequest, 'messages'>;
  messages: RouteRequest['messages'];
  rawAssistantText: string;
  accProvider?: ProviderId;
  accModelId?: string;
  accFinishReason?: string;
  accRawFinishReason?: string;
  accError: boolean;
  accErrorReason?: string;
  accAborted: boolean;
  loopHalted: boolean;
  explicitComputerUse: boolean;
  routingPlan: ToolRoutingPlan;
  presentationRequirements?: PresentationRequirementsContract;
  recoveryBudget: { used: number; max: number };
  onDelegate?: (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult>;
  guardedEmit: (event: RouterEvent) => void;
  emitErrorOnce: (message: string) => void;
  emitToolStep: (step: ToolStepPayload) => void;
  signal: AbortSignal;
}

export interface ComputerUseChatPhaseResult {
  rawAssistantText: string;
  accProvider?: ProviderId;
  accModelId?: string;
  accFinishReason?: string;
  accError: boolean;
  accErrorReason?: string;
  accAborted: boolean;
  providerRecoveryAttempts: number;
}

export async function runChatComputerUsePhase(input: ComputerUseChatPhaseInput): Promise<ComputerUseChatPhaseResult> {
  let {
    rawAssistantText, accProvider, accModelId, accFinishReason,
    accError, accErrorReason, accAborted,
  } = input;
  const {
    agent, assistantMessageId, routeConfig, messages, accRawFinishReason,
    loopHalted, explicitComputerUse, routingPlan, presentationRequirements,
    recoveryBudget, onDelegate, guardedEmit, emitErrorOnce, emitToolStep, signal,
  } = input;

  const discovery = !accError && rawAssistantText.trim().length > 0
    ? await parseComputerToolCallsWithDiscovery(rawAssistantText)
    : { availableTools: computerUseService.listTools(), knownTools: new Set(computerUseService.listTools().map((tool) => tool.name)), parsed: { calls: [], errors: [], hasToolSyntax: false } };
  const knownTools = discovery.knownTools;
  let computerCalls = discovery.parsed;

  logInvalidAttributeDiagnostic({ parsed: computerCalls, taskId: assistantMessageId, executionId: `cu-tag-${assistantMessageId}`, provider: accProvider, modelId: accModelId, finishReason: accFinishReason });
  if (computerCalls.errors.some((error) => error.includes('incomplete') || error.includes('missing its closing tag'))) {
    const finishReason = accFinishReason ?? accErrorReason?.match(/truncated by ([^) ]+)/i)?.[1];
    const incompleteByProvider = /^(length|max_tokens|interrupted)$/i.test(finishReason ?? '');
    logIncompleteTagDiagnostic({ taskId: assistantMessageId, executionId: `cu-tag-${assistantMessageId}`, provider: accProvider, modelId: accModelId, finishReason, complete: !incompleteByProvider, parsed: computerCalls, raw: rawAssistantText });
  }

  const isMalformedFinish = accRawFinishReason?.trim().toUpperCase() === 'MALFORMED_FUNCTION_CALL';
  const remainingForTag = Math.max(0, 2 - recoveryBudget.used);
  if (!accError && !accAborted && !loopHalted && !killSwitch.isStopped() && !isMalformedFinish && rawAssistantText.trim().length > 0 && remainingForTag > 0 && computerCalls.errors.some((error) => error.includes('incomplete') || error.includes('missing its closing tag'))) {
    const repaired = await recoverIncompleteComputerTag({
      routeConfig, messages, rawText: rawAssistantText, parsed: computerCalls, knownTools,
      taskId: assistantMessageId, provider: accProvider, modelId: accModelId,
      finishReason: accFinishReason, rawFinishReason: accRawFinishReason, maxAttempts: remainingForTag, signal,
    });
    if (repaired.provider) accProvider = repaired.provider;
    if (repaired.modelId) accModelId = repaired.modelId;
    if (repaired.status === 'repaired') { rawAssistantText = repaired.rawText; computerCalls = repaired.parsed; }
    else if (repaired.status === 'truncated') {
      accError = true;
      accErrorReason = `INVALID_TOOL_ARGUMENTS: Computer Use tag was truncated (${repaired.reason ?? accFinishReason ?? 'unknown finish reason'}). No tool was executed.`;
      guardedEmit({ type: 'error', message: accErrorReason });
    } else if (repaired.status === 'stopped') accAborted = true;
    else if (repaired.status === 'failed') {
      computerCalls = repaired.parsed;
      accError = true;
      accErrorReason = `INVALID_TOOL_ARGUMENTS: Computer Use call rejected: ${repaired.reason ?? computerCalls.errors[0] ?? 'Incomplete tag could not be repaired.'} No tool was executed.`;
      guardedEmit({ type: 'error', message: accErrorReason });
    }
  }

  if (!accError && !accAborted && !loopHalted && !killSwitch.isStopped() && computerCalls.calls.length === 0 && !computerCalls.hasToolSyntax) {
    const reqCheck = taskRequiresToolExecution({ agent, explicitComputerUse, routingPlan });
    if (reqCheck.required) {
      const cont = await continueProseOnlyWorkflow({
        routeConfig, messages, initialRawText: rawAssistantText, requiredTools: reqCheck.requiredTools, knownTools,
        activeProvider: accProvider, activeModelId: accModelId,
        onAttempt: (attempt, max, provider, model) => emitToolStep({ id: `cu-cont-${Date.now()}-${attempt}`, kind: 'tool_call', title: `Workflow Continuation (${attempt}/${max})`, text: `Prose-only response for tool task (${reqCheck.requiredTools.join(', ')}). Requesting continuation on ${provider ?? 'active'}/${model ?? 'model'}.`, status: 'done', timestamp: Date.now() }),
        signal,
      });
      accProvider = cont.activeProvider;
      accModelId = cont.activeModelId;
      if (cont.status === 'tool_calls' || cont.status === 'invalid_tool_args') { rawAssistantText = cont.rawText; computerCalls = cont.parsed; }
      else if (cont.status === 'stopped') { accAborted = true; accFinishReason = 'interrupted'; }
      else { accError = true; accErrorReason = cont.reason; guardedEmit({ type: 'error', message: cont.reason }); }
    }
  }

  const totalRepairUsed = recoveryBudget.used;
  for (let retryAttempt = 1; retryAttempt <= 2 - totalRepairUsed && !accError && computerCalls.errors.length && computerCalls.hasToolSyntax && agent && !accAborted && !loopHalted && !killSwitch.isStopped(); retryAttempt++) {
    console.log('[chat-tool-rejected]', { taskId: assistantMessageId, executionId: `cu-tag-${assistantMessageId}`, provider: accProvider, modelId: accModelId, stage: 'tool_parse', outcome: 'INVALID_TOOL_ARGUMENTS', retryAttempt, tool: computerCalls.failedToolName, attributeError: computerCalls.attributeError?.reason, attributeNames: computerCalls.attributeError?.attributeNames, missingAttributes: computerCalls.attributeError?.missingAttributes, unsupportedAttributes: computerCalls.attributeError?.unsupportedAttributes, error: computerCalls.errors[0], errorDetail: computerCalls.errorDetail, retrying: true });
    const failedSchema = computerCalls.failedToolName
      ? discovery.availableTools.find((tool) => tool.name === computerCalls.failedToolName)?.inputSchema
      : undefined;
    const repairPrompt = buildComputerToolRepairPrompt(computerCalls, totalRepairUsed + retryAttempt, failedSchema);
    let retryRaw = '';
    await routeChatStream({ ...withActiveModel(routeConfig, accProvider, accModelId), messages: [...messages, { role: 'assistant', content: rawAssistantText }, { role: 'user', content: repairPrompt }] }, (ev) => {
      if (ev.type === 'meta') { accProvider = ev.provider; accModelId = ev.modelId; }
      else if (ev.type === 'delta') retryRaw = ev.replace ? ev.text : retryRaw + ev.text;
    }, signal);
    if (killSwitch.isStopped() || signal.aborted) break;
    const retried = parseComputerToolCallsDetailed(retryRaw, knownTools);
    logInvalidAttributeDiagnostic({ parsed: retried, taskId: assistantMessageId, executionId: `cu-tag-${assistantMessageId}`, provider: accProvider, modelId: accModelId, retryAttempt: totalRepairUsed + retryAttempt });
    if (retried.errors.length === 0 && retried.calls.length > 0) { rawAssistantText = retryRaw; computerCalls = retried; break; }
    computerCalls = retried.hasToolSyntax ? retried : computerCalls;
  }

  if (!accError && computerCalls.errors.length && computerCalls.hasToolSyntax) {
    const msg = `INVALID_TOOL_ARGUMENTS: Computer Use call rejected: ${computerCalls.errors[0]}${computerCalls.errorDetail ? ` (${computerCalls.errorDetail})` : ''}`;
    console.log('[chat-tool-rejected]', { provider: accProvider, modelId: accModelId, stage: 'tool_parse', outcome: 'INVALID_TOOL_ARGUMENTS', error: msg });
    emitErrorOnce(`${msg} No tool was executed.`);
    accError = true;
    accErrorReason = accErrorReason ?? `${msg} No tool was executed.`;
  }
  if (!accError && computerCalls.calls.length > 0 && !agent) {
    const msg = 'Computer Use call rejected: no configured bot is available to authorize the tool.';
    console.log('[chat-tool-rejected]', { provider: accProvider, modelId: accModelId, stage: 'tool_auth', error: msg });
    emitErrorOnce(`${msg} No tool was executed.`);
    accError = true;
    accErrorReason = accErrorReason ?? `${msg} No tool was executed.`;
  } else if (agent && !accError && !accAborted && computerCalls.calls.length > 0 && computerCalls.errors.length === 0) {
    const computerResult = await runComputerUseLoop({
      agent, routeConfig: withActiveModel(routeConfig, accProvider, accModelId),
      baseMessages: messages, initialAssistantText: rawAssistantText,
      usedProvider: accProvider, usedModelId: accModelId, guiOnly: routingPlan.guiOnly,
      presentationRequirements, onDelegate, emit: guardedEmit, emitToolStep, signal,
    });
    if (computerResult.outcome === 'PARTIALLY_COMPLETED') {
      const partialNote = computerResult.stageSummary?.summaryNote ?? 'Status zadania: PARTIALLY_COMPLETED (nie wszystkie końcowe etapy zostały ukończone).';
      emitToolStep({ id: `cu-partial-${Date.now()}`, kind: 'tool_error', title: 'Workflow: PARTIALLY_COMPLETED', text: (computerResult.failureReason ?? computerResult.stageSummary?.incompleteReasons.join(' ') ?? 'Niektóre końcowe etapy nie zostały ukończone.').slice(0, 320), status: 'error', verified: false, timestamp: Date.now() });
      guardedEmit({ type: 'delta', text: `\n\n${partialNote}` });
    } else if (computerResult.outcome !== 'COMPLETED') {
      if (computerResult.outcome === 'FAILED') { accError = true; accErrorReason = computerResult.failureReason ?? 'Computer Use workflow failed before verification.'; guardedEmit({ type: 'error', message: accErrorReason }); }
      else { accAborted = true; accFinishReason = 'interrupted'; }
    } else if (computerResult.presentationReport && computerResult.presentationReport.completionLevel !== 'FULLY_VERIFIED') {
      guardedEmit({ type: 'delta', text: `\n\n${formatVisualQaStatusNote(computerResult.presentationReport)}` });
    }
  }

  return {
    rawAssistantText,
    accProvider,
    accModelId,
    accFinishReason,
    accError,
    accErrorReason,
    accAborted,
    providerRecoveryAttempts: recoveryBudget.used,
  };
}
