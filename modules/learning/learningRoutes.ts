import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { LearningRepository } from './learningRepo.ts';
import { parseFlashcardsFromText, parseQuizFromJson } from './learningImporter.ts';
import { createAppFromStudyGuide, generateQuizForTopic, generateStudyGuide } from './learningStudyGuideService.ts';
import { StudyGuideRepository } from './studyGuideRepo.ts';
import { synthesizePolishMp3 } from './learningTtsHelper.ts';
import type { QuizQuestion, Sm2Rating } from './learningTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleLearningRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/learning')) return false;
  const repo = new LearningRepository(getDatabase());

  if (method === 'GET' && pathname === '/api/learning/decks') {
    sendJson(res, 200, { decks: repo.listDecks() });
    return true;
  }
  if (method === 'POST' && pathname === '/api/learning/decks') {
    const b = await readJsonBody(req);
    const title = String(b.title ?? '').trim();
    if (!title) { sendJson(res, 400, { error: 'Deck title is required.' }); return true; }
    const deck = repo.createDeck({
      title,
      description: typeof b.description === 'string' ? b.description : undefined,
      color: typeof b.color === 'string' ? b.color : undefined,
      tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      sourceAssetId: typeof b.sourceAssetId === 'string' ? b.sourceAssetId : undefined,
    });
    sendJson(res, 201, { deck });
    return true;
  }

  const deckMatch = pathname.match(/^\/api\/learning\/decks\/([^/]+)$/);
  if (deckMatch) {
    if (method === 'PATCH') {
      const b = await readJsonBody(req);
      const updated = repo.updateDeck(deckMatch[1], {
        title: typeof b.title === 'string' ? b.title : undefined,
        description: typeof b.description === 'string' ? b.description : undefined,
        color: typeof b.color === 'string' ? b.color : undefined,
        tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      });
      if (!updated) { sendJson(res, 404, { error: 'Deck not found.' }); return true; }
      sendJson(res, 200, { deck: updated });
      return true;
    }
    if (method === 'DELETE') {
      sendJson(res, 200, { ok: repo.deleteDeck(deckMatch[1]) });
      return true;
    }
  }

  const deckCardsMatch = pathname.match(/^\/api\/learning\/decks\/([^/]+)\/cards$/);
  if (deckCardsMatch) {
    if (method === 'GET') {
      sendJson(res, 200, { cards: repo.listCards(deckCardsMatch[1]) });
      return true;
    }
    if (method === 'POST') {
      const b = await readJsonBody(req);
      const cards = Array.isArray(b.cards) ? (b.cards as Array<{ front: string; back: string; hint?: string; tags?: string[] }>) : [];
      sendJson(res, 201, { cards: repo.addCardsBatch(deckCardsMatch[1], cards) });
      return true;
    }
  }

  const exportMatch = pathname.match(/^\/api\/learning\/decks\/([^/]+)\/export$/);
  if (method === 'GET' && exportMatch) {
    const format = searchParams.get('format') === 'json' ? 'json' : 'csv';
    const data = repo.exportDeck(exportMatch[1], format);
    if (data === null) { sendJson(res, 404, { error: 'Deck not found.' }); return true; }
    res.writeHead(200, {
      'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="deck-${exportMatch[1]}.${format}"`,
      'Cache-Control': 'no-store',
    });
    res.end(data);
    return true;
  }

  if (method === 'GET' && pathname === '/api/learning/due') {
    const deckId = searchParams.get('deckId') ?? undefined;
    const limit = Number(searchParams.get('limit') ?? 50);
    sendJson(res, 200, { cards: repo.listDueCards(deckId, limit) });
    return true;
  }

  const reviewMatch = pathname.match(/^\/api\/learning\/cards\/([^/]+)\/review$/);
  if (method === 'POST' && reviewMatch) {
    const b = await readJsonBody(req);
    const rating = Number(b.rating) as Sm2Rating;
    if (![1, 2, 3, 4].includes(rating)) { sendJson(res, 400, { error: 'rating must be 1, 2, 3, or 4.' }); return true; }
    const card = repo.reviewCard(reviewMatch[1], rating);
    if (!card) { sendJson(res, 404, { error: 'Card not found.' }); return true; }
    sendJson(res, 200, { card });
    return true;
  }

  const cardMatch = pathname.match(/^\/api\/learning\/cards\/([^/]+)$/);
  if (cardMatch) {
    if (method === 'PATCH') {
      const b = await readJsonBody(req);
      const updated = repo.updateCard(cardMatch[1], {
        front: typeof b.front === 'string' ? b.front : undefined,
        back: typeof b.back === 'string' ? b.back : undefined,
        hint: typeof b.hint === 'string' ? b.hint : undefined,
        tags: Array.isArray(b.tags) ? b.tags.map(String) : undefined,
      });
      if (!updated) { sendJson(res, 404, { error: 'Card not found.' }); return true; }
      sendJson(res, 200, { card: updated });
      return true;
    }
    if (method === 'DELETE') {
      sendJson(res, 200, { ok: repo.deleteCard(cardMatch[1]) });
      return true;
    }
  }

  if (method === 'GET' && pathname === '/api/learning/quizzes') {
    sendJson(res, 200, { quizzes: repo.listQuizzes() });
    return true;
  }
  if (method === 'POST' && pathname === '/api/learning/quizzes') {
    const b = await readJsonBody(req);
    const title = String(b.title ?? '').trim();
    const questions = Array.isArray(b.questions) ? (b.questions as QuizQuestion[]) : [];
    if (!title || questions.length === 0) { sendJson(res, 400, { error: 'title and non-empty questions are required.' }); return true; }
    const quiz = repo.createQuiz({
      title,
      topic: typeof b.topic === 'string' ? b.topic : undefined,
      difficulty: b.difficulty === 'easy' || b.difficulty === 'hard' ? b.difficulty : 'medium',
      timeLimitSec: typeof b.timeLimitSec === 'number' ? b.timeLimitSec : undefined,
      questions,
      sourceAssetId: typeof b.sourceAssetId === 'string' ? b.sourceAssetId : undefined,
    });
    sendJson(res, 201, { quiz });
    return true;
  }

  const quizMatch = pathname.match(/^\/api\/learning\/quizzes\/([^/]+)$/);
  if (quizMatch) {
    if (method === 'GET') {
      const quiz = repo.getQuiz(quizMatch[1]);
      if (!quiz) { sendJson(res, 404, { error: 'Quiz not found.' }); return true; }
      sendJson(res, 200, { quiz });
      return true;
    }
    if (method === 'DELETE') {
      sendJson(res, 200, { ok: repo.deleteQuiz(quizMatch[1]) });
      return true;
    }
  }

  const attemptMatch = pathname.match(/^\/api\/learning\/quizzes\/([^/]+)\/attempt$/);
  if (method === 'POST' && attemptMatch) {
    const b = await readJsonBody(req);
    const answers = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;
    const attempt = repo.submitAttempt(attemptMatch[1], answers);
    if (!attempt) { sendJson(res, 404, { error: 'Quiz not found.' }); return true; }
    sendJson(res, 201, { attempt });
    return true;
  }

  const wrongMatch = pathname.match(/^\/api\/learning\/quizzes\/([^/]+)\/flashcards-from-wrong$/);
  if (method === 'POST' && wrongMatch) {
    const b = await readJsonBody(req);
    const quiz = repo.getQuiz(wrongMatch[1]);
    const attempt = typeof b.attemptId === 'string' ? repo.getAttempt(b.attemptId) : null;
    if (!quiz || !attempt) { sendJson(res, 404, { error: 'Quiz or attempt not found.' }); return true; }
    const wrong = quiz.questions.filter((q) => {
      const ans = attempt.answers[q.id];
      return String(ans ?? '').trim().toLowerCase() !== String(q.correctAnswer ?? '').trim().toLowerCase();
    });
    const deck = typeof b.deckId === 'string' && repo.getDeck(b.deckId)
      ? repo.getDeck(b.deckId)!
      : repo.createDeck({ title: `Powtórka: ${quiz.title}`, description: 'Fiszki z błędnych odpowiedzi w quizie.' });
    const cards = repo.addCardsBatch(deck.id, wrong.map((q) => ({
      front: q.prompt,
      back: `${Array.isArray(q.correctAnswer) ? q.correctAnswer.join(', ') : String(q.correctAnswer)}${q.explanation ? `\n${q.explanation}` : ''}`,
      tags: q.topic ? [q.topic] : [],
    })));
    sendJson(res, 201, { deck, cards });
    return true;
  }

  if (method === 'POST' && pathname === '/api/learning/import') {
    const b = await readJsonBody(req);
    const raw = String(b.content ?? '');
    const kind = b.kind === 'quiz' ? 'quiz' : 'flashcards';
    const title = String(b.title ?? 'Imported Set').trim();
    if (kind === 'quiz') {
      const questions = parseQuizFromJson(raw);
      if (questions.length === 0) { sendJson(res, 400, { error: 'No valid quiz questions found.' }); return true; }
      sendJson(res, 201, { quiz: repo.createQuiz({ title, questions }) });
      return true;
    }
    const parsed = parseFlashcardsFromText(raw);
    if (parsed.length === 0) { sendJson(res, 400, { error: 'No valid flashcards found.' }); return true; }
    const deck = repo.createDeck({ title });
    const cards = repo.addCardsBatch(deck.id, parsed);
    sendJson(res, 201, { deck, cards });
    return true;
  }

  if (method === 'POST' && pathname === '/api/learning/quizzes/generate') {
    const b = await readJsonBody(req);
    const topic = String(b.topic ?? '').trim();
    if (!topic) { sendJson(res, 400, { error: 'topic is required.' }); return true; }
    try {
      const quiz = await generateQuizForTopic(getDatabase(), {
        topic,
        context: typeof b.context === 'string' ? b.context : undefined,
        difficulty: b.difficulty === 'easy' || b.difficulty === 'hard' ? b.difficulty : 'medium',
        count: typeof b.count === 'number' ? b.count : undefined,
      });
      sendJson(res, 201, { quiz });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to generate quiz.' });
    }
    return true;
  }

  if (method === 'GET' && pathname === '/api/learning/study-guides') {
    sendJson(res, 200, { guides: new StudyGuideRepository(getDatabase()).list() }); return true;
  }
  const sgDel = pathname.match(/^\/api\/learning\/study-guides\/([^/]+)$/);
  if (method === 'DELETE' && sgDel) {
    sendJson(res, 200, { ok: new StudyGuideRepository(getDatabase()).delete(sgDel[1]) }); return true;
  }
  if (method === 'POST' && pathname === '/api/learning/study-guide') {
    const b = await readJsonBody(req);
    const topic = String(b.topic ?? '').trim();
    if (!topic) { sendJson(res, 400, { error: 'topic is required.' }); return true; }
    try {
      const guide = await generateStudyGuide({
        topic, db: getDatabase(),
        context: typeof b.context === 'string' ? b.context : undefined,
        weakTopics: Array.isArray(b.weakTopics) ? b.weakTopics.map(String) : undefined,
        sourceTitle: typeof b.sourceTitle === 'string' ? b.sourceTitle : undefined,
        sourceQuizId: typeof b.sourceQuizId === 'string' ? b.sourceQuizId : undefined,
      });
      sendJson(res, 200, { guide });
    } catch (err) { sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to generate study guide.' }); }
    return true;
  }

  if (method === 'POST' && pathname === '/api/learning/study-guide/create-app') {
    const b = await readJsonBody(req);
    const mode = String(b.mode ?? 'webapp') as 'webapp' | 'infographic' | 'quiz' | 'flashcards' | 'podcast' | 'custom';
    try {
      const result = await createAppFromStudyGuide(getDatabase(), {
        mode,
        title: String(b.title ?? 'Przewodnik'),
        topic: String(b.topic ?? b.title ?? 'Nauka'),
        markdown: String(b.markdown ?? ''),
        customPrompt: typeof b.customPrompt === 'string' ? b.customPrompt : undefined,
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to create app from study guide.' });
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/learning/tts') {
    const b = await readJsonBody(req);
    const text = String(b.text ?? '').trim();
    if (!text) { sendJson(res, 400, { error: 'text is required.' }); return true; }
    try {
      const mp3 = await synthesizePolishMp3(text, typeof b.voice === 'string' ? b.voice : undefined);
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(mp3.byteLength),
        'Cache-Control': 'no-store',
      });
      res.end(mp3);
    } catch (err) {
      sendJson(res, 503, { error: err instanceof Error ? err.message : 'TTS unavailable' });
    }
    return true;
  }

  return false;
}
