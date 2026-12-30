import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildArtifactModelChain } from '../../modules/artifacts/artifactModelChain.ts';
import { PREFERRED_GROQ_MODELS } from '../../shared/providers/groq.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';

describe('E2E audit P0/P1 regressions', () => {
  it('artifact generator respects selected chat model and builds full fallback chain', () => {
    const chain = buildArtifactModelChain('groq', 'openai/gpt-oss-120b');
    expect(chain.primary).toEqual({ provider: 'groq', modelId: 'openai/gpt-oss-120b' });
    const providers = chain.fallbacks.map((f) => f.provider);
    expect(providers).toContain('openrouter');
    expect(providers).toContain('gemini');
    expect(providers).toContain('antigravity');
    expect(providers).toContain('ollama');

    const inferred = buildArtifactModelChain(undefined, 'openai/gpt-oss-20b');
    expect(inferred.primary).toEqual({ provider: 'groq', modelId: 'openai/gpt-oss-20b' });
  });

  it('Groq preferred model list does not reference deprecated llama-3.3-70b-versatile', () => {
    expect(PREFERRED_GROQ_MODELS).not.toContain('llama-3.3-70b-versatile');
    expect(PREFERRED_GROQ_MODELS).toContain('openai/gpt-oss-120b');
  });

  it('long summarization prompt is not misclassified as Document Tool', () => {
    const longNotes = `${'Notatka z projektu dokumentacji systemu. '.repeat(220)}Ostatnie zdanie: sukces migracji.`;
    const plan = planToolRouting({ text: `${longNotes}\nStreść ostatnie zdanie.` });
    expect(plan.selectedToolIds).not.toContain('document');
  });

  it('presentation planner synthesizes missing image_text rightTitle/bullets instead of failing', () => {
    const res = validatePresentationSpec({
      title: '',
      theme: 'executive_navy',
      plan: { topic: 'AI w medycynie', coreThesis: 'AI przyspiesza diagnostykę obrazową.' },
      slides: [
        { layout: 'hero', title: 'AI w medycynie', subtitle: 'Nowa era diagnostyki' },
        { layout: 'image_text', title: 'Diagnostyka obrazowa', subtitle: 'Wyższa dokładność MRI i CT', imageCaption: 'Wizualizacja sieci' },
      ],
    });
    expect(res.sanitizedSpec.title).toBe('AI w medycynie');
    expect(res.sanitizedSpec.slides[1].rightTitle).toBeTruthy();
    expect((res.sanitizedSpec.slides[1].bullets?.length ?? 0)).toBeGreaterThan(0);
  });

  it('WorkflowsPanel reuses existing workflow ID for PUT and NodeResultPill avoids [object Object]', () => {
    const wfPanel = readFileSync(path.resolve('apps/frontend/src/components/workflows/WorkflowsPanel.tsx'), 'utf8');
    expect(wfPanel).toContain('updateWorkflow(existingMatch');
    const pill = readFileSync(path.resolve('apps/frontend/src/components/workflows/WorkflowNodeResultPill.tsx'), 'utf8');
    expect(pill).toContain('JSON.stringify');
    const vault = readFileSync(path.resolve('apps/frontend/src/components/media/MediaVaultPanel.tsx'), 'utf8');
    expect(vault).toContain('skippedPinnedIds');
    expect(vault).toContain('przypiętych plików');
  });
});
