import React, { useState } from 'react';
import { BookOpen, Download, Eye, FileText, HelpCircle } from 'lucide-react';
import { downloadViaApi } from '../../utils/apiClient';
import { getMediaDownloadUrl, listMediaAssets, type MediaAsset } from '../../utils/mediaVaultApi.ts';
import { MediaPreviewModal } from '../media/MediaPreviewModal.tsx';
import { QuizPlayer } from '../learning/QuizPlayer.tsx';
import { FlashcardDeck } from '../learning/FlashcardDeck.tsx';

export interface ParsedArtifactMarker {
  kind: 'quiz' | 'deck' | 'media';
  id: string;
}

const MARKER_RE = /\[\[nexus_(quiz|deck|media):([a-zA-Z0-9_-]+)\]\]/g;

export function extractArtifactMarkers(text: string): ParsedArtifactMarker[] {
  const found: ParsedArtifactMarker[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(MARKER_RE)) {
    const key = `${match[1]}:${match[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ kind: match[1] as ParsedArtifactMarker['kind'], id: match[2] });
  }
  return found;
}

export const InlineArtifacts: React.FC<{ content: string }> = ({ content }) => {
  const markers = extractArtifactMarkers(content);
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null);

  if (markers.length === 0) return null;

  const openMedia = async (id: string) => {
    try {
      const assets = await listMediaAssets({ limit: 200 });
      const found = assets.find((a) => a.id === id);
      if (found) setPreviewAsset(found);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mt-3 flex flex-col gap-2.5">
      {markers.map((m) => {
        if (m.kind === 'quiz') {
          return (
            <div key={`quiz-${m.id}`} className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <HelpCircle className="h-3.5 w-3.5" /> Quiz interaktywny
              </div>
              <QuizPlayer quizId={m.id} />
            </div>
          );
        }
        if (m.kind === 'deck') {
          return (
            <div key={`deck-${m.id}`} className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <BookOpen className="h-3.5 w-3.5" /> Fiszki (SM-2)
              </div>
              <FlashcardDeck deckId={m.id} />
            </div>
          );
        }
        return (
          <div key={`media-${m.id}`} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="h-4 w-4 shrink-0 text-sky-400" />
              <span className="truncate font-medium text-zinc-200">Plik Media Vault ({m.id})</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => openMedia(m.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-zinc-200 hover:bg-white/20 cursor-pointer"
              >
                <Eye className="h-3 w-3" /> Podgląd
              </button>
              <button
                type="button"
                onClick={() => { void downloadViaApi(getMediaDownloadUrl(m.id), `media-${m.id}`).catch(() => {}); }}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Download className="h-3 w-3" /> Pobierz
              </button>
            </div>
          </div>
        );
      })}
      <MediaPreviewModal asset={previewAsset} onClose={() => setPreviewAsset(null)} />
    </div>
  );
};
