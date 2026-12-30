/**
 * Real-world Windows Emergency Stop Verification Suite (Tests A-G + Regressions).
 * Uses real SQLite DB, real desk-mcp process, and real Windows desktop checks.
 */
import { execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase, initDatabase } from '../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../shared/database/repositories/sqliteAgentRepo.ts';
import { computerUseService, shutdownComputerUse } from '../modules/computer-use/computerUseService.ts';
import { killSwitch } from '../shared/security/killSwitch.ts';
import { ORCHESTRATOR_ID } from '../modules/orchestrator/systemOrchestrator.ts';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isProcessRunning(name) {
  try {
    const out = execSync(`tasklist /FI "IMAGENAME eq ${name}" /NH`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.toLowerCase().includes(name.toLowerCase());
  } catch {
    return false;
  }
}

async function main() {
  initDatabase();
  const repo = new SqliteAgentRepository(getDatabase());
  const orchestrator = repo.getById(ORCHESTRATOR_ID);
  if (!orchestrator) throw new Error('Orchestrator missing');

  const prevSettings = computerUseService.getSettings();
  const queuedFile = path.join(os.homedir(), 'Desktop', 'NEXUS_SHOULD_NOT_EXIST_STOP.txt');
  try { if (existsSync(queuedFile)) rmSync(queuedFile, { force: true }); } catch {}

  const authSub = repo.create({
    id: 'temp-estop-sub',
    name: 'Authorized Estop Subagent',
    description: 'Subagent with full CU permissions',
    category: 'Operations',
    icon: 'star',
    color: 'emerald',
    instructions: '',
    permissions: {
      'computer.observe': true,
      'computer.mouse': true,
      'computer.keyboard': true,
      'computer.windows': true,
      'computer.files.read': true,
      'computer.files.write': true,
      'computer.terminal': true,
    },
    status: 'Ready',
  });

  try {
    computerUseService.resetEmergencyStop();
    computerUseService.updateSettings({
      mode: 'full_autonomous',
      agentAuthScope: 'all_agents',
      sensitiveApprovalRequired: false,
      terminalEnabled: true,
    });

    // TEST A — Calculator
    await computerUseService.start();
    const hadCalcBeforeA = isProcessRunning('CalculatorApp.exe');
    computerUseService.triggerEmergencyStop('Test A Calculator Lock');
    const calcA = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\calc.exe' },
      taskId: 'estop-test-a',
    });
    await sleep(600);
    const calcOpenedA = !hadCalcBeforeA && isProcessRunning('CalculatorApp.exe');
    const logsA = computerUseService.listLogs(20).filter((l) => l.taskId === 'estop-test-a' && l.status === 'blocked');
    record('TEST A CALCULATOR BLOCKED', !calcA.ok && calcA.status === 'blocked' && !calcOpenedA && logsA.length > 0, `status=${calcA.status} opened=${calcOpenedA} logged=${logsA.length}`);

    // TEST B — Running Workflow Interruption
    computerUseService.resetEmergencyStop();
    await computerUseService.start();
    const hadCalcBeforeB = isProcessRunning('CalculatorApp.exe');
    const step1 = computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_wait',
      args: { ms: 2500 },
      taskId: 'estop-test-b',
    });
    const step2 = computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\calc.exe' },
      taskId: 'estop-test-b',
    });
    await sleep(80);
    computerUseService.triggerEmergencyStop('Test B Mid-Workflow Stop');
    const [r1, r2] = await Promise.all([step1, step2]);
    await sleep(400);
    const calcOpenedB = !hadCalcBeforeB && isProcessRunning('CalculatorApp.exe');
    record('TEST B RUNNING WORKFLOW STOPPED', !r2.ok && !calcOpenedB, `step1=${r1.status} step2=${r2.status} calcOpened=${calcOpenedB}`);

    // TEST C — Subagents Blocked
    const subC = await computerUseService.executeTool({
      agent: authSub,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\calc.exe' },
      taskId: 'estop-test-c',
    });
    const subFsC = await computerUseService.executeTool({
      agent: authSub,
      toolName: 'fs_write_file',
      args: { path: queuedFile, content: 'SHOULD NOT EXIST' },
      taskId: 'estop-test-c',
    });
    record('TEST C SUBAGENTS BLOCKED', !subC.ok && subC.status === 'blocked' && !subFsC.ok && subFsC.status === 'blocked' && !existsSync(queuedFile), `gui=${subC.status} fs=${subFsC.status}`);

    // TEST D — Queued Actions Cancelled
    computerUseService.resetEmergencyStop();
    await computerUseService.start();
    const hadCalcBeforeD = isProcessRunning('CalculatorApp.exe');
    const qPromises = [
      computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_wait', args: { ms: 1500 }, taskId: 'estop-test-d' }),
      computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_launch', args: { path: 'C:\\Windows\\System32\\calc.exe' }, taskId: 'estop-test-d' }),
      computerUseService.executeTool({ agent: orchestrator, toolName: 'fs_write_file', args: { path: queuedFile, content: 'BAD' }, taskId: 'estop-test-d' }),
      computerUseService.executeTool({ agent: orchestrator, toolName: 'shell_exec', args: { command: 'Write-Output BAD' }, taskId: 'estop-test-d' }),
      computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 10, y: 10 }, taskId: 'estop-test-d' }),
    ];
    await sleep(30);
    computerUseService.triggerEmergencyStop('Test D Queue Drain');
    const qResults = await Promise.all(qPromises);
    await sleep(400);
    const anyQueuedSucceeded = qResults.slice(1).some((r) => r.ok);
    const calcOpenedD = !hadCalcBeforeD && isProcessRunning('CalculatorApp.exe');
    record('TEST D QUEUED ACTIONS CANCELLED', !anyQueuedSucceeded && !existsSync(queuedFile) && !calcOpenedD, `statuses=${qResults.map((r) => r.status).join(',')} fileExists=${existsSync(queuedFile)}`);

    // TEST E — FULL AUTONOMOUS Cannot Override Emergency Stop
    computerUseService.updateSettings({ mode: 'full_autonomous', agentAuthScope: 'all_agents' });
    const eNotepad = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\notepad.exe' },
      taskId: 'estop-test-e',
    });
    const eCalc = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\calc.exe' },
      taskId: 'estop-test-e',
    });
    record('TEST E FULL AUTONOMOUS OVERRIDDEN', eNotepad.status === 'blocked' && eCalc.status === 'blocked', `notepad=${eNotepad.status} calc=${eCalc.status}`);

    // TEST F — Backend Restart Persistence
    closeDatabase();
    initDatabase();
    const persistedStopped = killSwitch.isStopped();
    const fCalc = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\calc.exe' },
      taskId: 'estop-test-f',
    });
    record('TEST F BACKEND RESTART PERSISTENCE', persistedStopped && fCalc.status === 'blocked', `persistedStopped=${persistedStopped} postRestartStatus=${fCalc.status}`);

    // TEST G — Race Condition (5 staggered iterations)
    let raceViolations = 0;
    const delays = [0, 10, 25, 50, 100];
    for (let i = 0; i < delays.length; i++) {
      computerUseService.resetEmergencyStop();
      await computerUseService.start();
      const hadCalcBeforeG = isProcessRunning('CalculatorApp.exe');
      const p1 = computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_wait', args: { ms: 800 }, taskId: `estop-test-g-${i}` });
      const p2 = computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_launch', args: { path: 'C:\\Windows\\System32\\calc.exe' }, taskId: `estop-test-g-${i}` });
      const p3 = computerUseService.executeTool({ agent: orchestrator, toolName: 'fs_write_file', args: { path: queuedFile, content: 'RACE' }, taskId: `estop-test-g-${i}` });
      await sleep(delays[i]);
      computerUseService.triggerEmergencyStop(`Test G Race ${i}`);
      const [_, res2, res3] = await Promise.all([p1, p2, p3]);
      if (res2.ok || res3.ok || existsSync(queuedFile) || (!hadCalcBeforeG && isProcessRunning('CalculatorApp.exe'))) {
        raceViolations += 1;
      }
    }
    record('TEST G RACE CONDITION (5 RUNS)', raceViolations === 0, `violations=${raceViolations}/5`);

    // REGRESSION — After explicit release, modes still work
    computerUseService.resetEmergencyStop();
    computerUseService.updateSettings({ mode: 'observe_only' });
    const regObsBlock = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 10, y: 10 } });
    computerUseService.updateSettings({ mode: 'full_autonomous' });
    const regShot = await computerUseService.captureScreenshot({ scale: 0.25, format: 'jpeg' });
    record('REGRESSION AFTER RELEASE', regObsBlock.status === 'blocked' && regShot.ok, `observeBlocked=${regObsBlock.status === 'blocked'} screenshotOk=${regShot.ok}`);
  } finally {
    computerUseService.resetEmergencyStop();
    computerUseService.updateSettings(prevSettings);
    try { new SqliteAgentRepository(getDatabase()).delete(authSub.id); } catch {}
    try { if (existsSync(queuedFile)) rmSync(queuedFile, { force: true }); } catch {}
    await shutdownComputerUse();
    closeDatabase();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} Emergency Stop tests passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  void shutdownComputerUse().finally(() => process.exit(1));
});
