import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { migrateDeprecatedModels } from '../../shared/database/db/migrateDeprecatedModels.ts';

describe('migrateDeprecatedModels', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-mig-dep-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('migrates gemini-2.5 models in agent_configs and workflow_templates and clears qwen3.8 cooldowns', () => {
    const db = getDatabase();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO agents (id, name, description, role, created_at, updated_at) VALUES ('a1', 'Bot', 'd', 'specialist', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO agent_configs (agent_id, instructions, router_mode, primary_provider, primary_model_id, fallbacks_json, free_pool_ids_json, use_openrouter_free_auto, temperature, max_tokens) VALUES ('a1', 'i', 'auto_fallback', 'gemini', 'gemini-2.5-flash', '[]', '[]', 1, 0.4, 4096)`).run();
    db.prepare(`INSERT INTO workflow_templates (id, name, description, variables_json, steps_json, graph_json, enabled, created_at, updated_at) VALUES ('wf1', 'WF', '', '[]', '[]', '{"nodes":[{"id":"n1","model":"gemini-2.5-flash"}]}', 1, ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO router_cooldowns (model_key, until_ms, reason, updated_at) VALUES ('openrouter:qwen/qwen3.8-27b:free', 9999999999999, '404', ?)`).run(now);

    migrateDeprecatedModels(db);

    const cfg = db.prepare(`SELECT primary_model_id FROM agent_configs WHERE agent_id = 'a1'`).get() as { primary_model_id: string };
    expect(cfg.primary_model_id).toBe('gemini-4-hydrogen');

    const wf = db.prepare(`SELECT graph_json FROM workflow_templates WHERE id = 'wf1'`).get() as { graph_json: string };
    expect(wf.graph_json).toContain('gemini-4-hydrogen');
    expect(wf.graph_json).not.toContain('gemini-2.5');

    const cds = db.prepare(`SELECT * FROM router_cooldowns WHERE model_key LIKE '%qwen3.8%'`).all();
    expect(cds).toHaveLength(0);
  });
});
