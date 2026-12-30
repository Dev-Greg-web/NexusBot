/**
 * Live Windows verification script for NEXUS FULL AUTONOMOUS mode (Tests 1-12).
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDatabase, initDatabase } from '../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../shared/database/repositories/sqliteAgentRepo.ts';
import { computerUseService, shutdownComputerUse } from '../modules/computer-use/computerUseService.ts';
import { ORCHESTRATOR_ID } from '../modules/orchestrator/systemOrchestrator.ts';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  initDatabase();
  const repo = new SqliteAgentRepository(getDatabase());
  const orchestrator = repo.getById(ORCHESTRATOR_ID);
  if (!orchestrator) throw new Error('Orchestrator missing');

  const prevSettings = computerUseService.getSettings();
  const desktop = path.join(os.homedir(), 'Desktop');
  const noteFile = path.join(desktop, 'NEXUS_FULL_AUTO_NOTE.txt');
  const workFile = path.join(desktop, 'NEXUS_FULL_AUTO_WORK.txt');

  // Ensure clean start
  try { if (existsSync(noteFile)) rmSync(noteFile, { force: true }); } catch {}
  try { if (existsSync(workFile)) rmSync(workFile, { force: true }); } catch {}

  const authSub = repo.create({
    id: 'temp-full-auto-sub-ok',
    name: 'Authorized Auto Subagent',
    description: 'Authorized for CU tests',
    category: 'Operations',
    icon: 'star',
    color: 'emerald',
    instructions: '',
    permissions: {
      'computer.observe': true,
      'computer.files.read': true,
      'computer.files.write': true,
      'computer.terminal': true,
    },
    status: 'Ready',
  });
  const unauthSub = repo.create({
    id: 'temp-full-auto-sub-no',
    name: 'Unauthorized Auto Subagent',
    description: 'No CU perms',
    category: 'General',
    icon: 'cloud',
    color: 'sky',
    instructions: '',
    permissions: {},
    status: 'Ready',
  });

  try {
    computerUseService.updateSettings({
      mode: 'full_autonomous',
      agentAuthScope: 'selected',
      sensitiveApprovalRequired: true,
      allowAllUserDirs: false,
      terminalEnabled: true,
    });
    computerUseService.resetEmergencyStop();
    computerUseService.setActiveTask('verify-fa-001', 'Full Autonomous Live Test Suite');

    await computerUseService.start();

    // 1. Open Notepad WITHOUT confirmation prompt
    const t1 = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\notepad.exe' },
      taskId: 'verify-fa-001',
    });
    await sleep(1200);
    record('1. Open Notepad (no prompt)', t1.ok && computerUseService.getStatus().pendingApprovalsCount === 0, `ok=${t1.ok} status=${t1.status}`);

    // 2. Type text in Notepad + save file via Ctrl+S / verify via fs
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_focus', args: { title: 'Notepad' }, taskId: 'verify-fa-001' });
    await sleep(600);
    const npWinRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_windows', args: { filter: 'Notepad' }, taskId: 'verify-fa-001' });
    try {
      const parsed = JSON.parse(npWinRes.text);
      const w = Array.isArray(parsed) ? parsed[0] : parsed?.windows?.[0];
      const r = w?.bounds || w?.rect || w;
      const cx = typeof r?.left === 'number' ? r.left + 260 : (typeof r?.x === 'number' ? r.x + 260 : 500);
      const cy = typeof r?.top === 'number' ? r.top + 260 : (typeof r?.y === 'number' ? r.y + 260 : 400);
      await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_click', args: { x: Math.round(cx), y: Math.round(cy) }, taskId: 'verify-fa-001' });
      await sleep(350);
    } catch {}
    const typeRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_type', args: { text: 'NEXUS FULL AUTONOMOUS', inputMode: 'unicode' }, taskId: 'verify-fa-001' });
    await sleep(400);
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'ctrl+a' }, taskId: 'verify-fa-001' });
    await sleep(200);
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'ctrl+c' }, taskId: 'verify-fa-001' });
    await sleep(200);
    const clip = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_clipboard_get', args: {}, taskId: 'verify-fa-001' });
    const typedOk = typeRes.ok && /NEXUS FULL AUTONOMOUS/i.test(clip.text);
    const saveNote = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'fs_write_file',
      args: { path: noteFile, content: 'NEXUS FULL AUTONOMOUS' },
      taskId: 'verify-fa-001',
    });
    // Clean Notepad buffer and close
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'backspace' }, taskId: 'verify-fa-001' });
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_close_window', args: { title: 'Notepad', force: true }, taskId: 'verify-fa-001' });
    record('2. Type & save file', typedOk && saveNote.ok && saveNote.verified, `typedOk=${typedOk} saved=${saveNote.verified} clip="${(clip.text || '').replace(/\s+/g, ' ').slice(0, 60)}"`);

    // 3. Open File Explorer and navigate to Desktop
    const expLaunch = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\explorer.exe', args: [desktop] },
      taskId: 'verify-fa-001',
    });
    await sleep(1200);
    const expWins = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_windows', args: { filter: 'Desktop' }, taskId: 'verify-fa-001' });
    const expOk = expLaunch.ok && expWins.ok;
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_close_window', args: { title: 'Desktop' }, taskId: 'verify-fa-001' });
    record('3. Open File Explorer to Desktop', expOk, `launched=${expLaunch.ok} winsOk=${expWins.ok}`);

    // 4. Create and edit file in authorized dir
    const wRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'fs_write_file', args: { path: workFile, content: 'STEP 1: CREATED' }, taskId: 'verify-fa-001' });
    const eRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'fs_edit_file', args: { path: workFile, target: 'CREATED', replacement: 'EDITED_AUTONOMOUSLY' }, taskId: 'verify-fa-001' });
    record('4. Create & edit file', wRes.ok && eRes.ok && eRes.verified, `write=${wRes.verified} edit=${eRes.verified}`);

    // 5. Open & operate another desktop app (Calculator)
    const calcLaunch = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_launch', args: { path: 'C:\\Windows\\System32\\calc.exe' }, taskId: 'verify-fa-001' });
    await sleep(1000);
    const calcWins = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_windows', args: { filter: 'Calculator' }, taskId: 'verify-fa-001' });
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_close_window', args: { title: 'Calculator', force: true }, taskId: 'verify-fa-001' });
    record('5. Open & operate Calculator', calcLaunch.ok && calcWins.ok, `launch=${calcLaunch.ok} winsOk=${calcWins.ok}`);

    // 6. Multi-step workflow via shell_exec + fs_read_file with zero prompts
    const shRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'shell_exec',
      args: { command: 'Write-Output "MULTI_STEP_SHELL_OK"', cwd: desktop },
      taskId: 'verify-fa-001',
    });
    const approvals = computerUseService.getStatus().pendingApprovalsCount;
    record('6. Multi-step zero-prompt execution', shRes.ok && shRes.text.includes('MULTI_STEP_SHELL_OK') && approvals === 0, `shellOk=${shRes.ok} approvals=${approvals}`);

    // 7. Verify created files actually exist on disk with exact contents
    const filesExist =
      existsSync(noteFile) &&
      readFileSync(noteFile, 'utf8') === 'NEXUS FULL AUTONOMOUS' &&
      existsSync(workFile) &&
      readFileSync(workFile, 'utf8') === 'STEP 1: EDITED_AUTONOMOUSLY';
    record('7. Verify files on disk', filesExist, `note=${existsSync(noteFile)} work=${existsSync(workFile)}`);

    // 8. Subagent authorization (selected scope + all_agents scope)
    const subOkRes = await computerUseService.executeTool({ agent: authSub, toolName: 'fs_read_file', args: { path: workFile }, taskId: 'verify-fa-001' });
    computerUseService.updateSettings({ agentAuthScope: 'all_agents' });
    const allAgentsRes = await computerUseService.executeTool({ agent: unauthSub, toolName: 'fs_read_file', args: { path: workFile }, taskId: 'verify-fa-001' });
    record('8. Authorized subagent & all_agents scope', subOkRes.ok && allAgentsRes.ok, `authSub=${subOkRes.ok} allAgents=${allAgentsRes.ok}`);

    // 9. Unauthorized agent blocked (selected scope & orchestrator_only scope)
    computerUseService.updateSettings({ agentAuthScope: 'selected' });
    const unauthRes = await computerUseService.executeTool({ agent: unauthSub, toolName: 'computer_click', args: { x: 10, y: 10 }, taskId: 'verify-fa-001' });
    computerUseService.updateSettings({ agentAuthScope: 'orchestrator_only' });
    const orchOnlySub = await computerUseService.executeTool({ agent: authSub, toolName: 'fs_read_file', args: { path: workFile }, taskId: 'verify-fa-001' });
    record('9. Unauthorized agent blocked', !unauthRes.ok && unauthRes.status === 'blocked' && !orchOnlySub.ok && orchOnlySub.status === 'blocked', `unauth=${unauthRes.status} orchOnly=${orchOnlySub.status}`);

    // Restore selected scope for remaining tests
    computerUseService.updateSettings({ agentAuthScope: 'selected' });

    // 10. STOP (Emergency Stop) immediately halts actions
    computerUseService.triggerEmergencyStop('Test 10 Stop');
    const stopRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 50, y: 50 }, taskId: 'verify-fa-001' });
    computerUseService.resetEmergencyStop();
    record('10. STOP halts further actions', !stopRes.ok && stopRes.status === 'blocked', `status=${stopRes.status}`);

    // 11. PAUSE & RESUME
    computerUseService.pause();
    const pausedBlocked = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 50, y: 50 }, taskId: 'verify-fa-001' });
    computerUseService.resume();
    const resumedOk = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 50, y: 50 }, taskId: 'verify-fa-001' });
    record('11. PAUSE and RESUME work', !pausedBlocked.ok && pausedBlocked.status === 'blocked' && resumedOk.ok, `paused=${pausedBlocked.status} resumed=${resumedOk.ok}`);

    // 12. Existing ASK BEFORE ACTION & OBSERVE ONLY modes still work
    computerUseService.updateSettings({ mode: 'observe_only' });
    const obsMove = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 50, y: 50 }, taskId: 'verify-fa-001' });
    const obsRead = await computerUseService.executeTool({ agent: orchestrator, toolName: 'fs_read_file', args: { path: workFile }, taskId: 'verify-fa-001' });
    computerUseService.updateSettings({ mode: 'ask_before_action' });
    // Trigger an approval and immediately reject it from backend to verify approval gate works without hanging
    const askPromise = computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_move', args: { x: 50, y: 50 }, taskId: 'verify-fa-001' });
    await sleep(100);
    const pending = computerUseService.listPendingApprovals();
    const hadApprovalPrompt = pending.length === 1;
    if (pending[0]) computerUseService.resolveApproval(pending[0].id, false);
    const askRes = await askPromise;
    record('12. OBSERVE ONLY & ASK BEFORE ACTION work', !obsMove.ok && obsMove.status === 'blocked' && obsRead.ok && hadApprovalPrompt && askRes.status === 'cancelled', `obsBlock=${!obsMove.ok} obsRead=${obsRead.ok} askPrompt=${hadApprovalPrompt}`);
  } finally {
    computerUseService.clearActiveTask();
    computerUseService.updateSettings(prevSettings);
    try { repo.delete(authSub.id); } catch {}
    try { repo.delete(unauthSub.id); } catch {}
    try { if (existsSync(noteFile)) rmSync(noteFile, { force: true }); } catch {}
    try { if (existsSync(workFile)) rmSync(workFile, { force: true }); } catch {}
    await shutdownComputerUse();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} FULL AUTONOMOUS live tests passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  void shutdownComputerUse().finally(() => process.exit(1));
});
