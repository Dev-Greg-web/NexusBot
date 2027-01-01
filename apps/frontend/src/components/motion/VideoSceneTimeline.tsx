import React from 'react';
import { Music, Volume2 } from 'lucide-react';
import type { MotionProjectIR, MotionSceneItem } from '../../utils/motionStudioProjectsApi';

interface Props {
  project: MotionProjectIR;
  selectedIndex: number;
  dirtySceneIds: Set<string>;
  onSelect: (index: number) => void;
}

const SCENE_META: Record<MotionSceneItem['type'], { label: string; bar: string }> = {
  map_3d_flyover: { label: 'Mapa 3D', bar: 'bg-cyan-400' },
  three_d_scene: { label: 'Three.js 3D', bar: 'bg-violet-400' },
  app_showcase_3d: { label: 'UI 3D', bar: 'bg-blue-400' },
  kinetic_title: { label: 'Tytuł', bar: 'bg-emerald-400' },
  progress_reveal: { label: 'Postęp', bar: 'bg-amber-400' },
  shader_backdrop: { label: 'Shader', bar: 'bg-pink-400' },
};

export const VideoSceneTimeline: React.FC<Props> = ({ project, selectedIndex, dirtySceneIds, onSelect }) => {
  const weights = project.scenes.map((s) => Math.max(0.4, s.durationWeight ?? 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const sfxCount = project.sfx?.length ?? 0;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#0D1321] p-3">
      <div className="mb-2 flex items-center justify-between px-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <span>Oś czasu scen ({project.scenes.length})</span>
        <span className="font-mono text-[11px] normal-case text-slate-300">
          {project.project.durationSec}s · {project.project.fps} FPS
        </span>
      </div>

      <div className="nx-studio-scroll flex items-stretch gap-1.5 overflow-x-auto pb-1.5">
        {project.scenes.map((scene, idx) => {
          const sid = scene.id ?? `scene_${idx}`;
          const isSelected = idx === selectedIndex;
          const isDirty = dirtySceneIds.has(sid);
          const pct = (weights[idx] / totalWeight) * 100;
          const sec = ((weights[idx] / totalWeight) * project.project.durationSec).toFixed(1);
          const tx = project.transitions[idx % Math.max(1, project.transitions.length)] ?? 'zoom_blur';
          const meta = SCENE_META[scene.type];

          return (
            <React.Fragment key={sid}>
              <button
                type="button"
                onClick={() => onSelect(idx)}
                style={{ flexGrow: Math.max(1, Math.round(pct)) }}
                className={`group relative min-w-[132px] overflow-hidden rounded-xl border bg-[#111A2E] text-left transition cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 ring-1 ring-blue-500/40'
                    : 'border-white/[0.08] hover:border-white/[0.2]'
                }`}
              >
                <div className={`h-1 w-full ${meta.bar}`} />
                <div className="px-2.5 py-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[12px] font-semibold text-slate-100">
                      {String(idx + 1).padStart(2, '0')} · {meta.label}
                    </span>
                    <span
                      title={isDirty ? 'Zmieniona (do re-renderu)' : 'Cached'}
                      className={`h-2 w-2 shrink-0 rounded-full ${isDirty ? 'bg-amber-400' : 'bg-emerald-400'}`}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-mono">{sec}s</span>
                    <span className="truncate text-[10.5px]">{isDirty ? 'Zmieniona' : 'Cached'}</span>
                  </div>
                </div>
              </button>
              {idx < project.scenes.length - 1 && (
                <div className="flex shrink-0 items-center" title={`Przejście: ${tx}`}>
                  <span className="rounded-md border border-white/[0.08] bg-[#070B14] px-1.5 py-1 font-mono text-[10px] text-slate-400">
                    {tx.replace('_', ' ')}
                  </span>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#070B14] px-2.5 py-1.5 text-[11px] text-slate-400">
        <Music className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span className="font-medium text-slate-300">Audio / Muzyka</span>
        <div className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[#111A2E]">
          <div className="h-full w-full rounded-full bg-gradient-to-r from-blue-600/70 via-emerald-500/70 to-blue-500/60" />
        </div>
        <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-slate-300">
          <Volume2 className="h-3 w-3 text-blue-400" /> {sfxCount} SFX
        </span>
      </div>
    </div>
  );
};
