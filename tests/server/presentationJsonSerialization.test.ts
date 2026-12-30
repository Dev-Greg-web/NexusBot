import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { normalizePresentationArgs } from '../../modules/presentations/presentationNormalizer.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { safeParseToolArgs } from '../../modules/computer-use/toolArgsParser.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { classifyFailureOutcome, createOrchestrationPlan, recoverFailedChildTask } from '../../modules/orchestrator/orchestrationEngine.ts';
import { ensureSystemOrchestrator } from '../../modules/orchestrator/systemOrchestrator.ts';
import { verifyPptxFile } from '../../modules/tasks/taskVerifier.ts';

const createSchema = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!.inputSchema;

describe('presentation_create JSON serialization & recovery', () => {
  beforeEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });
  afterEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });

  it('preserves Polish diacritics, quotes, backslashes, Windows paths, emoji, and multiline text', () => {
    const payload = {
      outputPath: 'C:\\Users\\Asus\\Desktop\\test_zażółć_gęślą_jaźń.pptx',
      applyEffects: true,
      spec: {
        title: 'Zażółć gęślą jaźń — "ChatGPT Dots" 🚀',
        plan: {
          topic: 'ChatGPT Dots (ą ć ę ł ń ó ś ź ż)',
          coreThesis: 'Wiersz 1: ścieżka C:\\Program Files\\App\\\nWiersz 2: [nawiasy], {klamry}, przecinki, „cudzysłowy” ✨ → €100.',
        },
        slides: [
          {
            layout: 'cards',
            title: 'Slajd "testowy" \\ znaki specjalne',
            cards: [
              { title: 'Karta 1 (ąęćłńóśźż)', body: 'Linia A\nLinia B: "cytat", ścieżka C:\\Users\\Test\\dir\\' },
              { title: 'Karta 2 🚀', body: 'Wartości: [1, 2, 3] — koszt $20/mies.' },
            ],
          },
        ],
      },
    };
    const serialized = JSON.stringify(payload);
    const parsed = safeParseToolArgs(serialized);
    expect(parsed.args).toEqual(payload);
    const val = validateToolArgs(createSchema, parsed.args!);
    expect(val.errors).toEqual([]);
    expect(val.valid).toBe(true);
  });

  it('does not flip string polarity when a JSON string ends with an escaped backslash \\\\"', () => {
    // Previously repairKnownEscapes corrupted strings ending with \\"
    const brokenUrlSuffix = '{"outputPath":"C:\\\\Users\\\\Asus\\\\Desktop\\\\","url":"https\\://example.com/a","note":"zażółć"}';
    const parsed = safeParseToolArgs(brokenUrlSuffix);
    expect(parsed.args).not.toBeNull();
    expect(parsed.args?.outputPath).toBe('C:\\Users\\Asus\\Desktop\\');
    expect(parsed.args?.url).toBe('https://example.com/a');
    expect(parsed.args?.note).toBe('zażółć');
  });

  it('keeps valid \\\\ pairs and \\uXXXX unicode escapes intact during escape repair', () => {
    const raw = '{"path":"C:\\\\Users\\\\Asus\\\\Desktop\\\\deck.pptx","url":"https\\://example.com","emoji":"\\uD83D\\uDE80"}';
    const parsed = safeParseToolArgs(raw);
    expect(parsed.args).toEqual({
      path: 'C:\\Users\\Asus\\Desktop\\deck.pptx',
      url: 'https://example.com',
      emoji: '🚀',
    });
  });

  it('rejects double-serialized JSON strings explicitly with diagnostics', () => {
    const inner = JSON.stringify({ outputPath: 'a.pptx', spec: {}, applyEffects: true });
    const doubleSerialized = JSON.stringify(inner);
    const parsed = safeParseToolArgs(doubleSerialized);
    expect(parsed.args).toBeNull();
    expect(parsed.errorStage).toBe('double_serialized');
    expect(parsed.errorDetail).toMatch(/double-serialized/i);
  });

  it('reports structured diagnostics for corrupted JSON without leaking secrets', () => {
    const bad = '{"outputPath":"C:\\x.pptx","key":"sk-supersecretkey1234567890","slides":[{"title":"a" "b"}]}';
    const parsed = safeParseToolArgs(bad);
    expect(parsed.args).toBeNull();
    expect(parsed.errorStage).toBe('after_cleanup');
    expect(typeof parsed.errorPosition).toBe('number');
    expect(parsed.safeContext).not.toContain('sk-supersecretkey1234567890');
  });

  it('rejects missing required fields and classifies INVALID_TOOL_ARGUMENTS', () => {
    const invalid = validateToolArgs(createSchema, { outputPath: 'x.pptx' });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.join(' ')).toMatch(/Missing required parameter/);
    expect(classifyFailureOutcome('INVALID_TOOL_ARGUMENTS: Arguments for "presentation_create" are not a valid JSON object.')).toBe('INVALID_TOOL_ARGUMENTS');
  });

  it('runs a full 30-slide Polish deck with special chars through parse -> normalize -> validate -> presentation_create', async () => {
    const tmpDir = mkdtempSync(path.join(os.homedir(), 'Desktop', '.nexus-json-30-'));
    const outPath = path.join(tmpDir, 'deck_30_pl.pptx');
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    const orch = ensureSystemOrchestrator(db);
    try {
      const slides = Array.from({ length: 30 }, (_, i) => {
        if (i === 0) {
          return {
            layout: 'hero',
            title: 'Prezentacja "ChatGPT Dots" — zażółć gęślą jaźń 🚀',
            subtitle: 'Test pełnego pipeline 30 slajdów (ą ć ę ł ń ó ś ź ż)',
            content: 'Ścieżka: C:\\Users\\Asus\\Desktop\\test\\ — nawiasy [1, 2], przecinki.',
          };
        }
        if (i === 29) {
          return {
            layout: 'conclusion',
            title: 'Podsumowanie końcowe (30/30)',
            takeaway: 'Pipeline JSON → normalizacja → walidacja → presentation_create przeszedł bez utraty polskich znaków.',
            bullets: ['Wszystkie 30 slajdów zachowało pełną treść.', 'Brak podwójnej serializacji i brak błędów escapowania.'],
          };
        }
        if (i === 1) {
          return {
            layout: 'cards',
            title: `Slajd ${i + 1}: Zagadnienie "testowe" (ąęćłńóśźż)`,
            cards: [
              { title: `Moduł ${i + 1}.1`, body: `Opis wieloliniowy:\nścieżka C:\\Dane\\sekcja_${i + 1}\\plik.txt, wynik: [ok, ok].` },
              { title: `Moduł ${i + 1}.2 ✨`, body: `Uwagi specjalne: cudzysłowy "A" i 'B', koszt €${10 + i}.` },
            ],
          };
        }
        const cycle = (i - 1) % 6;
        if (cycle === 1) {
          return {
            layout: 'split',
            title: `Slajd ${i + 1}: Podział "testowy" (ąęćłńóśźż)`,
            leftTitle: `Moduł ${i + 1}.1`,
            leftBullets: [`Ścieżka C:\\Dane\\sekcja_${i + 1}\\plik.txt, wynik: [ok].`],
            rightTitle: `Moduł ${i + 1}.2`,
            rightBullets: [`Cudzysłowy "A" i 'B', koszt €${10 + i}.`],
          };
        }
        if (cycle === 2) {
          return {
            layout: 'comparison',
            title: `Slajd ${i + 1}: Porównanie wariantów`,
            columns: [
              { heading: `Wariant ${i + 1}A`, points: [`Opis podstawowy dla sekcji ${i + 1}.`] },
              { heading: `Wariant ${i + 1}B`, points: [`Rozszerzony opis dla sekcji ${i + 1}.`], highlight: true },
            ],
          };
        }
        if (cycle === 3) {
          return {
            layout: 'timeline',
            title: `Slajd ${i + 1}: Harmonogram prac`,
            steps: [
              { phase: 'ETAP 1', title: `Analiza ${i + 1}`, detail: 'Walidacja wymagań i danych.' },
              { phase: 'ETAP 2', title: `Realizacja ${i + 1}`, detail: 'Wdrożenie i testy jakości.' },
            ],
          };
        }
        if (cycle === 4) {
          return {
            layout: 'process_diagram',
            title: `Slajd ${i + 1}: Przepływ przetwarzania`,
            steps: [
              { phase: 'KROK 1', title: 'Wejście', detail: 'Odczyt danych źródłowych.' },
              { phase: 'KROK 2', title: 'Walidacja', detail: 'Kontrola schematu i znaków PL.' },
              { phase: 'KROK 3', title: 'Wynik', detail: 'Zapis pliku wyjściowego.' },
            ],
          };
        }
        if (cycle === 5) {
          return {
            layout: 'statistics',
            title: `Slajd ${i + 1}: Kluczowe wskaźniki`,
            stats: [
              { value: `${i + 1}`, label: 'Numer slajdu', detail: 'Spójna numeracja.' },
              { value: '100%', label: 'Zgodność UTF-8', detail: 'Polskie znaki zachowane.' },
            ],
          };
        }
        return {
          layout: 'cards',
          title: `Slajd ${i + 1}: Zagadnienie "testowe" (ąęćłńóśźż)`,
          cards: [
            { title: `Moduł ${i + 1}.1`, body: `Opis wieloliniowy:\nścieżka C:\\Dane\\sekcja_${i + 1}\\plik.txt, wynik: [ok, ok].` },
            { title: `Moduł ${i + 1}.2 ✨`, body: `Uwagi specjalne: cudzysłowy "A" i 'B', koszt €${10 + i}.` },
          ],
        };
      });

      const rawPayload = {
        outputPath: outPath,
        applyEffects: true,
        spec: {
          title: 'Test 30 slajdów PL',
          theme: 'tech_slate',
          plan: {
            topic: 'ChatGPT Dots',
            coreThesis: 'Pełny test serializacji 30 slajdów z polskimi znakami i znakami specjalnymi.',
            language: 'pl',
          },
          slides,
        },
      };

      const parsed = safeParseToolArgs(JSON.stringify(rawPayload));
      expect(parsed.args).not.toBeNull();
      const normalized = normalizePresentationArgs(parsed.args!);
      const validation = validateToolArgs(createSchema, normalized.args);
      expect(validation.valid).toBe(true);

      const execRes = await computerUseService.executeTool({
        agent: orch,
        toolName: 'presentation_create',
        args: normalized.args,
        taskId: 'test-json-30-pl',
        userApproved: true,
      });
      expect(execRes.error).toBeUndefined();
      expect(execRes.ok).toBe(true);
      const verify = verifyPptxFile(outPath);
      expect(verify.reason).toMatch(/^Valid PPTX/);
      expect(verify.valid).toBe(true);
      expect(verify.slideCount).toBe(30);
      expect(verify.extractedText.toLowerCase()).toContain('zażółć gęślą jaźń');
      expect(verify.extractedText.toLowerCase()).toContain('moduł 2');
    } finally {
      db.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('respects idempotency and Emergency Stop during INVALID_TOOL_ARGUMENTS recovery', async () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    ensureSystemOrchestrator(db);
    const taskRepo = new SqliteTaskRepository(db);
    const { SqliteAgentRepository } = await import('../../shared/database/repositories/sqliteAgentRepo.ts');
    new SqliteAgentRepository(db).create({
      id: 'bot-pres-1',
      name: 'PresBot',
      description: 'Presentation specialist',
      category: 'Design',
      icon: 'star',
      color: 'azure',
      avatarColor: '#22d3ee',
      instructions: 'Create presentations.',
      role: 'specialist',
      status: 'Ready',
      capabilities: ['presentation'],
      tools: ['presentation'],
      permissions: { readMemory: true },
      aiConfig: { mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 2048 } },
    });
    const { childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Create 30-slide deck',
      steps: [{ key: 's1', prompt: 'Build deck', agentId: 'bot-pres-1', requiredCapabilities: ['presentation'] }],
    });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leased.task.id, leased.run.id, 'INVALID_TOOL_ARGUMENTS: bad JSON at pos 6645', false, 0);

    const rec1 = recoverFailedChildTask(db, childTasks[0].id);
    const rec2 = recoverFailedChildTask(db, childTasks[0].id);
    expect(rec1).not.toBeNull();
    expect(rec2).toBeNull();

    killSwitch.activate('stop during json recovery');
    const leasedRec = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leasedRec.task.id, leasedRec.run.id, 'INVALID_TOOL_ARGUMENTS: still bad', false, 0);
    expect(recoverFailedChildTask(db, leasedRec.task.id)).toBeNull();
    killSwitch.release();
    db.close();
  });
});
