import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { LocalStorageAdapter } from '../../modules/media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';
import { LearningRepository } from '../../modules/learning/learningRepo.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

vi.mock('../../modules/router/router.ts', () => ({
  routeChatStream: vi.fn(async (req: { messages: Array<{ role: string; content: string }> }, onEvent: (ev: { type: string; text?: string }) => void) => {
    const sys = req.messages.find((m) => m.role === 'system')?.content ?? '';
    if (sys.includes('talii fiszek')) {
      onEvent({
        type: 'delta',
        text: JSON.stringify({
          title: 'Fiszki AI',
          description: 'Zestaw testowy',
          cards: [
            { front: 'Co to jest RAG?', back: 'Retrieval-Augmented Generation', hint: 'Wyszukiwanie + generacja' },
            { front: 'Co to jest SM-2?', back: 'Algorytm powtórek interwałowych' },
          ],
        }),
      });
      return;
    }
    onEvent({
      type: 'delta',
      text: JSON.stringify({
        title: 'Quiz TypeScript',
        topic: 'TypeScript',
        difficulty: 'medium',
        questions: [
          {
            id: 'q1',
            question: 'Który typ oznacza brak wartości?',
            options: ['void', 'string', 'number', 'object'],
            correctIndex: 0,
            explanation: 'void oznacza brak zwracanej wartości.',
          },
          {
            id: 'q2',
            question: 'Czym jest interfejs w TS?',
            options: ['Kontraktem kształtu obiektu', 'Pętlą', 'Bazą danych', 'Protokołem HTTP'],
            correctIndex: 0,
            explanation: 'Interfejs opisuje strukturę obiektu.',
          },
        ],
      }),
    });
  }),
}));

import { executeQuizWorkflowNode } from '../../modules/workflows/workflowContentNodes.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';

describe('PDF Inline Preview, Workflow Quiz Node & Unique DAG Execution', () => {
  let tmpDir: string;
  let dbPath: string;
  let mediaDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-pdf-learn-test-'));
    dbPath = path.join(tmpDir, 'test.sqlite');
    mediaDir = path.join(tmpDir, 'media');
    process.env.NEXUS_MEDIA_DIR = mediaDir;
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.NEXUS_MEDIA_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('serves PDF with Content-Type: application/pdf and inline disposition when ?inline=1', async () => {
    const storage = new LocalStorageAdapter(mediaDir);
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf8');
    await storage.put('documents/raport.pdf', pdfBytes);

    const repo = new MediaVaultRepository(getDatabase());
    const doc = repo.create({
      kind: 'document',
      filename: 'raport.pdf',
      mimeType: 'application/octet-stream',
      sizeBytes: pdfBytes.byteLength,
      relativePath: 'documents/raport.pdf',
      storageProvider: 'local',
    });

    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const authRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const inlineRes = await fetch(`${baseUrl}/api/media/${doc.id}/preview?inline=1`, {
        headers: { Cookie: cookie },
      });
      expect(inlineRes.status).toBe(200);
      expect(inlineRes.headers.get('content-type')).toBe('application/pdf');
      expect(inlineRes.headers.get('content-disposition')).toBe('inline; filename="raport.pdf"; filename*=UTF-8\'\'raport.pdf');

      const dlRes = await fetch(`${baseUrl}/api/media/${doc.id}/download`, {
        headers: { Cookie: cookie },
      });
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-type')).toBe('application/pdf');
      expect(dlRes.headers.get('content-disposition')).toBe('attachment; filename="raport.pdf"; filename*=UTF-8\'\'raport.pdf');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('persists quiz and flashcards in SQLite via executeQuizWorkflowNode', async () => {
    const db = getDatabase();
    const learning = new LearningRepository(db);

    const quizNode: WorkflowNode = {
      id: 'n-quiz',
      type: 'quiz',
      title: 'Quiz TS',
      position: { x: 0, y: 0 },
      data: { type: 'quiz', config: { quizType: 'quiz', prompt: 'TypeScript podstawy' } },
    };
    const quizRes = await executeQuizWorkflowNode({
      node: quizNode,
      inputs: { input: 'TypeScript ma typy statyczne.' },
      exprCtx: { input: 'TypeScript ma typy statyczne.', inputs: {}, variables: {} },
      db,
    });
    expect(quizRes.ok).toBe(true);
    const quizOut = quizRes.output as { ok: boolean; id: string; kind: string; count: number; questions: unknown[] };
    expect(quizOut.ok).toBe(true);
    expect(quizOut.kind).toBe('quiz');
    expect(quizOut.count).toBe(2);
    expect(quizOut.questions.length).toBe(2);
    expect(learning.getQuiz(quizOut.id)?.questions.length).toBe(2);

    const deckNode: WorkflowNode = {
      id: 'n-cards',
      type: 'quiz',
      title: 'Fiszki AI',
      position: { x: 0, y: 0 },
      data: { type: 'quiz', config: { quizType: 'flashcards', prompt: 'RAG i SM-2' } },
    };
    const deckRes = await executeQuizWorkflowNode({
      node: deckNode,
      inputs: { input: 'RAG i SM-2' },
      exprCtx: { input: 'RAG i SM-2', inputs: {}, variables: {} },
      db,
    });
    expect(deckRes.ok).toBe(true);
    const deckOut = deckRes.output as { ok: boolean; id: string; kind: string; count: number; cards: unknown[] };
    expect(deckOut.kind).toBe('flashcards');
    expect(deckOut.count).toBe(2);
    expect(learning.listCards(deckOut.id).length).toBe(2);
  });

  it('executes each DAG node.id exactly once even with duplicate edges or duplicate node entries', async () => {
    const db = getDatabase();
    const nodes: WorkflowNode[] = [
      { id: 't1', type: 'trigger', title: 'Start', position: { x: 0, y: 0 }, data: { type: 'trigger', config: {} } },
      { id: 'p1', type: 'prompt', title: 'Step A', position: { x: 100, y: 0 }, data: { type: 'prompt', config: { template: 'Hello' } } },
      { id: 'p1', type: 'prompt', title: 'Step A dup', position: { x: 100, y: 0 }, data: { type: 'prompt', config: { template: 'Hello' } } },
      { id: 'q1', type: 'quiz', title: 'Quiz', position: { x: 200, y: 0 }, data: { type: 'quiz', config: { quizType: 'quiz', prompt: 'TS' } } },
    ];
    const connections: WorkflowConnection[] = [
      { id: 'e1', fromNodeId: 't1', fromPortId: 'out', toNodeId: 'p1', toPortId: 'in' },
      { id: 'e2', fromNodeId: 't1', fromPortId: 'out', toNodeId: 'p1', toPortId: 'in' },
      { id: 'e3', fromNodeId: 'p1', fromPortId: 'out', toNodeId: 'q1', toPortId: 'in' },
      { id: 'e4', fromNodeId: 'p1', fromPortId: 'out', toNodeId: 'q1', toPortId: 'in' },
    ];

    const run = await runWorkflowDagWaves({ db, workflowId: 'wf-dedup', nodes, connections });
    expect(run.status).toBe('completed');
    expect(run.waves).toEqual([['t1'], ['p1'], ['q1']]);

    const learning = new LearningRepository(db);
    expect(learning.listQuizzes().length).toBe(1);
  });
});
