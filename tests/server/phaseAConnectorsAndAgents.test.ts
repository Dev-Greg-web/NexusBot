import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { ensureMcpConnectors } from '../../modules/connectors/seedMcpConnectors.ts';
import { ConnectorRepository } from '../../modules/connectors/connectorRepo.ts';
import { buildAttachedToolsPrompt } from '../../modules/workflows/workflowAgentNode.ts';
import { ALL_STARTER_BOT_IDS, ensureStarterBots } from '../../modules/agents/starterBots.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { isProtectedSystemAgent, ORCHESTRATOR_ID } from '../../modules/orchestrator/systemOrchestrator.ts';

const tempDirs: string[] = [];

function makeTempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-phase-a-'));
  tempDirs.push(dir);
  return join(dir, 'nexus.db');
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase A — Connectors, Starter Bots & Disabled Agent Sub-Nodes', () => {
  it('idempotently seeds all 10 MCP/API connectors without overwriting user edits', () => {
    const db = initDatabase(makeTempDb());
    ensureMcpConnectors(db);
    const repo = new ConnectorRepository(db);
    const first = repo.list();
    expect(first.length).toBe(10);

    const expectedIds = [
      'google-flow',
      'google-notebook-official',
      'gemini-notebook-mcp',
      'github-mcp',
      'google-workspace-mcp',
      'context7-mcp',
      'obsidian-mcp',
      'telegram-bot-api',
      'youtube-transcript-mcp',
      'playwright-mcp',
    ];
    for (const id of expectedIds) {
      expect(repo.getById(id), `Missing connector ${id}`).not.toBeNull();
    }

    const telegram = repo.getById('telegram-bot-api')!;
    expect(telegram.kind).toBe('rest_api');
    expect(telegram.enabled).toBe(false);
    expect(telegram.requireApproval).toBe(true);
    expect(telegram.secretKeys).toEqual(['TELEGRAM_BOT_TOKEN']);
    const specPaths = Object.keys((telegram.config.openApiSpec as { paths: Record<string, unknown> }).paths);
    expect(specPaths).toEqual(
      expect.arrayContaining([
        '/bot{token}/sendMessage',
        '/bot{token}/getUpdates',
        '/bot{token}/sendDocument',
        '/bot{token}/sendPhoto',
      ]),
    );

    // Simulate user modifying a connector, then re-running seed
    repo.update('context7-mcp', { enabled: true, description: 'User custom note' });
    ensureMcpConnectors(db);
    expect(repo.list().length).toBe(10);
    expect(repo.getById('context7-mcp')?.enabled).toBe(true);
    expect(repo.getById('context7-mcp')?.description).toBe('User custom note');
  });

  it('skips tools marked disabled: true in buildAttachedToolsPrompt', () => {
    const db = initDatabase(makeTempDb());
    ensureMcpConnectors(db);
    const repo = new ConnectorRepository(db);
    repo.update('github-mcp', {
      tools: [
        { name: 'create_pull_request', description: 'Create PR' },
        { name: 'list_issues', description: 'List issues' },
      ],
    });

    const { block, toolNames } = buildAttachedToolsPrompt(db, [
      { kind: 'builtin', id: 'web_search', disabled: false },
      { kind: 'builtin', id: 'shell', disabled: true },
      { kind: 'connector', id: 'github-mcp', toolNames: ['create_pull_request'], disabled: true },
      { kind: 'connector', id: 'github-mcp', toolNames: ['list_issues'], disabled: false },
    ]);

    expect(toolNames).toEqual(['web_search', 'mcp_github-mcp_list_issues']);
    expect(block).toContain('web_search');
    expect(block).toContain('list_issues');
    expect(block).not.toContain('[builtin] shell');
    expect(block).not.toContain('create_pull_request');
  });

  it('seeds 10 unique starter bots, protects nexus-orchestrator, and preserves user bots', () => {
    const db = initDatabase(makeTempDb());
    const agentRepo = new SqliteAgentRepository(db);
    agentRepo.create({ id: 'user-custom-bot', name: 'My Custom Bot' });

    ensureStarterBots(db);
    ensureStarterBots(db); // idempotent second call

    expect(ALL_STARTER_BOT_IDS.length).toBe(10);
    expect(new Set(ALL_STARTER_BOT_IDS).size).toBe(10);

    for (const id of ALL_STARTER_BOT_IDS) {
      expect(agentRepo.getById(id), `Missing starter bot ${id}`).not.toBeNull();
    }

    const orchestrator = agentRepo.getById(ORCHESTRATOR_ID)!;
    expect(isProtectedSystemAgent(ORCHESTRATOR_ID, orchestrator)).toBe(true);

    const wfArchitect = agentRepo.getById('workflow-architect')!;
    expect(wfArchitect).not.toBeNull();
    expect(wfArchitect.isSystem).toBe(true);
    expect(wfArchitect.role).toBe('system_hidden');

    expect(agentRepo.getById('user-custom-bot')?.name).toBe('My Custom Bot');
  });
});
