import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { SqliteActivityRepository, type ActivityEventRecord } from '../../../shared/database/repositories/activityRepo.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../../modules/tasks/sqliteTaskRepo.ts';
import { SqliteMessageRepository } from '../../../shared/database/repositories/sqliteMessageRepo.ts';
import type { TaskStatus } from '../../../modules/tasks/taskInterfaces.ts';
import { emitTaskEvent, subscribeTaskEvents } from '../../../shared/event-hub/eventHub.ts';
import { cancelRunningTask } from '../../../modules/tasks/taskWorker.ts';
import { emitTaskCreated, redactObservabilityText, safeTaskEventPayload } from '../../../modules/tasks/taskObservability.ts';

function activeAgentCount(db: ReturnType<typeof getDatabase>, taskId: string): number {
  const row = db.prepare(`WITH RECURSIVE task_tree(id, agent_id, status) AS (SELECT id, agent_id, status FROM tasks WHERE id = ? UNION ALL SELECT t.id, t.agent_id, t.status FROM tasks t JOIN task_tree p ON t.parent_task_id = p.id) SELECT COUNT(DISTINCT agent_id) AS count FROM task_tree WHERE status IN ('queued','running','retry_wait')`).get(taskId) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function lastTaskActivityAt(db: ReturnType<typeof getDatabase>, taskId: string, fallback: string): string {
  const row = db.prepare(`WITH RECURSIVE task_tree(id) AS (SELECT ? UNION SELECT tasks.id FROM tasks JOIN task_tree ON tasks.parent_task_id = task_tree.id) SELECT activity_events.created_at FROM activity_events WHERE task_id IN (SELECT id FROM task_tree) ORDER BY seq DESC LIMIT 1`).get(taskId) as { created_at: string } | undefined;
  return row?.created_at ?? fallback;
}

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

const VALID_STATUSES = new Set<string>([
  'pending', 'queued', 'running', 'retry_wait', 'completed', 'failed', 'cancelled',
]);

function safeStreamEvent(event: ActivityEventRecord): Record<string, unknown> {
  const type = event.type === 'provider_attempt' ? 'task.provider_attempt' : event.type === 'fallback' ? 'task.provider_fallback' : event.type;
  return { ...event, type, payload: { ...safeTaskEventPayload(event.payload), type } };
}

export async function handleTaskRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    const activityRepo = getRuntimeConfig().isCloud || isCloudPostgresActive() ? null : new SqliteActivityRepository(getDatabase());
    const lastIdHeader = req.headers['last-event-id'];
    const rawSince =
      (Array.isArray(lastIdHeader) ? lastIdHeader[0] : lastIdHeader) ??
      searchParams?.get('sinceSeq');
    const sinceSeq = rawSince ? Number(rawSince) : null;

    let replaying = sinceSeq !== null && Number.isFinite(sinceSeq) && sinceSeq >= 0;
    let cursor = replaying ? sinceSeq! : 0;
    const buffered = new Map<number, ActivityEventRecord>();
    const writeEvent = (event: ActivityEventRecord) => {
      if (!res.writableEnded) res.write(`id: ${event.seq}\ndata: ${JSON.stringify(safeStreamEvent(event))}\n\n`);
    };
    const unsubscribe = subscribeTaskEvents((event) => {
      if (replaying && event.seq > 0) { buffered.set(event.seq, event); return; }
      if (!res.writableEnded) {
        if (event.seq > 0) writeEvent(event);
        else res.write(`data: ${JSON.stringify(safeStreamEvent(event))}\n\n`);
      }
    });
    const latestSeq = activityRepo ? activityRepo.getLatestSeq() : 0;
    res.write(`data: ${JSON.stringify({ type: 'stream.ready', latestSeq, timestamp: new Date().toISOString() })}\n\n`);
    if (replaying && activityRepo) {
      const MAX_REPLAY_PAGES = 25;
      for (let p = 0; p < MAX_REPLAY_PAGES && !res.writableEnded && cursor < latestSeq; p++) {
        const page = activityRepo.listEventsSince(cursor, 200);
        if (page.length === 0) break;
        for (const event of page) {
          if (res.writableEnded) break;
          writeEvent(event);
        }
        cursor = page[page.length - 1].seq;
      }
      for (const event of [...buffered.values()].sort((a, b) => a.seq - b.seq)) {
        if (res.writableEnded) break;
        if (event.seq > cursor) writeEvent(event);
      }
      replaying = false;
    }
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 20_000);
    keepAlive.unref?.();
    if (typeof res.on === 'function') {
      res.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    }
    return true;
  }

  if (!path.startsWith('/api/tasks')) return false;
  if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('tasks', 'Background task queue requires local SQLite and is unavailable in cloud mode.'));
    return true;
  }
  const db = getDatabase();
  const taskRepo = new SqliteTaskRepository(db);
  const agentRepo = new SqliteAgentRepository(db);

  if (method === 'GET' && path === '/api/tasks') {
    const agentId = searchParams?.get('agentId') || undefined;
    const rawStatus = searchParams?.get('status') || undefined;
    const status = rawStatus && VALID_STATUSES.has(rawStatus) ? (rawStatus as TaskStatus) : undefined;
    const rawLimit = searchParams?.get('limit');
    const limit = rawLimit ? Number(rawLimit) : undefined;
    const rawTasks = taskRepo.list({ agentId, status, limit: limit && Number.isFinite(limit) ? limit : undefined });

    const agentNameMap = new Map(agentRepo.list().map((a) => [a.id, a.name]));
    const taskIds = rawTasks.map((t) => t.id);
    const activeCountMap = new Map<string, number>();
    const lastActivityMap = new Map<string, string>();
    if (taskIds.length > 0) {
      const placeholders = taskIds.map(() => '?').join(',');
      const treeActiveRows = db.prepare(`
        WITH RECURSIVE task_tree(root_id, id, agent_id, status) AS (
          SELECT id, id, agent_id, status FROM tasks WHERE id IN (${placeholders})
          UNION ALL
          SELECT p.root_id, t.id, t.agent_id, t.status FROM tasks t JOIN task_tree p ON t.parent_task_id = p.id
        )
        SELECT root_id, COUNT(DISTINCT agent_id) AS count
        FROM task_tree
        WHERE status IN ('queued','running','retry_wait')
        GROUP BY root_id
      `).all(...taskIds) as Array<{ root_id: string; count: number }>;
      for (const r of treeActiveRows) activeCountMap.set(r.root_id, Number(r.count ?? 0));

      const treeActivityRows = db.prepare(`
        WITH RECURSIVE task_tree(root_id, id) AS (
          SELECT id, id FROM tasks WHERE id IN (${placeholders})
          UNION ALL
          SELECT p.root_id, t.id FROM tasks t JOIN task_tree p ON t.parent_task_id = p.id
        )
        SELECT tt.root_id, MAX(ae.created_at) AS last_at
        FROM task_tree tt
        JOIN activity_events ae ON ae.task_id = tt.id
        GROUP BY tt.root_id
      `).all(...taskIds) as Array<{ root_id: string; last_at: string | null }>;
      for (const r of treeActivityRows) {
        if (r.last_at) lastActivityMap.set(r.root_id, r.last_at);
      }
    }

    const tasks = rawTasks.map((task) => ({
      ...task,
      agentName: agentNameMap.get(task.agentId) ?? task.agentId,
      activeAgentCount: activeCountMap.get(task.id) ?? 0,
      lastActivityAt: lastActivityMap.get(task.id) ?? task.updatedAt,
      lastError: task.lastError ? redactObservabilityText(task.lastError) : undefined,
      safeLastError: task.lastError ? redactObservabilityText(task.lastError) : undefined,
      prompt: redactObservabilityText(task.prompt, 12000),
    }));
    sendJson(res, 200, { tasks });
    return true;
  }

  if (method === 'POST' && path === '/api/tasks') {
    const body = await readJsonBody(req);
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!agentId || !prompt) {
      sendJson(res, 400, { error: 'Both "agentId" and "prompt" are required.' });
      return true;
    }
    if (!agentRepo.getById(agentId)) {
      sendJson(res, 404, { error: 'Agent not found.' });
      return true;
    }
    const rawPayload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>) : {};
    const chat = rawPayload.chatContext && typeof rawPayload.chatContext === 'object' && !Array.isArray(rawPayload.chatContext)
      ? rawPayload.chatContext as Record<string, unknown> : null;
    const safeChatId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,180}$/.test(value) ? value : undefined;
    const chatKey = typeof chat?.chatKey === 'string' ? chat.chatKey.trim().slice(0, 240) : '';
    const userMessageId = safeChatId(chat?.userMessageId);
    const assistantMessageId = safeChatId(chat?.assistantMessageId);
    const { task, created } = taskRepo.enqueue({
      agentId,
      prompt,
      idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() || undefined : undefined,
      priority: typeof body.priority === 'number' ? body.priority : undefined,
      maxAttempts: typeof body.maxAttempts === 'number' ? body.maxAttempts : undefined,
      payload: rawPayload,
    });
    if (created) {
      if (chatKey && userMessageId && assistantMessageId) {
        const messages = new SqliteMessageRepository(db);
        const now = new Date().toISOString();
        messages.append({ id: userMessageId, agentId, chatKey, role: 'user', content: prompt, status: 'completed', createdAt: now });
        messages.append({ id: assistantMessageId, agentId, chatKey, role: 'assistant', content: `Zadanie działa w tle. Identyfikator: ${task.id}`, status: 'completed', createdAt: now });
      }
      emitTaskCreated(task, task.parentTaskId ? taskRepo.getById(task.parentTaskId)?.agentId : undefined);
    }
    sendJson(res, created ? 201 : 200, { task, created });
    return true;
  }

  const runsMatch = path.match(/^\/api\/tasks\/([^/]+)\/runs$/);
  if (method === 'GET' && runsMatch) {
    const taskId = decodeURIComponent(runsMatch[1]);
    if (!taskRepo.getById(taskId)) {
      sendJson(res, 404, { error: 'Task not found.' });
      return true;
    }
    sendJson(res, 200, { runs: taskRepo.listRuns(taskId) });
    return true;
  }

  const observabilityMatch = path.match(/^\/api\/tasks\/([^/]+)\/observability$/);
  if (method === 'GET' && observabilityMatch) {
    const taskId = decodeURIComponent(observabilityMatch[1]);
    const task = taskRepo.getById(taskId);
    if (!task) { sendJson(res, 404, { error: 'Task not found.' }); return true; }
    const afterSeq = Math.max(0, Number(searchParams?.get('afterSeq') ?? 0) || 0);
    const limit = Math.min(500, Math.max(1, Number(searchParams?.get('limit') ?? 300) || 300));
    const events = new SqliteActivityRepository(db).listTaskEvents(taskId, afterSeq, limit);
    const agents = db.prepare(`WITH RECURSIVE task_tree(id, parent_task_id, agent_id, status, prompt, created_at, updated_at, plan_id) AS (
      SELECT id, parent_task_id, agent_id, status, prompt, created_at, updated_at, plan_id FROM tasks WHERE id = ?
      UNION ALL SELECT t.id, t.parent_task_id, t.agent_id, t.status, t.prompt, t.created_at, t.updated_at, t.plan_id FROM tasks t JOIN task_tree p ON t.parent_task_id = p.id
    ) SELECT * FROM task_tree ORDER BY created_at ASC`).all(taskId) as Array<{ id: string; parent_task_id: string | null; agent_id: string; status: string; prompt: string; created_at: string; updated_at: string; plan_id: string | null }>;
    const participants = agents.map((entry) => {
      const agent = agentRepo.getById(entry.agent_id);
      const run = taskRepo.listRuns(entry.id)[0];
      const active = entry.status === 'running' || entry.status === 'queued' || entry.status === 'retry_wait';
      return {
        taskId: entry.id, agentId: entry.agent_id, name: agent?.name ?? entry.agent_id,
        role: agent?.role ?? 'specialist', parentTaskId: entry.parent_task_id ?? undefined,
        parentAgentId: agents.find((parent) => parent.id === entry.parent_task_id)?.agent_id,
        assignedTask: redactObservabilityText(entry.prompt, 180), status: entry.status,
        startedAt: run?.startedAt ?? (entry.id === taskId && entry.status !== 'queued' ? entry.created_at : undefined),
        finishedAt: run?.finishedAt, lastActivityAt: entry.updated_at,
        result: run?.outputText ? redactObservabilityText(run.outputText, 700) : undefined,
        error: run?.errorMessage ? redactObservabilityText(run.errorMessage) : undefined,
        active,
      };
    });
    const tools = db.prepare(`SELECT id, agent_id, agent_name, tool_name, source, status, verified, action_summary, result_summary, error, created_at
      FROM computer_use_logs WHERE task_id = ? ORDER BY created_at ASC`).all(taskId) as Array<{
      id: string; agent_id: string; agent_name: string; tool_name: string; source: string; status: string;
      verified: number; action_summary: string; result_summary: string | null; error: string | null; created_at: string;
    }>;
    const lastSeq = events.at(-1)?.seq ?? afterSeq;
    sendJson(res, 200, {
      task: { ...task, prompt: redactObservabilityText(task.prompt, 12000), lastError: task.lastError ? redactObservabilityText(task.lastError) : undefined,
        agentName: agentRepo.getById(task.agentId)?.name ?? task.agentId, activeAgentCount: activeAgentCount(db, task.id),
        lastActivityAt: lastTaskActivityAt(db, task.id, task.updatedAt),
        safeToResume: task.status === 'failed' && !task.payload.toolDispatchStarted,
        sideEffectState: task.payload.toolDispatchStarted ? 'possible' : 'none' },
      runs: taskRepo.listRuns(taskId).map((run) => ({ ...run, outputText: redactObservabilityText(run.outputText, 12000), errorMessage: run.errorMessage ? redactObservabilityText(run.errorMessage) : undefined })),
      events: events.map(safeStreamEvent),
      participants,
      tools: tools.map((tool) => ({ id: tool.id, agentId: tool.agent_id, agentName: tool.agent_name, toolName: tool.tool_name, source: tool.source, status: tool.status, verified: Boolean(tool.verified), summary: redactObservabilityText(tool.action_summary), resultSummary: tool.result_summary ? redactObservabilityText(tool.result_summary, 500) : undefined, error: tool.error ? redactObservabilityText(tool.error) : undefined, createdAt: tool.created_at })),
      artifacts: taskRepo.listArtifacts(taskId).map((artifact) => ({ ...artifact, content: artifact.content ? redactObservabilityText(artifact.content, 12000) : undefined })), lastSeq,
      hasMore: events.length === limit,
    });
    return true;
  }

  const cancelMatch = path.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    const taskId = decodeURIComponent(cancelMatch[1]);
    const task = taskRepo.cancel(taskId);
    if (!task) {
      sendJson(res, 404, { error: 'Task not found.' });
      return true;
    }
    cancelRunningTask(taskId);
    const chat = task.payload.chatContext && typeof task.payload.chatContext === 'object'
      ? task.payload.chatContext as Record<string, unknown> : null;
    const assistantId = typeof chat?.assistantMessageId === 'string' ? chat.assistantMessageId : '';
    if (assistantId) new SqliteMessageRepository(db).updateById(assistantId, { content: '_(zadanie anulowane)_', status: 'aborted', error: true });
    emitTaskEvent({ type: 'task.cancelled', task, reason: 'Cancelled by user.', executionId: taskRepo.listRuns(taskId)[0]?.id });
    sendJson(res, 200, { task });
    return true;
  }

  const taskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
  if (method === 'GET' && taskMatch) {
    const taskId = decodeURIComponent(taskMatch[1]);
    const task = taskRepo.getById(taskId);
    if (!task) sendJson(res, 404, { error: 'Task not found.' });
    else sendJson(res, 200, { task });
    return true;
  }

  return false;
}

