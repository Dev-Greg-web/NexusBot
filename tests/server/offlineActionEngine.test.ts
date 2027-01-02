import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cdpMock = vi.fn(async (_n: string, _a: Record<string, unknown>) => ({ ok: true, summary: 'OK' }));
const closeMock = vi.fn((_q: string) => ({ ok: true, summary: 'Gotowe.', durationMs: 1 }));
const execWindowMock = vi.fn((_op: string, _target?: string) => ({
  ok: true, reply: 'Gotowe.', action: `window:${_op}`, durationMs: 1,
}));
const splitPairMock = vi.fn((_l: string, _r: string) => ({
  ok: true, reply: 'Gotowe.', action: `window:split_pair:${_l}|${_r}`, durationMs: 1,
}));

vi.mock('../../modules/nexus-live/cdpBrowserActions.ts', () => ({
  cdpBrowserAction: (n: string, a: Record<string, unknown>) => cdpMock(n, a),
}));

vi.mock('../../modules/desktop/windowsDirectControl.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/desktop/windowsDirectControl.ts')>(
    '../../modules/desktop/windowsDirectControl.ts',
  );
  return { ...actual, closeWindowGracefullyFast: (q: string) => closeMock(q) };
});

vi.mock('../../modules/desktop/windowLayoutActions.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/desktop/windowLayoutActions.ts')>(
    '../../modules/desktop/windowLayoutActions.ts',
  );
  return {
    ...actual,
    executeWindowLayoutAction: (op: string, target?: string) => execWindowMock(op, target),
    splitWindowPair: (l: string, r: string) => splitPairMock(l, r),
  };
});

import { handleInstantCommandsRoutes } from '../../apps/backend/routes/instantCommandsRoutes.ts';
import { setAppCatalogPathsForTests } from '../../modules/desktop/appCatalogConsent.ts';
import { matchExtendedOfflineCommand, stripPolishAppInflection } from '../../modules/desktop/appActionGrammar.ts';
import {
  formatOfflineErrorForAi,
  isRetriableOfflineError,
  offlineConfirmationRequired,
  offlineEmergencyStop,
  offlineError,
  offlineOk,
  offlineProtectedProcess,
} from '../../modules/desktop/offlineActionResult.ts';
import { executePolishInstantCommands } from '../../modules/desktop/polishInstantCommands.ts';
import {
  APP_ACTION_TEMPLATE_COUNT,
  computeOfflineCommandCount,
  FIXED_OFFLINE_COMMAND_COUNT,
  refreshStartupAppIndex,
  resetStartupAppCacheForTests,
} from '../../modules/desktop/startupAppIndex.ts';
import { markLiveModelCooldown } from '../../modules/nexus-live/liveBrainCooldown.ts';
import { runLiveToolBrain } from '../../modules/nexus-live/liveToolBrain.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL, isAllowedGeminiModel } from '../../shared/providers/deprecatedModels.ts';

describe('Offline-First Action Engine (Część 1)', () => {
  let tmpDir = '';
  const origMode = process.env.NEXUS_RUNTIME_MODE;
  const origGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-catalog-test-'));
    setAppCatalogPathsForTests(
      path.join(tmpDir, 'app-catalog-settings.json'),
      path.join(tmpDir, 'app-catalog-cache.json'),
    );
    resetStartupAppCacheForTests();
    cdpMock.mockReset();
    cdpMock.mockResolvedValue({ ok: true, summary: 'OK' });
    closeMock.mockClear();
    execWindowMock.mockClear();
    splitPairMock.mockClear();
  });

  afterEach(() => {
    setAppCatalogPathsForTests(null, null);
    resetStartupAppCacheForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origGeminiKey;
    markLiveModelCooldown('gemini', DEFAULT_ACTIVE_GEMINI_MODEL, -1);
    vi.restoreAllMocks();
  });

  it('blocks full scan when consentGranted is false and computes offline command count', async () => {
    await expect(refreshStartupAppIndex()).rejects.toThrow(process.platform === 'win32' ? 'CONSENT_REQUIRED' : 'unavailable_in_cloud');
    expect(computeOfflineCommandCount(0)).toBe(FIXED_OFFLINE_COMMAND_COUNT);
    expect(computeOfflineCommandCount(10)).toBe(10 * APP_ACTION_TEMPLATE_COUNT + FIXED_OFFLINE_COMMAND_COUNT);
  });

  it('handles Polish inflections, split_pair, and browser close', async () => {
    expect(stripPolishAppInflection('Obsidiana')).toBe('obsidian');
    expect(stripPolishAppInflection('Discorda')).toBe('discord');
    expect(stripPolishAppInflection('przeglądarkę')).toBe('chrome');
    expect(stripPolishAppInflection('notatnika')).toBe('notepad');
    expect(stripPolishAppInflection('DaVinciego')).toBe('davinci resolve');

    const closeObs = await executePolishInstantCommands('zamknij Obsidiana');
    expect(closeObs?.ok).toBe(true);
    expect(closeObs?.spoken).toBe('Gotowe.');
    expect(closeMock).toHaveBeenCalledWith('obsidian');

    const closeBrowser = await executePolishInstantCommands('zamknij przeglądarkę');
    expect(closeBrowser?.ok).toBe(true);
    expect(cdpMock).toHaveBeenCalledWith('browser_close_window', {});
    expect(closeMock).not.toHaveBeenCalledWith('chrome');

    const maxDiscord = matchExtendedOfflineCommand('zmaksymalizuj Discorda');
    expect(maxDiscord?.ok).toBe(true);
    expect(maxDiscord?.reply).toBe('Gotowe.');
    expect(execWindowMock).toHaveBeenCalledWith('maximize', 'discord');

    const split = matchExtendedOfflineCommand('ułóż Chrome i Obsidian obok siebie');
    expect(split?.ok).toBe(true);
    expect(split?.reply).toBe('Gotowe.');
    expect(splitPairMock).toHaveBeenCalledWith(expect.stringMatching(/chrome/i), 'Obsidian');
  });

  it('enforces Gotowe./Błąd: contract and disables AI escalation for protected/confirmation/stop errors', () => {
    expect(offlineOk('app:open', 1)).toMatchObject({ ok: true, reply: 'Gotowe.' });

    const prot = offlineProtectedProcess('app:close:explorer', 'explorer', 2);
    expect(prot).toMatchObject({ ok: false, errorCode: 'PROTECTED_PROCESS', retriableByAi: false });
    expect(prot.ok === false && prot.reply.startsWith('Błąd:')).toBe(true);

    const conf = offlineConfirmationRequired('system:shutdown_pc', 'wyłączenie komputera', 1);
    expect(conf).toMatchObject({ ok: false, errorCode: 'CONFIRMATION_REQUIRED', retriableByAi: false });

    const stop = offlineEmergencyStop('app:open:notepad', 1);
    expect(stop).toMatchObject({ ok: false, errorCode: 'EMERGENCY_STOP', retriableByAi: false });

    expect(isRetriableOfflineError('UNAPPROVED_PATH', true)).toBe(false);
    expect(isRetriableOfflineError('CLOUD_UNAVAILABLE', true)).toBe(false);
    expect(isRetriableOfflineError('WINDOW_NOT_FOUND', true)).toBe(true);

    const restartPc = matchExtendedOfflineCommand('zrestartuj komputer');
    expect(restartPc).toMatchObject({ ok: false, errorCode: process.platform === 'win32' ? 'CONFIRMATION_REQUIRED' : 'CLOUD_UNAVAILABLE', retriableByAi: false });

    const forceClose = matchExtendedOfflineCommand('wymuś zamknięcie Obsidian');
    expect(forceClose).toMatchObject({ ok: false, errorCode: process.platform === 'win32' ? 'CONFIRMATION_REQUIRED' : 'CLOUD_UNAVAILABLE', retriableByAi: false });
  });

  it('escalates retriable offline error context into liveToolBrain using gemini-helium MINIMAL and returns Gotowe.', async () => {
    expect(DEFAULT_ACTIVE_GEMINI_MODEL).toBe('gemini-helium');
    expect(isAllowedGeminiModel('gemini-helium')).toBe(true);

    process.env.GEMINI_API_KEY = 'mock-key';
    const errRes = offlineError('browser_click_text', 'ELEMENT_NOT_FOUND', 'nie znaleziono przycisku', 12, true);
    expect(errRes.ok).toBe(false);
    const context = errRes.ok ? '' : formatOfflineErrorForAi(errRes);
    expect(context).toContain('[Próba offline: browser_click_text → Błąd:');

    const seenBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(String(url)).toContain('gemini-helium:generateContent');
      seenBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'browser_reload', args: {} } }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const res = await runLiveToolBrain({
      messages: [{ role: 'user', content: 'odśwież stronę' }],
      offlineErrorContext: context,
    });
    expect(res).toMatchObject({ ok: true, provider: 'gemini', modelId: 'gemini-helium', text: 'Gotowe.' });
    const body = seenBodies[0] as { systemInstruction?: { parts: Array<{ text: string }> }; generationConfig?: { thinkingConfig?: { thinkingLevel?: string } } };
    expect(body.systemInstruction?.parts[0]?.text).toContain('Próba offline: browser_click_text');
    expect(body.generationConfig?.thinkingConfig?.thinkingLevel).toBe('MINIMAL');
  });

  it('returns clean 503 unavailable_in_cloud on catalog routes in cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    let status = 0;
    let payload: unknown = null;
    const req = { on: () => req } as unknown as IncomingMessage;
    const res = {} as ServerResponse;

    const handled = await handleInstantCommandsRoutes('GET', '/api/instant-commands/catalog', req, res, async () => ({}), (_r, s, p) => {
      status = s;
      payload = p;
    });
    expect(handled).toBe(true);
    expect(status).toBe(503);
    expect(payload).toMatchObject({ ok: false, status: 'unavailable_in_cloud' });
  });
});
