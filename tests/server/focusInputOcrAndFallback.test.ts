import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeWithFocusGuard } from '../../modules/computer-use/desktopFocusGuard.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';
import {
  normalizeComputerBatchArgs,
  normalizeComputerKeyArgs,
  normalizeComputerTypeArgs,
} from '../../modules/computer-use/computerKeyboardContract.ts';
import { evaluateObservationVerification } from '../../modules/computer-use/computerVerificationGuard.ts';
import {
  aggregateComputerUseOutcome,
  createWorkflowExecutionHistory,
} from '../../modules/computer-use/workflowOutcomeAggregation.ts';
import { withActiveModel } from '../../modules/computer-use/workflowContinuation.ts';
import type { McpToolCallOutput } from '../../modules/computer-use/deskMcpClient.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import type { RouteRequest } from '../../modules/router/router.ts';

const out = (text: string, isError = false): McpToolCallOutput => ({ isError, text, images: [], raw: {} });

function makeToolResult(toolName: string, ok: boolean, verified = false, error?: string): ComputerToolResult {
  return {
    ok,
    status: !ok ? 'error' : verified ? 'verified' : 'executed',
    toolName,
    source: 'desk_mcp',
    text: ok ? 'ok' : '',
    error,
    verified,
    durationMs: 10,
  };
}

describe('Focus, input, OCR verification & fallback regressions (1–10)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    screenshotFreshness.resetForTesting();
    desktopControlArbiter.resetAfterEmergencyStop();
  });

  it('1. focuses Notepad and verifies foreground switch actually happened', async () => {
    const taskId = `focus-notepad-${Date.now()}`;
    const signal = new AbortController().signal;
    const res = await invokeWithFocusGuard({
      name: 'computer_focus',
      args: { title: 'Notatnik', hwnd: 777 },
      timeoutMs: 2000,
      signal,
      taskId,
      mutating: true,
      hasActiveWindowTool: true,
      invoke: async (name) =>
        name === 'computer_focus'
          ? out(JSON.stringify({ ok: true, title: 'Untitled — Notatnik', hwnd: 777, process: 555, verified: true }))
          : out(JSON.stringify({ title: 'Untitled — Notatnik', handle: 777, pid: 555 })),
    });
    expect(res.isError).toBe(false);
    expect(desktopControlArbiter.snapshot().expectedWindow).toBe('Untitled — Notatnik');
  });

  it('2. normalizes exact multi-line text to CRLF paste and short text to paced unicode', () => {
    const exact = normalizeComputerTypeArgs({ text: 'Linia 1\nLinia 2\nLinia 3' });
    expect(exact).toEqual({
      ok: true,
      args: { text: 'Linia 1\r\nLinia 2\r\nLinia 3', inputMode: 'paste' },
    });
    const short = normalizeComputerTypeArgs({ text: 'NEXUS' });
    expect(short).toEqual({
      ok: true,
      args: { text: 'NEXUS', inputMode: 'unicode', delayMs: 12 },
    });
  });

  it('3 & 4. accepts Ctrl+S, Ctrl+Shift+S, Enter and rejects invalid standalone win inside batch', () => {
    expect(normalizeComputerKeyArgs({ keys: 'Ctrl+S' })).toEqual({ ok: true, args: { keys: 'ctrl+s' } });
    expect(normalizeComputerKeyArgs({ keys: 'Ctrl+Shift+S' })).toEqual({ ok: true, args: { keys: 'ctrl+shift+s' } });
    expect(normalizeComputerKeyArgs({ keys: 'Enter' })).toEqual({ ok: true, args: { keys: 'enter' } });
    expect(normalizeComputerBatchArgs({
      steps: [
        { tool: 'computer_key', args: { keys: 'ctrl+s' } },
        { tool: 'computer_type', args: { text: 'C:\\Temp\\file.txt' } },
        { tool: 'computer_key', args: { keys: 'return' } },
      ],
    }).ok).toBe(true);
    expect(normalizeComputerBatchArgs({
      steps: [{ tool: 'computer_key', args: { keys: 'win' } }],
    }).ok).toBe(false);
  });

  it('5 & 6. rejects degraded read_screen and unscoped whole-desktop OCR as verified; accepts region OCR', () => {
    const degradedRead = evaluateObservationVerification(
      'computer_read_screen',
      { title: 'NEXUS' },
      JSON.stringify({ backend: 'ocr', degraded: true, elementsScanned: 2 }),
      false,
    );
    expect(degradedRead.verified).toBe(false);
    expect(degradedRead.degraded).toBe(true);
    expect(degradedRead.warning).toContain('OBSERVATION_DEGRADED');

    const unscopedOcr = evaluateObservationVerification(
      'computer_ocr',
      {},
      JSON.stringify({ text: 'Chrome sidebar text' }),
      false,
    );
    expect(unscopedOcr.verified).toBe(false);
    expect(unscopedOcr.warning).toContain('OCR_UNSCOPED');

    const regionOcr = evaluateObservationVerification(
      'computer_ocr',
      { region: '100,100,800,600' },
      JSON.stringify({ text: 'NEXUS GUI ONLY LINE 1' }),
      false,
    );
    expect(regionOcr.verified).toBe(true);
    expect(regionOcr.degraded).toBe(false);
  });

  it('7. fails computer_focus with FOCUS_NOT_ACQUIRED when Chrome/game keeps foreground focus', async () => {
    const taskId = `focus-stuck-${Date.now()}`;
    const signal = new AbortController().signal;
    screenshotFreshness.recordCapture(taskId, 'Notatnik');
    await expect(invokeWithFocusGuard({
      name: 'computer_focus',
      args: { title: 'Notatnik', hwnd: 777 },
      timeoutMs: 2000,
      signal,
      taskId,
      mutating: true,
      hasActiveWindowTool: true,
      invoke: async (name) =>
        name === 'computer_focus'
          ? out(JSON.stringify({ ok: true, title: 'Notatnik', hwnd: 777, process: 555, verified: true }))
          : out(JSON.stringify({ title: 'Tidebreak - Google Chrome', handle: 999, pid: 222 })),
    })).rejects.toThrow('FOCUS_NOT_ACQUIRED');
    expect(screenshotFreshness.check(taskId, 'Tidebreak - Google Chrome').fresh).toBe(false);
  });

  it('8. marks failed mutating operation as FAILED (no false success) while allowing recovered wait_window', () => {
    const recoveredHistory = createWorkflowExecutionHistory();
    recoveredHistory.recordToolResult({ toolName: 'computer_wait_window', callArgs: { title: 'Untitled' }, res: makeToolResult('computer_wait_window', false, false, 'WindowNotFound') });
    recoveredHistory.recordToolResult({ toolName: 'computer_focus', callArgs: { title: 'Notatnik' }, res: makeToolResult('computer_focus', true, true) });
    expect(aggregateComputerUseOutcome({ rawOutcome: 'COMPLETED', history: recoveredHistory }).outcome).toBe('COMPLETED');

    const failedMutHistory = createWorkflowExecutionHistory();
    failedMutHistory.recordToolResult({ toolName: 'computer_type', callArgs: { text: 'abc' }, res: makeToolResult('computer_type', false, false, 'InputBlocked') });
    expect(aggregateComputerUseOutcome({ rawOutcome: 'COMPLETED', history: failedMutHistory }).outcome).toBe('FAILED');
  });

  it('9 & 10. promotes fallback model cleanly with withActiveModel while preserving original primary in fallback list', () => {
    const baseRoute: Omit<RouteRequest, 'messages'> = {
      botId: 'nexus-orchestrator',
      botName: 'NEXUS Orchestrator',
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-4-hydrogen' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 4096 },
    };

    const promoted = withActiveModel(baseRoute, 'openrouter', 'openrouter/free');
    expect(promoted.primary).toEqual({ provider: 'openrouter', modelId: 'openrouter/free' });
    expect(promoted.fallbacks).toContainEqual({ provider: 'gemini', modelId: 'gemini-4-hydrogen' });
  });
});
