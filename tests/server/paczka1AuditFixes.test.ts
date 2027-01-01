import { describe, expect, it, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { ensureSystemOrchestrator } from '../../modules/orchestrator/systemOrchestrator.ts';
import { GEMINI_TOOLS } from '../../modules/integrations/gemini/geminiTools.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL, isAllowedGeminiModel } from '../../shared/providers/deprecatedModels.ts';
import { handleIntegrationsStatusRoutes } from '../../apps/backend/routes/integrationsStatusRoutes.ts';
import { buildArtifactPptxArgs } from '../../modules/artifacts/artifactPptxSpec.ts';
import { resolveArtifactLayout } from '../../modules/artifacts/artifactThemes.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';

describe('Paczka 1 audit fixes', () => {
  const prevMode = process.env.NEXUS_RUNTIME_MODE;

  afterEach(() => {
    if (prevMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = prevMode;
  });

  it('seeds system orchestrator with DEFAULT_ACTIVE_GEMINI_MODEL (allowed Gemini 4 model)', () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    const orch = ensureSystemOrchestrator(db);
    expect(orch.aiConfig.primary?.modelId).toBe(DEFAULT_ACTIVE_GEMINI_MODEL);
    expect(isAllowedGeminiModel(orch.aiConfig.primary?.modelId)).toBe(true);
    db.close();
  });

  it('uses DEFAULT_ACTIVE_GEMINI_MODEL in GEMINI_TOOLS description and avoids deprecated refs in active modules', () => {
    const analyzeTool = GEMINI_TOOLS.find((t) => t.name === 'gemini_analyze_files');
    const modelProp = (analyzeTool?.inputSchema.properties as Record<string, { description?: string }>).modelId;
    expect(modelProp.description).toContain(DEFAULT_ACTIVE_GEMINI_MODEL);
    expect(modelProp.description).not.toMatch(/gemini-2\.5|gemini-3\.8-flash/);

    for (const rel of [
      'modules/orchestrator/systemOrchestrator.ts',
      'modules/learning/learningStudyGuideService.ts',
      'modules/integrations/gemini/geminiService.ts',
      'modules/integrations/gemini/geminiTools.ts',
    ]) {
      const content = readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(/gemini-2\.5-flash|gemini-3\.8-flash/);
    }
  });

  it('returns unavailable_in_cloud without local paths for /api/mcp/status and /api/integrations/media-status in cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    for (const route of ['/api/mcp/status', '/api/integrations/media-status']) {
      let capturedStatus = 0;
      let capturedPayload: unknown = null;
      const handled = await handleIntegrationsStatusRoutes(
        'GET',
        route,
        {} as IncomingMessage,
        {} as ServerResponse,
        async () => ({}),
        (_res, status, payload) => {
          capturedStatus = status;
          capturedPayload = payload;
        },
      );
      expect(handled).toBe(true);
      expect(capturedStatus).toBe(200);
      expect(capturedPayload).toEqual(
        expect.objectContaining({
          ok: false,
          status: 'unavailable_in_cloud',
          feature: 'mcp_local_servers',
        }),
      );
      const json = JSON.stringify(capturedPayload);
      expect(json).not.toMatch(/notebooklm-mcp\.exe|mcp_server\.py|C:\\\\|D:\\\\/i);
    }
  });

  it('builds schema-valid presentation_create args for PPTX artifact generation', () => {
    const tool = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!;
    const args = buildArtifactPptxArgs({
      outputPath: 'D:/FullStackRoad/NexusBot/data/test.pptx',
      title: 'Raport Q4',
      spec: {
        format: 'pptx',
        title: 'Raport Q4',
        topic: 'Wyniki sprzedaży',
        subtitle: 'Podsumowanie roku',
        language: 'pl',
        targetPages: 4,
        sources: [{ title: 'Raport źródłowy', url: 'https://example.com/raport' }],
        sections: [
          { heading: 'Przegląd rynku', bullets: ['Wzrost +18%', 'Nowe segmenty'] },
          { heading: 'Rekomendacje', bullets: ['Skalowanie sprzedaży', 'Automatyzacja'] },
        ],
      },
      layout: resolveArtifactLayout('pptx', 'executive_navy'),
      includeSources: true,
      includeFooter: true,
      footerText: 'NEXUS Report',
    });
    const validation = validateToolArgs(tool, args as Record<string, unknown>);
    expect(validation.errors).toEqual([]);
    expect(args.spec.plan.topic).toBe('Wyniki sprzedaży');
    expect(args.spec.plan.slideOutline).toHaveLength(4);
    expect(args.spec.slides).toHaveLength(4);
    expect('language' in args.spec).toBe(false);
    expect('footerText' in args.spec).toBe(false);
    const middleSlide = args.spec.slides[1] as { cards?: Array<{ title: string; body: string }> };
    expect(middleSlide.cards?.length).toBeGreaterThan(0);
    for (const card of middleSlide.cards ?? []) {
      expect(card.title).not.toMatch(/^(Punkt \d+|Kluczowa teza)$/i);
    }
  });
});
