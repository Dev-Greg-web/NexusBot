import { useCallback, useEffect, useRef } from 'react';
import type { ChatMessage } from '../types/ai';
import { fetchAgentMessagesApi } from '../utils/agentsApi';
import { subscribeSse } from '../utils/sseClient';

const TERMINAL_TASK_EVENTS = new Set(['task.completed', 'task.failed', 'task.cancelled']);

export function useBackgroundChatSync(params: {
  activeBotId: string | null;
  activeChatKey: string | null;
  activeJobsRef: React.MutableRefObject<Record<string, boolean>>;
  setMessagesByChat: React.Dispatch<React.SetStateAction<Record<string, ChatMessage[]>>>;
}) {
  const { activeBotId, activeChatKey, activeJobsRef, setMessagesByChat } = params;
  const pendingTasksRef = useRef<Map<string, { agentId: string; chatKey: string }>>(new Map());
  const inFlightRefreshRef = useRef<Set<string>>(new Set());
  const activeRef = useRef({ activeBotId, activeChatKey });
  activeRef.current = { activeBotId, activeChatKey };

  const trackBackgroundTask = useCallback((taskId: string, agentId: string, chatKey: string) => {
    pendingTasksRef.current.set(taskId, { agentId, chatKey });
  }, []);

  useEffect(() => {
    let mounted = true;
    const unsubscribe = subscribeSse((data) => {
      if (!data.type || !TERMINAL_TASK_EVENTS.has(data.type)) return;
      const taskObj = data.task as { id?: string; agentId?: string } | undefined;
      const taskId = typeof data.taskId === 'string' ? data.taskId : taskObj?.id;
      const eventAgentId = typeof data.agentId === 'string' ? data.agentId : taskObj?.agentId;

      let target = taskId ? pendingTasksRef.current.get(taskId) : undefined;
      if (target && taskId) pendingTasksRef.current.delete(taskId);

      if (!target) {
        const cur = activeRef.current;
        if (cur.activeBotId && cur.activeChatKey && (!eventAgentId || eventAgentId === cur.activeBotId)) {
          target = { agentId: cur.activeBotId, chatKey: cur.activeChatKey };
        }
      }
      if (!target) return;

      const { agentId, chatKey } = target;
      if (activeJobsRef.current[chatKey]) return;
      if (inFlightRefreshRef.current.has(chatKey)) return;

      inFlightRefreshRef.current.add(chatKey);
      void fetchAgentMessagesApi(agentId, chatKey)
        .then((messages) => {
          if (!mounted || activeJobsRef.current[chatKey]) return;
          setMessagesByChat((prev) => ({ ...prev, [chatKey]: messages }));
        })
        .catch(() => { /* ignore transient refresh errors */ })
        .finally(() => {
          inFlightRefreshRef.current.delete(chatKey);
        });
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [activeJobsRef, setMessagesByChat]);

  return { trackBackgroundTask };
}
