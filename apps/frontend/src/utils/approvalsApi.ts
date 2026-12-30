import { apiFetch } from './apiClient.ts';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequestItem {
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

export async function listApprovals(status?: ApprovalStatus): Promise<{ approvals: ApprovalRequestItem[]; pendingCount: number }> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiFetch(`/api/approvals${query}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { approvals: ApprovalRequestItem[]; pendingCount: number };
}

export async function resolveApproval(
  id: string,
  decision: 'approved' | 'rejected',
  editedPayload?: Record<string, unknown> | null,
  note?: string,
): Promise<ApprovalRequestItem> {
  const res = await apiFetch(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, editedPayload: editedPayload ?? undefined, note }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `HTTP ${res.status}`);
  }
  const data = (await res.json()) as { approval: ApprovalRequestItem };
  return data.approval;
}
