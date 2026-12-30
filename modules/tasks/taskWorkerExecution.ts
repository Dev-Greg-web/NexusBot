import { isDocumentRequest } from '../documents/documentDirective.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { agentHasAnyComputerPermission, runComputerUseLoop } from '../computer-use/computerUseLoop.ts';
import { parseComputerUseCommand } from '../computer-use/computerUseCommand.ts';
import { ensureDeskMcpReadyForGuiTask, parseComputerToolCallsWithDiscovery } from '../computer-use/computerUseToolDiscovery.ts';
import { stripComputerToolTags } from '../computer-use/computerUseToolCalls.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { continueProseOnlyWorkflow, taskRequiresToolExecution, withActiveModel } from '../computer-use/workflowContinuation.ts';
import type { WorkflowStageAggregation } from '../computer-use/workflowOutcomeAggregation.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import type { TaskExecutionPhase, TaskRecord, TaskRunRecord } from './taskInterfaces.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { ReasoningEffort } from '../../shared/providers/streamers.ts';
import { planToolRouting } from '../tools/universalToolRouter.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { registerActiveRun, scheduleIdleReset, touchActiveRun, unregisterActiveRun } from '../../shared/event-hub/activityWatchdog.ts';
import { hasConfiguredModel } from '../agents/agentRegistry.ts';
import { canAgentDelegate } from '../../shared/security/memoryPermissions.ts';
import { dispatchDelegations } from '../agents/delegationDispatcher.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../agents/delegationParser.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { evaluateGoalsForPlan } from '../proactive/goalEngine.ts';
import { evaluatePlanStatus, recoverFailedChildTask } from '../orchestrator/orchestrationEngine.ts';
import { emitTaskFailure, persistProviderAttempt, persistProviderFallback, persistTaskToolEvent, redactObservabilityText } from './taskObservability.ts';
import { attemptSingleToolArgRepair } from './taskToolRepair.ts';
import { prepareTaskMessages } from './taskWorkerContext.ts';
import { updateBackgroundChatMessage } from './taskWorkerMessages.ts';
import { handleTaskCompletedOutcome, handleTaskErrorOutcome, handleTaskTruncatedOutcome } from './taskWorkerOutcome.ts';
import { recordWorkflowStepCheckpoint } from './taskWorkflowCheckpoints.ts';

export interface ActiveTaskHandle { agentId: string; controller: AbortController }
export interface TaskWorkerExecutionContext { activeTasks: Map<string, ActiveTaskHandle>; workerId: string; leaseMs: number; heartbeatMs: number }

function normalizeEffort(raw: unknown): ReasoningEffort | undefined {
  return raw === 'low' || raw === 'medium' || raw === 'high' ? raw : undefined;
}

export async function runSingleTask(task: TaskRecord, run: TaskRunRecord, context: TaskWorkerExecutionContext): Promise<void> {
  const { activeTasks, workerId, leaseMs, heartbeatMs } = context;
  const db = getDatabase();
  const taskRepo = new SqliteTaskRepository(db);
  const agentRepo = new SqliteAgentRepository(db);
  const msgRepo = new SqliteAgentMessageRepository(db);
  const controller = new AbortController();
  activeTasks.set(task.id, { agentId: task.agentId, controller });
  let terminalEmitted = false;
  let output = '';
  let providerId: ProviderId | undefined;
  let modelId: string | undefined;
  let lastToolName: string | undefined;
  let providerErrorCategory: string | undefined;
  let computerStageSummary: WorkflowStageAggregation | undefined;

  const heartbeat = setInterval(() => {
    try {
      taskRepo.renewLease(task.id, workerId, leaseMs);
      if (output) taskRepo.updateRunOutput(run.id, stripComputerToolTags(output));
    } catch { /* Best-effort heartbeat */ }
  }, heartbeatMs);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  registerActiveRun(run.id, task.agentId, () => controller.abort());
  emitTaskEvent({ type: 'task.started', task, run });
  taskRepo.setPhase(task.id, 'RUNNING');
  emitTaskEvent({ type: 'agent.started', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'THINKING', step: 'Preparing request' });
  emitTaskEvent({ type: 'agent.thinking', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'THINKING', step: 'Reasoning' });

  try {
    const agent = agentRepo.getById(task.agentId);
    if (!agent) {
      const failed = taskRepo.failRun(task.id, run.id, 'Agent no longer exists.', false, 5000, output);
      if (failed) {
        terminalEmitted = true;
        emitTaskFailure({ task: failed, runId: run.id, error: 'Agent no longer exists.', failingPhase: task.phase });
        emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED' });
      }
      return;
    }

    if (!hasConfiguredModel(agent)) {
      const noModelMsg = `No primary or fallback model configured for agent "${agent.name}".`;
      const updated = taskRepo.failRun(task.id, run.id, noModelMsg, false, 5000, output);
      if (updated) {
        terminalEmitted = true;
        emitTaskFailure({ task: updated, runId: run.id, error: noModelMsg, failingPhase: task.phase });
        emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED' });
        if (updated.planId && updated.parentTaskId && !killSwitch.isStopped()) {
          recoverFailedChildTask(db, updated.id);
          evaluatePlanStatus(db, updated.planId);
          evaluateGoalsForPlan(db, updated.planId);
        }
      }
      return;
    }

    const preRoutingPlan = planToolRouting({ text: task.prompt, agent });
    let errorMsg: string | null = null;
    if (agentHasAnyComputerPermission(agent) && preRoutingPlan.requiresComputerUse) {
      const deskReady = await ensureDeskMcpReadyForGuiTask({ signal: controller.signal });
      if (!deskReady.ready) {
        if (deskReady.code === 'CANCELLED') {
          controller.abort();
          terminalEmitted = true;
          updateBackgroundChatMessage(db, taskRepo.getById(task.id) ?? task, { content: '_(zadanie anulowane)_', status: 'aborted', error: true });
          return;
        }
        errorMsg = deskReady.reason;
        terminalEmitted = handleTaskErrorOutcome({ db, taskRepo, task, run, agent, errorMsg, safeOutput: '' });
        return;
      }
    }

    const { messages, routingPlan, presentationRequirements } = prepareTaskMessages({ db, agent, task, taskRepo, agentRepo, msgRepo, routingPlan: preRoutingPlan });

    let workingEmitted = false;
    let truncated = false;
    let finishReason: string | undefined;

    const recoveryBudget = { used: 0, max: 2 };
    const isDocOrLearningReq = isDocumentRequest(task.prompt) || /\b(?:quiz|test|pytani[ae]|fiszk[ia]|flashcards?|deck|tali[ae])\b/i.test(task.prompt);
    const routeConfig: Omit<RouteRequest, 'messages'> = {
      botId: agent.id,
      botName: agent.name,
      mode: agent.aiConfig.mode,
      primary: agent.aiConfig.primary,
      fallbacks: agent.aiConfig.fallbacks,
      freePoolIds: agent.aiConfig.freePoolIds,
      useOpenRouterFreeAuto: agent.aiConfig.useOpenRouterFreeAuto,
      params: {
        ...agent.aiConfig.params,
        maxTokens: presentationRequirements?.requestedSlideCount && presentationRequirements.requestedSlideCount >= 20
          ? Math.max(agent.aiConfig.params.maxTokens, 32768)
          : isDocOrLearningReq
            ? Math.max(agent.aiConfig.params.maxTokens, 16384)
            : agent.aiConfig.params.maxTokens,
        effort: normalizeEffort((agent.aiConfig as { effort?: unknown }).effort),
      },
      recoveryBudget,
    };
    const executedDelegationKeys = new Set<string>();
    const runTaskDelegations = async (tags: ParsedDelegateTag[]) =>
      dispatchDelegations({
        db, fromBot: agent, tags, parentContext: task.prompt, parentTaskId: task.id,
        depth: 0, visitedChain: [agent.id], executedKeys: executedDelegationKeys, signal: controller.signal,
      });

    const usageRepo = new SqliteUsageRepository(db);
    await routeChatStream(
      { ...routeConfig, messages, taskId: task.id, executionId: run.id },
      (event) => {
        touchActiveRun(run.id);
        if (event.type === 'phase') {
          const phase = event.phase as TaskExecutionPhase;
          taskRepo.setPhase(task.id, phase);
          emitTaskEvent({ type: 'task.phase', taskId: task.id, agentId: task.agentId, runId: run.id, phase });
        } else if (event.type === 'provider_attempt') {
          providerErrorCategory = persistProviderAttempt({ taskId: task.id, agentId: task.agentId, runId: run.id, ...event });
        } else if (event.type === 'fallback') {
          persistProviderFallback({ taskId: task.id, agentId: task.agentId, runId: run.id, ...event });
        } else if (event.type === 'meta') { providerId = event.provider; modelId = event.modelId; }
        else if (event.type === 'delta') {
          if (!workingEmitted) {
            workingEmitted = true;
            emitTaskEvent({ type: 'agent.working', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'WORKING', step: 'Generating response', provider: providerId, modelId });
            emitTaskEvent({ type: 'task.progress', taskId: task.id, agentId: task.agentId, runId: run.id, phase: 'RUNNING', summary: 'Model is generating a response.' });
          }
          output = event.replace ? event.text : output + event.text;
        } else if (event.type === 'done') {
          truncated = Boolean(event.truncated);
          finishReason = event.finishReason;
          if (event.usage && (providerId || routeConfig.primary?.provider)) {
            usageRepo.recordUsage({ provider: providerId ?? routeConfig.primary!.provider, model: modelId ?? routeConfig.primary?.modelId ?? 'unknown', agentId: agent.id, taskId: task.id, planId: task.planId, usage: event.usage });
          }
        } else if (event.type === 'error') { errorMsg = event.message; }
      },
      controller.signal,
    );

    const discovery = !errorMsg && output.trim().length > 0
      ? await parseComputerToolCallsWithDiscovery(output, controller.signal)
      : { availableTools: computerUseService.listTools(), knownTools: new Set(computerUseService.listTools().map((tool) => tool.name)), parsed: { calls: [], errors: [], hasToolSyntax: false } };
    const knownTools = discovery.knownTools;
    let parsedTools = discovery.parsed;
    if (!errorMsg && !truncated && !controller.signal.aborted && !killSwitch.isStopped() && parsedTools.calls.length === 0 && !parsedTools.hasToolSyntax) {
      const reqCheck = taskRequiresToolExecution({ agent, explicitComputerUse: parseComputerUseCommand(task.prompt).invoked, routingPlan });
      if (reqCheck.required) {
        const cont = await continueProseOnlyWorkflow({ routeConfig, messages, initialRawText: output, requiredTools: reqCheck.requiredTools, knownTools, activeProvider: providerId, activeModelId: modelId, signal: controller.signal });
        providerId = cont.activeProvider;
        modelId = cont.activeModelId;
        if (cont.status === 'tool_calls' || cont.status === 'invalid_tool_args') { output = cont.rawText; parsedTools = cont.parsed; }
        else if (cont.status === 'stopped') { controller.abort(); }
        else { errorMsg = cont.reason; }
      }
    }
    if (!errorMsg && !controller.signal.aborted && !killSwitch.isStopped() && parsedTools.errors.length && parsedTools.hasToolSyntax) {
      const repair = await attemptSingleToolArgRepair({
        routeConfig, messages, rawOutput: output, parsed: parsedTools, availableTools: discovery.availableTools, knownTools,
        providerId, modelId, signal: controller.signal,
        onFallback: (fb) => persistProviderFallback({ taskId: task.id, agentId: task.agentId, runId: run.id, ...fb }),
      });
      providerId = repair.providerId;
      modelId = repair.modelId;
      if (repair.repaired) { output = repair.output; parsedTools = repair.parsed; }
      else if (repair.errorMessage) { errorMsg = repair.errorMessage; }
      else { parsedTools = repair.parsed; }
    }
    if (!errorMsg && parsedTools.errors.length) {
      const stage = parsedTools.errorStage ? ` [${parsedTools.errorStage}]` : '';
      errorMsg = `INVALID_TOOL_ARGUMENTS${stage}: Computer Use call rejected: ${parsedTools.errors[0]}`;
    } else if (!errorMsg && parsedTools.calls.length && !agentHasAnyComputerPermission(agent)) errorMsg = 'Computer Use call rejected: the bot has no Computer Use permission.';

    if (!controller.signal.aborted && !killSwitch.isStopped() && !errorMsg && agentHasAnyComputerPermission(agent) && parsedTools.calls.length > 0) {
      taskRepo.setPhase(task.id, 'WAITING_FOR_TOOL');
      emitTaskEvent({ type: 'task.phase', taskId: task.id, agentId: task.agentId, runId: run.id, phase: 'WAITING_FOR_TOOL' });
      const computerResult = await runComputerUseLoop({
        agent, taskId: task.id, routeConfig: withActiveModel(routeConfig, providerId, modelId),
        baseMessages: messages, initialAssistantText: output, usedProvider: providerId, usedModelId: modelId,
        guiOnly: routingPlan.guiOnly, presentationRequirements,
        onDelegate: canAgentDelegate(agent) ? runTaskDelegations : undefined,
        emit: (event) => {
          touchActiveRun(run.id);
          if (event.type === 'delta') output = event.replace ? event.text : output + event.text;
          else if (event.type === 'error') errorMsg = event.message;
          else if (event.type === 'fallback') persistProviderFallback({ taskId: task.id, agentId: task.agentId, runId: run.id, ...event });
        },
        taskRunId: run.id,
        executionId: run.id,
        onToolEvent: (toolEvent) => {
          if (toolEvent.status === 'started') {
            lastToolName = toolEvent.toolName;
            recordWorkflowStepCheckpoint(db, task.id, { stepKey: toolEvent.toolName, status: 'running', summary: toolEvent.summary });
          } else if (toolEvent.status === 'completed') {
            lastToolName = undefined;
            recordWorkflowStepCheckpoint(db, task.id, { stepKey: toolEvent.toolName, status: 'completed', summary: toolEvent.summary });
          } else {
            recordWorkflowStepCheckpoint(db, task.id, { stepKey: toolEvent.toolName, status: 'failed', summary: toolEvent.safeErrorMessage });
          }
          persistTaskToolEvent({ taskId: task.id, agentId: task.agentId, runId: run.id, ...toolEvent });
        },
        emitToolStep: () => { /* detailed action records remain in computer_use_logs */ },
        beforeToolDispatch: (_toolName, meta) => {
          if (meta?.mutating !== false) taskRepo.markToolDispatchStarted(task.id);
          emitTaskEvent({ type: 'task.phase', taskId: task.id, agentId: task.agentId, runId: run.id, phase: 'WAITING_FOR_TOOL' });
        },
        signal: controller.signal,
      });
      if (computerResult.outcome === 'PARTIALLY_COMPLETED') {
        computerStageSummary = computerResult.stageSummary;
        const partialNote = computerStageSummary?.summaryNote;
        if (partialNote && !output.includes(partialNote)) output = output.trim() ? `${output}\n\n${partialNote}` : partialNote;
      } else if (computerResult.outcome !== 'COMPLETED') {
        errorMsg = computerResult.failureReason ?? `Computer Use workflow ${computerResult.outcome.toLowerCase()}.`;
      }
    }

    const remainingDelegates = canAgentDelegate(agent) && !controller.signal.aborted && !killSwitch.isStopped()
      ? parseDelegateTags(output).filter((t) => !executedDelegationKeys.has(t.dedupeKey))
      : [];
    if (remainingDelegates.length > 0) {
      const batch = await runTaskDelegations(remainingDelegates);
      output = stripDelegateTags(output);
      if (batch.allFailed) errorMsg = batch.statusNote ?? 'All delegated agent calls failed.';
      else if (batch.records.length > 0) {
        output = [output, batch.summaryContext, batch.statusNote].filter(Boolean).join('\n\n');
        if (batch.partialFailure) {
          computerStageSummary = computerStageSummary ?? {
            outcome: 'PARTIALLY_COMPLETED', verified: false, artifactVerified: false, verifiedArtifacts: [],
            succeededStages: [], failedStages: [], incompleteReasons: [batch.statusNote ?? 'Partial delegation failure.'], summaryNote: batch.statusNote,
          };
        }
      }
    }

    const safeOutput = redactObservabilityText(stripComputerToolTags(output), 12000);
    const current = taskRepo.getById(task.id);
    if (current?.status === 'cancelled' || controller.signal.aborted) {
      terminalEmitted = true;
      if (output) taskRepo.updateRunOutput(run.id, safeOutput);
      updateBackgroundChatMessage(db, taskRepo.getById(task.id) ?? task, { content: '_(zadanie anulowane)_', status: 'aborted', error: true });
      return;
    }

    if (!errorMsg && !truncated && !safeOutput.trim()) {
      errorMsg = `NO_RESULT: Agent "${agent.name}" finished without returning any usable output.`;
    }

    if (errorMsg) {
      terminalEmitted = handleTaskErrorOutcome({ db, taskRepo, task, run, agent, errorMsg, safeOutput, providerId, modelId, lastToolName, providerErrorCategory });
      return;
    }
    if (truncated) {
      terminalEmitted = handleTaskTruncatedOutcome({ taskRepo, task, run, finishReason, outputLength: output.length, safeOutput, providerId, modelId, lastToolName });
      return;
    }
    terminalEmitted = handleTaskCompletedOutcome({ db, taskRepo, msgRepo, task, run, agent, safeOutput, providerId, modelId, computerStageSummary });
  } catch (err) {
    const current = taskRepo.getById(task.id);
    if (current?.status === 'cancelled' || controller.signal.aborted) {
      terminalEmitted = true;
      if (output) taskRepo.updateRunOutput(run.id, stripComputerToolTags(output));
      updateBackgroundChatMessage(db, taskRepo.getById(task.id) ?? task, { content: '_(zadanie anulowane)_', status: 'aborted', error: true });
      return;
    }
    const msg = redactObservabilityText(err instanceof Error ? err.message : 'Worker execution failed.');
    const currentTask = taskRepo.getById(task.id);
    const failingPhase = currentTask?.phase;
    const updated = taskRepo.failRun(task.id, run.id, msg, !Boolean(currentTask?.payload.toolDispatchStarted), 5000, redactObservabilityText(stripComputerToolTags(output), 12000), providerId, modelId);
    if (updated) {
      updateBackgroundChatMessage(db, updated, { content: msg, status: 'error', error: true });
      terminalEmitted = true;
      emitTaskFailure({ task: updated, runId: run.id, error: msg, provider: providerId, modelId, failingPhase, failingTool: lastToolName, errorCategory: providerErrorCategory });
      emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED' });
      if (updated.status === 'failed' && updated.planId && updated.parentTaskId && !killSwitch.isStopped()) {
        recoverFailedChildTask(db, updated.id);
        evaluatePlanStatus(db, updated.planId);
        evaluateGoalsForPlan(db, updated.planId);
      }
    }
  } finally {
    clearInterval(heartbeat);
    unregisterActiveRun(run.id);
    activeTasks.delete(task.id);
    if (!terminalEmitted) {
      try { emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED' }); } catch { /* ignore */ }
    }
    scheduleIdleReset(task.agentId);
  }
}


