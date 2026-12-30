import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  contrastRatio,
  isPresentationRequest,
  validatePresentationSpec,
} from '../../modules/presentations/presentationPlanner.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';
import { verifyPptxFile } from '../../modules/tasks/taskVerifier.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-pres-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('Presentation Design Engine planner & guardrails', () => {
  it('detects Polish and English presentation requests', async () => {
    expect(isPresentationRequest('Zrób profesjonalną prezentację o AI')).toBe(true);
    expect(isPresentationRequest('Utwórz 5 slajdów w PowerPoint')).toBe(true);
    expect(isPresentationRequest('Create a pitch deck about Q4 revenue')).toBe(true);
    expect(isPresentationRequest('Napisz skrypt w Pythonie do sortowania listy')).toBe(false);
  });

  it('rejects insufficient layout diversity when >= 4 slides use < 3 layouts', async () => {
    const spec: PresentationSpec = {
      title: 'Test Deck',
      plan: { topic: 'Test', coreThesis: 'Diversity required' },
      slides: [
        { layout: 'split', title: 'S1' },
        { layout: 'split', title: 'S2' },
        { layout: 'split', title: 'S3' },
        { layout: 'split', title: 'S4' },
      ],
    };
    const res = validatePresentationSpec(spec);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => /layout diversity/i.test(e))).toBe(true);
  });

  it('strips author metadata unless explicitAuthorRequested is true', async () => {
    const spec: PresentationSpec = {
      title: 'Privacy Test',
      author: 'Jan Kowalski',
      plan: { topic: 'Privacy', coreThesis: 'No PII leak' },
      slides: [
        { layout: 'hero', title: 'Hello' },
        { layout: 'statistics', title: 'KPIs', stats: [{ value: '99%', label: 'Uptime' }] },
        { layout: 'conclusion', title: 'Done', bullets: ['Complete the review'] },
      ],
    };
    const res = validatePresentationSpec(spec);
    expect(res.valid).toBe(true);
    expect(res.sanitizedSpec.author).toBeUndefined();
    expect(res.warnings.some((w) => /author/i.test(w))).toBe(true);
  });

  it('flags low contrast custom palettes', async () => {
    expect(contrastRatio('#0F172A', '#F8FAFC')!).toBeGreaterThan(15);
    const res = validatePresentationSpec({
      title: 'Bad Contrast',
      plan: { topic: 'A11y', coreThesis: 'Check contrast' },
      customPalette: { bg: '#FFFFFF', textPrimary: '#EEEEEE' },
      slides: [{ layout: 'hero', title: 'Hi' }],
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => /contrast/i.test(e))).toBe(true);
  });

  it('requires complete comparison columns and rejects placeholder headings', async () => {
    const res = validatePresentationSpec({
      title: 'Decision', plan: { topic: 'Decision', coreThesis: 'Choose by evidence.' },
      slides: [
        { layout: 'hero', title: 'Decision brief', subtitle: 'Evidence-led choice', badges: ['Decision'] },
        { layout: 'comparison', title: 'Options', columns: [
          { heading: 'Column 1', points: [] }, { heading: 'Managed rollout', points: ['Known trade-offs'] },
        ] },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/columns\[0\]\.heading/);
    expect(res.errors.join(' ')).toMatch(/column 1 requires at least one point/);
  });

  it('accepts a fully populated two-slide hero and comparison specification', async () => {
    const res = validatePresentationSpec({
      title: 'Rollout choice', plan: { topic: 'Rollout', audience: 'Leads', coreThesis: 'Pilot first, then expand.' },
      slides: [
        { layout: 'hero', title: 'A controlled rollout', subtitle: 'Pilot first, then expand.', badges: ['Evidence before scale'] },
        { layout: 'comparison', title: 'Two rollout paths', columns: [
          { heading: 'Big-bang launch', points: ['Fast broad exposure', 'Harder to isolate failures'] },
          { heading: 'Phased pilot', subtitle: 'Recommended', points: ['Learn with a small cohort', 'Expand after measured results'], highlight: true },
        ] },
      ],
    });
    expect(res.valid).toBe(true);
  });

  it('does not inject placeholder headings or silently downgrade an incomplete comparison slide', async () => {
    const missingHeadings = validatePresentationSpec({
      title: 'Decision',
      plan: { topic: 'Decision', coreThesis: 'Compare real alternatives.' },
      slides: [
        { layout: 'hero', title: 'Decision overview', subtitle: 'Real data required.' },
        {
          layout: 'comparison',
          title: 'Missing headings',
          columns: [
            { heading: '', points: ['Lower upfront cost'] },
            { heading: '', points: ['Faster rollout'] },
          ],
        },
      ],
    });
    expect(missingHeadings.valid).toBe(false);
    expect(missingHeadings.sanitizedSpec.slides[1]?.layout).toBe('comparison');
    expect(JSON.stringify(missingHeadings.sanitizedSpec.slides[1])).not.toMatch(/Opcja [12]|Aspekt [AB]/i);
    expect(missingHeadings.errors.join(' ')).toMatch(/columns\[0\]\.heading/);
    expect(missingHeadings.errors.join(' ')).toMatch(/columns\[1\]\.heading/);

    const missingSecondCol = validatePresentationSpec({
      title: 'Decision',
      plan: { topic: 'Decision', coreThesis: 'Two columns required.' },
      slides: [
        { layout: 'hero', title: 'Decision overview', subtitle: 'Two columns required.' },
        {
          layout: 'comparison',
          title: 'Only one column',
          columns: [{ heading: 'Solo option', points: ['Point A', 'Point B'] }],
        },
      ],
    });
    expect(missingSecondCol.valid).toBe(false);
    expect(missingSecondCol.sanitizedSpec.slides[1]?.layout).toBe('comparison');
    expect(missingSecondCol.errors.join(' ')).toMatch(/at least 2 columns/i);
  });

  it('repairs comparison columns only from unambiguous explicit source fields and keeps valid conclusion passing', async () => {
    const repaired = validatePresentationSpec({
      title: 'Architecture choice',
      plan: { topic: 'Architecture', coreThesis: 'Explicit data allows safe repair.' },
      slides: [
        { layout: 'hero', title: 'Choice brief', subtitle: 'Compare options' },
        {
          layout: 'comparison',
          title: 'Two architectures',
          leftTitle: 'Monolith',
          leftBullets: ['Single deployable unit', 'Simple local testing'],
          rightTitle: 'Modular services',
          rightBullets: ['Independent scaling', 'Clear fault boundaries'],
        } as unknown as PresentationSpec['slides'][number],
        { layout: 'conclusion', title: 'Next step', bullets: ['Run a measured pilot'] },
      ],
    });
    expect(repaired.valid).toBe(true);
    expect(repaired.sanitizedSpec.slides[1]?.layout).toBe('comparison');
    expect(repaired.sanitizedSpec.slides[1]?.columns).toEqual([
      { heading: 'Monolith', points: ['Single deployable unit', 'Simple local testing'] },
      { heading: 'Modular services', points: ['Independent scaling', 'Clear fault boundaries'] },
    ]);
    expect(repaired.sanitizedSpec.slides[2]?.layout).toBe('conclusion');
  });

  it('fails presentation_create before writing a file when comparison is incomplete', async () => {
    const dir = makeTempDir();
    const outPptx = path.join(dir, 'incomplete-comparison.pptx');
    const res = await executePresentationTool(
      'presentation_create',
      {
        outputPath: outPptx,
        applyEffects: false,
        spec: {
          title: 'Incomplete',
          plan: { topic: 'Comparison', coreThesis: 'Fail loudly on missing content.' },
          slides: [
            { layout: 'comparison', title: 'Broken comparison', columns: [{ heading: 'Only A', points: ['Single point'] }] },
          ],
        },
      },
      [dir],
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/columns.*at least 2 items/i);
    expect(existsSync(outPptx)).toBe(false);
  });
});

describe('Presentation build, inspect, preview & PPTX verification', () => {
  it('rejects plain text disguised as .pptx', async () => {
    const dir = makeTempDir();
    const fake = path.join(dir, 'fake.pptx');
    writeFileSync(fake, 'not a real powerpoint file', 'utf8');
    const check = verifyPptxFile(fake);
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/PK\\x03\\x04|ZIP/i);
  });

  it('content QA detects placeholder text in the actual generated PPTX', async () => {
    const dir = makeTempDir();
    const outPptx = path.join(dir, 'qa-deck.pptx');
    const spec: PresentationSpec = {
      title: 'QA deck', plan: { topic: 'QA', coreThesis: 'Confirm content survives generation.' },
      slides: [
        { layout: 'hero', title: 'Evidence first', subtitle: 'Confirm content survives generation.', badges: ['Content checked'] },
        { layout: 'comparison', title: 'Options', columns: [
          { heading: 'Research path', points: ['Generic placeholder content'] },
          { heading: 'Specific path', points: ['Specific content survives'] },
        ] },
      ],
    };
    const result = await executePresentationTool('presentation_create', { outputPath: outPptx, spec, applyEffects: false }, [dir]);
    expect(result.ok).toBe(true);
    expect(existsSync(outPptx)).toBe(true);
    execFileSync('python', ['-c', "from pptx import Presentation; import sys; p=Presentation(sys.argv[1]); s=p.slides[1]; b=s.shapes.add_textbox(100000,100000,2000000,300000); b.text_frame.text='Lorem ipsum'; p.save(sys.argv[1])", outPptx]);
    const inspected = await executePresentationTool('presentation_inspect', { filePath: outPptx }, [dir]);
    expect(inspected.ok).toBe(false);
    expect(inspected.text).toContain('PLACEHOLDER_TEXT');
  }, 45_000);

  it('does not inspect or render a previous file after the current task create fails', async () => {
    const dir = makeTempDir();
    const outPptx = path.join(dir, 'stale-deck.pptx');
    const valid = { title: 'Fresh deck', plan: { topic: 'QA', coreThesis: 'A fresh artifact is required.' }, slides: [{ layout: 'hero' as const, title: 'Fresh output', subtitle: 'A fresh artifact is required.' }] };
    const created = await executePresentationTool('presentation_create', { outputPath: outPptx, spec: valid, applyEffects: false }, [dir], { taskId: 'stale-task' });
    expect(created.ok).toBe(true);
    expect(existsSync(outPptx)).toBe(true);

    const failed = await executePresentationTool('presentation_create', { outputPath: outPptx, spec: { title: 'Broken', slides: [{ layout: 'hero', title: 'No plan' }] }, applyEffects: false }, [dir], { taskId: 'stale-task' });
    expect(failed.ok).toBe(false);
    expect(existsSync(outPptx)).toBe(true); // old user artifact is preserved

    const inspect = await executePresentationTool('presentation_inspect', { filePath: outPptx }, [dir], { taskId: 'stale-task' });
    const render = await executePresentationTool('presentation_render_previews', { filePath: outPptx }, [dir], { taskId: 'stale-task' });
    expect(inspect.ok).toBe(false);
    expect(inspect.error).toMatch(/No successful presentation_create artifact/);
    expect(render.ok).toBe(false);
    expect(render.error).toMatch(/No successful presentation_create artifact/);
  }, 45_000);

  it('creates, inspects, and renders canonical comparison and split content', async () => {
    const dir = makeTempDir();
    const outPptx = path.join(dir, 'comparison-split.pptx');
    const previews = path.join(dir, 'comparison-split-previews');
    const spec: PresentationSpec = {
      title: 'Release approach', plan: { topic: 'Release approach', audience: 'Project leads', coreThesis: 'A phased pilot controls uncertainty.' },
      slides: [
        { layout: 'comparison', title: 'Choose a release path', columns: [
          { heading: 'Single launch', subtitle: 'One broad release', points: ['Fast access for everyone', 'Issues affect the full audience'] },
          { heading: 'Phased pilot', subtitle: 'Recommended', points: ['Start with a small cohort', 'Expand after reviewing results'], highlight: true },
        ] },
        { layout: 'split', title: 'Why phase the rollout', leftTitle: 'What we learn', leftBullets: ['Find onboarding friction', 'Observe support demand'], rightTitle: 'How we respond', rightBullets: ['Fix issues before expansion', 'Scale only after review'] },
      ], effects: { enabled: false, transition: 'none', entranceAnimations: 'none' },
    };
    const create = await executePresentationTool('presentation_create', { outputPath: outPptx, spec, applyEffects: false }, [dir]);
    expect(create.ok).toBe(true);
    const inspect = await executePresentationTool('presentation_inspect', { filePath: outPptx }, [dir]);
    expect(inspect.ok).toBe(true);
    const preview = await executePresentationTool('presentation_render_previews', { filePath: outPptx, outputDir: previews }, [dir]);
    expect(preview.ok).toBe(true);
    expect(preview.images).toHaveLength(2);
  }, 45_000);

  it('builds a real multi-layout PPTX, passes inspect, verifies OOXML, and renders PNG previews', async () => {
    const dir = makeTempDir();
    const outPptx = path.join(dir, 'sample-deck.pptx');
    const previewDir = path.join(dir, 'previews');

    const spec: PresentationSpec = {
      title: 'NEXUS Platform Overview',
      theme: 'executive_navy',
      author: 'ShouldBeStripped',
      plan: {
        topic: 'NEXUS Automation',
        audience: 'Engineering Leadership',
        coreThesis: 'Unified desktop automation with strict safety and Visual QA.',
      },
      slides: [
        {
          layout: 'hero',
          kicker: 'PRODUCT OVERVIEW',
          title: 'NEXUS Computer Use Engine',
          subtitle: 'Bezpieczna automatyzacja pulpitu z kontrolą cyklu życia i jakości wizualnej.',
          badges: ['Win32 Lifecycle', '12 Layoutów', 'Visual QA'],
        },
        {
          layout: 'statistics',
          kicker: 'KEY METRICS',
          title: 'Kluczowe wskaźniki wydajności',
          stats: [
            { value: '12', label: 'Profesjonalnych layoutów', delta: 'Multi-purpose' },
            { value: '100%', label: 'Weryfikacja OOXML', delta: 'Zero fake PPTX' },
            { value: '0', label: 'Wycieków procesów', delta: 'Isolated COM' },
          ],
          takeaway: 'Każda prezentacja przechodzi automatyczną inspekcję geometrii i podgląd wizualny.',
        },
        {
          layout: 'chart',
          kicker: 'PERFORMANCE',
          title: 'Czas tworzenia prezentacji (min)',
          chart: {
            type: 'bar',
            title: 'Porównanie podejść',
            labels: ['Ręcznie', 'Szablon', 'NEXUS'],
            values: [45, 18, 2],
            unit: 'm',
          },
          insightTitle: 'Wnioski',
          insightPoints: [
            '95% redukcja czasu przygotowania slajdów.',
            'Spójna typografia i paleta kolorów.',
            'Automatyczny eksport podglądów PNG.',
          ],
        },
        {
          layout: 'conclusion',
          title: 'Gotowe do produkcji',
          cards: [
            { title: 'Bezpieczeństwo', body: 'Ochrona niezapisanych dokumentów i Emergency Stop.' },
            { title: 'Jakość', body: 'Obowiązkowy etap inspekcji wizualnej każdego slajdu.' },
            { title: 'Czystość', body: 'Automatyczne zamykanie uruchomionych aplikacji.' },
          ],
          takeaway: 'NEXUS — pełna kontrola od planu do zweryfikowanego pliku.',
        },
      ],
      effects: { enabled: false, transition: 'none', entranceAnimations: 'none' },
    };

    const buildRes = await executePresentationTool(
      'presentation_create',
      { outputPath: outPptx, spec, applyEffects: false },
      [dir],
    );
    expect(buildRes.ok).toBe(true);
    expect(buildRes.verified).toBe(true); // auto-pipeline runs inspect/verify
    expect(existsSync(outPptx)).toBe(true);

    const pptxVerify = verifyPptxFile(outPptx, 'NEXUS Computer Use Engine');
    expect(pptxVerify.valid).toBe(true);
    expect(pptxVerify.slideCount).toBe(4);

    const inspectRes = await executePresentationTool('presentation_inspect', { filePath: outPptx }, [dir]);
    expect(inspectRes.ok).toBe(true);
    expect(inspectRes.verified).toBe(true);
    const inspected = inspectRes.raw as { author: string; slideCount: number; issues: unknown[] };
    expect(inspected.author).toBe(''); // PII author stripped
    expect(inspected.slideCount).toBe(4);
    expect(inspected.issues).toHaveLength(0);

    const renderRes = await executePresentationTool(
      'presentation_render_previews',
      { filePath: outPptx, outputDir: previewDir, width: 1280, height: 720 },
      [dir],
    );
    expect(renderRes.ok).toBe(true);
    expect(renderRes.images?.length).toBe(4);
    expect(renderRes.images?.[0].mimeType).toBe('image/png');
  }, 45_000);
});
