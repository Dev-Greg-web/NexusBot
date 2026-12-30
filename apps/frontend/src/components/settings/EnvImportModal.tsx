import { useCallback, useRef, useState, type DragEvent } from 'react';
import { CheckCircle2, FileUp, Loader2, ShieldCheck, X } from 'lucide-react';
import type { ProviderStatus } from '../../types/ai';
import { importEnvKeysApi, type EnvImportResult } from '../../utils/api';

interface EnvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (providers?: ProviderStatus[]) => void;
}

const PROVIDER_LABELS: Record<'gemini' | 'openrouter' | 'groq', string> = {
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  groq: 'Groq',
};

function pluralKeys(n: number): string {
  if (n === 1) return '1 klucz';
  if (n >= 2 && n <= 4) return `${n} klucze`;
  return `${n} kluczy`;
}

export function EnvImportModal({ isOpen, onClose, onImported }: EnvImportModalProps) {
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState<EnvImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const runPreview = useCallback(async (text: string) => {
    setDoneMsg(null);
    if (!text.trim()) {
      setPreview(null);
      setError(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setPreview(await importEnvKeysApi(text, true));
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Nie udało się przeanalizować pliku .env.');
    } finally {
      setBusy(false);
    }
  }, []);

  const handleFile = useCallback((file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setContent(text);
      void runPreview(text);
    };
    reader.readAsText(file);
  }, [runPreview]);

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  };

  const handleSave = async () => {
    if (!content.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await importEnvKeysApi(content, false);
      setPreview(res);
      setDoneMsg(`Zapisano ${pluralKeys(res.addedCount)}${res.skippedCount > 0 ? `, pominięto duplikaty: ${res.skippedCount}` : ''}.`);
      setContent('');
      onImported(res.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zapisać kluczy.');
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;

  const summaryParts = preview
    ? (['gemini', 'openrouter', 'groq'] as const)
        .filter((p) => preview.summary[p].total > 0)
        .map((p) => `${PROVIDER_LABELS[p]} (${pluralKeys(preview.summary[p].total)})`)
    : [];
  const newCount = preview ? preview.summary.gemini.newCount + preview.summary.openrouter.newCount + preview.summary.groq.newCount : 0;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Importuj plik .env">
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-[95dvh] w-full max-w-[100vw] flex-col overflow-hidden rounded-t-2xl border border-white/[0.1] bg-[#121216] shadow-2xl sm:max-h-[88dvh] sm:max-w-xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileUp className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-[14.5px] font-semibold text-white">Importuj klucze z pliku .env</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="nx-scroll space-y-3.5 overflow-y-auto p-5 text-[12.5px]">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition ${
              dragging ? 'border-[#3B82F6] bg-[#3B82F6]/10' : 'border-white/15 bg-white/[0.02] hover:border-white/30'
            }`}
          >
            <FileUp className="h-5 w-5 text-zinc-400" />
            <span className="font-medium text-zinc-200">Przeciągnij plik .env / .txt lub kliknij, aby wybrać</span>
            <span className="text-[11px] text-zinc-500">Obsługuje GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY (pojedyncze, po przecinku, _1.._4)</span>
            <input ref={fileRef} type="file" accept=".env,.txt,text/plain" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">Lub wklej zawartość pliku .env:</label>
            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onBlur={() => { if (content.trim()) void runPreview(content); }}
              placeholder={'GEMINI_API_KEY=k1,k2\nOPENROUTER_API_KEY_1=...\nGROQ_API_KEY=...'}
              className="w-full rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-[11.5px] text-zinc-200 outline-none focus:border-[#3B82F6]"
            />
            <button
              type="button"
              disabled={busy || !content.trim()}
              onClick={() => void runPreview(content)}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-[12px] font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Podgląd kluczy
            </button>
          </div>

          {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">{error}</p>}
          {doneMsg && (
            <p className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {doneMsg}
            </p>
          )}

          {preview && (
            <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
              <p className="font-medium text-zinc-100">
                {summaryParts.length > 0 ? `Znaleziono: ${summaryParts.join(', ')}` : 'Nie znaleziono żadnych poprawnych kluczy API.'}
              </p>
              {preview.warning && <p className="text-[11.5px] text-amber-300">{preview.warning}</p>}
              {preview.keys.length > 0 && (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {preview.keys.map((k, i) => (
                    <div key={`${k.provider}-${k.last4}-${i}`} className="flex items-center justify-between rounded-lg bg-black/30 px-2.5 py-1.5 font-mono text-[11px]">
                      <span className="text-zinc-200">{PROVIDER_LABELS[k.provider]} · {k.label}</span>
                      <span className="flex items-center gap-2">
                        <span className="text-zinc-400">••••{k.last4}</span>
                        <span className={k.isDuplicate ? 'text-zinc-500' : k.added ? 'text-emerald-400' : 'text-sky-400'}>
                          {k.isDuplicate ? 'duplikat' : k.added ? 'zapisano' : 'nowy'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {preview.detectedInfoVars.length > 0 && (
                <p className="text-[11px] text-zinc-400">Wykryte zmienne środowiskowe (informacyjnie): {preview.detectedInfoVars.join(', ')}</p>
              )}
            </div>
          )}

          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            Pełne klucze nigdy nie trafiają do przeglądarki ani logów — wyświetlany jest tylko sufiks 4 znaków.
          </p>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] bg-[#121216] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
          <button type="button" onClick={onClose} className="h-8 rounded-lg border border-white/10 px-3 text-[12px] text-zinc-300 hover:bg-white/10 cursor-pointer">
            Zamknij
          </button>
          <button
            type="button"
            disabled={busy || !content.trim() || (preview !== null && newCount === 0)}
            onClick={() => void handleSave()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 text-[12px] font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 cursor-pointer"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Zapisz do NEXUS
          </button>
        </div>
      </div>
    </div>
  );
}
