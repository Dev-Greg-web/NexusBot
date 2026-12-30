import type { WatermarkConfig, WatermarkPosition, WatermarkSizePreset } from '../../utils/artifactApi';

const WM_POSITIONS: Array<{ id: WatermarkPosition; label: string; defaultRot: number; defaultOp: number }> = [
  { id: 'diagonal_center', label: 'Po przekątnej (środek)', defaultRot: -32, defaultOp: 0.06 },
  { id: 'horizontal_center', label: 'Poziomo (środek)', defaultRot: 0, defaultOp: 0.06 },
  { id: 'top_header', label: 'Góra (nagłówek)', defaultRot: 0, defaultOp: 0.35 },
  { id: 'bottom_footer', label: 'Dół (stopka)', defaultRot: 0, defaultOp: 0.35 },
  { id: 'side_left', label: 'Bok lewy', defaultRot: -90, defaultOp: 0.35 },
  { id: 'side_right', label: 'Bok prawy', defaultRot: 90, defaultOp: 0.35 },
  { id: 'corner_tl', label: 'Róg lewy górny', defaultRot: 0, defaultOp: 0.35 },
  { id: 'corner_tr', label: 'Róg prawy górny', defaultRot: 0, defaultOp: 0.35 },
  { id: 'corner_bl', label: 'Róg lewy dolny', defaultRot: 0, defaultOp: 0.35 },
  { id: 'corner_br', label: 'Róg prawy dolny', defaultRot: 0, defaultOp: 0.35 },
];

interface Props {
  value: WatermarkConfig;
  onChange: (updater: (prev: WatermarkConfig) => WatermarkConfig) => void;
  inputCls: string;
  lblCls: string;
}

export function ArtifactWatermarkControls({ value: wm, onChange: setWm, inputCls, lblCls }: Props) {
  const handlePosition = (pos: WatermarkPosition) => {
    const meta = WM_POSITIONS.find((p) => p.id === pos);
    setWm((prev) => ({ ...prev, position: pos, rotation: meta?.defaultRot ?? 0, opacity: meta?.defaultOp ?? 0.35 }));
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#1B1B20]/70 p-3">
      <label className="flex items-center gap-2 text-[12px] font-semibold cursor-pointer">
        <input type="checkbox" checked={wm.enabled} onChange={(e) => setWm((prev) => ({ ...prev, enabled: e.target.checked }))} />
        <span>Znak wodny (Watermark)</span>
      </label>
      {wm.enabled && (
        <div className="mt-2.5 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className={lblCls}>Treść</label>
              <input value={wm.text} onChange={(e) => setWm((p) => ({ ...p, text: e.target.value }))} placeholder="POUFNE / SZKIC" className={inputCls} />
            </div>
            <div>
              <label className={lblCls}>Pozycja</label>
              <select value={wm.position} onChange={(e) => handlePosition(e.target.value as WatermarkPosition)} className={inputCls}>
                {WM_POSITIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className={lblCls}>Rozmiar</label>
              <select value={wm.sizePreset} onChange={(e) => setWm((p) => ({ ...p, sizePreset: e.target.value as WatermarkSizePreset }))} className={inputCls}>
                <option value="small">Mały</option><option value="medium">Średni</option><option value="large">Duży</option>
              </select>
            </div>
            <div>
              <label className={lblCls}>Skala ({wm.scale.toFixed(1)}x)</label>
              <input type="range" min={0.5} max={2.0} step={0.1} value={wm.scale} onChange={(e) => setWm((p) => ({ ...p, scale: Number(e.target.value) }))} className="w-full" />
            </div>
            <div>
              <label className={lblCls}>Kąt ({wm.rotation}°)</label>
              <input type="range" min={-90} max={90} step={1} value={wm.rotation} onChange={(e) => setWm((p) => ({ ...p, rotation: Number(e.target.value) }))} className="w-full" />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-[160px] flex-1">
              <label className={lblCls}>Przezroczystość ({Math.round(wm.opacity * 100)}%)</label>
              <input type="range" min={0.03} max={0.60} step={0.01} value={wm.opacity} onChange={(e) => setWm((p) => ({ ...p, opacity: Number(e.target.value) }))} className="w-full" />
            </div>
            {wm.position === 'bottom_footer' && (
              <label className="mt-3 flex items-center gap-2 text-[11px] cursor-pointer">
                <input type="checkbox" checked={wm.replaceFooter} onChange={(e) => setWm((p) => ({ ...p, replaceFooter: e.target.checked }))} />
                <span>Zastąp stopkę</span>
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
