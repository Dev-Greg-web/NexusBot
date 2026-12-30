import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import {
  DEFAULT_ACTIVE_GEMINI_MODEL,
  isAllowedGeminiModel,
  isDeprecatedModel,
} from '../../shared/providers/deprecatedModels.ts';
import { buildFastDefaultCandidates } from '../../modules/router/routerCandidates.ts';
import { markdownToDocSpec, stripToolCallJson } from '../../modules/workflows/markdownToDocSpec.ts';
import { StudyGuideRepository } from '../../modules/learning/studyGuideRepo.ts';

describe('Pack A — 5 critical production fixes', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-pack-a-'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Gemini allowlist allows only Gemini 4, Lyria 3.5/4, Omni Flash, Nano Banana 3', () => {
    expect(DEFAULT_ACTIVE_GEMINI_MODEL).toBe('gemini-4-hydrogen');

    for (const ok of [
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'gemini-4-neon',
      'lyria-3.5',
      'lyria-4',
      'omni-flash',
      'gemini-omni-flash-1',
      'nano-banana-3',
      'gemini-3-pro-image',
    ]) {
      expect(isAllowedGeminiModel(ok), `expected allowed: ${ok}`).toBe(true);
      expect(isDeprecatedModel(ok), `expected not deprecated: ${ok}`).toBe(false);
    }

    for (const bad of [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-2.0-flash',
      'gemini-1.5-pro',
      'lyria-3',
      'nano-banana-2',
    ]) {
      expect(isAllowedGeminiModel(bad), `expected blocked: ${bad}`).toBe(false);
      expect(isDeprecatedModel(bad), `expected deprecated: ${bad}`).toBe(true);
    }

    const defaults = buildFastDefaultCandidates({ includeAntigravity: false, includeOpenRouterFreeAuto: false });
    const geminiDefaults = defaults.filter((d) => d.provider === 'gemini');
    expect(geminiDefaults.length).toBeGreaterThan(0);
    for (const ref of geminiDefaults) {
      expect(isAllowedGeminiModel(ref.modelId)).toBe(true);
    }
  });

  it('stripToolCallJson removes raw tool-call JSON and metadata from PDF input', () => {
    const raw = [
      '# Raport AI',
      '{"tool": "web_search", "arguments": {"query": "AI trends 2026"}}',
      '<tool_call>{"tool": "web_search", "arguments": {"query": "LLM"}}</tool_call>',
      '```json\n{"memoryMode": "shared_memory", "toolsUsed": ["web_search"]}\n```',
      '',
      'To jest właściwa treść raportu dla użytkownika.',
    ].join('\n');

    const cleaned = stripToolCallJson(raw);
    expect(cleaned).not.toContain('web_search');
    expect(cleaned).not.toContain('tool_call');
    expect(cleaned).not.toContain('memoryMode');
    expect(cleaned).not.toContain('toolsUsed');
    expect(cleaned).toContain('To jest właściwa treść raportu');

    const spec = markdownToDocSpec(raw, 'Fallback');
    expect(spec.title).toBe('Raport AI');
    expect(spec.paragraphs.join(' ')).not.toContain('web_search');
    expect(spec.paragraphs.join(' ')).toContain('właściwa treść raportu');
  });

  it('migration #23 learning_study_guides persists study guides across DB reconnect', () => {
    const dbPath = path.join(tmpDir, 'packa.sqlite');
    const db1 = initDatabase(dbPath);
    expect(getSchemaVersion(db1)).toBeGreaterThanOrEqual(23);

    const repo1 = new StudyGuideRepository(db1);
    const created = repo1.create({
      title: 'Przewodnik: TypeScript',
      topic: 'TypeScript',
      markdown: '## Przegląd\nSilne typowanie.',
      sourceQuizId: 'quiz-123',
    });
    expect(created.id).toMatch(/^guide-/);
    closeDatabase();

    const db2 = initDatabase(dbPath);
    const repo2 = new StudyGuideRepository(db2);
    const loaded = repo2.getById(created.id);
    expect(loaded).not.toBeNull();
    expect(loaded?.topic).toBe('TypeScript');
    expect(loaded?.markdown).toContain('Silne typowanie.');
    expect(loaded?.sourceQuizId).toBe('quiz-123');
    expect(repo2.list()).toHaveLength(1);
    expect(repo2.delete(created.id)).toBe(true);
    expect(repo2.list()).toHaveLength(0);
  });
});
