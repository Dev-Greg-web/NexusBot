import React, { useState } from 'react';
import { CheckCircle2, Copy, Download, FileText, Sparkles } from 'lucide-react';
import { toggleReelsPlanDayApi, type GeminiWorkflowState } from '../../utils/geminiStudioApi';

interface Props {
  workflow: GeminiWorkflowState;
  onCopy: (label: string, text?: string) => void;
}

export const GeminiWorkflowCompleted: React.FC<Props> = ({ workflow, onCopy }) => {
  const [markedDone, setMarkedDone] = useState(false);
  const [savingDone, setSavingDone] = useState(false);

  const day = workflow.config.source === 'plan_90' ? workflow.config.day : undefined;

  const handleMarkDone = async () => {
    if (!day || savingDone) return;
    setSavingDone(true);
    try {
      const res = await toggleReelsPlanDayApi(day, !markedDone);
      if (res.ok) setMarkedDone(!markedDone);
    } finally {
      setSavingDone(false);
    }
  };

  const captionCards: Array<{ key: string; title: string; btnLabel: string; text?: string; accent: string }> = [
    { key: 'yt', title: 'YouTube Shorts', btnLabel: 'Kopiuj YT', text: workflow.socialCaptions?.youtube, accent: 'border-rose-500/30 bg-rose-500/5' },
    { key: 'tt', title: 'TikTok', btnLabel: 'Kopiuj TikTok', text: workflow.socialCaptions?.tiktok, accent: 'border-cyan-500/30 bg-cyan-500/5' },
    { key: 'ig', title: 'Instagram Reels', btnLabel: 'Kopiuj IG', text: workflow.socialCaptions?.instagram, accent: 'border-fuchsia-500/30 bg-fuchsia-500/5' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 to-blue-600/10 p-4">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-400" />
          <div>
            <div className="text-[15px] font-semibold text-emerald-200">Film gotowy i zapisany w Media Vault</div>
            <div className="text-xs text-slate-300">Możesz odtworzyć wideo, pobrać plik MP4 i skopiować gotowe opisy poniżej.</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {workflow.qualityReport && (
            <span className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${workflow.qualityReport.passed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-200'}`}>
              L2 QA: {workflow.qualityReport.passed ? 'PASS' : `WARN (${workflow.qualityReport.issues.length})`}
            </span>
          )}
          {(workflow.promptbookPreviewUrl || workflow.promptbookDownloadUrl || workflow.promptbookUrl) && (
            <a href={workflow.promptbookUrl ?? workflow.promptbookPreviewUrl ?? workflow.promptbookDownloadUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/40 bg-blue-500/20 px-3 py-1.5 text-xs font-semibold text-blue-100 hover:bg-blue-500/30">
              <FileText className="h-3.5 w-3.5" /> Otwórz Promptbook.md
            </a>
          )}
          {workflow.previewUrl && (
            <a href={workflow.previewUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30">
              Otwórz gotowe wideo (.mp4)
            </a>
          )}
          {workflow.downloadUrl && (
            <a href={workflow.downloadUrl} download className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30">
              <Download className="h-3.5 w-3.5" /> Pobierz MP4
            </a>
          )}
        </div>
      </div>

      {workflow.previewUrl && (
        <div className="flex justify-center rounded-2xl border border-white/[0.1] bg-[#070B14] p-3">
          <video
            src={workflow.previewUrl}
            controls
            playsInline
            className="max-h-[420px] w-full rounded-xl bg-black object-contain shadow-2xl"
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {captionCards.map((c) => (
          <div key={c.key} className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 ${c.accent}`}>
            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-200">{c.title}</div>
              <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-200">
                {c.text?.trim() || 'Brak opisu dla tej platformy.'}
              </p>
            </div>
            <button
              type="button"
              disabled={!c.text?.trim()}
              onClick={() => onCopy(c.title, c.text)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#111A2E] py-2 text-xs font-semibold text-slate-100 transition hover:bg-[#192642] disabled:opacity-40 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 text-blue-400" /> {c.btnLabel}
            </button>
          </div>
        ))}
      </div>

      {day && (
        <button
          type="button"
          disabled={savingDone}
          onClick={() => void handleMarkDone()}
          className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-white shadow-lg transition cursor-pointer ${
            markedDone ? 'bg-emerald-700 hover:bg-emerald-600' : 'bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          {markedDone ? `✓ Opublikowano — Day ${day} odhaczony` : `Opublikuj · Odhacz Day ${day}`}
        </button>
      )}
    </div>
  );
};
