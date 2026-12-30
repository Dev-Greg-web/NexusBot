import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Camera,
  FolderPlus,
  Layers,
  Monitor,
  OctagonAlert,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Shield,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { Bot } from '../../types/bot';
import { apiFetch } from '../../utils/apiClient';
import { subscribeSse } from '../../utils/sseClient';
import {
  cancelComputerUse,
  captureDesktopScreenshot,
  clearComputerUseLogs,
  COMPUTER_USE_PERMISSIONS,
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
  type AgentAuthScope,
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

  const statusBadge = (ok: boolean, label: string) => (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
        ok
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
          : 'border-[var(--nx-border)] bg-[var(--nx-surface)] text-[var(--nx-text-muted)]'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-[var(--nx-text-muted)]'}`} />
      {label}
    </span>
  );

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

        {/* Connection Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/40 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {statusBadge(Boolean(status?.installed), status?.installed ? 'Installed' : 'Not Installed')}
            {statusBadge(Boolean(status?.running), status?.running ? 'Running' : 'Stopped')}
            {statusBadge(
              Boolean(status?.connected && (!status?.lifecycleState || status.lifecycleState === 'CONNECTED')),
              status?.connected && (!status?.lifecycleState || status.lifecycleState === 'CONNECTED')
                ? 'MCP Connected'
                : status?.lifecycleState === 'CONNECTING' || status?.lifecycleState === 'STARTING'
                  ? status.lifecycleState
                  : status?.lifecycleState === 'FAILED'
                    ? 'Failed'
                    : 'Disconnected',
            )}
            <span className="text-[11.5px] text-[var(--nx-text-muted)]">
              Tools: <strong className="text-[var(--nx-text)]">{status?.toolCount ?? 0}</strong> ({status?.deskMcpToolCount ?? 0} desk-mcp · {status?.localFsToolCount ?? 0} fs · {status?.localShellToolCount ?? 0} shell)
            </span>
            {status?.lastError && !status?.connected && (
              <span className="max-w-xs truncate rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] text-rose-300" title={status.lastError}>
                {status.lastError}
              </span>
            )}
            {status?.settings.mode === 'full_autonomous' && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-amber-300">
                FULL AUTONOMOUS
              </span>
            )}
            {status?.controllingAgentName && (
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300">
                Controlling: {status.controllingAgentName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!status?.connected ? (
              <>
                <button
                  type="button"
                  disabled={busy || Boolean(status?.emergencyStopped)}
                  onClick={() => void runAction(() => startDeskMcp())}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11.5px] font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Power className="h-3 w-3" /> Start
                </button>
                <button
                  type="button"
                  disabled={busy || Boolean(status?.emergencyStopped) || !status?.installed}
                  onClick={() => void runAction(() => reconnectDeskMcp())}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${busy || status?.reconnecting ? 'animate-spin' : ''}`} /> Reconnect
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy || Boolean(status?.emergencyStopped)}
                  onClick={() => void runAction(() => (status.paused ? resumeComputerUse() : pauseComputerUse()))}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {status.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                  {status.paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => cancelComputerUse())}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] cursor-pointer"
                >
                  <Square className="h-3 w-3" /> Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || Boolean(status?.emergencyStopped)}
                  onClick={() => void runAction(() => reconnectDeskMcp())}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Reconnect
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => stopDeskMcp())}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11.5px] font-medium text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                >
                  Stop
                </button>
              </>
            )}
          </div>
        </div>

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
          {status?.emergencyStopped && (
            <div role="alert" className="rounded-xl border border-rose-500/50 bg-rose-500/15 p-3.5 text-rose-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-bold">
                  <OctagonAlert className="h-4.5 w-4.5 text-rose-400" />
                  <span>STOPPED — Global Computer Use Lock Active</span>
                </div>
                <span className="rounded-full bg-rose-500/30 px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-rose-100">
                  All Agents Blocked
                </span>
              </div>
              <p className="mt-1 text-[12px] text-rose-200/90">
                No new desktop, mouse, keyboard, filesystem, or terminal actions can execute. Pending/queued actions have been cancelled.
                {status.emergencyReason ? ` Reason: ${status.emergencyReason}` : ''}
                {status.emergencyStoppedAt ? ` (${new Date(status.emergencyStoppedAt).toLocaleString()})` : ''}
              </p>
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-400">
              {error}
            </div>
          )}

          {approvals.length > 0 && (
            <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
              <p className="text-[12px] font-semibold text-amber-400">Pending Approvals ({approvals.length})</p>
              {approvals.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] p-2.5">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-medium text-[var(--nx-text)]">
                      {a.agentName} → <code>{a.toolName}</code>
                    </p>
                    <p className="text-[11.5px] text-[var(--nx-text-muted)]">{a.reason}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void runAction(() => resolveComputerUseApproval(a.id, true))}
                      className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-400 hover:bg-emerald-500/30 cursor-pointer"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAction(() => resolveComputerUseApproval(a.id, false))}
                      className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11.5px] font-semibold text-rose-400 hover:bg-rose-500/30 cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'desktop' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[12px] text-[var(--nx-text-muted)]">
                  <span>Active window: <strong className="text-[var(--nx-text)]">{status?.activeWindow ?? '—'}</strong></span>
                  <span className="mx-2">·</span>
                  <span>Resolution: <strong className="text-[var(--nx-text)]">{status?.screenResolution ?? '—'}</strong></span>
                  <span className="mx-2">·</span>
                  <span>Operation: <strong className="text-[var(--nx-text)]">{status?.currentOperation ?? 'Idle'}</strong></span>
                </div>
                <button
                  type="button"
                  disabled={busy || Boolean(status?.emergencyStopped)}
                  onClick={() => void runAction(() => captureDesktopScreenshot(0.75))}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5" /> Refresh Screenshot
                </button>
              </div>
              {status?.latestScreenshot ? (
                <div className="overflow-hidden rounded-xl border border-[var(--nx-border)] bg-black/40">
                  <img
                    src={status.latestScreenshot.dataUrl}
                    alt="Live Windows Desktop Screenshot"
                    className="max-h-[460px] w-full object-contain"
                  />
                  <div className="border-t border-[var(--nx-border)] px-3 py-1.5 text-[11px] text-[var(--nx-text-muted)]">
                    Captured: {new Date(status.latestScreenshot.capturedAt).toLocaleString()}
                  </div>
                </div>
              ) : (
                <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--nx-border)] bg-[var(--nx-surface)]/40 text-center">
                  <Monitor className="h-8 w-8 text-[var(--nx-text-muted)] opacity-50" />
                  <p className="mt-2 text-[13px] font-medium text-[var(--nx-text-secondary)]">No screenshot captured yet</p>
                  <p className="mt-1 text-[12px] text-[var(--nx-text-muted)]">Click "Refresh Screenshot" to capture the real Windows desktop.</p>
                </div>
              )}
              {status?.lastError && (
                <p className="text-[11.5px] text-rose-400">Last error: {status.lastError}</p>
              )}
              {status?.lastConnectedAt && (
                <p className="text-[11px] text-[var(--nx-text-muted)]">
                  Last successful connection: {new Date(status.lastConnectedAt).toLocaleString()}
                </p>
              )}
            </div>
          )}

          {tab === 'specializations' && (
            <SpecializationsTab specializations={status?.specializations ?? []} />
          )}

          {tab === 'permissions' && status && (
            <div className="space-y-5">
              <section className="space-y-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3">
                <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Cooperative Desktop Control</h3>
                <p className="text-[11.5px] text-[var(--nx-text-muted)]">Human input takes priority. An active desk-mcp action may only stop at its next safe boundary.</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {([
                    ['cooperative', 'COOPERATIVE', 'Wait for desktop idle before AI actions.'],
                    ['ai_control', 'AI CONTROL', 'Grant a temporary AI lease; human input still wins.'],
                    ['user_control', 'USER CONTROL', 'Block all new AI desktop actions.'],
                  ] as const).map(([id, title, description]) => (
                    <button key={id} type="button" disabled={busy} onClick={() => void handleDesktopControlModeChange(id)}
                      className={`rounded-lg border p-2 text-left ${status.settings.desktopControlMode === id ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-[var(--nx-border)]'}`}>
                      <span className="block text-[11px] font-semibold">{title}</span><span className="text-[10px] text-[var(--nx-text-muted)]">{description}</span>
                    </button>
                  ))}
                </div>
                {status.settings.desktopControlMode === 'cooperative' && <label className="flex items-center gap-2 text-[11.5px] text-[var(--nx-text-secondary)]">
                  Idle threshold (ms)
                  <input aria-label="Desktop idle threshold" type="number" min={500} max={30000} step={500} value={idleThresholdDraft}
                    onChange={(e) => setIdleThresholdDraft(Number(e.target.value))}
                    onBlur={() => { if (idleThresholdDraft >= 500 && idleThresholdDraft <= 30000) void runAction(() => updateComputerUseSettings({ desktopIdleThresholdMs: idleThresholdDraft })); }} />
                </label>}
                <p className="text-[11px] text-[var(--nx-text-muted)]">Control: {status.desktopControl?.state ?? 'IDLE'} · {status.desktopControl?.reason ?? 'No desktop lease is active.'}</p>
              </section>
              {/* Mode */}
              <div className="space-y-2">
                <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Operating Mode</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {([
                    ['observe_only', 'OBSERVE ONLY', 'Screenshots, windows, OCR/UIA only.'],
                    ['ask_before_action', 'ASK BEFORE ACTION', 'Approval required before mutating actions.'],
                    ['full_autonomous', 'FULL AUTONOMOUS', 'Independent desktop, file & shell execution without routine prompts.'],
                  ] as const).map(([id, title, desc]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => void handleModeChange(id)}
                      className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        status.settings.mode === id
                          ? id === 'full_autonomous'
                            ? 'border-amber-400/60 bg-amber-500/15'
                            : 'border-cyan-400/50 bg-cyan-500/10'
                          : 'border-[var(--nx-border)] bg-[var(--nx-surface)] hover:border-[var(--nx-border-strong)]'
                      }`}
                    >
                      <p className={`text-[12.5px] font-semibold ${id === 'full_autonomous' && status.settings.mode === id ? 'text-amber-300' : 'text-[var(--nx-text)]'}`}>{title}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">{desc}</p>
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center gap-2 text-[12px] text-[var(--nx-text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={status.settings.sensitiveApprovalRequired}
                      onChange={(e) => void runAction(() => updateComputerUseSettings({ sensitiveApprovalRequired: e.target.checked }))}
                    />
                    Keep approval boundary for consequential actions (installers, purchases, protected overwrites)
                  </label>
                  <label className="flex items-center gap-2 text-[12px] text-[var(--nx-text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={status.settings.terminalEnabled}
                      onChange={(e) => void runAction(() => updateComputerUseSettings({ terminalEnabled: e.target.checked }))}
                    />
                    Allow non-elevated PowerShell / terminal execution (<code>shell_exec</code>)
                  </label>
                  <label className="flex items-center gap-2 text-[12px] text-[var(--nx-text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={status.settings.allowAllUserDirs}
                      onChange={(e) => void runAction(() => updateComputerUseSettings({ allowAllUserDirs: e.target.checked }))}
                    />
                    Allow access to all user-accessible directories (system & secret paths remain hard-blocked)
                  </label>
                </div>
              </div>

              {/* Agent Authorization Scope */}
              <div className="space-y-2">
                <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Global Agent Authorization Scope</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {([
                    ['orchestrator_only', 'Orchestrator Only', 'Only NEXUS Orchestrator may control the computer.'],
                    ['selected', 'Selected Subagents', 'Orchestrator + explicitly checked subagents below.'],
                    ['all_agents', 'All Agents', 'Authorize all existing and future agents automatically.'],
                  ] as Array<[AgentAuthScope, string, string]>).map(([scopeId, label, desc]) => (
                    <button
                      key={scopeId}
                      type="button"
                      onClick={() => void runAction(() => updateComputerUseSettings({ agentAuthScope: scopeId }))}
                      className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                        status.settings.agentAuthScope === scopeId
                          ? 'border-cyan-400/50 bg-cyan-500/10'
                          : 'border-[var(--nx-border)] bg-[var(--nx-surface)] hover:border-[var(--nx-border-strong)]'
                      }`}
                    >
                      <p className="text-[12px] font-semibold text-[var(--nx-text)]">{label}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">{desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Approved directories */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Approved Directories</h3>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-cyan-300">
                    {status.settings.mode === 'full_autonomous' ? 'FULL AUTONOMOUS' : status.settings.mode.toUpperCase()}
                    {' · '}
                    {status.settings.approvedDirs.length} approved
                    {status.settings.allowAllUserDirs ? ' · Full Profile ON' : ''}
                  </span>
                </div>
                {profileDir && (() => {
                  const normProfile = profileDir.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
                  const profileApproved = status.settings.approvedDirs.some(
                    (d) => d.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '') === normProfile,
                  );
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-2 text-[12px]">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--nx-text)]">Personal Windows Profile</p>
                        <code className="truncate text-[11px] text-[var(--nx-text-muted)]">{profileDir}</code>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const nextDirs = profileApproved
                            ? status.settings.approvedDirs.filter((d) => d.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '') !== normProfile)
                            : [...new Set([...status.settings.approvedDirs, profileDir])];
                          void runAction(() => updateComputerUseSettings({ approvedDirs: nextDirs, allowAllUserDirs: !profileApproved }));
                        }}
                        className={`rounded-lg border px-3 py-1 text-[11.5px] font-semibold cursor-pointer ${
                          profileApproved
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                            : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20'
                        }`}
                      >
                        {profileApproved ? 'Authorized (Revoke)' : 'Authorize Profile'}
                      </button>
                    </div>
                  );
                })()}
                {suggestedDirs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedDirs.map((dir) => {
                      const norm = dir.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
                      const exists = status.settings.approvedDirs.some(
                        (d) => d.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '') === norm,
                      );
                      const label = dir.split(/[\\/]/).pop() || dir;
                      if (exists) return null;
                      return (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => void runAction(() => updateComputerUseSettings({ approvedDirs: [...new Set([...status.settings.approvedDirs, dir])] }))}
                          className="rounded-md border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 py-0.5 text-[11px] text-[var(--nx-text-secondary)] hover:border-cyan-400/50 hover:text-cyan-300 cursor-pointer"
                        >
                          + {label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newDir}
                    onChange={(e) => setNewDir(e.target.value)}
                    placeholder="C:\Users\...\Projects"
                    className="h-8.5 flex-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 text-[12.5px] text-[var(--nx-text)] outline-none focus:border-cyan-400/50"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddDir()}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>
                <div className="space-y-1.5">
                  {status.settings.approvedDirs.map((dir) => (
                    <div key={dir} className="flex items-center justify-between rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-1.5 text-[12px]">
                      <code className="truncate text-[var(--nx-text-secondary)]">{dir}</code>
                      <button
                        type="button"
                        onClick={() => void handleRemoveDir(dir)}
                        className="ml-2 text-[var(--nx-text-muted)] hover:text-rose-400 cursor-pointer"
                        aria-label={`Remove ${dir}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Per-agent permissions */}
              <div className="space-y-2">
                <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Agent Permissions</h3>
                <div className="overflow-x-auto rounded-xl border border-[var(--nx-border)]">
                  <table className="w-full text-left text-[11.5px]">
                    <thead className="border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/70 text-[var(--nx-text-muted)]">
                      <tr>
                        <th className="px-3 py-2 font-medium">Agent</th>
                        {COMPUTER_USE_PERMISSIONS.map((p) => (
                          <th key={p.key} className="px-2 py-2 text-center font-medium">{p.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--nx-border)]">
                      {bots.map((bot) => (
                        <tr key={bot.id}>
                          <td className="px-3 py-2 font-medium text-[var(--nx-text)]">{bot.name}</td>
                          {COMPUTER_USE_PERMISSIONS.map((p) => (
                            <td key={p.key} className="px-2 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={bot.permissions?.[p.key] === true}
                                onChange={() => void handleTogglePerm(bot, p.key)}
                                className="cursor-pointer"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'logs' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Activity Log</h3>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] text-[var(--nx-text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction(() => clearComputerUseLogs())}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11.5px] text-rose-400 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              {logs.length === 0 ? (
                <p className="py-8 text-center text-[12.5px] text-[var(--nx-text-muted)]">No Computer Use activity recorded yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[var(--nx-border)]">
                  <table className="w-full text-left text-[11.5px]">
                    <thead className="border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/70 text-[var(--nx-text-muted)]">
                      <tr>
                        <th className="px-3 py-2 font-medium">Time</th>
                        <th className="px-3 py-2 font-medium">Agent</th>
                        <th className="px-3 py-2 font-medium">Task</th>
                        <th className="px-3 py-2 font-medium">Tool</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--nx-border)]">
                      {logs.map((l) => (
                        <tr key={l.id}>
                          <td className="whitespace-nowrap px-3 py-2 text-[var(--nx-text-muted)]">
                            {new Date(l.createdAt).toLocaleTimeString()}
                          </td>
                          <td className="px-3 py-2 text-[var(--nx-text)]">{l.agentName}</td>
                          <td className="px-3 py-2 font-mono text-[10.5px] text-[var(--nx-text-muted)]">{l.taskId ?? '—'}</td>
                          <td className="px-3 py-2 font-mono text-cyan-300">{l.toolName}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                l.status === 'verified'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : l.status === 'executed'
                                    ? 'bg-cyan-500/15 text-cyan-300'
                                    : l.status === 'blocked'
                                      ? 'bg-amber-500/15 text-amber-400'
                                      : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {l.status}
                            </span>
                          </td>
                          <td className="max-w-xs truncate px-3 py-2 text-[var(--nx-text-muted)]">
                            {l.error || l.resultSummary || l.actionSummary}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
