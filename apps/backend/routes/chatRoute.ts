import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { checkRepetitionGuard } from '../../../shared/providers/repetitionGuard.ts';
import { SqliteUsageRepository } from '../../../shared/database/repositories/sqliteUsageRepo.ts';
import { canAgentDelegate } from '../../../shared/security/memoryPermissions.ts';
import { routeChatStream, type RouterEvent, type RouteRequest } from '../../../modules/router/router.ts';
import { registerActiveRun, scheduleIdleReset, touchActiveRun, unregisterActiveRun } from '../../../shared/event-hub/activityWatchdog.ts';
import { dispatchDelegations } from '../../../modules/agents/delegationDispatcher.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../../../modules/agents/delegationParser.ts';
import type { DelegationRecord } from '../../../modules/agents/botDelegation.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { runComputerUseLoop } from '../../../modules/computer-use/computerUseLoop.ts';
import { ComputerToolTagStreamFilter, parseComputerToolCallsDetailed } from '../../../modules/computer-use/computerUseToolCalls.ts';
import { parseComputerToolCallsWithDiscovery } from '../../../modules/computer-use/computerUseToolDiscovery.ts';
import { buildComputerToolRepairPrompt, logInvalidAttributeDiagnostic } from '../../../modules/computer-use/computerToolParseDiagnostics.ts';
import { logIncompleteTagDiagnostic, recoverIncompleteComputerTag } from '../../../modules/computer-use/incompleteTagRecovery.ts';
import { computerUseService } from '../../../modules/computer-use/computerUseService.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { formatVisualQaStatusNote } from '../../../modules/presentations/presentationRequirements.ts';
import { continueProseOnlyWorkflow, taskRequiresToolExecution, withActiveModel } from '../../../modules/computer-use/workflowContinuation.ts';
import { parseAttachmentsPayload, toAttachmentMetaList, type ToolStepPayload } from '../../../modules/tools/toolRunner.ts';
import type { ProviderId } from '../../../shared/contracts/types.ts';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { appendChatMessageCloudSafe, isAgentPersistedInCloud } from '../../../shared/database/cloud/pgChatPersist.ts';
import { loadChatContext } from './chatRouteContext.ts';
import { canPersistAssistantMessage } from './chatRouteHelpers.ts';
import { createRouteConfig, prepareChatMessages } from './chatRoutePrompt.ts';
import { tryHandleSlashSkill } from './chatRouteSkills.ts';
import { maybeAutoCompactForChat } from './chatRouteCompaction.ts';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

export async function handleChat(_req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>): Promise<void> {
  const botId = typeof body.botId === 'string' ? body.botId : 'unknown';
  const botName = typeof body.botName === 'string' ? body.botName : 'Bot';
  const rawMessages = Array.isArray(body.messages) ? (body.messages as RouteRequest['messages']) : [];
  if (rawMessages.length === 0) { sendJson(res, 400, { error: 'Messages array is required.' }); return; }

  const primary = (body.primary as RouteRequest['primary']) ?? null;
  const chatKey = typeof body.chatKey === 'string' && body.chatKey.trim()
    ? body.chatKey.trim()
    : `${botId}::${primary?.modelId?.trim() || 'default'}`;
  const attachments = parseAttachmentsPayload(body.attachments);
  const attachmentMeta = toAttachmentMetaList(attachments);

  const db = getDatabase();
  const usePg = isCloudPostgresActive();
  const isTemporary = body.temporary === true;
  const context = loadChatContext(db, botId, rawMessages);
  const { agent, persistAgent: rawPersistAgent, msgRepo, lastUser, lastUserText, memoryBlock, privateMemBlock, peerInboxBlock, registryBlock, orchBlock } = context;
  const persistAgent = !isTemporary && (usePg ? await isAgentPersistedInCloud(botId) : rawPersistAgent);
  const userMessageId = typeof body.userMessageId === 'string' && body.userMessageId.trim() ? body.userMessageId.trim() : `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const assistantMessageId = typeof body.assistantMessageId === 'string' && body.assistantMessageId.trim() ? body.assistantMessageId.trim() : `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (persistAgent && lastUser) {
    const userPayload = { id: userMessageId, agentId: botId, chatKey, role: 'user' as const, content: lastUser.content, attachments: attachmentMeta.length ? attachmentMeta : undefined, status: 'completed' as const };
    if (usePg) await appendChatMessageCloudSafe(userPayload);
    else msgRepo.append({ ...userPayload, createdAt: new Date().toISOString() });
  }

  let accText = '';
  let rawAssistantText = '';
  let accProvider: ProviderId | undefined;
  let accModelId: string | undefined;
  let accFallback: string | undefined;
  let accFinishReason: string | undefined;
  let accRawFinishReason: string | undefined;
  let providerRecoveryAttempts = 0;
  let accError = false;
  let accErrorReason: string | undefined;
  let accAborted = false;
  let accAwaitingUser = false;
  let finalized = false;
  let activityClosed = false;
  let loopHalted = false;

  const streamController = new AbortController();
  const toolTagFilter = new ComputerToolTagStreamFilter();
  registerActiveRun(assistantMessageId, botId, () => streamController.abort());

  const closeActivity = (nextState: 'COMPLETED' | 'FAILED' | 'WAITING') => {
    unregisterActiveRun(assistantMessageId);
    if (activityClosed || !botId || botId === 'unknown' || isTemporary) return;
    activityClosed = true;
    try {
      emitTaskEvent(nextState === 'COMPLETED'
        ? { type: 'agent.completed', agentId: botId, runId: assistantMessageId, state: 'COMPLETED', provider: accProvider, modelId: accModelId }
        : nextState === 'WAITING'
          ? { type: 'agent.waiting', agentId: botId, runId: assistantMessageId, state: 'WAITING', provider: accProvider, modelId: accModelId, step: 'Oczekuje na odpowiedź (konfiguracja artefaktu)' }
          : { type: 'agent.failed', agentId: botId, runId: assistantMessageId, state: 'FAILED', provider: accProvider, modelId: accModelId, step: (accErrorReason || (accError ? accText : '') || accFinishReason || 'Request failed').slice(0, 240) });
      if (nextState !== 'WAITING') scheduleIdleReset(botId);
    } catch { /* ignore */ }
  };

  if (botId && botId !== 'unknown' && !isTemporary) {
    emitTaskEvent({ type: 'agent.working', agentId: botId, runId: assistantMessageId, state: 'WORKING', step: 'Generating response' });
  }

  const startedAtMs = Date.now();
  let errorEmitted = false;
  let pendingDone: Extract<RouterEvent, { type: 'done' }> | null = null;

  const finalizeAssistant = (status: 'completed' | 'aborted' | 'error' | 'awaiting_user') => {
    if (!persistAgent || finalized) return;
    finalized = true;
    if (usePg) {
      void appendChatMessageCloudSafe({ id: assistantMessageId, agentId: botId, chatKey, role: 'assistant', content: accText, provider: accProvider, modelId: accModelId, fallbackNotice: accFallback, error: accError || status === 'error', status });
      return;
    }
    if (!canPersistAssistantMessage({ db, agentId: botId, chatKey, userMessageId, assistantMessageId, startedAtMs })) {
      return;
    }
    msgRepo.append({ id: assistantMessageId, agentId: botId, chatKey, role: 'assistant', content: accText, provider: accProvider, modelId: accModelId, fallbackNotice: accFallback, error: accError || status === 'error', status, createdAt: new Date().toISOString() });
  };

  if (typeof res.on === 'function') {
    res.on('close', () => {
      if (!res.writableEnded) { accAborted = true; streamController.abort(); finalizeAssistant('aborted'); closeActivity('FAILED'); }
    });
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();
  const keepAliveTimer = setInterval(() => {
    if (!res.writableEnded) {
      try { res.write(': ping\n\n'); } catch { /* ignore */ }
    }
  }, 20_000);
  keepAliveTimer.unref?.();

  const emitRaw = (payload: unknown) => { touchActiveRun(assistantMessageId); if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`); };
  const emitToolStep = (step: ToolStepPayload) => emitRaw({ type: 'tool_step', step });
  const emitDelegation = (delegation: DelegationRecord) => emitRaw({ type: 'delegation', delegation });
  const emitErrorOnce = (message: string, extra?: Record<string, unknown>) => {
    accError = true;
    if (!accErrorReason) accErrorReason = message;
    if (errorEmitted) return;
    errorEmitted = true;
    if (!res.writableEnded) res.write(`data: ${JSON.stringify({ type: 'error', message, ...(extra ?? {}) })}\n\n`);
  };

  const usageRepo = new SqliteUsageRepository(db);
  const emit = (event: RouterEvent) => {
    touchActiveRun(assistantMessageId);
    if (event.type === 'meta') { accProvider = event.provider; accModelId = event.modelId; }
    else if (event.type === 'fallback') { accFallback = `Fallback: ${event.fromModel} → ${event.toModel} (${event.reason})`; }
    else if (event.type === 'delta') { if (event.replace) accText = event.text; else accText += event.text; }
    else if (event.type === 'done') {
      accFinishReason = event.finishReason ?? event.rawFinishReason;
      accRawFinishReason = event.rawFinishReason;
      providerRecoveryAttempts = Math.max(providerRecoveryAttempts, event.recoveryAttempts ?? 0);
      if (event.usage && (accProvider || primary?.provider)) {
        usageRepo.recordUsage({ provider: accProvider ?? primary!.provider, model: accModelId ?? primary?.modelId ?? 'unknown', agentId: agent?.id, usage: event.usage });
      }
      pendingDone = event;
      return;
    } else if (event.type === 'error') {
      providerRecoveryAttempts = Math.max(providerRecoveryAttempts, event.recoveryAttempts ?? 0);
      emitErrorOnce(event.message);
      return;
    }
    if (!res.writableEnded && (event.type !== 'delta' || event.text || event.replace)) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const routeConfig = createRouteConfig(body, botId, botName, primary, agent);
  const guardedEmit = (event: RouterEvent) => {
    if (loopHalted && event.type === 'delta') return;
    if (event.type === 'delta') {
      if (event.replace) {
        toolTagFilter.reset();
        rawAssistantText = event.text;
        const visible = toolTagFilter.push(event.text) + toolTagFilter.finish().text;
        emit({ ...event, text: visible, replace: true });
        return;
      }
      rawAssistantText += event.text;
      const visibleText = toolTagFilter.push(event.text);
      const check = checkRepetitionGuard(accText + visibleText);
      if (check.hit) {
        loopHalted = true;
        const notice = check.notice ?? '\n\n[Przerwano: pętla powtórzeń modelu]';
        accText += notice;
        if (!res.writableEnded) res.write(`data: ${JSON.stringify({ type: 'delta', text: notice })}\n\n`);
        streamController.abort();
        return;
      }
      emit({ ...event, text: visibleText });
      return;
    }
    emit(event);
  };

  try {
    const skill = await tryHandleSlashSkill({ trimmedUser: lastUserText.trim(), db, botId, botName, chatKey, agent, primary, rawMessages, attachments, routeConfig, guardedEmit, emitToolStep, signal: streamController.signal });
    if (skill.handled) { accProvider = skill.provider ?? accProvider; accModelId = skill.modelId ?? accModelId; return; }

    const prepared = await prepareChatMessages({
      body, db, rawMessages, lastUserText, botName, agent, attachments, routeConfig,
      systemBlocks: [memoryBlock, privateMemBlock, peerInboxBlock, registryBlock, orchBlock],
      emitError: guardedEmit, emitToolStep, signal: streamController.signal,
    });
    if (!prepared) return;
    const { messages, systemMessages, routingPlan, explicitComputerUse, presentationRequirements, artifactIntent } = prepared;
    if (artifactIntent?.configRequired && !explicitComputerUse && !routingPlan.requiresPresentation && artifactIntent.format) {
      accAwaitingUser = true;
      const cfg = {
        topic: artifactIntent.topic,
        format: artifactIntent.format,
        ...(artifactIntent.language ? { language: artifactIntent.language } : {}),
        ...(artifactIntent.targetPages ? { targetPages: artifactIntent.targetPages } : {}),
        ...(artifactIntent.includeSources !== undefined ? { includeSources: artifactIntent.includeSources } : {}),
      };
      emitRaw({ type: 'artifact_config_required', config: cfg });
      const msgText = `Otwieram konfigurację artefaktu **${cfg.format.toUpperCase()}** dla tematu *„${cfg.topic}”*. Dostosuj ustawienia i kliknij **„Generuj”** (lub **„Anuluj”**).`;
      accText = msgText;
      emitRaw({ type: 'delta', text: msgText });
      pendingDone = {
        type: 'done',
        provider: primary?.provider ?? 'gemini',
        modelId: primary?.modelId ?? 'default',
        finishReason: 'stop',
        completionState: 'awaiting_user' as unknown as Extract<RouterEvent, { type: 'done' }>['completionState'],
      };
      return;
    }
    const executedDelegationKeys = new Set<string>();
    const parentContext = [
      `Oryginalne polecenie użytkownika:\n${lastUserText}`,
      messages.at(-1)?.content && messages.at(-1)!.content !== lastUserText
        ? `Dodatkowy kontekst / wyniki narzędzi:\n${messages.at(-1)!.content.slice(0, 3200)}`
        : '',
    ].filter(Boolean).join('\n\n');

    const runDelegationBatch = async (tags: ParsedDelegateTag[]) => {
      if (!agent || !canAgentDelegate(agent)) {
        return { records: [], succeeded: [], failed: [], allFailed: false, partialFailure: false, summaryContext: '' };
      }
      const cleanAcc = stripDelegateTags(accText);
      if (cleanAcc !== accText) {
        accText = cleanAcc;
        emitRaw({ type: 'delta', text: accText, replace: true });
      }
      return dispatchDelegations({
        db, fromBot: agent, tags, parentContext, parentTaskId: assistantMessageId,
        depth: 0, visitedChain: [agent.id], executedKeys: executedDelegationKeys,
        onUpdate: emitDelegation, signal: streamController.signal,
      });
    };
    const compaction = !isTemporary
      ? await maybeAutoCompactForChat({
          db,
          chatKey,
          agentId: botId,
          modelId: primary?.modelId ?? null,
          messages,
          emitCompaction: (payload) => emitRaw(payload),
          signal: streamController.signal,
        })
      : { messages, checkpoint: null, compactionResult: null };
    const effectiveMessages = compaction.messages;
    const recoveryBudget = { used: 0, max: 2 };
    routeConfig.recoveryBudget = recoveryBudget;
    await routeChatStream({ ...routeConfig, messages: effectiveMessages, taskId: assistantMessageId, executionId: `chat-${assistantMessageId}`, recoveryBudget }, guardedEmit, streamController.signal);
    providerRecoveryAttempts = recoveryBudget.used;

    if (!accError && !accAborted && !loopHalted && !rawAssistantText.trim() && !accText.trim()) {
      const emptyMsg = `Model "${accProvider && accModelId ? `${accProvider} / ${accModelId}` : 'selected model'}" returned an empty response (finishReason: ${accFinishReason ?? 'unknown'}, 0 chars). Switch to a more capable model or increase maxTokens.`;
      accErrorReason = emptyMsg;
      guardedEmit({ type: 'error', message: emptyMsg });
    }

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
    const remainingForTag = Math.max(0, 2 - providerRecoveryAttempts);
    if (!accError && !accAborted && !loopHalted && !killSwitch.isStopped() && !isMalformedFinish && rawAssistantText.trim().length > 0 && remainingForTag > 0 && computerCalls.errors.some((error) => error.includes('incomplete') || error.includes('missing its closing tag'))) {
      const repaired = await recoverIncompleteComputerTag({
        routeConfig, messages, rawText: rawAssistantText, parsed: computerCalls, knownTools,
        taskId: assistantMessageId, provider: accProvider, modelId: accModelId,
        finishReason: accFinishReason, rawFinishReason: accRawFinishReason, maxAttempts: remainingForTag, signal: streamController.signal,
      });
      providerRecoveryAttempts = recoveryBudget.used;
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
          signal: streamController.signal,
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
      }, streamController.signal);
      if (killSwitch.isStopped() || streamController.signal.aborted) break;
      const retried = parseComputerToolCallsDetailed(retryRaw, knownTools);
      logInvalidAttributeDiagnostic({ parsed: retried, taskId: assistantMessageId, executionId: `cu-tag-${assistantMessageId}`, provider: accProvider, modelId: accModelId, retryAttempt: totalRepairUsed + retryAttempt });
      if (retried.errors.length === 0 && retried.calls.length > 0) { rawAssistantText = retryRaw; computerCalls = retried; break; }
      computerCalls = retried.hasToolSyntax ? retried : computerCalls;
    }

    if (!accError && computerCalls.errors.length && computerCalls.hasToolSyntax) {
      const msg = `INVALID_TOOL_ARGUMENTS: Computer Use call rejected: ${computerCalls.errors[0]}${computerCalls.errorDetail ? ` (${computerCalls.errorDetail})` : ''}`;
      console.log('[chat-tool-rejected]', { provider: accProvider, modelId: accModelId, stage: 'tool_parse', outcome: 'INVALID_TOOL_ARGUMENTS', error: msg });
      emitErrorOnce(`${msg} No tool was executed.`);
    }
    if (!accError && computerCalls.calls.length > 0 && !agent) {
      const msg = 'Computer Use call rejected: no configured bot is available to authorize the tool.';
      console.log('[chat-tool-rejected]', { provider: accProvider, modelId: accModelId, stage: 'tool_auth', error: msg });
      emitErrorOnce(`${msg} No tool was executed.`);
    } else if (agent && !accError && !accAborted && computerCalls.calls.length > 0 && computerCalls.errors.length === 0) {
      const computerResult = await runComputerUseLoop({
        agent, routeConfig: withActiveModel(routeConfig, accProvider, accModelId),
        baseMessages: messages, initialAssistantText: rawAssistantText,
        usedProvider: accProvider, usedModelId: accModelId, guiOnly: routingPlan.guiOnly,
        presentationRequirements, onDelegate: agent && canAgentDelegate(agent) ? runDelegationBatch : undefined,
        emit: guardedEmit, emitToolStep, signal: streamController.signal,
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

    const delegateTags = agent && canAgentDelegate(agent) && !accAborted && !killSwitch.isStopped()
      ? parseDelegateTags(`${rawAssistantText}\n${accText}`).filter((t) => !executedDelegationKeys.has(t.dedupeKey))
      : [];
    if (agent && delegateTags.length > 0) {
      const batch = await runDelegationBatch(delegateTags);
      if (batch.records.length > 0) {
        if (batch.allFailed) {
          emitErrorOnce(batch.statusNote ?? 'Wszystkie delegacje zakończyły się błędem.');
        } else {
          if (accError && !batch.allFailed) { accError = false; accErrorReason = undefined; }
          const divider = accText.trim() ? '\n\n---\n\n' : '';
          if (divider) { accText += divider; emitRaw({ type: 'delta', text: divider }); }
          const partialInstruction = batch.partialFailure
            ? `\n\nIMPORTANT: ${batch.statusNote} Clearly report both the succeeded agent results and the failed agent(s); do NOT claim full success.`
            : '';
          await routeChatStream(
            { ...routeConfig, messages: [...systemMessages, { role: 'assistant', content: stripDelegateTags(accText) || 'Delegated subtasks to specialist bots.' }, { role: 'user', content: `Here are the completed subtask results from delegated bots:\n\n${batch.summaryContext}${partialInstruction}\n\nSynthesize a concise, cohesive final report for the user in Polish.` }] },
            guardedEmit,
            streamController.signal,
          );
          if (batch.partialFailure && batch.statusNote && !accText.includes('PARTIALLY_COMPLETED')) {
            const note = `\n\n${batch.statusNote}`;
            accText += note;
            emitRaw({ type: 'delta', text: note });
          }
        }
      }
    }
  } catch (err) {
    if (!loopHalted) {
      const msg = err instanceof Error ? err.message : 'Stream failed.';
      emitErrorOnce(msg);
    }
  } finally {
    clearInterval(keepAliveTimer);
    if (!accError) {
      const finalTagText = toolTagFilter.finish();
      if (finalTagText.text) { accText += finalTagText.text; if (!res.writableEnded) res.write(`data: ${JSON.stringify({ type: 'delta', text: finalTagText.text })}\n\n`); }
    }
    const interrupted = !accError && !accAborted && (accFinishReason === 'interrupted' || accFinishReason === 'length');
    if (accFinishReason === 'interrupted' && !accError && !accAborted && !loopHalted) {
      const notice = '\n\n[Przerwano: połączenie zakończyło się przed potwierdzeniem końca odpowiedzi]';
      accText += notice;
      if (!res.writableEnded) res.write(`data: ${JSON.stringify({ type: 'delta', text: notice })}\n\n`);
    }
    const finalStatus = accError ? 'error' : accAwaitingUser ? 'awaiting_user' : accAborted || interrupted ? 'aborted' : 'completed';
    if (accError && accErrorReason) {
      accText = accText.trim() ? `${accText}\n\n[Błąd: ${accErrorReason}]` : accErrorReason;
    }
    if (!accError && !accAborted && pendingDone && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(pendingDone)}\n\n`);
    }
    console.log('[chat-end]', { provider: accProvider, model: accModelId, chars: accText.length, status: finalStatus, finishReason: accError ? 'error' : (accFinishReason ?? finalStatus), ...(accError && accFinishReason ? { rawFinishReason: accFinishReason } : {}), abortedByGuard: loopHalted, error: accError, ...(accErrorReason ? { reason: accErrorReason } : {}) });
    finalizeAssistant(finalStatus);
    closeActivity(finalStatus === 'completed' ? 'COMPLETED' : finalStatus === 'awaiting_user' ? 'WAITING' : 'FAILED');
    if (!res.writableEnded) res.end();
  }
}

