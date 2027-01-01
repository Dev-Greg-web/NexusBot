import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { SqliteAgentMemoryRepository } from '../../../modules/memory/sqliteAgentMemoryRepo.ts';
import { SqliteAgentMessageRepository, type AgentMessageType } from '../../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../../modules/memory/sqliteMemoryRepo.ts';
import { listRegistryEntries } from '../../../modules/agents/agentRegistry.ts';
import { canAgentReadMemory, canAgentWriteMemory } from '../../../shared/security/memoryPermissions.ts';
import { buildExecutionTimeline } from '../../../modules/tasks/executionTimeline.ts';
import { cancelGoal, createLongTermGoal, getGoal, listGoals, pauseGoal, resumeGoal } from '../../../modules/proactive/goalEngine.ts';
import {
  cancelPlan,
  createOrchestrationPlan,
  getPlanWithTasks,
  listPlans,
  recoverFailedChildTask,
  type PlanStepInput,
} from '../../../modules/orchestrator/orchestrationEngine.ts';
import { ensureSystemOrchestrator } from '../../../modules/orchestrator/systemOrchestrator.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

const VALID_MSG_TYPES = new Set<string>(['direct', 'task', 'assistance', 'progress', 'result', 'error', 'collaboration']);

export async function handleOrchestrationRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  const isMatch =
    path.startsWith('/api/orchestrator') ||
    path.startsWith('/api/goals') ||
    path === '/api/timeline' ||
    path.startsWith('/api/agent-messages') ||
    path === '/api/memory/search' ||
    /^\/api\/agents\/[^/]+\/memory/.test(path);
  if (!isMatch) return false;
  if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('orchestration', 'Multi-agent orchestration requires local SQLite and is unavailable in cloud mode.'));
    return true;
  }
  const db = getDatabase();

  if (method === 'GET' && path === '/api/orchestrator') {
    const orchestrator = ensureSystemOrchestrator(db);
    sendJson(res, 200, { orchestrator, registry: listRegistryEntries(db), plans: listPlans(db, 10) });
    return true;
  }

  if (method === 'GET' && path === '/api/orchestrator/registry') {
    sendJson(res, 200, { agents: listRegistryEntries(db) });
    return true;
  }

  if (method === 'GET' && path === '/api/orchestrator/plans') {
    const rawLimit = searchParams?.get('limit');
    sendJson(res, 200, { plans: listPlans(db, rawLimit ? Number(rawLimit) : 20) });
    return true;
  }

  if (method === 'POST' && path === '/api/orchestrator/plans') {
    const body = await readJsonBody(req);
    const userPrompt = typeof body.userPrompt === 'string' ? body.userPrompt.trim() : '';
    const steps = Array.isArray(body.steps) ? (body.steps as PlanStepInput[]) : [];
    if (!userPrompt || steps.length === 0) {
      sendJson(res, 400, { error: 'userPrompt and non-empty steps array are required.' });
      return true;
    }
    try {
      sendJson(res, 201, createOrchestrationPlan(db, { userPrompt, steps }));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid orchestration plan.' });
    }
    return true;
  }

  const planCancelMatch = path.match(/^\/api\/orchestrator\/plans\/([^/]+)\/cancel$/);
  if (method === 'POST' && planCancelMatch) {
    const plan = cancelPlan(db, decodeURIComponent(planCancelMatch[1]));
    if (!plan) sendJson(res, 404, { error: 'Plan not found.' });
    else sendJson(res, 200, { plan });
    return true;
  }

  const planRecoverMatch = path.match(/^\/api\/orchestrator\/plans\/([^/]+)\/recover$/);
  if (method === 'POST' && planRecoverMatch) {
    const body = await readJsonBody(req);
    const failedTaskId = typeof body.failedTaskId === 'string' ? body.failedTaskId.trim() : '';
    if (!failedTaskId) {
      sendJson(res, 400, { error: 'failedTaskId is required.' });
      return true;
    }
    const recovery = recoverFailedChildTask(db, failedTaskId);
    if (!recovery) sendJson(res, 409, { error: 'Task cannot be recovered (stopped, not failed, or max attempts reached).' });
    else sendJson(res, 201, { task: recovery });
    return true;
  }

  if (method === 'GET' && path === '/api/goals') {
    const rawLimit = searchParams?.get('limit');
    sendJson(res, 200, { goals: listGoals(db, rawLimit ? Number(rawLimit) : 30) });
    return true;
  }
  if (method === 'POST' && path === '/api/goals') {
    const body = await readJsonBody(req);
    try {
      const goal = createLongTermGoal(db, {
        title: typeof body.title === 'string' ? body.title : '',
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        workspaceDir: typeof body.workspaceDir === 'string' ? body.workspaceDir : undefined,
        milestones: Array.isArray(body.milestones) ? (body.milestones as PlanStepInput[]) : [],
        acceptanceCriteria: Array.isArray(body.acceptanceCriteria) ? (body.acceptanceCriteria as string[]) : undefined,
      });
      sendJson(res, 201, { goal });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to create goal.' });
    }
    return true;
  }
  const goalActionMatch = path.match(/^\/api\/goals\/([^/]+)\/(pause|resume|cancel)$/);
  if (method === 'POST' && goalActionMatch) {
    const goalId = decodeURIComponent(goalActionMatch[1]);
    const action = goalActionMatch[2];
    const goal = action === 'pause' ? pauseGoal(db, goalId) : action === 'resume' ? resumeGoal(db, goalId) : cancelGoal(db, goalId);
    if (!goal) sendJson(res, 404, { error: 'Goal not found.' });
    else sendJson(res, 200, { goal });
    return true;
  }
  const goalMatch = path.match(/^\/api\/goals\/([^/]+)$/);
  if (method === 'GET' && goalMatch) {
    const goal = getGoal(db, decodeURIComponent(goalMatch[1]));
    if (!goal) sendJson(res, 404, { error: 'Goal not found.' });
    else sendJson(res, 200, { goal });
    return true;
  }

  if (method === 'GET' && path === '/api/timeline') {
    const rawLimit = searchParams?.get('limit');
    sendJson(res, 200, {
      timeline: buildExecutionTimeline(db, {
        planId: searchParams?.get('planId') || undefined,
        taskId: searchParams?.get('taskId') || undefined,
        correlationId: searchParams?.get('correlationId') || undefined,
        limit: rawLimit ? Number(rawLimit) : 120,
      }),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/agent-messages/ack') {
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
    const updated = new SqliteAgentMessageRepository(db).markRead(ids);
    sendJson(res, 200, { ok: true, updated });
    return true;
  }

  const planMatch = path.match(/^\/api\/orchestrator\/plans\/([^/]+)$/);
  if (method === 'GET' && planMatch) {
    const plan = getPlanWithTasks(db, decodeURIComponent(planMatch[1]));
    if (!plan) sendJson(res, 404, { error: 'Plan not found.' });
    else sendJson(res, 200, { plan });
    return true;
  }

  if (method === 'GET' && path === '/api/agent-messages') {
    const repo = new SqliteAgentMessageRepository(db);
    const rawLimit = searchParams?.get('limit');
    sendJson(res, 200, {
      messages: repo.listMessages({
        agentId: searchParams?.get('agentId') || undefined,
        taskId: searchParams?.get('taskId') || undefined,
        correlationId: searchParams?.get('correlationId') || undefined,
        limit: rawLimit ? Number(rawLimit) : 60,
      }),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/agent-messages') {
    const body = await readJsonBody(req);
    const fromAgentId = typeof body.fromAgentId === 'string' ? body.fromAgentId.trim() : '';
    const toAgentId = typeof body.toAgentId === 'string' ? body.toAgentId.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';
    const rawType = typeof body.messageType === 'string' ? body.messageType : 'direct';
    try {
      const message = new SqliteAgentMessageRepository(db).sendMessage({
        fromAgentId,
        toAgentId,
        content,
        messageType: VALID_MSG_TYPES.has(rawType) ? (rawType as AgentMessageType) : 'direct',
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        correlationId: typeof body.correlationId === 'string' ? body.correlationId : undefined,
      });
      sendJson(res, 201, { message });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to send agent message.' });
    }
    return true;
  }

  const memSearchMatch = method === 'GET' && path === '/api/memory/search';
  if (memSearchMatch) {
    const q = searchParams?.get('q') ?? '';
    const scope = searchParams?.get('scope') || undefined;
    sendJson(res, 200, { entries: new SqliteMemoryRepository(db).searchRelevant(q, { scope }) });
    return true;
  }

  const privateNoteDel = path.match(/^\/api\/agents\/([^/]+)\/memory\/([^/]+)$/);
  if (method === 'DELETE' && privateNoteDel) {
    const agentId = decodeURIComponent(privateNoteDel[1]);
    const noteId = decodeURIComponent(privateNoteDel[2]);
    const agent = new SqliteAgentRepository(db).getById(agentId);
    if (agent && !canAgentWriteMemory(agent)) {
      sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
      return true;
    }
    const deleted = new SqliteAgentMemoryRepository(db).deleteNote(agentId, noteId);
    if (!deleted) sendJson(res, 404, { error: 'Private memory note not found.' });
    else sendJson(res, 200, { ok: true, deleted: true });
    return true;
  }

  const privateMemMatch = path.match(/^\/api\/agents\/([^/]+)\/memory$/);
  if (privateMemMatch) {
    const agentId = decodeURIComponent(privateMemMatch[1]);
    const agent = new SqliteAgentRepository(db).getById(agentId);
    if (!agent) {
      sendJson(res, 404, { error: 'Agent not found.' });
      return true;
    }
    const repo = new SqliteAgentMemoryRepository(db);
    if (method === 'GET') {
      if (!canAgentReadMemory(agent)) {
        sendJson(res, 403, { error: `Agent "${agent.name}" does not have readMemory permission.` });
        return true;
      }
      sendJson(res, 200, { notes: repo.listByAgent(agentId) });
      return true;
    }
    if (method === 'POST') {
      if (!canAgentWriteMemory(agent)) {
        sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
        return true;
      }
      const body = await readJsonBody(req);
      try {
        const note = repo.addNote(
          agentId,
          typeof body.content === 'string' ? body.content : '',
          typeof body.category === 'string' ? body.category : 'note',
          typeof body.relatedTaskId === 'string' ? body.relatedTaskId : undefined,
        );
        sendJson(res, 201, { note, notes: repo.listByAgent(agentId) });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid private memory note.' });
      }
      return true;
    }
  }

  return false;
}

