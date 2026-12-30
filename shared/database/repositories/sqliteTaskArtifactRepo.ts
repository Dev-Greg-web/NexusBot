import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TaskArtifactRecord } from '../../../modules/tasks/taskInterfaces.ts';

interface TaskArtifactRow {
  id: string; task_run_id: string; kind: string; name: string; content: string | null;
  uri: string | null; size_bytes: number | null; verification_status: string | null;
  tool_name: string | null; created_at: string;
}

export class SqliteTaskArtifactRepository {
  constructor(private readonly db: DatabaseSync) {}

  add(runId: string, kind: string, name: string, content: string, metadata: Pick<TaskArtifactRecord, 'uri' | 'sizeBytes' | 'verificationStatus' | 'toolName'> = {}): TaskArtifactRecord {
    const id = `art-${randomUUID()}`, createdAt = new Date().toISOString();
    const normUri = metadata.uri ? path.resolve(metadata.uri) : null;
    this.db.prepare(`INSERT INTO task_artifacts (id, task_run_id, kind, name, content, uri, size_bytes, verification_status, tool_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, runId, kind, name, content, normUri, metadata.sizeBytes ?? null, metadata.verificationStatus ?? null, metadata.toolName ?? null, createdAt);
    return { id, taskRunId: runId, kind, name, content, ...metadata, ...(normUri ? { uri: normUri } : {}), createdAt };
  }

  updateVerification(taskId: string, uri: string, status: 'pending' | 'passed' | 'failed' | 'skipped', toolName?: string): void {
    this.db.prepare(`UPDATE task_artifacts SET verification_status = ?, tool_name = COALESCE(?, tool_name) WHERE uri = ? AND task_run_id IN (SELECT id FROM task_runs WHERE task_id = ?)`)
      .run(status, toolName ?? null, path.resolve(uri), taskId);
  }

  list(taskId: string): TaskArtifactRecord[] {
    const rows = this.db.prepare(`SELECT a.id, a.task_run_id, a.kind, a.name, a.content, a.uri, a.size_bytes, a.verification_status, a.tool_name, a.created_at
      FROM task_artifacts a JOIN task_runs r ON r.id = a.task_run_id WHERE r.task_id = ? ORDER BY a.created_at ASC`)
      .all(taskId) as unknown as TaskArtifactRow[];
    return rows.map((row) => ({
      id: row.id, taskRunId: row.task_run_id, kind: row.kind, name: row.name, content: row.content ?? undefined,
      uri: row.uri ?? undefined, sizeBytes: row.size_bytes === null ? undefined : Number(row.size_bytes),
      verificationStatus: row.verification_status === 'pending' || row.verification_status === 'passed' || row.verification_status === 'failed' || row.verification_status === 'skipped' ? row.verification_status : undefined,
      toolName: row.tool_name ?? undefined, createdAt: row.created_at,
    }));
  }
}


