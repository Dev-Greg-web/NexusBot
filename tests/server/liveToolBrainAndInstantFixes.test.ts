import { afterEach, describe, expect, it, vi } from 'vitest';

const cdpBrowserActionMock = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
  ok: true,
  summary: 'OK',
}));
const closeWindowGracefullyFastMock = vi.fn(() => ({
  ok: true,
  summary: 'Zamknięto okno.',
  durationMs: 1,
}));

vi.mock('../../modules/nexus-live/cdpBrowserActions.ts', () => ({
  cdpBrowserAction: (name: string, args: Record<string, unknown>) => cdpBrowserActionMock(name, args),
}));

vi.mock('../../modules/desktop/windowsDirectControl.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/desktop/windowsDirectControl.ts')>(
    '../../modules/desktop/windowsDirectControl.ts',
  );
  return {
    ...actual,
    closeWindowGracefullyFast: () => closeWindowGracefullyFastMock(),
  };
});

import { executePolishInstantCommands } from '../../modules/desktop/polishInstantCommands.ts';
import { clearGroqCooldowns, isGroqAuthOnCooldown, runGroqLiveTurn } from '../../modules/nexus-live/groqLiveBrain.ts';
import { LIVE_GROQ_TOOLS } from '../../modules/nexus-live/groqLiveTools.ts';
import { tryExecuteFastLiveIntent } from '../../modules/nexus-live/liveFastIntent.ts';
import { markLiveModelCooldown } from '../../modules/nexus-live/liveBrainCooldown.ts';
import { runLiveToolBrain, toGeminiFunctionDeclarations } from '../../modules/nexus-live/liveToolBrain.ts';
import { clearGroqModelsCache, fetchGroqModels } from '../../shared/providers/groq.ts';

describe('liveToolBrain (Gemini 4 + Groq cooldown + OpenRouter)', () => {
  const origGemini = process.env.GEMINI_API_KEY;
  const origGroq = process.env.GROQ_API_KEY;

  afterEach(() => {
    clearGroqCooldowns();
    clearGroqModelsCache();
    markLiveModelCooldown('gemini', 'gemini-helium', -1);
    markLiveModelCooldown('gemini', 'gemini-4-hydrogen', -1);
    cdpBrowserActionMock.mockReset();
    cdpBrowserActionMock.mockResolvedValue({ ok: true, summary: 'OK' });
    closeWindowGracefullyFastMock.mockClear();
    vi.restoreAllMocks();
    if (origGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origGemini;
    if (origGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroq;
  });

  it('converts LIVE_GROQ_TOOLS to Gemini functionDeclarations schema', () => {
    const decls = toGeminiFunctionDeclarations(LIVE_GROQ_TOOLS);
    expect(decls.length).toBe(LIVE_GROQ_TOOLS.length);
    const click = decls.find((d) => d.name === 'browser_click_text');
    expect(click).toBeDefined();
    expect(click?.description).toBeTruthy();
    expect(click?.parameters).toMatchObject({ type: 'object', required: ['text'] });
  });

  it('executes multi-step Gemini tool-calling loop (functionCall -> functionResponse -> text)', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.GROQ_API_KEY;
    cdpBrowserActionMock.mockResolvedValueOnce({ ok: true, summary: 'button: Fizyka KL7' });

    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const urlStr = String(url);
      expect(urlStr).toContain('gemini-helium:generateContent');
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      if (bodies.length === 1) {
        return new Response(JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'browser_read_page', args: {} } }] } }],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, totalTokenCount: 60 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Na stronie widzę Fizyka KL7.' }] } }],
        usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 12, totalTokenCount: 92 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const onToolExecuted = vi.fn();
    const res = await runLiveToolBrain({
      messages: [{ role: 'user', content: 'Co jest na tej stronie?' }],
      onToolExecuted,
    });

    expect(res).toMatchObject({ ok: true, provider: 'gemini', modelId: 'gemini-helium', text: 'Na stronie widzę Fizyka KL7.' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_read_page', {});
    expect(onToolExecuted).toHaveBeenCalledOnce();
    const secondContents = bodies[1].contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(secondContents.some((c) => c.parts.some((p) => 'functionResponse' in p))).toBe(true);
  });

  it('sets 10m auth cooldown on Groq 403 and pauses groq-catalog after one warning', async () => {
    process.env.GROQ_API_KEY = 'bad-groq-key';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('forbidden', { status: 403 }));

    const liveRes = await runGroqLiveTurn({ messages: [{ role: 'user', content: 'Hej' }] });
    expect(liveRes.ok).toBe(false);
    expect(isGroqAuthOnCooldown()).toBe(true);

    await expect(fetchGroqModels('bad-groq-key')).rejects.toThrow();
    const callsAfterFirst = fetchMock.mock.calls.length;
    await expect(fetchGroqModels('bad-groq-key')).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    const catalogWarns = warnSpy.mock.calls.filter((c) => c.join(' ').includes('[groq-catalog]'));
    expect(catalogWarns.length).toBe(1);
  });
});

describe('polishInstantCommands & liveFastIntent fixes', () => {
  afterEach(() => {
    cdpBrowserActionMock.mockReset();
    cdpBrowserActionMock.mockResolvedValue({ ok: true, summary: 'OK' });
    closeWindowGracefullyFastMock.mockClear();
  });

  it('routes "zamknij przeglądarkę" to browser_close_window instead of Win32 window search', async () => {
    const res = await executePolishInstantCommands('zamknij przeglądarkę');
    expect(res).not.toBeNull();
    expect(res?.ok).toBe(true);
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_close_window', {});
    expect(closeWindowGracefullyFastMock).not.toHaveBeenCalled();
  });

  it('routes "zamknij kartę" to browser_close_tab', async () => {
    const res = await executePolishInstantCommands('zamknij kartę');
    expect(res).not.toBeNull();
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_close_tab', {});
    expect(closeWindowGracefullyFastMock).not.toHaveBeenCalled();
  });

  it('clicks "Fizyka KL7" via browser_click_text for "wejdź do notatnika Fizyka KL7"', async () => {
    cdpBrowserActionMock.mockResolvedValueOnce({ ok: true, summary: 'Kliknięto "Fizyka KL7"' });
    const res = await tryExecuteFastLiveIntent('wejdź do notatnika Fizyka KL7');
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_click_text', { text: 'Fizyka KL7' });
    expect(res).toMatchObject({ ok: true, toolName: 'browser_click_text', spoken: 'Gotowe, otworzyłem Fizyka KL7.' });
  });

  it('returns null (falls through to LLM) when browser_click_text fails', async () => {
    cdpBrowserActionMock.mockResolvedValueOnce({ ok: false, summary: 'Nie znaleziono elementu' });
    const res = await tryExecuteFastLiveIntent('wejdź do notatnika Fizyka KL7');
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_click_text', { text: 'Fizyka KL7' });
    expect(res).toBeNull();
  });
});
