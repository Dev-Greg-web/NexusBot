import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { sanitizeFilename, transliteratePolish } from '../../modules/media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';
import {
  DEFAULT_ACTIVE_GEMINI_MODEL,
  deduplicatePreviewModels,
  isDeprecatedModel,
  migrateDeprecatedModelId,
} from '../../shared/providers/deprecatedModels.ts';
import { buildGeminiThinkingConfig, resolveProviderEffort } from '../../shared/providers/effortMapping.ts';

describe('Hotfix: MediaVault Dedup & Polish Filenames, Gemini Dec 2026 Models & Effort', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hotfix-test-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('deduplicates media_assets by normalized relative_path and transliterates Polish chars', () => {
    expect(transliteratePolish('Raport wyników sprzedaży — Łódź 2026')).toBe(
      'Raport wynikow sprzedazy — Lodz 2026',
    );
    expect(sanitizeFilename('Raport_wyników_zażółć.pdf')).toBe('Raport_wynikow_zazolc.pdf');

    const db = getDatabase();
    const repo = new MediaVaultRepository(db);

    const first = repo.create({
      kind: 'document',
      filename: 'raport.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1200,
      relativePath: 'documents/Raport.pdf',
      storageProvider: 'local',
    });
    const second = repo.create({
      kind: 'document',
      filename: 'raport.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1200,
      relativePath: 'documents\\raport.pdf',
      storageProvider: 'local',
    });

    expect(second.id).toBe(first.id);
    expect(repo.list().length).toBe(1);

    // Insert raw duplicate bypassing repo.create and verify deduplicateByPath cleans DB only
    db.prepare(`
      INSERT INTO media_assets (
        id, kind, filename, mime_type, size_bytes, relative_path,
        storage_provider, pinned, created_at
      ) VALUES (?, 'document', 'raport.pdf', 'application/pdf', 1200, 'documents/RAPORT.pdf', 'local', 0, ?)
    `).run('dup-raw-1', new Date().toISOString());
    expect(repo.list().length).toBe(2);

    const removed = repo.deduplicateByPath();
    expect(removed).toBe(1);
    expect(repo.list().length).toBe(1);
    expect(repo.list()[0].id).toBe(first.id);
  });

  it('filters deprecated Gemini models while preserving Gemini 4 allowlist models', () => {
    expect(DEFAULT_ACTIVE_GEMINI_MODEL).toBe('gemini-4-hydrogen');

    const deprecated = [
      'gemini-1.0-pro',
      'gemini-1.5-flash',
      'gemini-2.0-flash',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.5-pro',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
      'gemini-3.7-flash',
      'gemini-3.8-flash',
      'gemini-pro',
      'gemini-pro-vision',
      'gemini-2.5-computer-use-preview-10-2025',
      'gemini-3-flash-preview-05-20',
    ];
    for (const id of deprecated) {
      expect(isDeprecatedModel(id), `Expected ${id} to be deprecated`).toBe(true);
      expect(migrateDeprecatedModelId(id)).toBe('gemini-4-hydrogen');
    }

    const active = [
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'lyria-3.5',
      'omni-flash',
      'nano-banana-3',
      'gemini-3-pro-image',
    ];
    for (const id of active) {
      expect(isDeprecatedModel(id), `Expected ${id} to be active`).toBe(false);
      expect(migrateDeprecatedModelId(id)).toBe(id);
    }

    const deduped = deduplicatePreviewModels([
      { provider: 'gemini', id: 'gemini-3-pro-image' },
      { provider: 'gemini', id: 'gemini-3-pro-image-preview' },
      { provider: 'gemini', id: 'lyria-3.5-preview' },
    ]);
    expect(deduped.map((m) => m.id)).toEqual(['gemini-3-pro-image', 'lyria-3.5-preview']);
  });

  it('never assigns thinkingLevel minimal to gemini-3.8-flash', () => {
    const planMinimal = resolveProviderEffort('gemini', 'gemini-3.8-flash', 'minimal');
    expect(planMinimal.mode).toBe('thinkingLevel');
    expect(planMinimal.geminiThinkingLevel).toBe('low');

    const planLow = resolveProviderEffort('gemini', 'gemini-3.8-flash', 'low');
    expect(planLow.geminiThinkingLevel).toBe('low');

    const planDefault = resolveProviderEffort('gemini', 'gemini-3.8-flash');
    expect(planDefault.geminiThinkingLevel).toBe('low');

    const cfg = buildGeminiThinkingConfig(planMinimal, 8192, false);
    expect(cfg).toEqual({ thinkingLevel: 'low', includeThoughts: true });

    const planMedium = resolveProviderEffort('gemini', 'gemini-3.8-flash', 'medium');
    expect(planMedium.geminiThinkingLevel).toBe('medium');

    const planHigh = resolveProviderEffort('gemini', 'gemini-3.8-flash', 'high');
    expect(planHigh.geminiThinkingLevel).toBe('high');
  });
});
