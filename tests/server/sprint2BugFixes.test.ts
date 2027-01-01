import { describe, expect, it, vi } from 'vitest';
import { buildArtifactPptxArgs } from '../../modules/artifacts/artifactPptxSpec.ts';
import { renderArtifactHtml } from '../../modules/artifacts/artifactHtmlMdRenderer.ts';
import { verifyInteractiveHtml } from '../../modules/artifacts/htmlQualityGate.ts';
import { resolveArtifactLayout } from '../../modules/artifacts/artifactThemes.ts';
import { ComputerToolTagStreamFilter } from '../../modules/computer-use/computerUseToolCalls.ts';
import { cleanJsonCandidate } from '../../modules/computer-use/toolArgsParser.ts';
import { isQuizAnswerCorrect } from '../../modules/learning/learningRepo.ts';
import { WEB_NEED_RE } from '../../modules/missions/persistentMissionExecutor.ts';
import { resolveContextWindow } from '../../modules/chat/contextCompaction.ts';
import { runDevSupervisorJob } from '../../modules/dev-supervisor/devSupervisorService.ts';
import { buildDefaultChatKey, createNewThreadChatKey } from '../../apps/frontend/src/utils/chatKey.ts';
import { sortGeminiModels } from '../../apps/frontend/src/utils/modelGrouping.ts';
import type { SelectableModel } from '../../apps/frontend/src/services/models.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { PersistentMissionRepo } from '../../modules/missions/persistentMissionRepo.ts';
import { runMissionSingleTick } from '../../modules/missions/persistentMissionRunner.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';

describe('Sprint 2 P1 Bug Fixes', () => {
  it('artifactPptxSpec maps sec.text (heading/paragraph) and sec.items (bullets) into slides', () => {
    const layout = resolveArtifactLayout('Strategia AI', 'executive_navy');
    const args = buildArtifactPptxArgs({
      outputPath: 'out.pptx',
      layout,
      title: 'Strategia AI',
      includeSources: false,
      includeFooter: false,
      footerText: '',
      spec: {
        topic: 'Strategia AI',
        format: 'pptx',
        title: 'Strategia AI',
        targetPages: 4,
        sections: [
          { type: 'heading', text: 'Wdrożenie 2027' },
          { type: 'bullets', items: ['Automatyzacja wsparcia', 'Redukcja kosztów o 30%'] },
          { type: 'heading', text: 'Architektura chmurowa' },
          { type: 'paragraph', text: 'Hybrid edge-cloud z niskim opóźnieniem.' },
        ],
      },
    });
    expect(args.spec.slides[1].title).toBe('Wdrożenie 2027');
    expect((args.spec.slides[1] as { cards?: Array<{ body: string }> }).cards?.[0]?.body).toContain('Automatyzacja wsparcia');
    expect(args.spec.slides[2].title).toBe('Architektura chmurowa');
  });

  it('renderArtifactHtml preserves interactiveHtml and passes verifyInteractiveHtml', () => {
    const layout = resolveArtifactLayout('Kalkulator ROI', 'tech_slate');
    const interactive = '<!DOCTYPE html><html lang="pl"><body><main><h1>Kalkulator ROI</h1><input id="x" type="number" value="10" /><button id="calcBtn" type="button">Oblicz wynik ROI</button><div id="out">20</div></main><script>document.getElementById("calcBtn").addEventListener("click", function () { const v = Number(document.getElementById("x").value || 0); document.getElementById("out").textContent = String(v * 2); });</script></body></html>';
    const html = renderArtifactHtml(
      { topic: 'Kalkulator ROI', format: 'html', title: 'Kalkulator ROI', interactiveHtml: interactive },
      layout,
    );
    expect(html).toContain('id="x"');
    const report = verifyInteractiveHtml(html, 'Kalkulator ROI');
    expect(report.ok).toBe(true);
  });

  it('ComputerToolTagStreamFilter.push preserves whitespace-only chunks " " and "\\n"', () => {
    const filter = new ComputerToolTagStreamFilter();
    expect(filter.push('Hello')).toBe('Hello');
    expect(filter.push(' ')).toBe(' ');
    expect(filter.push('**world**')).toBe('**world**');
    expect(filter.push('\n')).toBe('\n');
    expect(filter.push('\n')).toBe('\n');
  });

  it('cleanJsonCandidate does not mangle Polish typographic quotes „ ” “', () => {
    const raw = '```json\n{"text": "Raport „NEXUS” gotowy"}\n```';
    const cleaned = cleanJsonCandidate(raw);
    expect(cleaned).toContain('„NEXUS”');
    expect(JSON.parse(cleaned)).toEqual({ text: 'Raport „NEXUS” gotowy' });
  });

  it('isQuizAnswerCorrect handles multiple-choice answers regardless of order', () => {
    const q = { type: 'multiple' as const, correctAnswer: ['A', 'B'] };
    expect(isQuizAnswerCorrect(q, ['B', 'A'])).toBe(true);
    expect(isQuizAnswerCorrect(q, ['A', 'C'])).toBe(false);
    expect(isQuizAnswerCorrect(q, 'A, B')).toBe(false);
  });

  it('WEB_NEED_RE matches 2027, 2028 and Polish diacritics (dziś, cenę, źródło)', () => {
    expect(WEB_NEED_RE.test('Jaki jest plan na 2027?')).toBe(true);
    expect(WEB_NEED_RE.test('Prognoza 2028')).toBe(true);
    expect(WEB_NEED_RE.test('Co się dziś wydarzyło?')).toBe(true);
    expect(WEB_NEED_RE.test('Podaj cenę akcji')).toBe(true);
    expect(WEB_NEED_RE.test('Sprawdź źródło danych')).toBe(true);
  });

  it('persistentMissionRunner per-mission mutex prevents concurrent duplicate ticks', async () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const agentId = agentRepo.list()[0]?.id ?? agentRepo.create({ name: 'Mutex Test Bot' }).id;
    const repo = new PersistentMissionRepo(db);
    const created = repo.create({
      agentId,
      title: 'Mutex Test Mission',
      goalPrompt: 'Verify single-flight execution',
      intervalMinutes: 10,
      maxIterations: 5,
      tokenBudget: 10000,
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    let concurrent = 0;
    let maxConcurrent = 0;
    const executor = vi.fn(async () => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 40));
      concurrent -= 1;
      return { summary: 'ok', tokensUsed: 10 };
    });
    try {
      await Promise.all([
        runMissionSingleTick(created.id, new Date(), executor),
        runMissionSingleTick(created.id, new Date(), executor),
      ]);
      expect(maxConcurrent).toBe(1);
      expect(executor).toHaveBeenCalledTimes(1);
    } finally {
      db.prepare('DELETE FROM persistent_missions WHERE id = ?').run(created.id);
    }
  });

  it('chatKey stays stable independent of modelId and createNewThreadChatKey omits modelId', () => {
    expect(buildDefaultChatKey('bot-1')).toBe('bot-1::default');
    const threadKey = createNewThreadChatKey('bot-1');
    expect(threadKey.startsWith('bot-1::t-')).toBe(true);
    expect(threadKey).not.toContain('gemini');
  });

  it('sortGeminiModels ranks gemini-helium and gemini-4-* above legacy gemini-3/2.5/2.0', () => {
    const models: SelectableModel[] = [
      { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', provider: 'google-gemini', providerId: 'gemini' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', provider: 'google-gemini', providerId: 'gemini' },
      { id: 'gemini-3-pro', name: 'Gemini 3 Pro', provider: 'google-gemini', providerId: 'gemini' },
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'google-gemini', providerId: 'gemini' },
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'google-gemini', providerId: 'gemini' },
      { id: 'gemini-helium', name: 'Gemini Helium', provider: 'google-gemini', providerId: 'gemini' },
    ];
    const sorted = sortGeminiModels(models).map((m) => m.id);
    expect(sorted[0]).toBe('gemini-helium');
    expect(sorted[1]).toBe('gemini-4-neon');
    expect(sorted[2]).toBe('gemini-4-hydrogen');
    expect(sorted.indexOf('gemini-4-hydrogen')).toBeLessThan(sorted.indexOf('gemini-3-pro'));
    expect(sorted.indexOf('gemini-3-pro')).toBeLessThan(sorted.indexOf('gemini-2.5-pro'));
  });

  it('resolveContextWindow caps openai/gpt-oss-20b at 6500 for Groq TPM limits', () => {
    expect(resolveContextWindow('openai/gpt-oss-20b')).toBe(6_500);
  });

  it('runDevSupervisorJob returns honest failure instead of fake ready_for_review', async () => {
    const res = await runDevSupervisorJob(
      { repoDir: process.cwd(), taskPrompt: 'Test', branchSlug: 'honest-check', cli: 'agy' },
      { approvedDirs: [process.cwd()] },
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe('failed');
    expect(res.error).toContain('501');
  });
});
