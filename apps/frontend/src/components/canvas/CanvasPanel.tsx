import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Minimize2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { saveMediaTextAsset } from '../../utils/mediaVaultApi.ts';

interface CanvasPanelProps {
  code: string;
  onChangeCode: (next: string) => void;
  onClose: () => void;
  title?: string;
  isStreaming?: boolean;
}

const ERROR_BRIDGE_SCRIPT = `<script>(function(){function s(m){try{parent.postMessage({type:'nexus-canvas-error',message:String(m)},'*')}catch(e){}}window.addEventListener('error',function(e){s(e.message||'Script error')});window.addEventListener('unhandledrejection',function(e){s(e.reason&&e.reason.message?e.reason.message:String(e.reason||'Unhandled rejection'))});})();</script>`;

function injectErrorBridge(html: string): string {
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${ERROR_BRIDGE_SCRIPT}`);
  return `${ERROR_BRIDGE_SCRIPT}${html}`;
}

export function CanvasPanel({ code, onChangeCode, onClose, title = 'Canvas MVP', isStreaming = false }: CanvasPanelProps) {
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [fullscreen, setFullscreen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [savingVault, setSavingVault] = useState(false);
  const [consoleErrors, setConsoleErrors] = useState<string[]>([]);
  const [consoleExpanded, setConsoleExpanded] = useState(false);
  const wasStreamingRef = useRef(isStreaming);

  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) setTab('preview');
    wasStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && typeof e.data === 'object' && (e.data as { type?: string }).type === 'nexus-canvas-error') {
        const msg = String((e.data as { message?: unknown }).message ?? 'Błąd JS w podglądzie');
        setConsoleErrors((prev) => (prev[prev.length - 1] === msg ? prev : [...prev.slice(-9), msg]));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const previewDoc = useMemo(() => injectErrorBridge(code), [code]);

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg(null), 2400);
  };

  const handleCopy = async () => {
    setExportOpen(false);
    try {
      await navigator.clipboard.writeText(code);
      flashStatus('Skopiowano kod');
    } catch {
      flashStatus('Brak dostępu do schowka');
    }
  };

  const handleDownload = () => {
    setExportOpen(false);
    const safeName = (title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 42) || 'nexus-canvas') + '.html';
    const blob = new Blob([code], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashStatus(`Pobrano ${safeName}`);
  };

  const handleSaveToVault = async () => {
    setExportOpen(false);
    setSavingVault(true);
    try {
      const safeName = (title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 42) || 'nexus-canvas') + '.html';
      await saveMediaTextAsset(safeName, code, 'text/html', title);
      flashStatus('Zapisano w Media Vault');
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : 'Błąd zapisu w Vault');
    } finally {
      setSavingVault(false);
    }
  };

  const btnCls =
    'flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] transition-colors hover:bg-white/[0.07] hover:text-[var(--nx-text)] cursor-pointer';

  return (
    <aside
      aria-label="Canvas Live Preview"
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#141417]'
          : 'flex h-full w-full shrink-0 flex-col border-l border-white/10 bg-[#141417] lg:w-[46%] xl:w-[48%]'
      }
    >
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-white/[0.08] px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <div className="flex shrink-0 items-center rounded-lg border border-white/10 bg-[#0A0A0C] p-0.5">
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                tab === 'code' ? 'bg-[#3B82F6]/20 text-blue-300' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Code</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                tab === 'preview' ? 'bg-[#3B82F6]/20 text-blue-300' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Preview</span>
            </button>
          </div>
          <span className="hidden min-w-0 truncate text-[12px] font-medium text-zinc-400 xl:inline">{title}</span>
          {statusMsg && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-300">
              <Check className="h-3 w-3" /> {statusMsg}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => { setConsoleErrors([]); setReloadKey((k) => k + 1); }}
            title="Odśwież"
            aria-label="Odśwież"
            className={btnCls}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <div className="relative">
            <button
              type="button"
              disabled={savingVault}
              onClick={() => setExportOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-[11.5px] font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Export <ChevronDown className="h-3 w-3" />
            </button>
            {exportOpen && (
              <div className="absolute right-0 top-9 z-30 w-48 rounded-xl border border-white/10 bg-[#1B1B20] p-1 text-xs text-zinc-200 shadow-2xl">
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/10 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-blue-400" /> Pobierz plik HTML
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/10 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-zinc-300" /> Kopiuj kod
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveToVault()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/10 cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5 text-emerald-400" /> Zapisz w Media Vault
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? 'Zamknij pełny ekran' : 'Pełny ekran'}
            aria-label={fullscreen ? 'Zamknij pełny ekran' : 'Pełny ekran'}
            className={btnCls}
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={onClose} title="Zamknij" aria-label="Zamknij Canvas" className={btnCls}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 bg-[#0A0A0C]">
        {tab === 'preview' ? (
          <iframe
            key={reloadKey}
            sandbox="allow-scripts"
            srcDoc={previewDoc}
            title="Canvas MVP Preview"
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <textarea
            value={code}
            onChange={(e) => onChangeCode(e.target.value)}
            spellCheck={false}
            aria-label="Edytuj kod Canvas"
            className="nx-scroll h-full w-full resize-none bg-[#090d16] p-4 font-mono text-[12px] leading-relaxed text-cyan-100 outline-none"
          />
        )}
      </div>

      {consoleErrors.length > 0 && (
        <div className="shrink-0 border-t border-rose-500/30 bg-rose-950/40 px-3 py-1.5 text-[11px] text-rose-200">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setConsoleExpanded((v) => !v)}
              aria-expanded={consoleExpanded}
              className="inline-flex items-center gap-1.5 font-semibold text-rose-300 hover:text-rose-200 cursor-pointer"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Konsola błędów JS ({consoleErrors.length})
              <ChevronDown className={`h-3 w-3 transition-transform ${consoleExpanded ? 'rotate-180' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => { setConsoleErrors([]); setConsoleExpanded(false); }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-rose-200/80 hover:bg-white/10 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" /> Wyczyść
            </button>
          </div>
          {consoleExpanded && (
            <ul className="mt-1.5 max-h-24 space-y-0.5 overflow-auto border-t border-rose-500/20 pt-1.5 font-mono text-[10.5px] text-rose-200/90">
              {consoleErrors.map((err, i) => (
                <li key={i} className="truncate">• {err}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}
