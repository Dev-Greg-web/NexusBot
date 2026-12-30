import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { classifyTool, evaluateAccess } from '../../modules/computer-use/computerUsePermissions.ts';
import { resolveToolSource } from '../../modules/computer-use/computerUseToolClassification.ts';

describe('AUDIT-014: message repo read purity, classifyTool, code_run batch guard & timezone update', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  afterEach(() => {
    closeDatabase();
  });

  it('listByAgent does not mutate legacy chat_key rows', () => {
    const db = getDatabase();
    const agent = new SqliteAgentRepository(db).create({ name: 'MsgBot' });
    db.prepare(`INSERT INTO chat_messages (id, agent_id, chat_key, seq, role, content, error, status, created_at) VALUES ('m-leg', ?, '', 1, 'user', 'hello', 0, 'completed', ?)`).run(agent.id, new Date().toISOString());

    const repo = new SqliteMessageRepository(db);
    // Querying a new thread must NOT hijack legacy row
    expect(repo.listByAgent(agent.id, undefined, `${agent.id}::new-thread`)).toHaveLength(0);
    const row = db.prepare(`SELECT chat_key FROM chat_messages WHERE id = 'm-leg'`).get() as { chat_key: string };
    expect(row.chat_key).toBe('');
  });

  it('classifies read-only local/doc/browser/git tools accurately and blocks code_run in computer_batch when terminal disabled', () => {
    expect(classifyTool('fs_search')).toEqual({ requiredPermission: 'computer.files.read', mutating: false, sensitive: false });
    expect(classifyTool('doc_read')).toEqual({ requiredPermission: 'computer.files.read', mutating: false, sensitive: false });
    expect(classifyTool('browser_web_search')).toEqual({ requiredPermission: 'computer.observe', mutating: false, sensitive: false });
    expect(classifyTool('git_status')).toEqual({ requiredPermission: 'computer.files.read', mutating: false, sensitive: false });
    expect(resolveToolSource('code_run')).toBe('local_shell');

    const db = getDatabase();
    const agent = new SqliteAgentRepository(db).create({
      name: 'BatchBot',
      permissions: { 'computer.windows': true, 'computer.terminal': true },
    });
    const decision = evaluateAccess({
      agent,
      tool: { name: 'computer_batch', source: 'desk_mcp', description: 'Batch tools', inputSchema: {}, requiredPermission: 'computer.windows', mutating: true, sensitive: false },
      args: { steps: [{ tool: 'code_run', args: { language: 'python', code: 'print(1)' } }] },
      settings: {
        mode: 'full_autonomous', agentAuthScope: 'all_agents', approvedDirs: [], allowAllUserDirs: false,
        terminalEnabled: false, desktopControlMode: 'cooperative', desktopIdleThresholdMs: 5000,
        sensitiveApprovalRequired: true, emergencyHotkey: 'Ctrl+Shift+F12', updatedAt: new Date().toISOString(),
      },
      emergencyStopped: false,
      paused: false,
    });
    expect(decision.decision).toBe('deny');
  });

  it('persists timezone updates in SqliteProactiveRepository.updateSchedule', () => {
    const db = getDatabase();
    const agent = new SqliteAgentRepository(db).create({ name: 'CronBot' });
    const repo = new SqliteProactiveRepository(db);
    const trigger = repo.createTrigger({
      targetAgentId: agent.id,
      name: 'Daily Trigger',
      eventType: 'schedule.tick',
      promptTemplate: 'daily',
      enabled: true,
    });
    const created = repo.createSchedule({
      triggerId: trigger.id,
      cronExpr: '0 9 * * *',
      timezone: 'UTC',
      nextRunAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    const updated = repo.updateSchedule(created.id, { timezone: 'Europe/Warsaw' });
    expect(updated?.timezone).toBe('Europe/Warsaw');
    expect(repo.getSchedule(created.id)?.timezone).toBe('Europe/Warsaw');
  });
});
