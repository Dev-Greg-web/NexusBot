import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../providers/deprecatedModels.ts';

/**
 * Replaces deprecated Gemini 2.5 references in `agent_configs` and `workflow_templates`,
 * clears dead free-model cooldowns (`qwen3.8-27b:free`), and marks stale `invalid_model` /
 * HTTP 404 tasks as failed so they do not auto-retry after restart.
 */
export function migrateDeprecatedModels(db: DatabaseSync): void {
  try {
    db.prepare(`
      UPDATE agent_configs
      SET primary_model_id = ?
      WHERE primary_provider = 'gemini'
        AND (primary_model_id LIKE 'gemini-2.5%' OR primary_model_id LIKE 'gemini-2.0%' OR primary_model_id LIKE 'gemini-1.5%')
    `).run(DEFAULT_ACTIVE_GEMINI_MODEL);
  } catch {
    // Table/column may not exist in older schemas or isolated tests.
  }

  try {
    const wfs = db.prepare(`SELECT id, graph_json FROM workflow_templates WHERE graph_json LIKE '%gemini-2.5%'`).all() as unknown as Array<{ id: string; graph_json: string }>;
    const upd = db.prepare(`UPDATE workflow_templates SET graph_json = ? WHERE id = ?`);
    for (const w of wfs) {
      const next = String(w.graph_json).replace(/gemini-2\.5-(?:flash|pro|flash-lite)/g, DEFAULT_ACTIVE_GEMINI_MODEL);
      upd.run(next, w.id);
    }
  } catch {
    // Table may not exist in isolated tests.
  }

  try {
    db.prepare(`DELETE FROM router_cooldowns WHERE model_key LIKE '%qwen3.8-27b:free%'`).run();
  } catch {
    // Table may not exist in isolated tests.
  }

  try {
    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE tasks
      SET status = 'failed', locked_by = NULL, locked_until = NULL, updated_at = ?
      WHERE status IN ('queued', 'retry_wait')
        AND (last_error LIKE '%invalid_model%' OR last_error LIKE '%HTTP 404%' OR last_error LIKE '%gemini-2.5-pro%')
    `).run(nowIso);
  } catch {
    // Table may not exist in isolated tests.
  }
}
