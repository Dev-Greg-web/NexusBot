import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient.ts';
import {
  createFlashcardsFromWrong,
  generateQuizApi,
  listQuizzes,
  submitQuizAttempt,
  type LearningQuiz,
} from '../../utils/learningApi.ts';
import { QuizQuestionCard } from './QuizQuestionCard.tsx';
import { isQuestionCorrect, QuizSummaryView } from './QuizSummaryView.tsx';

export interface StudyGuideRequest {
  topic: string;
  context?: string;
  weakTopics?: string[];
  sourceTitle?: string;
}

interface QuizPlayerProps {
  quizId?: string;
  onOpenFlashcards?: (deckId: string) => void;
  onOpenStudyGuide?: (req: StudyGuideRequest) => void;
  onStatsChange?: () => void;
}

export const QuizPlayer: React.FC<QuizPlayerProps> = ({
  quizId, onOpenFlashcards, onOpenStudyGuide, onStatsChange,
}) => {
  const [quizzes, setQuizzes] = useState<LearningQuiz[]>([]);
  const [active, setActive] = useState<LearningQuiz | null>(null);
  const [loading, setLoading] = useState(Boolean(quizId));
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [showHint, setShowHint] = useState(false);
  const [result, setResult] = useState<{ id: string; score: number; maxScore: number; weakTopics: string[] } | null>(null);
  const [busyAction, setBusyAction] = useState<'flashcards' | 'guide' | 'quiz' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const startQuiz = (q: LearningQuiz) => {
    setActive(q);
    setCurrentIdx(0);
    setAnswers({});
    setCheckedMap({});
    setShowHint(false);
    setResult(null);
    setActionError(null);
  };

  useEffect(() => {
    listQuizzes().then(setQuizzes).catch(() => {});
    if (!quizId) return;
    setLoading(true);
    apiFetch(`/api/learning/quizzes/${encodeURIComponent(quizId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const found = data?.quiz ?? data ?? null;
        if (found?.id) startQuiz(found);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [quizId]);

  const handleFinish = async () => {
    if (!active) return;
    try {
      const att = await submitQuizAttempt(active.id, answers);
      setResult(att);
      onStatsChange?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nie udało się zapisać wyniku.');
    }
  };

  const handleCreateFlashcards = async () => {
    if (!active || !result) return;
    setBusyAction('flashcards');
    setActionError(null);
    try {
      const res = await createFlashcardsFromWrong(active.id, result.id);
      onStatsChange?.();
      onOpenFlashcards?.(res.deck.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nie udało się utworzyć fiszek.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateStudyGuide = () => {
    if (!active) return;
    const wrong = active.questions.filter((q) => !isQuestionCorrect(q, answers[q.id]));
    const weakTopics = wrong.map((q) => q.topic || q.prompt.slice(0, 70));
    const context = wrong
      .map((q) => `Pytanie: ${q.prompt}\nPoprawna odpowiedź: ${String(q.correctAnswer)}${q.explanation ? `\nWyjaśnienie: ${q.explanation}` : ''}`)
      .join('\n\n');
    onOpenStudyGuide?.({ topic: active.topic || active.title, sourceTitle: active.title, weakTopics, context });
  };

  const handleGenerateNextQuiz = async () => {
    if (!active) return;
    setBusyAction('quiz');
    setActionError(null);
    try {
      const created = await generateQuizApi({
        topic: active.topic || active.title,
        difficulty: active.difficulty,
        count: Math.max(5, active.questions.length),
      });
      setQuizzes((prev) => [created, ...prev]);
      startQuiz(created);
      onStatsChange?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nie udało się wygenerować kolejnego quizu.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-8 text-center text-xs text-zinc-400">Ładowanie quizu…</div>;
  }

  if (!active) {
    return (
      <div className="mx-auto grid w-full max-w-3xl gap-2.5">
        {quizzes.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-10 text-center text-xs text-zinc-400">
            Brak quizów. Wygeneruj quiz w Workflow, Przewodniku lub zaimportuj JSON w zakładce Import.
          </div>
        ) : (
          quizzes.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => startQuiz(q)}
              className="flex items-center justify-between rounded-2xl border border-white/[0.08] bg-[#141417] px-4 py-3.5 text-left text-xs transition hover:border-[#3B82F6]/45 hover:bg-[#1B1B20] cursor-pointer"
            >
              <div>
                <p className="font-semibold text-zinc-100">{q.title}</p>
                {q.topic && <p className="mt-0.5 text-[11px] text-zinc-400">{q.topic}</p>}
              </div>
              <span className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1 text-[11px] text-zinc-300">
                {q.questions.length} pytań · {q.difficulty}
              </span>
            </button>
          ))
        )}
      </div>
    );
  }

  if (result) {
    return (
      <QuizSummaryView
        quiz={active}
        answers={answers}
        busyAction={busyAction}
        actionError={actionError}
        onCreateFlashcards={() => void handleCreateFlashcards()}
        onCreateStudyGuide={handleCreateStudyGuide}
        onGenerateNextQuiz={() => void handleGenerateNextQuiz()}
        onRetry={() => startQuiz(active)}
        onBackToList={() => setActive(null)}
      />
    );
  }

  const total = active.questions.length;
  const q = active.questions[currentIdx];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold text-zinc-100">{active.title}</h4>
          <p className="text-[11px] text-zinc-400">Pytanie {currentIdx + 1} / {total}</p>
        </div>
        <button type="button" onClick={() => setActive(null)} className="text-xs text-zinc-400 hover:text-white cursor-pointer">
          ← Lista
        </button>
      </div>

      <div className="flex gap-1.5" role="progressbar" aria-valuenow={currentIdx + 1} aria-valuemax={total}>
        {active.questions.map((item, idx) => {
          const checked = Boolean(checkedMap[item.id]);
          const ok = checked && isQuestionCorrect(item, answers[item.id]);
          const tone = checked ? (ok ? 'bg-emerald-500' : 'bg-rose-500') : idx === currentIdx ? 'bg-[#3B82F6]' : 'bg-white/10';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => { setCurrentIdx(idx); setShowHint(false); }}
              title={`Pytanie ${idx + 1}`}
              className={`h-2 flex-1 rounded-full transition-all cursor-pointer ${tone}`}
            />
          );
        })}
      </div>

      <QuizQuestionCard
        question={q}
        selected={answers[q.id] ?? ''}
        isChecked={Boolean(checkedMap[q.id])}
        showHint={showHint}
        onToggleHint={() => setShowHint((v) => !v)}
        onSelectOption={(opt) => {
          setAnswers((prev) => ({ ...prev, [q.id]: opt }));
          setCheckedMap((prev) => ({ ...prev, [q.id]: true }));
        }}
        onChangeText={(val) => setAnswers((prev) => ({ ...prev, [q.id]: val }))}
        onCheckText={() => setCheckedMap((prev) => ({ ...prev, [q.id]: true }))}
      />

      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={currentIdx === 0}
          onClick={() => { setCurrentIdx((i) => Math.max(0, i - 1)); setShowHint(false); }}
          className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#141417] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#1B1B20] disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Wstecz
        </button>

        {currentIdx < total - 1 ? (
          <button
            type="button"
            onClick={() => { setCurrentIdx((i) => Math.min(total - 1, i + 1)); setShowHint(false); }}
            className="inline-flex items-center gap-1 rounded-xl bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
          >
            Dalej <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleFinish()}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer"
          >
            Zakończ
          </button>
        )}
      </div>
    </div>
  );
};
