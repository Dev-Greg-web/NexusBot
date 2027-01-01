import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildAntigravityInvocation } from '../../shared/providers/antigravity.ts';
import { classifyAgyErrorStatus, parseAgyStreamJsonLine } from '../../shared/providers/antigravityStreamParser.ts';
import { streamAntigravity } from '../../shared/providers/streamers.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import { isAgyQuotaError } from '../../modules/router/agyQuotaTracker.ts';
import { formatUserFriendlyError } from '../../apps/frontend/src/utils/userFriendlyError.ts';

const mockRouteChatStream = vi.fn();
vi.mock('../../modules/router/router.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/router/router.ts')>('../../modules/router/router.ts');
  return {
    ...actual,
    routeChatStream: (...args: unknown[]) => mockRouteChatStream(...args),
  };
});

describe('agy & fallback reliability audit fixes', () => {
  beforeEach(() => {
    mockRouteChatStream.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds stream-json stdin invocation with model flag and short argv', () => {
    const inv = buildAntigravityInvocation('hello world', 'gemini-4-hydrogen');
    expect(inv.args).toEqual(['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'gemini-4-hydrogen']);
    const line = JSON.parse(inv.stdinPayload.trim());
    expect(line).toEqual({ event: 'user', message: { role: 'user', content: 'hello world' } });
  });

  it('parses agy stream-json text_delta, error, and usage events', () => {
    expect(parseAgyStreamJsonLine('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"OK"}}')).toEqual({
      textDelta: 'OK',
    });
    expect(
      parseAgyStreamJsonLine(
        '{"event":"result","result":{"status":"ERROR","error":"daily limit reached","usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}',
      ),
    ).toEqual({
      status: 'ERROR',
      error: 'daily limit reached',
      usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
    });
    expect(parseAgyStreamJsonLine('not json')).toBeNull();
  });

  it('classifies agy error statuses and expands isAgyQuotaError', () => {
    const cases: Array<[string, number | undefined, number | undefined]> = [
      ['HTTP 429 RESOURCE_EXHAUSTED', undefined, 429],
      ['daily limit exceeded', undefined, 429],
      ['please try again later', undefined, 429],
      ['402 payment required', 402, 402],
      ['413 payload too large', 413, 413],
      ['currently not signed in', undefined, 403],
      ['unauthorized (403)', 403, 403],
    ];
    for (const [msg, status, expectedStatus] of cases) {
      expect(classifyAgyErrorStatus(msg)).toBe(expectedStatus);
      expect(isAgyQuotaError(msg, status)).toBe(true);
    }
    expect(isAgyQuotaError('syntax error in prompt', 400)).toBe(false);
  });

  it('rejects immediately on pre-aborted AbortSignal in streamAntigravity', async () => {
    const ctrl = new AbortController();
    ctrl.abort(new Error('cancelled by user'));
    await expect(
      streamAntigravity('default', [{ role: 'user', content: 'hi' }], () => {}, ctrl.signal),
    ).rejects.toBeInstanceOf(ProviderCallError);
  });

  it('maps exhausted-accounts message to Polish in formatUserFriendlyError', () => {
    const msg = formatUserFriendlyError('All fallback models were exhausted or unsuitable for this tool task.');
    expect(msg).toContain('Wyczerpano limity na wszystkich aktywnych kontach AI.');
    expect(msg).toContain('Ustawienia → AI Providers');
  });

  it('propagates router error event in App Studio iterate route instead of empty HTML 422', async () => {
    const { createAppStudioProject } = await import('../../modules/app-studio/appStudioStore.ts');
    const { handleAppStudioRoutes } = await import('../../apps/backend/routes/appStudioRoutes.ts');
    const proj = createAppStudioProject({ title: 'AuditTest', templateId: 'calculator' });

    mockRouteChatStream.mockImplementationOnce(async (_req: unknown, emit: (ev: Record<string, unknown>) => void) => {
      emit({
        type: 'error',
        message: 'Wyczerpano limity na wszystkich aktywnych kontach AI.',
        failureKind: 'http_429',
      });
    });

    let sentStatus = 0;
    let sentBody: unknown = null;
    const req = Readable.from([]) as unknown as IncomingMessage;
    const res = {} as ServerResponse;
    const handled = await handleAppStudioRoutes(
      'POST',
      `/api/app-studio/projects/${encodeURIComponent(proj.id)}/iterate`,
      req,
      res,
      async () => ({ prompt: 'Dodaj przycisk reset' }),
      (_r, status, payload) => {
        sentStatus = status;
        sentBody = payload;
      },
    );

    expect(handled).toBe(true);
    expect(sentStatus).toBe(429);
    expect((sentBody as { error?: string }).error).toContain('Wyczerpano limity');
  });

  it('reads AgyQuotaCard error state with Ponów retry button in source', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/frontend/src/components/settings/AgyQuotaCard.tsx', 'utf8');
    expect(src).toContain("if (busy === 'load')");
    expect(src).toContain('Ponów');
    expect(src).toContain('Nie udało się wczytać ustawień AntiGravity CLI (agy).');
  });
});
