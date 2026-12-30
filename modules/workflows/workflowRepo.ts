import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { WorkflowStepInput, WorkflowTemplateRecord } from './workflowTypes.ts';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function renderWorkflowVariables(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
}

export class WorkflowRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private rowToRecord(r: Record<string, unknown>): WorkflowTemplateRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      variables: parseJson<string[]>(r.variables_json as string, []),
      steps: parseJson<WorkflowStepInput[]>(r.steps_json as string, []),
      graph: parseJson<{ nodes: unknown[]; edges: unknown[] } | null>(r.graph_json as string | null | undefined, null),
      enabled: Boolean(r.enabled),
      lastRunPlanId: r.last_run_plan_id ? String(r.last_run_plan_id) : undefined,
      lastRunAt: r.last_run_at ? String(r.last_run_at) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  list(): WorkflowTemplateRecord[] {
    const rows = this.db.prepare('SELECT * FROM workflow_templates ORDER BY updated_at DESC').all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToRecord(r));
  }

  getById(id: string): WorkflowTemplateRecord | null {
    const row = this.db.prepare('SELECT * FROM workflow_templates WHERE id = ?').get(id) as unknown as Record<string, unknown> | undefined;
    return row ? this.rowToRecord(row) : null;
  }

  create(input: {
    id?: string;
    name: string;
    description?: string;
    variables?: string[];
    steps?: WorkflowStepInput[];
    graph?: { nodes: unknown[]; edges: unknown[] } | null;
    enabled?: boolean;
  }): WorkflowTemplateRecord {
    const id = input.id?.trim() || `wf-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO workflow_templates (id, name, description, variables_json, steps_json, graph_json, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.name.trim(),
      input.description ?? '',
      JSON.stringify(input.variables ?? []),
      JSON.stringify(input.steps ?? []),
      input.graph ? JSON.stringify(input.graph) : null,
      input.enabled === false ? 0 : 1,
      now,
      now,
    );
    return this.getById(id)!;
  }

  update(id: string, patch: Partial<{
    name: string;
    description: string;
    variables: string[];
    steps: WorkflowStepInput[];
    graph: { nodes: unknown[]; edges: unknown[] } | null;
    enabled: boolean;
    lastRunPlanId: string;
    lastRunAt: string;
  }>): WorkflowTemplateRecord | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextGraph = patch.graph !== undefined ? patch.graph : (existing.graph ?? null);
    this.db.prepare(`
      UPDATE workflow_templates SET
        name = ?, description = ?, variables_json = ?, steps_json = ?, graph_json = ?,
        enabled = ?, last_run_plan_id = ?, last_run_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.name?.trim() ?? existing.name,
      patch.description ?? existing.description,
      JSON.stringify(patch.variables ?? existing.variables),
      JSON.stringify(patch.steps ?? existing.steps),
      nextGraph ? JSON.stringify(nextGraph) : null,
      (patch.enabled ?? existing.enabled) ? 1 : 0,
      patch.lastRunPlanId ?? existing.lastRunPlanId ?? null,
      patch.lastRunAt ?? existing.lastRunAt ?? null,
      now,
      id,
    );
    return this.getById(id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM workflow_templates WHERE id = ?').run(id).changes) > 0;
  }
}
