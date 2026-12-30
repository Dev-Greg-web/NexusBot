import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const ENGINE = path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');

describe('AUDIT-025: infographic 5-6 cards, _strip_leading_num & donut chart sum 0', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit025-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects donut charts with sum 0 or negative values in planner', () => {
    const baseSpec = (values: number[]): PresentationSpec => ({
      title: 'Donut Test',
      theme: 'executive_navy',
      sourcesMode: 'without_sources',
      plan: { topic: 'Data', coreThesis: 'Validate donut values.', language: 'pl' },
      slides: [
        { layout: 'hero', title: 'Intro', subtitle: 'Start' },
        { layout: 'chart', title: 'Split', chart: { type: 'donut', labels: ['A', 'B'], values } },
        { layout: 'conclusion', title: 'Koniec', bullets: ['Done'] },
      ],
    });
    expect(validatePresentationSpec(baseSpec([0, 0])).valid).toBe(false);
    expect(validatePresentationSpec(baseSpec([-5, 10])).valid).toBe(false);
    expect(validatePresentationSpec(baseSpec([40, 60])).valid).toBe(true);
  });

  it('preserves leading numbers followed by spaces in _strip_leading_num', () => {
    const py = `
import sys
sys.path.insert(0, ${JSON.stringify(path.resolve(process.cwd(), 'scripts'))})
import presentation_engine as pe
assert pe._strip_leading_num("10 lat doświadczenia") == "10 lat doświadczenia"
assert pe._strip_leading_num("3 kroki do sukcesu") == "3 kroki do sukcesu"
assert pe._strip_leading_num("1. Pierwszy punkt") == "Pierwszy punkt"
assert pe._strip_leading_num("2) Drugi punkt") == "Drugi punkt"
print("OK")
`;
    const out = execFileSync('python', ['-c', py], { encoding: 'utf8', windowsHide: true });
    expect(out.trim()).toBe('OK');
  });

  it('builds and inspects a 6-card infographic without MISSING_CONTENT', () => {
    const specPath = path.join(tmpDir, 'infog.json');
    const outPath = path.join(tmpDir, 'infog.pptx');
    const spec = {
      title: 'Infographic 6 Cards',
      theme: 'executive_navy',
      effects: { enabled: false },
      slides: [
        { layout: 'hero', title: 'Start', subtitle: 'Six pillars overview' },
        {
          layout: 'infographic',
          title: 'Six Pillars',
          centerLabel: 'CORE',
          cards: [
            { title: 'Alpha', body: 'First pillar detail' },
            { title: 'Beta', body: 'Second pillar detail' },
            { title: 'Gamma', body: 'Third pillar detail' },
            { title: 'Delta', body: 'Fourth pillar detail' },
            { title: 'Epsilon', body: 'Fifth pillar detail' },
            { title: 'Zeta', body: 'Sixth pillar detail' },
          ],
        },
        { layout: 'conclusion', title: 'Podsumowanie', bullets: ['All six rendered.'] },
      ],
    };
    writeFileSync(specPath, JSON.stringify(spec), 'utf8');
    execFileSync('python', [ENGINE, 'build', '--spec', specPath, '--output', outPath], { encoding: 'utf8', windowsHide: true });
    const inspectRaw = execFileSync('python', [ENGINE, 'inspect', '--file', outPath, '--expected-spec', specPath], { encoding: 'utf8', windowsHide: true });
    const inspected = JSON.parse(inspectRaw.trim()) as { valid: boolean; issues: Array<{ code: string; message: string }> };
    const missing = inspected.issues.filter((i) => i.code === 'MISSING_CONTENT');
    expect(missing).toEqual([]);
  });

  it('builds and inspects a sources slide with a 120-char title without MISSING_CONTENT', () => {
    const specPath = path.join(tmpDir, 'sources.json');
    const outPath = path.join(tmpDir, 'sources.pptx');
    const longTitle = 'A'.repeat(120);
    const spec = {
      title: 'Long Source Title',
      theme: 'executive_navy',
      effects: { enabled: false },
      sourcesMode: 'with_sources',
      slides: [
        { layout: 'hero', title: 'Start', subtitle: 'Sources check' },
        {
          layout: 'sources',
          title: 'Źródła',
          sources: [{ id: '1', title: longTitle, url: 'https://example.com/report' }],
        },
      ],
    };
    writeFileSync(specPath, JSON.stringify(spec), 'utf8');
    execFileSync('python', [ENGINE, 'build', '--spec', specPath, '--output', outPath], { encoding: 'utf8', windowsHide: true });
    const inspectRaw = execFileSync('python', [ENGINE, 'inspect', '--file', outPath, '--expected-spec', specPath], { encoding: 'utf8', windowsHide: true });
    const inspected = JSON.parse(inspectRaw.trim()) as { valid: boolean; issues: Array<{ code: string; message: string }> };
    const missing = inspected.issues.filter((i) => i.code === 'MISSING_CONTENT');
    expect(missing).toEqual([]);
  });
});
