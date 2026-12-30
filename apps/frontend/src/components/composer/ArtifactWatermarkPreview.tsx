import type { CSSProperties } from 'react';
import type { WatermarkConfig } from '../../utils/artifactApi';

interface Props {
  config: WatermarkConfig;
  accentColor?: string;
  includeFooter: boolean;
  footerText: string;
}

function computeWatermarkStyle(cfg: WatermarkConfig, color: string): CSSProperties {
  const basePx = cfg.position === 'diagonal_center' || cfg.position === 'horizontal_center' ? 18 : 7.5;
  const presetMult = cfg.sizePreset === 'small' ? 0.75 : cfg.sizePreset === 'large' ? 1.35 : 1;
  const fontSize = Math.max(5, Math.min(34, basePx * presetMult * (cfg.scale || 1)));

  const common: CSSProperties = {
    position: 'absolute',
    pointerEvents: 'none',
    color,
    opacity: cfg.opacity,
    fontWeight: 800,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
    fontSize: `${fontSize}px`,
    lineHeight: 1,
    userSelect: 'none',
  };

  switch (cfg.position) {
    case 'diagonal_center':
    case 'horizontal_center':
      return { ...common, top: '50%', left: '50%', transform: `translate(-50%, -50%) rotate(${cfg.rotation}deg)` };
    case 'top_header':
      return { ...common, top: '5px', left: '50%', transform: `translateX(-50%) rotate(${cfg.rotation}deg)` };
    case 'bottom_footer':
      return { ...common, bottom: '5px', left: '50%', transform: `translateX(-50%) rotate(${cfg.rotation}deg)` };
    case 'side_left':
      return { ...common, top: '50%', left: '4px', transform: `translate(-38%, -50%) rotate(${cfg.rotation}deg)` };
    case 'side_right':
      return { ...common, top: '50%', right: '4px', transform: `translate(38%, -50%) rotate(${cfg.rotation}deg)` };
    case 'corner_tl':
      return { ...common, top: '5px', left: '7px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_tr':
      return { ...common, top: '5px', right: '7px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_bl':
      return { ...common, bottom: '5px', left: '7px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_br':
      return { ...common, bottom: '5px', right: '7px', transform: `rotate(${cfg.rotation}deg)` };
    default:
      return common;
  }
}

export function ArtifactWatermarkPreview({ config, accentColor = '#2563EB', includeFooter, footerText }: Props) {
  const showFooter = includeFooter && !(config.enabled && config.position === 'bottom_footer' && config.replaceFooter);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Podgląd A4 na żywo</span>
      <div
        aria-label="Podgląd znaku wodnego na stronie A4"
        className="relative flex aspect-[210/297] w-36 flex-col overflow-hidden rounded-md border border-white/20 bg-white shadow-lg"
      >
        <div className="h-9 w-full shrink-0 p-2" style={{ background: `linear-gradient(135deg, #0B1120 0%, ${accentColor} 100%)` }}>
          <div className="h-1.5 w-16 rounded-full bg-white/80" />
          <div className="mt-1.5 h-1 w-24 rounded-full bg-white/40" />
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-2.5">
          <div className="h-1.5 w-20 rounded bg-slate-300" />
          <div className="h-1 w-full rounded bg-slate-200" />
          <div className="h-1 w-11/12 rounded bg-slate-200" />
          <div className="h-1 w-4/5 rounded bg-slate-200" />
          <div className="mt-1 flex h-11 items-end gap-1 rounded border border-slate-200 bg-slate-50 p-1.5">
            <div className="h-4 flex-1 rounded-sm bg-slate-300" />
            <div className="h-7 flex-1 rounded-sm" style={{ background: accentColor, opacity: 0.7 }} />
            <div className="h-5 flex-1 rounded-sm bg-slate-300" />
            <div className="h-8 flex-1 rounded-sm" style={{ background: accentColor }} />
          </div>
          <div className="mt-1 h-1 w-full rounded bg-slate-200" />
          <div className="h-1 w-3/4 rounded bg-slate-200" />
        </div>
        {showFooter && (
          <div className="mt-auto flex items-center justify-between border-t border-slate-200 px-2 py-1 text-[5px] text-slate-400">
            <span className="max-w-[88px] truncate">{footerText || 'Tytuł dokumentu'}</span>
            <span>01/04</span>
          </div>
        )}
        {config.enabled && config.text.trim() && (
          <div style={computeWatermarkStyle(config, '#0F172A')}>{config.text}</div>
        )}
      </div>
    </div>
  );
}
