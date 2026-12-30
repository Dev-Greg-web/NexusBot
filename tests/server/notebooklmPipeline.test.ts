import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { NOTEBOOKLM_SELECTORS } from '../../modules/integrations/notebooklm/notebooklmSelectors.ts';
import { captureArtifactToVault, importArtifactToLearning } from '../../modules/integrations/notebooklm/notebooklmArtifactPipeline.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';

describe('NotebookLM Artifact Pipeline (Sprint 3)', () => {
  let tmpDir: string;
  let mediaDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-nlm-test-'));
    mediaDir = path.join(tmpDir, 'media');
    process.env.NEXUS_MEDIA_DIR = mediaDir;
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.NEXUS_MEDIA_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exports all required selector sections', () => {
    expect(NOTEBOOKLM_SELECTORS.auth.loginForm).toBeTruthy();
    expect(NOTEBOOKLM_SELECTORS.notebook.createButton).toBeTruthy();
    expect(NOTEBOOKLM_SELECTORS.artifacts.audioOverviewButton).toBeTruthy();
    expect(NOTEBOOKLM_SELECTORS.artifacts.studyGuideButton).toBeTruthy();
    expect(NOTEBOOKLM_SELECTORS.download.downloadButton).toBeTruthy();
  });

  it('captures non-empty artifact into Media Vault and rejects missing/empty files', async () => {
    const db = getDatabase();
    const missing = await captureArtifactToVault({ db, filePath: path.join(tmpDir, 'nope.mp3') });
    expect(missing.ok).toBe(false);

    const emptyPath = path.join(tmpDir, 'empty.md');
    fs.writeFileSync(emptyPath, '');
    const empty = await captureArtifactToVault({ db, filePath: emptyPath });
    expect(empty.ok).toBe(false);

    const studyPath = path.join(tmpDir, 'study_guide.md');
    fs.writeFileSync(studyPath, '# Study Guide\nTerm :: Definition\n', 'utf8');
    const captured = await captureArtifactToVault({ db, filePath: studyPath, artifactType: 'study_guide' });
    expect(captured.ok).toBe(true);
    if (captured.ok) {
      const asset = new MediaVaultRepository(db).getById(captured.mediaAssetId);
      expect(asset?.provider).toBe('notebooklm');
      const imp = importArtifactToLearning({
        db,
        content: 'Term :: Definition',
        kind: 'flashcards',
        title: 'NLM Deck',
        sourceAssetId: captured.mediaAssetId,
      });
      expect(imp.ok).toBe(true);
    }
  });
});
