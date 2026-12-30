import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { buildComputerUsePromptBlock } from '../../modules/computer-use/computerUsePrompt.ts';
import { parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import { extractPresentationRequirements } from '../../modules/presentations/presentationRequirements.ts';
import { buildPresentationDirective } from '../../modules/presentations/presentationDirective.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { createStreamTimeoutController } from '../../shared/providers/timeout.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { listRegisteredTools } from '../../modules/tools/toolRegistry.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import {
  isWorkflowStepCompleted,
  readTaskCheckpoints,
  recordGroundingCheckpoint,
  recordWorkflowStepCheckpoint,
} from '../../modules/tasks/taskWorkflowCheckpoints.ts';
import * as secrets from '../../shared/security/secrets.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

function makeFullAgent(): AgentRecord {
  return {
    id: 'nexus-orchestrator',
    name: 'NEXUS Orchestrator',
    role: 'system_orchestrator',
    isSystem: true,
    proactive: true,
    description: 'Orchestrator test agent',
    systemInstruction: 'test',
    avatar: { kind: 'clay', shape: 'circle', color: '#00bcd4' },
    capabilities: ['computer_use'],
    tools: ['presentation', 'research', 'filesystem', 'document', 'browser', 'code_runner', 'terminal'],
    permissions: Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((permission) => [permission, true])),
    aiConfig: {
      mode: 'auto_fallback',
      primary: { provider: 'openrouter', modelId: 'openrouter/free' },
      fallbacks: [{ provider: 'gemini', modelId: 'gemini-2.5-flash' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 32768 },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as AgentRecord;
}

describe('Acceptance Gate 1: abort vs timeout vs Emergency Stop races', () => {
  beforeEach(() => {
    killSwitch.release();
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({
      defaultMode: 'auto_fallback',
      maxAttempts: 2,
      cooldownSeconds: 10,
      requestTimeoutMs: 5000,
    });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    vi.spyOn(routerState, 'markCooldown').mockImplementation(() => {});
    vi.spyOn(routerState, 'recordFallback').mockImplementation(() => {});
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((p) => [{ id: `${p}-k1`, label: 'K1', value: 'test', priority: 0 }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    killSwitch.release();
  });

  it('distinguishes user cancellation, TTFT timeout, and total stream timeout cleanly', () => {
    vi.useFakeTimers();

    // User abort beats timeout
    const ext = new AbortController();
    const c1 = createStreamTimeoutController(120_000, 60_000, ext.signal);
    ext.abort();
    expect(c1.wasExternallyAborted()).toBe(true);
    expect(c1.didTtftTimeout()).toBe(false);
    expect(c1.didTotalTimeout()).toBe(false);
    c1.cleanup();

    // TTFT expires before first token
    const c2 = createStreamTimeoutController(120_000, 60_000);
    vi.advanceTimersByTime(60_001);
    expect(c2.didTtftTimeout()).toBe(true);
    expect(c2.didTotalTimeout()).toBe(false);
    expect(c2.wasExternallyAborted()).toBe(false);
    c2.cleanup();

    // First token clears TTFT; total timeout fires at 120s
    const c3 = createStreamTimeoutController(120_000, 60_000);
    c3.markFirstToken();
    vi.advanceTimersByTime(60_001);
    expect(c3.didTtftTimeout()).toBe(false);
    expect(c3.didTotalTimeout()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(c3.didTotalTimeout()).toBe(true);
    c3.cleanup();
  });

  it('classifies OpenRouter mid-stream user abort as cancelled (not timeout) with no fallback retry', async () => {
    const ext = new AbortController();
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async () => {
      ext.abort();
      throw new ProviderCallError('OpenRouter stream timed out (120s) for "openrouter/free".', true, undefined, undefined, 'timeout');
    });
    const gemini = vi.spyOn(streamers, 'streamGemini');

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openrouter/free' },
        fallbacks: [{ provider: 'gemini', modelId: 'gemini-2.5-flash' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      (ev) => events.push(ev),
      ext.signal,
    );

    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(gemini).not.toHaveBeenCalled();
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' ? err.failureKind : '').toBe('cancelled');
    expect(err?.type === 'error' ? err.message : '').toMatch(/cancelled/i);
  });

  it('classifies Emergency Stop during provider call as emergency_stop with no retry', async () => {
    vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async () => {
      killSwitch.activate('test emergency');
      throw new ProviderCallError('OpenRouter stream timed out (120s)', true, undefined, undefined, 'timeout');
    });
    const gemini = vi.spyOn(streamers, 'streamGemini');

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openrouter/free' },
        fallbacks: [{ provider: 'gemini', modelId: 'gemini-2.5-flash' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      (ev) => events.push(ev),
    );

    expect(gemini).not.toHaveBeenCalled();
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' ? err.failureKind : '').toBe('emergency_stop');
  });
});

describe('Acceptance Gate 2: full tool registry consistency audit', () => {
  it('verifies every registered Computer Use & universal tool has a unique name, valid schema, parser match, and validator gate', () => {
    const agent = makeFullAgent();
    const cuTools = computerUseService.listTools();
    expect(cuTools.length).toBeGreaterThan(0);

    const seenNames = new Set<string>();
    const knownNames = new Set(cuTools.map((t) => t.name));

    for (const tool of cuTools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/i);
      expect(seenNames.has(tool.name)).toBe(false);
      seenNames.add(tool.name);
      expect(tool.description.trim().length).toBeGreaterThan(0);
      expect(tool.requiredPermission.trim().length).toBeGreaterThan(0);
      expect(tool.inputSchema).toBeTruthy();
      expect(typeof tool.inputSchema).toBe('object');
      expect((tool.inputSchema as { type?: string }).type).toBe('object');

      // Parser accepts every canonical registered tool name
      const parsed = parseComputerToolCallsDetailed(`<computer_tool name="${tool.name}">{}</computer_tool>`, knownNames);
      expect(parsed.errors).toEqual([]);
      expect(parsed.calls[0]?.name).toBe(tool.name);

      // Validator rejects empty object whenever required fields exist
      const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];
      if (required.length > 0) {
        expect(validateToolArgs(tool.inputSchema, {}).valid).toBe(false);
      }
    }

    // Universal registry entries have valid object schemas & descriptions
    const universalTools = listRegisteredTools({ agent });
    const seenUniversal = new Set<string>();
    for (const ut of universalTools) {
      expect(seenUniversal.has(ut.id)).toBe(false);
      seenUniversal.add(ut.id);
      expect(ut.description.trim().length).toBeGreaterThan(0);
      expect(ut.inputSchema).toBeTruthy();
      expect(typeof ut.inputSchema).toBe('object');
    }

    // Prompt exposes real registered presentation and browser tool schemas
    const prompt = buildComputerUsePromptBlock(agent) ?? '';
    expect(prompt).toContain('presentation_create');
    expect(prompt).toContain('browser_web_search');
    expect(prompt).toContain('browser_open_url');
  }, 15_000);
});

describe('Acceptance Gate 3: deterministic E2E (plain language -> ORCHESTRATOR -> real 30-slide PPTX -> inspect -> SQLite)', () => {
  let tempDir: string;
  let db: DatabaseSync;

  beforeEach(() => {
    killSwitch.release();
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e-gate-'));
    db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = OFF;');
    runMigrations(db);
  });

  afterEach(() => {
    db.close();
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore Windows EPERM */ }
    killSwitch.release();
  });

  it('creates, inspects, and persists a real 30-slide Polish PPTX from plain language without @computer-use or @web_search', async () => {
    const agent = makeFullAgent();
    const prompt = 'Utwórz prezentację PowerPoint w języku polskim, dokładnie 30 slajdów, na temat ChatGPT Dots, dodaj grafiki, animacje i przejścia, zapisz ją w katalogu testowym.';

    // 1. Natural-language routing (no @ prefixes!)
    const plan = planToolRouting({ text: prompt, agent });
    expect(plan.explicitPreference).toBeNull();
    expect(plan.requiresPresentation).toBe(true);
    expect(plan.requiresComputerUse).toBe(false);
    expect(plan.selectedToolIds).toEqual(expect.arrayContaining(['presentation', 'filesystem']));

    // 2. Requirements & directive extraction
    const reqs = extractPresentationRequirements(prompt);
    expect(reqs.requestedSlideCount).toBe(30);
    const directive = buildPresentationDirective(prompt, reqs);
    expect(directive).toContain('30');

    // 3. Persist task + simulated web_search checkpoint in SQLite (survives restart)
    const repo = new SqliteTaskRepository(db);
    const { task } = repo.enqueue({ agentId: agent.id, prompt });
    const leased = repo.leaseNext('e2e-worker', 60_000)!;
    recordGroundingCheckpoint(db, task.id, 'WEB SEARCH SOURCE PACK: Zweryfikowane dane testowe o ChatGPT Dots.');

    // Simulate restart before creation step
    const repoAfterRestart = new SqliteTaskRepository(db);
    expect(isWorkflowStepCompleted(db, task.id, 'web_search')).toBe(true);
    expect(readTaskCheckpoints(db, task.id).groundingContext).toContain('ChatGPT Dots');

    // 4. Deterministic 30-slide spec (mocked LLM payload, REAL parser + validator + Presentation Engine)
    const outputPath = path.join(tempDir, 'chatgpt_dots_30.pptx');
    const slides = Array.from({ length: 30 }, (_, idx) => {
      const n = idx + 1;
      if (n === 1) return { layout: 'hero', title: 'ChatGPT Dots', subtitle: 'Kompletny przewodnik (30 slajdów)' };
      if (n === 30) return { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Kluczowe wnioski o ChatGPT Dots.', 'Zastosowania i ograniczenia.'] };
      const cycle = (n - 2) % 6;
      if (cycle === 1) return { layout: 'split', title: `Podział ${n}: ChatGPT Dots`, leftTitle: `Aspekt ${n}A`, leftBullets: [`Szczegółowy opis zagadnienia ${n}A.`], rightTitle: `Aspekt ${n}B`, rightBullets: [`Praktyczny kontekst ${n}B.`] };
      if (cycle === 2) return { layout: 'comparison', title: `Porównanie ${n}: ChatGPT Dots`, columns: [{ heading: `Wariant ${n}A`, points: [`Cechy wariantu ${n}A.`] }, { heading: `Wariant ${n}B`, points: [`Cechy wariantu ${n}B.`], highlight: true }] };
      if (cycle === 3) return { layout: 'timeline', title: `Oś czasu ${n}: ChatGPT Dots`, steps: [{ phase: 'ETAP 1', title: `Faza ${n}A`, detail: 'Analiza i projekt.' }, { phase: 'ETAP 2', title: `Faza ${n}B`, detail: 'Wdrożenie i ewaluacja.' }] };
      if (cycle === 4) return { layout: 'process_diagram', title: `Proces ${n}: ChatGPT Dots`, steps: [{ phase: 'KROK 1', title: 'Start', detail: 'Zbieranie danych.' }, { phase: 'KROK 2', title: 'Analiza', detail: 'Przetwarzanie informacji.' }, { phase: 'KROK 3', title: 'Wynik', detail: 'Prezentacja wniosków.' }] };
      if (cycle === 5) return { layout: 'statistics', title: `Metryki ${n}: ChatGPT Dots`, stats: [{ value: `${n}`, label: 'Slajd', detail: 'Kontrola jakości.' }, { value: '30', label: 'Cel', detail: 'Pełny zestaw slajdów.' }] };
      return { layout: 'cards', title: `Zagadnienie ${n}: ChatGPT Dots`, cards: [{ title: `Aspekt ${n}A`, body: `Szczegółowy opis zagadnienia ${n}A.` }, { title: `Aspekt ${n}B`, body: `Praktyczny kontekst ${n}B.` }] };
    });
    const rawToolTag = `<computer_tool name="presentation_create">${JSON.stringify({
      outputPath,
      applyEffects: true,
      spec: {
        title: 'ChatGPT Dots — Przewodnik',
        sourcesMode: 'without_sources',
        plan: { topic: 'ChatGPT Dots', coreThesis: 'Zrozumienie funkcji, zastosowań i ograniczeń ChatGPT Dots.' },
        slides,
      },
    })}</computer_tool>`;

    const known = new Set(['presentation_create', 'presentation_inspect']);
    const parsed = parseComputerToolCallsDetailed(rawToolTag, known);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls).toHaveLength(1);

    // 5. Real Presentation Engine execution (NOT mocked!)
    const createRes = await executePresentationTool('presentation_create', parsed.calls[0].args, [tempDir], {
      taskId: task.id,
      allowAllUserDirs: false,
    });
    expect(createRes.ok, createRes.error).toBe(true);
    expect(existsSync(outputPath)).toBe(true);
    expect(statSync(outputPath).size).toBeGreaterThan(10_000);
    recordWorkflowStepCheckpoint(db, task.id, { stepKey: 'presentation_create', status: 'completed', artifactUri: outputPath });

    // 6. Independent PPTX inspection (REAL Python engine!)
    const inspectRes = await executePresentationTool('presentation_inspect', { filePath: outputPath }, [tempDir], {
      taskId: task.id,
      allowAllUserDirs: false,
    });
    expect(inspectRes.ok, inspectRes.error).toBe(true);
    expect(inspectRes.verified).toBe(true);
    const inspectRaw = inspectRes.raw as { slideCount?: number };
    expect(inspectRaw.slideCount).toBe(30);
    recordWorkflowStepCheckpoint(db, task.id, { stepKey: 'presentation_inspect', status: 'completed', artifactUri: outputPath });

    // 7. Persist artifact & verify directly in SQLite
    repoAfterRestart.addArtifact(leased.run.id, 'file', path.basename(outputPath), '', {
      uri: outputPath,
      sizeBytes: statSync(outputPath).size,
      verificationStatus: 'passed',
      toolName: 'presentation_create',
    });
    repoAfterRestart.completeRun(task.id, leased.run.id, 'Utworzono i zweryfikowano prezentację 30 slajdów.', 'openrouter', 'openrouter/free');
    repoAfterRestart.markVerified(task.id);

    const savedTask = repoAfterRestart.getById(task.id)!;
    expect(savedTask.status).toBe('completed');
    expect(savedTask.verified).toBe(true);
    const artifacts = repoAfterRestart.listArtifacts(task.id);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].verificationStatus).toBe('passed');
    expect(artifacts[0].uri).toBe(outputPath);
  }, 60_000);
});
