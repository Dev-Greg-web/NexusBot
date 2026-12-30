import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { handleTaskRoutes } from '../../apps/backend/routes/taskRoutes.ts';
import { emitTaskCreated, emitTaskFailure, failureCode, persistProviderAttempt, persistProviderFallback, recordTaskFileArtifact } from '../../modules/tasks/taskObservability.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';

const dirs: string[] = [];
function dbAtTempPath() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-task-observability-'));
  dirs.push(dir);
  return { dir, dbPath: path.join(dir, 'nexus.db'), db: initDatabase(path.join(dir, 'nexus.db')) };
}
function jsonResponse() {
  let body = '';
  const res = { writeHead: () => res, end: (value?: string) => { body = value ?? ''; } } as unknown as ServerResponse;
  return { res, read: () => JSON.parse(body) as Record<string, unknown> };
}
async function getDetail(taskId: string) {
  const { res, read } = jsonResponse();
  await handleTaskRoutes('GET', `/api/tasks/${encodeURIComponent(taskId)}/observability`, { headers: {} } as IncomingMessage, res,
    async () => ({}), (target, status, payload) => { target.writeHead(status); target.end(JSON.stringify(payload)); });
  return read();
}

afterEach(() => {
  closeDatabase();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('durable Task Observability Center data', () => {
  it('keeps task event history beyond the Dock retention cap and across a database restart', () => {
    const { dbPath, db } = dbAtTempPath();
    const activity = new SqliteActivityRepository(db);
    for (let i = 0; i < 520; i += 1) activity.recordEvent({ id: `task-history-${i}`, type: 'task.phase', taskId: 'task-long', payload: { phase: 'RUNNING', attempt: i } });
    for (let i = 0; i < 510; i += 1) activity.recordEvent({ id: `dock-${i}`, type: 'agent.idle', payload: { state: 'IDLE' } });
    closeDatabase();
    const reopened = initDatabase(dbPath);
    const events = new SqliteActivityRepository(reopened).listTaskEvents('task-long', 0, 500);
    expect(events).toHaveLength(500);
    expect(events[0].payload.attempt).toBe(0);
    expect(new SqliteActivityRepository(reopened).listTaskEvents('task-long', 500).map((event) => event.payload.attempt)).toEqual([500, 501, 502, 503, 504, 505, 506, 507, 508, 509, 510, 511, 512, 513, 514, 515, 516, 517, 518, 519]);
  });

  it('replays more than 100 missed SSE events in order without dropping the latest sequence', async () => {
    const { db } = dbAtTempPath();
    const activity = new SqliteActivityRepository(db);
    for (let i = 0; i < 225; i += 1) activity.recordEvent({ id: `replay-${i}`, type: 'task.progress', taskId: 'replay-task', payload: { summary: `step ${i}` } });
    activity.recordEvent({ id: 'replay-private-task', type: 'task.created', taskId: 'replay-task', payload: { type: 'task.created', task: { id: 'replay-task', prompt: 'private task text', idempotencyKey: 'private-key', payload: { chatContext: 'private-context' } } } });
    const req = new EventEmitter() as EventEmitter & { headers: Record<string, string> };
    req.headers = { 'last-event-id': '0' };
    let output = '';
    const res = { writableEnded: false, writeHead: () => res, write: (chunk: string) => { output += chunk; } } as unknown as ServerResponse;
    await handleTaskRoutes('GET', '/api/stream', req as IncomingMessage, res, async () => ({}), () => undefined);
    req.emit('close');
    const replayed = [...output.matchAll(/id: (\d+)\ndata: (\{[^\n]+\})/g)].map((match) => ({ seq: Number(match[1]), event: JSON.parse(match[2]) as { type: string } }));
    expect(replayed).toHaveLength(226);
    expect(replayed[0].seq).toBeLessThan(replayed.at(-1)!.seq);
    expect(replayed.filter((item) => item.event.type === 'task.progress')).toHaveLength(225);
    const privateTaskEvent = replayed.find((item) => item.event.type === 'task.created')?.event as { payload: { task: Record<string, unknown> } } | undefined;
    expect(privateTaskEvent?.payload.task.prompt).toBeUndefined();
    expect(privateTaskEvent?.payload.task.idempotencyKey).toBeUndefined();
  });

  it('persists provider attempts and fallback transitions with execution IDs and retry numbers', async () => {
    const { db } = dbAtTempPath();
    const agents = new SqliteAgentRepository(db);
    const agent = agents.create({ id: 'obs-agent', name: 'Observability agent' });
    const task = new SqliteTaskRepository(db).enqueue({ agentId: agent.id, prompt: 'provider route test' }).task;
    emitTaskCreated(task);
    persistProviderAttempt({ type: 'provider_attempt', taskId: task.id, agentId: agent.id, runId: 'run-one', executionId: 'exec-one', status: 'failed', provider: 'gemini', modelId: 'gemini-test', attempt: 1, startTime: '2026-01-01T00:00:00Z', endTime: '2026-01-01T00:00:02Z', durationMs: 2000, errorCategory: 'timeout', httpStatus: 504, safeErrorMessage: 'TTFT timeout' });
    persistProviderFallback({ type: 'fallback', taskId: task.id, agentId: agent.id, runId: 'run-one', fromModel: 'gemini-test', toModel: 'openrouter/free', provider: 'openrouter', reason: 'timeout' });
    persistProviderAttempt({ type: 'provider_attempt', taskId: task.id, agentId: agent.id, runId: 'run-one', executionId: 'exec-one', status: 'completed', provider: 'openrouter', modelId: 'openrouter/free', attempt: 2, startTime: '2026-01-01T00:00:03Z', endTime: '2026-01-01T00:00:04Z', durationMs: 1000, finishReason: 'stop' });
    const events = new SqliteActivityRepository(db).listTaskEvents(task.id);
    expect(events.filter((event) => event.type === 'task.provider_attempt')).toHaveLength(2);
    expect(events.find((event) => event.type === 'task.provider_attempt')?.payload).toMatchObject({ executionId: 'exec-one', attempt: 1, httpStatus: 504 });
    expect(events.find((event) => event.type === 'task.provider_fallback')?.payload.toModel).toBe('openrouter/free');
    new SqliteActivityRepository(db).recordEvent({ id: 'legacy-provider-attempt', type: 'provider_attempt', taskId: task.id, payload: { type: 'provider_attempt', status: 'failed', provider: 'gemini', modelId: 'legacy-model' } });
    expect(((await getDetail(task.id)).events as Array<{ id: string; type: string }>).find((event) => event.id === 'legacy-provider-attempt')?.type).toBe('task.provider_attempt');
  });

  it('keeps task failures specific, including provider, phase, execution, retry and side-effect state', async () => {
    const { db } = dbAtTempPath();
    const agents = new SqliteAgentRepository(db);
    const agent = agents.create({ id: 'failure-agent', name: 'Failure agent' });
    const repo = new SqliteTaskRepository(db);
    const task = repo.enqueue({ agentId: agent.id, prompt: 'fail safely' }).task;
    const leased = repo.leaseNext('test-worker', 20_000)!;
    repo.markToolDispatchStarted(task.id);
    const failed = repo.failRun(task.id, leased.run.id, 'Computer Use call rejected: INVALID_TOOL_ARGUMENTS: malformed spec', false, 5000, '', 'gemini', 'gemini-test')!;
    emitTaskFailure({ task: failed, runId: leased.run.id, error: 'Computer Use call rejected: INVALID_TOOL_ARGUMENTS: malformed spec', provider: 'gemini', modelId: 'gemini-test', failingPhase: 'WAITING_FOR_TOOL', failingTool: 'presentation_create' });
    const body = await getDetail(task.id);
    expect(body.task).toMatchObject({ status: 'failed', sideEffectState: 'possible', safeToResume: false });
    expect((body.runs as Array<Record<string, unknown>>)[0]).toMatchObject({ providerId: 'gemini', modelId: 'gemini-test' });
    const failure = (body.events as Array<{ type: string; payload: Record<string, unknown> }>).find((event) => event.type === 'task.failed');
    expect(failure?.payload).toMatchObject({ errorCode: 'INVALID_TOOL_ARGUMENTS', failingPhase: 'WAITING_FOR_TOOL', failingTool: 'presentation_create', executionId: leased.run.id, sideEffectState: 'possible' });
  });

  it('shows only runtime-created agent children and preserves parent-child links', async () => {
    const { db } = dbAtTempPath();
    const agents = new SqliteAgentRepository(db);
    const orchestrator = agents.create({ id: 'obs-orchestrator', name: 'Runtime Orchestrator', role: 'system_orchestrator' });
    const specialist = agents.create({ id: 'obs-specialist', name: 'Runtime Specialist', role: 'specialist' });
    const repo = new SqliteTaskRepository(db);
    const root = repo.enqueue({ agentId: orchestrator.id, prompt: 'actual root task' }).task;
    emitTaskCreated(root);
    expect((await getDetail(root.id)).participants).toHaveLength(1);
    const createdEvent = new SqliteActivityRepository(db).listTaskEvents(root.id)[0];
    const storedTask = createdEvent.payload.task as Record<string, unknown>;
    expect(storedTask.id).toBe(root.id);
    expect(storedTask.prompt).toBeUndefined();
    expect(storedTask.idempotencyKey).toBeUndefined();
    new SqliteActivityRepository(db).recordEvent({ id: 'legacy-task-created', type: 'task.created', taskId: root.id, payload: { type: 'task.created', task: root } });
    const oldTaskEvent = ((await getDetail(root.id)).events as Array<{ id: string; payload: Record<string, unknown> }>).find((event) => event.id === 'legacy-task-created');
    expect((oldTaskEvent?.payload.task as Record<string, unknown>).prompt).toBeUndefined();
    expect((oldTaskEvent?.payload.task as Record<string, unknown>).idempotencyKey).toBeUndefined();
    const child = repo.enqueue({ agentId: specialist.id, parentTaskId: root.id, prompt: 'actual delegated work' }).task;
    emitTaskCreated(child, orchestrator.id);
    const body = await getDetail(root.id);
    expect((body.participants as Array<Record<string, unknown>>).map((item) => item.agentId)).toEqual([orchestrator.id, specialist.id]);
    expect((body.participants as Array<Record<string, unknown>>)[0]).toMatchObject({ name: 'Runtime Orchestrator', role: 'system_orchestrator' });
    expect((body.participants as Array<Record<string, unknown>>)[1]).toMatchObject({ parentTaskId: root.id, parentAgentId: orchestrator.id, name: 'Runtime Specialist' });
    expect((body.events as Array<{ type: string }>).some((event) => event.type === 'task.agent_delegated')).toBe(true);
  });

  it('records tool lifecycle and file artifact metadata without storing arguments', () => {
    const { db, dir } = dbAtTempPath();
    const agent = new SqliteAgentRepository(db).create({ id: 'artifact-agent', name: 'Artifact agent' });
    const repo = new SqliteTaskRepository(db);
    const task = repo.enqueue({ agentId: agent.id, prompt: 'create a file' }).task;
    const run = repo.leaseNext('worker', 20_000)!.run;
    const file = path.join(dir, 'deliverable.txt');
    writeFileSync(file, 'generated content');
    emitTaskEvent({ type: 'task.tool_started', taskId: task.id, agentId: agent.id, runId: run.id, executionId: run.id, toolName: 'fs_write_file', status: 'started', summary: 'Zapis pliku', sideEffectState: 'possible' });
    emitTaskEvent({ type: 'task.tool_completed', taskId: task.id, agentId: agent.id, runId: run.id, executionId: run.id, toolName: 'fs_write_file', status: 'completed', summary: 'Zapis pliku', durationMs: 12, sideEffectState: 'possible' });
    emitTaskEvent({ type: 'task.tool_failed', taskId: task.id, agentId: agent.id, runId: run.id, executionId: `${run.id}:verify`, toolName: 'presentation_inspect', status: 'failed', summary: 'Kontrola prezentacji', safeErrorMessage: 'INVALID_FILE', sideEffectState: 'none' });
    recordTaskFileArtifact({ taskId: task.id, taskRunId: run.id, agentId: agent.id, executionId: run.id, toolName: 'fs_write_file', uri: file });
    repo.updateArtifactVerification(task.id, file, 'passed', 'presentation_inspect');
    const events = new SqliteActivityRepository(db).listTaskEvents(task.id);
    const artifact = repo.listArtifacts(task.id)[0];
    expect(events.map((event) => event.type)).toEqual(['task.tool_started', 'task.tool_completed', 'task.tool_failed', 'task.artifact_created']);
    expect(artifact).toMatchObject({ uri: file, name: 'deliverable.txt', sizeBytes: 17, verificationStatus: 'passed', toolName: 'presentation_inspect' });
    expect(JSON.stringify(events)).not.toContain('generated content');
  });

  it('cancels tasks with a durable cancelled status and never invents a resume path after tool dispatch', async () => {
    const { db } = dbAtTempPath();
    const agent = new SqliteAgentRepository(db).create({ id: 'cancel-agent', name: 'Cancel agent' });
    const repo = new SqliteTaskRepository(db);
    const task = repo.enqueue({ agentId: agent.id, prompt: 'cancel task' }).task;
    const cancelled = repo.cancel(task.id)!;
    emitTaskEvent({ type: 'task.cancelled', task: cancelled, reason: 'Cancelled by user.' });
    const detail = await getDetail(task.id);
    expect((detail.task as Record<string, unknown>).status).toBe('cancelled');
    expect((detail.events as Array<{ type: string }>).map((event) => event.type)).toContain('task.cancelled');
    expect(failureCode('Emergency Stop active — execution halted.')).toBe('EMERGENCY_STOP');
  });

  it('redacts API secrets before task events reach durable history', () => {
    const { db } = dbAtTempPath();
    emitTaskEvent({ type: 'task.progress', taskId: 'secret-task', agentId: 'agent', summary: 'token=sk-1234567890abcdefghijklmnop' });
    const event = new SqliteActivityRepository(db).listTaskEvents('secret-task')[0];
    expect(JSON.stringify(event.payload)).not.toContain('sk-1234567890');
    expect(JSON.stringify(event.payload)).toContain('[REDACTED]');
  });

  it('does not mix event history between task IDs and emits no percentage progress', () => {
    const { db } = dbAtTempPath();
    emitTaskEvent({ type: 'task.progress', taskId: 'isolated-a', agentId: 'agent-a', summary: 'Executing a verified step.' });
    emitTaskEvent({ type: 'task.progress', taskId: 'isolated-b', agentId: 'agent-b', summary: 'Executing another verified step.' });
    const events = new SqliteActivityRepository(db).listTaskEvents('isolated-a');
    expect(events).toHaveLength(1);
    expect(events[0].taskId).toBe('isolated-a');
    expect(events[0].payload).not.toHaveProperty('percent');
    expect(events[0].payload).not.toHaveProperty('progressPercent');
  });

  it('marks Emergency Stop with its real failure code in the task error history', async () => {
    const { db } = dbAtTempPath();
    const agent = new SqliteAgentRepository(db).create({ id: 'stop-agent', name: 'Stop agent' });
    const repo = new SqliteTaskRepository(db);
    const task = repo.enqueue({ agentId: agent.id, prompt: 'stop now' }).task;
    const run = repo.leaseNext('worker-stop', 20_000)!.run;
    emitTaskEvent({ type: 'task.emergency_stop', taskId: task.id, agentId: agent.id, reason: 'Manual Emergency Stop', timestamp: new Date().toISOString(), sideEffectState: 'possible' });
    const failed = repo.failRun(task.id, run.id, 'Emergency Stop active — provider recovery halted.', false)!;
    emitTaskFailure({ task: failed, runId: run.id, error: 'Emergency Stop active — provider recovery halted.', errorCategory: 'emergency_stop' });
    const detail = await getDetail(task.id);
    const event = (detail.events as Array<{ type: string; payload: Record<string, unknown> }>).find((item) => item.type === 'task.failed');
    expect(event?.payload.errorCode).toBe('EMERGENCY_STOP');
    expect((detail.events as Array<{ type: string }>).some((item) => item.type === 'task.emergency_stop')).toBe(true);
  });
});
