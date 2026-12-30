import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export type ProactiveMode = 'off' | 'shadow' | 'balanced' | 'high';
export type ProposalActionType =
  | 'create_skill'
  | 'create_workflow'
  | 'update_memory'
  | 'run_task'
  | 'reply_draft'
  | 'broll_suggestion'
  | 'info';

export interface ProactiveSettings {
  mode: ProactiveMode;
  dailyLimit: number;
  quietHoursStart: string;
  quietHoursEnd: string;
  minConfidence: number;
  mutedKinds: string[];
  updatedAt: string;
}

export interface ProactiveSignalRecord {
  id: string;
  sourceAgentId: string;
  sourceType: 'chat' | 'connector' | 'task' | 'learning';
  kind: string;
  summary: string;
  evidence: string[];
  confidence: number;
  status: 'new' | 'consumed' | 'dismissed';
  createdAt: string;
}

export interface ProactiveProposalRecord {
  id: string;
  senderAgentId: string;
  kind: string;
  title: string;
  message: string;
  proposedActionType: ProposalActionType;
  proposedPayload: Record<string, unknown>;
  signalIds: string[];
  status: 'pending' | 'accepted' | 'dismissed' | 'snoozed';
  feedbackNote?: string;
  createdAt: string;
  resolvedAt?: string;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export class ProactivePulseRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getSettings(): ProactiveSettings {
    const r = this.db.prepare('SELECT * FROM proactive_settings WHERE id = 1').get() as unknown as Record<string, unknown> | undefined;
    if (!r) {
      return {
        mode: 'shadow',
        dailyLimit: 3,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        minConfidence: 0.75,
        mutedKinds: [],
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      mode: r.mode as ProactiveMode,
      dailyLimit: Number(r.daily_limit ?? 3),
      quietHoursStart: String(r.quiet_hours_start ?? '22:00'),
      quietHoursEnd: String(r.quiet_hours_end ?? '08:00'),
      minConfidence: Number(r.min_confidence ?? 0.75),
      mutedKinds: parseJson<string[]>(r.muted_kinds_json as string, []),
      updatedAt: String(r.updated_at),
    };
  }

  updateSettings(patch: Partial<ProactiveSettings>): ProactiveSettings {
    const cur = this.getSettings();
    const next: ProactiveSettings = {
      mode: patch.mode ?? cur.mode,
      dailyLimit: patch.dailyLimit ?? cur.dailyLimit,
      quietHoursStart: patch.quietHoursStart ?? cur.quietHoursStart,
      quietHoursEnd: patch.quietHoursEnd ?? cur.quietHoursEnd,
      minConfidence: patch.minConfidence ?? cur.minConfidence,
      mutedKinds: patch.mutedKinds ?? cur.mutedKinds,
      updatedAt: new Date().toISOString(),
    };
    this.db.prepare(`
      INSERT INTO proactive_settings (id, mode, daily_limit, quiet_hours_start, quiet_hours_end, min_confidence, muted_kinds_json, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        mode = excluded.mode,
        daily_limit = excluded.daily_limit,
        quiet_hours_start = excluded.quiet_hours_start,
        quiet_hours_end = excluded.quiet_hours_end,
        min_confidence = excluded.min_confidence,
        muted_kinds_json = excluded.muted_kinds_json,
        updated_at = excluded.updated_at
    `).run(next.mode, next.dailyLimit, next.quietHoursStart, next.quietHoursEnd, next.minConfidence, JSON.stringify(next.mutedKinds), next.updatedAt);
    return next;
  }

  getCursor(agentId: string): number {
    const r = this.db.prepare('SELECT last_analyzed_seq FROM agent_analyzer_cursors WHERE agent_id = ?').get(agentId) as { last_analyzed_seq: number } | undefined;
    return Number(r?.last_analyzed_seq ?? 0);
  }

  setCursor(agentId: string, seq: number): void {
    this.db.prepare(`
      INSERT INTO agent_analyzer_cursors (agent_id, last_analyzed_seq, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(agent_id) DO UPDATE SET last_analyzed_seq = excluded.last_analyzed_seq, updated_at = excluded.updated_at
    `).run(agentId, seq, new Date().toISOString());
  }

  createSignal(input: Omit<ProactiveSignalRecord, 'id' | 'status' | 'createdAt'>): ProactiveSignalRecord {
    const id = `sig-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO proactive_signals (id, source_agent_id, source_type, kind, summary, evidence_json, confidence, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)
    `).run(id, input.sourceAgentId, input.sourceType, input.kind, input.summary, JSON.stringify(input.evidence), input.confidence, now);
    return { id, ...input, status: 'new', createdAt: now };
  }

  listSignals(status?: string, limit = 50): ProactiveSignalRecord[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM proactive_signals WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM proactive_signals ORDER BY created_at DESC LIMIT ?').all(limit);
    return (rows as unknown as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      sourceAgentId: String(r.source_agent_id),
      sourceType: r.source_type as ProactiveSignalRecord['sourceType'],
      kind: String(r.kind),
      summary: String(r.summary),
      evidence: parseJson<string[]>(r.evidence_json as string, []),
      confidence: Number(r.confidence),
      status: r.status as ProactiveSignalRecord['status'],
      createdAt: String(r.created_at),
    }));
  }

  markSignalsStatus(ids: string[], status: 'consumed' | 'dismissed'): void {
    const stmt = this.db.prepare('UPDATE proactive_signals SET status = ? WHERE id = ?');
    for (const id of ids) stmt.run(status, id);
  }

  createProposal(input: Omit<ProactiveProposalRecord, 'id' | 'status' | 'createdAt'>): ProactiveProposalRecord {
    const id = `prop-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO proactive_proposals (
        id, sender_agent_id, kind, title, message, proposed_action_type, proposed_payload_json, signal_ids_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id, input.senderAgentId, input.kind, input.title, input.message,
      input.proposedActionType, JSON.stringify(input.proposedPayload), JSON.stringify(input.signalIds), now,
    );
    return { id, ...input, status: 'pending', createdAt: now };
  }

  listProposals(limit = 50): ProactiveProposalRecord[] {
    const rows = this.db.prepare('SELECT * FROM proactive_proposals ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      senderAgentId: String(r.sender_agent_id),
      kind: String(r.kind),
      title: String(r.title),
      message: String(r.message),
      proposedActionType: r.proposed_action_type as ProposalActionType,
      proposedPayload: parseJson<Record<string, unknown>>(r.proposed_payload_json as string, {}),
      signalIds: parseJson<string[]>(r.signal_ids_json as string, []),
      status: r.status as ProactiveProposalRecord['status'],
      feedbackNote: r.feedback_note ? String(r.feedback_note) : undefined,
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
    }));
  }

  getProposal(id: string): ProactiveProposalRecord | null {
    return this.listProposals(200).find((p) => p.id === id) ?? null;
  }

  resolveProposal(id: string, status: 'accepted' | 'dismissed' | 'snoozed', feedbackNote?: string): ProactiveProposalRecord | null {
    const prop = this.getProposal(id);
    if (!prop) return null;
    const now = new Date().toISOString();
    this.db.prepare('UPDATE proactive_proposals SET status = ?, feedback_note = ?, resolved_at = ? WHERE id = ?').run(status, feedbackNote ?? null, now, id);
    if (status === 'dismissed') {
      const dismissals = this.countDismissalsByKind(prop.kind);
      if (dismissals >= 3) {
        const settings = this.getSettings();
        if (!settings.mutedKinds.includes(prop.kind)) {
          this.updateSettings({ mutedKinds: [...settings.mutedKinds, prop.kind] });
        }
      }
    }
    return this.getProposal(id);
  }

  countProposalsToday(nowIso = new Date().toISOString()): number {
    const dayPrefix = `${nowIso.slice(0, 10)}%`;
    const r = this.db.prepare('SELECT COUNT(*) AS cnt FROM proactive_proposals WHERE created_at LIKE ?').get(dayPrefix) as { cnt: number } | undefined;
    return Number(r?.cnt ?? 0);
  }

  countDismissalsByKind(kind: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS cnt FROM proactive_proposals WHERE kind = ? AND status = 'dismissed'").get(kind) as { cnt: number } | undefined;
    return Number(r?.cnt ?? 0);
  }
}
