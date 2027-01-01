import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { withTransaction } from '../../shared/database/db/connection.ts';
import type {
  LearningCardRecord,
  LearningDeckRecord,
  LearningQuizAttemptRecord,
  LearningQuizRecord,
  QuizQuestion,
  Sm2Rating,
} from './learningTypes.ts';
import { rateCard } from './sm2Scheduler.ts';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function csvEscape(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

export function isQuizAnswerCorrect(
  q: Pick<QuizQuestion, 'type' | 'correctAnswer'>,
  userAns: unknown,
): boolean {
  if (q.type === 'multiple' && Array.isArray(q.correctAnswer)) {
    const expected = [...q.correctAnswer].map((v) => String(v).trim()).sort().join('|');
    const actual = Array.isArray(userAns) ? [...userAns].map((v) => String(v).trim()).sort().join('|') : '';
    return expected === actual;
  }
  if (q.type === 'boolean') {
    return String(userAns).toLowerCase() === String(q.correctAnswer).toLowerCase();
  }
  return String(userAns ?? '').trim().toLowerCase() === String(q.correctAnswer ?? '').trim().toLowerCase();
}

export class LearningRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  listDecks(): LearningDeckRecord[] {
    const nowIso = new Date().toISOString();
    const rows = this.db.prepare(`
      SELECT d.*,
        (SELECT COUNT(*) FROM learning_cards c WHERE c.deck_id = d.id) AS card_count,
        (SELECT COUNT(*) FROM learning_cards c WHERE c.deck_id = d.id AND c.due_at <= ?) AS due_count
      FROM learning_decks d
      ORDER BY d.updated_at DESC
    `).all(nowIso) as unknown as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description ?? ''),
      color: String(r.color ?? '#6366F1'),
      tags: safeJsonParse<string[]>(r.tags_json as string, []),
      sourceAssetId: r.source_asset_id ? String(r.source_asset_id) : undefined,
      cardCount: Number(r.card_count ?? 0),
      dueCount: Number(r.due_count ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  getDeck(id: string): LearningDeckRecord | null {
    return this.listDecks().find((d) => d.id === id) ?? null;
  }

  createDeck(input: { title: string; description?: string; color?: string; tags?: string[]; sourceAssetId?: string }): LearningDeckRecord {
    const id = `deck-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO learning_decks (id, title, description, color, tags_json, source_asset_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.title.trim(), input.description ?? '', input.color ?? '#6366F1', JSON.stringify(input.tags ?? []), input.sourceAssetId ?? null, now, now);
    return this.getDeck(id)!;
  }

  updateDeck(id: string, patch: Partial<{ title: string; description: string; color: string; tags: string[] }>): LearningDeckRecord | null {
    const existing = this.getDeck(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE learning_decks SET title = ?, description = ?, color = ?, tags_json = ?, updated_at = ? WHERE id = ?
    `).run(
      patch.title?.trim() ?? existing.title,
      patch.description ?? existing.description,
      patch.color ?? existing.color,
      JSON.stringify(patch.tags ?? existing.tags),
      now,
      id,
    );
    return this.getDeck(id);
  }

  deleteDeck(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM learning_decks WHERE id = ?').run(id).changes) > 0;
  }

  private rowToCard(r: Record<string, unknown>): LearningCardRecord {
    return {
      id: String(r.id),
      deckId: String(r.deck_id),
      front: String(r.front),
      back: String(r.back),
      hint: r.hint ? String(r.hint) : undefined,
      tags: safeJsonParse<string[]>(r.tags_json as string, []),
      reps: Number(r.reps ?? 0),
      intervalDays: Number(r.interval_days ?? 0),
      easeFactor: Number(r.ease_factor ?? 2.5),
      lapses: Number(r.lapses ?? 0),
      dueAt: String(r.due_at),
      lastReviewedAt: r.last_reviewed_at ? String(r.last_reviewed_at) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listCards(deckId: string): LearningCardRecord[] {
    const rows = this.db.prepare('SELECT * FROM learning_cards WHERE deck_id = ? ORDER BY created_at ASC').all(deckId) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToCard(r));
  }

  getCard(id: string): LearningCardRecord | null {
    const row = this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id) as unknown as Record<string, unknown> | undefined;
    return row ? this.rowToCard(row) : null;
  }

  addCardsBatch(deckId: string, cards: Array<{ front: string; back: string; hint?: string; tags?: string[] }>): LearningCardRecord[] {
    const now = new Date().toISOString();
    const created: LearningCardRecord[] = [];
    withTransaction(this.db, () => {
      const stmt = this.db.prepare(`
        INSERT INTO learning_cards (id, deck_id, front, back, hint, tags_json, reps, interval_days, ease_factor, lapses, due_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, 0, 2.5, 0, ?, ?, ?)
      `);
      for (const c of cards) {
        if (!c.front?.trim() || !c.back?.trim()) continue;
        const id = `card-${randomUUID().slice(0, 10)}`;
        stmt.run(id, deckId, c.front.trim(), c.back.trim(), c.hint?.trim() ?? null, JSON.stringify(c.tags ?? []), now, now, now);
        created.push(this.getCard(id)!);
      }
      this.db.prepare('UPDATE learning_decks SET updated_at = ? WHERE id = ?').run(now, deckId);
    });
    return created;
  }

  updateCard(id: string, patch: Partial<{ front: string; back: string; hint: string; tags: string[] }>): LearningCardRecord | null {
    const existing = this.getCard(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db.prepare('UPDATE learning_cards SET front = ?, back = ?, hint = ?, tags_json = ?, updated_at = ? WHERE id = ?').run(
      patch.front?.trim() ?? existing.front,
      patch.back?.trim() ?? existing.back,
      patch.hint !== undefined ? patch.hint : (existing.hint ?? null),
      JSON.stringify(patch.tags ?? existing.tags),
      now,
      id,
    );
    return this.getCard(id);
  }

  deleteCard(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM learning_cards WHERE id = ?').run(id).changes) > 0;
  }

  listDueCards(deckId?: string, limit = 50, nowIso = new Date().toISOString()): LearningCardRecord[] {
    const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
    const rows = deckId
      ? this.db.prepare('SELECT * FROM learning_cards WHERE deck_id = ? AND due_at <= ? ORDER BY due_at ASC LIMIT ?').all(deckId, nowIso, safeLimit)
      : this.db.prepare('SELECT * FROM learning_cards WHERE due_at <= ? ORDER BY due_at ASC LIMIT ?').all(nowIso, safeLimit);
    return (rows as unknown as Array<Record<string, unknown>>).map((r) => this.rowToCard(r));
  }

  reviewCard(id: string, rating: Sm2Rating, nowMs = Date.now()): LearningCardRecord | null {
    const card = this.getCard(id);
    if (!card) return null;
    const next = rateCard(card, rating, nowMs);
    const nowIso = new Date(nowMs).toISOString();
    this.db.prepare(`
      UPDATE learning_cards
      SET reps = ?, interval_days = ?, ease_factor = ?, lapses = ?, due_at = ?, last_reviewed_at = ?, updated_at = ?
      WHERE id = ?
    `).run(next.reps, next.intervalDays, next.easeFactor, next.lapses, next.dueAt, nowIso, nowIso, id);
    return this.getCard(id);
  }

  exportDeck(deckId: string, format: 'csv' | 'json'): string | null {
    const deck = this.getDeck(deckId);
    if (!deck) return null;
    const cards = this.listCards(deckId);
    if (format === 'json') return JSON.stringify({ deck, cards }, null, 2);
    const lines = ['front,back,hint,tags'];
    for (const c of cards) {
      lines.push([c.front, c.back, c.hint ?? '', c.tags.join(' ')].map(csvEscape).join(','));
    }
    return lines.join('\n');
  }

  listQuizzes(): LearningQuizRecord[] {
    const rows = this.db.prepare('SELECT * FROM learning_quizzes ORDER BY created_at DESC').all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      topic: String(r.topic ?? ''),
      difficulty: (r.difficulty as 'easy' | 'medium' | 'hard') ?? 'medium',
      timeLimitSec: r.time_limit_sec ? Number(r.time_limit_sec) : undefined,
      questions: safeJsonParse<QuizQuestion[]>(r.questions_json as string, []),
      sourceAssetId: r.source_asset_id ? String(r.source_asset_id) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  getQuiz(id: string): LearningQuizRecord | null {
    return this.listQuizzes().find((q) => q.id === id) ?? null;
  }

  createQuiz(input: {
    title: string;
    topic?: string;
    difficulty?: 'easy' | 'medium' | 'hard';
    timeLimitSec?: number;
    questions: QuizQuestion[];
    sourceAssetId?: string;
  }): LearningQuizRecord {
    const id = `quiz-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO learning_quizzes (id, title, topic, difficulty, time_limit_sec, questions_json, source_asset_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.title.trim(), input.topic ?? '', input.difficulty ?? 'medium', input.timeLimitSec ?? null, JSON.stringify(input.questions), input.sourceAssetId ?? null, now);
    return this.getQuiz(id)!;
  }

  deleteQuiz(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM learning_quizzes WHERE id = ?').run(id).changes) > 0;
  }

  submitAttempt(quizId: string, answers: Record<string, unknown>): LearningQuizAttemptRecord | null {
    const quiz = this.getQuiz(quizId);
    if (!quiz) return null;
    let score = 0;
    const weakTopics = new Set<string>();
    const wrongIds: string[] = [];

    for (const q of quiz.questions) {
      const userAns = answers[q.id];
      const correct = isQuizAnswerCorrect(q, userAns);
      if (correct) score += 1;
      else {
        wrongIds.push(q.id);
        if (q.topic) weakTopics.add(q.topic);
      }
    }

    const id = `att-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const weakList = [...weakTopics];
    this.db.prepare(`
      INSERT INTO learning_quiz_attempts (id, quiz_id, answers_json, score, max_score, weak_topics_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, quizId, JSON.stringify(answers), score, quiz.questions.length, JSON.stringify(weakList), now);

    return { id, quizId, answers, score, maxScore: quiz.questions.length, weakTopics: weakList, wrongQuestionIds: wrongIds, createdAt: now };
  }

  getAttempt(attemptId: string): LearningQuizAttemptRecord | null {
    const r = this.db.prepare('SELECT * FROM learning_quiz_attempts WHERE id = ?').get(attemptId) as unknown as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      quizId: String(r.quiz_id),
      answers: safeJsonParse<Record<string, unknown>>(r.answers_json as string, {}),
      score: Number(r.score ?? 0),
      maxScore: Number(r.max_score ?? 0),
      weakTopics: safeJsonParse<string[]>(r.weak_topics_json as string, []),
      createdAt: String(r.created_at),
    };
  }
}
