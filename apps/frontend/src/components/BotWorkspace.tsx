import { useEffect, useRef, useState } from 'react';
import { Activity, EyeOff, History, Menu, MessageSquarePlus, Network, PanelRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ArtifactConfigPayload, ChatAttachment, ChatMessage } from '../types/ai';
import { ArtifactGeneratorModal } from './composer/ArtifactGeneratorModal';
import type { Bot } from '../types/bot';
import { apiFetch } from '../utils/apiClient';
import type { ArtifactGenerateRequest } from '../utils/artifactApi';
import { extractCanvasHtml } from '../utils/canvasExtractor';
import { saveMediaTextAsset } from '../utils/mediaVaultApi';
import { resolveBotColor } from '../utils/mascotColor';
import type { EffortLevel, GroupedModel } from '../utils/modelGrouping';
import { BotAvatar } from './BotAvatar';
import { CanvasPanel } from './canvas/CanvasPanel';
import { ChatHistoryDrawer } from './chat/ChatHistoryDrawer';
import { ChatMessageItem } from './chat/ChatMessageItem';
import { CompactionDivider } from './chat/CompactionDivider';
import { EmptyBotHero } from './chat/EmptyBotHero';
import { useChatCompaction } from '../hooks/useChatCompaction';
import { ChatComposer } from './composer/ChatComposer';
import { OrchestrationPanel } from './orchestrator/OrchestrationPanel';
import { PersistentButton } from './missions/PersistentButton';
import { ModelSelector } from './ModelSelector';
import { TaskContextBanner } from './TaskContextBanner';
import { TaskObservabilityCenter } from './tasks/TaskObservabilityCenter';
import { WorkspaceHeaderMenu } from './WorkspaceHeaderMenu';

interface BotWorkspaceProps {
  bot: Bot | null;
  bots?: Bot[];
  defaultWorkspaceDir?: string | null;
  messages: ChatMessage[];
  activeChatKey?: string | null;
  isStreaming: boolean;
  isDetailsOpen: boolean;
  selectedModelId: string | null;
  selectedEffort: EffortLevel | null;
  focusedTaskId?: string | null;
  onClearFocusedTask?: () => void;
  onSelectModel: (model: GroupedModel, effort: EffortLevel | null) => void;
  onSelectBot?: (botId: string) => void;
  onToggleProactive?: (bot: Bot) => void;
  onOpenMobileSidebar: () => void;
  onToggleDetails: () => void;
  onEditBot: (bot: Bot) => void;
  onCreateBot: () => void;
  onSendMessage: (message: string, attachments?: ChatAttachment[], options?: { canvasMode?: boolean; temporary?: boolean; secondBot?: Bot | null }) => void;
  onStopGeneration?: () => void;
  onDeleteMessage?: (messageId: string) => void;
  onEditMessage?: (messageId: string, newText: string) => void;
  onClearChat?: () => void;
  onNewChat?: () => void;
  onSelectThread?: (chatKey: string) => void;
  onDeleteThread?: (chatKey: string) => void;
  pendingArtifactModal?: { chatKey: string; messageId: string; config: ArtifactConfigPayload } | null;
  onArtifactStart?: (chatKey: string, messageId: string) => void;
  onArtifactCancel?: (chatKey: string, messageId: string) => void;
  onArtifactDismiss?: () => void;
  onArtifactGenerated?: (chatKey: string, messageId: string, summary: string) => void;
  onArtifactSubmitBackground?: (chatKey: string, messageId: string, payload: ArtifactGenerateRequest) => void;
  onReopenArtifactConfig?: (messageId: string) => void;
}

const OPENROUTER_FREE_MODEL: GroupedModel = {
  baseModelId: 'openrouter/free', displayName: 'OpenRouter Free', provider: 'openrouter',
  providerId: 'openrouter', badge: 'FREE', availableEfforts: [], variants: {}, defaultModelId: 'openrouter/free',
};

export function BotWorkspace({
  bot, bots = [], defaultWorkspaceDir = null, messages, activeChatKey = null, isStreaming, isDetailsOpen, selectedModelId, selectedEffort,
  focusedTaskId, onClearFocusedTask, onSelectModel, onSelectBot, onToggleProactive, onOpenMobileSidebar,
  onToggleDetails, onEditBot, onCreateBot, onSendMessage, onStopGeneration,
  onDeleteMessage, onEditMessage, onClearChat, onNewChat, onSelectThread, onDeleteThread,
  pendingArtifactModal, onArtifactStart, onArtifactCancel, onArtifactDismiss, onArtifactGenerated, onArtifactSubmitBackground, onReopenArtifactConfig,
}: BotWorkspaceProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const savedCanvasIdsRef = useRef<Set<string>>(new Set());
  const [canvasMode, setCanvasMode] = useState(false);
  const [canvasCode, setCanvasCode] = useState<string | null>(null);
  const [isCanvasOpen, setIsCanvasOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [temporaryChat, setTemporaryChat] = useState(false);
  const [isNetworkOpen, setIsNetworkOpen] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [isTaskCenterOpen, setIsTaskCenterOpen] = useState(false);
  const [taskCenterInitialId, setTaskCenterInitialId] = useState<string | null>(null);
  const compaction = useChatCompaction({ botId: bot?.id ?? null, chatKey: activeChatKey, modelId: selectedModelId, messages });

  useEffect(() => { setCanvasMode(false); setCanvasCode(null); setIsCanvasOpen(false); setIsHistoryOpen(false); }, [bot?.id]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length, isStreaming]);
  useEffect(() => { if (!isStreaming && messages.length > 0) setHistoryRefresh((n) => n + 1); }, [isStreaming, messages.length]);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{ code?: string }>).detail;
      if (detail?.code) { setCanvasCode(detail.code); setIsCanvasOpen(true); setIsHistoryOpen(false); setIsNetworkOpen(false); }
    };
    window.addEventListener('nexus:open-canvas', onOpen);
    return () => window.removeEventListener('nexus:open-canvas', onOpen);
  }, []);

  useEffect(() => {
    if (!canvasMode && !isCanvasOpen) return;
    if (canvasMode && isStreaming) return;
    const last = [...messages].reverse().find((m) => m.role === 'assistant' && !m.error && m.content);
    let html: string | null = null;
    try { html = last ? extractCanvasHtml(last.content) : null; } catch { html = null; }
    if (html) {
      setCanvasCode(html);
      if (canvasMode) { setIsCanvasOpen(true); setIsHistoryOpen(false); }
      if (last && !isStreaming && !savedCanvasIdsRef.current.has(last.id)) {
        savedCanvasIdsRef.current.add(last.id);
        const safeName = `${(bot?.name ?? 'nexus').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 28)}_${last.id.slice(-6)}.html`;
        void saveMediaTextAsset(safeName, html, 'text/html', bot?.name ?? 'Canvas App').catch(() => {});
      }
    }
  }, [messages, canvasMode, isCanvasOpen, isStreaming, bot?.name]);

  const handleOpenCanvas = (code: string) => { setCanvasCode(code); setIsCanvasOpen(true); setIsHistoryOpen(false); setIsNetworkOpen(false); };
  const handleToggleHistory = () => setIsHistoryOpen((v) => { if (!v) { setIsCanvasOpen(false); setIsNetworkOpen(false); } return !v; });
  const handleToggleNetwork = () => setIsNetworkOpen((v) => { if (!v) { setIsCanvasOpen(false); setIsHistoryOpen(false); } return !v; });

  const handleRunProactive = (label: string, targetBotId?: string) => {
    if (targetBotId && bot) {
      void apiFetch('/api/agents/delegate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromBotId: bot.id, targetBotId, task: label }),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Delegation failed (HTTP ${res.status})`);
        }
        onSelectBot?.(targetBotId);
      }).catch((err) => {
        console.error('[delegation-failed]', err instanceof Error ? err.message : err);
      });
      return;
    }
    onSendMessage(label, undefined, canvasMode ? { canvasMode: true } : undefined);
  };

  const palette = bot ? resolveBotColor(bot.color, bot.customColor, bot.avatarColor).palette : null;
  const modeLabel = bot?.aiConfig?.mode === 'free_pool' ? 'Free Pool' : bot?.aiConfig?.mode === 'auto_fallback' ? 'Auto Fallback' : 'Manual';
  const isProactive = bot?.proactive !== false;

  return (
    <div className="flex min-w-0 flex-1 bg-[var(--nx-bg)]">
      <main className="@container flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#0D0D11]/90 px-2.5 backdrop-blur sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={onOpenMobileSidebar} aria-label="Open sidebar" className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.06] lg:hidden cursor-pointer"><Menu className="h-5 w-5" /></button>
            {bot ? (
              <>
                <button type="button" onClick={onToggleDetails} title="Szczegóły bota" className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 transition-colors hover:bg-white/[0.05] cursor-pointer">
                  <BotAvatar icon={bot.icon} color={bot.color} avatarColor={bot.avatarColor} customColor={bot.customColor} size="xs" />
                  <span className="truncate text-[14px] font-semibold tracking-tight text-zinc-100">{bot.name}</span>
                  <span className="hidden shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium @4xl:inline-flex" style={{ backgroundColor: palette?.softBg, color: palette?.badgeText }}>{modeLabel}</span>
                </button>
                {onToggleProactive && (
                  <button type="button" onClick={() => onToggleProactive(bot)} title={isProactive ? 'Proactive ON — kliknij, aby wyłączyć' : 'Proactive OFF — kliknij, aby włączyć'} className={`hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors @3xl:inline-flex cursor-pointer ${isProactive ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' : 'border-white/[0.08] bg-[#141417] text-zinc-400 hover:text-zinc-200'}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${isProactive ? 'bg-emerald-400' : 'bg-zinc-500'}`} />Proactive
                  </button>
                )}
              </>
            ) : <span className="px-2 text-[14px] font-medium text-zinc-400">Workspace</span>}
          </div>

          {bot && (
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="md:hidden">
                <ModelSelector selectedModelId={selectedModelId} selectedEffort={selectedEffort} onSelectModel={onSelectModel} disabled={isStreaming} />
              </div>
              <WorkspaceHeaderMenu
                botId={bot.id} temporaryChat={temporaryChat} isProactive={isProactive} hasMessages={messages.length > 0} isStreaming={isStreaming}
                canNewChat={Boolean(onNewChat)} canHistory={Boolean(onSelectThread && onDeleteThread)}
                onNewChat={onNewChat ? () => { onNewChat(); setHistoryRefresh((n) => n + 1); } : undefined}
                onToggleTemporary={() => setTemporaryChat((v) => !v)} onToggleProactive={onToggleProactive ? () => onToggleProactive(bot) : undefined}
                onToggleHistory={handleToggleHistory} onOpenTasks={() => { setTaskCenterInitialId(null); setIsTaskCenterOpen(true); }}
                onToggleNetwork={handleToggleNetwork} onEditBot={() => onEditBot(bot)} onClearChat={onClearChat} onToggleDetails={onToggleDetails}
              />
              <div className="hidden items-center gap-1.5 md:flex">
                {onNewChat && (
                  <button type="button" onClick={() => { onNewChat(); setHistoryRefresh((n) => n + 1); }} title="Nowy czat" aria-label="Nowy czat" className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#3B82F6]/35 bg-[#3B82F6]/15 px-2.5 text-[12px] font-medium text-blue-200 transition-colors hover:bg-[#3B82F6]/25 @2xl:px-3 cursor-pointer">
                    <MessageSquarePlus className="h-3.5 w-3.5" /><span className="hidden @2xl:inline">Nowy czat</span>
                  </button>
                )}
                <button type="button" onClick={() => setTemporaryChat((v) => !v)} aria-pressed={temporaryChat} title="Czat tymczasowy (incognito — bez zapisu w historii)" className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11.5px] font-medium transition-colors @5xl:px-2.5 cursor-pointer ${temporaryChat ? 'border-amber-400/45 bg-amber-500/15 text-amber-200' : 'border-white/[0.08] bg-[#141417] text-zinc-400 hover:text-zinc-200'}`}>
                  <EyeOff className="h-3.5 w-3.5" /><span className="hidden @5xl:inline">Temporary</span>
                </button>
                <PersistentButton agentId={bot.id} />
                {onSelectThread && onDeleteThread && (
                  <button type="button" onClick={handleToggleHistory} title="Historia czatów" aria-label="Historia czatów" aria-pressed={isHistoryOpen} className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium transition-colors @4xl:px-2.5 cursor-pointer ${isHistoryOpen ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}>
                    <History className="h-3.5 w-3.5" /><span className="hidden @4xl:inline">Historia</span>
                  </button>
                )}
                <button type="button" onClick={() => { setTaskCenterInitialId(null); setIsTaskCenterOpen(true); }} title="Centrum obserwowalności zadań" aria-label="Centrum zadań" aria-pressed={isTaskCenterOpen} className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium transition-colors @4xl:px-2.5 cursor-pointer ${isTaskCenterOpen ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}>
                  <Activity className="h-3.5 w-3.5" /><span className="hidden @4xl:inline">Zadania</span>
                </button>
                <button type="button" onClick={handleToggleNetwork} title="Sieć agentów" aria-label="Sieć agentów" aria-pressed={isNetworkOpen} className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors @xl:flex cursor-pointer ${isNetworkOpen ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}><Network className="h-3.5 w-3.5" /></button>
                {messages.length > 0 && !isStreaming && onClearChat && (
                  <button type="button" onClick={onClearChat} title="Wyczyść czat" aria-label="Clear current chat" className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141417] text-zinc-400 transition-colors hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-300 @2xl:flex cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                )}
                <button type="button" onClick={() => onEditBot(bot)} title="Edytuj bota" aria-label="Edit bot" className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141417] text-zinc-300 transition-colors hover:bg-[#1B1B20] @2xl:flex cursor-pointer"><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={onToggleDetails} title={isDetailsOpen ? 'Ukryj szczegóły' : 'Szczegóły'} aria-label="Szczegóły" aria-pressed={isDetailsOpen} className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium transition-colors @5xl:px-2.5 cursor-pointer ${isDetailsOpen ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}>
                  <PanelRight className="h-3.5 w-3.5" /><span className="hidden @5xl:inline">Szczegóły</span>
                </button>
              </div>
            </div>
          )}
        </header>

        {temporaryChat && (
          <div className="flex items-center justify-center gap-1.5 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1 text-[11px] font-medium text-amber-200">
            <EyeOff className="h-3 w-3" /> Czat tymczasowy — nie zapisuje się w historii
          </div>
        )}
        {focusedTaskId && onClearFocusedTask && <TaskContextBanner taskId={focusedTaskId} onClose={onClearFocusedTask} onOpenDetails={() => { setTaskCenterInitialId(focusedTaskId); setIsTaskCenterOpen(true); }} />}

        <div className="nx-scroll flex flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6">
          {!bot ? (
            <div className="m-auto flex max-w-md flex-col items-center text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] text-[var(--nx-text-muted)]"><Plus className="h-5 w-5" /></div>
              <h1 className="mt-4 text-[18px] font-semibold tracking-tight text-[var(--nx-text)]">No bot selected</h1>
              <p className="mt-1.5 text-[13.5px] text-[var(--nx-text-secondary)]">Create a custom bot with its own 3D mascot and AI routing configuration.</p>
              <button type="button" onClick={onCreateBot} className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--nx-primary-bg)] px-4 text-[13px] font-medium text-[var(--nx-primary-fg)] transition-colors hover:bg-[var(--nx-primary-hover)] cursor-pointer"><Plus className="h-4 w-4 stroke-[2.2]" />Create Bot</button>
            </div>
          ) : messages.length === 0 ? (
            <EmptyBotHero bot={bot} onQuickPrompt={(p) => onSendMessage(p, undefined, canvasMode ? { canvasMode: true } : undefined)} onOpenDetails={onToggleDetails} />
          ) : (
            <div className="mx-auto flex w-full max-w-[840px] flex-col gap-5">
              {messages.map((msg, idx) => {
                const prevUserMessage = msg.error ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content : undefined;
                return (
                  <div key={msg.id} className="contents">
                    <ChatMessageItem
                      message={msg} prevUserMessage={prevUserMessage} isLast={idx === messages.length - 1}
                      isStreaming={isStreaming} openRouterFreeModel={OPENROUTER_FREE_MODEL}
                      onRetry={(t) => onSendMessage(t)} onSelectModel={onSelectModel} onSelectBot={onSelectBot}
                      onOpenCanvas={handleOpenCanvas} onRunProactive={handleRunProactive}
                      onDelete={onDeleteMessage} onEdit={onEditMessage}
                      onReopenArtifactConfig={onReopenArtifactConfig}
                    />
                    {compaction.checkpoint?.lastMessageId === msg.id && <CompactionDivider checkpoint={compaction.checkpoint} />}
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {bot && (
          <ChatComposer
            botId={bot.id} botName={bot.name} bots={bots} defaultWorkspaceDir={defaultWorkspaceDir} isStreaming={isStreaming}
            canvasMode={canvasMode} onToggleCanvasMode={() => setCanvasMode((v) => !v)}
            selectedModelId={selectedModelId} selectedEffort={selectedEffort}
            onSelectModel={onSelectModel} onSendMessage={(m, a, o) => onSendMessage(m, a, { ...o, temporary: temporaryChat })} onStopGeneration={onStopGeneration}
            contextMeter={{ estimatedTokens: compaction.estimatedTokens, contextWindow: compaction.contextWindow, autoCompactEnabled: compaction.settings.autoCompactEnabled, isCompacting: compaction.isCompacting, warning: compaction.warning, onCompactNow: () => void compaction.compactNow(), onNewChat }}
          />
        )}
      </main>

      {bot && isHistoryOpen && onNewChat && onSelectThread && onDeleteThread && (
        <ChatHistoryDrawer
          botId={bot.id} botName={bot.name} activeChatKey={activeChatKey} refreshToken={historyRefresh}
          onNewChat={() => { onNewChat(); setHistoryRefresh((n) => n + 1); }}
          onSelectThread={(k) => onSelectThread(k)}
          onDeleteThread={(k) => { onDeleteThread(k); setHistoryRefresh((n) => n + 1); }}
          onClose={() => setIsHistoryOpen(false)}
        />
      )}

      {isNetworkOpen && (
        <OrchestrationPanel onSelectBot={onSelectBot} onClose={() => setIsNetworkOpen(false)} />
      )}

      {isCanvasOpen && canvasCode !== null && (
        <CanvasPanel code={canvasCode} onChangeCode={setCanvasCode} onClose={() => setIsCanvasOpen(false)} title={bot ? `${bot.name} · Canvas` : 'Canvas MVP'} isStreaming={isStreaming} />
      )}
      {isTaskCenterOpen && <TaskObservabilityCenter initialTaskId={taskCenterInitialId} onClose={() => setIsTaskCenterOpen(false)} />}
      {pendingArtifactModal && (
        <ArtifactGeneratorModal
          key={`${pendingArtifactModal.chatKey}:${pendingArtifactModal.messageId}`}
          initialConfig={pendingArtifactModal.config}
          selectedModelId={selectedModelId}
          selectedProvider={bot?.aiConfig?.primary?.provider ?? null}
          onStart={() => onArtifactStart?.(pendingArtifactModal.chatKey, pendingArtifactModal.messageId)}
          onCancel={() => onArtifactCancel?.(pendingArtifactModal.chatKey, pendingArtifactModal.messageId)}
          onClose={() => onArtifactDismiss?.()}
          onGenerated={(summary) => onArtifactGenerated?.(pendingArtifactModal.chatKey, pendingArtifactModal.messageId, summary)}
          onSubmitBackground={onArtifactSubmitBackground ? (payload) => onArtifactSubmitBackground(pendingArtifactModal.chatKey, pendingArtifactModal.messageId, payload) : undefined}
        />
      )}
    </div>
  );
}
