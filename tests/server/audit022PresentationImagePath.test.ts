import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';

function makeImageTextSpec(imagePath: string) {
  return {
    title: 'Image Path Test',
    theme: 'executive_navy',
    sourcesMode: 'without_sources',
    plan: { topic: 'Security', coreThesis: 'Validate slide image paths strictly.', language: 'pl' },
    slides: [
      { layout: 'hero', title: 'Start', subtitle: 'Testing image path validation' },
      { layout: 'image_text', title: 'Visual', imagePath, rightTitle: 'Key findings', bullets: ['Point one', 'Point two'] },
      { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Done'] },
    ],
  };
}

describe('AUDIT-022: slide.imagePath validation & UNC blocking', () => {
  let approvedDir: string;
  let outsideDir: string;

  beforeEach(() => {
    approvedDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit022-ok-'));
    outsideDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit022-out-'));
    writeFileSync(path.join(outsideDir, 'secret.png'), Buffer.from('not-allowed'));
  });

  afterEach(() => {
    rmSync(approvedDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it('blocks UNC paths in slide.imagePath before invoking Python', async () => {
    const outPath = path.join(approvedDir, 'deck.pptx');
    const res = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, spec: makeImageTextSpec('\\\\attacker.example\\share\\ntlm.png'), applyEffects: false },
      [approvedDir],
    );
    expect(res.ok).toBe(false);
    expect(res.status, res.error).toBe('blocked');
    expect(res.error).toMatch(/imagePath denied|UNC/i);
  });

  it('blocks unapproved directory and traversal paths in slide.imagePath', async () => {
    const outPath = path.join(approvedDir, 'deck.pptx');
    const outsideImg = path.join(outsideDir, 'secret.png');
    const res1 = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, spec: makeImageTextSpec(outsideImg), applyEffects: false },
      [approvedDir],
    );
    expect(res1.ok).toBe(false);
    expect(res1.status, res1.error).toBe('blocked');
    expect(res1.error).toMatch(/imagePath denied|approved/i);

    const rel = path.relative(approvedDir, outsideImg);
    const res2 = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, spec: makeImageTextSpec(path.join(approvedDir, rel)), applyEffects: false },
      [approvedDir],
    );
    expect(res2.ok).toBe(false);
    expect(res2.status, res2.error).toBe('blocked');
  });
});
