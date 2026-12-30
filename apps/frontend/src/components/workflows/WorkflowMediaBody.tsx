import React from 'react';
import { Film, Image as ImageIcon } from 'lucide-react';
import { ExpressionInput } from './ExpressionInput.tsx';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import type { CanvasNode } from './workflowTypes.ts';

interface WorkflowMediaBodyProps {
  node: CanvasNode;
  onChange: (patch: Partial<CanvasNode>) => void;
  exprCtx: PreviewExpressionContext;
  onApproveAndRun?: () => void;
}

const VIDEO_CREDITS: Record<number, number> = { 4: 7, 6: 10, 8: 12, 10: 15 };

export const WorkflowMediaBody: React.FC<WorkflowMediaBodyProps> = ({
  node,
  onChange,
  exprCtx,
  onApproveAndRun,
}) => {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const isVideo = node.kind === 'video' || node.kind === 'flow_video';
  const outStr = typeof node.lastOutput === 'string' ? node.lastOutput : '';
  const hasImg = Boolean(outStr && !isVideo && /\.(png|jpe?g|webp)$/i.test(outStr));
  const hasVid = Boolean(outStr && isVideo && /\.(mp4|webm)$/i.test(outStr));
  const dur = node.durationSec ?? 8;
  const credits = VIDEO_CREDITS[dur] ?? 12;

  return (
    <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-gradient-to-br from-[#1C1D25] to-[#0E0F14] ring-1 ring-white/[0.06]">
        {hasImg ? (
          <img src={outStr} alt={node.label} className="h-full w-full object-cover" />
        ) : hasVid ? (
          <video src={outStr} controls className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-zinc-600">
            {isVideo ? <Film className="h-7 w-7 opacity-60" /> : <ImageIcon className="h-7 w-7 opacity-60" />}
            <span className="text-[10px] font-medium text-zinc-500">
              {isVideo ? 'Podgląd klipu Flow' : 'Podgląd obrazu Nano Banana'}
            </span>
          </div>
        )}

        {/* Top-right floating pills */}
        <div className="absolute right-2 top-2 flex items-center gap-1 rounded-lg bg-black/60 p-0.5 backdrop-blur-md">
          {!isVideo ? (
            <>
              {(['1K', '2K'] as const).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => onChange({ resolution: res })}
                  className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-semibold cursor-pointer ${
                    (node.resolution ?? '1K') === res ? 'bg-white/25 text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {res}
                </button>
              ))}
              <span className="rounded-md bg-emerald-500/25 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                Darmowe $0
              </span>
            </>
          ) : (
            <>
              {([['frames', 'Frames'], ['ingredients', 'Składniki']] as const).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange({ videoMode: m })}
                  className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-medium cursor-pointer ${
                    (node.videoMode ?? 'frames') === m ? 'bg-rose-500/35 text-rose-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
              <span className="rounded-md bg-amber-500/25 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-200">
                {credits} kr.
              </span>
            </>
          )}
        </div>

        {/* Bottom-left / bottom-right floating pills */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1">
          {!isVideo ? (
            <div className="flex items-center gap-0.5 rounded-lg bg-black/60 p-0.5 backdrop-blur-md">
              {(['1:1', '16:9', '9:16', '4:3', '3:4'] as const).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => onChange({ aspect: ar })}
                  className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-medium cursor-pointer ${
                    (node.aspect ?? '1:1') === ar ? 'bg-emerald-500/30 text-emerald-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-0.5 rounded-lg bg-black/60 p-0.5 backdrop-blur-md">
                {([4, 6, 8, 10] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onChange({ durationSec: sec })}
                    className={`rounded-md px-1.5 py-0.5 text-[9.5px] cursor-pointer ${
                      dur === sec ? 'bg-white/25 font-semibold text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-0.5 rounded-lg bg-black/60 p-0.5 backdrop-blur-md">
                {(['16:9', '9:16'] as const).map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => onChange({ aspect: ar })}
                    className={`rounded-md px-1.5 py-0.5 text-[9.5px] cursor-pointer ${
                      (node.aspect ?? '16:9') === ar ? 'bg-rose-500/35 text-rose-100' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {ar}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <ExpressionInput
        value={node.prompt ?? ''}
        onChange={(v) => onChange({ prompt: v })}
        placeholder={isVideo ? 'Opisz ruch i scenę wideo...' : 'Opisz obraz, który chcesz wygenerować...'}
        multiline
        rows={2}
        exprCtx={exprCtx}
      />

      {isVideo && (
        <label className="flex items-center gap-1.5 text-[10px] text-zinc-400 cursor-pointer">
          <input type="checkbox" checked={Boolean(node.recoverCheckpoint)} onChange={(e) => onChange({ recoverCheckpoint: e.target.checked })} className="accent-rose-500" />
          Odzyskaj przerwane generowanie (bez ponownej opłaty)
        </label>
      )}
      {isVideo && node.runState === 'waiting_approval' && onApproveAndRun && (
        <button type="button" onClick={onApproveAndRun} className="w-full rounded-xl bg-amber-500/90 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400 cursor-pointer">
          Potwierdź {credits} kr. i generuj
        </button>
      )}
    </div>
  );
};
