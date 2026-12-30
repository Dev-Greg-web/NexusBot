import type { DatabaseSync } from 'node:sqlite';
import { routeChatStream } from '../router/router.ts';
import { callResolvedMcpTool, resolveNotebookLmTool } from '../workflows/workflowMcpHelper.ts';
import { LearningRepository } from './learningRepo.ts';
import { StudyGuideRepository, saveGeneratedHtmlToVault, saveGeneratedHtmlToVaultAsync } from './studyGuideRepo.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import type { LearningCardRecord, LearningDeckRecord, LearningQuizRecord, QuizQuestion } from './learningTypes.ts';

async function runTextLlm(systemPrompt: string, userPrompt: string, maxTokens = 4096): Promise<string> {
  let raw = '';
  let errMsg = '';
  await routeChatStream(
    {
      botId: 'learning-studio',
      botName: 'Learning Studio',
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: true,
      params: { temperature: 0.35, maxTokens, effort: 'low' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    },
    (ev) => {
      if (ev.type === 'delta') raw = ev.replace ? ev.text : raw + ev.text;
      if (ev.type === 'error') errMsg = ev.message;
    },
  );
  if (errMsg && !raw.trim()) throw new Error(errMsg);
  return raw.trim();
}

function extractJsonObject(text: string): Record<string, unknown> {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Model nie zwrócił poprawnego JSON.');
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

function extractHtmlDocument(text: string): string {
  const fenced = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  const raw = (fenced ? fenced[1] : text).trim();
  const idx = raw.search(/<!doctype html|<html/i);
  return idx >= 0 ? raw.slice(idx) : raw;
}

export async function generateStudyGuide(opts: {
  topic: string;
  context?: string;
  weakTopics?: string[];
  sourceTitle?: string;
  sourceQuizId?: string;
  db?: DatabaseSync;
}): Promise<{ id?: string; title: string; topic: string; markdown: string }> {
  const topic = opts.topic.trim() || opts.sourceTitle?.trim() || 'Przewodnik do nauki';
  const weakHint = opts.weakTopics?.length
    ? `\nSzczególnie pogłęb i wyjaśnij te słabsze obszary ucznia:\n- ${opts.weakTopics.join('\n- ')}`
    : '';
  const ctxHint = opts.context ? `\n\nMateriał źródłowy / wyniki:\n${opts.context.slice(0, 6000)}` : '';
  const markdown = await runTextLlm(
    'Jesteś wybitnym tutorem akademickim. Tworzysz przejrzyste, konkretne przewodniki do nauki w języku polskim w formacie Markdown. ZAWSZE użyj dokładnie tych sekcji H2: ## Przegląd, ## Podsumowanie, ## Kluczowe pojęcia, ## Słowniczek, ## Pytania kontrolne.',
    `Przygotuj bogaty przewodnik do nauki na temat: "${topic}".${weakHint}${ctxHint}`,
  );
  const title = `Przewodnik: ${topic}`;
  if (opts.db) {
    const saved = new StudyGuideRepository(opts.db).create({ title, topic, markdown, sourceQuizId: opts.sourceQuizId });
    return { id: saved.id, title: saved.title, topic: saved.topic, markdown: saved.markdown };
  }
  return { title, topic, markdown };
}

export async function generateQuizForTopic(
  db: DatabaseSync,
  opts: { topic: string; context?: string; difficulty?: 'easy' | 'medium' | 'hard'; count?: number },
): Promise<LearningQuizRecord> {
  const count = Math.min(12, Math.max(4, opts.count ?? 6));
  const raw = await runTextLlm(
    'Zwróć wyłącznie czysty JSON quizu: {"title": string, "topic": string, "difficulty": "easy"|"medium"|"hard", "questions": [{"id": string, "question": string, "options": string[4], "correctIndex": number, "explanation": string, "topic": string}]}. Pytania po polsku, jednoznaczne, z merytorycznym wyjaśnieniem.',
    `Wygeneruj ${count} pytań quizowych na temat: "${opts.topic}".${opts.context ? `\n\nKontekst:\n${opts.context.slice(0, 5000)}` : ''}`,
  );
  const data = extractJsonObject(raw);
  const rawQs = Array.isArray(data.questions) ? data.questions : [];
  const questions: QuizQuestion[] = rawQs
    .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
    .map((q, i) => {
      const options = Array.isArray(q.options) ? q.options.map(String).filter(Boolean).slice(0, 4) : ['A', 'B', 'C', 'D'];
      const correctIdx = Math.min(Math.max(0, options.length - 1), Math.max(0, Number(q.correctIndex ?? 0)));
      const correctAnswer = q.correctAnswer != null ? String(q.correctAnswer) : (options[correctIdx] ?? options[0] ?? '');
      return {
        id: String(q.id ?? `q-${i + 1}`),
        type: 'single' as const,
        prompt: String(q.prompt ?? q.question ?? '').trim(),
        options,
        correctAnswer,
        explanation: q.explanation ? String(q.explanation) : undefined,
        topic: q.topic ? String(q.topic) : undefined,
      };
    })
    .filter((q) => q.prompt.length > 0 && (q.options?.length ?? 0) >= 2);
  if (questions.length === 0) throw new Error('Nie udało się wygenerować pytań quizu.');
  const repo = new LearningRepository(db);
  return repo.createQuiz({
    title: String(data.title ?? `Quiz: ${opts.topic}`).trim(),
    topic: String(data.topic ?? opts.topic).slice(0, 80),
    difficulty: opts.difficulty ?? (data.difficulty === 'easy' || data.difficulty === 'hard' ? data.difficulty : 'medium'),
    questions,
  });
}

export type StudyGuideCreateResult =
  | { kind: 'canvas'; title: string; code: string; assetId?: string }
  | { kind: 'quiz'; quiz: LearningQuizRecord }
  | { kind: 'flashcards'; deck: LearningDeckRecord; cards: LearningCardRecord[] }
  | { kind: 'podcast'; title: string; script: string; source: 'notebooklm' | 'tts' };

export async function createAppFromStudyGuide(
  db: DatabaseSync,
  opts: {
    mode: 'webapp' | 'infographic' | 'quiz' | 'flashcards' | 'podcast' | 'custom';
    title: string;
    topic: string;
    markdown: string;
    customPrompt?: string;
  },
): Promise<StudyGuideCreateResult> {
  const { mode, title, topic, markdown, customPrompt } = opts;
  const snippet = markdown.slice(0, 6000);

  if (mode === 'quiz') {
    const quiz = await generateQuizForTopic(db, { topic: topic || title, context: snippet, count: 6 });
    return { kind: 'quiz', quiz };
  }

  if (mode === 'flashcards') {
    const raw = await runTextLlm(
      'Zwróć wyłącznie czysty JSON talii fiszek: {"title": string, "description": string, "cards": [{"front": string, "back": string, "hint"?: string}]}. Wygeneruj 8 konkretnych fiszek po polsku.',
      `Na podstawie przewodnika "${title}" (${topic}) stwórz fiszki:\n\n${snippet}`,
    );
    const data = extractJsonObject(raw);
    const valid = (Array.isArray(data.cards) ? data.cards : [])
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c) => ({
        front: String(c.front ?? c.question ?? '').trim(),
        back: String(c.back ?? c.answer ?? '').trim(),
        hint: c.hint ? String(c.hint).trim() : undefined,
      }))
      .filter((c) => c.front && c.back);
    if (valid.length === 0) throw new Error('Nie wygenerowano poprawnych fiszek.');
    const repo = new LearningRepository(db);
    const deck = repo.createDeck({ title: String(data.title ?? `Fiszki: ${topic}`).trim(), description: String(data.description ?? '') });
    const cards = repo.addCardsBatch(deck.id, valid);
    return { kind: 'flashcards', deck, cards };
  }

  if (mode === 'podcast') {
    const nbTool = resolveNotebookLmTool(db, 'notebooklm_audio');
    if (nbTool) {
      try {
        const res = await callResolvedMcpTool({
          db,
          toolName: nbTool,
          toolArgs: { format: 'deep_dive', focus_prompt: `Omów temat: ${topic}. ${snippet.slice(0, 1200)}` },
          exprCtx: { input: snippet, inputs: {}, variables: {} },
        });
        if (res.ok && res.output) {
          return {
            kind: 'podcast',
            title: `Podcast: ${topic}`,
            script: typeof res.output === 'string' ? res.output : JSON.stringify(res.output, null, 2),
            source: 'notebooklm',
          };
        }
      } catch {
        // Fallback to local TTS script below
      }
    }
    const script = await runTextLlm(
      'Napisz angażujący, naturalny scenariusz krótkiego podcastu edukacyjnego po polsku (ok. 180-260 słów), gotowy do odczytania przez lektora TTS (bez nawiasów scenicznych i bez markdownu).',
      `Temat: ${topic}\n\nPrzewodnik:\n${snippet}`,
      2048,
    );
    return { kind: 'podcast', title: `Podcast: ${topic}`, script, source: 'tts' };
  }

  const modeDirective =
    mode === 'infographic'
      ? 'Zbuduj efektowną, samodzielną, responsywną infografikę HTML5 + Tailwind CDN + SVG (ciemny styl Matte Obsidian #0A0A0C, karty z metrykami, osią czasu i wizualnymi diagramami).'
      : mode === 'custom' && customPrompt?.trim()
        ? `Zbuduj samodzielną, interaktywną aplikację HTML5 + Tailwind CDN + Vanilla JS dokładnie według opisu użytkownika: "${customPrompt.trim()}". Styl Matte Obsidian (#0A0A0C / #141417 / #3B82F6).`
        : 'Zbuduj nowoczesną, interaktywną stronę WWW / Dashboard edukacyjny HTML5 + Tailwind CDN + Vanilla JS z zakładkami, interaktywnymi fiszkami, mini-quizem i wyszukiwarką pojęć. Styl Matte Obsidian (#0A0A0C / #141417 / #3B82F6).';

  const htmlRaw = await runTextLlm(
    `Zwróć wyłącznie kompletny, działający plik HTML5 (zaczynający się od <!DOCTYPE html>). Użyj Tailwind CSS przez CDN (<script src="https://cdn.tailwindcss.com"></script>). Zero zewnętrznych zależności poza Tailwind CDN. Kod musi działać bez błędów JS w sandboxed iframe.`,
    `${modeDirective}\n\nTemat: ${topic}\nMateriał źródłowy:\n${snippet}`,
    8192,
  );
  const code = extractHtmlDocument(htmlRaw);
  const label = mode === 'infographic' ? `Infografika: ${topic}` : mode === 'custom' ? (customPrompt?.slice(0, 48) || topic) : `Dashboard: ${topic}`;
  const saved = getRuntimeConfig().isCloud
    ? await saveGeneratedHtmlToVaultAsync(db, label, code, customPrompt || `${mode}: ${topic}`)
    : saveGeneratedHtmlToVault(db, label, code, customPrompt || `${mode}: ${topic}`);
  return { kind: 'canvas', title: label, code, assetId: saved.assetId };
}
