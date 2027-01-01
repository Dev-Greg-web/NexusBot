import type { CSSProperties } from 'react';
import type {
  ArtifactFormat,
  ArtifactThemeSummary,
  WatermarkConfig,
  XlsxScope,
} from '../../utils/artifactApi';

interface Props {
  topic: string;
  format: ArtifactFormat;
  theme: ArtifactThemeSummary;
  isAutoTheme: boolean;
  pageCount: number | null; // null = Auto
  xlsxScope: XlsxScope;
  includeFooter: boolean;
  includeSources: boolean;
  footerText: string;
  watermark: WatermarkConfig;
}

function watermarkStyle(cfg: WatermarkConfig): CSSProperties {
  const basePx = cfg.position === 'diagonal_center' || cfg.position === 'horizontal_center' ? 24 : 9;
  const mult = cfg.sizePreset === 'small' ? 0.75 : cfg.sizePreset === 'large' ? 1.35 : 1;
  const fontSize = Math.max(6, Math.min(44, basePx * mult * (cfg.scale || 1)));
  const base: CSSProperties = {
    position: 'absolute',
    pointerEvents: 'none',
    color: '#0F172A',
    opacity: cfg.opacity,
    fontWeight: 800,
    letterSpacing: '0.11em',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
    fontSize: `${fontSize}px`,
    lineHeight: 1,
    userSelect: 'none',
    zIndex: 20,
  };
  switch (cfg.position) {
    case 'diagonal_center':
    case 'horizontal_center':
      return { ...base, top: '50%', left: '50%', transform: `translate(-50%,-50%) rotate(${cfg.rotation}deg)` };
    case 'top_header':
      return { ...base, top: '7px', left: '50%', transform: `translateX(-50%) rotate(${cfg.rotation}deg)` };
    case 'bottom_footer':
      return { ...base, bottom: '7px', left: '50%', transform: `translateX(-50%) rotate(${cfg.rotation}deg)` };
    case 'side_left':
      return { ...base, top: '50%', left: '6px', transform: `translate(-38%,-50%) rotate(${cfg.rotation}deg)` };
    case 'side_right':
      return { ...base, top: '50%', right: '6px', transform: `translate(38%,-50%) rotate(${cfg.rotation}deg)` };
    case 'corner_tl':
      return { ...base, top: '7px', left: '9px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_tr':
      return { ...base, top: '7px', right: '9px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_bl':
      return { ...base, bottom: '7px', left: '9px', transform: `rotate(${cfg.rotation}deg)` };
    case 'corner_br':
      return { ...base, bottom: '7px', right: '9px', transform: `rotate(${cfg.rotation}deg)` };
  }
}

function formatBadge(format: ArtifactFormat, pageCount: number | null, xlsxScope: XlsxScope): string {
  if (format === 'xlsx') return xlsxScope === 'compact' ? '2 arkusze' : xlsxScope === 'full' ? '6+ arkuszy' : '4 arkusze';
  if (pageCount === null) return 'Auto';
  if (format === 'pptx') return `${pageCount} ${pageCount === 1 ? 'slajd' : pageCount < 5 ? 'slajdy' : 'slajdów'}`;
  return `${pageCount} ${pageCount === 1 ? 'strona' : pageCount < 5 ? 'strony' : 'stron'}`;
}

export function ArtifactLivePreview({
  topic, format, theme, isAutoTheme, pageCount, xlsxScope,
  includeFooter, includeSources, footerText, watermark,
}: Props) {
  const displayTitle = topic.trim() || 'Tytuł Twojego dokumentu';
  const showFooter = includeFooter && !(watermark.enabled && watermark.position === 'bottom_footer' && watermark.replaceFooter);
  const nowMonthYear = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric' }).format(new Date());
  const resolvedFooter = footerText.trim() || `${displayTitle.slice(0, 32)} — ${nowMonthYear}`;
  const badge = formatBadge(format, pageCount, xlsxScope);
  const totalLabel = pageCount ? `01 / ${String(pageCount).padStart(2, '0')}` : '01 / AUTO';

  const wmEl = watermark.enabled && watermark.text.trim() ? (
    <div style={watermarkStyle(watermark)}>{watermark.text}</div>
  ) : null;

  return (
    <div className="flex flex-col gap-2.5 lg:sticky lg:top-0">
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
          Podgląd na żywo · {format.toUpperCase()}
        </span>
        <span className="rounded-full border border-white/10 bg-[#1B1B20] px-2 py-0.5 text-[10px] font-semibold text-blue-300">
          {badge}
        </span>
      </div>

      {format === 'xlsx' ? (
        <div className="relative flex aspect-[4/3] w-full flex-col overflow-hidden rounded-xl border border-white/20 bg-white text-slate-900 shadow-xl">
          <div className="px-3 py-2 text-white" style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.secondary})` }}>
            <div className="text-[7px] font-bold uppercase tracking-wider opacity-75">Dashboard XLSX</div>
            <div className="truncate text-[11px] font-bold">{displayTitle}</div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 bg-slate-50 p-2">
            {['Przychód', 'Koszty', 'Marża'].map((k, i) => (
              <div key={k} className="rounded border border-slate-200 bg-white px-1.5 py-1">
                <div className="text-[6px] uppercase text-slate-400">{k}</div>
                <div className="text-[9px] font-bold" style={{ color: i === 2 ? theme.highlight : theme.primary }}>
                  {i === 0 ? '420k' : i === 1 ? '265k' : '37%'}
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-1 flex-col gap-2 p-2">
            <div className="overflow-hidden rounded border border-slate-200 text-[7px]">
              <div className="grid grid-cols-3 px-2 py-1 font-bold text-white" style={{ background: theme.primary }}>
                <span>Pozycja</span><span>Plan</span><span>Realizacja</span>
              </div>
              {[['Q1', '95 000', '102 400'], ['Q2', '105 000', '110 800'], ['Suma', '=SUM(B2:B3)', '=SUM(C2:C3)']].map((r, ri) => (
                <div key={r[0]} className={`grid grid-cols-3 px-2 py-1 ${ri === 2 ? 'bg-slate-100 font-bold' : ri % 2 ? 'bg-slate-50' : 'bg-white'}`}>
                  <span>{r[0]}</span><span className="font-mono">{r[1]}</span><span className="font-mono">{r[2]}</span>
                </div>
              ))}
            </div>
            <div className="flex h-12 items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2">
              {[38, 62, 54, 84, 72].map((h, i) => (
                <div key={i} className="flex-1 rounded-t-sm" style={{ height: `${h}%`, background: i % 2 === 0 ? theme.accent : theme.highlight }} />
              ))}
            </div>
          </div>
          <div className="flex gap-1 border-t border-slate-200 bg-slate-100 px-2 py-1 text-[7px] font-semibold">
            <span className="rounded bg-white px-1.5 py-0.5 shadow-xs" style={{ color: theme.accent }}>Dashboard</span>
            <span className="px-1.5 py-0.5 text-slate-500">Dane</span>
            {includeSources && <span className="px-1.5 py-0.5 text-slate-500">Źródła</span>}
          </div>
          {wmEl}
        </div>
      ) : format === 'pptx' ? (
        <div className="relative flex aspect-[16/9] w-full flex-col overflow-hidden rounded-xl border border-white/20 text-white shadow-xl" style={{ background: `linear-gradient(135deg, ${theme.primary} 0%, ${theme.secondary} 60%, ${theme.accent} 100%)` }}>
          <div className="flex flex-1 flex-col justify-between p-4">
            <div>
              <span className="inline-block rounded-full bg-white/15 px-2 py-0.5 text-[6px] font-bold uppercase tracking-widest">Prezentacja 16:9</span>
              <h4 className="mt-2 line-clamp-2 text-[13px] font-bold leading-tight">{displayTitle}</h4>
              <p className="mt-1 text-[7.5px] text-white/75">Wygenerowane automatycznie z treścią i wykresami</p>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {['Analiza', 'Wskaźniki', 'Plan'].map((c, i) => (
                <div key={c} className="rounded-md border border-white/20 bg-white/10 p-1.5">
                  <div className="h-1 w-6 rounded-full" style={{ background: i === 1 ? theme.highlight : '#FFFFFF' }} />
                  <div className="mt-1 text-[7px] font-semibold">{c}</div>
                </div>
              ))}
            </div>
          </div>
          {showFooter && (
            <div className="flex items-center justify-between border-t border-white/15 bg-black/20 px-3 py-1 text-[6px] text-white/70">
              <span className="truncate">{resolvedFooter}</span>
              <span>{totalLabel}</span>
            </div>
          )}
          {wmEl}
        </div>
      ) : (
        <div className="relative flex aspect-[210/297] w-full flex-col overflow-hidden rounded-xl border border-white/20 bg-white text-slate-900 shadow-xl">
          <div className="shrink-0 p-3.5 text-white" style={{ background: `linear-gradient(135deg, ${theme.primary} 0%, ${theme.secondary} 62%, ${theme.accent} 100%)` }}>
            <div className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[6px] font-bold uppercase tracking-wider">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: theme.highlight }} />
              {format === 'docx' ? 'Dokument Word' : 'Raport analityczny'}
            </div>
            <h4 className="mt-2 line-clamp-2 text-[13px] font-bold leading-snug">{displayTitle}</h4>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5">
              {[['KPI 1', '+24%'], ['KPI 2', '18,5'], ['KPI 3', '92%']].map(([lbl, val]) => (
                <div key={lbl} className="rounded border border-white/20 bg-white/10 px-1.5 py-1">
                  <div className="text-[9px] font-bold leading-none">{val}</div>
                  <div className="mt-0.5 text-[5.5px] uppercase opacity-80">{lbl}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-2 p-3">
            <div className="flex items-center gap-1.5">
              <span className="rounded px-1.5 py-0.5 text-[6px] font-bold text-white" style={{ background: theme.primary }}>01</span>
              <span className="text-[8px] font-bold text-slate-800">Podsumowanie wykonawcze</span>
            </div>
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded bg-slate-200" />
              <div className="h-1.5 w-11/12 rounded bg-slate-200" />
              <div className="h-1.5 w-4/5 rounded bg-slate-200" />
            </div>
            <div className="flex h-14 items-end gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
              {[35, 68, 52, 88, 64, 95].map((h, i) => (
                <div key={i} className="flex-1 rounded-t-sm" style={{ height: `${h}%`, background: i % 2 === 0 ? theme.accent : theme.highlight, opacity: 0.9 }} />
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-1.5">
                <div className="h-1 w-10 rounded" style={{ background: theme.accent }} />
                <div className="mt-1 h-1 w-full rounded bg-slate-200" />
                <div className="mt-1 h-1 w-3/4 rounded bg-slate-200" />
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-1.5">
                <div className="h-1 w-10 rounded" style={{ background: theme.highlight }} />
                <div className="mt-1 h-1 w-full rounded bg-slate-200" />
                <div className="mt-1 h-1 w-4/5 rounded bg-slate-200" />
              </div>
            </div>
            {includeSources && (
              <div className="mt-auto rounded border-l-2 bg-slate-50 px-2 py-1 text-[6px] text-slate-500" style={{ borderLeftColor: theme.accent }}>
                <strong className="text-slate-700">Źródła:</strong> [1] Raport branżowy 2026 · [2] Dane rynkowe
              </div>
            )}
          </div>
          {showFooter && (
            <div className="flex items-center justify-between border-t border-slate-200 px-3 py-1.5 text-[6px] text-slate-500">
              <span className="max-w-[175px] truncate">{resolvedFooter}</span>
              <span className="rounded-full px-1.5 py-0.5 font-bold" style={{ color: theme.accent, background: '#F1F5F9' }}>
                {totalLabel}
              </span>
            </div>
          )}
          {wmEl}
        </div>
      )}

      <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2.5 py-1.5 text-[10.5px] text-zinc-400">
        <span className="flex items-center gap-1.5 truncate">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: theme.accent }} />
          {isAutoTheme ? 'Auto (podgląd bazowy)' : theme.name}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-zinc-500">
          {watermark.enabled ? watermark.text || 'WM' : 'Bez WM'}
        </span>
      </div>
    </div>
  );
}
