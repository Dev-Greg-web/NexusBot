import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloneBotAiConfig, type ChatAttachment, type ChatMessage } from '../types/ai';
import type { Bot } from '../types/bot';
import { fetchAgentMessagesApi, updateAgentMessageApi } from '../utils/agentsApi';
import { streamBotChat } from '../utils/api';
import { runDualBotWithSynthesis } from '../utils/dualBotChat';
import { toAttachmentMeta } from '../utils/attachments';
import { buildDefaultChatKey, extractBotIdFromChatKey } from '../utils/chatKey';
import { applyDeltaToMessage, applyErrorToMessage, isInterruptedDoneEvent, makeMsgId, resolveEffectivePrimary, shouldPlaySuccessChime } from '../utils/chatStreamHelpers';
import { playCompletionChime } from '../utils/sound';
import { enqueueChatComputerUseTask, isBackgroundComputerUseRequest } from '../utils/tasksApi';
import { useBackgroundChatSync } from './useBackgroundChatSync';
import { useArtifactGeneration } from './useArtifactGeneration';
import { useBotChatThreads } from './useBotChatThreads';

export interface WorkspaceContextHint { name?: string; defaultDir?: string | null; defaultNotebookId?: string | null; memoryTag?: string | null; }
export function useBotChat(selectedBot: Bot | null, effectiveModelId?: string | null, effectiveEffort?: string | null, workspaceContext?: WorkspaceContextHint | null) {
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>({});
  const [loadedChatKeys, setLoadedChatKeys] = useState<Record<string, boolean>>({});
  const [customChatKeyByBot, setCustomChatKeyByBot] = useState<Record<string, string>>({});
  const [activeJobs, setActiveJobs] = useState<Record<string, boolean>>({});
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const messagesRef = useRef<Record<string, ChatMessage[]>>({});
  const activeJobsRef = useRef<Record<string, boolean>>({});
  const requestControllersRef = useRef<Map<string, AbortController>>(new Map());
  const drainTimersRef = useRef<Set<ReturnType<typeof setInterval>>>(new Set());
  const chatRequestIdRef = useRef<Map<string, string>>(new Map());
  messagesRef.current = messagesByChat;
  activeJobsRef.current = activeJobs;

  useEffect(() => {
    const controllers = requestControllersRef.current; const timers = drainTimersRef.current;
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
      for (const timer of timers) clearInterval(timer);
      timers.clear();
    };
  }, []);

  const activeBotId = selectedBot?.id ?? null;
  const activeModelId = (selectedBot?.aiConfig?.primary?.modelId ?? effectiveModelId ?? '').trim() || 'default';
  const activeChatKey = activeBotId
    ? (customChatKeyByBot[activeBotId] ?? buildDefaultChatKey(activeBotId))
    : null;
  const { trackBackgroundTask } = useBackgroundChatSync({ activeBotId, activeChatKey, activeJobsRef, setMessagesByChat });
  const artifactGen = useArtifactGeneration({ activeChatKey, messagesRef, setMessagesByChat });
  const { setPendingArtifactModal } = artifactGen;

  useEffect(() => {
    if (!activeBotId || !activeChatKey || loadedChatKeys[activeChatKey]) return;
    let cancelled = false;
    setIsLoadingHistory(true);
    void fetchAgentMessagesApi(activeBotId, activeChatKey)
      .then((messages) => {
        if (cancelled) return;
        setMessagesByChat((prev) =>
          activeJobsRef.current[activeChatKey] && (prev[activeChatKey]?.length ?? 0) > 0 ? prev : { ...prev, [activeChatKey]: messages },
        );
        setLoadedChatKeys((prev) => ({ ...prev, [activeChatKey]: true }));
      })
      .catch(() => { if (!cancelled) setLoadedChatKeys((prev) => ({ ...prev, [activeChatKey]: true })); })
      .finally(() => { if (!cancelled) setIsLoadingHistory(false); });
    return () => { cancelled = true; };
  }, [activeBotId, activeChatKey, loadedChatKeys]);

  const clearJobFlag = useCallback((chatKey: string) => {
    const next = { ...activeJobsRef.current };
    delete next[chatKey];
    activeJobsRef.current = next;
    setActiveJobs((prev) => { if (!prev[chatKey]) return prev; const c = { ...prev }; delete c[chatKey]; return c; });
  }, []);

  const sendMessage = useCallback(
    async (text: string, attachments?: ChatAttachment[], options?: { canvasMode?: boolean; temporary?: boolean; secondBot?: Bot | null }) => {
      if (!selectedBot) return;
      const isTemp = Boolean(options?.temporary);
      const botId = selectedBot.id;
      const effectiveConfig = cloneBotAiConfig(selectedBot.aiConfig);
      if (!effectiveConfig.primary?.modelId?.trim()) {
        effectiveConfig.primary = resolveEffectivePrimary(selectedBot, effectiveModelId);
      }
      const chatKey = customChatKeyByBot[botId] ?? buildDefaultChatKey(botId);
      if (activeJobsRef.current[chatKey]) return;

      const userMessageId = makeMsgId('u');
      const assistantMessageId = makeMsgId('a');
      const userMsg: ChatMessage = { id: userMessageId, role: 'user', content: text, attachments: toAttachmentMeta(attachments) };
      const assistantMsg: ChatMessage = { id: assistantMessageId, role: 'assistant', content: '' };
      const prevHistory = messagesRef.current[chatKey] ?? [];
      setMessagesByChat((prev) => ({ ...prev, [chatKey]: [...(prev[chatKey] ?? []), userMsg, assistantMsg] }));
      activeJobsRef.current = { ...activeJobsRef.current, [chatKey]: true };
      setActiveJobs((prev) => ({ ...prev, [chatKey]: true }));

      const patchAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
        setMessagesByChat((prev) => ({ ...prev, [chatKey]: (prev[chatKey] ?? []).map((m) => (m.id === assistantMessageId ? updater(m) : m)) }));
      };
      if (isBackgroundComputerUseRequest(text) && (!attachments || attachments.length === 0)) {
        try {
          const result = await enqueueChatComputerUseTask({
            agentId: botId, prompt: text, idempotencyKey: assistantMessageId,
            chatKey, userMessageId, assistantMessageId,
          });
          patchAssistant((m) => ({ ...m, content: `Zadanie działa w tle. Identyfikator: ${result.task.id}` }));
          trackBackgroundTask(result.task.id, botId, chatKey);
          window.dispatchEvent(new CustomEvent('nexus:focus-task', { detail: { taskId: result.task.id, agentId: botId } }));
        } catch (error) {
          patchAssistant((m) => ({ ...m, content: error instanceof Error ? error.message : 'Nie udało się dodać zadania do kolejki.', error: true }));
        } finally {
          clearJobFlag(chatKey);
        }
        return;
      }

      const controller = new AbortController();
      requestControllersRef.current.set(assistantMessageId, controller);
      chatRequestIdRef.current.set(chatKey, assistantMessageId);

      if (options?.secondBot) {
        try {
          const finalText = await runDualBotWithSynthesis({
            bot1: selectedBot, bot2: options.secondBot, userText: text,
            history: prevHistory.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content })),
            chatKey, userMessageId, assistantMessageId,
            effectiveModelId, effectiveEffort, attachments, temporary: isTemp, signal: controller.signal,
            onUpdate: (md) => patchAssistant((m) => ({ ...m, content: md })),
          });
          if (!isTemp && finalText.trim()) {
            await updateAgentMessageApi(botId, assistantMessageId, finalText).catch(() => {});
          }
          if (!controller.signal.aborted) playCompletionChime();
        } catch (err) {
          patchAssistant((m) => ({ ...m, content: err instanceof Error ? err.message : 'Błąd trybu dwóch botów.', error: true }));
        } finally {
          requestControllersRef.current.delete(assistantMessageId);
          if (chatRequestIdRef.current.get(chatKey) === assistantMessageId) chatRequestIdRef.current.delete(chatKey);
          clearJobFlag(chatKey);
        }
        return;
      }

      const wsPrefix = [
        workspaceContext?.name ? `przestrzeń=${workspaceContext.name}` : '',
        workspaceContext?.defaultDir ? `katalog=${workspaceContext.defaultDir}` : '',
        workspaceContext?.defaultNotebookId ? `notebook=${workspaceContext.defaultNotebookId}` : '',
        workspaceContext?.memoryTag ? `tag=${workspaceContext.memoryTag}` : '',
      ].filter(Boolean).join(', ');
      const apiMessages = [
        ...(selectedBot.instructions ? [{ role: 'system' as const, content: selectedBot.instructions }] : []),
        ...(wsPrefix ? [{ role: 'system' as const, content: `[Kontekst przestrzeni: ${wsPrefix}]` }] : []),
        ...prevHistory.filter((m) => !m.error).map((m) => ({ id: m.id, role: m.role, content: m.content })),
        { id: userMessageId, role: 'user' as const, content: text },
      ];
      let streamHadError = false; let receivedDone = false; let streamInterrupted = false;
      let presCreateFailed = false; let lastPresCreateError = ''; let pending = '';
      let drainTimer: ReturnType<typeof setInterval> | null = null;
      const stopDrain = (flush: boolean) => {
        if (drainTimer) { clearInterval(drainTimer); drainTimersRef.current.delete(drainTimer); drainTimer = null; }
        if (flush && pending) { const rest = pending; pending = ''; patchAssistant((m) => ({ ...m, content: m.content + rest })); }
        else pending = '';
      };
      const enqueue = (chunk: string) => {
        pending += chunk;
        if (drainTimer) return;
        drainTimer = setInterval(() => {
          if (!pending) { stopDrain(false); return; }
          const n = pending.length > 80 ? 12 : pending.length > 30 ? 6 : 3;
          const slice = pending.slice(0, n);
          pending = pending.slice(n);
          patchAssistant((m) => ({ ...m, content: m.content + slice }));
        }, 50);
        drainTimersRef.current.add(drainTimer);
      };

      try {
        await streamBotChat(
          { botId, botName: selectedBot.name, chatKey, canvasMode: options?.canvasMode, temporary: isTemp, effort: effectiveEffort, config: effectiveConfig, userMessageId, assistantMessageId, attachments, messages: apiMessages },
          (event) => {
            if (event.type === 'meta') patchAssistant((m) => ({ ...m, provider: event.provider, modelId: event.modelId }));
            else if (event.type === 'fallback') patchAssistant((m) => ({ ...m, fallbackNotice: `Fallback: ${event.fromModel} → ${event.toModel} (${event.reason})` }));
            else if (event.type === 'tool_step') {
              if (event.step.toolId === 'presentation_create') {
                presCreateFailed = event.step.status === 'error' || event.step.kind === 'tool_error';
                lastPresCreateError = presCreateFailed ? (event.step.resultSummary || event.step.text || 'presentation_create failed.') : '';
              }
              patchAssistant((m) => ({ ...m, steps: [...(m.steps ?? []), event.step] }));
            }
            else if (event.type === 'artifact_config_required') {
              streamHadError = false;
              patchAssistant((m) => ({
                ...m,
                status: 'awaiting_user',
                artifactConfig: event.config,
                artifactActionState: 'pending',
              }));
              setPendingArtifactModal({ chatKey, messageId: assistantMessageId, config: event.config });
            }
            else if (event.type === 'compaction') {
              window.dispatchEvent(new CustomEvent('nexus:chat-compaction', { detail: { chatKey, ...event } }));
            }
            else if (event.type === 'delegation') patchAssistant((m) => { const list = m.delegations ?? []; const idx = list.findIndex((d) => d.id === event.delegation.id); return { ...m, delegations: idx >= 0 ? list.map((d, i) => (i === idx ? event.delegation : d)) : [...list, event.delegation] }; });
            else if (event.type === 'delta') {
              if (event.replace) { stopDrain(false); patchAssistant((m) => applyDeltaToMessage(m, event.text, true)); }
              else enqueue(event.text);
            }
            else if (event.type === 'done') {
              receivedDone = true;
              const isAwaiting = event.completionState === 'awaiting_user';
              streamInterrupted = !isAwaiting && isInterruptedDoneEvent(event);
              stopDrain(true);
              if (isAwaiting) {
                patchAssistant((m) => ({ ...m, status: 'awaiting_user' }));
              }
            }
            else if (event.type === 'error') {
              streamHadError = true;
              stopDrain(true);
              patchAssistant((m) => applyErrorToMessage(m, event.message));
            }
          },
          controller.signal,
        );
        stopDrain(!streamHadError && !presCreateFailed && !controller.signal.aborted);
        if (presCreateFailed && !streamHadError && !controller.signal.aborted) {
          streamHadError = true;
          patchAssistant((m) => ({ ...m, content: lastPresCreateError || 'Prezentacja nie przeszła walidacji content QA.', error: true }));
        }
        if (!receivedDone && !streamHadError && !presCreateFailed && !controller.signal.aborted) {
          streamInterrupted = true;
          patchAssistant((m) => applyErrorToMessage(m, '[Przerwano: strumień zakończył się bez potwierdzenia końca]'));
        }
        if (shouldPlaySuccessChime({ receivedDone, streamInterrupted, streamHadError, presCreateFailed, lastPresCreateError }, controller.signal.aborted)) playCompletionChime();
      } catch (err) {
        streamHadError = true;
        stopDrain(false);
        patchAssistant((m) =>
          controller.signal.aborted
            ? { ...m, content: m.content ? `${m.content}\n\n_(zatrzymano)_` : '_(zatrzymano)_' }
            : { ...m, content: err instanceof Error ? err.message : 'Failed to reach NEXUS backend.', error: true },
        );
      } finally {
        requestControllersRef.current.delete(assistantMessageId);
        if (chatRequestIdRef.current.get(chatKey) === assistantMessageId) chatRequestIdRef.current.delete(chatKey);
        if (!chatRequestIdRef.current.has(chatKey)) clearJobFlag(chatKey);
      }
    },
    [selectedBot, effectiveModelId, effectiveEffort, workspaceContext, customChatKeyByBot, clearJobFlag, trackBackgroundTask],
  );

  const threads = useBotChatThreads({
    activeBotId, activeChatKey, activeModelId, messagesRef,
    requestControllersRef, chatRequestIdRef,
    setCustomChatKeyByBot, setMessagesByChat, setLoadedChatKeys, clearJobFlag,
  });

  const editAndRegenerate = useCallback(
    (messageId: string, newText: string) => threads.editAndRegenerate(messageId, newText, (t) => sendMessage(t)),
    [threads, sendMessage],
  );

  const workingBotIds = useMemo(() => {
    const s = new Set<string>();
    for (const k of Object.keys(activeJobs)) if (activeJobs[k]) s.add(extractBotIdFromChatKey(k));
    return [...s];
  }, [activeJobs]);

  const isStreaming = activeChatKey ? Boolean(activeJobs[activeChatKey]) : false;
  return {
    messages: activeChatKey ? (messagesByChat[activeChatKey] ?? []) : [],
    activeChatKey, isStreaming, streamingBotId: isStreaming ? activeBotId : (workingBotIds[0] ?? null),
    activeJobs, workingBotIds, isLoadingHistory,
    ...artifactGen,
    sendMessage,
    cancelBotStream: threads.cancelBotStream,
    deleteMessage: threads.deleteMessage,
    clearCurrentChat: threads.clearCurrentChat,
    startNewChat: threads.startNewChat,
    selectThread: threads.selectThread,
    deleteThread: threads.deleteThread,
    editAndRegenerate,
  };
}
