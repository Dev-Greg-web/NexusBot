import React, { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Clock, Layers } from 'lucide-react';
import { FlashcardDeck } from './FlashcardDeck.tsx';
import { QuizPlayer, type StudyGuideRequest } from './QuizPlayer.tsx';
import { StudyGuidePanel } from './StudyGuidePanel.tsx';
import { importLearningContent, listDecks, listQuizzes } from '../../utils/learningApi.ts';
import type { LearningNavTarget } from '../../hooks/useCrossViewNavigation.ts';

interface LearningStudioPanelProps {
  initialTarget?: LearningNavTarget | null;
}

export const LearningStudioPanel: React.FC<LearningStudioPanelProps> = ({ initialTarget }) => {
  const [tab, setTab] = useState<'flashcards' | 'quizzes' | 'guide' | 'import'>('flashcards');
  const [selectedQuizId, setSelectedQuizId] = useState<string | undefined>(undefined);
  const [selectedDeckId, setSelectedDeckId] = useState<string | undefined>(undefined);
  const [guideRequest, setGuideRequest] = useState<StudyGuideRequest | null>(null);
  const [importKind, setImportKind] = useState<'flashcards' | 'quiz'>('flashcards');
  const [importTitle, setImportTitle] = useState('');
  const [importText, setImportText] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [stats, setStats] = useState({ due: 0, totalCards: 0, decks: 0, quizzes: 0 });

  const loadStats = () => {
    Promise.all([listDecks(), listQuizzes()])
      .then(([decks, quizzes]) => {
        setStats({
          due: decks.reduce((s, d) => s + (d.dueCount ?? 0), 0),
          totalCards: decks.reduce((s, d) => s + (d.cardCount ?? 0), 0),
          decks: decks.length,
          quizzes: quizzes.length,
        });
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadStats();
  }, [tab]);

  useEffect(() => {
    if (!initialTarget) return;
    setTab(initialTarget.tab);
    if (initialTarget.tab === 'quizzes' && initialTarget.id) setSelectedQuizId(initialTarget.id);
    if (initialTarget.tab === 'flashcards' && initialTarget.id) setSelectedDeckId(initialTarget.id);
  }, [initialTarget]);

  const handleOpenFlashcards = (deckId: string) => {
    setSelectedDeckId(deckId);
    setTab('flashcards');
  };

  const handleOpenQuiz = (quizId: string) => {
    setSelectedQuizId(quizId);
    setTab('quizzes');
  };

  const handleOpenStudyGuide = (req: StudyGuideRequest) => {
    setGuideRequest({ ...req });
    setTab('guide');
  };

  const handleImport = async () => {
    setStatus(null);
    try {
      await importLearningContent(importKind, importTitle || 'Import', importText);
      setStatus('Zaimportowano pomyślnie!');
      setImportText('');
      loadStats();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Błąd importu');
    }
  };

  const kpis = [
    { label: 'Do powtórki dziś', value: stats.due, Icon: Clock, tone: 'text-amber-300' },
    { label: 'Wszystkie fiszki', value: stats.totalCards, Icon: BookOpen, tone: 'text-[#3B82F6]' },
    { label: 'Talie', value: stats.decks, Icon: Layers, tone: 'text-violet-300' },
    { label: 'Quizy', value: stats.quizzes, Icon: CheckCircle2, tone: 'text-emerald-300' },
  ];

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-auto bg-[#0A0A0C] p-3 text-zinc-100 sm:gap-5 sm:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map(({ label, value, Icon, tone }) => (
            <div key={label} className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-zinc-400">{label}</span>
                <Icon className={`h-4 w-4 ${tone}`} />
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100">{value}</p>
            </div>
          ))}
        </div>

        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-white/[0.08] pb-3 sm:flex-wrap sm:overflow-visible">
          {([
            ['flashcards', 'Fiszki (SM-2)'],
            ['quizzes', 'Quizy'],
            ['guide', 'Przewodnik do nauki'],
            ['import', 'Import / NotebookLM'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tab === key
                  ? 'bg-[#3B82F6] text-white'
                  : 'border border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1">
          {tab === 'flashcards' && (
            <FlashcardDeck
              deckId={selectedDeckId}
              onStatsChange={loadStats}
              onOpenQuiz={handleOpenQuiz}
              onOpenStudyGuide={handleOpenStudyGuide}
            />
          )}
          {tab === 'quizzes' && (
            <QuizPlayer
              quizId={selectedQuizId}
              onOpenFlashcards={handleOpenFlashcards}
              onOpenStudyGuide={handleOpenStudyGuide}
              onStatsChange={loadStats}
            />
          )}
          {tab === 'guide' && (
            <StudyGuidePanel
              initialRequest={guideRequest}
              onOpenQuiz={handleOpenQuiz}
              onOpenFlashcards={handleOpenFlashcards}
              onStatsChange={loadStats}
            />
          )}
          {tab === 'import' && (
            <div className="flex max-w-xl flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#141417] p-5 text-xs">
              <select
                value={importKind}
                onChange={(e) => setImportKind(e.target.value === 'quiz' ? 'quiz' : 'flashcards')}
                className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-2 outline-none focus:border-[#3B82F6]/60"
              >
                <option value="flashcards">Fiszki (front :: back lub JSON)</option>
                <option value="quiz">Quiz (JSON)</option>
              </select>
              <input
                type="text"
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder="Tytuł talii lub quizu"
                className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-2 outline-none focus:border-[#3B82F6]/60"
              />
              <textarea
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="Wklej fiszki (Pytanie :: Odpowiedź) lub JSON z NotebookLM..."
                className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-2 font-mono outline-none focus:border-[#3B82F6]/60"
              />
              <button
                type="button"
                onClick={handleImport}
                className="self-start rounded-xl bg-[#3B82F6] px-4 py-2 font-medium text-white hover:bg-blue-500 cursor-pointer"
              >
                Importuj
              </button>
              {status && <p className="text-zinc-300">{status}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
