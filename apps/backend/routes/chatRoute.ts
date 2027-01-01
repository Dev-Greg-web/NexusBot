import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { checkRepetitionGuard } from '../../../shared/providers/repetitionGuard.ts';
import { SqliteUsageRepository } from '../../../shared/database/repositories/sqliteUsageRepo.ts';
import { canAgentDelegate } from '../../../shared/security/memoryPermissions.ts';
import { routeChatStream, type RouterEvent, type RouteRequest } from '../../../modules/router/router.ts';
import { registerActiveRun, scheduleIdleReset, touchActiveRun, unregisterActiveRun } from '../../../shared/event-hub/activityWatchdog.ts';
import type { DelegationRecord } from '../../../modules/agents/botDelegation.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { ComputerToolTagStreamFilter } from '../../../modules/computer-use/computerUseToolCalls.ts';
import { parseAttachmentsPayload, toAttachmentMetaList, type ToolStepPayload } from '../../../modules/tools/toolRunner.ts';
import type { ProviderId } from '../../../shared/contracts/types.ts';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { appendChatMessageCloudSafe, isAgentPersistedInCloud } from '../../../shared/database/cloud/pgChatPersist.ts';
import { loadChatContext } from './chatRouteContext.ts';
import { canPersistAssistantMessage } from './chatRouteHelpers.ts';
import { createRouteConfig, prepareChatMessages } from './chatRoutePrompt.ts';
import { tryHandleSlashSkill } from './chatRouteSkills.ts';
import { maybeAutoCompactForChat } from './chatRouteCompaction.ts';
import { buildDelegationParentContext, createChatDelegationRunner, runPostLoopDelegations } from './chatRouteDelegation.ts';
import { runChatComputerUsePhase } from './chatRouteComputerUse.ts';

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
    : `${botId}::default`;
  const attachments = parseAttachmentsPayload(body.attachments);
  const attachmentMeta = toAttachmentMetaList(attachments);

  const db = getDatabase();
  const usePg = isCloudPostgresActive();
  const isTemporary = body.temporary === true;
  const context = loadChatContext(db, botId, rawMessages);
  const {
    agent, persistAgent: rawPersistAgent, msgRepo, agentMsgRepo, unreadPeerMessageIds,
    lastUser, lastUserText, memoryBlock, privateMemBlock, sharedContextBlock,
    peerInboxBlock, registryBlock, orchBlock,
  } = context;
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
    if (!canPersistAssistantMessage({ db, agentId: botId, chatKey, userMessageId, assistantMessageId, startedAtMs })) return;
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
        emit({ ...event, text: toolTagFilter.push(event.text) + toolTagFilter.finish().text, replace: true });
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
      systemBlocks: [memoryBlock, privateMemBlock, sharedContextBlock, peerInboxBlock, registryBlock, orchBlock],
      emitError: guardedEmit, emitToolStep, signal: streamController.signal,
    });
    if (!prepared) return;
    if (!isTemporary && Array.isArray(unreadPeerMessageIds) && unreadPeerMessageIds.length > 0 && agentMsgRepo) {
      try { agentMsgRepo.markRead(unreadPeerMessageIds); } catch { /* ignore */ }
    }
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
      pendingDone = { type: 'done', provider: primary?.provider ?? 'gemini', modelId: primary?.modelId ?? 'default', finishReason: 'stop', completionState: 'awaiting_user' as unknown as Extract<RouterEvent, { type: 'done' }>['completionState'] };
      return;
    }

    const executedDelegationKeys = new Set<string>();
    const runDelegationBatch = createChatDelegationRunner({
      db, agent, assistantMessageId,
      parentContext: buildDelegationParentContext(lastUserText, messages),
      executedKeys: executedDelegationKeys,
      getAccText: () => accText,
      setAccText: (next) => { accText = next; },
      emitRaw, emitDelegation, signal: streamController.signal,
    });

    const compaction = !isTemporary
      ? await maybeAutoCompactForChat({ db, chatKey, agentId: botId, modelId: primary?.modelId ?? null, messages, emitCompaction: (payload) => emitRaw(payload), signal: streamController.signal })
      : { messages, checkpoint: null, compactionResult: null };
    const recoveryBudget = { used: 0, max: 2 };
    routeConfig.recoveryBudget = recoveryBudget;
    await routeChatStream({ ...routeConfig, messages: compaction.messages, taskId: assistantMessageId, executionId: `chat-${assistantMessageId}`, recoveryBudget }, guardedEmit, streamController.signal);
    providerRecoveryAttempts = recoveryBudget.used;

    if (!accError && !accAborted && !loopHalted && !rawAssistantText.trim() && !accText.trim()) {
      const emptyMsg = `Model "${accProvider && accModelId ? `${accProvider} / ${accModelId}` : 'selected model'}" returned an empty response (finishReason: ${accFinishReason ?? 'unknown'}, 0 chars). Switch to a more capable model or increase maxTokens.`;
      accErrorReason = emptyMsg;
      guardedEmit({ type: 'error', message: emptyMsg });
    }

    const cu = await runChatComputerUsePhase({
      agent, assistantMessageId, routeConfig, messages, rawAssistantText,
      accProvider, accModelId, accFinishReason, accRawFinishReason,
      accError, accErrorReason, accAborted, loopHalted,
      explicitComputerUse, routingPlan, presentationRequirements, recoveryBudget,
      onDelegate: agent && canAgentDelegate(agent) ? runDelegationBatch : undefined,
      guardedEmit, emitErrorOnce, emitToolStep, signal: streamController.signal,
    });
    rawAssistantText = cu.rawAssistantText;
    accProvider = cu.accProvider;
    accModelId = cu.accModelId;
    accFinishReason = cu.accFinishReason;
    accError = cu.accError;
    accErrorReason = cu.accErrorReason;
    accAborted = cu.accAborted;
    providerRecoveryAttempts = cu.providerRecoveryAttempts;

    await runPostLoopDelegations({
      agent, accError, accAborted, loopHalted, rawAssistantText,
      getAccText: () => accText,
      appendAccText: (delta) => { accText += delta; },
      executedKeys: executedDelegationKeys,
      runDelegationBatch, routeConfig, systemMessages,
      emitRaw, emitErrorOnce, guardedEmit, signal: streamController.signal,
    });
  } catch (err) {
    if (!loopHalted) emitErrorOnce(err instanceof Error ? err.message : 'Stream failed.');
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
    if (accError && accErrorReason) accText = accText.trim() ? `${accText}\n\n[Błąd: ${accErrorReason}]` : accErrorReason;
    if (!accError && !accAborted && pendingDone && !res.writableEnded) res.write(`data: ${JSON.stringify(pendingDone)}\n\n`);
    console.log('[chat-end]', { provider: accProvider, model: accModelId, chars: accText.length, status: finalStatus, finishReason: accError ? 'error' : (accFinishReason ?? finalStatus), ...(accError && accFinishReason ? { rawFinishReason: accFinishReason } : {}), abortedByGuard: loopHalted, error: accError, ...(accErrorReason ? { reason: accErrorReason } : {}) });
    finalizeAssistant(finalStatus);
    closeActivity(finalStatus === 'completed' ? 'COMPLETED' : finalStatus === 'awaiting_user' ? 'WAITING' : 'FAILED');
    if (!res.writableEnded) res.end();
  }
}
