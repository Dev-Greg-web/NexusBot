import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../media/vault/mediaVaultRepo.ts';
import type { MediaKind } from '../../media/vault/mediaVaultTypes.ts';
import { LearningRepository } from '../../learning/learningRepo.ts';
import { parseFlashcardsFromText, parseQuizFromJson } from '../../learning/learningImporter.ts';
import type { NotebookLmArtifactType } from './notebooklmSelectors.ts';

function inferMimeAndKind(filePath: string): { mimeType: string; kind: MediaKind } {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3' || ext === '.wav' || ext === '.m4a') return { mimeType: ext === '.mp3' ? 'audio/mpeg' : 'audio/mp4', kind: 'audio' };
  if (ext === '.pdf') return { mimeType: 'application/pdf', kind: 'document' };
  if (ext === '.md' || ext === '.txt') return { mimeType: 'text/plain; charset=utf-8', kind: 'document' };
  if (ext === '.json') return { mimeType: 'application/json; charset=utf-8', kind: 'document' };
  return { mimeType: 'application/octet-stream', kind: 'other' };
}

export async function captureArtifactToVault(opts: {
  db: DatabaseSync;
  filePath: string;
  title?: string;
  artifactType?: NotebookLmArtifactType;
}): Promise<{ ok: true; mediaAssetId: string; filename: string; sizeBytes: number } | { ok: false; error: string }> {
  const resolved = path.resolve(opts.filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: `Artifact file does not exist: ${resolved}` };
  }
  const stats = fs.statSync(resolved);
  if (!stats.isFile() || stats.size === 0) {
    return { ok: false, error: 'Artifact file is empty or invalid.' };
  }

  const bytes = fs.readFileSync(resolved);
  const { mimeType, kind } = inferMimeAndKind(resolved);
  const filename = sanitizeFilename(path.basename(resolved));
  const relPath = path.posix.join(getMediaSubdir(kind), `${Date.now()}_${filename}`);

  const storage = createDefaultStorageAdapter();
  await storage.put(relPath, bytes);
  const repo = new MediaVaultRepository(opts.db);
  const asset = repo.create({
    kind,
    filename,
    mimeType,
    sizeBytes: bytes.byteLength,
    relativePath: relPath,
    storageProvider: storage.provider,
    provider: 'notebooklm',
    prompt: opts.title ?? opts.artifactType ?? 'NotebookLM artifact',
  });

  return { ok: true, mediaAssetId: asset.id, filename: asset.filename, sizeBytes: asset.sizeBytes };
}

export function importArtifactToLearning(opts: {
  db: DatabaseSync;
  content: string;
  kind: 'flashcards' | 'quiz';
  title: string;
  sourceAssetId?: string;
}): { ok: true; id: string; count: number } | { ok: false; error: string } {
  const repo = new LearningRepository(opts.db);
  if (opts.kind === 'quiz') {
    const questions = parseQuizFromJson(opts.content);
    if (questions.length === 0) return { ok: false, error: 'No valid quiz questions found in artifact.' };
    const quiz = repo.createQuiz({ title: opts.title, questions, sourceAssetId: opts.sourceAssetId });
    return { ok: true, id: quiz.id, count: questions.length };
  }
  const cards = parseFlashcardsFromText(opts.content);
  if (cards.length === 0) return { ok: false, error: 'No valid flashcards found in artifact.' };
  const deck = repo.createDeck({ title: opts.title, sourceAssetId: opts.sourceAssetId });
  const added = repo.addCardsBatch(deck.id, cards);
  return { ok: true, id: deck.id, count: added.length };
}
