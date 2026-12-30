import { useEffect, useState } from 'react';
import type { ActiveAppView } from '../components/ActivityRail.tsx';

export interface LearningNavTarget {
  tab: 'flashcards' | 'quizzes' | 'guide';
  id?: string;
  nonce: number;
}

export interface MediaNavTarget {
  assetId?: string;
  path?: string;
  nonce: number;
}

export function useCrossViewNavigation(
  setSelectedBotId: (id: string) => void,
  setActiveView: (view: ActiveAppView) => void,
  setFocusedTaskId: (id: string | null) => void,
) {
  const [learningTarget, setLearningTarget] = useState<LearningNavTarget | null>(null);
  const [mediaTarget, setMediaTarget] = useState<MediaNavTarget | null>(null);

  useEffect(() => {
    const syncLink = () => {
      const params = new URLSearchParams(window.location.search);
      const ag = params.get('agent');
      if (ag) setSelectedBotId(ag);
      setFocusedTaskId(params.get('task'));
    };
    const focusTask = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; agentId?: string }>).detail;
      if (!detail?.taskId || !detail.agentId) return;
      const url = new URL(window.location.href);
      url.searchParams.set('agent', detail.agentId);
      url.searchParams.set('task', detail.taskId);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      setSelectedBotId(detail.agentId);
      setFocusedTaskId(detail.taskId);
      setActiveView('chat');
    };
    const openLearning = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: 'flashcards' | 'quizzes' | 'guide'; id?: string }>).detail;
      setLearningTarget({ tab: detail?.tab ?? 'quizzes', id: detail?.id, nonce: Date.now() });
      setActiveView('learning');
    };
    const openMedia = (event: Event) => {
      const detail = (event as CustomEvent<{ assetId?: string; path?: string }>).detail;
      setMediaTarget({ assetId: detail?.assetId, path: detail?.path, nonce: Date.now() });
      setActiveView('media');
    };

    window.addEventListener('popstate', syncLink);
    window.addEventListener('nexus:focus-task', focusTask);
    window.addEventListener('nexus:open-learning', openLearning);
    window.addEventListener('nexus:open-media', openMedia);
    return () => {
      window.removeEventListener('popstate', syncLink);
      window.removeEventListener('nexus:focus-task', focusTask);
      window.removeEventListener('nexus:open-learning', openLearning);
      window.removeEventListener('nexus:open-media', openMedia);
    };
  }, [setSelectedBotId, setActiveView, setFocusedTaskId]);

  return { learningTarget, mediaTarget };
}
