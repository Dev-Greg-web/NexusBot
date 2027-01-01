import React, { useEffect, useRef, useState } from 'react';
import { Download, History, Layers, Music, Palette, Sparkles, Undo2, Upload, X } from 'lucide-react';
import type { MotionQualityProfile } from '../../utils/motionStudioApi';
import type {
  MotionProjectIR,
  MotionRevisionReceipt,
  MotionSceneItem,
  MotionStyleProfile,
} from '../../utils/motionStudioProjectsApi';

interface Props {
  project: MotionProjectIR;
  sceneIndex: number;
  revisions: MotionRevisionReceipt[];
  styleProfile: MotionStyleProfile | null;
  busy: boolean;
  isCloud: boolean;
  exportStatus: string | null;
  uploadedMusicName: string | null;
  onPatchScene: (sceneId: string, patch: Partial<MotionSceneItem>, summary: string, rerender: boolean) => Promise<void>;
  onUndo: (rerender: boolean) => Promise<void>;
  onUploadReference: (file: File) => Promise<void>;
  onUploadMusic: (file: File) => Promise<void>;
  onClearMusic: () => void;
  onExport: (opts: { profile: MotionQualityProfile }) => Promise<void>;
}

type InspectorTab = 'scene' | 'style' | 'export' | 'history';

const PROFILES: Array<{ id: MotionQualityProfile; label: string; hint: string }> = [
  { id: 'preview_540p', label: 'Podgląd 540p', hint: 'Szybki' },
  { id: 'standard_1080p', label: 'Full HD 1080p', hint: 'Standard' },
  { id: 'high_1440p', label: '1440p', hint: 'Segmentowy' },
  { id: 'ultra_4k', label: '4K Ultra', hint: 'Segmentowy' },
];

export const VideoSceneInspector: React.FC<Props> = ({
  project, sceneIndex, revisions, styleProfile, busy, isCloud, exportStatus, uploadedMusicName,
  onPatchScene, onUndo, onUploadReference, onUploadMusic, onClearMusic, onExport,
}) => {
  const scene = project.scenes[sceneIndex];
  const sceneId = scene?.id ?? `scene_${sceneIndex}`;

  const [tab, setTab] = useState<InspectorTab>('scene');
  const [headline, setHeadline] = useState('');
  const [subheadline, setSubheadline] = useState('');
  const [durationWeight, setDurationWeight] = useState(1);
  const [cameraPreset, setCameraPreset] = useState<'orbit' | 'dolly_in' | 'tracking' | 'tilt_reveal'>('orbit');
  const [aiNote, setAiNote] = useState('');
  const [rerenderOnly, setRerenderOnly] = useState(true);
  const [profile, setProfile] = useState<MotionQualityProfile>(project.project.profile ?? 'standard_1080p');

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setHeadline(String(scene?.headline ?? scene?.label ?? ''));
    setSubheadline(String(scene?.subheadline ?? scene?.subtitle ?? scene?.doneText ?? ''));
    setDurationWeight(scene?.durationWeight ?? 1);
    setCameraPreset(scene?.cameraPreset ?? 'orbit');
    setProfile(project.project.profile ?? 'standard_1080p');
  }, [project.project.profile, scene]);

  const inputCls = 'w-full rounded-xl border border-white/[0.1] bg-[#070B14] px-3 py-2 text-[13px] text-slate-100 outline-none transition focus:border-blue-500/70 focus-visible:ring-2 focus-visible:ring-blue-500/40';
  const lblCls = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400';

  const handleSaveScene = async () => {
    if (!scene || isCloud) return;
    const patch: Partial<MotionSceneItem> = { durationWeight: Math.max(0.4, Math.min(4, Number(durationWeight) || 1)) };
    if ('headline' in scene || scene.type === 'three_d_scene' || scene.type === 'shader_backdrop') patch.headline = headline;
    if ('label' in scene && !('headline' in scene)) patch.label = headline;
    if ('subheadline' in scene || scene.type === 'three_d_scene' || scene.type === 'shader_backdrop') patch.subheadline = subheadline;
    if ('subtitle' in scene && !('subheadline' in scene)) patch.subtitle = subheadline;
    if (scene.type === 'three_d_scene') patch.cameraPreset = cameraPreset;
    await onPatchScene(sceneId, patch, aiNote.trim() || `Edycja sceny ${sceneId}`, rerenderOnly);
    setAiNote('');
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
    { id: 'scene', label: 'Scena', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'style', label: 'Styl', icon: <Palette className="h-3.5 w-3.5" /> },
    { id: 'export', label: 'Eksport', icon: <Download className="h-3.5 w-3.5" /> },
    { id: 'history', label: 'Historia', icon: <History className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0D1321]">
      <div className="grid shrink-0 grid-cols-4 border-b border-white/[0.08] bg-[#070B14]/60 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-medium transition cursor-pointer ${
              tab === t.id ? 'bg-[#111A2E] text-blue-300 shadow' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <div className="nx-studio-scroll flex-1 space-y-3.5 overflow-y-auto p-3.5 text-[13px]">
        {tab === 'scene' && (
          <>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold tracking-tight text-slate-100">Scena {sceneIndex + 1}</h4>
              <span className="rounded-md border border-white/[0.08] bg-[#111A2E] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                {scene?.type}
              </span>
            </div>
            <div>
              <label className={lblCls}>Nagłówek / Etykieta</label>
              <input value={headline} onChange={(e) => setHeadline(e.target.value)} className={inputCls} disabled={isCloud || busy} />
            </div>
            <div>
              <label className={lblCls}>Podtytuł</label>
              <input value={subheadline} onChange={(e) => setSubheadline(e.target.value)} className={inputCls} disabled={isCloud || busy} />
            </div>
            <div>
              <label className={lblCls}>Waga czasu sceny (0.4 – 4.0)</label>
              <input type="number" step="0.1" min="0.4" max="4" value={durationWeight} onChange={(e) => setDurationWeight(Number(e.target.value))} className={inputCls} disabled={isCloud || busy} />
            </div>
            {scene?.type === 'three_d_scene' && (
              <div>
                <label className={lblCls}>Ruch kamery 3D</label>
                <select value={cameraPreset} onChange={(e) => setCameraPreset(e.target.value as typeof cameraPreset)} className={inputCls} disabled={isCloud || busy}>
                  <option value="orbit">orbit</option>
                  <option value="dolly_in">dolly_in</option>
                  <option value="tracking">tracking</option>
                  <option value="tilt_reveal">tilt_reveal</option>
                </select>
              </div>
            )}
            <div>
              <label className={lblCls}>Poprawka AI (opis zmiany)</label>
              <input value={aiNote} onChange={(e) => setAiNote(e.target.value)} placeholder="Np. mocniejszy kontrast, szybszy wjazd…" className={inputCls} disabled={isCloud || busy} />
            </div>
            <label className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#111A2E] px-3 py-2 text-xs text-slate-200 cursor-pointer">
              <input type="checkbox" checked={rerenderOnly} onChange={(e) => setRerenderOnly(e.target.checked)} disabled={isCloud} className="accent-blue-500" />
              <span>Przerenderuj tylko tę scenę (z cache)</span>
            </label>
            <button type="button" onClick={() => void handleSaveScene()} disabled={isCloud || busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50 cursor-pointer">
              <Sparkles className="h-4 w-4" /> Zapisz scenę
            </button>
          </>
        )}

        {tab === 'style' && (
          <>
            <p className="text-xs leading-relaxed text-slate-400">
              Wgraj plik referencyjny (.mp4 lub .png), aby wygenerować profil stylistyczny izolowany wyłącznie dla tego projektu.
            </p>
            <input ref={refInputRef} type="file" accept=".mp4,.mov,.webm,.png,.jpg,.jpeg,.webp" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onUploadReference(f); }} />
            <button type="button" onClick={() => refInputRef.current?.click()} disabled={isCloud || busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer">
              <Upload className="h-4 w-4" /> Dodaj referencję (.mp4 / .png)
            </button>
            {styleProfile ? (
              <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#111A2E] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-100">ProjectStyleProfile</span>
                  <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300">tylko ten projekt</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(styleProfile.palette).map(([k, hex]) => (
                    <span key={k} title={`${k}: ${hex}`} className="h-6 w-6 rounded-lg border border-white/20" style={{ backgroundColor: hex }} />
                  ))}
                </div>
                <div className="text-xs text-slate-300">
                  Tempo cięć: <span className="font-mono text-blue-300">{styleProfile.cutRhythmSec}s</span> · Kamera: <span className="font-medium">{styleProfile.cameraEnergy}</span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.1] p-4 text-center text-xs text-slate-500">
                Brak przypisanego profilu referencji.
              </div>
            )}
          </>
        )}

        {tab === 'export' && (
          <>
            <div>
              <label className={lblCls}>Ścieżka muzyczna</label>
              <input ref={musicInputRef} type="file" accept=".mp3,.wav,.m4a" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onUploadMusic(f); }} />
              {uploadedMusicName ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-500/35 bg-blue-500/10 px-3 py-2 text-xs text-blue-200">
                  <span className="flex min-w-0 items-center gap-1.5 truncate"><Music className="h-3.5 w-3.5 shrink-0" /> {uploadedMusicName}</span>
                  <button type="button" onClick={onClearMusic} className="text-blue-300 hover:text-white cursor-pointer" aria-label="Usuń muzykę"><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <button type="button" onClick={() => musicInputRef.current?.click()} disabled={isCloud || busy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#111A2E] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer">
                  <Upload className="h-4 w-4" /> Wybierz muzykę (.mp3 / .wav)
                </button>
              )}
            </div>
            <div>
              <label className={lblCls}>Profil jakości</label>
              <div className="grid grid-cols-2 gap-1.5">
                {PROFILES.map((p) => (
                  <button key={p.id} type="button" onClick={() => setProfile(p.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${profile === p.id ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300 hover:border-white/[0.18]'}`}>
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className="text-[10.5px] text-slate-400">{p.hint}</div>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => void onExport({ profile })} disabled={isCloud || busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 px-3 py-2.5 text-xs font-semibold text-white shadow-lg transition hover:brightness-110 disabled:opacity-50 cursor-pointer">
              <Download className="h-4 w-4" /> Eksportuj MP4
            </button>
            {exportStatus && (
              <div className="rounded-xl border border-white/[0.08] bg-[#111A2E] px-3 py-2 text-xs text-slate-200">
                {exportStatus}
              </div>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            <button type="button" onClick={() => void onUndo(rerenderOnly)} disabled={isCloud || busy || revisions.length < 2}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#111A2E] px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer">
              <Undo2 className="h-4 w-4" /> Cofnij (Undo)
            </button>
            <div className="space-y-2">
              {revisions.length === 0 ? (
                <p className="text-center text-xs text-slate-500">Brak zapisanych rewizji.</p>
              ) : (
                revisions.slice().reverse().map((r) => (
                  <div key={r.rev} className="rounded-xl border border-white/[0.08] bg-[#111A2E] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-blue-300">rev_{r.rev}</span>
                      <span className="text-[10.5px] text-slate-500">{r.changedSceneIds.length} scen</span>
                    </div>
                    <p className="mt-0.5 text-slate-300">{r.summary}</p>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
