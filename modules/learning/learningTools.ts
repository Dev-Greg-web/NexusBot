import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { LearningRepository } from './learningRepo.ts';
import type { QuizQuestion } from './learningTypes.ts';

export const LEARNING_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'learning_create_quiz',
    source: 'local_fs',
    title: 'Create Interactive Quiz',
    description:
      'Create an interactive quiz stored in Learning Studio and return its quizId + [[nexus_quiz:<id>]] marker so it renders inline in chat.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'questions'],
      properties: {
        title: { type: 'string' },
        topic: { type: 'string' },
        difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
        questions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: true,
            required: ['prompt', 'correctAnswer'],
            properties: {
              id: { type: 'string' },
              type: { type: 'string', enum: ['single', 'multiple', 'boolean', 'fill_blank', 'open'] },
              prompt: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              correctAnswer: {},
              explanation: { type: 'string' },
              topic: { type: 'string' },
            },
          },
        },
      },
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'learning_create_deck',
    source: 'local_fs',
    title: 'Create SM-2 Flashcard Deck',
    description:
      'Create an SM-2 flashcard deck stored in Learning Studio and return its deckId + [[nexus_deck:<id>]] marker so it renders inline in chat.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'cards'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        color: { type: 'string' },
        cards: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['front', 'back'],
            properties: {
              front: { type: 'string' },
              back: { type: 'string' },
              hint: { type: 'string' },
            },
          },
        },
      },
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
];

export function executeLearningTool(
  toolName: string,
  args: Record<string, unknown>,
): ComputerToolResult {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    const repo = new LearningRepository(getDatabase());
    if (toolName === 'learning_create_quiz') {
      const title = String(args.title ?? '').trim();
      const rawQuestions = Array.isArray(args.questions) ? (args.questions as QuizQuestion[]) : [];
      if (!title || rawQuestions.length === 0) {
        return { ...base, ok: false, status: 'error', text: '', error: 'title and non-empty questions are required.', verified: false, durationMs: Date.now() - started };
      }
      const quiz = repo.createQuiz({
        title,
        topic: typeof args.topic === 'string' ? args.topic : undefined,
        difficulty: args.difficulty === 'easy' || args.difficulty === 'hard' ? args.difficulty : 'medium',
        questions: rawQuestions.map((q, idx) => ({ ...q, id: q.id || `q-${idx + 1}`, type: q.type || 'single' })),
      });
      return {
        ...base,
        ok: true,
        status: 'verified',
        text: `Quiz created: ${quiz.title}\n[[nexus_quiz:${quiz.id}]]`,
        raw: { quizId: quiz.id, title: quiz.title, marker: `[[nexus_quiz:${quiz.id}]]` },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'learning_create_deck') {
      const title = String(args.title ?? '').trim();
      const rawCards = Array.isArray(args.cards) ? (args.cards as Array<{ front: string; back: string; hint?: string }>) : [];
      if (!title || rawCards.length === 0) {
        return { ...base, ok: false, status: 'error', text: '', error: 'title and non-empty cards are required.', verified: false, durationMs: Date.now() - started };
      }
      const deck = repo.createDeck({
        title,
        description: typeof args.description === 'string' ? args.description : undefined,
        color: typeof args.color === 'string' ? args.color : undefined,
      });
      const added = repo.addCardsBatch(deck.id, rawCards);
      return {
        ...base,
        ok: true,
        status: 'verified',
        text: `Deck created: ${deck.title} (${added.length} cards)\n[[nexus_deck:${deck.id}]]`,
        raw: { deckId: deck.id, title: deck.title, count: added.length, marker: `[[nexus_deck:${deck.id}]]` },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    return { ...base, ok: false, status: 'error', text: '', error: `Unknown learning tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
  } catch (err) {
    return {
      ...base,
      ok: false,
      status: 'error',
      text: '',
      error: err instanceof Error ? err.message : String(err),
      verified: false,
      durationMs: Date.now() - started,
    };
  }
}
