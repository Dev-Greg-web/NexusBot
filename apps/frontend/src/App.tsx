import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityRail, type ActiveAppView } from './components/ActivityRail';
import { ApprovalInboxDrawer } from './components/ApprovalInboxDrawer';
import { BotDetailsPanel } from './components/BotDetailsPanel';
import { BotModal, type BotModalMode } from './components/BotModal';
import { BotWorkspace } from './components/BotWorkspace';
import { CloudLoginScreen } from './components/CloudLoginScreen';
import { CommandPalette } from './components/CommandPalette';
import { ComputerUseBanner } from './components/computer-use/ComputerUseBanner';
import { ComputerUsePanel } from './components/computer-use/ComputerUsePanel';
import { DesktopControlHandoff } from './components/computer-use/DesktopControlHandoff';
import { ContextMenu } from './components/ContextMenu';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LearningStudioPanel } from './components/learning/LearningStudioPanel';
import { LiveQuotaBar } from './components/LiveQuotaBar';
import { MediaVaultPanel } from './components/media/MediaVaultPanel';
import { VideoStudioPanel } from './components/motion/VideoStudioPanel';
import { MissionControlPanel } from './components/MissionControlPanel';
import { MobileBottomNav } from './components/MobileBottomNav';
import { NotificationCenter } from './components/NotificationCenter';
import { PulsePanel } from './components/proactive/PulsePanel';
import { ScheduledTasksPanel } from './components/schedules/ScheduledTasksPanel';
import { SettingsModal, type SettingsTab } from './components/settings/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { AppUpdatesOverlay } from './components/updates/AppUpdatesOverlay';
import { useAppUpdater } from './components/updates/useAppUpdater';
import { WorkflowsPanel } from './components/workflows/WorkflowsPanel';
import { useActivitySync } from './hooks/useActivitySync';
import { useAgentsBootstrap } from './hooks/useAgentsBootstrap';
import { useBotChat } from './hooks/useBotChat';
import { useCrossViewNavigation } from './hooks/useCrossViewNavigation';
import { useWorkspaceAndApprovals } from './hooks/useWorkspaceAndApprovals';
import { toModelRef } from './services/models';
import { cloneBotAiConfig } from './types/ai';
import type { Bot, BotFormData, BotStatus, ThemeMode } from './types/bot';
import { createAgentApi, deleteAgentApi, fetchAgentsApi, updateAgentApi } from './utils/agentsApi';
import { fetchComputerUseStatus, reclaimDesktopControl, triggerEmergencyStop, type ComputerUseStatus } from './utils/computerUseApi';
import { resolveTargetModelId, splitEffortSuffix, type EffortLevel, type GroupedModel } from './utils/modelGrouping';
import { fetchNotificationsApi } from './utils/proactiveApi';
import { subscribeSse } from './utils/sseClient';
import { getEffortForModel, loadEffortByModelMap, loadSelectedModelSelection, loadTheme, saveEffortForModel, saveSelectedModelSelection, saveTheme } from './utils/storage';

interface ContextMenuState { bot: Bot; x: number; y: number; }
interface ModalState { isOpen: boolean; mode: BotModalMode; targetBot: Bot | null; }
const generateId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? `bot-${crypto.randomUUID()}` : `bot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

export default function App() {
  const [activeView, setActiveView] = useState<ActiveAppView>('chat');
  const [searchQuery, setSearchQuery] = useState('');
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('providers');
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [computerStatus, setComputerStatus] = useState<ComputerUseStatus | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [modal, setModal] = useState<ModalState>({ isOpen: false, mode: 'create', targetBot: null });
  const [deleteTarget, setDeleteTarget] = useState<Bot | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [modelSel, setModelSel] = useState(() => loadSelectedModelSelection());
  const [effortByModel, setEffortByModel] = useState<Record<string, EffortLevel>>(() => loadEffortByModelMap());
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('task'));
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const { bots, setBots, selectedBotId, setSelectedBotId, authRequired, authReady } = useAgentsBootstrap(showToast);
  const updater = useAppUpdater(authReady);
  const { workspaces, setWorkspaces, activeWorkspace, selectWorkspace, pendingApprovals, setPendingApprovals, isApprovalsOpen, setIsApprovalsOpen } = useWorkspaceAndApprovals(authReady);
  const { learningTarget, mediaTarget } = useCrossViewNavigation(setSelectedBotId, setActiveView, setFocusedTaskId);

  useEffect(() => { document.documentElement.classList.toggle('dark', theme === 'dark'); document.documentElement.style.colorScheme = theme; saveTheme(theme); }, [theme]);
  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current); }, []);

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const applyComputerStatus = (raw: unknown) => {
      if (active && raw && typeof raw === 'object' && 'settings' in raw) {
        setComputerStatus(raw as ComputerUseStatus);
      }
    };
    void fetchNotificationsApi(true).then((r) => { if (active) setUnreadNotifications(r.unreadCount); }).catch(() => {});
    void fetchComputerUseStatus().then((r) => applyComputerStatus(r?.status)).catch(() => {});
    const unsub = subscribeSse((data) => {
      if (data.type === 'notification.created') setUnreadNotifications((c) => c + 1);
      else if (data.type === 'notification.read') void fetchNotificationsApi(true).then((r) => { if (active) setUnreadNotifications(r.unreadCount); }).catch(() => {});
      else if (data.type?.startsWith('computer.')) void fetchComputerUseStatus().then((r) => applyComputerStatus(r?.status)).catch(() => {});
    });
    return () => { active = false; unsub(); };
  }, [authReady]);

  const handleEmergencyStop = useCallback(() => {
    void triggerEmergencyStop('Emergency stop from UI').then(() => showToast('Computer Use EMERGENCY STOP activated')).catch(() => {});
  }, [showToast]);

  const handleReclaimDesktop = useCallback(() => {
    void reclaimDesktopControl('Emergency reclaim hotkey Ctrl+Shift+F11').then(setComputerStatus).catch(() => {});
  }, []);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setIsCmdOpen((v) => !v); }
      if (e.ctrlKey && e.shiftKey && e.key === 'F11') { e.preventDefault(); handleReclaimDesktop(); }
      if (e.ctrlKey && e.shiftKey && e.key === 'F12') { e.preventDefault(); handleEmergencyStop(); }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [handleEmergencyStop, handleReclaimDesktop]);

  const selectedBot = useMemo(() => bots.find((b) => b.id === selectedBotId) ?? null, [bots, selectedBotId]);
  const openCreateModal = useCallback(() => setModal({ isOpen: true, mode: 'create', targetBot: null }), []);
  const openEditModal = useCallback((bot: Bot) => setModal({ isOpen: true, mode: 'edit', targetBot: bot }), []);
  const openIconModal = useCallback((bot: Bot) => setModal({ isOpen: true, mode: 'icon', targetBot: bot }), []);
  const openAiModal = useCallback((bot: Bot) => setModal({ isOpen: true, mode: 'ai', targetBot: bot }), []);
  const closeModal = useCallback(() => setModal((p) => ({ ...p, isOpen: false })), []);

  const handleModalSubmit = useCallback(async (data: BotFormData) => {
    const now = new Date().toISOString();
    try {
      if (modal.mode === 'create') {
        const created = await createAgentApi({ id: generateId(), ...data, aiConfig: cloneBotAiConfig(data.aiConfig), pinned: false, createdAt: now, updatedAt: now });
        setBots((p) => [created, ...p]); setSelectedBotId(created.id); setActiveView('chat');
        setModal((p) => ({ ...p, isOpen: false })); showToast(`Created "${created.name}"`);
        return;
      }
      if (modal.targetBot) {
        const updated = await updateAgentApi(modal.targetBot.id, { ...data, aiConfig: cloneBotAiConfig(data.aiConfig) });
        setBots((p) => p.map((b) => (b.id === updated.id ? updated : b)));
        setModal((p) => ({ ...p, isOpen: false }));
        showToast(modal.mode === 'icon' ? `Updated avatar for "${updated.name}"` : `Saved changes to "${updated.name}"`);
      }
    } catch (err) { showToast(err instanceof Error ? `Save failed: ${err.message}` : 'Failed to save bot to backend.'); }
  }, [modal.mode, modal.targetBot, setBots, setSelectedBotId, showToast]);

  const handleTogglePin = useCallback(async (bot: Bot) => {
    try {
      const updated = await updateAgentApi(bot.id, { pinned: !bot.pinned });
      setBots((p) => p.map((b) => (b.id === updated.id ? updated : b)));
      showToast(updated.pinned ? `Pinned "${updated.name}"` : `Unpinned "${updated.name}"`);
    } catch { showToast('Failed to update pin state.'); }
  }, [setBots, showToast]);

  const handleChangeStatus = useCallback(async (bot: Bot, status: BotStatus) => {
    try { const u = await updateAgentApi(bot.id, { status }); setBots((p) => p.map((b) => (b.id === u.id ? u : b))); } catch { showToast('Failed to update bot status.'); }
  }, [setBots, showToast]);

  const handleConfirmDelete = useCallback(async (bot: Bot) => {
    try {
      await deleteAgentApi(bot.id);
      const next = bots.filter((b) => b.id !== bot.id);
      setBots(next);
      if (selectedBotId === bot.id) { setSelectedBotId(next[0]?.id ?? null); if (!next.length) setIsDetailsOpen(false); }
      setDeleteTarget(null); showToast(`Deleted "${bot.name}"`);
    } catch { showToast('Failed to delete bot from backend.'); }
  }, [bots, selectedBotId, setBots, setSelectedBotId, showToast]);

  const handleToggleProactive = useCallback(async (bot: Bot) => {
    const nextProactive = !(bot.proactive !== false);
    try {
      const u = await updateAgentApi(bot.id, { proactive: nextProactive });
      setBots((p) => p.map((b) => (b.id === u.id ? u : b)));
      showToast(`${u.name}: Proactive ${nextProactive ? 'ON' : 'OFF'}`);
    } catch { showToast('Failed to update proactive mode.'); }
  }, [setBots, showToast]);

  const effectiveModelId = selectedBot?.aiConfig?.primary?.modelId ?? modelSel.baseModelId;
  const effectiveBaseModelId = effectiveModelId ? splitEffortSuffix(effectiveModelId).baseId : null;
  const effectiveEffort = getEffortForModel(effectiveBaseModelId, effortByModel) ?? (selectedBot?.aiConfig?.effort as EffortLevel | undefined) ?? modelSel.effort;
  const {
    messages, activeChatKey, isStreaming, workingBotIds,
    pendingArtifactModal, setPendingArtifactModal, markArtifactStarted, markArtifactCancelled, markArtifactGenerated, startBackgroundArtifact, reopenArtifactModal,
    sendMessage, cancelBotStream, deleteMessage, clearCurrentChat, startNewChat, selectThread, deleteThread, editAndRegenerate,
  } = useBotChat(selectedBot, effectiveModelId, effectiveEffort, activeWorkspace);
  const remoteWorkingBotIds = useActivitySync(authReady);
  const mergedWorkingBotIds = useMemo(() => [...new Set([...workingBotIds, ...remoteWorkingBotIds])], [workingBotIds, remoteWorkingBotIds]);

  const handleSelectModel = useCallback((model: GroupedModel, effort: EffortLevel | null) => {
    const targetId = resolveTargetModelId(model, effort);
    const baseId = model.baseModelId;
    setModelSel({ baseModelId: baseId, effort });
    if (effort) { setEffortByModel((p) => ({ ...p, [baseId]: effort })); saveEffortForModel(baseId, effort); }
    saveSelectedModelSelection(baseId, effort);
    if (!selectedBot) return;
    const cur = selectedBot.aiConfig?.primary;
    if (cur && cur.provider === model.providerId && splitEffortSuffix(cur.modelId).baseId === baseId && !model.availableEfforts.length) {
      if (effort !== (selectedBot.aiConfig?.effort ?? null)) {
        void updateAgentApi(selectedBot.id, { aiConfig: { ...cloneBotAiConfig(selectedBot.aiConfig), effort } }).then((u) => setBots((p) => p.map((b) => (b.id === u.id ? u : b)))).catch(() => {});
      }
      return;
    }
    void updateAgentApi(selectedBot.id, { aiConfig: { ...cloneBotAiConfig(selectedBot.aiConfig), primary: toModelRef(model, targetId) } })
      .then((u) => setBots((p) => p.map((b) => (b.id === u.id ? u : b))))
      .catch(() => showToast('Model changed locally, failed to sync to backend.'));
  }, [selectedBot, setBots, showToast]);

  const showComputerBanner = Boolean(computerStatus && typeof computerStatus === 'object' && (computerStatus.settings?.mode === 'full_autonomous' || computerStatus.controllingAgentName || computerStatus.paused || computerStatus.emergencyStopped));
  const toggleTheme = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);

  if (authRequired) return <CloudLoginScreen onSuccess={() => window.location.reload()} />;
  if (!authReady) return <div className="flex h-[100dvh] w-full items-center justify-center bg-[var(--nx-bg)] text-sm text-[var(--nx-text-muted)]">Ładowanie NEXUS...</div>;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--nx-bg)] text-[var(--nx-text)]">
      {showComputerBanner && computerStatus && (
        <ComputerUseBanner status={computerStatus} onStatusChange={setComputerStatus} onOpenPanel={() => setActiveView('computer')} />
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityRail
          activeView={activeView} theme={theme} unreadNotifications={unreadNotifications} pendingApprovals={pendingApprovals}
          emergencyStopped={Boolean(computerStatus?.emergencyStopped)}
          onSelectView={setActiveView} onOpenCommandPalette={() => setIsCmdOpen(true)}
          onOpenNotifications={() => setIsNotificationsOpen(true)} onOpenApprovals={() => setIsApprovalsOpen(true)} onToggleTheme={toggleTheme}
          onEmergencyStop={handleEmergencyStop} onOpenSettings={() => setIsSettingsOpen(true)}
        />
        <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {activeView === 'chat' && (
            <>
              <Sidebar
                bots={bots} selectedBotId={selectedBotId} workingBotIds={mergedWorkingBotIds}
                searchQuery={searchQuery} isMobileOpen={isMobileSidebarOpen}
                workspaces={workspaces} activeWorkspace={activeWorkspace} onSelectWorkspace={selectWorkspace} onWorkspacesChange={setWorkspaces}
                onSearchChange={setSearchQuery} onSelectBot={setSelectedBotId}
                onCreateBot={openCreateModal} onOpenContextMenu={(bot, x, y) => setContextMenu({ bot, x, y })}
                onCloseMobile={() => setIsMobileSidebarOpen(false)}
                appVersion={updater.currentVersion} onOpenAbout={() => { setSettingsTab('about'); setIsSettingsOpen(true); }}
              />
              <ErrorBoundary label="Workspace">
                <BotWorkspace
                  bot={selectedBot} bots={bots} defaultWorkspaceDir={activeWorkspace?.defaultDir ?? null} messages={messages} activeChatKey={activeChatKey} isStreaming={isStreaming} isDetailsOpen={isDetailsOpen}
                  selectedModelId={effectiveModelId} selectedEffort={effectiveEffort} onSelectModel={handleSelectModel}
                  onSelectBot={setSelectedBotId} onToggleProactive={handleToggleProactive}
                  focusedTaskId={focusedTaskId} onClearFocusedTask={() => setFocusedTaskId(null)}
                  onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)} onToggleDetails={() => setIsDetailsOpen((v) => !v)}
                  onEditBot={openEditModal} onCreateBot={openCreateModal} onSendMessage={sendMessage}
                  onStopGeneration={selectedBot ? () => cancelBotStream(selectedBot.id) : undefined}
                  onDeleteMessage={deleteMessage} onEditMessage={editAndRegenerate} onClearChat={clearCurrentChat} onNewChat={startNewChat} onSelectThread={selectThread} onDeleteThread={deleteThread}
                  pendingArtifactModal={pendingArtifactModal} onArtifactStart={markArtifactStarted} onArtifactCancel={markArtifactCancelled}
                  onArtifactDismiss={() => setPendingArtifactModal(null)} onArtifactGenerated={markArtifactGenerated}
                  onArtifactSubmitBackground={startBackgroundArtifact} onReopenArtifactConfig={reopenArtifactModal}
                />
              </ErrorBoundary>
              <BotDetailsPanel
                bot={selectedBot} isOpen={isDetailsOpen} onClose={() => setIsDetailsOpen(false)}
                onEdit={openEditModal} onConfigureAi={openAiModal} onChangeIcon={openIconModal}
                onTogglePin={handleTogglePin} onChangeStatus={handleChangeStatus} onDelete={setDeleteTarget}
              />
            </>
          )}
          {activeView === 'workflows' && <ErrorBoundary label="Workflows"><WorkflowsPanel activeWorkspace={activeWorkspace} onClose={() => setActiveView('chat')} /></ErrorBoundary>}
          {activeView === 'mission' && <ErrorBoundary label="Mission Control"><MissionControlPanel onSelectBot={(id) => { setSelectedBotId(id); setActiveView('chat'); }} /></ErrorBoundary>}
          {activeView === 'media' && <ErrorBoundary label="Media Vault"><MediaVaultPanel initialTarget={mediaTarget} /></ErrorBoundary>}
          {activeView === 'studio' && <ErrorBoundary label="Video Studio"><VideoStudioPanel /></ErrorBoundary>}
          {activeView === 'learning' && <ErrorBoundary label="Learning Studio"><LearningStudioPanel initialTarget={learningTarget} /></ErrorBoundary>}
          {activeView === 'schedules' && <ErrorBoundary label="Zaplanowane zadania"><ScheduledTasksPanel /></ErrorBoundary>}
          {activeView === 'pulse' && <ErrorBoundary label="Pulse"><PulsePanel /></ErrorBoundary>}
          {activeView === 'computer' && (
            <ErrorBoundary label="Computer Use">
              <ComputerUsePanel isOpen embedded bots={bots} onClose={() => setActiveView('chat')} onRefreshAgents={() => { void fetchAgentsApi().then(setBots).catch(() => {}); }} />
            </ErrorBoundary>
          )}
        </main>
      </div>
      <LiveQuotaBar
        workingCount={mergedWorkingBotIds.length} emergencyStoppedFallback={Boolean(computerStatus?.emergencyStopped)}
        onOpenCommandPalette={() => setIsCmdOpen(true)} onOpenConnectors={() => setIsSettingsOpen(true)} onOpenMissionControl={() => setActiveView('mission')}
      />
      <MobileBottomNav
        activeView={activeView} theme={theme} unreadNotifications={unreadNotifications} pendingApprovals={pendingApprovals} emergencyStopped={Boolean(computerStatus?.emergencyStopped)}
        onSelectView={setActiveView} onOpenCommandPalette={() => setIsCmdOpen(true)} onOpenNotifications={() => setIsNotificationsOpen(true)} onOpenApprovals={() => setIsApprovalsOpen(true)}
        onToggleTheme={toggleTheme} onEmergencyStop={handleEmergencyStop} onOpenSettings={() => setIsSettingsOpen(true)}
      />
      {contextMenu && (
        <ContextMenu bot={contextMenu.bot} x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} onOpen={(b) => { setSelectedBotId(b.id); setActiveView('chat'); }} onTogglePin={handleTogglePin} onEdit={openEditModal} onChangeIcon={openIconModal} onDelete={setDeleteTarget} />
      )}
      <CommandPalette
        isOpen={isCmdOpen} bots={bots} workspaces={workspaces} onClose={() => setIsCmdOpen(false)} onSelectView={setActiveView}
        onSelectBot={setSelectedBotId} onSelectWorkspace={selectWorkspace} onOpenSettings={() => setIsSettingsOpen(true)} onNewChat={() => { setActiveView('chat'); startNewChat(); }}
        onCreateBot={openCreateModal} onToggleTheme={toggleTheme} onReclaimDesktop={handleReclaimDesktop} onEmergencyStop={handleEmergencyStop}
      />
      <BotModal isOpen={modal.isOpen} mode={modal.mode} initialBot={modal.targetBot} onClose={closeModal} onSubmit={handleModalSubmit} />
      <DeleteConfirmModal bot={deleteTarget} onCancel={() => setDeleteTarget(null)} onConfirm={handleConfirmDelete} />
      <ErrorBoundary label="Settings"><SettingsModal isOpen={isSettingsOpen} initialTab={settingsTab} updater={updater} onClose={() => { setIsSettingsOpen(false); setSettingsTab('providers'); }} /></ErrorBoundary>
      <NotificationCenter isOpen={isNotificationsOpen} bots={bots} onClose={() => setIsNotificationsOpen(false)} onUnreadChange={setUnreadNotifications} onSelectAgent={(id) => { setSelectedBotId(id); setActiveView('chat'); }} />
      <ApprovalInboxDrawer isOpen={isApprovalsOpen} onClose={() => setIsApprovalsOpen(false)} onPendingCountChange={setPendingApprovals} />
      {toast && <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-20 md:bottom-10 left-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-[var(--nx-border-strong)] bg-[var(--nx-surface)] px-4 py-2 text-center text-[12.5px] font-medium text-[var(--nx-text)] shadow-lg shadow-black/25">{toast}</div>}
      <DesktopControlHandoff />
      <AppUpdatesOverlay updater={updater} />
    </div>
  );
}
