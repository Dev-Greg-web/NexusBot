import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase, closeDatabase } from '../../shared/database/db/connection.ts';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';
import { handleMediaVaultRoutes } from '../../modules/media/vault/mediaVaultRoutes.ts';
import { sanitizeFilename, transliteratePolish } from '../../modules/media/vault/mediaStorageAdapter.ts';
import { executeQuizWorkflowNode } from '../../modules/workflows/workflowContentNodes.ts';
import * as contentLlm from '../../modules/workflows/workflowContentLlm.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';
import { LearningRepository } from '../../modules/learning/learningRepo.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

function mockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  const chunks: Buffer[] = [];
  let resolveDone!: () => void;
  const done = new Promise<void>((r) => { resolveDone = r; });
  const res = {
    writeHead(status: number, h?: Record<string, string>) {
      statusCode = status;
      if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
      return res;
    },
    write(chunk: Buffer | string) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    },
    end(chunk?: Buffer | string) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      resolveDone();
      return res;
    },
    on: () => res,
    once: () => res,
    emit: () => true,
    removeListener: () => res,
  } as unknown as ServerResponse;
  return {
    res,
    done,
    get status() { return statusCode; },
    headers,
    body: () => Buffer.concat(chunks),
  };
}

describe('Block 2: MediaVault inline PDF, dedup, Polish transliteration & Quiz/DAG', () => {
  let tmpDir: string;
  let origMediaDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-b2-'));
    origMediaDir = process.env.NEXUS_MEDIA_DIR;
    process.env.NEXUS_MEDIA_DIR = tmpDir;
    initDatabase(':memory:');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    if (origMediaDir === undefined) delete process.env.NEXUS_MEDIA_DIR;
    else process.env.NEXUS_MEDIA_DIR = origMediaDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves PDF inline with Content-Type: application/pdf and Content-Disposition: inline when ?inline=1', async () => {
    const rel = 'documents/raport_wynikow.pdf';
    const full = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const pdfBytes = Buffer.from('%PDF-1.4\n%test\n', 'utf8');
    fs.writeFileSync(full, pdfBytes);

    const repo = new MediaVaultRepository(getDatabase());
    const asset = repo.create({
      kind: 'document',
      filename: 'raport_wynikow.pdf',
      mimeType: 'application/octet-stream',
      sizeBytes: pdfBytes.byteLength,
      relativePath: rel,
      storageProvider: 'local',
    });

    const m = mockRes();
    const req = Object.assign(Readable.from([]), { headers: {} }) as unknown as IncomingMessage;
    const handled = await handleMediaVaultRoutes(
      'GET',
      `/api/media/${asset.id}/download`,
      req,
      m.res,
      async () => ({}),
      (r, status, payload) => {
        r.writeHead(status, { 'Content-Type': 'application/json' });
        r.end(JSON.stringify(payload));
      },
      new URLSearchParams('inline=1'),
    );
    await m.done;

    expect(handled).toBe(true);
    expect(m.status).toBe(200);
    expect(m.headers['content-type']).toBe('application/pdf');
    expect(m.headers['content-disposition']).toMatch(/^inline; filename="raport_wynikow\.pdf"(?:; filename\*=UTF-8''raport_wynikow\.pdf)?$/);
    expect(m.headers['x-frame-options']).toBeUndefined();
  });

  it('deduplicates media_assets on create and deduplicateByPath preserving pinned row without deleting disk file', () => {
    const db = getDatabase();
    const repo = new MediaVaultRepository(db);
    const rel = 'documents/Raport.pdf';
    const full = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'pdf');

    const a1 = repo.create({
      kind: 'document', filename: 'Raport.pdf', mimeType: 'application/pdf', sizeBytes: 3, relativePath: rel, storageProvider: 'local',
    });
    const a2 = repo.create({
      kind: 'document', filename: 'Raport.pdf', mimeType: 'application/pdf', sizeBytes: 3, relativePath: rel.toLowerCase(), storageProvider: 'local',
    });
    expect(a2.id).toBe(a1.id);

    // Insert a pinned duplicate row directly to test deduplicateByPath priority
    db.prepare(`INSERT INTO media_assets (id, kind, filename, mime_type, size_bytes, relative_path, storage_provider, pinned, created_at)
      VALUES ('dup-pinned', 'document', 'Raport.pdf', 'application/pdf', 3, ?, 'local', 1, '2026-01-02T00:00:00.000Z')`).run(rel);
    const removed = repo.deduplicateByPath();
    expect(removed).toBe(1);
    expect(repo.getById('dup-pinned')).not.toBeNull();
    expect(repo.getById(a1.id)).toBeNull();
    expect(fs.existsSync(full)).toBe(true);
  });

  it('transliterates Polish diacritics cleanly in filenames', () => {
    expect(transliteratePolish('Raport wyników Google Gemini')).toBe('Raport wynikow Google Gemini');
    const safe = sanitizeFilename('Raport wyników Google Gemini ąćęłńóśźż.pdf');
    expect(safe).toContain('wynikow');
    expect(safe).not.toContain('wynik_w');
    expect(safe).toContain('acelnoszz');
  });

  it('saves quiz node output to learning_quizzes and runs each DAG node.id only once', async () => {
    vi.spyOn(contentLlm, 'runHedgedRouterText').mockResolvedValueOnce({
      ok: true,
      provider: 'gemini',
      modelId: 'gemini-3.5-flash-lite',
      text: JSON.stringify({
        title: 'Quiz o AI',
        topic: 'AI',
        difficulty: 'easy',
        questions: [
          {
            id: 'q1',
            question: 'Co oznacza skrót LLM?',
            options: ['Large Language Model', 'Low Level Memory', 'Local Link Mode', 'Long List Map'],
            correctIndex: 0,
            explanation: 'LLM to duży model językowy.',
          },
        ],
      }),
    });

    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    try {
      const quizNode: WorkflowNode = {
        id: 'q-node',
        type: 'quiz',
        title: 'Quiz AI',
        x: 0,
        y: 0,
        data: { type: 'quiz', config: { quizType: 'quiz', prompt: 'AI' } } as WorkflowNode['data'],
      };
      const quizRes = await executeQuizWorkflowNode({
        node: quizNode,
        inputs: { input: 'LLM to model językowy.' },
        exprCtx: { input: {}, nodes: {}, variables: {} },
        db,
      });
      expect(quizRes.ok).toBe(true);
      const out = quizRes.output as { ok: boolean; id: string; kind: string; count: number };
      expect(out.ok).toBe(true);
      expect(out.kind).toBe('quiz');
      expect(out.count).toBe(1);
      const saved = new LearningRepository(db).getQuiz(out.id);
      expect(saved?.title).toBe('Quiz o AI');

      // Duplicate node in input list should execute only once per runId
      const n1: WorkflowNode = {
        id: 'dup-id',
        type: 'transform_set',
        title: 'Only Once',
        x: 0,
        y: 0,
        data: { type: 'transform_set', config: { mode: 'template', template: 'ONCE' } } as WorkflowNode['data'],
      };
      const edges: WorkflowConnection[] = [];
      const dag = await runWorkflowDagWaves({ db, workflowId: 'wf-once', nodes: [n1, n1], connections: edges });
      expect(dag.status).toBe('completed');
      expect(dag.waves).toEqual([['dup-id']]);
      expect(dag.nodeStates['dup-id'].output).toBe('ONCE');
    } finally {
      db.close();
    }
  });
});
