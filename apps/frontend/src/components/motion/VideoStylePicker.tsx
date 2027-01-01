import React, { useState } from 'react';
import { Palette, Upload } from 'lucide-react';
import {
  VIDEO_STYLE_PRESETS,
  type VideoStylePresetId,
} from '../../../../../modules/motion-studio/videoStylePresets';
import { uploadStagedGeminiFileApi } from '../../utils/geminiStudioApi';

interface Props {
  selectedId: VideoStylePresetId;
  onSelect: (id: VideoStylePresetId) => void;
  onHover?: (id: VideoStylePresetId | null) => void;
  customStyle: string;
  onCustomStyleChange: (val: string) => void;
  referenceName?: string;
  onReferenceUploaded: (path: string, name: string) => void;
  isCloud: boolean;
}

export const VideoStylePicker: React.FC<Props> = ({
  selectedId, onSelect, onHover, customStyle, onCustomStyleChange, referenceName, onReferenceUploaded, isCloud,
}) => {
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  const handleRefFile = async (file?: File) => {
    if (!file || isCloud) return;
    setUploadMsg('Przesyłam referencję…');
    const up = await uploadStagedGeminiFileApi('reference', file);
    if (up.ok && up.filePath) {
      onReferenceUploaded(up.filePath, up.fileName ?? file.name);
      setUploadMsg(`Dodano: ${up.fileName ?? file.name}`);
    } else {
      setUploadMsg(up.error ?? 'Błąd uploadu referencji.');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Palette className="h-4 w-4 text-blue-400" />
          <span>Styl wizualny</span>
        </div>
        <span className="rounded-md bg-[#111A2E] px-2 py-0.5 text-[11px] font-medium text-slate-400">
          Auto · Własny · 15 presetów
        </span>
      </div>

      <div className="nx-studio-scroll grid max-h-[300px] grid-cols-1 gap-2 overflow-y-auto pr-1 pt-0.5 sm:grid-cols-2 lg:grid-cols-3">
        {VIDEO_STYLE_PRESETS.map((p) => {
          const active = selectedId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelect(p.id)}
              onMouseEnter={() => onHover?.(p.id)}
              onMouseLeave={() => onHover?.(null)}
              className={`flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                active
                  ? 'border-blue-500 bg-blue-500/15 text-slate-100 ring-1 ring-blue-500/40'
                  : 'border-white/[0.08] bg-[#111A2E] text-slate-300 hover:border-white/[0.2] hover:bg-[#152038]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[12.5px] font-semibold tracking-tight">{p.name}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {p.swatches.map((hex, i) => (
                    <span key={i} className="h-2.5 w-2.5 rounded-full border border-white/25" style={{ background: hex }} />
                  ))}
                </span>
              </div>
              <span className="line-clamp-2 text-[11px] leading-snug text-slate-400">{p.tagline}</span>
            </button>
          );
        })}
      </div>

      {selectedId === 'custom' && (
        <div className="space-y-2.5 rounded-xl border border-blue-500/35 bg-blue-500/5 p-3">
          <textarea
            rows={2}
            value={customStyle}
            onChange={(e) => onCustomStyleChange(e.target.value)}
            placeholder="Opisz własny styl: paleta kolorów, typografia, nastrój, światło, ruch kamery…"
            className="w-full rounded-xl border border-white/[0.1] bg-[#070B14] px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500/60"
          />
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#111A2E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-emerald-400" /> Dodaj referencję (.mp4 / .png)
              <input type="file" accept=".mp4,.mov,.webm,.png,.jpg,.jpeg,.webp" disabled={isCloud} className="hidden" onChange={(e) => void handleRefFile(e.target.files?.[0])} />
            </label>
            {referenceName && <span className="text-xs text-emerald-300">{referenceName}</span>}
            {uploadMsg && !referenceName && <span className="text-xs text-blue-300">{uploadMsg}</span>}
          </div>
        </div>
      )}
    </div>
  );
};
