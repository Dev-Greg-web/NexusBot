import { afterEach, describe, expect, it, vi } from 'vitest';

const cdpBrowserActionMock = vi.fn(async (name: string, args: Record<string, unknown>) => ({
  ok: true,
  summary: `Kliknięto "${args.text}" na karcie https://notebooklm.google.com`,
}));

vi.mock('../../modules/nexus-live/cdpBrowserActions.ts', () => ({
  cdpBrowserAction: (...args: [string, Record<string, unknown>]) => cdpBrowserActionMock(...args),
}));

import { clearGroqCooldowns, runGroqLiveTurn } from '../../modules/nexus-live/groqLiveBrain.ts';
import { computeCursorCropRect, parseNormalizedCoords } from '../../modules/nexus-live/freeVisionTool.ts';

function sseResponse(chunks: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('runGroqLiveTurn tool-calling loop', () => {
  const originalKey = process.env.GROQ_API_KEY;

  afterEach(() => {
    clearGroqCooldowns();
    cdpBrowserActionMock.mockClear();
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
  });

  it('executes tool_calls and returns the final assistant reply', async () => {
    process.env.GROQ_API_KEY = 'test-groq-key';
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
      if (capturedBodies.length === 1) {
        return sseResponse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      function: { name: 'browser_click_text', arguments: '{"text":"Nexus Bot"}' },
                    },
                  ],
                },
              },
            ],
          },
        ]);
      }
      return sseResponse([
        { choices: [{ delta: { content: 'Otworzyłem Nexus Bot.' } }] },
      ]);
    });

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const onToolExecuted = vi.fn();

    const result = await runGroqLiveTurn({
      messages: [{ role: 'user', content: 'Wejdź do notatnika Nexus Bot' }],
      onToolExecuted,
    });

    expect(result).toMatchObject({
      ok: true,
      provider: 'groq',
      modelId: 'openai/gpt-oss-120b',
    });
    expect(result.text).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cdpBrowserActionMock).toHaveBeenCalledWith('browser_click_text', { text: 'Nexus Bot' });
    expect(onToolExecuted).toHaveBeenCalledOnce();

    const logged = infoSpy.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(logged).toContain('tool_executed');
    expect(logged).toContain('browser_click_text');
  });

  it('returns tool summary instead of empty text when model returns no final content', async () => {
    process.env.GROQ_API_KEY = 'test-groq-key';
    let callCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return sseResponse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_2',
                      function: { name: 'browser_click_text', arguments: '{"text":"Nexus Bot"}' },
                    },
                  ],
                },
              },
            ],
          },
        ]);
      }
      return sseResponse([{ choices: [{ delta: {} }] }]);
    });

    const result = await runGroqLiveTurn({
      messages: [{ role: 'user', content: 'Kliknij Nexus Bot' }],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain('Kliknięto "Nexus Bot"');
    }
  });
});

describe('parseNormalizedCoords', () => {
  it('converts normalized 0..1000 coordinates into real screen pixels', () => {
    const parsed = parseNormalizedCoords('{"found": true, "x": 500, "y": 250, "label": "Przycisk"}', 1920, 1080);
    expect(parsed).toEqual({
      found: true,
      normX: 500,
      normY: 250,
      x: 960,
      y: 270,
      label: 'Przycisk',
    });
    expect(parseNormalizedCoords('{"found": false}', 1920, 1080)?.found).toBe(false);
    expect(parseNormalizedCoords('invalid', 1920, 1080)).toBeNull();
  });
});

describe('computeCursorCropRect', () => {
  it('centers crop around cursor and clamps cleanly at screen edges', () => {
    expect(computeCursorCropRect(960, 540, 1920, 1080, 260, 180)).toEqual({
      left: 700,
      top: 360,
      width: 520,
      height: 360,
      relX: 260,
      relY: 180,
    });
    // Near top-left corner
    expect(computeCursorCropRect(40, 20, 1920, 1080, 260, 180)).toEqual({
      left: 0,
      top: 0,
      width: 520,
      height: 360,
      relX: 40,
      relY: 20,
    });
    // Near bottom-right corner
    expect(computeCursorCropRect(1900, 1060, 1920, 1080, 260, 180)).toEqual({
      left: 1400,
      top: 720,
      width: 520,
      height: 360,
      relX: 500,
      relY: 340,
    });
  });
});
