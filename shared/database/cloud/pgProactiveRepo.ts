import { randomUUID } from 'node:crypto';
import type {
  ProactiveProposalRecord,
  ProactiveSettings,
  ProactiveSignalRecord,
} from '../../../modules/proactive/proactivePulseRepo.ts';
import { queryWithRetry } from './pgPool.ts';

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_SETTINGS: ProactiveSettings = {
  mode: 'shadow',
  dailyLimit: 3,
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
  minConfidence: 0.75,
  mutedKinds: [],
  updatedAt: new Date(0).toISOString(),
};

const DESKTOP_ONLY_ACTIONS = new Set(['desktop_action', 'local_command', 'open_app', 'powershell', 'terminal']);

export class PgProactivePulseRepository {
  async getSettings(): Promise<ProactiveSettings> {
    const res = await queryWithRetry('SELECT * FROM proactive_settings WHERE id = 1 LIMIT 1');
    const r = res.rows[0];
    if (!r) return { ...DEFAULT_SETTINGS };
    return {
      mode: (String(r.mode ?? 'shadow') as ProactiveSettings['mode']),
      dailyLimit: Number(r.daily_limit ?? 3),
      quietHoursStart: String(r.quiet_hours_start ?? '22:00'),
      quietHoursEnd: String(r.quiet_hours_end ?? '08:00'),
      minConfidence: Number(r.min_confidence ?? 0.75),
      mutedKinds: parseJson(r.muted_kinds_json, []),
      updatedAt: String(r.updated_at ?? new Date(0).toISOString()),
    };
  }

  async updateSettings(patch: Partial<ProactiveSettings>): Promise<ProactiveSettings> {
    const cur = await this.getSettings();
    const now = new Date().toISOString();
    const next: ProactiveSettings = {
      mode: patch.mode ?? cur.mode,
      dailyLimit: typeof patch.dailyLimit === 'number' ? Math.max(0, Math.min(50, Math.round(patch.dailyLimit))) : cur.dailyLimit,
      quietHoursStart: typeof patch.quietHoursStart === 'string' ? patch.quietHoursStart : cur.quietHoursStart,
      quietHoursEnd: typeof patch.quietHoursEnd === 'string' ? patch.quietHoursEnd : cur.quietHoursEnd,
      minConfidence: typeof patch.minConfidence === 'number' ? Math.max(0, Math.min(1, patch.minConfidence)) : cur.minConfidence,
      mutedKinds: Array.isArray(patch.mutedKinds) ? patch.mutedKinds : cur.mutedKinds,
      updatedAt: now,
    };
    await queryWithRetry(
      `INSERT INTO proactive_settings (id, mode, daily_limit, quiet_hours_start, quiet_hours_end, min_confidence, muted_kinds_json, updated_at)
       VALUES (1,$1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET
         mode = EXCLUDED.mode, daily_limit = EXCLUDED.daily_limit,
         quiet_hours_start = EXCLUDED.quiet_hours_start, quiet_hours_end = EXCLUDED.quiet_hours_end,
         min_confidence = EXCLUDED.min_confidence, muted_kinds_json = EXCLUDED.muted_kinds_json,
         updated_at = EXCLUDED.updated_at`,
      [next.mode, next.dailyLimit, next.quietHoursStart, next.quietHoursEnd, next.minConfidence, JSON.stringify(next.mutedKinds), now],
    );
    return next;
  }

  async listSignals(limit = 50): Promise<ProactiveSignalRecord[]> {
    const res = await queryWithRetry(
      'SELECT * FROM proactive_signals ORDER BY created_at DESC LIMIT $1',
      [Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      sourceAgentId: String(r.source_agent_id),
      sourceType: String(r.source_type) as ProactiveSignalRecord['sourceType'],
      kind: String(r.kind),
      summary: String(r.summary),
      evidence: parseJson(r.evidence_json, []),
      confidence: Number(r.confidence ?? 0.5),
      status: String(r.status ?? 'new') as ProactiveSignalRecord['status'],
      createdAt: String(r.created_at),
    }));
  }

  async listProposals(limit = 50): Promise<ProactiveProposalRecord[]> {
    const res = await queryWithRetry(
      'SELECT * FROM proactive_proposals ORDER BY created_at DESC LIMIT $1',
      [Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      senderAgentId: String(r.sender_agent_id),
      kind: String(r.kind),
      title: String(r.title),
      message: String(r.message),
      proposedActionType: String(r.proposed_action_type) as ProactiveProposalRecord['proposedActionType'],
      proposedPayload: parseJson(r.proposed_payload_json, {}),
      signalIds: parseJson(r.signal_ids_json, []),
      status: String(r.status ?? 'pending') as ProactiveProposalRecord['status'],
      feedbackNote: r.feedback_note ? String(r.feedback_note) : undefined,
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
    }));
  }

  async getProposal(id: string): Promise<ProactiveProposalRecord | null> {
    const list = await this.listProposals(200);
    return list.find((p) => p.id === id) ?? null;
  }

  async acceptProposal(id: string): Promise<{ ok: boolean; error?: string; proposal?: ProactiveProposalRecord; status?: number }> {
    const p = await this.getProposal(id);
    if (!p) return { ok: false, error: 'Proposal not found.', status: 404 };
    if (p.status !== 'pending') return { ok: true, proposal: p, status: 200 }; // idempotent
    if (DESKTOP_ONLY_ACTIONS.has(p.proposedActionType)) {
      return { ok: false, error: 'This proposal action requires local desktop and is unavailable in cloud mode.', status: 503 };
    }
    const now = new Date().toISOString();
    await queryWithRetry(
      `UPDATE proactive_proposals SET status = 'accepted', resolved_at = $1 WHERE id = $2`,
      [now, id],
    );
    return { ok: true, proposal: { ...p, status: 'accepted', resolvedAt: now }, status: 200 };
  }

  async dismissProposal(id: string, note?: string): Promise<{ ok: boolean; error?: string; proposal?: ProactiveProposalRecord }> {
    const p = await this.getProposal(id);
    if (!p) return { ok: false, error: 'Proposal not found.' };
    if (p.status !== 'pending') return { ok: true, proposal: p }; // idempotent
    const now = new Date().toISOString();
    await queryWithRetry(
      `UPDATE proactive_proposals SET status = 'dismissed', feedback_note = $1, resolved_at = $2 WHERE id = $3`,
      [note ?? null, now, id],
    );
    return { ok: true, proposal: { ...p, status: 'dismissed', feedbackNote: note, resolvedAt: now } };
  }
}

export class PgProactiveEventsRepository {
  async listEvents(opts?: { type?: string; limit?: number }) {
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const res = opts?.type
      ? await queryWithRetry('SELECT * FROM events WHERE type = $1 ORDER BY created_at DESC LIMIT $2', [opts.type, limit])
      : await queryWithRetry('SELECT * FROM events ORDER BY created_at DESC LIMIT $1', [limit]);
    return res.rows.map((r) => ({
      id: String(r.id),
      dedupeKey: String(r.dedupe_key),
      type: String(r.type),
      source: String(r.source),
      payload: parseJson(r.payload_json, {}),
      status: String(r.status),
      createdAt: String(r.created_at),
    }));
  }

  async listTriggers(eventType?: string) {
    const res = eventType
      ? await queryWithRetry('SELECT * FROM triggers WHERE event_type = $1 ORDER BY priority DESC, created_at DESC', [eventType])
      : await queryWithRetry('SELECT * FROM triggers ORDER BY priority DESC, created_at DESC');
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kind: String(r.kind),
      eventType: String(r.event_type),
      targetAgentId: String(r.target_agent_id),
      promptTemplate: String(r.prompt_template),
      enabled: Boolean(Number(r.enabled ?? 1)),
      rateLimitPerMin: Number(r.rate_limit_per_min ?? 10),
      priority: Number(r.priority ?? 0),
    }));
  }

  async listSchedules() {
    const res = await queryWithRetry('SELECT * FROM schedules ORDER BY next_run_at ASC');
    return res.rows.map((r) => ({
      id: String(r.id),
      triggerId: String(r.trigger_id),
      cronExpr: String(r.cron_expr),
      timezone: String(r.timezone ?? 'UTC'),
      enabled: Boolean(Number(r.enabled ?? 1)),
      nextRunAt: String(r.next_run_at),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
    }));
  }

  async listNotifications(limit = 50) {
    const res = await queryWithRetry(
      'SELECT * FROM notifications ORDER BY created_at DESC LIMIT $1',
      [Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      severity: String(r.severity ?? 'info'),
      title: String(r.title),
      body: String(r.body ?? ''),
      agentId: r.agent_id ? String(r.agent_id) : null,
      readAt: r.read_at ? String(r.read_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  async markNotificationRead(id: string): Promise<boolean> {
    const res = await queryWithRetry(
      'UPDATE notifications SET read_at = $1 WHERE id = $2',
      [new Date().toISOString(), id],
    );
    return Number(res.rowCount ?? 0) > 0;
  }

  async createNotification(input: { title: string; body?: string; severity?: string; agentId?: string }) {
    const id = `ntf-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    await queryWithRetry(
      `INSERT INTO notifications (id, severity, title, body, agent_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, input.severity ?? 'info', input.title, input.body ?? '', input.agentId ?? null, now],
    );
    return { id, ...input, createdAt: now };
  }
}
