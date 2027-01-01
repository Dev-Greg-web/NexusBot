import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen, Check, CheckCircle2, Download, RotateCcw,
  Shuffle, Sparkles, Target, Undo2, X,
} from 'lucide-react';
import { downloadViaApi } from '../../utils/apiClient';
import {
  generateQuizApi, listDeckCards, listDecks, listDueCards, reviewCard,
  type LearningCard, type LearningDeck,
} from '../../utils/learningApi.ts';
import { speakLearningText, stopLearningTts } from '../../utils/learningTts.ts';
import { FlashcardFlipCard } from './FlashcardFlipCard.tsx';
import type { StudyGuideRequest } from './QuizPlayer.tsx';

interface FlashcardDeckProps {
  deckId?: string;
  onStatsChange?: () => void;
  onOpenQuiz?: (quizId: string) => void;
  onOpenStudyGuide?: (req: StudyGuideRequest) => void;
}

export const FlashcardDeck: React.FC<FlashcardDeckProps> = ({
  deckId, onStatsChange, onOpenQuiz, onOpenStudyGuide,
}) => {
  const [decks, setDecks] = useState<LearningDeck[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>(deckId ?? '');
  const [queue, setQueue] = useState<LearningCard[]>([]);
  const [allSessionCards, setAllSessionCards] = useState<LearningCard[]>([]);
  const [history, setHistory] = useState<Array<{ card: LearningCard; knew: boolean }>>([]);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [trackSm2, setTrackSm2] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const loadCards = useCallback(async (targetDeckId: string) => {
    const dList = await listDecks();
    setDecks(dList);
    let cards = await listDueCards(targetDeckId || undefined);
    if (cards.length === 0 && targetDeckId) cards = await listDeckCards(targetDeckId);
    setQueue(cards);
    setAllSessionCards(cards);
    setHistory([]);
    setFlipped(false);
    setShowHint(false);
  }, []);

  useEffect(() => { if (deckId) setSelectedDeckId(deckId); }, [deckId]);
  useEffect(() => { loadCards(selectedDeckId).catch(() => {}); }, [selectedDeckId, loadCards]);
  useEffect(() => () => stopLearningTts(), []);

  const current = queue[0] ?? null;
  const knownCount = history.filter((h) => h.knew).length;
  const learningList = history.filter((h) => !h.knew);
  const total = Math.max(allSessionCards.length, history.length + queue.length);
  const stepNum = Math.min(history.length + 1, Math.max(1, total));
  const activeDeck = decks.find((d) => d.id === selectedDeckId) ?? null;

  const handleSpeak = (text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (speaking) { stopLearningTts(); setSpeaking(false); return; }
    setSpeaking(true);
    void speakLearningText(text, () => setSpeaking(false));
  };

  const handleGrade = useCallback(async (knew: boolean) => {
    if (!current) return;
    stopLearningTts();
    setSpeaking(false);
    const card = current;
    setQueue((prev) => prev.slice(1));
    setHistory((prev) => [...prev, { card, knew }]);
    setFlipped(false);
    setShowHint(false);
    if (trackSm2) {
      await reviewCard(card.id, knew ? 3 : 1).catch(() => {});
      onStatsChange?.();
    }
  }, [current, trackSm2, onStatsChange]);

  const handleUndo = () => {
    if (history.length === 0) return;
    stopLearningTts();
    const last = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setQueue((prev) => [last.card, ...prev]);
    setFlipped(false);
    setShowHint(false);
  };

  const handleShuffle = () => {
    setQueue((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });
    setFlipped(false);
  };

  const handleStartQuiz = async () => {
    const topic = activeDeck?.title || 'Powtórka z fiszek';
    setBusyAction(true);
    try {
      const context = allSessionCards.slice(0, 12).map((c) => `${c.front}: ${c.back}`).join('\n');
      const quiz = await generateQuizApi({ topic, context, count: 6 });
      onStatsChange?.();
      onOpenQuiz?.(quiz.id);
    } finally {
      setBusyAction(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!current) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') { e.preventDefault(); setFlipped((v) => !v); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); void handleGrade(true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); void handleGrade(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, handleGrade]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedDeckId('')}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${!selectedDeckId ? 'bg-[#3B82F6] text-white' : 'border border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}
          >
            Wszystkie
          </button>
          {decks.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setSelectedDeckId(d.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${selectedDeckId === d.id ? 'bg-[#3B82F6] text-white' : 'border border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}
            >
              {d.title} ({d.cardCount ?? 0})
            </button>
          ))}
        </div>
        {selectedDeckId && (
          <button
            type="button"
            onClick={() => { void downloadViaApi(`/api/learning/decks/${encodeURIComponent(selectedDeckId)}/export?format=csv`, `deck-${selectedDeckId}.csv`).catch(() => {}); }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141417] px-3 py-1.5 text-xs text-zinc-300 hover:bg-[#1B1B20] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        )}
      </div>

      {!current ? (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5 rounded-2xl border border-white/[0.08] bg-[#141417] p-8 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-400" />
          <div>
            <h3 className="text-lg font-semibold text-zinc-100">{history.length > 0 ? 'Świetna robota!' : 'Brak fiszek do powtórki'}</h3>
            <p className="mt-1 text-xs text-zinc-400">
              {history.length > 0
                ? `Opanowano ${knownCount} z ${history.length} fiszek · Do powtórki: ${learningList.length}`
                : 'Wybierz talię powyżej albo wygeneruj nowe fiszki z Workflow lub Przewodnika.'}
            </p>
          </div>
          <div className="grid w-full gap-2.5 sm:grid-cols-2">
            {learningList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const wrong = learningList.map((h) => h.card);
                  setQueue(wrong); setAllSessionCards(wrong); setHistory([]); setFlipped(false);
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" /> Powtórz tylko błędne ({learningList.length})
              </button>
            )}
            <button
              type="button"
              disabled={busyAction || allSessionCards.length === 0}
              onClick={() => void handleStartQuiz()}
              className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-45 cursor-pointer"
            >
              <Target className="h-4 w-4" /> Quiz
            </button>
            <button
              type="button"
              disabled={allSessionCards.length === 0}
              onClick={() => onOpenStudyGuide?.({
                topic: activeDeck?.title || 'Przewodnik z fiszek',
                sourceTitle: activeDeck?.title,
                weakTopics: learningList.map((h) => h.card.front.slice(0, 60)),
                context: allSessionCards.slice(0, 15).map((c) => `- ${c.front}: ${c.back}`).join('\n'),
              })}
              className="flex items-center justify-center gap-2 rounded-xl border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-4 py-3 text-xs font-semibold text-blue-200 hover:bg-[#3B82F6]/20 disabled:opacity-45 cursor-pointer"
            >
              <BookOpen className="h-4 w-4" /> Przewodnik do nauki
            </button>
            <button
              type="button"
              onClick={() => void loadCards(selectedDeckId)}
              className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              <Sparkles className="h-4 w-4" /> Nowy zestaw
            </button>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4">
          <div className="flex w-full items-center justify-between text-xs text-zinc-400">
            <div className="flex items-center gap-3 font-medium">
              <span className="text-zinc-200">{stepNum} / {total}</span>
              <span className="inline-flex items-center gap-1 text-rose-400">● {learningList.length}</span>
              <span className="inline-flex items-center gap-1 text-emerald-400">● {knownCount}</span>
            </div>
            <label className="inline-flex items-center gap-2 text-[11.5px] text-zinc-300 cursor-pointer">
              <input type="checkbox" checked={trackSm2} onChange={(e) => setTrackSm2(e.target.checked)} className="accent-[#3B82F6]" />
              Śledź naukę (SM-2)
            </label>
          </div>

          <FlashcardFlipCard
            card={current}
            flipped={flipped}
            showHint={showHint}
            onFlip={() => setFlipped((v) => !v)}
            onToggleHint={(e) => { e.stopPropagation(); setShowHint((v) => !v); }}
            onSpeak={handleSpeak}
          />

          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141417] px-3 py-2.5 text-xs text-zinc-300 hover:bg-[#1B1B20] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" /> Cofnij
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleGrade(false)}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-5 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 cursor-pointer"
              >
                <X className="h-4 w-4" /> Jeszcze się uczę
              </button>
              <button
                type="button"
                onClick={() => void handleGrade(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-5 py-2.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 cursor-pointer"
              >
                <Check className="h-4 w-4" /> Umiem
              </button>
            </div>

            <button
              type="button"
              disabled={queue.length < 2}
              onClick={handleShuffle}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141417] px-3 py-2.5 text-xs text-zinc-300 hover:bg-[#1B1B20] disabled:opacity-35 cursor-pointer"
            >
              <Shuffle className="h-3.5 w-3.5" /> Shuffle
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
