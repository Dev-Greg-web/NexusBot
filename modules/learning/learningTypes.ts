export type Sm2Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface Sm2State {
  reps: number;
  intervalDays: number;
  easeFactor: number;
  lapses: number;
  dueAt: string;
}

export interface LearningDeckRecord {
  id: string;
  title: string;
  description: string;
  color: string;
  tags: string[];
  sourceAssetId?: string;
  cardCount?: number;
  dueCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface LearningCardRecord {
  id: string;
  deckId: string;
  front: string;
  back: string;
  hint?: string;
  tags: string[];
  reps: number;
  intervalDays: number;
  easeFactor: number;
  lapses: number;
  dueAt: string;
  lastReviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type QuizQuestionType = 'single' | 'multiple' | 'boolean' | 'fill_blank' | 'open';

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  prompt: string;
  options?: string[];
  correctAnswer: string | string[] | boolean;
  explanation?: string;
  topic?: string;
}

export interface LearningQuizRecord {
  id: string;
  title: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  timeLimitSec?: number;
  questions: QuizQuestion[];
  sourceAssetId?: string;
  createdAt: string;
}

export interface LearningQuizAttemptRecord {
  id: string;
  quizId: string;
  answers: Record<string, unknown>;
  score: number;
  maxScore: number;
  weakTopics: string[];
  wrongQuestionIds?: string[];
  createdAt: string;
}
