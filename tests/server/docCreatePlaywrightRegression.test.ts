import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { executeDocumentTool } from '../../modules/documents/documentService.ts';
import { deprioritizeWeakToolModels, isComplexToolTask, isWeakToolCallModel } from '../../modules/router/modelSuitability.ts';
import { BUILTIN_TOOLS } from '../../modules/tools/toolRegistryBuiltins.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-doc-pw-reg-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('doc_create Playwright PDF & quality regressions', () => {
  it('selects Playwright engine with auto ArtifactTheme for PDF instead of reportlab', async () => {
    const dir = makeTempDir();
    const outPath = path.join(dir, 'chatgpt_dots_raport.pdf');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        title: 'ChatGPT Dots — Raport Techniczny',
        sections: [
          { type: 'heading', text: 'Wprowadzenie do ChatGPT Dots' },
          {
            type: 'paragraph',
            text: 'ChatGPT Dots to nowoczesny mechanizm prezentowania stanu pracy asystenta AI. Pozwala użytkownikowi śledzić kolejne etapy rozumowania i wykonywania narzędzi w przejrzysty sposób.',
          },
          { type: 'heading', text: 'Kluczowe wnioski' },
          {
            type: 'paragraph',
            text: 'Integracja wizualnych wskaźników stanu zwiększa zaufanie użytkownika do wyników pracy agenta. Jednocześnie wymaga spójnej typografii i walidacji kontrastu.',
          },
        ],
      },
      { approvedDirs: [dir] },
    );

    expect(res.ok, res.error).toBe(true);
    expect(existsSync(outPath)).toBe(true);
    expect(readFileSync(outPath).subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const raw = res.raw as {
      engine?: string;
      themeId?: string;
      pageCount?: number;
      textLength?: number;
      verificationDetail?: string;
    };
    expect(raw.engine).toBe('playwright');
    expect(raw.themeId).toBeTruthy();
    expect(raw.pageCount).toBeGreaterThanOrEqual(1);
    expect(raw.textLength).toBeGreaterThan(50);
    expect(raw.verificationDetail).toMatch(/%PDF-/);
    expect(raw.verificationDetail).not.toMatch(/OOXML/i);
    expect(res.verified).toBe(true);
  }, 60_000);

  it('does not mark doc_create as verified when sections contain only 1 sentence', async () => {
    const dir = makeTempDir();
    const outPath = path.join(dir, 'shallow_doc.pdf');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        title: 'Krótki dokument',
        sections: [
          { type: 'heading', text: 'Za krótka sekcja' },
          { type: 'paragraph', text: 'To jest tylko jedno zdanie.' },
        ],
      },
      { approvedDirs: [dir] },
    );

    expect(res.ok, res.error).toBe(true);
    expect(res.verified).toBe(false);
    expect(res.status).toBe('executed');
    const raw = res.raw as { qualityStatus?: string; warnings?: string[] };
    expect(raw.qualityStatus).toBe('PARTIALLY_COMPLETED');
    expect((raw.warnings ?? []).some((w) => /1 sentence/i.test(w))).toBe(true);
  }, 60_000);

  it('deprioritizes llama-3.1-8b-instruct on document/PDF tasks in favor of stronger models', () => {
    expect(isWeakToolCallModel('meta-llama/llama-3.1-8b-instruct')).toBe(true);
    expect(isWeakToolCallModel('openrouter/meta-llama/llama-3.1-8b-instruct')).toBe(true);
    expect(isComplexToolTask([{ role: 'user', content: 'Zrób mi gotowy dokument .pdf na temat ChatGPT Dots' }])).toBe(true);

    const ordered = deprioritizeWeakToolModels([
      { provider: 'openrouter', modelId: 'meta-llama/llama-3.1-8b-instruct' },
      { provider: 'openrouter', modelId: 'openrouter/free' },
      { provider: 'groq', modelId: 'openai/gpt-oss-120b' },
      { provider: 'gemini', modelId: 'gemini-4-hydrogen' },
      { provider: 'antigravity', modelId: 'default' },
    ]);
    expect(ordered.map((m) => m.modelId)).toEqual([
      'openai/gpt-oss-120b',
      'gemini-4-hydrogen',
      'default',
      'openrouter/free',
      'meta-llama/llama-3.1-8b-instruct',
    ]);
  });

  it('describes PDF verification without claiming OOXML ZIP validation', () => {
    const docTool = BUILTIN_TOOLS.find((t) => t.id === 'document');
    expect(docTool).toBeTruthy();
    expect(docTool?.verificationMethod).toMatch(/%PDF-/);
    expect(docTool?.verificationMethod).toMatch(/OOXML ZIP.*\.docx/i);
  });
});
