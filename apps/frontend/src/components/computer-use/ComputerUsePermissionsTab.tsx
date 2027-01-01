import { FolderPlus, Trash2 } from 'lucide-react';
import type { Bot } from '../../types/bot';
import type { AgentAuthScope, ComputerUseMode, ComputerUseStatus, DesktopControlMode } from '../../utils/computerUseApi';

export const COMPUTER_USE_PERMISSIONS: Array<{ key: string; label: string }> = [
  { key: 'computer.screen.read', label: 'Screen' },
  { key: 'computer.windows.control', label: 'Windows' },
  { key: 'computer.mouse', label: 'Mouse' },
  { key: 'computer.keyboard', label: 'Keyboard' },
  { key: 'computer.apps.launch', label: 'Apps' },
  { key: 'computer.files.read', label: 'Read' },
  { key: 'computer.files.write', label: 'Write' },
  { key: 'computer.files.delete', label: 'Delete' },
  { key: 'computer.terminal', label: 'Shell' },
  { key: 'computer.browser', label: 'Browser' },
];

export function ComputerUsePermissionsTab(props: {
  status: ComputerUseStatus;
  bots: Bot[];
  busy: boolean;
  newDir: string;
  setNewDir: (val: string) => void;
  idleThresholdDraft: number;
  setIdleThresholdDraft: (val: number) => void;
  profileDir: string;
  suggestedDirs: string[];
  onDesktopControlModeChange: (mode: DesktopControlMode) => void;
  onModeChange: (mode: ComputerUseMode) => void;
  onUpdateSettings: (patch: Record<string, unknown>) => void;
  onAddDir: () => void;
  onRemoveDir: (dir: string) => void;
  onTogglePerm: (bot: Bot, key: string) => void;
}) {
  const {
    status, bots, busy, newDir, setNewDir, idleThresholdDraft, setIdleThresholdDraft,
    profileDir, suggestedDirs, onDesktopControlModeChange, onModeChange,
    onUpdateSettings, onAddDir, onRemoveDir, onTogglePerm,
  } = props;
  const norm = (s: string) => s.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  return (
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
            <button key={id} type="button" disabled={busy} onClick={() => onDesktopControlModeChange(id)}
              className={`rounded-lg border p-2 text-left cursor-pointer ${status.settings.desktopControlMode === id ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-[var(--nx-border)]'}`}>
              <span className="block text-[11px] font-semibold">{title}</span>
              <span className="text-[10px] text-[var(--nx-text-muted)]">{description}</span>
            </button>
          ))}
        </div>
        {status.settings.desktopControlMode === 'cooperative' && (
          <label className="flex items-center gap-2 text-[11.5px] text-[var(--nx-text-secondary)]">
            Idle threshold (ms)
            <input aria-label="Desktop idle threshold" type="number" min={500} max={30000} step={500} value={idleThresholdDraft}
              onChange={(e) => setIdleThresholdDraft(Number(e.target.value))}
              onBlur={() => { if (idleThresholdDraft >= 500 && idleThresholdDraft <= 30000) onUpdateSettings({ desktopIdleThresholdMs: idleThresholdDraft }); }} />
          </label>
        )}
        <p className="text-[11px] text-[var(--nx-text-muted)]">Control: {status.desktopControl?.state ?? 'IDLE'} · {status.desktopControl?.reason ?? 'No desktop lease is active.'}</p>
      </section>

      <div className="space-y-2">
        <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Operating Mode</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {([
            ['observe_only', 'OBSERVE ONLY', 'Screenshots, windows, OCR/UIA only.'],
            ['ask_before_action', 'ASK BEFORE ACTION', 'Approval required before mutating actions.'],
            ['full_autonomous', 'FULL AUTONOMOUS', 'Independent desktop, file & shell execution without routine prompts.'],
          ] as const).map(([id, title, desc]) => (
            <button key={id} type="button" onClick={() => onModeChange(id)}
              className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${status.settings.mode === id ? (id === 'full_autonomous' ? 'border-amber-400/60 bg-amber-500/15' : 'border-cyan-400/50 bg-cyan-500/10') : 'border-[var(--nx-border)] bg-[var(--nx-surface)] hover:border-[var(--nx-border-strong)]'}`}>
              <p className={`text-[12.5px] font-semibold ${id === 'full_autonomous' && status.settings.mode === id ? 'text-amber-300' : 'text-[var(--nx-text)]'}`}>{title}</p>
              <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">{desc}</p>
            </button>
          ))}
        </div>
        <div className="space-y-1.5 pt-1 text-[12px] text-[var(--nx-text-secondary)]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={status.settings.sensitiveApprovalRequired} onChange={(e) => onUpdateSettings({ sensitiveApprovalRequired: e.target.checked })} />
            Keep approval boundary for consequential actions (installers, purchases, protected overwrites)
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={status.settings.terminalEnabled} onChange={(e) => onUpdateSettings({ terminalEnabled: e.target.checked })} />
            Allow non-elevated PowerShell / terminal execution (<code>shell_exec</code>)
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={status.settings.allowAllUserDirs} onChange={(e) => onUpdateSettings({ allowAllUserDirs: e.target.checked })} />
            Allow access to all user-accessible directories (system & secret paths remain hard-blocked)
          </label>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Global Agent Authorization Scope</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {([
            ['orchestrator_only', 'Orchestrator Only', 'Only NEXUS Orchestrator may control the computer.'],
            ['selected', 'Selected Subagents', 'Orchestrator + explicitly checked subagents below.'],
            ['all_agents', 'All Agents', 'Authorize all existing and future agents automatically.'],
          ] as Array<[AgentAuthScope, string, string]>).map(([scopeId, label, desc]) => (
            <button key={scopeId} type="button" onClick={() => onUpdateSettings({ agentAuthScope: scopeId })}
              className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${status.settings.agentAuthScope === scopeId ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-[var(--nx-border)] bg-[var(--nx-surface)] hover:border-[var(--nx-border-strong)]'}`}>
              <p className="text-[12px] font-semibold text-[var(--nx-text)]">{label}</p>
              <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">{desc}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Approved Directories</h3>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-cyan-300">
            {status.settings.mode === 'full_autonomous' ? 'FULL AUTONOMOUS' : status.settings.mode.toUpperCase()} · {status.settings.approvedDirs.length} approved{status.settings.allowAllUserDirs ? ' · Full Profile ON' : ''}
          </span>
        </div>
        {profileDir && (() => {
          const profileApproved = status.settings.approvedDirs.some((d) => norm(d) === norm(profileDir));
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-2 text-[12px]">
              <div className="min-w-0">
                <p className="font-medium text-[var(--nx-text)]">Personal Windows Profile</p>
                <code className="truncate text-[11px] text-[var(--nx-text-muted)]">{profileDir}</code>
              </div>
              <button type="button" disabled={busy} onClick={() => {
                const nextDirs = profileApproved
                  ? status.settings.approvedDirs.filter((d) => norm(d) !== norm(profileDir))
                  : [...new Set([...status.settings.approvedDirs, profileDir])];
                onUpdateSettings({ approvedDirs: nextDirs, allowAllUserDirs: !profileApproved });
              }} className={`rounded-lg border px-3 py-1 text-[11.5px] font-semibold cursor-pointer ${profileApproved ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'}`}>
                {profileApproved ? 'Authorized (Revoke)' : 'Authorize Profile'}
              </button>
            </div>
          );
        })()}
        {suggestedDirs.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestedDirs.map((dir) => {
              if (status.settings.approvedDirs.some((d) => norm(d) === norm(dir))) return null;
              return (
                <button key={dir} type="button" onClick={() => onUpdateSettings({ approvedDirs: [...new Set([...status.settings.approvedDirs, dir])] })}
                  className="rounded-md border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 py-0.5 text-[11px] text-[var(--nx-text-secondary)] hover:border-cyan-400/50 hover:text-cyan-300 cursor-pointer">
                  + {dir.split(/[\\/]/).pop() || dir}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex gap-2">
          <input type="text" value={newDir} onChange={(e) => setNewDir(e.target.value)} placeholder="C:\Users\...\Projects"
            className="h-8.5 flex-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 text-[12.5px] text-[var(--nx-text)] outline-none focus:border-cyan-400/50" />
          <button type="button" onClick={onAddDir} className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer">
            <FolderPlus className="h-3.5 w-3.5" /> Add
          </button>
        </div>
        <div className="space-y-1.5">
          {status.settings.approvedDirs.map((dir) => (
            <div key={dir} className="flex items-center justify-between rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-1.5 text-[12px]">
              <code className="truncate text-[var(--nx-text-secondary)]">{dir}</code>
              <button type="button" onClick={() => onRemoveDir(dir)} className="ml-2 text-[var(--nx-text-muted)] hover:text-rose-400 cursor-pointer" aria-label={`Remove ${dir}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Agent Permissions</h3>
        <div className="overflow-x-auto rounded-xl border border-[var(--nx-border)]">
          <table className="w-full text-left text-[11.5px]">
            <thead className="border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/70 text-[var(--nx-text-muted)]">
              <tr>
                <th className="px-3 py-2 font-medium">Agent</th>
                {COMPUTER_USE_PERMISSIONS.map((p) => <th key={p.key} className="px-2 py-2 text-center font-medium">{p.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nx-border)]">
              {bots.map((bot) => (
                <tr key={bot.id}>
                  <td className="px-3 py-2 font-medium text-[var(--nx-text)]">{bot.name}</td>
                  {COMPUTER_USE_PERMISSIONS.map((p) => (
                    <td key={p.key} className="px-2 py-2 text-center">
                      <input type="checkbox" checked={bot.permissions?.[p.key] === true} onChange={() => onTogglePerm(bot, p.key)} className="cursor-pointer" />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
