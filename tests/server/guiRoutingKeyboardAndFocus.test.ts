import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import { buildComputerUsePromptBlock } from '../../modules/computer-use/computerUsePrompt.ts';
import {
  normalizeComputerBatchArgs,
  normalizeComputerKeyArgs,
  normalizeComputerTypeArgs,
} from '../../modules/computer-use/computerKeyboardContract.ts';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { invokeWithFocusGuard } from '../../modules/computer-use/desktopFocusGuard.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import type { McpToolCallOutput } from '../../modules/computer-use/deskMcpClient.ts';

const fullAgent = {
  id: 'gui-test-agent',
  name: 'GUI Test Agent',
  description: '',
  category: 'General',
  icon: 'cloud',
  color: 'blue',
  avatarColor: '#123456',
  instructions: '',
  role: 'specialist',
  proactive: false,
  capabilities: [],
  tools: [],
  permissions: {
    'computer.observe': true,
    'computer.mouse': true,
    'computer.keyboard': true,
    'computer.windows': true,
    'computer.files.read': true,
    'computer.files.write': true,
    'computer.terminal': true,
  },
  createdAt: '',
  updatedAt: '',
} as unknown as AgentRecord;

const out = (text: string): McpToolCallOutput => ({ isError: false, text, images: [], raw: {} });

describe('A & I. GUI-only routing vs standard routing', () => {
  it('A. routes explicit GUI-only tasks exclusively to computer_use without document/filesystem/terminal', () => {
    const plan = planToolRouting({
      text: '@computer-use Otwórz Notatnik, wpisz 3 linie, zapisz dokument na pulpicie wyłącznie przez GUI, bez CLI, bez terminala i bez bezpośredniego filesystem.',
      agent: fullAgent,
    });
    expect(plan.guiOnly).toBe(true);
    expect(plan.requiresComputerUse).toBe(true);
    expect(plan.selectedToolIds).toEqual(['computer_use']);
    expect(plan.selectedToolIds).not.toContain('document');
    expect(plan.selectedToolIds).not.toContain('filesystem');
    expect(plan.selectedToolIds).not.toContain('terminal');
    expect(plan.promptBlock).toContain('STRICT GUI-ONLY MODE');

    const promptBlock = buildComputerUsePromptBlock(fullAgent, { guiOnly: true });
    expect(promptBlock).toContain('STRICT GUI-ONLY MODE');
    expect(promptBlock).not.toContain('Direct Local Filesystem Tools');
    expect(promptBlock).not.toContain('Local Terminal Tool');
  });

  it('I. preserves Document, Filesystem, and Terminal routing for ordinary non-GUI tasks', () => {
    const docPlan = planToolRouting({ text: 'Utwórz raport DOCX o architekturze projektu', agent: fullAgent });
    expect(docPlan.guiOnly).toBe(false);
    expect(docPlan.selectedToolIds).toContain('document');

    const fsPlan = planToolRouting({ text: 'Zapisz plik notes.txt na pulpicie w folderze test', agent: fullAgent });
    expect(fsPlan.guiOnly).toBe(false);
    expect(fsPlan.selectedToolIds).toContain('filesystem');

    const termPlan = planToolRouting({ text: 'Uruchom komendę npm run build w terminalu', agent: fullAgent });
    expect(termPlan.guiOnly).toBe(false);
    expect(termPlan.selectedToolIds).toContain('terminal');
  });
});

describe('B & C. computer_key, computer_type, and computer_batch contracts', () => {
  it('B. validates single keys, Ctrl+S, Alt+Tab, Enter, modifier aliases, and rejects win/unknown/bad combos', () => {
    expect(normalizeComputerKeyArgs({ keys: 'a' })).toEqual({ ok: true, args: { keys: 'a' } });
    expect(normalizeComputerKeyArgs({ keys: 'Ctrl+S' })).toEqual({ ok: true, args: { keys: 'ctrl+s' } });
    expect(normalizeComputerKeyArgs({ keys: 'Alt+Tab' })).toEqual({ ok: true, args: { keys: 'alt+tab' } });
    expect(normalizeComputerKeyArgs({ keys: 'Enter' })).toEqual({ ok: true, args: { keys: 'enter' } });
    expect(normalizeComputerKeyArgs({ keys: 'windows+r' })).toEqual({ ok: true, args: { keys: 'win+r' } });

    const standaloneWin = normalizeComputerKeyArgs({ keys: 'win' });
    expect(standaloneWin.ok).toBe(false);
    if (!standaloneWin.ok) expect(standaloneWin.error).toContain('INVALID_KEY_ARGUMENT');

    const unknown = normalizeComputerKeyArgs({ keys: 'ctrl+superkey99' });
    expect(unknown.ok).toBe(false);

    const badCombo = normalizeComputerKeyArgs({ keys: 'ctrl++s' });
    expect(badCombo.ok).toBe(false);

    const multiMain = normalizeComputerKeyArgs({ keys: 'a+b' });
    expect(multiMain.ok).toBe(false);
  });

  it('C. normalizes multi-line and long text to paste (CRLF) and paces short unicode input', () => {
    const multiline = normalizeComputerTypeArgs({ text: 'Line 1\nLine 2\nLine 3' });
    expect(multiline.ok).toBe(true);
    if (multiline.ok) {
      expect(multiline.args.inputMode).toBe('paste');
      expect(multiline.args.text).toBe('Line 1\r\nLine 2\r\nLine 3');
    }

    const longText = normalizeComputerTypeArgs({ text: 'NEXUS COMPUTER USE VERIFIED LONG TEXT LINE' });
    expect(longText.ok).toBe(true);
    if (longText.ok) expect(longText.args.inputMode).toBe('paste');

    const shortText = normalizeComputerTypeArgs({ text: 'hello' });
    expect(shortText.ok).toBe(true);
    if (shortText.ok) {
      expect(shortText.args.inputMode).toBe('unicode');
      expect(shortText.args.delayMs).toBe(12);
    }

    const badBatch = normalizeComputerBatchArgs({
      steps: [
        { tool: 'computer_wait_window', args: { title: 'Notatnik' } },
        { tool: 'computer_key', args: { keys: 'win' } },
      ],
    });
    expect(badBatch.ok).toBe(false);
    if (!badBatch.ok) expect(badBatch.error).toContain('Batch step 1');
  });
});

describe('D–H. Focus recovery, stale screenshots, persistent lease, reclaim, cancel & Emergency Stop', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    screenshotFreshness.resetForTesting();
    killSwitch.release();
  });

  it('D. invalidates screenshot freshness on FOCUS_CHANGED and blocks stale coordinate click', async () => {
    const taskId = `stale-shot-${Date.now()}`;
    const arbiter = new DesktopControlArbiter(undefined, () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }));
    arbiter.handleDeskMcpConnected();
    const { desktopControlArbiter: sharedArbiter } = await import('../../shared/desktop-control/desktopControlArbiter.ts');
    sharedArbiter.resetAfterEmergencyStop();
    sharedArbiter.observeWindow(taskId, 'Notepad', '111', 100);
    screenshotFreshness.recordCapture(taskId, 'Notepad');

    await expect(invokeWithFocusGuard({
      name: 'computer_click',
      args: { x: 10, y: 20 },
      timeoutMs: 1000,
      signal: new AbortController().signal,
      taskId,
      mutating: true,
      hasActiveWindowTool: true,
      invoke: async () => out(JSON.stringify({ title: 'Chrome Game', handle: 999, pid: 900 })),
    })).rejects.toThrow('FOCUS_CHANGED');
    expect(screenshotFreshness.check(taskId, 'Chrome Game').fresh).toBe(false);

    const clickTool: NormalizedComputerTool = {
      name: 'computer_click',
      source: 'desk_mcp',
      description: 'click',
      inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } },
      requiredPermission: 'computer.mouse',
      mutating: true,
      sensitive: false,
    };
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) => (name === 'computer_click' ? clickTool : undefined));
    const blocked = await computerUseService.executeTool({
      agent: fullAgent,
      toolName: 'computer_click',
      args: { x: 50, y: 50 },
      taskId,
      guiOnly: true,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain('STALE_SCREENSHOT');
  });

  it('E, F, G, H. keeps persistent control across tools, blocks fs tools in guiOnly, yields to user reclaim, supports cancel & E-Stop', async () => {
    const taskId = `persist-e-h-${Date.now()}`;
    const fsBlocked = await computerUseService.executeTool({
      agent: fullAgent,
      toolName: 'fs_write_file',
      args: { path: 'C:/Users/Asus/Desktop/blocked.txt', content: 'no' },
      taskId,
      guiOnly: true,
    });
    expect(fsBlocked.ok).toBe(false);
    expect(fsBlocked.error).toContain('GUI_ONLY_MODE_BLOCKED');

    const arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }),
      { leaseMs: 5000, heartbeatMs: 1000, taskMaxDurationMs: 60000 },
    );
    arbiter.handleDeskMcpConnected();
    const auth = arbiter.authorizeTask(taskId, 'run-1');
    arbiter.acquireTaskLease(taskId, auth);
    await arbiter.run(taskId, 'computer_launch', undefined, async () => 'ok', auth, 'run-1');
    await arbiter.run(taskId, 'computer_type', undefined, async () => 'ok', auth, 'run-2');
    expect(arbiter.hasActiveTaskControl(taskId)).toBe(true);

    // F. Human reclaim immediately takes over
    arbiter.reclaimByUser('User playing game in browser');
    expect(arbiter.snapshot().owner).toBe('USER');
    expect(arbiter.hasActiveTaskControl(taskId)).toBe(false);

    // G. Cancel signal blocks pending action
    const ac = new AbortController();
    ac.abort();
    await expect(arbiter.run(taskId, 'computer_screenshot', ac.signal, async () => 'bad')).rejects.toThrow();

    // H. Emergency Stop overrides everything
    arbiter.emergencyStop();
    expect(arbiter.snapshot().owner).toBe('STOPPED');
    await expect(arbiter.run(taskId, 'computer_screenshot', undefined, async () => 'bad')).rejects.toThrow('EMERGENCY_STOP_ACTIVE');
  });
});
