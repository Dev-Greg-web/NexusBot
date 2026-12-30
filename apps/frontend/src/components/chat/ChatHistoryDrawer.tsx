import { useCallback, useEffect, useState } from 'react';
import { History, MessageSquarePlus, Trash2, X } from 'lucide-react';
import { fetchAgentThreadsApi, type ChatThreadSummary } from '../../utils/agentsApi';

interface ChatHistoryDrawerProps {
  botId: string;
  botName: string;
  activeChatKey: string | null;
  refreshToken: number;
  onNewChat: () => void;
  onSelectThread: (chatKey: string) => void;
  onDeleteThread: (chatKey: string) => void;
  onClose: () => void;
}

function formatThreadDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function shortModel(modelId?: string): string | null {
  if (!modelId) return null;
  const part = modelId.includes('/') ? modelId.split('/').pop() ?? modelId : modelId;
  return part.length > 22 ? `${part.slice(0, 21)}…` : part;
}

export function ChatHistoryDrawer({
  botId,
  botName,
  activeChatKey,
  refreshToken,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onClose,
}: ChatHistoryDrawerProps) {
  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      setThreads(await fetchAgentThreadsApi(botId));
    } catch {
      setThreads([]);
    } finally {
      setLoading(false);
    }
  }, [botId]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads, refreshToken]);

  const handleDelete = (chatKey: string) => {
    setThreads((prev) => prev.filter((t) => t.chatKey !== chatKey));
    onDeleteThread(chatKey);
  };

  return (
    <aside
      aria-label={`Historia czatów: ${botName}`}
      className="flex h-full w-full shrink-0 flex-col border-l border-white/10 bg-[var(--nx-panel)] sm:w-[300px]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <History className="h-4 w-4 shrink-0 text-cyan-400" />
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold text-[var(--nx-text)]">Historia</h2>
            <p className="truncate text-[11px] text-[var(--nx-text-muted)]">{botName}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij historię"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-white/[0.06] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-white/[0.06] p-3">
        <button
          type="button"
          onClick={onNewChat}
          className="flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 text-[12px] font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/20 cursor-pointer"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          Nowy czat
        </button>
      </div>

      <div className="nx-scroll flex-1 overflow-y-auto p-2">
        {loading ? (
          <p className="py-8 text-center text-[12px] text-[var(--nx-text-muted)]">Ładowanie historii…</p>
        ) : threads.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-[var(--nx-text-muted)]">
            Brak zapisanych rozmów dla <span className="text-[var(--nx-text-secondary)]">{botName}</span>.
          </div>
        ) : (
          <div className="space-y-1">
            {threads.map((thread) => {
              const active = thread.chatKey === activeChatKey;
              const modelLabel = shortModel(thread.modelId);
              return (
                <div
                  key={thread.chatKey}
                  className={`group flex items-start gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
                    active
                      ? 'border-cyan-400/35 bg-cyan-500/10 text-[var(--nx-text)]'
                      : 'border-transparent text-[var(--nx-text-secondary)] hover:border-white/[0.06] hover:bg-white/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectThread(thread.chatKey)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <p className="truncate text-[12.5px] font-medium text-[var(--nx-text)]">
                      {thread.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--nx-text-muted)]">
                      <span>{formatThreadDate(thread.updatedAt)}</span>
                      <span>· {thread.messageCount} wiad.</span>
                      {modelLabel && (
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--nx-text-secondary)]">
                          {modelLabel}
                        </span>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(thread.chatKey)}
                    title="Usuń ten wątek"
                    aria-label="Usuń ten wątek"
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--nx-text-muted)] opacity-0 transition-opacity hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
