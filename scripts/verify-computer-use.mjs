/**
 * Live Windows verification script for NEXUS + desk-mcp integration.
 * Runs real tests against the actual Windows desktop and cleans up desk-mcp cleanly.
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDatabase, initDatabase } from '../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../shared/database/repositories/sqliteAgentRepo.ts';
import { computerUseService, shutdownComputerUse } from '../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../modules/computer-use/deskMcpManager.ts';
import { ORCHESTRATOR_ID } from '../modules/orchestrator/systemOrchestrator.ts';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  initDatabase();
  const db = getDatabase();
  const repo = new SqliteAgentRepository(db);
  const orchestrator = repo.getById(ORCHESTRATOR_ID);
  if (!orchestrator) throw new Error('Orchestrator missing');

  // Switch to autonomous briefly for automated tests, restore original settings in finally
  const prevSettings = computerUseService.getSettings();
  computerUseService.updateSettings({
    mode: 'autonomous',
    sensitiveApprovalRequired: false,
  });

  try {
    // TEST 1 — CONNECTION
    const status1 = await computerUseService.start();
    record('TEST 1 CONNECTION', status1.installed && status1.running && status1.connected, `connected=${status1.connected} running=${status1.running}`);

    // TEST 2 — TOOL DISCOVERY
    const tools = computerUseService.listTools();
    const deskTools = tools.filter((t) => t.source === 'desk_mcp');
    const fsTools = tools.filter((t) => t.source === 'local_fs');
    const hasScreenshot = deskTools.some((t) => t.name === 'computer_screenshot');
    const hasType = deskTools.some((t) => t.name === 'computer_type');
    record('TEST 2 TOOL DISCOVERY', deskTools.length >= 20 && hasScreenshot && hasType, `desk_mcp=${deskTools.length} local_fs=${fsTools.length}`);

    // TEST 3 — SCREENSHOT
    const shot = await computerUseService.captureScreenshot({ scale: 0.5, format: 'jpeg' });
    record('TEST 3 SCREENSHOT', shot.ok && (shot.images?.length ?? 0) > 0, `mime=${shot.images?.[0]?.mimeType} bytes=${shot.images?.[0]?.data?.length ?? 0} info="${shot.text.slice(0, 80)}"`);

    // TEST 4 — NOTEPAD
    const launchRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_launch',
      args: { path: 'C:\\Windows\\System32\\notepad.exe' },
      userApproved: true,
    });
    await sleep(1200);
    await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_focus',
      args: { title: 'Notepad' },
    });
    await sleep(400);
    // Click inside Notepad's editor area so Windows 11 Notepad actually receives keyboard focus
    const npWinRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_windows',
      args: { filter: 'Notepad' },
    });
    try {
      const npList = JSON.parse(npWinRes.text);
      const npWin = Array.isArray(npList) ? npList[0] : (npList?.windows?.[0]);
      const rect = npWin?.bounds || npWin?.rect || npWin;
      const cx = typeof rect?.left === 'number' ? rect.left + 200 : (typeof rect?.x === 'number' ? rect.x + 200 : 500);
      const cy = typeof rect?.top === 'number' ? rect.top + 200 : (typeof rect?.y === 'number' ? rect.y + 200 : 400);
      await computerUseService.executeTool({
        agent: orchestrator,
        toolName: 'computer_click',
        args: { x: Math.round(cx), y: Math.round(cy) },
      });
      await sleep(250);
    } catch {
      // Fall through to typing if bounds unavailable
    }
    const typeRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_type',
      args: { text: 'NEXUS COMPUTER USE TEST', inputMode: 'unicode' },
    });
    await sleep(400);
    // Verify via OCR first, then clipboard read fallback for modern Win11 Notepad
    const ocrRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_ocr',
      args: { window: 'Notepad' },
    });
    let notepadText = ocrRes.text || '';
    if (!/NEXUS COMPUTER USE TEST/i.test(notepadText)) {
      await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'ctrl+a' } });
      await sleep(150);
      await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'ctrl+c' } });
      await sleep(150);
      const clipRes = await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_clipboard_get', args: {} });
      notepadText = clipRes.text || '';
    }
    const textMatched = /NEXUS COMPUTER USE TEST/i.test(notepadText);
    const notepadVerified = launchRes.ok && typeRes.ok && textMatched;
    record('TEST 4 NOTEPAD', notepadVerified, `launch=${launchRes.ok} type=${typeRes.ok} verifiedText=${textMatched} sample="${notepadText.replace(/\s+/g, ' ').slice(0, 60)}"`);

    // TEST 6 — APPLICATION CONTROL (windows list + active window)
    const winRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_windows',
      args: {},
    });
    record('TEST 6 APP CONTROL', winRes.ok && /notepad/i.test(winRes.text), `windowsOk=${winRes.ok} seesNotepad=${/notepad/i.test(winRes.text)}`);

    // TEST 7 — MOUSE & KEYBOARD
    const moveRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_move',
      args: { x: 400, y: 400 },
    });
    const keyRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_key',
      args: { keys: 'ctrl+a' },
    });
    const scrollRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_scroll',
      args: { dy: 0 },
    });
    record('TEST 7 MOUSE & KEYBOARD', moveRes.ok && keyRes.ok && scrollRes.ok, `move=${moveRes.ok} key=${keyRes.ok} scroll=${scrollRes.ok}`);

    // Cleanly close Notepad without saving prompt (select all + backspace then close)
    await computerUseService.executeTool({ agent: orchestrator, toolName: 'computer_key', args: { keys: 'backspace' } });
    await sleep(200);
    await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_close_window',
      args: { title: 'Notepad', force: true },
      userApproved: true,
    });

    // TEST 5 — FILE CREATION ON REAL DESKTOP
    const desktopFile = path.join(os.homedir(), 'Desktop', 'NEXUS_TEST.txt');
    const writeRes = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'fs_write_file',
      args: { path: desktopFile, content: 'NEXUS COMPUTER USE TEST' },
    });
    const fileOk =
      writeRes.ok &&
      writeRes.verified &&
      existsSync(desktopFile) &&
      readFileSync(desktopFile, 'utf8') === 'NEXUS COMPUTER USE TEST';
    record('TEST 5 FILE CREATION', fileOk, `path=${desktopFile} verified=${writeRes.verified}`);

    // TEST 8 — FILESYSTEM PERMISSIONS
    const blockedSys = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'fs_read_file',
      args: { path: 'C:\\Windows\\System32\\drivers\\etc\\hosts' },
    });
    const blockedTrav = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'fs_read_file',
      args: { path: path.join(os.homedir(), 'Desktop', '..', '..', 'Windows', 'win.ini') },
    });
    record('TEST 8 FS PERMISSIONS', !blockedSys.ok && blockedSys.status === 'blocked' && !blockedTrav.ok && blockedTrav.status === 'blocked', `sys=${blockedSys.status} traversal=${blockedTrav.status}`);

    // TEST 9 — EMERGENCY STOP
    computerUseService.triggerEmergencyStop('Live test emergency stop');
    const stopBlocked = await computerUseService.executeTool({
      agent: orchestrator,
      toolName: 'computer_move',
      args: { x: 100, y: 100 },
    });
    computerUseService.resetEmergencyStop();
    record('TEST 9 EMERGENCY STOP', !stopBlocked.ok && stopBlocked.status === 'blocked', `status=${stopBlocked.status} msg="${stopBlocked.error}"`);

    // TEST 10 — AGENT PERMISSIONS
    const unauthAgent = repo.create({
      id: 'temp-unauth-cu-test',
      name: 'Unauthorized Bot',
      description: 'Test bot without CU permissions',
      category: 'General',
      icon: 'cloud',
      color: 'sky',
      instructions: '',
      permissions: {},
      status: 'Ready',
    });
    const unauthRes = await computerUseService.executeTool({
      agent: unauthAgent,
      toolName: 'computer_click',
      args: { x: 10, y: 10 },
    });
    repo.delete(unauthAgent.id);
    record('TEST 10 AGENT PERMISSIONS', !unauthRes.ok && unauthRes.status === 'blocked', `status=${unauthRes.status} msg="${unauthRes.error}"`);

    // TEST 12 — RECONNECTION
    const reconnectStatus = await computerUseService.reconnect();
    const afterReconnect = await deskMcpManager.callTool('computer_screeninfo', {});
    record('TEST 12 RECONNECTION', reconnectStatus.connected && !afterReconnect.isError, `connected=${reconnectStatus.connected} toolOk=${!afterReconnect.isError}`);
  } finally {
    computerUseService.updateSettings(prevSettings);
    await shutdownComputerUse();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} live tests passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  void shutdownComputerUse().finally(() => process.exit(1));
});
