import {
  buildComputerUsePromptBlock,
  runComputerUseLoop,
} from '../computer-use/computerUseLoop.ts';
import { stripComputerToolTags } from '../computer-use/computerUseToolCalls.ts';
import { repairCompleteMissingComputerToolClose } from '../computer-use/computerUseTagRepair.ts';
import { parseComputerToolCallsWithDiscovery } from '../computer-use/computerUseToolDiscovery.ts';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../memory/sqliteMemoryRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { hasConfiguredModel, matchAgentsForTask } from '../agents/agentRegistry.ts';
import { classifyFailureOutcome, type DelegationOutcome } from '../orchestrator/orchestrationEngine.ts';
import {
  registerActiveRun,
  scheduleIdleReset,
  touchActiveRun,
  unregisterActiveRun,
} from '../../shared/event-hub/activityWatchdog.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
export { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from './delegationParser.ts';

export const MAX_DELEGATION_DEPTH = 3;
export const DEFAULT_DELEGATION_TIMEOUT_MS = 90_000;

export interface DelegationRecord {
  id: string;
  fromBotId: string;
  fromBotName: string;
  targetBotId: string;
  targetBotName: string;
  task: string;
  status: 'working' | 'done' | 'error';
  outcome?: DelegationOutcome;
  result?: string;
  error?: string;
  depth: number;
  fallbackFrom?: string;
  durationMs?: number;
}

export function buildOrchestratorPrompt(agent: AgentRecord, allAgents: AgentRecord[]): string | null {
  const parts: string[] = [];
  const peers = allAgents.filter((a) => a.id !== agent.id);
  if ((agent.role === 'orchestrator' || agent.role === 'system_orchestrator') && peers.length > 0) {
    const roster = peers
      .map((p) => `- \`${p.id}\` (${p.name}) — ${p.category}${p.description ? `: ${p.description.slice(0, 90)}` : ''}`)
      .join('\n');
    parts.push(
      `## ORCHESTRATOR ROLE\nYou are the primary Orchestrator (${agent.name}). You may delegate up to 4 independent subtasks to specialist bots in one response using self-closing XML tags ONLY:\n<delegate to="<botId>" task="<clear subtask>" />\n\nSTRICT RULES:\n- NEVER write a closing \`</delegate>\` tag.\n- NEVER leak internal thinking (e.g. "Wait, I can't...") into your response.\n- If web search results or tool outputs are ALREADY attached to the user prompt, use them directly instead of re-delegating the same search.\n\nAvailable specialist bots:\n${roster}\n\nAfter delegated bots finish, their outputs will be returned to you so you can synthesize a cohesive final report.`,
    );
  }
  if (agent.proactive !== false) {
    const peerHint = peers.length > 0
      ? ` You may optionally include \`| target:<botId>\` (e.g. \`[Proactive suggestion: Wyślij kod do testów QA | target:${peers[0].id}]\`).`
      : '';
    parts.push(
      `## PROACTIVE COLLABORATION\nIf you spot an important risk, follow-up test, or natural next step, end your message with a concise tag:\n[Proactive suggestion: <short Polish action>]${peerHint}`,
    );
  }
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function resolveTargetAgent(agentRepo: SqliteAgentRepository, identifier: string): AgentRecord | null {
  const byId = agentRepo.getById(identifier);
  if (byId) return byId;
  const lower = identifier.trim().toLowerCase();
  return agentRepo.list().find((a) => a.name.toLowerCase() === lower || a.id.toLowerCase() === lower) ?? null;
}

function emitDelegationEvent(
  type: 'delegation.requested' | 'delegation.dispatched' | 'delegation.started' | 'delegation.completed' | 'delegation.failed',
  base: { delegationId: string; fromAgentId: string; targetAgentId: string; taskSummary: string; taskId?: string; runId?: string },
  extra?: { outcome?: string; error?: string; durationMs?: number; attempt?: number },
): void {
  try {
    emitTaskEvent({
      type,
      delegationId: base.delegationId,
      fromAgentId: base.fromAgentId,
      targetAgentId: base.targetAgentId,
      agentId: base.targetAgentId,
      taskId: base.taskId,
      runId: base.runId,
      taskSummary: base.taskSummary.slice(0, 240),
      ...extra,
    });
  } catch { /* Never let event logging break delegation */ }
}

export async function delegateToBot(opts: {
  db: DatabaseSync;
  fromBot: AgentRecord;
  targetIdentifier: string;
  task: string;
  parentContext?: string;
  parentTaskId?: string;
  depth?: number;
  visitedChain?: string[];
  timeoutMs?: number;
  onUpdate?: (record: DelegationRecord) => void;
  signal?: AbortSignal;
}): Promise<DelegationRecord> {
  const depth = opts.depth ?? 0;
  const visitedChain = opts.visitedChain ?? [opts.fromBot.id];
  const agentRepo = new SqliteAgentRepository(opts.db);
  const msgRepo = new SqliteMessageRepository(opts.db);
  const id = `del-${randomUUID()}`;
  const runId = `run-${id}`;
  const startedAt = Date.now();
  const baseEvent = { delegationId: id, fromAgentId: opts.fromBot.id, targetAgentId: opts.targetIdentifier, taskSummary: opts.task, taskId: opts.parentTaskId, runId };

  emitDelegationEvent('delegation.requested', baseEvent);

  const failEarly = (targetBotId: string, targetBotName: string, outcome: DelegationOutcome, error: string): DelegationRecord => {
    const durationMs = Date.now() - startedAt;
    const failed: DelegationRecord = { id, fromBotId: opts.fromBot.id, fromBotName: opts.fromBot.name, targetBotId, targetBotName, task: opts.task, status: 'error', outcome, error, depth, durationMs };
    opts.onUpdate?.(failed);
    emitDelegationEvent('delegation.failed', { ...baseEvent, targetAgentId: targetBotId }, { outcome, error, durationMs });
    return failed;
  };

  if (killSwitch.isStopped()) return failEarly(opts.targetIdentifier, opts.targetIdentifier, 'CANCELLED', 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.');
  if (opts.signal?.aborted) return failEarly(opts.targetIdentifier, opts.targetIdentifier, 'CANCELLED', 'Delegation cancelled before dispatch.');

  let targetBot = resolveTargetAgent(agentRepo, opts.targetIdentifier);
  let fallbackFrom: string | undefined;

  if (!targetBot || targetBot.status === 'Paused' || !hasConfiguredModel(targetBot)) {
    const missingReason = !targetBot
      ? `Nie znaleziono bota "${opts.targetIdentifier}".`
      : targetBot.status === 'Paused'
        ? `Bot "${targetBot.name}" jest wstrzymany (Paused).`
        : `Bot "${targetBot.name}" nie ma skonfigurowanego modelu podstawowego ani fallback.`;
    const alt = matchAgentsForTask(opts.db, {
      taskDescription: opts.task,
      excludeAgentIds: [opts.fromBot.id, ...(targetBot ? [targetBot.id] : []), ...visitedChain],
      minScore: 0,
      requireConfiguredModel: true,
    })[0];
    if (alt) {
      fallbackFrom = `${targetBot?.id ?? opts.targetIdentifier} (${missingReason})`;
      targetBot = agentRepo.getById(alt.entry.id);
    }
    if (!targetBot) return failEarly(opts.targetIdentifier, opts.targetIdentifier, 'BLOCKED', missingReason);
  }

  if (depth >= MAX_DELEGATION_DEPTH) return failEarly(targetBot.id, targetBot.name, 'FAILED', `Osiągnięto limit głębokości delegacji (${MAX_DELEGATION_DEPTH}).`);
  if (targetBot.id === opts.fromBot.id || visitedChain.includes(targetBot.id)) {
    return failEarly(targetBot.id, targetBot.name, 'FAILED', `Wykryto cykl delegacji (${visitedChain.join(' → ')} → ${targetBot.id}).`);
  }

  const eventMeta = { ...baseEvent, targetAgentId: targetBot.id };
  const record: DelegationRecord = { id, fromBotId: opts.fromBot.id, fromBotName: opts.fromBot.name, targetBotId: targetBot.id, targetBotName: targetBot.name, task: opts.task, status: 'working', depth };
  opts.onUpdate?.(record);
  emitDelegationEvent('delegation.dispatched', eventMeta);

  const targetModelId = targetBot.aiConfig.primary?.modelId?.trim() || 'default';
  const targetChatKey = `${targetBot.id}::${targetModelId}`;
  const fullTaskContent = opts.parentContext ? `${opts.task}\n\n---\n${opts.parentContext}` : opts.task;

  msgRepo.append({
    id: `u-${id}`,
    agentId: targetBot.id,
    chatKey: targetChatKey,
    role: 'user',
    content: `**Zlecono przez: ${opts.fromBot.name}**\n\n${fullTaskContent}`,
    status: 'completed',
    createdAt: new Date().toISOString(),
  });

  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', forwardAbort, { once: true });
  const timeoutMs = Math.max(100, opts.timeoutMs ?? DEFAULT_DELEGATION_TIMEOUT_MS);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  let settled = false;

  registerActiveRun(runId, targetBot.id, () => controller.abort());
  emitDelegationEvent('delegation.started', eventMeta, { attempt: 1 });
  emitTaskEvent({ type: 'agent.working', agentId: targetBot.id, runId, state: 'WORKING', step: `Delegated from ${opts.fromBot.name}` });

  const execute = async (): Promise<DelegationRecord> => {
    let output = '';
    let errorMsg: string | undefined;
    let usedProvider = targetBot.aiConfig.primary?.provider;
    let usedModel = targetBot.aiConfig.primary?.modelId;
    const maxTokens = Math.max(targetBot.aiConfig.params.maxTokens || 8192, 8192);
    const routeParams = { temperature: Math.min(targetBot.aiConfig.params.temperature, 0.4), maxTokens };

    const memoryBlock = new SqliteMemoryRepository(opts.db).buildPromptBlock();
    const computerBlock = buildComputerUsePromptBlock(targetBot);
    const sysParts = [targetBot.instructions?.trim(), memoryBlock, computerBlock].filter((s): s is string => Boolean(s));
    const messages: RouteRequest['messages'] = [];
    if (sysParts.length > 0) messages.push({ role: 'system', content: sysParts.join('\n\n') });
    messages.push({ role: 'user', content: fullTaskContent });

    const routeConfig: Omit<RouteRequest, 'messages'> = {
      botId: targetBot.id,
      botName: targetBot.name,
      mode: targetBot.aiConfig.mode,
      primary: targetBot.aiConfig.primary,
      fallbacks: targetBot.aiConfig.fallbacks,
      freePoolIds: targetBot.aiConfig.freePoolIds,
      useOpenRouterFreeAuto: targetBot.aiConfig.useOpenRouterFreeAuto,
      params: routeParams,
    };

    await routeChatStream({ ...routeConfig, messages, taskId: id }, (ev) => {
      if (settled) return;
      touchActiveRun(runId);
      if (ev.type === 'meta') { usedProvider = ev.provider; usedModel = ev.modelId; }
      else if (ev.type === 'delta') output = ev.replace ? ev.text : output + ev.text;
      else if (ev.type === 'error') errorMsg = ev.message;
    }, controller.signal);

    if (settled) return record;
    const discovery = await parseComputerToolCallsWithDiscovery(output, controller.signal);
    const completed = repairCompleteMissingComputerToolClose(output, discovery.parsed, discovery.knownTools);
    const computerCalls = completed ? completed.parsed : discovery.parsed;
    if (completed) output = completed.text;
    if (computerCalls.errors.length) errorMsg = `Computer Use call rejected: ${computerCalls.errors[0]}`;
    if (!errorMsg && computerCalls.calls.length > 0) {
      const computerResult = await runComputerUseLoop({
        agent: targetBot, routeConfig, baseMessages: messages, initialAssistantText: output,
        usedProvider, usedModelId: usedModel,
        emit: (ev) => {
          if (settled) return;
          touchActiveRun(runId);
          if (ev.type === 'meta') { usedProvider = ev.provider; usedModel = ev.modelId; }
          else if (ev.type === 'delta') output = ev.replace ? ev.text : output + ev.text;
          else if (ev.type === 'error') errorMsg = ev.message;
        },
        emitToolStep: () => {},
        signal: controller.signal,
      });
      if (computerResult.outcome === 'PARTIALLY_COMPLETED') {
        const partialNote = computerResult.stageSummary?.summaryNote;
        if (partialNote && !output.includes(partialNote)) output = output.trim() ? `${output}\n\n${partialNote}` : partialNote;
      } else if (computerResult.outcome !== 'COMPLETED') {
        errorMsg = computerResult.failureReason ?? `Delegated Computer Use workflow ${computerResult.outcome.toLowerCase()}.`;
      }
    }

    const durationMs = Date.now() - startedAt;
    const userOutput = stripComputerToolTags(output).trim();
    const effectiveError = killSwitch.isStopped()
      ? 'CANCELLED: Emergency Stop activated during delegation.'
      : timedOut
        ? `TIMEOUT: Delegated agent "${targetBot.name}" exceeded ${timeoutMs}ms.`
        : opts.signal?.aborted
          ? 'CANCELLED: Delegation aborted by caller.'
          : errorMsg || (!userOutput ? 'NO_RESULT: Agent completed without returning useful output.' : undefined);
    const outcome: DelegationOutcome = effectiveError ? classifyFailureOutcome(effectiveError) : 'SUCCESS';
    const status = effectiveError ? 'error' : 'done';

    msgRepo.append({
      id: `a-${id}`, agentId: targetBot.id, chatKey: targetChatKey, role: 'assistant',
      content: effectiveError ?? userOutput, provider: usedProvider, modelId: usedModel,
      error: Boolean(effectiveError), status: effectiveError ? 'error' : 'completed', createdAt: new Date().toISOString(),
    });
    try {
      new SqliteAgentMessageRepository(opts.db).sendMessage({
        fromAgentId: targetBot.id, toAgentId: opts.fromBot.id,
        messageType: effectiveError ? 'error' : 'result',
        content: (effectiveError ?? userOutput).slice(0, 5000), correlationId: id,
      });
    } catch { /* Best-effort peer message persistence */ }

    const finalRecord: DelegationRecord = { ...record, status, outcome, fallbackFrom, durationMs, result: effectiveError ? undefined : userOutput, error: effectiveError };
    emitDelegationEvent(effectiveError ? 'delegation.failed' : 'delegation.completed', eventMeta, { outcome, error: effectiveError, durationMs });
    emitTaskEvent({ type: effectiveError ? 'agent.failed' : 'agent.completed', agentId: targetBot.id, runId, state: effectiveError ? 'FAILED' : 'COMPLETED', provider: usedProvider, modelId: usedModel });
    return finalRecord;
  };

  try {
    const result = await execute();
    settled = true;
    opts.onUpdate?.(result);
    return result;
  } catch (err) {
    settled = true;
    const durationMs = Date.now() - startedAt;
    const message = timedOut
      ? `TIMEOUT: Delegated agent "${targetBot.name}" exceeded ${timeoutMs}ms.`
      : killSwitch.isStopped()
        ? 'CANCELLED: Emergency Stop activated during delegation.'
        : err instanceof Error ? err.message : 'Delegation failed.';
    const outcome = classifyFailureOutcome(message);
    const finalRecord: DelegationRecord = { ...record, status: 'error', outcome, fallbackFrom, error: message, durationMs };
    opts.onUpdate?.(finalRecord);
    emitDelegationEvent('delegation.failed', eventMeta, { outcome, error: message, durationMs });
    emitTaskEvent({ type: 'agent.failed', agentId: targetBot.id, runId, state: 'FAILED' });
    return finalRecord;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', forwardAbort);
    unregisterActiveRun(runId);
    scheduleIdleReset(targetBot.id);
  }
}
