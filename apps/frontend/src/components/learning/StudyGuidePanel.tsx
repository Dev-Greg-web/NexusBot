import React, { useEffect, useState } from 'react';
import {
  BookOpen, ChevronDown, Globe, Headphones, Image, Layers,
  Loader2, Sparkles, Square, Target, Trash2, Volume2, Wand2,
} from 'lucide-react';
import {
  createFromStudyGuideApi,
  deleteStudyGuideApi,
  generateStudyGuideApi,
  listStudyGuidesApi,
  type StudyGuidePayload,
} from '../../utils/learningApi.ts';
import { speakLearningText, stopLearningTts } from '../../utils/learningTts.ts';
import { CanvasPanel } from '../canvas/CanvasPanel.tsx';
import { MarkdownRenderer } from '../chat/MarkdownRenderer.tsx';
import type { StudyGuideRequest } from './QuizPlayer.tsx';

interface StudyGuidePanelProps {
  initialRequest?: StudyGuideRequest | null;
  onOpenQuiz: (quizId: string) => void;
  onOpenFlashcards: (deckId: string) => void;
  onStatsChange?: () => void;
}

export const StudyGuidePanel: React.FC<StudyGuidePanelProps> = ({
  initialRequest,
  onOpenQuiz,
  onOpenFlashcards,
  onStatsChange,
}) => {
  const [topicInput, setTopicInput] = useState(initialRequest?.topic ?? '');
  const [guide, setGuide] = useState<StudyGuidePayload | null>(null);
  const [savedGuides, setSavedGuides] = useState<StudyGuidePayload[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [creatingLabel, setCreatingLabel] = useState<string | null>(null);
  const [canvasState, setCanvasState] = useState<{ title: string; code: string } | null>(null);
  const [podcast, setPodcast] = useState<{ title: string; script: string; source: string } | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const refreshSaved = () => { listStudyGuidesApi().then(setSavedGuides).catch(() => {}); };

  const runGenerate = async (req: StudyGuideRequest) => {
    setLoading(true);
    setError(null);
    setPodcast(null);
    try {
      const generated = await generateStudyGuideApi(req);
      setGuide(generated);
      setTopicInput(generated.topic);
      refreshSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wygenerować przewodnika.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refreshSaved(); }, []);

  useEffect(() => {
    if (initialRequest?.topic) {
      setTopicInput(initialRequest.topic);
      void runGenerate(initialRequest);
    }
  }, [initialRequest]);

  useEffect(() => () => stopLearningTts(), []);

  const handleCreate = async (
    mode: 'webapp' | 'infographic' | 'quiz' | 'flashcards' | 'podcast' | 'custom',
    label: string,
  ) => {
    if (!guide) return;
    setMenuOpen(false);
    setCreatingLabel(label);
    setError(null);
    try {
      const res = await createFromStudyGuideApi({
        mode,
        title: guide.title,
        topic: guide.topic,
        markdown: guide.markdown,
        customPrompt: mode === 'custom' ? customPrompt : undefined,
      });
      if (res.kind === 'canvas') {
        window.dispatchEvent(new CustomEvent('nexus:open-canvas', { detail: { code: res.code, title: res.title } }));
        setCanvasState({ title: res.title, code: res.code });
      } else if (res.kind === 'quiz') {
        onStatsChange?.();
        onOpenQuiz(res.quiz.id);
      } else if (res.kind === 'flashcards') {
        onStatsChange?.();
        onOpenFlashcards(res.deck.id);
      } else if (res.kind === 'podcast') {
        setPodcast({ title: res.title, script: res.script, source: res.source });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wygenerować zasobu.');
    } finally {
      setCreatingLabel(null);
    }
  };

  const togglePodcastSpeak = () => {
    if (!podcast) return;
    if (speaking) {
      stopLearningTts();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    void speakLearningText(podcast.script, () => setSpeaking(false));
  };

  return (
    <div className="flex h-full min-h-[420px] w-full flex-col gap-4 lg:min-h-[540px] lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#141417] p-3">
          <BookOpen className="ml-1 h-4 w-4 shrink-0 text-[#3B82F6]" />
          <input
            type="text"
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && topicInput.trim()) void runGenerate({ topic: topicInput.trim() }); }}
            placeholder="Wpisz temat przewodnika do nauki (np. Architektura Transformerów)..."
            className="min-w-0 w-full flex-1 bg-transparent px-2 py-1 text-base sm:min-w-[200px] sm:text-xs text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          <button
            type="button"
            disabled={loading || !topicInput.trim()}
            onClick={() => void runGenerate({ topic: topicInput.trim() })}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B82F6] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-45 cursor-pointer"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Generuj przewodnik
          </button>

          {guide && (
            <div className="relative">
              <button
                type="button"
                disabled={creatingLabel !== null}
                onClick={() => setMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B82F6]/40 bg-[#3B82F6]/15 px-3.5 py-1.5 text-xs font-semibold text-blue-200 hover:bg-[#3B82F6]/25 disabled:opacity-50 cursor-pointer"
              >
                {creatingLabel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                {creatingLabel ?? 'Stwórz'}
                <ChevronDown className="h-3.5 w-3.5" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-10 z-30 w-72 rounded-2xl border border-white/10 bg-[#1B1B20] p-2 text-xs text-zinc-200 shadow-2xl">
                  {([
                    ['webapp', 'Tworzę aplikację...', 'Strona WWW / Dashboard', Globe, 'text-[#3B82F6]'],
                    ['infographic', 'Tworzę infografikę...', 'Infografika', Image, 'text-violet-400'],
                    ['quiz', 'Tworzę quiz...', 'Quiz', Target, 'text-emerald-400'],
                    ['flashcards', 'Tworzę fiszki...', 'Fiszki', Layers, 'text-amber-400'],
                    ['podcast', 'Tworzę podcast...', 'Podcast Audio', Headphones, 'text-rose-400'],
                  ] as const).map(([mode, busy, label, Icon, cls]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void handleCreate(mode, busy)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-white/10 cursor-pointer"
                    >
                      <Icon className={`h-4 w-4 ${cls}`} />
                      <span>{label}</span>
                    </button>
                  ))}

                  <div className="mt-2 border-t border-white/10 pt-2">
                    <input
                      type="text"
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && customPrompt.trim()) void handleCreate('custom', 'Buduję aplikację...'); }}
                      placeholder="Opisz własną aplikację..."
                      className="w-full rounded-xl border border-white/10 bg-[#0A0A0C] px-2.5 py-2 text-[11.5px] text-zinc-100 outline-none focus:border-[#3B82F6]/60"
                    />
                    <button
                      type="button"
                      disabled={!customPrompt.trim()}
                      onClick={() => void handleCreate('custom', 'Buduję aplikację...')}
                      className="mt-1.5 w-full rounded-xl bg-[#3B82F6] py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
                    >
                      Stwórz w Canvas
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {savedGuides.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/[0.06] bg-[#141417]/80 px-3 py-2 text-[11px]">
            <span className="mr-1 font-medium text-zinc-500">Zapisane:</span>
            {savedGuides.slice(0, 8).map((sg) => (
              <span key={sg.id ?? sg.title} className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 transition ${guide?.id === sg.id ? 'border-[#3B82F6]/50 bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#0A0A0C] text-zinc-300 hover:bg-[#1B1B20]'}`}>
                <button type="button" onClick={() => { setGuide(sg); setTopicInput(sg.topic); setPodcast(null); }} className="max-w-[160px] truncate cursor-pointer">{sg.topic || sg.title}</button>
                {sg.id && (
                  <button type="button" title="Usuń przewodnik" onClick={() => { void deleteStudyGuideApi(sg.id!).then(refreshSaved).catch(() => {}); }} className="text-zinc-500 hover:text-rose-400 cursor-pointer"><Trash2 className="h-3 w-3" /></button>
                )}
              </span>
            ))}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">{error}</div>
        )}

        {podcast && (
          <div className="rounded-2xl border border-rose-500/25 bg-[#141417] p-4 text-xs">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-rose-200">
                <Headphones className="h-4 w-4 text-rose-400" />
                {podcast.title}
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400">{podcast.source}</span>
              </div>
              <button
                type="button"
                onClick={togglePodcastSpeak}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 py-1 text-[11.5px] font-medium text-rose-200 hover:bg-rose-500/30 cursor-pointer"
              >
                {speaking ? <Square className="h-3 w-3 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />}
                {speaking ? 'Zatrzymaj' : 'Odsłuchaj (TTS)'}
              </button>
            </div>
            <p className="whitespace-pre-wrap leading-relaxed text-zinc-300">{podcast.script}</p>
          </div>
        )}

        <div className="flex-1 overflow-auto rounded-2xl border border-white/[0.08] bg-[#141417] p-6">
          {loading ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-[#3B82F6]" />
              <span>Przygotowywanie spersonalizowanego przewodnika do nauki…</span>
            </div>
          ) : guide ? (
            <article className="space-y-3 text-[13px] leading-relaxed text-zinc-200">
              <h2 className="text-lg font-semibold text-zinc-100">{guide.title}</h2>
              <MarkdownRenderer content={guide.markdown} />
            </article>
          ) : (
            <div className="flex h-56 flex-col items-center justify-center gap-2 text-center text-xs text-zinc-400">
              <BookOpen className="h-7 w-7 text-zinc-600" />
              <p className="font-medium text-zinc-300">Wygeneruj Przewodnik do nauki</p>
              <p className="max-w-md text-zinc-500">
                Otrzymasz Przegląd, Podsumowanie, Kluczowe pojęcia, Słowniczek i Pytania kontrolne — a z menu „Stwórz ▾” zamienisz go jednym klikiem w stronę WWW, infografikę, quiz, fiszki lub podcast.
              </p>
            </div>
          )}
        </div>
      </div>

      {canvasState && (
        <CanvasPanel
          code={canvasState.code}
          onChangeCode={(next) => setCanvasState((prev) => (prev ? { ...prev, code: next } : null))}
          onClose={() => setCanvasState(null)}
          title={canvasState.title}
        />
      )}
    </div>
  );
};
