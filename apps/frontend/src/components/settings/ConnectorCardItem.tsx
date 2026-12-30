import React, { useState } from 'react';
import { ChevronDown, ChevronRight, KeyRound, Plug, RefreshCw, Trash2 } from 'lucide-react';
import type { ConnectorView } from '../../utils/connectorsApi.ts';

function statusDotClass(status?: string): string {
  if (status === 'connected') return 'bg-emerald-400';
  if (status === 'error') return 'bg-rose-400';
  return 'bg-zinc-500';
}

interface ConnectorCardItemProps {
  connector: ConnectorView;
  testing: boolean;
  toolsOpen: boolean;
  onToggleTools: () => void;
  onTest: () => void;
  onToggleEnabled: () => void;
  onDelete: () => void;
  onSaveSecrets: (secrets: Record<string, string>) => Promise<void>;
}

export const ConnectorCardItem: React.FC<ConnectorCardItemProps> = ({
  connector: c, testing, toolsOpen, onToggleTools, onTest, onToggleEnabled, onDelete, onSaveSecrets,
}) => {
  const [secretsOpen, setSecretsOpen] = useState(false);
  const [draftSecrets, setDraftSecrets] = useState<Record<string, string>>({});
  const [customKey, setCustomKey] = useState('');
  const [customVal, setCustomVal] = useState('');
  const [saving, setSaving] = useState(false);

  const requiredKeys = c.requiredSecretKeys ?? c.secretKeys ?? [];
  const savedSet = new Set(c.secretKeys ?? []);
  const missingKeys = requiredKeys.filter((k) => !savedSet.has(k));

  const handleSave = async () => {
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(draftSecrets)) {
      if (v.trim()) payload[k] = v.trim();
    }
    if (customKey.trim() && customVal.trim()) {
      payload[customKey.trim()] = customVal.trim();
    }
    if (Object.keys(payload).length === 0) return;
    setSaving(true);
    try {
      await onSaveSecrets(payload);
      setDraftSecrets({});
      setCustomKey('');
      setCustomVal('');
      setSecretsOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusDotClass(c.status)}`} title={c.status} />
          <Plug className="h-4 w-4 shrink-0 text-[#3B82F6]" />
          <div className="min-w-0">
            <p className="font-medium text-zinc-100 truncate">
              {c.name} <span className="text-zinc-500">({c.kind})</span>
            </p>
            {c.description && <p className="text-[10.5px] text-zinc-500 truncate">{c.description}</p>}
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
              <span>Status: {c.status ?? 'disconnected'} · Narzędzi: {c.tools.length}</span>
              {requiredKeys.length === 0 ? (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">Bez klucza</span>
              ) : (
                requiredKeys.map((k) => {
                  const has = savedSet.has(k);
                  return (
                    <span
                      key={k}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        has ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {has ? '✓' : '⚠'} {k}
                    </span>
                  );
                })
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSecretsOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] cursor-pointer ${
              missingKeys.length > 0 ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30' : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
          >
            <KeyRound className="h-3 w-3" /> Klucze
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={onTest}
            className="inline-flex items-center gap-1 rounded-lg border border-[#3B82F6]/30 bg-[#3B82F6]/15 px-2.5 py-1 text-[11px] text-blue-200 hover:bg-[#3B82F6]/25 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${testing ? 'animate-spin' : ''}`} />
            Testuj / Połącz
          </button>
          <button
            type="button"
            onClick={onToggleEnabled}
            className={`rounded-lg px-2 py-1 text-[11px] cursor-pointer ${c.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/5 text-zinc-400'}`}
          >
            {c.enabled ? 'Aktywny' : 'Wyłączony'}
          </button>
          <button type="button" onClick={onDelete} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer" aria-label="Usuń Connector">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {secretsOpen && (
        <div className="mt-2.5 flex flex-col gap-2 rounded-lg border border-amber-500/25 bg-[#0F0F13] p-2.5">
          <p className="text-[10.5px] font-medium text-amber-200">Dopisz lub zaktualizuj sekrety w zaszyfrowanym skarbcu:</p>
          {requiredKeys.map((k) => (
            <label key={k} className="flex flex-col gap-1 text-[10px] text-zinc-400">
              <span className="font-mono">{k} {savedSet.has(k) ? '(zapisany — wpisz nowy aby nadpisać)' : '(wymagany)'}</span>
              <input
                type="password"
                value={draftSecrets[k] ?? ''}
                onChange={(e) => setDraftSecrets((p) => ({ ...p, [k]: e.target.value }))}
                placeholder={`Wartość dla ${k}`}
                className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60"
              />
            </label>
          ))}
          <div className="flex flex-wrap gap-1.5">
            <input
              type="text"
              value={customKey}
              onChange={(e) => setCustomKey(e.target.value)}
              placeholder="Inna nazwa zmiennej (opcj.)"
              className="w-44 rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2 py-1 text-[10.5px] font-mono outline-none focus:border-[#3B82F6]/60"
            />
            <input
              type="password"
              value={customVal}
              onChange={(e) => setCustomVal(e.target.value)}
              placeholder="Wartość"
              className="flex-1 min-w-[140px] rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2 py-1 text-[10.5px] outline-none focus:border-[#3B82F6]/60"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Zapisywanie...' : 'Zapisz w skarbcu'}
            </button>
          </div>
        </div>
      )}

      {c.lastError && (
        <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-300">
          {c.lastError}
        </p>
      )}

      {c.tools.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={onToggleTools}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            {toolsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Wykryte narzędzia ({c.tools.length})
          </button>
          {toolsOpen && (
            <ul className="mt-1.5 grid gap-1 rounded-lg border border-white/[0.08] bg-[#0F0F13] p-2 text-[11px] text-zinc-300">
              {c.tools.map((t) => (
                <li key={t.name} className="truncate font-mono">
                  {t.name}{t.description ? ` — ${t.description}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
