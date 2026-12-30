import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { ConnectorRepository } from '../../modules/connectors/connectorRepo.ts';
import { ensureMcpConnectors } from '../../modules/connectors/seedMcpConnectors.ts';
import { buildWorkflowNodeCatalog } from '../../modules/workflows/workflowNodeCatalog.ts';

describe('Workflow MCP catalog & connector isolation', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
    ensureMcpConnectors(db);
  });

  it('seeds all 3 MCP connectors idempotently', () => {
    const repo = new ConnectorRepository(db);
    expect(repo.getById('google-flow')).not.toBeNull();
    expect(repo.getById('google-notebook-official')).not.toBeNull();
    expect(repo.getById('gemini-notebook-mcp')).not.toBeNull();

    // Idempotent second call
    ensureMcpConnectors(db);
    expect(repo.getById('google-notebook-official')?.enabled).toBe(false);
    expect(repo.getById('google-notebook-official')?.config.headerNames).toContain('x-goog-user-project');
    expect(repo.getById('gemini-notebook-mcp')?.requireApproval).toBe(true);
  });

  it('returns 6 Google Flow nodes, 8 Official NotebookLM nodes, and ALL 55 dynamically discovered CLI nodes', () => {
    const repo = new ConnectorRepository(db);
    const cliTools = Array.from({ length: 55 }, (_, i) => ({
      name: `nlm_tool_${i + 1}`,
      description: `Dynamic NotebookLM CLI tool ${i + 1}`,
      inputSchema: { type: 'object', properties: { notebook_id: { type: 'string' } } },
    }));
    repo.update('gemini-notebook-mcp', { tools: cliTools });

    const catalog = buildWorkflowNodeCatalog(db);
    expect(catalog.categories.google_flow).toHaveLength(6);
    expect(catalog.categories.notebooklm_official).toHaveLength(8);
    // Must contain all 55 dynamic tools without hardcoded cap
    for (const tool of cliTools) {
      expect(catalog.categories.notebooklm_cli.some((n) => n.toolName === tool.name)).toBe(true);
    }
    expect(catalog.categories.notebooklm_cli.length).toBeGreaterThanOrEqual(55);
  });
});
