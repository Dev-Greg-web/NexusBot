import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequestRecord {
  id: string;
  kind: string;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  costLabel: string | null;
  sourceId: string | null;
  status: ApprovalStatus;
  editedPayload: Record<string, unknown> | null;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CreateApprovalInput {
  id?: string;
  kind: string;
  title: string;
  summary: string;
  payload?: Record<string, unknown>;
  costLabel?: string | null;
  sourceId?: string | null;
}

export interface ResolveApprovalInput {
  decision: 'approved' | 'rejected';
  editedPayload?: Record<string, unknown> | null;
  note?: string | null;
}

interface ApprovalRow {
  id: string;
  kind: string;
  title: string;
  summary: string;
  payload_json: string;
  cost_label: string | null;
  source_id: string | null;
  status: ApprovalStatus;
  edited_payload_json: string | null;
  decision_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

function safeParseObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function rowToRecord(row: ApprovalRow): ApprovalRequestRecord {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    payload: safeParseObject(row.payload_json) ?? {},
    costLabel: row.cost_label,
    sourceId: row.source_id,
    status: row.status,
    editedPayload: safeParseObject(row.edited_payload_json),
    decisionNote: row.decision_note,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function tryEmit(event: { type: 'approval.requested' | 'approval.resolved'; approval: Record<string, unknown> }): void {
  try {
    emitTaskEvent(event);
  } catch {
    // Allow isolated DB tests without global DB singleton wired up
  }
}

export function createApprovalRequest(db: DatabaseSync, input: CreateApprovalInput): ApprovalRequestRecord {
  const id = input.id?.trim() || `apr-${randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();
  const payload = input.payload ?? {};
  db.prepare(
    `INSERT INTO approval_requests
       (id, kind, title, summary, payload_json, cost_label, source_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  ).run(
    id,
    input.kind.trim() || 'general',
    input.title.trim() || 'Wymagane zatwierdzenie',
    input.summary.trim() || '',
    JSON.stringify(payload),
    input.costLabel ?? null,
    input.sourceId ?? null,
    createdAt,
  );
  const record = getApprovalRequest(db, id)!;
  tryEmit({ type: 'approval.requested', approval: record as unknown as Record<string, unknown> });
  // Notify paired Telegram chat with inline Approve / Reject buttons (non-blocking no-op if disabled)
  void import('../integrations/telegram/telegramConfigStore.ts')
    .then(async ({ getTelegramConfig }) => {
      if (!getTelegramConfig().notifyApprovals) return;
      const { sendTelegramProactiveMessage } = await import('../integrations/telegram/telegramBridge.ts');
      const cost = record.costLabel ? `\nKoszt: ${record.costLabel}` : '';
      await sendTelegramProactiveMessage(
        `🛡️ Wymagane zatwierdzenie: ${record.title}\n${record.summary}${cost}`,
        { approvalId: record.id },
      );
    })
    .catch(() => {});
  return record;
}

export function getApprovalRequest(db: DatabaseSync, id: string): ApprovalRequestRecord | null {
  const row = db.prepare('SELECT * FROM approval_requests WHERE id = ?').get(id) as ApprovalRow | undefined;
  return row ? rowToRecord(row) : null;
}

export function listApprovalRequests(db: DatabaseSync, status?: string | null): ApprovalRequestRecord[] {
  const normalized = status?.trim().toLowerCase();
  const rows = normalized && ['pending', 'approved', 'rejected', 'expired'].includes(normalized)
    ? (db.prepare('SELECT * FROM approval_requests WHERE status = ? ORDER BY created_at DESC').all(normalized) as unknown as ApprovalRow[])
    : (db.prepare('SELECT * FROM approval_requests ORDER BY created_at DESC').all() as unknown as ApprovalRow[]);
  return rows.map(rowToRecord);
}

export function resolveApprovalRequest(
  db: DatabaseSync,
  id: string,
  input: ResolveApprovalInput,
): ApprovalRequestRecord | null {
  const existing = getApprovalRequest(db, id);
  if (!existing) return null;
  if (existing.status !== 'pending') {
    throw new Error(`Approval request "${id}" is already ${existing.status}.`);
  }
  const decision: ApprovalStatus = input.decision === 'approved' ? 'approved' : 'rejected';
  const resolvedAt = new Date().toISOString();
  const editedJson = input.editedPayload && typeof input.editedPayload === 'object'
    ? JSON.stringify(input.editedPayload)
    : null;
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;

  db.prepare(
    `UPDATE approval_requests
     SET status = ?, edited_payload_json = ?, decision_note = ?, resolved_at = ?
     WHERE id = ?`,
  ).run(decision, editedJson, note, resolvedAt, id);

  const updated = getApprovalRequest(db, id)!;
  tryEmit({ type: 'approval.resolved', approval: updated as unknown as Record<string, unknown> });
  return updated;
}
