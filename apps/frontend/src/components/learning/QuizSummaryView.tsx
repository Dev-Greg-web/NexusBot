import React from 'react';
import { BookOpen, CheckCircle2, Loader2, RotateCcw, Sparkles, Target, XCircle } from 'lucide-react';
import type { LearningQuiz, QuizQuestion } from '../../utils/learningApi.ts';

interface QuizSummaryViewProps {
  quiz: LearningQuiz;
  answers: Record<string, string>;
  busyAction: 'flashcards' | 'guide' | 'quiz' | null;
  actionError: string | null;
  onCreateFlashcards: () => void;
  onCreateStudyGuide: () => void;
  onGenerateNextQuiz: () => void;
  onRetry: () => void;
  onBackToList?: () => void;
}

export function isQuestionCorrect(q: QuizQuestion, ans: string | undefined): boolean {
  if (!ans || !ans.trim()) return false;
  return ans.trim().toLowerCase() === String(q.correctAnswer ?? '').trim().toLowerCase();
}

export const QuizSummaryView: React.FC<QuizSummaryViewProps> = ({
  quiz, answers, busyAction, actionError,
  onCreateFlashcards, onCreateStudyGuide, onGenerateNextQuiz, onRetry, onBackToList,
}) => {
  const total = quiz.questions.length;
  const correctList = quiz.questions.filter((q) => isQuestionCorrect(q, answers[q.id]));
  const skippedList = quiz.questions.filter((q) => !(answers[q.id] ?? '').trim());
  const wrongList = quiz.questions.filter((q) => Boolean((answers[q.id] ?? '').trim()) && !isQuestionCorrect(q, answers[q.id]));
  const pct = total > 0 ? Math.round((correctList.length / total) * 100) : 0;
  const circumference = Math.PI * 44;
  const dashOffset = circumference * (1 - pct / 100);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-6">
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-between">
          <svg viewBox="0 0 120 72" className="h-24 w-40 shrink-0 overflow-visible">
            <path d="M 16 60 A 44 44 0 0 1 104 60" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="10" strokeLinecap="round" />
            <path
              d="M 16 60 A 44 44 0 0 1 104 60"
              fill="none"
              stroke={pct >= 70 ? '#10B981' : pct >= 40 ? '#F59E0B' : '#F43F5E'}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-700"
            />
            <text x="60" y="49" textAnchor="middle" className="fill-zinc-100 text-[18px] font-bold">{correctList.length}/{total}</text>
            <text x="60" y="64" textAnchor="middle" className="fill-zinc-400 text-[9px]">Poprawne ({pct}%)</text>
          </svg>

          <div className="flex-1 space-y-2 text-center sm:text-left">
            <h3 className="text-base font-semibold text-zinc-100">{quiz.title}</h3>
            <div className="flex flex-wrap justify-center gap-2 text-xs sm:justify-start">
              <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">✓ Poprawne: {correctList.length}</span>
              <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300">✗ Błędne: {wrongList.length}</span>
              <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-zinc-400">Pominięte: {skippedList.length}</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1 sm:justify-start">
              <button type="button" onClick={onRetry} className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer">
                Rozwiąż ponownie
              </button>
              {onBackToList && (
                <button type="button" onClick={onBackToList} className="rounded-xl border border-white/10 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer">
                  ← Lista quizów
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-emerald-500/20 bg-[#141417] p-4">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> Mocne strony ({correctList.length})
          </div>
          {correctList.length === 0 ? (
            <p className="text-xs text-zinc-500">Brak poprawnych odpowiedzi w tej próbie.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-zinc-300">
              {correctList.slice(0, 6).map((q) => (
                <li key={q.id} className="truncate">• {q.topic ? `${q.topic}: ` : ''}{q.prompt}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-rose-500/20 bg-[#141417] p-4">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-rose-300">
            <XCircle className="h-4 w-4" /> Do powtórzenia ({wrongList.length + skippedList.length})
          </div>
          {wrongList.length + skippedList.length === 0 ? (
            <p className="text-xs text-emerald-300/90">Świetnie! Wszystkie odpowiedzi poprawne.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {[...wrongList, ...skippedList].slice(0, 5).map((q) => (
                <li key={q.id} className="rounded-lg bg-white/[0.03] p-2">
                  <p className="font-medium text-zinc-200">{q.prompt}</p>
                  <p className="mt-0.5 text-[11px] text-emerald-300/90">Poprawna: {String(q.correctAnswer)}</p>
                  {q.explanation && <p className="mt-0.5 text-[11px] text-zinc-400">{q.explanation}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
          <Sparkles className="h-3.5 w-3.5 text-[#3B82F6]" /> Kontynuuj naukę
        </div>
        {actionError && <p className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">{actionError}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            disabled={busyAction !== null || wrongList.length + skippedList.length === 0}
            onClick={onCreateFlashcards}
            className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/[0.08] bg-[#141417] p-4 text-left transition hover:border-amber-400/40 hover:bg-[#1B1B20] disabled:opacity-45 cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              {busyAction === 'flashcards' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              ↻ Fiszki z błędów
            </div>
            <p className="text-[11px] text-zinc-400">Utwórz talię z błędnych pytań i od razu ją przećwicz.</p>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onCreateStudyGuide}
            className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/[0.08] bg-[#141417] p-4 text-left transition hover:border-[#3B82F6]/45 hover:bg-[#1B1B20] disabled:opacity-45 cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#3B82F6]">
              {busyAction === 'guide' ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
              📖 Przewodnik do nauki
            </div>
            <p className="text-[11px] text-zinc-400">Spersonalizowany przewodnik skupiony na słabszych obszarach.</p>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onGenerateNextQuiz}
            className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/[0.08] bg-[#141417] p-4 text-left transition hover:border-emerald-400/40 hover:bg-[#1B1B20] disabled:opacity-45 cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              {busyAction === 'quiz' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Target className="h-4 w-4" />}
              🎯 Kolejny quiz
            </div>
            <p className="text-[11px] text-zinc-400">Wygeneruj nowy zestaw pytań na temat: {quiz.topic || quiz.title}.</p>
          </button>
        </div>
      </div>
    </div>
  );
};
