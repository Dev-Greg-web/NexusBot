import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { rateCard } from '../../modules/learning/sm2Scheduler.ts';
import { LearningRepository } from '../../modules/learning/learningRepo.ts';
import { parseFlashcardsFromText, parseQuizFromJson } from '../../modules/learning/learningImporter.ts';
import { executeLearningTool } from '../../modules/learning/learningTools.ts';

describe('Learning Studio (Sprint 3)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-learning-test-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('computes SM-2 intervals for Again, Hard, Good, and Easy', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    const good1 = rateCard({ reps: 0, intervalDays: 0, easeFactor: 2.5, lapses: 0 }, 3, now);
    expect(good1.reps).toBe(1);
    expect(good1.intervalDays).toBe(1);

    const good2 = rateCard(good1, 3, now);
    expect(good2.reps).toBe(2);
    expect(good2.intervalDays).toBe(6);

    const easy = rateCard(good2, 4, now);
    expect(easy.intervalDays).toBeGreaterThan(good2.intervalDays);
    expect(easy.easeFactor).toBeGreaterThan(good2.easeFactor);

    const again = rateCard(easy, 1, now);
    expect(again.reps).toBe(0);
    expect(again.lapses).toBe(1);
    expect(again.intervalDays).toBe(0);
  });

  it('supports deck/card CRUD, due list, quiz attempt, and CSV export escaping', () => {
    const repo = new LearningRepository(getDatabase());
    const deck = repo.createDeck({ title: 'TypeScript', color: '#3B82F6' });
    const cards = repo.addCardsBatch(deck.id, [
      { front: '=SUM(A1)', back: 'Neutralized formula' },
      { front: 'What is JSX?', back: 'Syntax extension for JS' },
    ]);
    expect(cards.length).toBe(2);
    expect(repo.listDueCards(deck.id).length).toBe(2);

    const reviewed = repo.reviewCard(cards[0].id, 3);
    expect(reviewed?.reps).toBe(1);

    const csv = repo.exportDeck(deck.id, 'csv');
    expect(csv).toContain("'=SUM(A1)");

    const quiz = repo.createQuiz({
      title: 'TS Quiz',
      questions: [
        { id: 'q1', type: 'single', prompt: 'Is TS typed?', options: ['Yes', 'No'], correctAnswer: 'Yes', topic: 'basics' },
        { id: 'q2', type: 'boolean', prompt: 'JS runs in browser?', correctAnswer: true, topic: 'runtime' },
      ],
    });
    const att = repo.submitAttempt(quiz.id, { q1: 'Yes', q2: false });
    expect(att?.score).toBe(1);
    expect(att?.maxScore).toBe(2);
    expect(att?.weakTopics).toEqual(['runtime']);
  });

  it('parses flashcards and quizzes via learningImporter', () => {
    const cards = parseFlashcardsFromText('Capital of Poland :: Warsaw\nQ: 2+2?\nA: 4');
    expect(cards.length).toBe(2);
    expect(cards[0]).toEqual({ front: 'Capital of Poland', back: 'Warsaw' });

    const qs = parseQuizFromJson(JSON.stringify([{ prompt: 'Test?', type: 'single', options: ['A', 'B'], correctAnswer: 'A' }]));
    expect(qs.length).toBe(1);
    expect(parseQuizFromJson('not json')).toEqual([]);
  });

  it('creates quiz via executeLearningTool and returns [[nexus_quiz:<id>]] marker', () => {
    const res = executeLearningTool('learning_create_quiz', {
      title: 'Inline Quiz',
      questions: [{ prompt: '2+2?', type: 'single', options: ['3', '4'], correctAnswer: '4' }],
    });
    expect(res.ok).toBe(true);
    const raw = res.raw as { quizId?: string; marker?: string };
    expect(raw.quizId).toBeTruthy();
    expect(raw.marker).toBe(`[[nexus_quiz:${raw.quizId}]]`);
    expect(res.text).toContain(`[[nexus_quiz:${raw.quizId}]]`);
  });
});
