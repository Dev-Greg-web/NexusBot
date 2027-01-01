import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchExtendedOfflineCommand } from '../../modules/desktop/appActionGrammar.ts';
import { matchWindowFromList } from '../../modules/desktop/win32ProcessHelper.ts';
import { LIVE_GROQ_TOOLS } from '../../modules/nexus-live/groqLiveTools.ts';
import { LiveGeminiBridge } from '../../modules/nexus-live/liveGeminiBridge.ts';
import type { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { toGeminiFunctionDeclarations } from '../../modules/nexus-live/liveToolBrain.ts';
import type { RealtimeProviderEvent } from '../../modules/nexus-live/realtimeProviderAdapter.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Audit Fixes Batch', () => {
  it('omits parameters in Gemini function declarations when properties is empty {}', () => {
    const decls = toGeminiFunctionDeclarations(LIVE_GROQ_TOOLS);
    const emptyTools = LIVE_GROQ_TOOLS.filter((t) => {
      const props = (t.function.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
      return !props || Object.keys(props).length === 0;
    });
    expect(emptyTools.length).toBeGreaterThan(0);
    for (const et of emptyTools) {
      const found = decls.find((d) => d.name === et.function.name);
      expect(found).toBeDefined();
      expect('parameters' in found!).toBe(false);
    }
    const nonEmpty = LIVE_GROQ_TOOLS.find((t) => {
      const props = (t.function.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
      return props && Object.keys(props).length > 0;
    });
    if (nonEmpty) {
      const found = decls.find((d) => d.name === nonEmpty.function.name);
      expect(found?.parameters).toBeDefined();
    }
  });

  it('matches windows by processName before title and respects excludeHwnd', () => {
    const windows = [
      { hwnd: 1, title: 'Obsidian docs - Google Chrome', processName: 'chrome.exe' },
      { hwnd: 2, title: 'Notatki - Moje Vault', processName: 'obsidian.exe' },
      { hwnd: 3, title: 'NexusBot - Visual Studio Code', processName: 'code.exe' },
    ];
    expect(matchWindowFromList(windows, 'obsidian')?.hwnd).toBe(2);
    expect(matchWindowFromList(windows, 'chrome')?.hwnd).toBe(1);
    expect(matchWindowFromList(windows, 'chrome', 1)).toBeNull();
    expect(matchWindowFromList(windows, 'obsidian', 2)?.hwnd).toBe(1);
    expect(matchWindowFromList(windows, 'vscode')?.hwnd).toBe(3);
  });

  it('parses split_pair variants: 50 na 50, na pół, po połowie, obok, 50/50', () => {
    const phrases = [
      'Ułóż Obsidian i Chrome 50 na 50',
      'Podziel Obsidian i Chrome na pół',
      'Ustaw Chrome oraz Obsidian po połowie',
      'Ułóż Chrome i Obsidian obok',
      'Podziel Chrome i Obsidian 50/50',
    ];
    for (const phrase of phrases) {
      const res = matchExtendedOfflineCommand(phrase);
      expect(res, `expected match for: ${phrase}`).not.toBeNull();
      const action = res!.ok ? res!.action : res!.attemptedAction;
      expect(action).toMatch(/^window:split_pair:/);
    }
  });

  it('debounces input.transcript by 280 ms in LiveGeminiBridge before calling fast intent', async () => {
    vi.useFakeTimers();
    let emitEvent: ((evt: RealtimeProviderEvent) => void) | null = null;
    const runFastIntent = vi.fn(async () => ({
      ok: true,
      toolName: 'window_split',
      args: {},
      spoken: 'Gotowe.',
      summary: 'Gotowe.',
    }));
    const bridge = new LiveGeminiBridge({
      runFastIntent,
      createAdapter: () => ({
        connect: async (opts: { onEvent: (evt: RealtimeProviderEvent) => void }) => {
          emitEvent = opts.onEvent;
        },
        disconnect: async () => {},
        sendAudio: async () => {},
        sendText: async () => {},
        getTelemetry: () => ({ connected: true }),
      }) as never,
    });
    const manager = {
      getSnapshot: () => ({
        sessionId: 's-deb',
        state: 'ACTIVE',
        estimatedSpendUsd: 0,
        config: { conversationMode: 'gemini_live_1', geminiLiveOptIn: true, localTts: true },
      }),
      setActiveModel: vi.fn(),
      setVoiceStatus: vi.fn(),
      addTranscript: vi.fn((entry: Record<string, unknown>) => ({ id: 't1', ...entry })),
    } as unknown as LiveSessionManager;
    await bridge.ensureConnected(manager, () => {});

    emitEvent?.({ type: 'input.transcript', text: 'Ułóż ' });
    vi.advanceTimersByTime(100);
    emitEvent?.({ type: 'input.transcript', text: 'Obsidian i Chrome ' });
    vi.advanceTimersByTime(100);
    emitEvent?.({ type: 'input.transcript', text: '50 na 50' });
    expect(runFastIntent).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(280);
    expect(runFastIntent).toHaveBeenCalledTimes(1);
    expect(runFastIntent).toHaveBeenCalledWith('Ułóż Obsidian i Chrome 50 na 50');

    await bridge.disconnect('test_done');
  });
});
