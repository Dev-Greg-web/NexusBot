import { useCallback, useEffect, useState } from 'react';
import { Activity, Layers, Monitor, OctagonAlert, RotateCcw, Shield, X } from 'lucide-react';
import { ComputerUseAlerts } from './ComputerUseAlerts';
import { ComputerUseConnectionBar } from './ComputerUseConnectionBar';
import { ComputerUseDesktopTab } from './ComputerUseDesktopTab';
import { ComputerUseLogsTab } from './ComputerUseLogsTab';
import { ComputerUsePermissionsTab } from './ComputerUsePermissionsTab';
import type { Bot } from '../../types/bot';
import { apiFetch } from '../../utils/apiClient';
import { subscribeSse } from '../../utils/sseClient';
import {
  cancelComputerUse,
  captureDesktopScreenshot,
  clearComputerUseLogs,
  fetchComputerUseLogs,
  fetchComputerUseStatus,
  pauseComputerUse,
  reconnectDeskMcp,
  resetEmergencyStop,
  resolveComputerUseApproval,
  resumeComputerUse,
  startDeskMcp,
  stopDeskMcp,
  triggerEmergencyStop,
  updateAgentComputerPermissions,
  updateComputerUseSettings,
  type ComputerUseLog,
  type ComputerUseMode,
  type DesktopControlMode,
  type ComputerUsePermission,
  type ComputerUseStatus,
  type PendingApproval,
} from '../../utils/computerUseApi';
import { SpecializationsTab } from './SpecializationsTab';

interface ComputerUsePanelProps {
  isOpen: boolean;
  embedded?: boolean;
  bots: Bot[];
  onClose: () => void;
  onRefreshAgents?: () => void;
}

type TabId = 'desktop' | 'specializations' | 'permissions' | 'logs';

export function ComputerUsePanel({ isOpen, embedded = false, bots, onClose, onRefreshAgents }: ComputerUsePanelProps) {
  const [tab, setTab] = useState<TabId>('desktop');
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [cloudUnavailable, setCloudUnavailable] = useState(false);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [logs, setLogs] = useState<ComputerUseLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newDir, setNewDir] = useState('');
  const [profileDir, setProfileDir] = useState<string>('');
  const [suggestedDirs, setSuggestedDirs] = useState<string[]>([]);
  const [idleThresholdDraft, setIdleThresholdDraft] = useState(2000);

  const loadAll = useCallback(async () => {
    try {
      const [st, lg, cfg] = await Promise.all([
        fetchComputerUseStatus(),
        fetchComputerUseLogs(100),
        apiFetch('/api/computer-use/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (!st?.status || typeof st.status !== 'object' || !('settings' in st.status)) {
        setCloudUnavailable(true);
        setStatus(null);
        setApprovals([]);
        setLogs([]);
        setError(null);
        return;
      }
      setCloudUnavailable(false);
      setStatus(st.status);
      setIdleThresholdDraft(st.status.settings?.desktopIdleThresholdMs ?? 2000);
      setApprovals(st.approvals);
      setLogs(lg);
      if (cfg && typeof cfg.profileDir === 'string') setProfileDir(cfg.profileDir);
      if (cfg && Array.isArray(cfg.suggestedDirs)) setSuggestedDirs(cfg.suggestedDirs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backend unavailable.');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadAll();
    const unsubscribe = subscribeSse((data) => {
      if (data.type?.startsWith('computer.')) {
        void loadAll();
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, loadAll, onClose]);

  if (!isOpen) return null;

  const runAction = async (fn: () => Promise<ComputerUseStatus | void>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res) setStatus(res);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDir = async () => {
    const trimmed = newDir.trim();
    if (!trimmed || !status) return;
    const nextDirs = [...new Set([...status.settings.approvedDirs, trimmed])];
    await runAction(() => updateComputerUseSettings({ approvedDirs: nextDirs }));
    setNewDir('');
  };

  const handleRemoveDir = async (dir: string) => {
    if (!status) return;
    const nextDirs = status.settings.approvedDirs.filter((d) => d !== dir);
    await runAction(() => updateComputerUseSettings({ approvedDirs: nextDirs }));
  };

  const handleModeChange = async (mode: ComputerUseMode) => {
    await runAction(() => updateComputerUseSettings({ mode }));
  };

  const handleDesktopControlModeChange = async (desktopControlMode: DesktopControlMode) => {
    await runAction(() => updateComputerUseSettings({ desktopControlMode }));
  };

  const handleTogglePerm = async (bot: Bot, perm: ComputerUsePermission) => {
    const current = bot.permissions?.[perm] === true;
    await runAction(async () => {
      await updateAgentComputerPermissions(bot.id, { [perm]: !current });
      onRefreshAgents?.();
    });
  };

  const wrapperCls = embedded
    ? 'relative flex h-full w-full flex-col overflow-hidden bg-[var(--nx-bg)]'
    : 'fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5';
  const cardCls = embedded
    ? 'relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--nx-panel)]'
    : 'relative z-10 flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-panel)] shadow-2xl shadow-black/40';

  return (
    <div className={wrapperCls} role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : 'true'}>
      {!embedded && <div className="fixed inset-0 bg-black/60 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />}
      <div className={cardCls}>
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--nx-border)] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-400">
              <Monitor className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--nx-text)]">Computer Use (desk-mcp)</h2>
              <p className="text-[12px] text-[var(--nx-text-muted)]">
                Local Windows 11 desktop automation · Hotkey: {status?.settings?.emergencyHotkey ?? 'Ctrl+Shift+F12'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {status?.emergencyStopped ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => resetEmergencyStop())}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 text-[12px] font-semibold text-amber-400 hover:bg-amber-500/25 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => triggerEmergencyStop('Manual Emergency Stop from UI'))}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 text-[12px] font-semibold text-rose-400 hover:bg-rose-500/25 cursor-pointer"
              >
                <OctagonAlert className="h-3.5 w-3.5" /> Emergency Stop
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Computer Use"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <ComputerUseConnectionBar
          status={status}
          busy={busy}
          onStart={() => void runAction(() => startDeskMcp())}
          onReconnect={() => void runAction(() => reconnectDeskMcp())}
          onPauseToggle={() => void runAction(() => (status?.paused ? resumeComputerUse() : pauseComputerUse()))}
          onCancel={() => void runAction(() => cancelComputerUse())}
          onStop={() => void runAction(() => stopDeskMcp())}
        />

        {/* Tabs */}
        {cloudUnavailable ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <Monitor className="h-10 w-10 text-zinc-500" />
            <p className="text-[14px] font-semibold text-[var(--nx-text)]">
              Sterowanie pulpitem jest dostępne tylko w aplikacji lokalnej Windows
            </p>
            <p className="max-w-md text-[12.5px] text-[var(--nx-text-muted)]">
              W trybie chmurowym (`Render`) narzędzia desktopowe `desk-mcp` są bezpiecznie wyłączone. Czat, agenci, Workflows, generowanie artefaktów i Media Vault działają normalnie.
            </p>
          </div>
        ) : (
        <>
        <div className="flex shrink-0 gap-1 border-b border-[var(--nx-border)] px-5 py-2">
          {([
            ['desktop', 'Desktop View', Monitor],
            ['specializations', `Specializations (${status?.specializations?.length ?? 0})`, Layers],
            ['permissions', 'Permissions', Shield],
            ['logs', `Activity Log (${logs.length})`, Activity],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-[var(--nx-surface-active)] text-[var(--nx-text)]'
                  : 'text-[var(--nx-text-secondary)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="nx-scroll flex-1 overflow-y-auto p-5 space-y-4">
          <ComputerUseAlerts
            status={status}
            error={error}
            approvals={approvals}
            onResolve={(id, approve) => void runAction(() => resolveComputerUseApproval(id, approve))}
          />

          {tab === 'desktop' && (
            <ComputerUseDesktopTab
              status={status}
              busy={busy}
              onRefreshScreenshot={() => void runAction(() => captureDesktopScreenshot(0.75))}
            />
          )}

          {tab === 'specializations' && (
            <SpecializationsTab specializations={status?.specializations ?? []} />
          )}

          {tab === 'permissions' && status && (
            <ComputerUsePermissionsTab
              status={status}
              bots={bots}
              busy={busy}
              newDir={newDir}
              setNewDir={setNewDir}
              idleThresholdDraft={idleThresholdDraft}
              setIdleThresholdDraft={setIdleThresholdDraft}
              profileDir={profileDir}
              suggestedDirs={suggestedDirs}
              onDesktopControlModeChange={(mode) => void handleDesktopControlModeChange(mode)}
              onModeChange={(mode) => void handleModeChange(mode)}
              onUpdateSettings={(patch) => void runAction(() => updateComputerUseSettings(patch))}
              onAddDir={() => void handleAddDir()}
              onRemoveDir={(dir) => void handleRemoveDir(dir)}
              onTogglePerm={(bot, key) => void handleTogglePerm(bot, key as ComputerUsePermission)}
            />
          )}

          {tab === 'logs' && (
            <ComputerUseLogsTab
              logs={logs}
              onRefresh={() => void loadAll()}
              onClear={() => void runAction(() => clearComputerUseLogs())}
            />
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
