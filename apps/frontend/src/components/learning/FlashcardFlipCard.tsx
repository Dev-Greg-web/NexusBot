import React from 'react';
import { Lightbulb, Volume2 } from 'lucide-react';
import type { LearningCard } from '../../utils/learningApi.ts';

interface FlashcardFlipCardProps {
  card: LearningCard;
  flipped: boolean;
  showHint: boolean;
  onFlip: () => void;
  onToggleHint: (e: React.MouseEvent) => void;
  onSpeak: (text: string, e: React.MouseEvent) => void;
}

export const FlashcardFlipCard: React.FC<FlashcardFlipCardProps> = ({
  card,
  flipped,
  showHint,
  onFlip,
  onToggleHint,
  onSpeak,
}) => (
  <div onClick={onFlip} style={{ perspective: '1000px' }} className="w-full cursor-pointer select-none">
    <div
      style={{
        transformStyle: 'preserve-3d',
        transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
        transition: 'transform 0.5s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className="relative min-h-[270px] w-full"
    >
      <div
        style={{ backfaceVisibility: 'hidden' }}
        className="absolute inset-0 flex flex-col items-center justify-between rounded-2xl border border-white/[0.08] bg-[#141417] p-7 text-center shadow-2xl"
      >
        <div className="flex w-full items-center justify-between">
          <span className="rounded-full border border-white/[0.08] bg-[#1B1B20] px-3 py-0.5 text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
            Pytanie
          </span>
          <div className="flex items-center gap-1.5">
            {card.hint && (
              <button
                type="button"
                onClick={onToggleHint}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200 hover:bg-amber-500/20 cursor-pointer"
              >
                <Lightbulb className="h-3 w-3" /> Podpowiedź
              </button>
            )}
            <button
              type="button"
              onClick={(e) => onSpeak(card.front, e)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5 text-[#3B82F6]" /> Czytaj
            </button>
          </div>
        </div>
        <div className="my-auto py-4">
          <p className="max-w-xl whitespace-pre-wrap text-xl font-semibold leading-relaxed text-zinc-100">{card.front}</p>
          {showHint && card.hint && (
            <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">{card.hint}</p>
          )}
        </div>
        <span className="text-[11px] text-zinc-500">Kliknij kartę lub naciśnij Spację, aby obrócić</span>
      </div>

      <div
        style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
        className="absolute inset-0 flex flex-col items-center justify-between rounded-2xl border border-blue-400/25 bg-gradient-to-br from-[#172554] to-[#0F172A] p-7 text-center shadow-2xl"
      >
        <div className="flex w-full items-center justify-between">
          <span className="rounded-full border border-blue-300/25 bg-blue-500/20 px-3 py-0.5 text-[10.5px] font-medium uppercase tracking-wider text-blue-200">
            Odpowiedź
          </span>
          <button
            type="button"
            onClick={(e) => onSpeak(card.back, e)}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-300/20 bg-white/10 px-2.5 py-1 text-[11px] text-blue-100 hover:bg-white/15 cursor-pointer"
          >
            <Volume2 className="h-3.5 w-3.5" /> Czytaj
          </button>
        </div>
        <p className="my-auto max-w-xl whitespace-pre-wrap py-4 text-lg font-medium leading-relaxed text-blue-50">{card.back}</p>
        <span className="text-[11px] text-blue-200/60">Oceń poniżej: ← Jeszcze się uczę · → Umiem</span>
      </div>
    </div>
  </div>
);
