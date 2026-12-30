import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ChatMessage } from '../types/ai';
import { clearAgentMessagesApi, deleteAgentMessageApi } from '../utils/agentsApi';
import { createNewThreadChatKey, extractBotIdFromChatKey } from '../utils/chatKey';

export function useBotChatThreads(opts: {
  activeBotId: string | null;
  activeChatKey: string | null;
  activeModelId: string;
  messagesRef: MutableRefObject<Record<string, ChatMessage[]>>;
  requestControllersRef: MutableRefObject<Map<string, AbortController>>;
  chatRequestIdRef: MutableRefObject<Map<string, string>>;
  setCustomChatKeyByBot: Dispatch<SetStateAction<Record<string, string>>>;
  setMessagesByChat: Dispatch<SetStateAction<Record<string, ChatMessage[]>>>;
  setLoadedChatKeys: Dispatch<SetStateAction<Record<string, boolean>>>;
  clearJobFlag: (chatKey: string) => void;
}) {
  const {
    activeBotId, activeChatKey, activeModelId, messagesRef,
    requestControllersRef, chatRequestIdRef,
    setCustomChatKeyByBot, setMessagesByChat, setLoadedChatKeys, clearJobFlag,
  } = opts;

  const abortChat = useCallback((chatKey: string) => {
    const reqId = chatRequestIdRef.current.get(chatKey);
    if (!reqId) return;
    requestControllersRef.current.get(reqId)?.abort();
    requestControllersRef.current.delete(reqId);
    chatRequestIdRef.current.delete(chatKey);
    clearJobFlag(chatKey);
  }, [chatRequestIdRef, requestControllersRef, clearJobFlag]);

  const startNewChat = useCallback(() => {
    if (!activeBotId) return;
    const newKey = createNewThreadChatKey(activeBotId, activeModelId);
    setCustomChatKeyByBot((prev) => ({ ...prev, [activeBotId]: newKey }));
    setMessagesByChat((prev) => ({ ...prev, [newKey]: [] }));
    setLoadedChatKeys((prev) => ({ ...prev, [newKey]: true }));
  }, [activeBotId, activeModelId, setCustomChatKeyByBot, setMessagesByChat, setLoadedChatKeys]);

  const selectThread = useCallback((chatKey: string) => {
    if (!activeBotId) return;
    setCustomChatKeyByBot((prev) => ({ ...prev, [activeBotId]: chatKey }));
  }, [activeBotId, setCustomChatKeyByBot]);

  const deleteThread = useCallback((chatKey: string) => {
    if (!activeBotId) return;
    abortChat(chatKey);
    setMessagesByChat((prev) => { const c = { ...prev }; delete c[chatKey]; return c; });
    setLoadedChatKeys((prev) => { const c = { ...prev }; delete c[chatKey]; return c; });
    void clearAgentMessagesApi(activeBotId, chatKey).catch(() => {});
    if (chatKey === activeChatKey) {
      const freshKey = createNewThreadChatKey(activeBotId, activeModelId);
      setCustomChatKeyByBot((prev) => ({ ...prev, [activeBotId]: freshKey }));
      setMessagesByChat((prev) => ({ ...prev, [freshKey]: [] }));
      setLoadedChatKeys((prev) => ({ ...prev, [freshKey]: true }));
    }
  }, [activeBotId, activeChatKey, activeModelId, abortChat, setMessagesByChat, setLoadedChatKeys, setCustomChatKeyByBot]);

  const cancelBotStream = useCallback((botId: string) => {
    if (activeChatKey && extractBotIdFromChatKey(activeChatKey) === botId && chatRequestIdRef.current.has(activeChatKey)) {
      requestControllersRef.current.get(chatRequestIdRef.current.get(activeChatKey)!)?.abort();
      return;
    }
    for (const [k, reqId] of chatRequestIdRef.current.entries()) {
      if (extractBotIdFromChatKey(k) === botId) requestControllersRef.current.get(reqId)?.abort();
    }
  }, [activeChatKey, chatRequestIdRef, requestControllersRef]);

  const deleteMessage = useCallback((messageId: string) => {
    if (!activeBotId || !activeChatKey) return;
    if (requestControllersRef.current.has(messageId)) {
      requestControllersRef.current.get(messageId)?.abort();
      requestControllersRef.current.delete(messageId);
      if (chatRequestIdRef.current.get(activeChatKey) === messageId) {
        chatRequestIdRef.current.delete(activeChatKey);
        clearJobFlag(activeChatKey);
      }
    }
    setMessagesByChat((prev) => ({ ...prev, [activeChatKey]: (prev[activeChatKey] ?? []).filter((m) => m.id !== messageId) }));
    void deleteAgentMessageApi(activeBotId, messageId).catch(() => {});
  }, [activeBotId, activeChatKey, requestControllersRef, chatRequestIdRef, setMessagesByChat, clearJobFlag]);

  const clearCurrentChat = useCallback(() => {
    if (!activeBotId || !activeChatKey) return;
    abortChat(activeChatKey);
    setMessagesByChat((prev) => ({ ...prev, [activeChatKey]: [] }));
    void clearAgentMessagesApi(activeBotId, activeChatKey).catch(() => {});
  }, [activeBotId, activeChatKey, abortChat, setMessagesByChat]);

  const editAndRegenerate = useCallback(async (messageId: string, newText: string, sendFn: (text: string) => Promise<void>) => {
    if (!activeBotId || !activeChatKey) return;
    const trimmed = newText.trim();
    if (!trimmed) return;
    abortChat(activeChatKey);
    const list = messagesRef.current[activeChatKey] ?? [];
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    const kept = list.slice(0, idx);
    messagesRef.current = { ...messagesRef.current, [activeChatKey]: kept };
    setMessagesByChat((prev) => ({ ...prev, [activeChatKey]: kept }));
    await Promise.all(list.slice(idx).map((m) => deleteAgentMessageApi(activeBotId, m.id).catch(() => {})));
    await sendFn(trimmed);
  }, [activeBotId, activeChatKey, abortChat, messagesRef, setMessagesByChat]);

  return { startNewChat, selectThread, deleteThread, cancelBotStream, deleteMessage, clearCurrentChat, editAndRegenerate };
}
