import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import type { GeminiWorkflowState } from '../../utils/geminiStudioApi';

interface Props {
  workflow: GeminiWorkflowState;
  busy?: boolean;
  onAction?: (action: 'resume_auth' | 'copy_lyria_prompt' | 'open_nexus') => void;
}

function deriveGuide(wf: GeminiWorkflowState, busy: boolean) {
  if (wf.error) return { step: 3, state: 'error' as const, title: 'Uwaga · Gemini Pro Web', instruction: wf.error.slice(0, 140), actionLabel: undefined, action: undefined };
  if (wf.stage === 'awaiting_human_auth') return { step: 0, state: 'awaiting_user' as const, title: 'Krok 0 · Logowanie (ew. VPN)', instruction: 'Zaloguj się w Gemini (w razie blokady regionalnej włącz VPN) i kliknij:', actionLabel: 'Sprawdź i Start', action: 'resume_auth' as const };
  if (wf.stage === 'step_1_concept') return { step: 1, state: 'working' as const, title: 'Krok 1 · Promptbook (Chat)', instruction: wf.autoReadFailed ? 'Czekam na odpowiedź z Gemini Chat (lub wklej ręcznie poniżej).' : 'Wysyłam prompt do Gemini Chat i czekam na odpowiedź…', actionLabel: undefined, action: undefined };
  if (wf.stage === 'step_2_lyria_music') return { step: 2, state: busy ? 'working' as const : 'awaiting_user' as const, title: busy ? 'Krok 3 · Gemini Task' : 'Krok 2 · Muzyka (Lyria 3.5)', instruction: busy ? 'Otwieram nowy czat w trybie Task i wysyłam prompt renderu…' : 'Twoja kolej: skopiuj prompt do Lyria 3.5, wygeneruj .mp3 i wrzuć do NEXUS.', actionLabel: busy ? undefined : 'Kopiuj prompt', action: busy ? undefined : 'copy_lyria_prompt' as const };
  if (wf.stage === 'step_3_task_render') return { step: 3, state: busy ? 'working' as const : 'awaiting_user' as const, title: 'Krok 3 · Render .mp4', instruction: 'Czekam na gotowy plik .mp4 (po zapisie usunę oba czaty).', actionLabel: undefined, action: undefined };
  return { step: 4, state: 'done' as const, title: 'Gotowe!', instruction: 'Gotowe! MP4 i Promptbook.md zapisane w Media Vault.', actionLabel: undefined, action: undefined };
}

export const GeminiWorkflowGuideCard: React.FC<Props> = ({ workflow, busy = false, onAction }) => {
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  const guide = deriveGuide(workflow, busy);
  const currentKey = `${workflow.stage}:${guide.state}`;

  useEffect(() => {
    setStartedAt(Date.now());
    setElapsedSec(0);
  }, [currentKey]);

  useEffect(() => {
    if (guide.state !== 'working') return;
    const t = setInterval(() => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))), 500);
    return () => clearInterval(t);
  }, [guide.state, startedAt]);

  if (dismissedKey === currentKey) return null;

  const tone = guide.state === 'done'
    ? 'border-emerald-400/70 bg-emerald-950/75 text-emerald-50'
    : guide.state === 'error'
      ? 'border-rose-400/70 bg-rose-950/75 text-rose-50'
      : 'border-blue-400/70 bg-blue-950/85 text-white';
  const mm = Math.floor(elapsedSec / 60);
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className={`flex w-full min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-lg ${tone}`} role="status" aria-live="polite">
      <div className="flex min-w-0 flex-1 basis-[220px] items-start gap-2.5">
        {guide.state === 'working' ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-300" />
          : guide.state === 'done' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            : guide.state === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" /> : null}
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <span>{guide.title}</span>
            {guide.state === 'working' && <span className="rounded-full bg-blue-600/60 px-2 py-0.5 font-mono text-[10.5px]">{mm}:{ss}</span>}
          </div>
          <p className="text-xs leading-snug text-slate-100">{guide.instruction}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {guide.actionLabel && guide.action && onAction && (
          <button type="button" onClick={() => onAction(guide.action!)} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-blue-500 cursor-pointer">
            {guide.actionLabel}
          </button>
        )}
        <button type="button" onClick={() => setDismissedKey(currentKey)} aria-label="Zwiń przewodnik" className="rounded-md p-1 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
