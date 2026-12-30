import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { redactComputerUseArgs } from './computerUseRedaction.ts';
import type {
  AgentAuthScope,
  ComputerActionStatus,
  ComputerToolSource,
  ComputerUseLogEntry,
  ComputerUseMode,
  ComputerUseSettings,
  DesktopControlMode,
} from '../../shared/contracts/computerUseTypes.ts';
import { getDefaultApprovedDirs } from './localFileService.ts';

interface SettingsRow {
  id: number;
  mode: string;
  approved_dirs_json: string;
  sensitive_approval_required: number;
  emergency_hotkey: string;
  allow_all_user_dirs?: number;
  agent_auth_scope?: string;
  terminal_enabled?: number;
  desktop_control_mode?: string;
  desktop_idle_threshold_ms?: number;
  updated_at: string;
}

interface LogRow {
  id: string;
  agent_id: string;
  agent_name: string;
  task_id?: string | null;
  tool_name: string;
  source: string;
  action_summary: string;
  args_json: string;
  status: string;
  verified: number;
  result_summary: string | null;
  error: string | null;
  created_at: string;
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function normalizeMode(raw?: string): ComputerUseMode {
  if (raw === 'observe_only') return 'observe_only';
  if (raw === 'full_autonomous' || raw === 'autonomous') return 'full_autonomous';
  return 'ask_before_action';
}

function normalizeScope(raw?: string): AgentAuthScope {
  if (raw === 'orchestrator_only' || raw === 'all_agents') return raw;
  return 'selected';
}

function normalizeDesktopMode(raw?: string): DesktopControlMode {
  return raw === 'ai_control' || raw === 'user_control' ? raw : 'cooperative';
}

function normalizeIdleThreshold(raw?: number): number {
  return Number.isFinite(raw) ? Math.min(30_000, Math.max(500, Math.round(raw!))) : 2000;
}

export class ComputerUseRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getSettings(): ComputerUseSettings {
    const row = this.db
      .prepare('SELECT * FROM computer_use_settings WHERE id = 1')
      .get() as SettingsRow | undefined;

    if (!row) {
      const defaults: ComputerUseSettings = {
        mode: 'ask_before_action',
        approvedDirs: getDefaultApprovedDirs(),
        sensitiveApprovalRequired: true,
        emergencyHotkey: 'Ctrl+Shift+F12',
        allowAllUserDirs: false,
        agentAuthScope: 'selected',
        terminalEnabled: true,
        desktopControlMode: 'cooperative',
        desktopIdleThresholdMs: 2000,
        updatedAt: new Date().toISOString(),
      };
      this.db
        .prepare(
          `INSERT OR IGNORE INTO computer_use_settings
            (id, mode, approved_dirs_json, sensitive_approval_required, emergency_hotkey, allow_all_user_dirs, agent_auth_scope, terminal_enabled, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          defaults.mode,
          JSON.stringify(defaults.approvedDirs),
          defaults.sensitiveApprovalRequired ? 1 : 0,
          defaults.emergencyHotkey,
          defaults.allowAllUserDirs ? 1 : 0,
          defaults.agentAuthScope,
          defaults.terminalEnabled ? 1 : 0,
          defaults.updatedAt,
        );
      return defaults;
    }

    return {
      mode: normalizeMode(row.mode),
      approvedDirs: safeParseStringArray(row.approved_dirs_json),
      sensitiveApprovalRequired: row.sensitive_approval_required !== 0,
      emergencyHotkey: row.emergency_hotkey || 'Ctrl+Shift+F12',
      allowAllUserDirs: Boolean(row.allow_all_user_dirs),
      agentAuthScope: normalizeScope(row.agent_auth_scope),
      terminalEnabled: row.terminal_enabled !== 0,
      desktopControlMode: normalizeDesktopMode(row.desktop_control_mode),
      desktopIdleThresholdMs: normalizeIdleThreshold(row.desktop_idle_threshold_ms),
      updatedAt: row.updated_at,
    };
  }

  updateSettings(patch: Partial<ComputerUseSettings>): ComputerUseSettings {
    const current = this.getSettings();
    const nextMode: ComputerUseMode =
      patch.mode !== undefined ? normalizeMode(patch.mode) : current.mode;
    const nextDirs = Array.isArray(patch.approvedDirs)
      ? [
          ...new Set(
            patch.approvedDirs
              .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
              .map((d) => d.trim()),
          ),
        ]
      : current.approvedDirs;
    const nextSensitive =
      typeof patch.sensitiveApprovalRequired === 'boolean'
        ? patch.sensitiveApprovalRequired
        : current.sensitiveApprovalRequired;
    const nextHotkey =
      typeof patch.emergencyHotkey === 'string' && patch.emergencyHotkey.trim()
        ? patch.emergencyHotkey.trim()
        : current.emergencyHotkey;
    const nextAllowAll =
      typeof patch.allowAllUserDirs === 'boolean'
        ? patch.allowAllUserDirs
        : current.allowAllUserDirs;
    const nextScope: AgentAuthScope =
      patch.agentAuthScope !== undefined
        ? normalizeScope(patch.agentAuthScope)
        : current.agentAuthScope;
    const nextTerminal =
      typeof patch.terminalEnabled === 'boolean'
        ? patch.terminalEnabled
        : current.terminalEnabled;
    const nextDesktopMode = patch.desktopControlMode ? normalizeDesktopMode(patch.desktopControlMode) : current.desktopControlMode;
    const nextIdleThreshold = patch.desktopIdleThresholdMs === undefined
      ? current.desktopIdleThresholdMs
      : normalizeIdleThreshold(patch.desktopIdleThresholdMs);
    const updatedAt = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE computer_use_settings
         SET mode = ?, approved_dirs_json = ?, sensitive_approval_required = ?, emergency_hotkey = ?,
             allow_all_user_dirs = ?, agent_auth_scope = ?, terminal_enabled = ?, desktop_control_mode = ?, desktop_idle_threshold_ms = ?, updated_at = ?
         WHERE id = 1`,
      )
      .run(
        nextMode,
        JSON.stringify(nextDirs),
        nextSensitive ? 1 : 0,
        nextHotkey,
        nextAllowAll ? 1 : 0,
        nextScope,
        nextTerminal ? 1 : 0,
        nextDesktopMode,
        nextIdleThreshold,
        updatedAt,
      );

    return {
      mode: nextMode,
      approvedDirs: nextDirs,
      sensitiveApprovalRequired: nextSensitive,
      emergencyHotkey: nextHotkey,
      allowAllUserDirs: nextAllowAll,
      agentAuthScope: nextScope,
      terminalEnabled: nextTerminal,
      desktopControlMode: nextDesktopMode,
      desktopIdleThresholdMs: nextIdleThreshold,
      updatedAt,
    };
  }

  appendLog(entry: {
    agentId: string;
    agentName: string;
    taskId?: string;
    toolName: string;
    source: ComputerToolSource;
    actionSummary: string;
    args: Record<string, unknown>;
    status: ComputerActionStatus;
    verified: boolean;
    resultSummary?: string;
    error?: string;
  }): ComputerUseLogEntry {
    const id = `cu-${randomUUID()}`;
    const createdAt = new Date().toISOString();
    const argsJson = JSON.stringify(redactComputerUseArgs(entry.toolName, entry.args)).slice(0, 4000);
    const resultSummary = entry.resultSummary?.slice(0, 1000);
    const error = entry.error?.slice(0, 1000);

    this.db
      .prepare(
        `INSERT INTO computer_use_logs
          (id, agent_id, agent_name, task_id, tool_name, source, action_summary, args_json, status, verified, result_summary, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entry.agentId,
        entry.agentName,
        entry.taskId ?? null,
        entry.toolName,
        entry.source,
        entry.actionSummary.slice(0, 400),
        argsJson,
        entry.status,
        entry.verified ? 1 : 0,
        resultSummary ?? null,
        error ?? null,
        createdAt,
      );

    return {
      id,
      agentId: entry.agentId,
      agentName: entry.agentName,
      taskId: entry.taskId,
      toolName: entry.toolName,
      source: entry.source,
      actionSummary: entry.actionSummary,
      argsJson,
      status: entry.status,
      verified: entry.verified,
      resultSummary,
      error,
      createdAt,
    };
  }

  listLogs(limit = 100): ComputerUseLogEntry[] {
    const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
    const rows = this.db
      .prepare('SELECT * FROM computer_use_logs ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as unknown as LogRow[];
    return rows.map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      taskId: r.task_id ?? undefined,
      toolName: r.tool_name,
      source:
        r.source === 'local_fs'
          ? 'local_fs'
          : r.source === 'local_shell'
            ? 'local_shell'
            : 'desk_mcp',
      actionSummary: r.action_summary,
      argsJson: r.args_json,
      status: r.status as ComputerActionStatus,
      verified: r.verified !== 0,
      resultSummary: r.result_summary ?? undefined,
      error: r.error ?? undefined,
      createdAt: r.created_at,
    }));
  }

  clearLogs(): void {
    this.db.prepare('DELETE FROM computer_use_logs').run();
  }
}
