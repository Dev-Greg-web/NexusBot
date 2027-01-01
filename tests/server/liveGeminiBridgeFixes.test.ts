import { describe, expect, it, vi } from 'vitest';
import { closeChromeWindowVerifiedHelper } from '../../modules/nexus-live/cdpCloseHelper.ts';
import type { GeminiLiveAdapter } from '../../modules/nexus-live/geminiLiveAdapter.ts';
import { LiveGeminiBridge } from '../../modules/nexus-live/liveGeminiBridge.ts';
import { parseDeterministicUrlIntent } from '../../modules/nexus-live/liveInstantActions.ts';
import type { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import type { LiveWsServerMessage } from '../../modules/nexus-live/liveTypes.ts';
import type { RealtimeProviderEvent } from '../../modules/nexus-live/realtimeProviderAdapter.ts';

function createFakeManager() {
  const entries: Array<Record<string, unknown>> = [];
  const snapshot = {
    sessionId: 's1',
    state: 'ACTIVE',
    estimatedSpendUsd: 0,
    config: { conversationMode: 'gemini_live_1', geminiLiveOptIn: true, localTts: true },
  };
  const manager = {
    getSnapshot: () => snapshot,
    setActiveModel: vi.fn(),
    setVoiceStatus: vi.fn(),
    addTranscript: vi.fn((entry: Record<string, unknown>) => {
      const saved = { id: `t${entries.length + 1}`, ...entry };
      entries.push(saved);
      return saved;
    }),
  } as unknown as LiveSessionManager;
  return { manager, entries };
}

describe('LiveGeminiBridge, NotebookLM STT & Chrome close fixes', () => {
  it('suppresses Gemini Live audio.delta and text.delta after successful offline command until turn.complete', async () => {
    let emitEvent: ((evt: RealtimeProviderEvent) => void) | null = null;
    let capturedSystemInstruction = '';
    const fakeAdapter = {
      connect: vi.fn(async (opts: { systemInstruction: string; onEvent: (evt: RealtimeProviderEvent) => void }) => {
        capturedSystemInstruction = opts.systemInstruction;
        emitEvent = opts.onEvent;
      }),
      disconnect: vi.fn(async () => {}),
      getTelemetry: () => ({ connected: true }),
    } as unknown as GeminiLiveAdapter;

    const bridge = new LiveGeminiBridge({
      createAdapter: () => fakeAdapter,
      runFastIntent: async () => ({
        matched: true,
        toolName: 'status:battery',
        args: {},
        ok: true,
        summary: 'Bateria: 100%.',
        spoken: 'Bateria: 100%.',
      }),
    });

    const { manager, entries } = createFakeManager();
    const sent: LiveWsServerMessage[] = [];
    const broadcast = (msg: LiveWsServerMessage) => sent.push(msg);

    await bridge.ensureConnected(manager, broadcast);
    expect(capturedSystemInstruction).toContain('NIGDY z góry nie mów');

    emitEvent!({ type: 'input.transcript', text: 'Ile mam baterii?' });
    await new Promise((r) => setTimeout(r, 340));

    // Must send tts.stop immediately and publish deterministic offline result
    expect(sent.some((m) => m.type === 'tts.stop')).toBe(true);
    expect(entries.some((e) => e.role === 'assistant' && e.text === 'Bateria: 100%.')).toBe(true);

    const beforeCount = sent.length;
    // Gemini Live tries to speak "Nie mam dostępu do baterii" during the same turn
    emitEvent!({ type: 'audio.delta', mimeType: 'audio/pcm;rate=24000', dataBase64: 'AAAA' });
    emitEvent!({ type: 'text.delta', text: 'Niestety nie mam dostępu do baterii.' });
    expect(sent.slice(beforeCount).some((m) => m.type === 'tts.audio_pcm')).toBe(false);
    expect(sent.slice(beforeCount).some((m) => m.type === 'assistant.delta')).toBe(false);

    // After turn.complete, suppression resets for the next turn
    emitEvent!({ type: 'turn.complete' });
    emitEvent!({ type: 'text.delta', text: 'Cześć!' });
    expect(sent.some((m) => m.type === 'assistant.delta' && m.text === 'Cześć!')).toBe(true);
  });

  it('hides intermediate offline error card when retriableByAi is true', async () => {
    let emitEvent: ((evt: RealtimeProviderEvent) => void) | null = null;
    const fakeAdapter = {
      connect: vi.fn(async (opts: { onEvent: (evt: RealtimeProviderEvent) => void }) => {
        emitEvent = opts.onEvent;
      }),
      disconnect: vi.fn(async () => {}),
      getTelemetry: () => ({ connected: true }),
    } as unknown as GeminiLiveAdapter;

    const bridge = new LiveGeminiBridge({
      createAdapter: () => fakeAdapter,
      runFastIntent: async () => ({
        matched: true,
        toolName: 'window:focus:xyz',
        args: {},
        ok: false,
        summary: 'Błąd: nie znalazłem okna.',
        spoken: 'Błąd: nie znalazłem okna.',
        errorCode: 'WINDOW_NOT_FOUND',
        retriableByAi: true,
      }),
    });

    const { manager, entries } = createFakeManager();
    const sent: LiveWsServerMessage[] = [];
    await bridge.ensureConnected(manager, (m) => sent.push(m));

    emitEvent!({ type: 'input.transcript', text: 'Przełącz na XYZ' });
    await new Promise((r) => setTimeout(r, 15));

    // Must NOT show error card or tts.stop, allowing AI to finish the turn
    expect(entries.some((e) => String(e.text ?? '').includes('Błąd:'))).toBe(false);
    expect(sent.some((m) => m.type === 'tts.stop')).toBe(false);
  });

  it('matches truncated STT NotebookLM variants', () => {
    expect(parseDeterministicUrlIntent('Otwórz notebooka L')).toMatchObject({ url: 'https://notebooklm.google.com' });
    expect(parseDeterministicUrlIntent('otwórz notebook l')).toMatchObject({ url: 'https://notebooklm.google.com' });
    expect(parseDeterministicUrlIntent('otwórz notbuk lm')).toMatchObject({ url: 'https://notebooklm.google.com' });
    expect(parseDeterministicUrlIntent('otwórz notbuk')).toMatchObject({ url: 'https://notebooklm.google.com' });
  });

  it('polls Chrome closure and returns Gotowe. only when CDP and windows are gone', async () => {
    let winCalls = 0;
    const send = vi.fn(async () => ({}));
    const okRes = await closeChromeWindowVerifiedHelper({
      getConnectedBrowser: () => ({
        newBrowserCDPSession: async () => ({ send }),
        close: async () => {},
      }),
      clearCache: () => {},
      resolveEndpoint: async () => null,
      connectOverCdp: async () => ({}),
      countWindows: () => {
        winCalls += 1;
        return winCalls < 3 ? 1 : 0;
      },
      pollIntervalMs: 10,
      maxWaitMs: 100,
    });
    expect(send).toHaveBeenCalledWith('Browser.close');
    expect(okRes).toEqual({ ok: true, summary: 'Gotowe.' });

    const failRes = await closeChromeWindowVerifiedHelper({
      getConnectedBrowser: () => ({
        newBrowserCDPSession: async () => ({ send }),
        close: async () => {},
      }),
      clearCache: () => {},
      resolveEndpoint: async () => 'http://127.0.0.1:9229',
      connectOverCdp: async () => ({}),
      countWindows: () => 2,
      pollIntervalMs: 10,
      maxWaitMs: 40,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.summary).toContain('Błąd: okno Chrome nadal jest otwarte');
  });
});
