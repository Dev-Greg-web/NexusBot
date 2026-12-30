import { existsSync, mkdirSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { _clearModelCatalogCacheForTest, updateModelCatalogCache } from '../../modules/tasks/modelCapabilities.ts';
import { verifyPptxFile } from '../../modules/tasks/taskVerifier.ts';

vi.mock('../../modules/tools/webSearch.ts', () => ({
  searchWeb: vi.fn().mockResolvedValue([
    { title: 'OpenAI ChatGPT Dots Overview', url: 'https://openai.com/example', domain: 'openai.com', snippet: 'Verified mock research source for deterministic E2E.', content: 'Deterministic E2E source content for ChatGPT Dots.' },
  ]),
  formatSearchResults: vi.fn().mockReturnValue('1. OpenAI ChatGPT Dots Overview\n   URL: https://openai.com/example\n   Domain: openai.com\n   Search snippet: Verified mock research source for deterministic E2E.'),
}));

vi.mock('../../modules/router/router.ts', () => ({
  routeChatStream: vi.fn(),
}));

import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';

const WORK_DIR = path.resolve('tmp/e2e-dots-continuation');
const PPTX_PATH = path.join(WORK_DIR, 'chatgpt-dots-30-pl.pptx');

function makePolish30SlidesSpec() {
  const slides = Array.from({ length: 30 }, (_, idx) => {
    const num = idx + 1;
    if (num === 1) {
      return { layout: 'hero', title: 'ChatGPT Dots — Kompleksowy Przewodnik', content: 'Prezentacja 30 slajdów w języku polskim.' };
    }
    if (num === 30) {
      return { layout: 'conclusion', title: 'Podsumowanie i wnioski', bullets: ['Wnioski wynikają z przedstawionych informacji.', 'Warto oddzielać sprawdzone dane od hipotez.', 'Decyzje wdrożeniowe powinny uwzględniać kontekst użytkownika.'] };
    }
    if (num % 5 === 0) return { layout: 'timeline', title: `Slajd ${num}: Etapy analizy`, steps: [{ phase: '01', title: 'Kontekst', detail: 'Zebranie i uporządkowanie informacji wejściowych.' }, { phase: '02', title: 'Ocena', detail: 'Oddzielenie faktów potwierdzonych od hipotez.' }, { phase: '03', title: 'Działanie', detail: 'Przekazanie wniosków w czytelnej formie.' }] };
    if (num % 4 === 0) return { layout: 'comparison', title: `Slajd ${num}: Dwa sposoby pracy`, columns: [{ heading: 'Praca samodzielna', points: ['Więcej kontroli nad procesem', 'Wymaga ręcznej organizacji'] }, { heading: 'Praca wspomagana', points: ['Szybsze porządkowanie materiału', 'Wynik wymaga sprawdzenia'], highlight: true }] };
    if (num % 3 === 0) return { layout: 'split', title: `Slajd ${num}: Perspektywa użytkownika`, leftTitle: 'Możliwość', leftBullets: ['Porządkowanie pytań', 'Przygotowanie szkicu'], rightTitle: 'Kontrola', rightBullets: ['Weryfikacja treści', 'Decyzja należy do użytkownika'] };
    return {
      layout: 'cards',
      title: `Slajd ${num}: Aspekt ${num} ChatGPT Dots`,
      cards: [{ title: 'Kontekst', body: `Opis aspektu ${num}: materiał należy czytać razem z ograniczeniami i celem użytkownika.` }, { title: 'Weryfikacja', body: 'Nie dopisuj faktów ani liczb, których nie potwierdzają dostępne źródła.' }],
    };
  });
  return {
    title: 'ChatGPT Dots — 30 slajdów (PL)',
    plan: { topic: 'ChatGPT Dots', coreThesis: 'Strukturalny przewodnik po ChatGPT Dots w języku polskim.' },
    slides,
  };
}

function makeMockRes() {
  const chunks: string[] = [];
  const res = {
    writableEnded: false,
    writeHead: vi.fn(),
    flushHeaders: vi.fn(),
    write: (chunk: string) => { chunks.push(chunk); return true; },
    end: () => { (res as { writableEnded: boolean }).writableEnded = true; },
  } as unknown as ServerResponse;
  return { res, wire: () => chunks.join('') };
}

function makeMockReq(): IncomingMessage {
  // This route only registers a client-close listener in this test. Keep that
  // listener inert so worker/test-runner shutdown cannot simulate a disconnect.
  return { on: () => undefined } as unknown as IncomingMessage;
}

describe('Controlled E2E: Fallback Gemini 503 -> OpenRouter + Prose-only Continuation -> 30-slide PL Presentation', () => {
  const db = getDatabase();
  const agentRepo = new SqliteAgentRepository(db);
  const agentId = `e2e-dots-agent-${Date.now()}`;

  beforeAll(() => {
    mkdirSync(WORK_DIR, { recursive: true });
    killSwitch.release();
    updateModelCatalogCache([{ provider: 'openrouter', id: 'openai/gpt-4o-mini', displayName: 'OpenAI GPT-4o mini', pricingInput: 0, pricingOutput: 0, isFree: true, available: true, supportsStreaming: true, capabilities: ['vision'] }]);
    agentRepo.create({
      id: agentId,
      name: 'E2E Dots Orchestrator',
      instructions: 'Jesteś asystentem tworzącym prezentacje w języku polskim.',
      role: 'orchestrator',
      avatarColor: '#06b6d4',
      proactive: true,
      capabilities: ['presentation', 'research', 'filesystem'],
      tools: ['presentation', 'research', 'filesystem'],
      permissions: Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((permission) => [permission, true])),
      aiConfig: {
        mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.3, maxTokens: 16384 },
      },
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    killSwitch.release();
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(),
      mode: 'full_autonomous',
      agentAuthScope: 'all_agents',
      approvedDirs: [WORK_DIR],
    });
  });

  afterAll(() => {
    vi.restoreAllMocks();
    _clearModelCatalogCacheForTest();
    killSwitch.release();
    try { agentRepo.delete(agentId); } catch { /* ignore */ }
    try { rmSync(WORK_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('runs the deterministic orchestrator flow through the real 30-slide PPTX engine and inspector', async () => {
    const spec = makePolish30SlidesSpec();
    const createTag = `<computer_tool name="presentation_create" args='${JSON.stringify({
      outputPath: PPTX_PATH,
      spec,
      applyEffects: true,
    })}' />`;
    const inspectTag = `<computer_tool name="presentation_inspect" args='${JSON.stringify({
      filePath: PPTX_PATH,
    })}' />`;
    const renderTags = Array.from({ length: 5 }, (_, batch) => `<computer_tool name="presentation_render_previews" args='${JSON.stringify({
      filePath: PPTX_PATH, outputDir: path.join(WORK_DIR, 'previews'), slideIndices: Array.from({ length: 6 }, (_v, index) => batch * 6 + index + 1),
    })}' />`);
    const executeSpy = vi.spyOn(computerUseService, 'executeTool');

    const callTrace: Array<{ turn: number; primaryProvider?: string; primaryModel?: string; hasContinuationPrompt: boolean }> = [];
    let turn = 0;
    vi.mocked(routeChatStream).mockImplementation(async (req, emit: (ev: RouterEvent) => void) => {
      turn++;
      const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      callTrace.push({
        turn,
        primaryProvider: req.primary?.provider,
        primaryModel: req.primary?.modelId,
        hasContinuationPrompt: lastUser.includes('WORKFLOW_CONTINUATION'),
      });

      if (turn === 1) {
        // Simulate Gemini returning HTTP 503 -> Smart Router falls back to OpenRouter,
        // and OpenRouter's first response is prose-only without tool call!
        emit({ type: 'meta', provider: 'gemini', modelId: 'gemini-2.5-flash', mode: 'auto_fallback' });
        emit({
          type: 'fallback',
          fromModel: 'gemini / gemini-2.5-flash',
          toModel: 'openrouter / openai/gpt-4o-mini',
          provider: 'openrouter',
          reason: 'HTTP 503 Service Unavailable',
        });
        emit({ type: 'meta', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', mode: 'auto_fallback' });
        emit({ type: 'delta', text: 'Let me start by researching "ChatGPT Dots" and outlining the 30 Polish slides...' });
        emit({ type: 'done', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', finishReason: 'stop' });
      } else if (turn === 2) {
        // Continuation turn MUST preserve OpenRouter as the active primary provider/model
        expect(req.primary).toEqual({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' });
        expect(lastUser).toContain('WORKFLOW_CONTINUATION');
        emit({ type: 'meta', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', mode: 'auto_fallback' });
        emit({ type: 'delta', text: createTag });
        emit({ type: 'done', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', finishReason: 'stop' });
      } else if (turn === 3) {
        // Next loop turn MUST still run on OpenRouter and issue presentation_inspect
        expect(req.primary).toEqual({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' });
        emit({ type: 'meta', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', mode: 'auto_fallback' });
        emit({ type: 'delta', text: inspectTag });
        emit({ type: 'done', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', finishReason: 'stop' });
      } else if (turn >= 4 && turn <= 8) {
        expect(req.primary).toEqual({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' });
        if (turn > 4) expect(req.messages.at(-1)?.images).toHaveLength(6);
        emit({ type: 'meta', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', mode: 'auto_fallback' });
        emit({ type: 'delta', text: renderTags[turn - 4] });
        emit({ type: 'done', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', finishReason: 'stop' });
      } else {
        emit({ type: 'meta', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', mode: 'auto_fallback' });
        emit({ type: 'delta', text: 'Prezentacja 30 slajdów o ChatGPT Dots (PL) została utworzona i zweryfikowana.' });
        emit({ type: 'done', provider: 'openrouter', modelId: 'openai/gpt-4o-mini', finishReason: 'stop' });
      }
    });

    const { res, wire } = makeMockRes();
    await handleChat(makeMockReq(), res, {
      botId: agentId,
      botName: 'E2E Dots Orchestrator',
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
      messages: [{ role: 'user', content: 'Stwórz prezentację 30 slajdów po polsku na temat ChatGPT Dots' }],
    });

    const output = wire();
    expect(output).toContain('"type":"fallback"');
    expect(output).toContain('"fromModel":"gemini / gemini-2.5-flash"');
    expect(output).toContain('"toModel":"openrouter / openai/gpt-4o-mini"');
    expect(output).toContain('Workflow Continuation (1/2)');
    expect(output).toContain('Prezentacja 30 slajdów o ChatGPT Dots (PL) została utworzona i zweryfikowana.');
    expect(output).not.toContain('"type":"error"');
    const executedTools = executeSpy.mock.calls.map(([input]) => input.toolName);
    expect(executedTools).toEqual([
      'presentation_create', 'presentation_inspect',
      'presentation_render_previews', 'presentation_render_previews', 'presentation_render_previews',
      'presentation_render_previews', 'presentation_render_previews',
    ]);
    expect(existsSync(PPTX_PATH)).toBe(true);
    const zipCheck = verifyPptxFile(PPTX_PATH);
    expect(zipCheck.valid).toBe(true);
    const createResult = executeSpy.mock.results[0]?.value;
    expect(createResult).toBeDefined();
    const create = await createResult;
    expect(create.ok).toBe(true);
    expect(create.raw).toMatchObject({ slideCount: 30 });
    const inspectResult = await executeSpy.mock.results[1]?.value;
    expect(inspectResult?.ok).toBe(true);
    expect(inspectResult?.verified).toBe(true);
    expect(inspectResult?.raw).toMatchObject({ valid: true, slideCount: 30 });
    const renderedSlides = new Set<number>();
    for (const result of executeSpy.mock.results.slice(2)) {
      const preview = await result.value;
      expect(preview.ok).toBe(true);
      expect(preview.images).toHaveLength(6);
      for (const index of preview.raw?.attachedSlideIndices as number[]) renderedSlides.add(index);
    }
    expect(renderedSlides.size).toBe(30);
    expect(callTrace[1]?.primaryProvider).toBe('openrouter');
    expect(callTrace[1]?.hasContinuationPrompt).toBe(true);
    expect(callTrace[2]?.primaryProvider).toBe('openrouter');
  }, 180_000);
});
