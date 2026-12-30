import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { LearningRepository } from '../../modules/learning/learningRepo.ts';

const mockRouteChatStream = vi.fn();
const mockResolveNotebookLmTool = vi.fn();
const mockCallResolvedMcpTool = vi.fn();

vi.mock('../../modules/router/router.ts', () => ({
  routeChatStream: (...args: unknown[]) => mockRouteChatStream(...args),
}));

vi.mock('../../modules/workflows/workflowMcpHelper.ts', () => ({
  resolveNotebookLmTool: (...args: unknown[]) => mockResolveNotebookLmTool(...args),
  callResolvedMcpTool: (...args: unknown[]) => mockCallResolvedMcpTool(...args),
}));

const { handleLearningRoutes } = await import('../../modules/learning/learningRoutes.ts');

function emitLlmText(text: string): void {
  mockRouteChatStream.mockImplementationOnce(async (_opts: unknown, onEvent: (ev: { type: string; text: string }) => void) => {
    onEvent({ type: 'delta', text });
  });
}

async function callRoute(method: string, pathname: string, body: Record<string, unknown> = {}) {
  let statusCode = 0;
  let payload: unknown = null;
  const handled = await handleLearningRoutes(
    method,
    pathname,
    {} as IncomingMessage,
    {} as ServerResponse,
    async () => body,
    (_res, status, data) => {
      statusCode = status;
      payload = data;
    },
    new URLSearchParams(),
  );
  return { handled, statusCode, payload: payload as Record<string, unknown> };
}

describe('Block 3 Learning Studio 2.0 routes (no real LLM)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-b3-learning-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
    mockRouteChatStream.mockReset();
    mockResolveNotebookLmTool.mockReset();
    mockCallResolvedMcpTool.mockReset();
    mockResolveNotebookLmTool.mockReturnValue(null);
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('POST /api/learning/study-guide returns 400 when topic is empty', async () => {
    const res = await callRoute('POST', '/api/learning/study-guide', { topic: '   ' });
    expect(res.handled).toBe(true);
    expect(res.statusCode).toBe(400);
    expect(mockRouteChatStream).not.toHaveBeenCalled();
  });

  it('POST /api/learning/study-guide returns structured Markdown guide', async () => {
    const md = [
      '## Przegląd',
      'Wstęp do sieci neuronowych.',
      '## Podsumowanie',
      'Warstwy i aktywacje.',
      '## Kluczowe pojęcia',
      '- Backpropagation',
      '## Słowniczek',
      '- **Epoch** — pełne przejście po zbiorze.',
      '## Pytania kontrolne',
      '1. Czym jest gradient?',
    ].join('\n');
    emitLlmText(md);

    const res = await callRoute('POST', '/api/learning/study-guide', {
      topic: 'Sieci neuronowe',
      weakTopics: ['Backpropagation'],
    });

    expect(res.handled).toBe(true);
    expect(res.statusCode).toBe(200);
    const guide = res.payload.guide as { title: string; topic: string; markdown: string };
    expect(guide.topic).toBe('Sieci neuronowe');
    expect(guide.markdown).toContain('## Przegląd');
    expect(guide.markdown).toContain('## Podsumowanie');
    expect(guide.markdown).toContain('## Kluczowe pojęcia');
    expect(guide.markdown).toContain('## Słowniczek');
    expect(guide.markdown).toContain('## Pytania kontrolne');
  });

  it('POST /api/learning/study-guide/create-app returns standalone HTML for webapp, infographic, and custom', async () => {
    const html = '<!DOCTYPE html><html><head><title>App</title></head><body><h1>OK</h1></body></html>';
    emitLlmText(`\`\`\`html\n${html}\n\`\`\``);
    const web = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'webapp',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypy statyczne.',
    });
    expect(web.statusCode).toBe(200);
    expect(web.payload.kind).toBe('canvas');
    expect(String(web.payload.code)).toMatch(/^<!DOCTYPE html>/i);

    emitLlmText(html);
    const info = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'infographic',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypy statyczne.',
    });
    expect(info.statusCode).toBe(200);
    expect(info.payload.kind).toBe('canvas');
    expect(String(info.payload.title)).toContain('Infografika');

    emitLlmText(html);
    const custom = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'custom',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypy statyczne.',
      customPrompt: 'Kalkulator złożoności',
    });
    expect(custom.statusCode).toBe(200);
    expect(custom.payload.kind).toBe('canvas');
    expect(custom.payload.title).toBe('Kalkulator złożoności');
  });

  it('POST /api/learning/study-guide/create-app persists quiz and flashcards', async () => {
    emitLlmText(JSON.stringify({
      title: 'Quiz TS',
      topic: 'TypeScript',
      difficulty: 'medium',
      questions: [
        { id: 'q1', question: 'Czym jest interface?', options: ['Kontrakt typu', 'Pętla', 'Zmienna', 'Klasa'], correctIndex: 0, explanation: 'Definiuje kształt obiektu.', topic: 'typy' },
        { id: 'q2', question: 'Jakie rozszerzenie ma TS?', options: ['.js', '.ts', '.py', '.go'], correctIndex: 1, explanation: 'Pliki TypeScript kończą się na .ts.', topic: 'podstawy' },
      ],
    }));

    const quizRes = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'quiz',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypeScript',
    });
    expect(quizRes.statusCode).toBe(200);
    expect(quizRes.payload.kind).toBe('quiz');
    const repo = new LearningRepository(getDatabase());
    expect(repo.listQuizzes()).toHaveLength(1);

    emitLlmText(JSON.stringify({
      title: 'Fiszki TS',
      description: 'Zestaw testowy',
      cards: [
        { front: 'Generyk', back: 'Parametr typu', hint: '<T>' },
        { front: 'Union', back: 'Typ A | B' },
      ],
    }));

    const deckRes = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'flashcards',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypeScript',
    });
    expect(deckRes.statusCode).toBe(200);
    expect(deckRes.payload.kind).toBe('flashcards');
    expect(repo.listDecks()).toHaveLength(1);
    expect((deckRes.payload.cards as unknown[]).length).toBe(2);
  });

  it('POST /api/learning/study-guide/create-app falls back to TTS podcast script when NotebookLM is absent', async () => {
    emitLlmText('Witajcie w krótkim podcaście o typach w TypeScript.');
    const res = await callRoute('POST', '/api/learning/study-guide/create-app', {
      mode: 'podcast',
      title: 'Przewodnik: TS',
      topic: 'TypeScript',
      markdown: '## Przegląd\nTypeScript',
    });
    expect(res.statusCode).toBe(200);
    expect(res.payload.kind).toBe('podcast');
    expect(res.payload.source).toBe('tts');
    expect(String(res.payload.script)).toContain('TypeScript');
  });

  it('POST /api/learning/quizzes/generate validates empty topic and handles generation', async () => {
    const bad = await callRoute('POST', '/api/learning/quizzes/generate', { topic: '' });
    expect(bad.statusCode).toBe(400);

    emitLlmText(JSON.stringify({
      title: 'Quiz: SQL',
      topic: 'SQL',
      difficulty: 'easy',
      questions: [
        { id: 'q1', question: 'Która klauzula filtruje wiersze?', options: ['WHERE', 'ORDER BY', 'GROUP BY', 'JOIN'], correctIndex: 0, explanation: 'WHERE filtruje przed grupowaniem.', topic: 'SELECT' },
      ],
    }));
    const ok = await callRoute('POST', '/api/learning/quizzes/generate', { topic: 'SQL', count: 4 });
    expect(ok.statusCode).toBe(201);
    expect((ok.payload.quiz as { title: string }).title).toBe('Quiz: SQL');
  });
});
