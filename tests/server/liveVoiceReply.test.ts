import { describe, expect, it, vi } from 'vitest';
import { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { processVoiceUtterance } from '../../modules/nexus-live/liveWsBridge.ts';
import type { LiveWsServerMessage } from '../../modules/nexus-live/liveTypes.ts';

function makeManager() {
  const manager = new LiveSessionManager({
    usageRepo: () => ({ recordUsage: () => ({ estimatedCostUsd: 0 }) }) as never,
  });
  manager.startOrRestore({ localStt: true, localTts: true });
  return manager;
}

describe('processVoiceUtterance (live voice reply integration)', () => {
  it('routes recognized speech, records assistant transcript, increments turnsCompleted, and returns TTS text', async () => {
    const manager = makeManager();
    const events: LiveWsServerMessage[] = [];
    const routeTurn = vi.fn(async ({ sessionManager, emit }) => {
      emit?.({ type: 'delta', text: 'Cześć! ' });
      sessionManager.recordModelUsage({
        provider: 'openrouter',
        model: 'openrouter/free',
        processingMs: 120,
      });
      return {
        ok: true,
        provider: 'openrouter' as const,
        modelId: 'openrouter/free',
        text: 'Cześć! W czym pomóc?',
        estimatedSpendUsd: 0,
      };
    });

    const reply = await processVoiceUtterance({
      text: 'Cześć!',
      manager,
      broadcast: (msg) => events.push(msg),
      routeTurn,
    });

    expect(reply).toBe('Cześć! W czym pomóc?');
    expect(routeTurn).toHaveBeenCalledOnce();

    const snap = manager.getSnapshot();
    expect(snap.metrics.turnsCompleted).toBe(1);
    expect(snap.activeProvider).toBe('openrouter');
    expect(snap.activeModel).toBe('openrouter/free');
    expect(snap.metrics.lastModelProcessingMs).toBe(120);

    const transcripts = events.filter((e) => e.type === 'transcript');
    expect(transcripts).toHaveLength(2);
    expect(events.some((e) => e.type === 'assistant.done')).toBe(true);
    expect(events.some((e) => e.type === 'assistant.delta')).toBe(true);
    manager.dispose();
  });

  it('records error and returns undefined when router fails', async () => {
    const manager = makeManager();
    const events: LiveWsServerMessage[] = [];
    const reply = await processVoiceUtterance({
      text: 'Halo',
      manager,
      broadcast: (msg) => events.push(msg),
      routeTurn: async () => ({
        ok: false,
        text: '',
        estimatedSpendUsd: 0,
        error: 'Brak wolnego modelu.',
      }),
    });

    expect(reply).toBeUndefined();
    expect(manager.getSnapshot().lastError).toBe('Brak wolnego modelu.');
    expect(events.some((e) => e.type === 'error' && e.code === 'BRAIN_ERROR')).toBe(true);
    expect(manager.getSnapshot().metrics.turnsCompleted).toBe(0);
    manager.dispose();
  });

  it('suppresses reply and error when aborted by barge-in', async () => {
    const manager = makeManager();
    const events: LiveWsServerMessage[] = [];
    const reply = await processVoiceUtterance({
      text: 'Opowiedz coś',
      manager,
      broadcast: (msg) => events.push(msg),
      routeTurn: async ({ signal }) => {
        manager.bargeIn('user_barge_in');
        expect(signal?.aborted).toBe(true);
        return { ok: false, text: '', estimatedSpendUsd: 0, error: 'Aborted' };
      },
    });

    expect(reply).toBeUndefined();
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(manager.getSnapshot().metrics.bargeIns).toBe(1);
    manager.dispose();
  });

  it('updates voice pipeline metrics on LiveSessionManager', () => {
    const manager = makeManager();
    manager.updateVoiceMetrics({
      lastModelProcessingMs: 310,
      lastTotalWaitMs: 420,
      lastTtsLatencyMs: 85,
      droppedSilenceSegments: 3,
    });
    const m = manager.getSnapshot().metrics;
    expect(m.lastModelProcessingMs).toBe(310);
    expect(m.lastTotalWaitMs).toBe(420);
    expect(m.lastTtsLatencyMs).toBe(85);
    expect(m.droppedSilenceSegments).toBe(3);
    manager.dispose();
  });

  it('builds a complete RouteRequest with live agent identity, params, system message, and preserved transcript', async () => {
    const manager = makeManager();
    manager.addTranscript({ role: 'user', source: 'voice', text: 'Wcześniejsze pytanie', final: true });
    manager.addTranscript({ role: 'assistant', source: 'voice', text: 'Wcześniejsza odpowiedź', final: true });

    let capturedRequest: Parameters<typeof processVoiceUtterance>[0]['routeTurn'] extends ((arg: infer A) => unknown) | undefined
      ? A extends { request: infer R } ? R : never
      : never;
    const routeTurn = vi.fn(async ({ request }) => {
      capturedRequest = request;
      return {
        ok: true,
        provider: 'openrouter' as const,
        modelId: 'openrouter/free',
        text: 'OK',
        estimatedSpendUsd: 0,
      };
    });

    await processVoiceUtterance({
      text: 'Nowe pytanie',
      manager,
      broadcast: () => {},
      routeTurn,
    });

    expect(routeTurn).toHaveBeenCalledOnce();
    expect(capturedRequest!).toMatchObject({
      botId: 'nexus-live',
      botName: 'NEXUS LIVE',
      mode: 'free_pool',
      primary: null,
      fallbacks: [],
      freePoolIds: [],
      useOpenRouterFreeAuto: true,
      params: { temperature: 0.4, maxTokens: 1024 },
    });
    expect(capturedRequest!.messages[0]).toEqual({
      role: 'system',
      content: expect.stringContaining('NEXUS LIVE'),
    });
    expect(capturedRequest!.messages.slice(1)).toEqual([
      { role: 'user', content: 'Wcześniejsze pytanie' },
      { role: 'assistant', content: 'Wcześniejsza odpowiedź' },
      { role: 'user', content: 'Nowe pytanie' },
    ]);
    manager.dispose();
  });

  it('logs safe stage metadata without user text across multi-delta replies', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const manager = makeManager();
    const events: LiveWsServerMessage[] = [];
    const secretPhrase = 'TAJNA_TRESC_UZYTKOWNIKA_123';

    const reply = await processVoiceUtterance({
      text: secretPhrase,
      manager,
      broadcast: (msg) => events.push(msg),
      routeTurn: async ({ emit }) => {
        emit?.({ type: 'delta', text: 'Pierwsza część. ' });
        emit?.({ type: 'delta', text: 'Druga część. ' });
        emit?.({ type: 'delta', text: 'Trzecia część.' });
        return {
          ok: true,
          provider: 'openrouter' as const,
          modelId: 'openrouter/free',
          text: 'Pierwsza część. Druga część. Trzecia część.',
          estimatedSpendUsd: 0,
        };
      },
    });

    expect(reply).toBe('Pierwsza część. Druga część. Trzecia część.');
    expect(events.filter((e) => e.type === 'assistant.delta')).toHaveLength(3);

    const logged = infoSpy.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(logged).toContain('voice_utterance_created');
    expect(logged).toContain('live_request_built');
    expect(logged).toContain('assistant_response_finalized');
    expect(logged).toContain('"chunks":3');
    expect(logged).not.toContain(secretPhrase);

    infoSpy.mockRestore();
    manager.dispose();
  });
});
