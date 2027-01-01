import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { resumeWorkflowFromApproval } from '../workflows/workflowApprovalResume.ts';
import {
  createApprovalRequest,
  listApprovalRequests,
  resolveApprovalRequest,
} from './approvalInboxService.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleApprovalRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/approvals')) return false;
  if (isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('approval_inbox', 'Approval Inbox is currently unavailable in cloud Postgres mode.'));
    return true;
  }
  const db = getDatabase();

  if (method === 'GET' && pathname === '/api/approvals') {
    const status = searchParams?.get('status') ?? null;
    const approvals = listApprovalRequests(db, status);
    const pendingCount = status === 'pending'
      ? approvals.length
      : listApprovalRequests(db, 'pending').length;
    sendJson(res, 200, { approvals, pendingCount });
    return true;
  }

  if (method === 'POST' && pathname === '/api/approvals') {
    const b = await readJsonBody(req);
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const kind = typeof b.kind === 'string' ? b.kind.trim() : 'general';
    const summary = typeof b.summary === 'string' ? b.summary.trim() : '';
    if (!title) {
      sendJson(res, 400, { error: 'Pole "title" jest wymagane.' });
      return true;
    }
    const payload = b.payload && typeof b.payload === 'object' && !Array.isArray(b.payload)
      ? (b.payload as Record<string, unknown>)
      : {};
    const approval = createApprovalRequest(db, {
      kind,
      title,
      summary: summary || title,
      payload,
      costLabel: typeof b.costLabel === 'string' ? b.costLabel : null,
      sourceId: typeof b.sourceId === 'string' ? b.sourceId : null,
    });
    sendJson(res, 201, { approval });
    return true;
  }

  const resolveMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/resolve$/);
  if (method === 'POST' && resolveMatch) {
    const id = decodeURIComponent(resolveMatch[1]);
    const b = await readJsonBody(req);
    const decision = b.decision === 'approved' ? 'approved' : b.decision === 'rejected' ? 'rejected' : null;
    if (!decision) {
      sendJson(res, 400, { error: 'Pole "decision" musi mieć wartość "approved" lub "rejected".' });
      return true;
    }
    const editedPayload = b.editedPayload && typeof b.editedPayload === 'object' && !Array.isArray(b.editedPayload)
      ? (b.editedPayload as Record<string, unknown>)
      : null;
    try {
      const approval = resolveApprovalRequest(db, id, {
        decision,
        editedPayload,
        note: typeof b.note === 'string' ? b.note : null,
      });
      if (!approval) {
        sendJson(res, 404, { error: 'Nie znaleziono prośby o zatwierdzenie.' });
        return true;
      }
      if (approval.kind === 'workflow_approval') {
        void resumeWorkflowFromApproval(db, approval).catch(() => {});
      }
      sendJson(res, 200, { approval });
    } catch (err) {
      sendJson(res, 409, { error: err instanceof Error ? err.message : 'Nie można rozstrzygnąć prośby.' });
    }
    return true;
  }

  return false;
}
