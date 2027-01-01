import React, { useState } from 'react';
import { CheckCircle2, Copy, FileText, Film, Music, RefreshCw, Sparkles, UploadCloud } from 'lucide-react';
import {
  advanceGeminiStage2Api, advanceGeminiStage3Api, finalizeGeminiWorkflowApi,
  resumeGeminiAuthApi, uploadGeminiWorkflowFileApi, type GeminiWorkflowState,
} from '../../utils/geminiStudioApi';
import { GeminiWorkflowCompleted } from './GeminiWorkflowCompleted';
import { GeminiWorkflowGuideCard } from './GeminiWorkflowGuideCard';
import { MarkdownRenderer } from '../chat/MarkdownRenderer';

interface Props {
  workflow: GeminiWorkflowState;
  onUpdate: (next: GeminiWorkflowState) => void;
  onCompleted?: (next: GeminiWorkflowState) => void;
}

const STAGES: Array<{ id: string; label: string }> = [
  { id: 'awaiting_human_auth', label: '0. VPN / Sesja' },
  { id: 'step_1_concept', label: '1. Promptbook' },
  { id: 'step_2_lyria_music', label: '2. Muzyka (.mp3)' },
  { id: 'step_3_task_render', label: '3. Render (.mp4)' },
  { id: 'completed', label: 'Gotowe' },
];

export const GeminiWebWorkflowRunner: React.FC<Props> = ({ workflow, onUpdate, onCompleted }) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fallbackResponse, setFallbackResponse] = useState('');
  const [showPromptbook, setShowPromptbook] = useState(false);
  const [uploadedMusicName, setUploadedMusicName] = useState<string | undefined>();
  const [uploadedVideoPath, setUploadedVideoPath] = useState<string | undefined>(workflow.rawVideoPath);
  const [uploadedVideoName, setUploadedVideoName] = useState<string | undefined>();
  const [dragOver, setDragOver] = useState<'music' | 'video' | null>(null);

  const stageIdx = STAGES.findIndex((s) => s.id === workflow.stage);
  const pbUrl = workflow.promptbookPreviewUrl ?? workflow.promptbookDownloadUrl;

  const copyText = async (label: string, text?: string) => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setMsg(`Skopiowano: ${label}`);
  };

  const applyResult = (res: { ok: boolean; workflow?: GeminiWorkflowState; error?: string }, doneCb = false) => {
    if (res.ok && res.workflow) {
      onUpdate(res.workflow);
      setMsg(null);
      if (doneCb && res.workflow.stage === 'completed') onCompleted?.(res.workflow);
    } else setMsg(res.error ?? 'Operacja nie powiodła się.');
  };

  // Uploading .mp3/.wav IMMEDIATELY advances to Stage 3 (opens new chat -> clicks Task -> pastes prompt + sends)
  const handleMusicUploadAndAdvance = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setMsg('Zapisuję muzykę i uruchamiam tryb Task w Gemini…');
    try {
      const up = await uploadGeminiWorkflowFileApi(workflow.projectId, 'music', file);
      if (!up.ok || !up.filePath) { setMsg(up.error ?? 'Błąd przesyłania pliku audio.'); return; }
      setUploadedMusicName(up.fileName ?? file.name);
      const next = await advanceGeminiStage3Api(workflow.projectId, { musicFilePath: up.filePath, autoDetectDownload: false });
      applyResult(next);
    } finally { setBusy(false); }
  };

  const handleVideoUpload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadGeminiWorkflowFileApi(workflow.projectId, 'video', file);
      if (!up.ok || !up.filePath) { setMsg(up.error ?? 'Błąd przesyłania pliku wideo.'); return; }
      setUploadedVideoPath(up.filePath);
      setUploadedVideoName(up.fileName ?? file.name);
      setMsg(`Dodano wideo: ${up.fileName ?? file.name}`);
    } finally { setBusy(false); }
  };

  const btnPri = 'inline-flex w-full sm:w-auto min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-[14px] font-semibold text-white shadow-lg transition hover:bg-blue-500 disabled:opacity-40 cursor-pointer text-center whitespace-normal';
  const btnSec = 'inline-flex w-full sm:w-auto min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/25 bg-slate-900/90 px-4 py-2.5 text-[13px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 cursor-pointer text-center whitespace-normal';
  const cardCls = 'w-full min-w-0 space-y-4 rounded-2xl border border-blue-400/70 bg-blue-950/75 p-5 text-white shadow-lg';

  return (
    <div className="w-full min-w-0 space-y-4 rounded-2xl border border-white/[0.12] bg-[#0D1321] p-4 text-white">
      <GeminiWorkflowGuideCard workflow={workflow} busy={busy} onAction={(a) => {
        if (a === 'resume_auth') { setBusy(true); void resumeGeminiAuthApi(workflow.projectId, true).then((r) => applyResult(r)).finally(() => setBusy(false)); }
        else if (a === 'copy_lyria_prompt') void copyText('prompt do Lyria 3.5', workflow.musicPrompt);
      }} />
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.1] pb-3">
        <span className="text-xs font-semibold text-slate-200">Projekt: <span className="font-mono text-blue-300">{workflow.projectId}</span></span>
        <div className="flex flex-wrap items-center gap-1.5">
          {STAGES.map((s, i) => {
            const done = i < stageIdx;
            const active = i === stageIdx;
            return (
              <div key={s.id} className="flex shrink-0 items-center gap-1.5">
                <span className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${active ? 'border-blue-400 bg-blue-600 text-white shadow-sm' : done ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200' : 'border-white/[0.12] bg-[#111A2E] text-slate-300'}`}>
                  {done ? '✓ ' : ''}{s.label}
                </span>
                {i < STAGES.length - 1 && <span className="text-slate-500">→</span>}
              </div>
            );
          })}
        </div>
      </div>

      {workflow.stage === 'awaiting_human_auth' && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1 basis-[240px] space-y-1.5">
              <span className="inline-block rounded-md bg-blue-600 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-widest text-white">KROK 0</span>
              <p className="text-[16px] font-semibold leading-snug text-white">
                1. Zaloguj się · 2. Włącz VPN (np. USA) · 3. Kliknij przycisk:
              </p>
            </div>
            <button type="button" disabled={busy} className={btnPri}
              onClick={() => { setBusy(true); void resumeGeminiAuthApi(workflow.projectId, true).then((r) => applyResult(r)).finally(() => setBusy(false)); }}>
              <RefreshCw className="h-4 w-4 shrink-0" /> {busy ? 'Sprawdzam i generuję Promptbook…' : 'Sprawdź i rozpocznij'}
            </button>
          </div>
        </div>
      )}

      {workflow.stage === 'step_1_concept' && (
        <div className={cardCls}>
          <div className="space-y-1.5">
            <span className="inline-block rounded-md bg-amber-500 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-widest text-slate-950">TRYB AWARYJNY (FALLBACK DOM)</span>
            <p className="text-[15px] font-semibold leading-snug text-white">
              {workflow.fallbackMessage ?? 'Nie udało się automatycznie odczytać odpowiedzi Gemini z Chrome. Wklej odpowiedź poniżej:'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSec} onClick={() => void copyText('prompt Koncept + Skill', workflow.generatedSkillPrompt)}>
              <Copy className="h-4 w-4 shrink-0 text-blue-300" /> Skopiuj prompt
            </button>
          </div>
          <textarea rows={4} value={fallbackResponse} onChange={(e) => setFallbackResponse(e.target.value)}
            placeholder="Wklej całą odpowiedź z Gemini…"
            className="w-full rounded-xl border border-white/[0.15] bg-[#070B14] px-3 py-2.5 text-[13px] text-white placeholder:text-slate-400 outline-none focus:border-blue-400" />
          <button type="button" disabled={busy || !fallbackResponse.trim()} className={btnPri}
            onClick={() => { setBusy(true); void advanceGeminiStage2Api(workflow.projectId, { responseText: fallbackResponse }).then((r) => applyResult(r)).finally(() => setBusy(false)); }}>
            <Sparkles className="h-4 w-4 shrink-0" /> Zapisz Promptbook i przejdź do muzyki
          </button>
        </div>
      )}

      {workflow.stage === 'step_2_lyria_music' && (
        <div className={cardCls}>
          <div className="space-y-1.5">
            <span className="inline-block rounded-md bg-emerald-500 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-widest text-slate-950">KROK 2 · TEN SAM CZAT #1</span>
            <h3 className="text-[20px] font-bold leading-tight text-white">Muzyka z Lyria 3.5</h3>
            <p className="text-[13px] text-blue-100">
              1. Przejrzyj Promptbook.md · 2. W tym samym czacie Gemini wyślij prompt do Lyria 3.5 i pobierz .mp3 · 3. Dodaj plik .mp3 poniżej:
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {(workflow.promptbookMarkdown || pbUrl) && (
              <button type="button" className={btnSec} onClick={() => setShowPromptbook((v) => !v)}>
                <FileText className="h-4 w-4 shrink-0 text-blue-300" /> {showPromptbook ? 'Ukryj Promptbook.md' : 'Otwórz Promptbook.md'}
              </button>
            )}
            <button type="button" disabled={!workflow.musicPrompt} className={btnPri}
              onClick={() => void copyText('prompt do Lyria 3.5', workflow.musicPrompt)}>
              <Copy className="h-4 w-4 shrink-0" /> Kopiuj prompt do Lyria 3.5
            </button>
          </div>

          {showPromptbook && workflow.promptbookMarkdown && (
            <div className="max-h-[340px] overflow-y-auto rounded-xl border border-white/[0.15] bg-[#070B14] p-4 text-sm text-slate-100 select-text">
              <MarkdownRenderer content={workflow.promptbookMarkdown} />
            </div>
          )}

          {!workflow.musicPrompt && (
            <p className="rounded-xl border border-amber-400/50 bg-amber-950/60 px-3 py-2 text-xs text-amber-100">
              W odpowiedzi Gemini nie znaleziono bloku „Prompt do Lyria 3.5” — otwórz Promptbook.md i skopiuj opis ręcznie.
            </p>
          )}

          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver('music'); }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => { e.preventDefault(); setDragOver(null); void handleMusicUploadAndAdvance(e.dataTransfer.files?.[0]); }}
            className={`flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed p-10 text-center transition cursor-pointer ${
              dragOver === 'music' ? 'border-emerald-400 bg-emerald-500/20' : 'border-blue-300/60 bg-[#070B14] hover:border-blue-400'
            }`}
          >
            {busy ? <RefreshCw className="h-9 w-9 animate-spin text-blue-400" /> : uploadedMusicName ? <Music className="h-9 w-9 text-emerald-400" /> : <UploadCloud className="h-9 w-9 text-blue-400" />}
            <div className="text-base font-bold text-white">
              {busy ? 'Uruchamiam Czat #2 (Gemini Task)…' : uploadedMusicName ? `Wgrano: ${uploadedMusicName}` : 'Wybierz plik .mp3 / .wav'}
            </div>
            <div className="text-xs text-slate-300">Kliknij lub przeciągnij pobrany plik audio — Czat #2 (Task) wystartuje automatycznie</div>
            <input type="file" accept=".mp3,.wav,.m4a" disabled={busy} className="hidden" onChange={(e) => void handleMusicUploadAndAdvance(e.target.files?.[0])} />
          </label>

          <button type="button" disabled={busy} className={btnSec}
            onClick={() => { setBusy(true); void advanceGeminiStage3Api(workflow.projectId, { autoDetectDownload: false }).then((r) => applyResult(r)).finally(() => setBusy(false)); }}>
            Pomiń muzykę i otwórz Czat #2 (Task)
          </button>
        </div>
      )}

      {workflow.stage === 'step_3_task_render' && (
        <div className={cardCls}>
          <div className="space-y-1.5">
            <span className="inline-block rounded-md bg-blue-600 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-widest text-white">KROK 3 · GEMINI TASK</span>
            <h3 className="text-[18px] font-bold leading-snug text-white">
              Załącz plik .mp3 w oknie Gemini i kliknij Enter
            </h3>
            <p className="text-[13px] text-blue-100">
              {workflow.fallbackMessage ?? 'Po wyrenderowaniu pobierz gotowy plik .mp4 i wrzuć go poniżej.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={btnSec} onClick={() => void copyText('prompt renderu', workflow.step3Prompt)}>
              <Copy className="h-4 w-4 shrink-0 text-blue-300" /> Skopiuj prompt
            </button>
            {pbUrl && (
              <a href={pbUrl} target="_blank" rel="noreferrer" className={btnSec}>
                <FileText className="h-4 w-4 shrink-0 text-blue-300" /> Otwórz Promptbook.md
              </a>
            )}
          </div>

          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver('video'); }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => { e.preventDefault(); setDragOver(null); void handleVideoUpload(e.dataTransfer.files?.[0]); }}
            className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition cursor-pointer ${
              dragOver === 'video' ? 'border-emerald-400 bg-emerald-500/20' : 'border-blue-300/60 bg-[#070B14] hover:border-blue-400'
            }`}
          >
            {uploadedVideoPath ? <Film className="h-8 w-8 text-emerald-400" /> : <UploadCloud className="h-8 w-8 text-blue-400" />}
            <div className="text-sm font-bold text-white">{uploadedVideoName ? `Gotowe: ${uploadedVideoName}` : 'Wrzuć gotowy plik .mp4'}</div>
            <div className="text-xs text-slate-300">Kliknij lub przeciągnij wyrenderowane wideo</div>
            <input type="file" accept=".mp4,.mov,.webm" className="hidden" onChange={(e) => void handleVideoUpload(e.target.files?.[0])} />
          </label>

          <button type="button" disabled={busy} className={btnPri}
            onClick={() => { setBusy(true); void finalizeGeminiWorkflowApi(workflow.projectId, { videoFilePath: uploadedVideoPath, autoDetectDownload: !uploadedVideoPath }).then((r) => applyResult(r, true)).finally(() => setBusy(false)); }}>
            <CheckCircle2 className="h-4 w-4 shrink-0" /> Finalizuj i zapisz w Media Vault
          </button>
        </div>
      )}

      {workflow.stage === 'completed' && (
        <div className="space-y-2">
          {workflow.fallbackMessage && <p className="rounded-xl border border-amber-400/50 bg-amber-950/60 px-3 py-2 text-xs font-medium text-amber-100">{workflow.fallbackMessage}</p>}
          <GeminiWorkflowCompleted workflow={workflow} onCopy={(l, t) => void copyText(l, t)} />
        </div>
      )}

      {msg && <p className="rounded-xl border border-blue-400/30 bg-blue-500/15 px-3 py-2 text-xs font-medium text-blue-100">{msg}</p>}
    </div>
  );
};
