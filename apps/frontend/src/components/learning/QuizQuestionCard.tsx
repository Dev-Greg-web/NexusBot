import React from 'react';
import { ChevronDown, Lightbulb } from 'lucide-react';
import type { QuizQuestion } from '../../utils/learningApi.ts';
import { isQuestionCorrect } from './QuizSummaryView.tsx';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

interface QuizQuestionCardProps {
  question: QuizQuestion;
  selected: string;
  isChecked: boolean;
  showHint: boolean;
  onToggleHint: () => void;
  onSelectOption: (opt: string) => void;
  onChangeText: (val: string) => void;
  onCheckText: () => void;
}

export const QuizQuestionCard: React.FC<QuizQuestionCardProps> = ({
  question: q,
  selected,
  isChecked,
  showHint,
  onToggleHint,
  onSelectOption,
  onChangeText,
  onCheckText,
}) => {
  const correctStr = String(q.correctAnswer ?? '').trim();
  const isCorrect = isChecked && isQuestionCorrect(q, selected);

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-5 text-xs">
      <p className="mb-4 text-[14.5px] font-medium leading-relaxed text-zinc-100">{q.prompt}</p>

      {q.options && q.options.length > 0 ? (
        <div className="grid gap-2.5">
          {q.options.map((opt, idx) => {
            const isSelected = selected === opt;
            const isOptCorrect = opt.trim().toLowerCase() === correctStr.toLowerCase();
            let cls = 'border-white/[0.08] bg-[#0A0A0C]/80 text-zinc-200 hover:border-[#3B82F6]/50 hover:bg-[#3B82F6]/10';
            if (isChecked) {
              if (isOptCorrect) cls = 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100';
              else if (isSelected) cls = 'border-rose-500/60 bg-rose-500/15 text-rose-100';
            }
            return (
              <div key={opt} className="space-y-1.5">
                <button
                  type="button"
                  disabled={isChecked}
                  onClick={() => onSelectOption(opt)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-[12.5px] transition cursor-pointer disabled:cursor-default ${cls}`}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/10 font-semibold">
                    {OPTION_LETTERS[idx] ?? idx + 1}
                  </span>
                  <span className="min-w-0 flex-1">{opt}</span>
                  {isChecked && isOptCorrect && <span className="text-[11px] font-semibold text-emerald-300">✓ Dobrze</span>}
                  {isChecked && isSelected && !isOptCorrect && <span className="text-[11px] font-semibold text-rose-300">✗ Nie całkiem</span>}
                </button>
                {isChecked && isSelected && q.explanation && (
                  <p className={`rounded-lg px-3 py-2 text-[11.5px] leading-relaxed ${isCorrect ? 'bg-emerald-950/40 text-emerald-200/90' : 'bg-rose-950/40 text-rose-200/90'}`}>
                    {q.explanation}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            type="text"
            value={selected}
            disabled={isChecked}
            onChange={(e) => onChangeText(e.target.value)}
            placeholder="Twoja odpowiedź..."
            className="flex-1 rounded-xl border border-white/10 bg-[#0A0A0C] px-3 py-2 text-zinc-100 outline-none focus:border-[#3B82F6]/60"
          />
          {!isChecked && (
            <button type="button" onClick={onCheckText} className="rounded-xl bg-[#3B82F6] px-4 py-2 font-medium text-white hover:bg-blue-500 cursor-pointer">
              Sprawdź
            </button>
          )}
        </div>
      )}

      {!isChecked && (q.explanation || q.topic) && (
        <div className="mt-4">
          <button
            type="button"
            onClick={onToggleHint}
            className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-amber-300/90 hover:text-amber-200 cursor-pointer"
          >
            <Lightbulb className="h-3.5 w-3.5" />
            Podpowiedź
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showHint ? 'rotate-180' : ''}`} />
          </button>
          {showHint && (
            <p className="mt-2 rounded-xl border border-amber-500/25 bg-amber-950/25 px-3 py-2 text-[11.5px] text-amber-200/90">
              {q.topic ? `Obszar: ${q.topic}. ` : ''}
              {q.explanation ? q.explanation.slice(0, 140) : 'Zwróć uwagę na kluczowe pojęcie w pytaniu.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
