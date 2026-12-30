import type { DatabaseSync } from 'node:sqlite';

export interface TimelineEntry {
  timestamp: string;
  source: 'plan' | 'task' | 'run' | 'artifact' | 'message' | 'computer_use' | 'activity';
  id: string;
  type: string;
  summary: string;
  agentId?: string;
  taskId?: string;
  planId?: string;
  correlationId?: string;
  status?: string;
}

export function buildExecutionTimeline(
  db: DatabaseSync,
  filter: { planId?: string; taskId?: string; correlationId?: string; limit?: number },
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const limit = Math.min(300, Math.max(10, Math.round(filter.limit ?? 120)));

  if (filter.planId) {
    const plan = db
      .prepare('SELECT id, user_prompt, status, created_at FROM orchestration_plans WHERE id = ?')
      .get(filter.planId) as { id: string; user_prompt: string; status: string; created_at: string } | undefined;
    if (plan) {
      entries.push({
        timestamp: plan.created_at,
        source: 'plan',
        id: plan.id,
        type: 'orchestration.plan',
        summary: plan.user_prompt.slice(0, 140),
        planId: plan.id,
        status: plan.status,
      });
    }
  }

  const taskClauses: string[] = [];
  const taskParams: string[] = [];
  if (filter.planId) { taskClauses.push('plan_id = ?'); taskParams.push(filter.planId); }
  if (filter.taskId) { taskClauses.push('id = ?'); taskParams.push(filter.taskId); }
  if (taskClauses.length > 0) {
    const tasks = db
      .prepare(`SELECT id, agent_id, plan_id, status, prompt, verified, created_at FROM tasks WHERE ${taskClauses.join(' OR ')} ORDER BY created_at ASC LIMIT ?`)
      .all(...taskParams, limit) as Array<{ id: string; agent_id: string; plan_id: string | null; status: string; prompt: string; verified: number; created_at: string }>;
    for (const t of tasks) {
      entries.push({
        timestamp: t.created_at,
        source: 'task',
        id: t.id,
        type: t.verified ? 'task.verified' : `task.${t.status}`,
        summary: t.prompt.slice(0, 140),
        agentId: t.agent_id,
        taskId: t.id,
        planId: t.plan_id ?? undefined,
        status: t.status,
      });
      const runs = db
        .prepare('SELECT id, agent_id, status, started_at, error_message FROM task_runs WHERE task_id = ? ORDER BY started_at ASC')
        .all(t.id) as Array<{ id: string; agent_id: string; status: string; started_at: string; error_message: string | null }>;
      for (const r of runs) {
        entries.push({
          timestamp: r.started_at,
          source: 'run',
          id: r.id,
          type: `run.${r.status}`,
          summary: r.error_message ? r.error_message.slice(0, 140) : `Task run ${r.status}`,
          agentId: r.agent_id,
          taskId: t.id,
          planId: t.plan_id ?? undefined,
          status: r.status,
        });
      }
      const cuLogs = db
        .prepare('SELECT id, agent_id, tool_name, status, action_summary, created_at FROM computer_use_logs WHERE task_id = ? ORDER BY created_at ASC')
        .all(t.id) as Array<{ id: string; agent_id: string; tool_name: string; status: string; action_summary: string; created_at: string }>;
      for (const c of cuLogs) {
        entries.push({
          timestamp: c.created_at,
          source: 'computer_use',
          id: c.id,
          type: `computer.${c.tool_name}`,
          summary: c.action_summary.slice(0, 140),
          agentId: c.agent_id,
          taskId: t.id,
          planId: t.plan_id ?? undefined,
          status: c.status,
        });
      }
    }
  }

  const msgClauses: string[] = [];
  const msgParams: string[] = [];
  if (filter.correlationId) { msgClauses.push('correlation_id = ?'); msgParams.push(filter.correlationId); }
  if (filter.planId) { msgClauses.push('correlation_id = ?'); msgParams.push(filter.planId); }
  if (filter.taskId) { msgClauses.push('task_id = ?'); msgParams.push(filter.taskId); }
  if (msgClauses.length > 0) {
    const msgs = db
      .prepare(`SELECT id, from_agent_id, message_type, content, task_id, correlation_id, delivery_status, created_at FROM agent_messages WHERE ${msgClauses.join(' OR ')} ORDER BY created_at ASC LIMIT ?`)
      .all(...msgParams, limit) as Array<{ id: string; from_agent_id: string; message_type: string; content: string; task_id: string | null; correlation_id: string | null; delivery_status: string; created_at: string }>;
    for (const m of msgs) {
      entries.push({
        timestamp: m.created_at,
        source: 'message',
        id: m.id,
        type: `agent.message.${m.message_type}`,
        summary: m.content.slice(0, 140),
        agentId: m.from_agent_id,
        taskId: m.task_id ?? undefined,
        correlationId: m.correlation_id ?? undefined,
        status: m.delivery_status,
      });
    }
  }

  return entries
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .slice(0, limit);
}


