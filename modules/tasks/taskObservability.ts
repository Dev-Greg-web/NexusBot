import path, { basename } from 'node:path';
import { statSync } from 'node:fs';
import type { TaskRecord } from './taskInterfaces.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';

const SECRET_PATTERNS = [
  /(api[_-]?key|token|password|secret)(\s*[=:]\s*['"]?)[^\s,'"}]+/gi,
  /\b(sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/g,
];

export function redactObservabilityText(value: string, maxLength = 500): string {
  return value
    .replace(SECRET_PATTERNS[0], '$1$2[REDACTED]')
    .replace(SECRET_PATTERNS[1], '[REDACTED]')
    .slice(0, maxLength);
}

export function redactObservabilityValue(value: unknown): unknown {
  if (typeof value === 'string') return redactObservabilityText(value, 12000);
  if (Array.isArray(value)) return value.map(redactObservabilityValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, /api.?key|password|secret|authorization|access.?token/i.test(key) ? '[REDACTED]' : redactObservabilityValue(item),
    ]));
  }
  return value;
}

export function safeTaskEventPayload(payload: unknown): Record<string, unknown> {
  const safe = redactObservabilityValue(payload);
  if (!safe || typeof safe !== 'object' || Array.isArray(safe)) return {};
  const event = safe as Record<string, unknown>;
  const rawTask = event.task;
  if (rawTask && typeof rawTask === 'object' && !Array.isArray(rawTask)) {
    const task = { ...rawTask as Record<string, unknown> };
    delete task.prompt;
    delete task.payload;
    delete task.idempotencyKey;
    delete task.lastError;
    event.task = task;
  }
  return event;
}

export function describeTaskTool(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'presentation_create') {
    const spec = args.spec && typeof args.spec === 'object' ? args.spec as Record<string, unknown> : {};
    const slides = Array.isArray(spec.slides) ? spec.slides.length : undefined;
    return `Tworzenie prezentacji${slides ? ` — ${slides} slajdów` : ''}`;
  }
  const known: Record<string, string> = {
    browser_web_search: 'Wyszukiwanie internetowe', browser_open_url: 'Otwieranie strony internetowej',
    presentation_inspect: 'Kontrola prezentacji', presentation_render_previews: 'Renderowanie podglądów prezentacji',
    doc_create: 'Tworzenie dokumentu', fs_write_file: 'Zapis pliku', fs_edit_file: 'Edycja pliku',
    computer_launch: `Uruchamianie aplikacji${typeof args.path === 'string' && args.path ? `: ${basename(args.path)}` : ''}`,
    computer_focus: `Przełączanie okna${typeof args.title === 'string' && args.title ? `: ${args.title}` : ''}`,
    computer_type: 'Wpisywanie tekstu',
    computer_set_value: 'Ustawianie wartości pola',
    computer_key: `Skrót/klawisz${typeof args.key === 'string' && args.key ? `: ${args.key}` : ''}`,
    computer_click: 'Kliknięcie myszą',
    computer_double_click: 'Podwójne kliknięcie',
    computer_right_click: 'Kliknięcie prawym przyciskiem',
    computer_drag: 'Przeciągnięcie elementu',
    computer_scroll: 'Przewijanie ekranu',
    computer_screenshot: 'Zrzut ekranu do analizy',
    computer_active_window: 'Sprawdzanie aktywnego okna',
    computer_windows: 'Lista otwartych okien',
    computer_wait: 'Oczekiwanie',
    computer_wait_window: 'Oczekiwanie na okno',
  };
  return known[toolName] ?? `Uruchomiono narzędzie ${toolName}`;
}

export function emitTaskCreated(task: TaskRecord, parentAgentId?: string): void {
  emitTaskEvent({ type: 'task.created', task });
  if (task.parentTaskId) {
    emitTaskEvent({
      type: 'task.agent_delegated', taskId: task.parentTaskId, childTaskId: task.id, parentTaskId: task.parentTaskId,
      agentId: task.agentId, parentAgentId, assignedTask: redactObservabilityText(task.prompt, 180),
    });
  }
}

export function failureCode(message: string, category?: string): string {
  if (/emergency stop/i.test(message)) return 'EMERGENCY_STOP';
  if (/invalid_tool_arguments|not a valid json object|double-serialized json|schema validation failed/i.test(message)) return 'INVALID_TOOL_ARGUMENTS';
  if (/\bHTTP\s*429\b|\(429\)/i.test(message)) return 'HTTP_429';
  if (/\bHTTP\s*404\b|\(404\)/i.test(message)) return 'HTTP_404_INVALID_MODEL';
  if (/\bHTTP\s*(401|403)\b|\((401|403)\)/i.test(message)) return 'AUTH_ERROR';
  if (/\bHTTP\s*5\d\d\b|\(5\d\d\)/i.test(message)) return 'HTTP_PROVIDER_ERROR';
  if (/ttft timed out|stream timed out|request timed out|timeout|timed out/i.test(message)) return 'PROVIDER_TIMEOUT';
  const explicit = message.match(/\b([A-Z][A-Z0-9_]{2,}):/);
  return explicit?.[1] ?? category?.toUpperCase().replace(/[^A-Z0-9_]+/g, '_') ?? 'UNKNOWN_FAILURE';
}

export function emitTaskFailure(input: {
  task: TaskRecord; runId: string; error: string; provider?: string; modelId?: string;
  failingPhase?: string; failingTool?: string; executionId?: string; errorCategory?: string;
}): void {
  const safeErrorMessage = redactObservabilityText(input.error);
  emitTaskEvent({
    type: 'task.failed', task: { ...input.task, lastError: safeErrorMessage }, runId: input.runId,
    error: safeErrorMessage, safeErrorMessage, errorCode: failureCode(safeErrorMessage, input.errorCategory),
    failingPhase: input.failingPhase ?? input.task.phase ?? 'UNKNOWN', failingTool: input.failingTool,
    provider: input.provider, modelId: input.modelId, executionId: input.executionId ?? input.runId,
    retryAttempt: input.task.attempt, sideEffectState: input.task.payload.toolDispatchStarted ? 'possible' : 'none',
  });
}

export function persistProviderAttempt(input: {
  type?: string; taskId: string; agentId: string; runId: string; executionId: string; status: 'started' | 'completed' | 'failed';
  provider: string; modelId: string; attempt: number; startTime: string; endTime?: string; durationMs?: number;
  finishReason?: string; errorCategory?: string; httpStatus?: number; safeErrorMessage?: string;
}): string | undefined {
  emitTaskEvent({
    type: 'task.provider_attempt', taskId: input.taskId, agentId: input.agentId, runId: input.runId,
    executionId: input.executionId, status: input.status, provider: input.provider, modelId: input.modelId,
    attempt: input.attempt, startTime: input.startTime, endTime: input.endTime, durationMs: input.durationMs,
    finishReason: input.finishReason, errorCategory: input.errorCategory, httpStatus: input.httpStatus,
    safeErrorMessage: input.safeErrorMessage ? redactObservabilityText(input.safeErrorMessage) : undefined,
  });
  if (input.status === 'failed') return input.errorCategory;
  if (input.finishReason?.toUpperCase().includes('MALFORMED')) return input.finishReason;
  return undefined;
}

export function persistTaskToolEvent(input: {
  taskId: string; agentId: string; runId: string; executionId: string; status: 'started' | 'completed' | 'failed';
  toolName: string; summary: string; durationMs?: number; safeErrorMessage?: string; sideEffectState: 'none' | 'possible';
}): void {
  const type = input.status === 'started' ? 'task.tool_started' : input.status === 'completed' ? 'task.tool_completed' : 'task.tool_failed';
  emitTaskEvent({ type, ...input, safeErrorMessage: input.safeErrorMessage ? redactObservabilityText(input.safeErrorMessage) : undefined });
}

export function persistProviderFallback(input: {
  type?: string; taskId: string; agentId: string; runId: string; fromModel: string; toModel: string; provider: string; reason: string;
}): void {
  emitTaskEvent({ type: 'task.provider_fallback', taskId: input.taskId, agentId: input.agentId, runId: input.runId,
    fromModel: input.fromModel, toModel: input.toModel, provider: input.provider, reason: redactObservabilityText(input.reason) });
}

const FILE_ARTIFACT_TOOLS = new Set([
  'presentation_create', 'doc_create', 'doc_edit', 'fs_write_file', 'fs_copy', 'fs_move', 'davinci_render_export',
]);

export function recordComputerUseToolArtifact(input: {
  taskId: string; taskRunId?: string; agentId: string; executionId: string; toolName: string;
  args: Record<string, unknown>; raw?: unknown; ok: boolean; verified?: boolean;
}): void {
  if (!input.ok || !input.taskRunId || !FILE_ARTIFACT_TOOLS.has(input.toolName)) return;
  const raw = input.raw && typeof input.raw === 'object' ? input.raw as Record<string, unknown> : {};
  const uri = typeof raw.outputPath === 'string' ? raw.outputPath : typeof raw.path === 'string' ? raw.path
    : typeof input.args.outputPath === 'string' ? input.args.outputPath : typeof input.args.path === 'string' ? input.args.path : undefined;
  if (uri) {
    recordTaskFileArtifact({
      taskId: input.taskId, taskRunId: input.taskRunId, agentId: input.agentId,
      executionId: input.executionId, toolName: input.toolName, uri: path.resolve(uri),
      verificationStatus: input.verified ? 'passed' : 'pending',
    });
  }
}

export function recordComputerUseInspectVerification(input: {
  taskId: string; toolName: string; args: Record<string, unknown>; raw?: unknown; ok: boolean; verified?: boolean;
}): void {
  if (!input.taskId || input.toolName !== 'presentation_inspect' || typeof input.args.filePath !== 'string') return;
  const rawInspect = input.raw && typeof input.raw === 'object' ? input.raw as Record<string, unknown> : {};
  const inspectPath = path.resolve(typeof rawInspect.filePath === 'string' ? rawInspect.filePath : input.args.filePath);
  const status = input.ok && input.verified ? 'passed' : input.ok ? 'pending' : 'failed';
  new SqliteTaskRepository(getDatabase()).updateArtifactVerification(input.taskId, inspectPath, status, input.toolName);
}

export function recordTaskFileArtifact(input: {
  taskId: string; taskRunId: string; agentId: string; executionId: string; toolName: string; uri: string;
  verificationStatus?: 'pending' | 'passed' | 'failed' | 'skipped';
}): void {
  try {
    const resolvedUri = path.resolve(input.uri);
    const file = statSync(resolvedUri);
    if (!file.isFile()) return;
    const artifact = new SqliteTaskRepository(getDatabase()).addArtifact(input.taskRunId, 'file', basename(resolvedUri), '', {
      uri: resolvedUri, sizeBytes: file.size, verificationStatus: input.verificationStatus ?? 'pending', toolName: input.toolName,
    });
    emitTaskEvent({
      type: 'task.artifact_created', taskId: input.taskId, agentId: input.agentId, runId: input.taskRunId,
      artifactId: artifact.id, toolName: input.toolName, name: artifact.name, uri: resolvedUri,
      sizeBytes: artifact.sizeBytes, verificationStatus: artifact.verificationStatus,
    });
  } catch { /* Artifact indexing cannot fail an already completed tool operation. */ }
}


