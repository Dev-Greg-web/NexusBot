import { apiFetch } from './apiClient.ts';

export type Sm2Rating = 1 | 2 | 3 | 4;

export interface LearningDeck {
  id: string;
  title: string;
  description: string;
  color: string;
  tags: string[];
  cardCount?: number;
  dueCount?: number;
}

export interface LearningCard {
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
}

export interface QuizQuestion {
  id: string;
  type: 'single' | 'multiple' | 'boolean' | 'fill_blank' | 'open';
  prompt: string;
  options?: string[];
  correctAnswer: string | string[] | boolean;
  explanation?: string;
  topic?: string;
}

export interface LearningQuiz {
  id: string;
  title: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  timeLimitSec?: number;
  questions: QuizQuestion[];
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const listDecks = () => fetchJson<{ decks: LearningDeck[] }>('/api/learning/decks').then((d) => d.decks);
export const createDeck = (title: string) =>
  fetchJson<{ deck: LearningDeck }>('/api/learning/decks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }),
  }).then((d) => d.deck);
export const listDueCards = (deckId?: string) =>
  fetchJson<{ cards: LearningCard[] }>(`/api/learning/due${deckId ? `?deckId=${encodeURIComponent(deckId)}` : ''}`).then((d) => d.cards);
export const addCardsBatch = (deckId: string, cards: Array<{ front: string; back: string; hint?: string }>) =>
  fetchJson<{ cards: LearningCard[] }>(`/api/learning/decks/${encodeURIComponent(deckId)}/cards`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cards }),
  }).then((d) => d.cards);
export const reviewCard = (cardId: string, rating: Sm2Rating) =>
  fetchJson<{ card: LearningCard }>(`/api/learning/cards/${encodeURIComponent(cardId)}/review`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating }),
  }).then((d) => d.card);
export const listQuizzes = () => fetchJson<{ quizzes: LearningQuiz[] }>('/api/learning/quizzes').then((d) => d.quizzes);
export const submitQuizAttempt = (quizId: string, answers: Record<string, unknown>) =>
  fetchJson<{ attempt: { id: string; score: number; maxScore: number; weakTopics: string[] } }>(
    `/api/learning/quizzes/${encodeURIComponent(quizId)}/attempt`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) },
  ).then((d) => d.attempt);
export const createFlashcardsFromWrong = (quizId: string, attemptId: string) =>
  fetchJson<{ deck: LearningDeck; cards: LearningCard[] }>(
    `/api/learning/quizzes/${encodeURIComponent(quizId)}/flashcards-from-wrong`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attemptId }) },
  );
export const listDeckCards = (deckId: string) =>
  fetchJson<{ cards: LearningCard[] }>(`/api/learning/decks/${encodeURIComponent(deckId)}/cards`).then((d) => d.cards);
export const importLearningContent = (kind: 'flashcards' | 'quiz', title: string, content: string) =>
  fetchJson('/api/learning/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, title, content }),
  });

export interface StudyGuidePayload {
  id?: string;
  title: string;
  topic: string;
  markdown: string;
  createdAt?: string;
  updatedAt?: string;
}

export type StudyGuideAppResult =
  | { kind: 'canvas'; title: string; code: string; assetId?: string }
  | { kind: 'quiz'; quiz: LearningQuiz }
  | { kind: 'flashcards'; deck: LearningDeck; cards: LearningCard[] }
  | { kind: 'podcast'; title: string; script: string; source: 'notebooklm' | 'tts' };

export const generateQuizApi = (payload: { topic: string; context?: string; difficulty?: 'easy' | 'medium' | 'hard'; count?: number }) =>
  fetchJson<{ quiz: LearningQuiz }>('/api/learning/quizzes/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }).then((d) => d.quiz);

export const generateStudyGuideApi = (payload: { topic: string; context?: string; weakTopics?: string[]; sourceTitle?: string; sourceQuizId?: string }) =>
  fetchJson<{ guide: StudyGuidePayload }>('/api/learning/study-guide', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }).then((d) => d.guide);

export const listStudyGuidesApi = () =>
  fetchJson<{ guides: StudyGuidePayload[] }>('/api/learning/study-guides').then((d) => d.guides);

export const deleteStudyGuideApi = (id: string) =>
  fetchJson<{ ok: boolean }>(`/api/learning/study-guides/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const createFromStudyGuideApi = (payload: {
  mode: 'webapp' | 'infographic' | 'quiz' | 'flashcards' | 'podcast' | 'custom';
  title: string;
  topic: string;
  markdown: string;
  customPrompt?: string;
}) =>
  fetchJson<StudyGuideAppResult>('/api/learning/study-guide/create-app', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
