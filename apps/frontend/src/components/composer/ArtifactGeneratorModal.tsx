import { useEffect, useState } from 'react';
import { FileCode2, FileSpreadsheet, FileText, Minus, Plus, Presentation, Sparkles, X } from 'lucide-react';
import {
  FALLBACK_THEMES, fetchArtifactThemesApi, generateArtifactStreamApi,
  type ArtifactFormat, type ArtifactGenerateRequest, type ArtifactStep, type ArtifactThemeSummary, type WatermarkConfig, type XlsxScope,
} from '../../utils/artifactApi';
import { ArtifactLivePreview } from './ArtifactLivePreview';
import { ArtifactWatermarkControls } from './ArtifactWatermarkControls';

import type { ArtifactConfigPayload } from '../../types/ai';

interface Props {
  initialTopic?: string;
  initialConfig?: Partial<ArtifactConfigPayload> | null;
  selectedModelId?: string | null;
  selectedProvider?: string | null;
  onStart?: () => void;
  onCancel?: () => void;
  onClose: () => void;
  onGenerated: (message: string) => void;
  onSubmitBackground?: (payload: ArtifactGenerateRequest) => void;
  onProgress?: (phase: ArtifactStep, detail: string) => void;
  onError?: (message: string) => void;
}

const FORMATS: Array<{ id: ArtifactFormat; label: string; desc: string; icon: typeof FileText }> = [
  { id: 'pdf', label: 'PDF', desc: 'Raport A4', icon: FileText },
  { id: 'docx', label: 'DOCX', desc: 'Word', icon: FileText },
  { id: 'xlsx', label: 'XLSX', desc: 'Dashboard', icon: FileSpreadsheet },
  { id: 'pptx', label: 'PPTX', desc: 'Prezentacja', icon: Presentation },
  { id: 'html', label: 'HTML', desc: 'Interaktywny', icon: FileCode2 },
  { id: 'md', label: 'MD', desc: 'Markdown', icon: FileText },
];

const PAGE_CHIPS: Array<number | null> = [null, 2, 4, 6, 8, 12];

export function ArtifactGeneratorModal({
  initialTopic = '', initialConfig, selectedModelId, selectedProvider, onStart, onCancel, onClose, onGenerated, onSubmitBackground, onProgress, onError,
}: Props) {
  const [themes, setThemes] = useState<ArtifactThemeSummary[]>(FALLBACK_THEMES);
  const [topic, setTopic] = useState(initialConfig?.topic ?? initialTopic);
  const [format, setFormat] = useState<ArtifactFormat>(initialConfig?.format ?? 'pdf');
  const [theme, setTheme] = useState('auto');
  const initPages = initialConfig?.targetPages ?? 4;
  const [targetPages, setTargetPages] = useState<number | null>(initPages);
  const [pagesDraft, setPagesDraft] = useState(String(initPages));
  const [xlsxScope, setXlsxScope] = useState<XlsxScope>('standard');
  const [language, setLanguage] = useState(initialConfig?.language ?? 'Polski');
  const [includeSources, setIncludeSources] = useState(initialConfig?.includeSources ?? true);
  const [includeFooter, setIncludeFooter] = useState(true);
  const [footerText, setFooterText] = useState('');
  const [wm, setWm] = useState<WatermarkConfig>({
    enabled: false, text: 'POUFNE', position: 'diagonal_center', sizePreset: 'medium',
    scale: 1, opacity: 0.06, rotation: -32, replaceFooter: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'settings' | 'preview'>('settings');

  useEffect(() => { void fetchArtifactThemesApi().then(setThemes); }, []);

  const selectedTheme = themes.find((t) => t.id === theme) ?? themes[0];
  const topicValid = topic.trim().length >= 3;

  const applyPages = (val: number | null) => {
    setTargetPages(val);
    setPagesDraft(val === null ? '' : String(val));
  };

  const commitPagesDraft = () => {
    const raw = pagesDraft.trim();
    if (!raw) { applyPages(null); return; }
    const num = Math.round(Number(raw));
    if (!Number.isFinite(num)) { applyPages(4); return; }
    applyPages(Math.max(1, Math.min(30, num)));
  };

  const stepPages = (delta: number) => {
    const base = targetPages ?? 4;
    applyPages(Math.max(1, Math.min(30, base + delta)));
  };

  const handleSubmit = () => {
    if (!topicValid) { setError('Temat dokumentu musi mieć co najmniej 3 znaki.'); return; }
    commitPagesDraft();
    const parsedPages = pagesDraft.trim() ? Math.max(1, Math.min(30, Math.round(Number(pagesDraft) || 4))) : undefined;
    const payload: ArtifactGenerateRequest = {
      topic: topic.trim(), format, theme,
      ...(selectedProvider ? { provider: selectedProvider } : {}),
      ...(selectedModelId ? { modelId: selectedModelId } : {}),
      targetPages: format === 'xlsx' || format === 'md' || format === 'html' ? undefined : parsedPages,
      xlsxScope: format === 'xlsx' ? xlsxScope : undefined,
      language, includeSources, includeFooter, footerText: footerText.trim() || undefined,
      watermark: wm.enabled ? wm : undefined,
    };
    onStart?.();
    onClose();
    if (onSubmitBackground) {
      onSubmitBackground(payload);
      return;
    }
    onProgress?.('ai_writing', 'Zbieram źródła…');
    void generateArtifactStreamApi(payload, (phase, detail) => {
      onProgress?.(phase, detail || phase);
    }).then((res) => {
      if (!res.ok) { onError?.(res.error || 'Błąd generowania artefaktu.'); return; }
      const pageInfo = res.pageCount ? `, ${res.pageCount} str.` : '';
      onGenerated(`Wygenerowano ${res.format.toUpperCase()} (styl: ${res.themeId ?? theme}${pageInfo}${res.mediaAssetId ? ', zapisano w Media Vault' : ''}).`);
    }).catch((e) => {
      onError?.(e instanceof Error ? e.message : String(e));
    });
  };

  const inputCls = 'w-full rounded-lg border border-white/[0.1] bg-[#0D0D10] px-2.5 py-2 sm:py-1.5 text-base sm:text-[12px] text-zinc-100 outline-none focus:border-[#3B82F6]/60';
  const lblCls = 'mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400';

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div role="dialog" aria-label="Generuj artefakt" className="flex max-h-[95dvh] w-full max-w-[100vw] flex-col overflow-hidden rounded-t-2xl border border-white/[0.1] bg-[#141417] text-zinc-100 shadow-2xl sm:max-h-[92dvh] sm:max-w-5xl sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-400" />
            <h3 className="text-[14px] font-semibold">Generuj artefakt</h3>
          </div>
          <button type="button" onClick={() => { onCancel?.(); onClose(); }} className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white sm:min-h-0 sm:min-w-0 sm:p-1 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex shrink-0 border-b border-white/[0.08] bg-[#101014] px-4 py-1.5 lg:hidden">
          <button type="button" onClick={() => setMobileTab('settings')} className={`flex-1 rounded-lg py-2 text-[12px] font-semibold cursor-pointer ${mobileTab === 'settings' ? 'bg-[#3B82F6]/20 text-blue-200' : 'text-zinc-400'}`}>Ustawienia</button>
          <button type="button" onClick={() => setMobileTab('preview')} className={`flex-1 rounded-lg py-2 text-[12px] font-semibold cursor-pointer ${mobileTab === 'preview' ? 'bg-[#3B82F6]/20 text-blue-200' : 'text-zinc-400'}`}>Podgląd</button>
        </div>

        <div className="nx-scroll flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_290px]">
            <div className={`space-y-3.5 ${mobileTab === 'preview' ? 'hidden lg:block' : 'block'}`}>
              <div>
                <label className={lblCls}>Temat dokumentu *</label>
                <textarea rows={2} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Np. Analiza rynku energii słonecznej w Polsce 2026" className={inputCls} />
                {!topicValid && topic.length > 0 && (
                  <p className="mt-1 text-[10.5px] text-amber-300">Wpisz minimum 3 znaki, aby uruchomić generator.</p>
                )}
              </div>

              <div>
                <label className={lblCls}>Format</label>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {FORMATS.map(({ id, label, desc, icon: Icon }) => (
                    <button key={id} type="button" onClick={() => setFormat(id)} className={`flex flex-col items-center rounded-xl border px-2 py-1.5 text-center transition cursor-pointer ${format === id ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:border-white/[0.16]'}`}>
                      <Icon className="mb-0.5 h-3.5 w-3.5" />
                      <span className="text-[11px] font-bold">{label}</span>
                      <span className="text-[9px] text-zinc-400">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className={lblCls}>Styl wizualny</label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  <button type="button" onClick={() => setTheme('auto')} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] cursor-pointer ${theme === 'auto' ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300'}`}>
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="truncate font-semibold">Auto (AI)</span>
                  </button>
                  {themes.map((t) => (
                    <button key={t.id} type="button" onClick={() => setTheme(t.id)} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] cursor-pointer ${theme === t.id ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300'}`}>
                      <span className="flex shrink-0 -space-x-1">
                        <span className="h-3 w-3 rounded-full border border-black/40" style={{ background: t.primary }} />
                        <span className="h-3 w-3 rounded-full border border-black/40" style={{ background: t.accent }} />
                        <span className="h-3 w-3 rounded-full border border-black/40" style={{ background: t.highlight }} />
                      </span>
                      <span className="truncate">{t.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.35fr_0.9fr_0.85fr]">
                {format === 'xlsx' ? (
                  <div>
                    <label className={lblCls}>Zakres skoroszytu</label>
                    <select value={xlsxScope} onChange={(e) => setXlsxScope(e.target.value as XlsxScope)} className={inputCls}>
                      <option value="compact">Compact (2 arkusze)</option>
                      <option value="standard">Standard (4 arkusze)</option>
                      <option value="full">Full (6+ arkuszy)</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className={lblCls}>Liczba {format === 'pptx' ? 'slajdów' : 'stron'}</label>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => stepPages(-1)} aria-label="Mniej stron" className="rounded-lg border border-white/[0.1] bg-[#0D0D10] p-1.5 text-zinc-300 hover:bg-white/10 cursor-pointer"><Minus className="h-3.5 w-3.5" /></button>
                      <input type="text" inputMode="numeric" value={pagesDraft} placeholder="Auto" onChange={(e) => { const v = e.target.value; if (/^\d{0,2}$/.test(v)) { setPagesDraft(v); setTargetPages(v ? Number(v) : null); } }} onBlur={commitPagesDraft} className={`${inputCls} text-center font-semibold`} />
                      <button type="button" onClick={() => stepPages(1)} aria-label="Więcej stron" className="rounded-lg border border-white/[0.1] bg-[#0D0D10] p-1.5 text-zinc-300 hover:bg-white/10 cursor-pointer"><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {PAGE_CHIPS.map((c) => {
                        const active = c === targetPages;
                        return (
                          <button key={String(c)} type="button" onClick={() => applyPages(c)} className={`rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer ${active ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-blue-200' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-400 hover:text-zinc-200'}`}>
                            {c === null ? 'Auto' : c}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div>
                  <label className={lblCls}>Język</label>
                  <select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputCls}>
                    <option value="Polski">Polski</option>
                    <option value="English">English</option>
                    <option value="Deutsch">Deutsch</option>
                    <option value="Español">Español</option>
                    <option value="Français">Français</option>
                    <option value="Auto">Auto</option>
                  </select>
                </div>
                <div className="flex flex-col justify-start gap-2 pt-4 text-[11.5px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={includeSources} onChange={(e) => setIncludeSources(e.target.checked)} />
                    <span>Źródła</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={includeFooter} onChange={(e) => setIncludeFooter(e.target.checked)} />
                    <span>Stopka</span>
                  </label>
                </div>
              </div>

              {includeFooter && (
                <div>
                  <label className={lblCls}>Tekst stopki (opcjonalnie)</label>
                  <input value={footerText} onChange={(e) => setFooterText(e.target.value)} placeholder="Puste = automatycznie z tytułu + bieżącego miesiąca/roku" className={inputCls} />
                </div>
              )}

              <ArtifactWatermarkControls value={wm} onChange={setWm} inputCls={inputCls} lblCls={lblCls} />

              {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">{error}</p>}
            </div>

            <div className={mobileTab === 'settings' ? 'hidden lg:block' : 'block'}>
              <ArtifactLivePreview
                topic={topic}
                format={format}
                theme={selectedTheme}
                isAutoTheme={theme === 'auto'}
                pageCount={targetPages}
                xlsxScope={xlsxScope}
                includeFooter={includeFooter}
                includeSources={includeSources}
                footerText={footerText}
                watermark={wm}
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] bg-[#141417] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
          <button type="button" onClick={() => { onCancel?.(); onClose(); }} className="min-h-[42px] sm:min-h-0 rounded-lg border border-white/[0.1] px-4 py-2 sm:px-3.5 sm:py-1.5 text-[12px] text-zinc-300 hover:bg-white/[0.06] cursor-pointer">Anuluj</button>
          <button type="button" disabled={!topicValid} onClick={handleSubmit} className="flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-[#3B82F6] px-5 py-2 sm:px-4 sm:py-1.5 text-[12px] font-semibold text-white hover:bg-blue-500 disabled:opacity-45 cursor-pointer">
            <Sparkles className="h-3.5 w-3.5" />
            Generuj
          </button>
        </div>
      </div>
    </div>
  );
}
