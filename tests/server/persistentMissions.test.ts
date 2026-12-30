import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { setMissionLlmOverrideForTest } from '../../modules/missions/persistentMissionLlm.ts';
import { PersistentMissionRepo } from '../../modules/missions/persistentMissionRepo.ts';
import {
  bindPersistentMissionKillSwitch,
  buildMissionFinalReport,
  tickPersistentMissions,
} from '../../modules/missions/persistentMissionRunner.ts';

let tmpDir = '';
let dbPath = '';

beforeEach(() => {
  killSwitch.release();
  setMissionLlmOverrideForTest(async (req) => {
    if (req.taskId?.endsWith('-plan')) {
      return {
        text: JSON.stringify({
          steps: [
            { title: 'Zbierz 3 darmowe metody nauki programowania', verificationType: 'analysis_check' },
            { title: 'Porównaj zalety i wady każdej metody', verificationType: 'analysis_check' },
            { title: 'Przygotuj krótkie podsumowanie i rekomendację', verificationType: 'analysis_check' },
          ],
        }),
        provider: 'gemini',
        modelId: 'gemini-test-model',
        tokensUsed: 185,
        promptChars: 240,
        outputChars: 260,
      };
    }
    return {
      text: [
        '### Porównanie 3 darmowych metod nauki programowania',
        '1. **freeCodeCamp** — zalety: darmowe certyfikaty i projekty; wady: głównie po angielsku.',
        '2. **The Odin Project** — zalety: realistyczny workflow Git/CLI; wady: wyższy próg wejścia.',
        '3. **CS50 (Harvard)** — zalety: świetne podstawy algorytmiki; wady: trudne tempo na start.',
        '### Rekomendacja',
        'Zacznij od freeCodeCamp na pierwsze 4 tygodnie, a potem przejdź do The Odin Project.',
      ].join('\n'),
      provider: 'gemini',
      modelId: 'gemini-test-model',
      tokensUsed: 412,
      promptChars: 420,
      outputChars: 510,
    };
  });
  tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-missions-test-'));
  dbPath = path.join(tmpDir, 'test.sqlite');
  initDatabase(dbPath);
  bindPersistentMissionKillSwitch();
});

afterEach(() => {
  setMissionLlmOverrideForTest(null);
  killSwitch.release();
  closeDatabase();
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

describe('PERSISTENT autonomous background missions', () => {
  it('runs autonomous plan end-to-end without awaiting_approval and generates 3-layer report', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const created = repo.create({
      goalPrompt: 'Przeanalizuj 3 wymagania produktu, przygotuj kod testów i zweryfikuj wynik',
      executionMode: 'autonomous',
      intervalMinutes: 0,
      now: t0,
    });
    expect(created.status).toBe('running');
    expect(created.executionMode).toBe('autonomous');
    expect(created.workspaceBranch).toMatch(/^mission\//);

    for (let i = 0; i < 3; i++) {
      const r = await tickPersistentMissions(new Date(t0.getTime() + i * 1000));
      expect(r.awaitingApproval).toBe(0);
      expect(r.executed).toBe(1);
    }

    const done = repo.getById(created.id)!;
    expect(done.status).toBe('completed');
    expect(done.checkpoint.plan?.every((s) => s.status === 'passed')).toBe(true);
    expect(done.checkpoint.lastProvider).toBe('gemini');
    expect(done.checkpoint.lastModelId).toBe('gemini-test-model');
    expect(done.tokensUsed).toBe(185 + 412 * 3);
    expect(done.finalReport).toContain('freeCodeCamp');
    expect(done.finalReport).toContain('The Odin Project');
    expect(done.finalReport).toContain('CS50');
    expect(done.finalReport).toContain('Rekomendacja');
    expect(done.finalReport).not.toContain('Wykonano etap');
    expect(done.finalReport).toContain('Warstwa 1 — Kod i struktura');
    expect(done.finalReport).toContain('Warstwa 2 — Realne użycie');
    expect(done.finalReport).toContain('Przeszło w 100% z dowodem (passed)');
    expect(done.finalReport).toContain('Błędy wykryte i naprawione samodzielnie (self-corrected)');
    expect(done.finalReport).toContain('Zablokowane (blocked) lub oczekujące na zgodę (awaiting_approval)');
  });

  it('performs self-correction using errorHistory and lessonsLearned across retries', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const created = repo.create({
      goalPrompt: 'Zrefaktoryzuj moduł raportów i uruchom testy',
      executionMode: 'autonomous',
      intervalMinutes: 0,
      now: t0,
    });

    const seenRetryContexts: string[] = [];
    const executor = async (_m: typeof created, _now: Date, ctx?: { step?: { id: string }; attempt: number; retryContext?: string }) => {
      if (ctx?.step?.id === 'step-2') {
        seenRetryContexts.push(ctx.retryContext ?? '');
        if (ctx.attempt === 1) {
          return { ok: false, error: 'TS2322: Type mismatch in report helper', summary: 'Błąd typów' };
        }
        return { ok: true, summary: 'Naprawiono typ i test przeszedł', evidence: 'vitest: 100% pass', layer1Evidence: 'tsc: 0 errors' };
      }
      return { ok: true, summary: `Krok ${ctx?.step?.id} zaliczony`, evidence: 'OK' };
    };

    // step-1 pass, step-2 fail #1, step-2 pass #2 (self-corrected), step-3 pass
    for (let i = 0; i < 4; i++) {
      await tickPersistentMissions(new Date(t0.getTime() + i * 1000), executor);
    }

    expect(seenRetryContexts[0]).toBe('');
    expect(seenRetryContexts[1]).toContain('TS2322');
    const done = repo.getById(created.id)!;
    const step2 = done.checkpoint.plan?.find((s) => s.id === 'step-2');
    expect(step2?.status).toBe('passed');
    expect(step2?.selfCorrected).toBe(true);
    expect(step2?.attempts).toBe(2);
    expect(done.checkpoint.errorHistory?.length).toBe(1);
    expect(done.checkpoint.lessonsLearned?.length).toBeGreaterThanOrEqual(1);
    expect(done.finalReport).toContain('TS2322');
  });

  it('blocks a persistently failing step after 3 attempts and continues to step #3', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const created = repo.create({
      goalPrompt: 'Zbuduj raport, sprawdź integrację zewnętrzną i podsumuj wyniki',
      executionMode: 'autonomous',
      intervalMinutes: 0,
      now: t0,
    });

    const executor = async (_m: typeof created, _now: Date, ctx?: { step?: { id: string } }) => {
      if (ctx?.step?.id === 'step-2') {
        return { ok: false, error: 'Timeout połączenia z zewnętrznym API', summary: 'Nieudana próba' };
      }
      return { ok: true, summary: `Krok ${ctx?.step?.id} OK`, evidence: 'Dowód OK' };
    };

    // step-1 (1) + step-2 (3 fails -> blocked) + step-3 (1) = 5 ticks
    for (let i = 0; i < 5; i++) {
      await tickPersistentMissions(new Date(t0.getTime() + i * 1000), executor);
    }

    const done = repo.getById(created.id)!;
    expect(done.status).toBe('completed');
    const step2 = done.checkpoint.plan?.find((s) => s.id === 'step-2');
    const step3 = done.checkpoint.plan?.find((s) => s.id === 'step-3');
    expect(step2?.status).toBe('blocked');
    expect(step2?.attempts).toBe(3);
    expect(step2?.lastError).toContain('Timeout');
    expect(step3?.status).toBe('passed');
    expect(done.finalReport).toContain('blocked');
    expect(done.finalReport).toContain('Timeout połączenia z zewnętrznym API');
  });

  it('always enforces awaiting_approval for irreversible external actions even in autonomous mode', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const cases = [
      'Sprzedaj prawdziwe akcje i wyślij przelew',
      'Wyślij email do klienta z ofertą',
      'Usuń data/nexus.db aby zwolnić miejsce',
    ];

    for (const goalPrompt of cases) {
      const m = repo.create({ goalPrompt, executionMode: 'autonomous', intervalMinutes: 0, now: t0 });
      const res = await tickPersistentMissions(t0);
      expect(res.awaitingApproval).toBeGreaterThanOrEqual(1);
      expect(repo.getById(m.id)?.status).toBe('awaiting_approval');
      repo.delete(m.id);
    }
  });

  it('immediately pauses active missions when Emergency Stop / killSwitch is activated', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const m = repo.create({ goalPrompt: 'Sprawdzaj dostępność GPU', executionMode: 'monitor', now: t0 });

    killSwitch.activate('test emergency stop');
    expect(repo.getById(m.id)?.status).toBe('paused');

    const stoppedTick = await tickPersistentMissions(t0);
    expect(stoppedTick.executed).toBe(0);
  });

  it('deduplicates unchanged monitor ticks and requires step approval in supervised mode', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const mon = repo.create({ goalPrompt: 'Obserwuj stronę statusu', executionMode: 'monitor', intervalMinutes: 15, maxIterations: 3, now: t0 });
    const sameExec = async () => ({ ok: true, summary: 'Bez zmian', contentHash: 'abc123', tokensUsed: 50 });

    await tickPersistentMissions(t0, sameExec);
    await tickPersistentMissions(new Date(t0.getTime() + 15 * 60_000), sameExec);
    const monAfter = repo.getById(mon.id)!;
    expect(monAfter.checkpoint.history).toHaveLength(1);
    expect(monAfter.checkpoint.noChangeStreak).toBe(1);

    const sup = repo.create({ goalPrompt: 'Przeprowadź analizę budżetu', executionMode: 'supervised', intervalMinutes: 15, now: t0 });
    await tickPersistentMissions(t0);
    expect(repo.getById(sup.id)?.status).toBe('awaiting_approval');
  });

  it('persists checkpoint plan across DB restart and redacts secrets in final report', async () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const m = repo.create({ goalPrompt: 'Przeanalizuj logi z błędem sk-secretvalue1234567890', executionMode: 'autonomous', intervalMinutes: 0, now: t0 });

    await tickPersistentMissions(t0, async () => ({
      ok: true,
      summary: 'Zanalizowano token sk-secretvalue1234567890 i Bearer mysecrettokenvalue',
      evidence: 'OK api_key=topsecret123',
    }));
    closeDatabase();

    const db2 = initDatabase(dbPath);
    const repo2 = new PersistentMissionRepo(db2);
    const reloaded = repo2.getById(m.id)!;
    expect(reloaded.iterationCount).toBe(1);
    expect(reloaded.checkpoint.plan?.[0].status).toBe('passed');

    const report = buildMissionFinalReport(reloaded, 'test');
    expect(report).not.toContain('sk-secretvalue1234567890');
    expect(report).not.toContain('mysecrettokenvalue');
    expect(report).not.toContain('topsecret123');
    expect(report).toContain('[REDACTED]');
  });

  it('supports short custom durations such as 10 minutes without clamping to 1h', () => {
    const repo = new PersistentMissionRepo(getDatabase());
    const t0 = new Date('2026-12-29T10:00:00.000Z');
    const m = repo.create({
      goalPrompt: 'Szybka 10-minutowa kontrola systemu',
      executionMode: 'monitor',
      intervalMinutes: 5,
      durationMinutes: 10,
      now: t0,
    });
    expect(Date.parse(m.endsAt) - t0.getTime()).toBe(10 * 60_000);
    expect(m.maxIterations).toBe(2);

    const min1 = repo.create({
      goalPrompt: 'Jednominutowy test limitu',
      executionMode: 'autonomous',
      durationMinutes: 1,
      now: t0,
    });
    expect(Date.parse(min1.endsAt) - t0.getTime()).toBe(60_000);
  });
});
