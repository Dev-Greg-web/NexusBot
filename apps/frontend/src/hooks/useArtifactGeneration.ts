import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ArtifactConfigPayload, ChatMessage } from '../types/ai';
import { ARTIFACT_STEP_LABELS, generateArtifactStreamApi, type ArtifactGenerateRequest } from '../utils/artifactApi';

export type PendingArtifactModal = { chatKey: string; messageId: string; config: ArtifactConfigPayload } | null;

export function useArtifactGeneration(opts: {
  activeChatKey: string | null;
  messagesRef: MutableRefObject<Record<string, ChatMessage[]>>;
  setMessagesByChat: Dispatch<SetStateAction<Record<string, ChatMessage[]>>>;
}) {
  const { activeChatKey, messagesRef, setMessagesByChat } = opts;
  const [pendingArtifactModal, setPendingArtifactModal] = useState<PendingArtifactModal>(null);

  const patchArtifactMsg = useCallback((chatKey: string, messageId: string, updater: (m: ChatMessage) => ChatMessage) => {
    setMessagesByChat((prev) => ({
      ...prev,
      [chatKey]: (prev[chatKey] ?? []).map((m) => (m.id === messageId ? updater(m) : m)),
    }));
  }, [setMessagesByChat]);

  const markArtifactStarted = useCallback((chatKey: string, messageId: string) => {
    patchArtifactMsg(chatKey, messageId, (m) => ({
      ...m,
      status: 'running',
      artifactActionState: 'running',
      artifactProgress: { phase: 'ai_writing', detail: 'Zbieram źródła…' },
    }));
  }, [patchArtifactMsg]);

  const markArtifactCancelled = useCallback((chatKey: string, messageId: string) => {
    patchArtifactMsg(chatKey, messageId, (m) => ({
      ...m,
      status: 'cancelled',
      artifactActionState: 'cancelled',
      artifactProgress: undefined,
      content: m.artifactConfig
        ? `Nie wygenerowano **${m.artifactConfig.format.toUpperCase()}** dla tematu *„${m.artifactConfig.topic}”* — konfiguracja została anulowana.`
        : m.content,
    }));
    setPendingArtifactModal(null);
  }, [patchArtifactMsg]);

  const markArtifactGenerated = useCallback((chatKey: string, messageId: string, summary: string) => {
    patchArtifactMsg(chatKey, messageId, (m) => ({
      ...m,
      status: 'completed',
      artifactActionState: 'generated',
      artifactProgress: undefined,
      content: summary,
    }));
    setPendingArtifactModal(null);
  }, [patchArtifactMsg]);

  const startBackgroundArtifact = useCallback((chatKey: string, messageId: string, payload: ArtifactGenerateRequest) => {
    setPendingArtifactModal(null);
    patchArtifactMsg(chatKey, messageId, (m) => ({
      ...m,
      status: 'running',
      artifactActionState: 'running',
      error: false,
      artifactProgress: { phase: 'ai_writing', detail: 'Zbieram źródła…' },
      content: `Generuję **${payload.format.toUpperCase()}** dla tematu *„${payload.topic}”* w tle…`,
    }));
    void generateArtifactStreamApi(payload, (phase, detail) => {
      patchArtifactMsg(chatKey, messageId, (m) => ({
        ...m,
        status: 'running',
        artifactActionState: 'running',
        artifactProgress: { phase, detail: detail || ARTIFACT_STEP_LABELS[phase] },
      }));
    }).then((res) => {
      if (!res.ok) {
        patchArtifactMsg(chatKey, messageId, (m) => ({
          ...m,
          status: 'error',
          error: true,
          artifactActionState: 'cancelled',
          artifactProgress: undefined,
          content: res.error || 'Błąd generowania artefaktu.',
        }));
        return;
      }
      const pageInfo = res.pageCount ? `, ${res.pageCount} str.` : '';
      patchArtifactMsg(chatKey, messageId, (m) => ({
        ...m,
        status: 'completed',
        artifactActionState: 'generated',
        artifactProgress: undefined,
        content: `Wygenerowano **${res.format.toUpperCase()}** (styl: ${res.themeId ?? payload.theme}${pageInfo}${res.mediaAssetId ? ', zapisano w Media Vault' : ''}).`,
      }));
    }).catch((err) => {
      patchArtifactMsg(chatKey, messageId, (m) => ({
        ...m,
        status: 'error',
        error: true,
        artifactActionState: 'cancelled',
        artifactProgress: undefined,
        content: err instanceof Error ? err.message : String(err),
      }));
    });
  }, [patchArtifactMsg]);

  const reopenArtifactModal = useCallback((messageId: string) => {
    if (!activeChatKey) return;
    const msg = (messagesRef.current[activeChatKey] ?? []).find((m) => m.id === messageId);
    if (!msg?.artifactConfig) return;
    patchArtifactMsg(activeChatKey, messageId, (m) => ({ ...m, status: 'awaiting_user', artifactActionState: 'pending' }));
    setPendingArtifactModal({ chatKey: activeChatKey, messageId, config: msg.artifactConfig });
  }, [activeChatKey, messagesRef, patchArtifactMsg]);

  return {
    pendingArtifactModal,
    setPendingArtifactModal,
    markArtifactStarted,
    markArtifactCancelled,
    markArtifactGenerated,
    startBackgroundArtifact,
    reopenArtifactModal,
  };
}
