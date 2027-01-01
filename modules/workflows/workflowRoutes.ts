import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { executeWorkflowStep } from './workflowEngine.ts';
import { WorkflowGraphError, WorkflowGraphManager } from './workflowGraphManager.ts';
import { processWorkflowAiInstruction } from './aiWorkflowBuilder.ts';
import { buildWorkflowNodeCatalog } from './workflowNodeCatalog.ts';
import { getWorkflowMcpOptions } from './workflowMcpOptions.ts';
import { runWorkflowDagWaves, type DagNodeState } from './workflowDagRunner.ts';
import { runWorkflowPreflight } from './workflowPreflight.ts';
import { buildPreviewNode, handleGraphOperation, normalizeCanvasNodeToWorkflowNode } from './workflowRouteHelpers.ts';
import { listRevisions, restoreRevision } from './workflowRevisions.ts';
import { WorkflowRepository } from './workflowRepo.ts';
import { runWorkflowTemplate } from './workflowRunner.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import type { WorkflowStepInput } from './workflowTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleWorkflowRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/workflows')) return false;
  const db = getDatabase();
  const repo = new WorkflowRepository(db);
  const manager = new WorkflowGraphManager(db);

  if (method === 'GET' && pathname === '/api/workflows/node-catalog') {
    sendJson(res, 200, buildWorkflowNodeCatalog(db));
    return true;
  }

  if (method === 'GET' && pathname === '/api/workflows/mcp-options') {
    const parsedUrl = new URL(req.url ?? pathname, 'http://localhost');
    const kind = parsedUrl.searchParams.get('kind') ?? '';
    const notebookId = parsedUrl.searchParams.get('notebookId') ?? undefined;
    const refresh = parsedUrl.searchParams.get('refresh') === '1';
    const data = await getWorkflowMcpOptions(db, { kind, notebookId, refresh });
    sendJson(res, 200, data);
    return true;
  }

  if (method === 'POST' && (pathname === '/api/workflows/step-preview' || pathname === '/api/workflows/step/run')) {
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Emergency Stop jest aktywny.' });
      return true;
    }
    const b = await readJsonBody(req);
    const started = Date.now();
    try {
      const { node, inputs, nodes, variables, approved } = buildPreviewNode(b);
      const result = await executeWorkflowStep({ node, inputs, workflowId: String(b.workflowId ?? 'quick-test'), db, nodes, variables, approved });
      const status = result.ok ? 200 : result.status === 'waiting_approval' ? 202 : 400;
      sendJson(res, status, {
        ok: result.ok,
        output: result.output,
        json: result.json,
        status: result.status,
        durationMs: Date.now() - started,
        costEstimate: result.costEstimate ?? 0,
        error: result.error,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, output: null, error: err instanceof Error ? err.message : 'Step preview failed.', durationMs: Date.now() - started });
    }
    return true;
  }

  if (method === 'GET' && pathname === '/api/workflows') {
    sendJson(res, 200, { workflows: [...manager.listWorkflows(), ...repo.list()], templates: repo.list() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/workflows/runs') {
    const rows = db.prepare(`SELECT id, root_task_id, user_prompt, status, created_at, updated_at FROM orchestration_plans ORDER BY created_at DESC LIMIT 50`).all() as unknown as Array<Record<string, unknown>>;
    const wfRuns = db.prepare(`SELECT id, workflow_id, status, current_node_id, node_states_json, created_at, updated_at FROM workflow_runs ORDER BY created_at DESC LIMIT 50`).all() as unknown as Array<Record<string, unknown>>;
    sendJson(res, 200, { runs: rows, workflowRuns: wfRuns });
    return true;
  }

  if (method === 'GET' && pathname === '/api/workflows/schedules') {
    sendJson(res, 200, { schedules: db.prepare('SELECT * FROM schedules ORDER BY created_at DESC').all() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows/schedule') {
    const b = await readJsonBody(req);
    const cronExpr = String(b.cron ?? '0 8 * * *').trim();
    const timezone = String(b.timezone ?? 'Europe/Warsaw').trim();
    const name = String(b.name ?? 'Scheduled Workflow').trim();
    const workflowId = typeof b.workflowId === 'string' ? b.workflowId.trim() : '';
    const requestedAgentId = typeof b.agentId === 'string' ? b.agentId.trim() : '';
    const targetAgentId = requestedAgentId || new SqliteAgentRepository(db).list()[0]?.id || 'nexus-orchestrator';
    const proactiveRepo = new SqliteProactiveRepository(db);
    const trigger = proactiveRepo.createTrigger({
      id: `trg-wf-${randomUUID().slice(0, 8)}`,
      name,
      kind: 'schedule',
      eventType: workflowId ? 'workflow.run' : 'agent.scheduled',
      targetAgentId,
      promptTemplate: workflowId ? `Run workflow ${workflowId}` : name,
      enabled: true,
    });
    const schedule = proactiveRepo.createSchedule({
      id: `sched-${randomUUID().slice(0, 10)}`,
      triggerId: trigger.id,
      cronExpr,
      timezone,
      enabled: true,
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
    });
    sendJson(res, 201, { schedule: { ...schedule, name, cron: cronExpr } });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workflows') {
    const b = await readJsonBody(req);
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : 'Nowy workflow';
    if (Array.isArray(b.steps) || b.graph) {
      const wf = repo.create({
        name,
        description: typeof b.description === 'string' ? b.description : undefined,
        variables: Array.isArray(b.variables) ? b.variables.map(String) : [],
        steps: Array.isArray(b.steps) ? (b.steps as WorkflowStepInput[]) : [],
        graph: b.graph && typeof b.graph === 'object' ? (b.graph as { nodes: unknown[]; edges: unknown[] }) : null,
        enabled: b.enabled !== false,
      });
      sendJson(res, 201, { workflow: wf });
      return true;
    }
    sendJson(res, 201, { workflow: manager.createWorkflow(name) });
    return true;
  }

  const revListMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/revisions$/);
  if (method === 'GET' && revListMatch) {
    const workflowId = decodeURIComponent(revListMatch[1]);
    sendJson(res, 200, { revisions: listRevisions(db, workflowId) });
    return true;
  }

  const revRestoreMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/revisions\/(\d+)\/restore$/);
  if (method === 'POST' && revRestoreMatch) {
    const workflowId = decodeURIComponent(revRestoreMatch[1]);
    const version = Number(revRestoreMatch[2]);
    const restored = restoreRevision(db, workflowId, version, 'user');
    if (!restored) { sendJson(res, 404, { error: 'Nie znaleziono wskazanej wersji workflow.' }); return true; }
    sendJson(res, 200, {
      workflow: {
        id: restored.id,
        name: restored.name,
        version: restored.version,
        revisionHash: restored.revision_hash,
        nodes: JSON.parse(restored.nodes_json || '[]'),
        connections: JSON.parse(restored.connections_json || '[]'),
      },
    });
    return true;
  }

  const opsMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/operations$/);
  if (method === 'POST' && opsMatch) {
    return handleGraphOperation(manager, decodeURIComponent(opsMatch[1]), await readJsonBody(req), res, sendJson);
  }

  const aiMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/ai-builder$/);
  if (method === 'POST' && aiMatch) {
    const workflowId = decodeURIComponent(aiMatch[1]);
    const instruction = String((await readJsonBody(req)).instruction ?? '').trim();
    if (!instruction) { sendJson(res, 400, { error: 'Brak instrukcji dla workflow-architect.' }); return true; }
    try {
      sendJson(res, 200, await processWorkflowAiInstruction(workflowId, instruction, { db }));
      return true;
    } catch (err) {
      if (err instanceof WorkflowGraphError) {
        sendJson(res, err.code === 'FORBIDDEN_PROTECTED_NODE' ? 403 : 404, { error: err.message, code: err.code });
        return true;
      }
      throw err;
    }
  }

  const preflightMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/preflight$/);
  if (method === 'GET' && preflightMatch) {
    const workflowId = decodeURIComponent(preflightMatch[1]);
    const wf = manager.getWorkflow(workflowId);
    if (wf) {
      sendJson(res, 200, runWorkflowPreflight(db, wf.nodes, wf.connections));
      return true;
    }
    const tpl = repo.getById(workflowId);
    if (!tpl) { sendJson(res, 404, { error: 'Workflow nie istnieje.' }); return true; }
    const gNodes = (Array.isArray(tpl.graph?.nodes) ? tpl.graph!.nodes : []).map((n) => normalizeCanvasNodeToWorkflowNode(n as Record<string, unknown>));
    const gEdges = ((tpl.graph as { edges?: Array<Record<string, unknown>> } | null)?.edges ?? []).map((e, i) => ({
      id: String(e.id ?? `e-${i}`), fromNodeId: String(e.fromNodeId ?? e.from ?? ''), fromPortId: String(e.fromPortId ?? e.sourceHandle ?? 'out'),
      toNodeId: String(e.toNodeId ?? e.to ?? ''), toPortId: String(e.toPortId ?? 'in'),
    }));
    sendJson(res, 200, runWorkflowPreflight(db, gNodes, gEdges));
    return true;
  }

  const sendDag = (result: Awaited<ReturnType<typeof runWorkflowDagWaves>>) => {
    const firstErr = result.status === 'failed' ? Object.values(result.nodeStates).find((s) => s.status === 'error')?.error : undefined;
    sendJson(res, result.status === 'failed' ? 500 : result.status === 'waiting_approval' ? 202 : 200, firstErr ? { ...result, error: firstErr } : result);
  };
  const resumeMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/runs\/([^/]+)\/resume$/);
  if (method === 'POST' && resumeMatch) {
    const workflowId = decodeURIComponent(resumeMatch[1]);
    const runId = decodeURIComponent(resumeMatch[2]);
    const row = db.prepare('SELECT node_states_json FROM workflow_runs WHERE id = ? AND workflow_id = ?').get(runId, workflowId) as unknown as { node_states_json?: string } | undefined;
    if (!row) { sendJson(res, 404, { error: 'Nie znaleziono uruchomienia workflow.' }); return true; }
    const savedStates = JSON.parse(row.node_states_json || '{}') as Record<string, DagNodeState>;
    const b = await readJsonBody(req);
    const variables = (b.variables && typeof b.variables === 'object' ? b.variables : {}) as Record<string, unknown>;
    const wf = manager.getWorkflow(workflowId);
    const gTpl = !wf ? repo.getById(workflowId) : null;
    const nodes = wf ? wf.nodes : (Array.isArray(gTpl?.graph?.nodes) ? gTpl!.graph!.nodes : []).map((n) => normalizeCanvasNodeToWorkflowNode(n as Record<string, unknown>));
    const edges = wf ? wf.connections : ((gTpl?.graph as { edges?: Array<Record<string, unknown>> } | null)?.edges ?? []).map((e, i) => ({
      id: String(e.id ?? `e-${i}`), fromNodeId: String(e.fromNodeId ?? e.from ?? ''), fromPortId: String(e.fromPortId ?? e.sourceHandle ?? 'out'),
      toNodeId: String(e.toNodeId ?? e.to ?? ''), toPortId: String(e.toPortId ?? 'in'),
    }));
    try { sendDag(await runWorkflowDagWaves({ db, workflowId, nodes, connections: edges, variables, approved: b.approved === true, completedStates: savedStates, existingRunId: runId })); }
    catch (err) { sendJson(res, 400, { error: err instanceof Error ? err.message : 'Nie udało się wznowić workflow.' }); }
    return true;
  }

  const runMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/run$/);
  if (method === 'POST' && runMatch) {
    const workflowId = decodeURIComponent(runMatch[1]);
    const b = await readJsonBody(req);
    const variables = (b.variables && typeof b.variables === 'object' ? b.variables : {}) as Record<string, unknown>;
    const wf = manager.getWorkflow(workflowId);
    if (wf) {
      const validation = manager.validateGraph(workflowId);
      if (!validation.valid) { sendJson(res, 400, { error: 'Graf zawiera błędy walidacji.', validation }); return true; }
      try { sendDag(await runWorkflowDagWaves({ db, workflowId, nodes: wf.nodes, connections: wf.connections, variables, approved: b.approved === true })); }
      catch (err) { sendJson(res, 400, { error: err instanceof Error ? err.message : 'Nie udało się uruchomić workflow.' }); }
      return true;
    }
    const tpl = repo.getById(workflowId);
    if (tpl && tpl.graph && Array.isArray(tpl.graph.nodes) && tpl.graph.nodes.length > 0) {
      const gNodes = tpl.graph.nodes.map((n) => normalizeCanvasNodeToWorkflowNode(n as Record<string, unknown>));
      const gEdges = ((tpl.graph as { edges?: Array<Record<string, unknown>> }).edges ?? []).map((e, i) => ({
        id: String(e.id ?? `e-${i}`), fromNodeId: String(e.fromNodeId ?? e.from ?? ''), fromPortId: String(e.fromPortId ?? e.sourceHandle ?? 'out'),
        toNodeId: String(e.toNodeId ?? e.to ?? ''), toPortId: String(e.toPortId ?? 'in'),
      }));
      try { sendDag(await runWorkflowDagWaves({ db, workflowId, nodes: gNodes, connections: gEdges, variables, approved: b.approved === true })); }
      catch (err) { sendJson(res, 400, { error: err instanceof Error ? err.message : 'Nie udało się uruchomić workflow.' }); }
      return true;
    }
    try {
      const strVars = Object.fromEntries(Object.entries(variables).map(([k, v]) => [k, String(v)]));
      sendJson(res, 201, runWorkflowTemplate(db, workflowId, strVars));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to run workflow.' });
    }
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]);
    if (method === 'GET') {
      const workflow = manager.getWorkflow(id) ?? repo.getById(id);
      if (!workflow) { sendJson(res, 404, { error: 'Workflow nie istnieje.' }); return true; }
      sendJson(res, 200, { workflow });
      return true;
    }
    if (method === 'PUT') {
      const b = await readJsonBody(req);
      const updated = repo.update(id, {
        name: typeof b.name === 'string' ? b.name : undefined,
        description: typeof b.description === 'string' ? b.description : undefined,
        variables: Array.isArray(b.variables) ? b.variables.map(String) : undefined,
        steps: Array.isArray(b.steps) ? (b.steps as WorkflowStepInput[]) : undefined,
        graph: b.graph !== undefined ? (b.graph && typeof b.graph === 'object' ? (b.graph as { nodes: unknown[]; edges: unknown[] }) : null) : undefined,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
      }) ?? manager.updateWorkflow(id, {
        name: typeof b.name === 'string' ? b.name : undefined,
        description: typeof b.description === 'string' ? b.description : undefined,
        nodes: Array.isArray(b.nodes) ? (b.nodes as WorkflowNode[]) : undefined,
        connections: Array.isArray(b.connections) ? (b.connections as WorkflowConnection[]) : undefined,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
      });
      if (!updated) { sendJson(res, 404, { error: 'Workflow not found.' }); return true; }
      sendJson(res, 200, { workflow: updated });
      return true;
    }
    if (method === 'DELETE') { sendJson(res, 200, { ok: repo.delete(id) || manager.deleteWorkflow(id) }); return true; }
  }

  return false;
}
