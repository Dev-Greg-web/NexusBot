import { useState } from 'react';
import { ChevronDown, ChevronRight, FlaskConical, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';

export type CheckScriptMode = 'disabled' | 'http_json' | 'local_command';

export interface CheckScriptFormValue {
  mode: CheckScriptMode;
  url?: string;
  jsonPath?: string;
  command?: string;
}

interface CheckScriptSectionProps {
  value: CheckScriptFormValue;
  onChange: (next: CheckScriptFormValue) => void;
}

export function CheckScriptSection({ value, onChange }: CheckScriptSectionProps) {
  const [open, setOpen] = useState(value.mode !== 'disabled');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ wakeAgent?: boolean; reason?: string; error?: string } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/missions/check-script/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),
      });
      setTestResult((await res.json()) as { wakeAgent?: boolean; reason?: string; error?: string });
    } catch (err) {
      setTestResult({ wakeAgent: false, error: err instanceof Error ? err.message : 'Błąd testu.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#141417]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[12px] font-medium text-zinc-200 cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
          Warunek wstępny (0 tokenów)
        </span>
        <span className="flex items-center gap-1 text-[10.5px] text-zinc-400">
          {value.mode === 'disabled' ? 'Wyłączony' : value.mode === 'http_json' ? 'URL / JSON' : 'Skrypt lokalny'}
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-white/[0.07] p-3">
          <select
            value={value.mode}
            onChange={(e) => onChange({ ...value, mode: e.target.value as CheckScriptMode })}
            aria-label="Tryb warunku wstępnego"
            className="w-full rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
          >
            <option value="disabled">Wyłączony</option>
            <option value="http_json">Sprawdź adres URL (zmiana treści / JSON)</option>
            <option value="local_command">{'Lokalny skrypt (JSON {"wakeAgent": false})'}</option>
          </select>

          {value.mode === 'http_json' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="url"
                value={value.url ?? ''}
                onChange={(e) => onChange({ ...value, url: e.target.value })}
                placeholder="https://api.example.com/status.json"
                className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
              />
              <input
                type="text"
                value={value.jsonPath ?? ''}
                onChange={(e) => onChange({ ...value, jsonPath: e.target.value })}
                placeholder="Pole JSON (opcjonalne, np. data.version)"
                className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
              />
            </div>
          )}

          {value.mode === 'local_command' && (
            <input
              type="text"
              value={value.command ?? ''}
              onChange={(e) => onChange({ ...value, command: e.target.value })}
              placeholder='node check.js (ostatnia linia JSON: {"wakeAgent": false})'
              className="w-full rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 font-mono text-[11.5px] text-zinc-100 outline-none focus:border-[#2563EB]"
            />
          )}

          {value.mode !== 'disabled' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 text-[11px] font-medium text-sky-300 cursor-pointer disabled:opacity-50"
              >
                <FlaskConical className="h-3 w-3" />
                {testing ? 'Testuję…' : 'Testuj warunek teraz'}
              </button>
              {testResult && (
                <span className={`text-[11px] ${testResult.error ? 'text-amber-300' : testResult.wakeAgent ? 'text-emerald-300' : 'text-zinc-400'}`}>
                  {testResult.error ? testResult.reason || testResult.error : `${testResult.wakeAgent ? 'WAKE' : 'SKIP (0 tok)'}: ${testResult.reason}`}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
