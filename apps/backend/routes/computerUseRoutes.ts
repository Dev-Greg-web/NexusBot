import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { computerUseService } from '../../../modules/computer-use/computerUseService.ts';
import { ALL_COMPUTER_USE_PERMISSIONS, type ComputerUseSettings, type DesktopControlRequestDecision } from '../../../shared/contracts/computerUseTypes.ts';
import { EmergencyStopError, killSwitch } from '../../../shared/security/killSwitch.ts';
import { getSuggestedUserDirs, getUserProfileDir } from '../../../modules/computer-use/localFileService.ts';
import { handleComputerUseBrowserRoutes } from './computerUseBrowserRoutes.ts';

type ReadBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleComputerUseRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!path.startsWith('/api/computer-use')) return false;

  if (!path.startsWith('/api/computer-use/browser') && !getRuntimeConfig().capabilities.desktopControlEnabled) {
    const msg = 'Sterowanie pulpitem (desk-mcp) działa wyłącznie lokalnie na Windows.';
    if (method === 'GET' && path === '/api/computer-use/status') {
      sendJson(res, 200, { ...unavailableInCloudPayload('desktop_control', msg), computerUse: { installed: false, running: false, connected: false, toolCount: 0, emergencyStopped: false }, approvals: [] });
      return true;
    }
    if (method === 'POST' && /^\/api\/computer-use\/(start|reconnect|pause|resume|cancel)$/.test(path)) {
      sendJson(res, 503, unavailableInCloudPayload('desktop_control', msg));
      return true;
    }
  }

  if (method === 'GET' && path === '/api/computer-use/status') {
    const includeScreenshot = searchParams.get('includeScreenshot') !== '0';
    sendJson(res, 200, {
      status: computerUseService.getStatus({ includeScreenshot }),
      approvals: computerUseService.listPendingApprovals(),
    });
    return true;
  }

  if (method === 'GET' && path === '/api/computer-use/tools') {
    sendJson(res, 200, { tools: computerUseService.listTools() });
    return true;
  }

  if (method === 'GET' && path === '/api/computer-use/specializations') {
    sendJson(res, 200, { specializations: computerUseService.getSpecializations() });
    return true;
  }

  if (method === 'GET' && path === '/api/computer-use/logs') {
    const limit = Number(searchParams.get('limit') ?? 100);
    sendJson(res, 200, { logs: computerUseService.listLogs(Number.isFinite(limit) ? limit : 100) });
    return true;
  }

  if (method === 'DELETE' && path === '/api/computer-use/logs') {
    computerUseService.clearLogs();
    sendJson(res, 200, { ok: true, logs: [] });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/start') {
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', status: computerUseService.getStatus() });
      return true;
    }
    try {
      const status = await computerUseService.start();
      sendJson(res, 200, { ok: true, status });
    } catch (err) {
      const code = err instanceof EmergencyStopError ? 423 : 500;
      sendJson(res, code, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        status: computerUseService.getStatus(),
      });
    }
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/stop') {
    const status = await computerUseService.stop();
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/reconnect') {
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', status: computerUseService.getStatus() });
      return true;
    }
    try {
      const status = await computerUseService.reconnect();
      sendJson(res, 200, { ok: true, status });
    } catch (err) {
      const code = err instanceof EmergencyStopError ? 423 : 500;
      sendJson(res, code, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        status: computerUseService.getStatus(),
      });
    }
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/pause') {
    sendJson(res, 200, { ok: true, status: computerUseService.pause() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/resume') {
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', status: computerUseService.getStatus() });
      return true;
    }
    sendJson(res, 200, { ok: true, status: computerUseService.resume() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/cancel') {
    sendJson(res, 200, { ok: true, status: computerUseService.cancelCurrent() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/emergency-stop') {
    const body = await readJsonBody(req);
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
    sendJson(res, 200, { ok: true, status: computerUseService.triggerEmergencyStop(reason) });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/emergency-reset') {
    sendJson(res, 200, { ok: true, status: computerUseService.resetEmergencyStop() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/desktop-control/reclaim') {
    const body = await readJsonBody(req);
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 160) : 'User reclaimed desktop control.';
    sendJson(res, 200, { ok: true, status: computerUseService.reclaimDesktopControl(reason) });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/desktop-control/human-activity') {
    const body = await readJsonBody(req);
    const kind = body.kind === 'key_press' || body.kind === 'mouse_click' || body.kind === 'mouse_move' ? body.kind : 'mouse_move';
    const detail = typeof body.detail === 'string' && body.detail.trim() ? body.detail.trim().slice(0, 160) : undefined;
    const outcome = computerUseService.reportHumanActivity({ kind, detail });
    sendJson(res, 200, { ok: true, ...outcome });
    return true;
  }

  const controlDecisionMatch = path.match(/^\/api\/computer-use\/desktop-control\/requests\/([^/]+)\/decision$/);
  if (method === 'POST' && controlDecisionMatch) {
    const id = decodeURIComponent(controlDecisionMatch[1]);
    const body = await readJsonBody(req);
    const decision = body.decision;
    if (decision !== 'approve' && decision !== 'later' && decision !== 'deny') {
      sendJson(res, 400, { error: 'decision must be approve, later, or deny.' });
      return true;
    }
    const resolved = computerUseService.resolveDesktopControlRequest(id, decision as DesktopControlRequestDecision);
    if (!resolved) {
      sendJson(res, 404, { error: 'Desktop control request not found or already resolved.', status: computerUseService.getStatus() });
      return true;
    }
    sendJson(res, 200, { ok: true, decision: resolved.decision, status: computerUseService.getStatus() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/screenshot') {
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', status: computerUseService.getStatus() });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const scale = typeof body.scale === 'number' && body.scale > 0.1 && body.scale <= 2 ? body.scale : 1;
      const format = body.format === 'jpeg' ? 'jpeg' : 'png';
      const result = await computerUseService.captureScreenshot({ scale, format });
      sendJson(res, result.ok ? 200 : result.status === 'blocked' ? 423 : 500, { result, status: computerUseService.getStatus() });
    } catch (err) {
      const code = err instanceof EmergencyStopError ? 423 : 500;
      sendJson(res, code, { ok: false, error: err instanceof Error ? err.message : String(err), status: computerUseService.getStatus() });
    }
    return true;
  }

  if (method === 'GET' && path === '/api/computer-use/settings') {
    sendJson(res, 200, {
      settings: computerUseService.getSettings(),
      profileDir: getUserProfileDir(),
      suggestedDirs: getSuggestedUserDirs(),
    });
    return true;
  }

  if (method === 'PUT' && path === '/api/computer-use/settings') {
    const body = await readJsonBody(req);
    const updated = computerUseService.updateSettings(body as Partial<ComputerUseSettings>);
    sendJson(res, 200, { ok: true, settings: updated, status: computerUseService.getStatus() });
    return true;
  }

  if (method === 'GET' && path === '/api/computer-use/approvals') {
    sendJson(res, 200, { approvals: computerUseService.listPendingApprovals() });
    return true;
  }

  const approvalMatch = path.match(/^\/api\/computer-use\/approvals\/([^/]+)$/);
  if (method === 'POST' && approvalMatch) {
    const id = decodeURIComponent(approvalMatch[1]);
    const body = await readJsonBody(req);
    const approved = Boolean(body.approved);
    const resolved = computerUseService.resolveApproval(id, approved);
    if (!resolved) {
      sendJson(res, 404, { error: 'Approval request not found or already resolved.' });
      return true;
    }
    sendJson(res, 200, { ok: true, approval: resolved });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/execute') {
    const body = await readJsonBody(req);
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    const toolName = typeof body.toolName === 'string' ? body.toolName.trim() : '';
    const args =
      body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};
    if (!agentId || !toolName) {
      sendJson(res, 400, { error: 'agentId and toolName are required.' });
      return true;
    }
    const agent = new SqliteAgentRepository(getDatabase()).getById(agentId);
    if (!agent) {
      sendJson(res, 404, { error: `Agent "${agentId}" not found.` });
      return true;
    }
    // Approvals must go through /approvals/:id or /desktop-control/requests/:id/decision.
    const result = await computerUseService.executeTool({
      agent,
      toolName,
      args,
      taskId: typeof body.taskId === 'string' && body.taskId.trim() ? body.taskId.trim() : undefined,
      userApproved: false,
    });
    const httpStatus = result.ok
      ? 200
      : killSwitch.isStopped() || /emergency stop/i.test(result.error ?? '')
        ? 423
        : result.status === 'blocked'
          ? 403
          : 500;
    sendJson(res, httpStatus, { result });
    return true;
  }

  if (method === 'PUT' && path === '/api/computer-use/agents/permissions') {
    const body = await readJsonBody(req);
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    const perms =
      body.permissions && typeof body.permissions === 'object' && !Array.isArray(body.permissions)
        ? (body.permissions as Record<string, unknown>)
        : null;
    if (!agentId || !perms) {
      sendJson(res, 400, { error: 'agentId and permissions object are required.' });
      return true;
    }
    const repo = new SqliteAgentRepository(getDatabase());
    const agent = repo.getById(agentId);
    if (!agent) {
      sendJson(res, 404, { error: `Agent "${agentId}" not found.` });
      return true;
    }
    const nextPerms: Record<string, boolean> = { ...(agent.permissions ?? {}) };
    for (const key of ALL_COMPUTER_USE_PERMISSIONS) {
      if (typeof perms[key] === 'boolean') nextPerms[key] = perms[key] as boolean;
    }
    const updated = repo.update(agentId, { permissions: nextPerms });
    sendJson(res, 200, { ok: true, agent: updated });
    return true;
  }

  if (await handleComputerUseBrowserRoutes(method, path, req, res, readJsonBody, sendJson, searchParams)) {
    return true;
  }

  sendJson(res, 404, { error: 'Computer Use endpoint not found.' });
  return true;
}

