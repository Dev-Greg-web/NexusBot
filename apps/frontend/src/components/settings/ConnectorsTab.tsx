import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import {
  createConnector, deleteConnector, importConnectorsJson,
  listConnectors, updateConnector,
  type ConnectorKind, type ConnectorView,
} from '../../utils/connectorsApi.ts';
import { apiFetch } from '../../utils/apiClient.ts';
import { ConnectorCardItem } from './ConnectorCardItem.tsx';
import { CONNECTOR_PRESETS, type ConnectorPreset } from './connectorPresets.ts';

export const ConnectorsTab: React.FC = () => {
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<ConnectorPreset | null>(null);
  const [presetSecret, setPresetSecret] = useState('');
  const [presetCwd, setPresetCwd] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiDraft, setAiDraft] = useState<{ name: string; description?: string; kind: ConnectorKind; config: Record<string, unknown>; requiredSecrets: string[] } | null>(null);
  const [aiSecrets, setAiSecrets] = useState<Record<string, string>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = () => listConnectors().then(setConnectors).catch(() => {});
  useEffect(() => { refresh(); }, []);

  const activeConnectors = connectors.filter((c) => c.enabled);
  const inactiveConnectors = connectors.filter((c) => !c.enabled);

  const installPreset = async () => {
    if (!selectedPreset) return;
    setError(null);
    try {
      const secrets = selectedPreset.secretKey && presetSecret.trim() ? { [selectedPreset.secretKey]: presetSecret.trim() } : undefined;
      const config = selectedPreset.requiresCwd && presetCwd.trim() ? { ...selectedPreset.config, cwd: presetCwd.trim() } : selectedPreset.config;
      await createConnector({ id: selectedPreset.id, name: selectedPreset.name, description: selectedPreset.description, kind: selectedPreset.kind, config, secrets });
      setSelectedPreset(null); setPresetSecret(''); setPresetCwd(''); refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Nie udało się zainstalować Connectora'); }
  };

  const handleTest = async (id: string) => {
    setTestingId(id); setError(null);
    try {
      const res = await apiFetch(`/api/connectors/${encodeURIComponent(id)}/test`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) setError(data.error ?? 'Test połączenia nie powiódł się');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Błąd testowania połączenia'); }
    finally { setTestingId(null); }
  };

  const handleAiPrepare = async () => {
    if (!aiPrompt.trim()) return;
    setError(null);
    try {
      const res = await apiFetch('/api/connectors/ai-prepare', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt.trim() }),
      });
      if (!res.ok) throw new Error('Nie udało się przygotować konfiguracji');
      const data = (await res.json()) as { draft: typeof aiDraft };
      setAiDraft(data.draft); setAiSecrets({});
    } catch (e) { setError(e instanceof Error ? e.message : 'Błąd AI Connector Installer'); }
  };

  const handleInstallDraft = async () => {
    if (!aiDraft) return;
    setError(null);
    try {
      await createConnector({ name: aiDraft.name, description: aiDraft.description, kind: aiDraft.kind, config: aiDraft.config, secrets: aiSecrets });
      setAiDraft(null); setAiPrompt(''); refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Błąd instalacji'); }
  };

  const handleImportJson = async () => {
    setError(null);
    try { await importConnectorsJson(JSON.parse(jsonText) as Record<string, unknown>); setJsonText(''); refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Nieprawidłowy JSON'); }
  };

  const renderCard = (c: ConnectorView) => (
    <ConnectorCardItem
      key={c.id} connector={c} testing={testingId === c.id}
      toolsOpen={Boolean(expandedTools[c.id])}
      onToggleTools={() => setExpandedTools((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
      onTest={() => handleTest(c.id)}
      onToggleEnabled={() => updateConnector(c.id, { enabled: !c.enabled }).then(refresh)}
      onDelete={() => deleteConnector(c.id).then(refresh)}
      onSaveSecrets={async (secrets) => { await updateConnector(c.id, { secrets }); await refresh(); }}
    />
  );

  return (
    <div className="flex flex-col gap-5 text-xs text-zinc-100">
      {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">{error}</p>}

      <section className="space-y-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
          Aktywne konektory ({activeConnectors.length})
        </h4>
        {activeConnectors.length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-[#141417] p-3 text-zinc-400">Brak aktywnych konektorów. Włącz poniżej lub dodaj preset.</p>
        ) : (
          <div className="grid gap-2">{activeConnectors.map(renderCard)}</div>
        )}
      </section>

      <section className="space-y-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Wyłączone / do konfiguracji ({inactiveConnectors.length})
        </h4>
        <div className="grid gap-2">{inactiveConnectors.map(renderCard)}</div>
      </section>

      <div className="rounded-2xl border border-white/[0.08] bg-[#141417]">
        <button type="button" onClick={() => setPresetsOpen((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-left text-[12px] font-semibold text-zinc-200 hover:text-white cursor-pointer">
          <span>Szybkie presety ({CONNECTOR_PRESETS.length})</span>
          {presetsOpen ? <ChevronDown className="h-4 w-4 text-zinc-400" /> : <ChevronRight className="h-4 w-4 text-zinc-400" />}
        </button>
        {presetsOpen && (
          <div className="space-y-3 border-t border-white/[0.08] p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {CONNECTOR_PRESETS.map((p) => (
                <button key={p.id} type="button" onClick={() => { setSelectedPreset(p); setPresetSecret(''); setPresetCwd(''); }} className={`rounded-xl border p-3 text-left transition cursor-pointer ${selectedPreset?.id === p.id ? 'border-[#3B82F6] bg-[#3B82F6]/10' : 'border-white/[0.08] bg-[#1B1B20] hover:border-white/[0.16]'}`}>
                  <p className="flex items-center gap-1.5 font-semibold text-zinc-100"><span aria-hidden="true">{p.icon}</span><span>{p.name}</span></p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">{p.description}</p>
                </button>
              ))}
            </div>
            {selectedPreset && (
              <div className="flex flex-col gap-2 rounded-xl border border-[#3B82F6]/30 bg-[#0F0F13] p-3">
                <p className="font-semibold text-blue-200">{selectedPreset.icon} Instalacja: {selectedPreset.name}</p>
                {selectedPreset.setupHint && <p className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">{selectedPreset.setupHint}</p>}
                {selectedPreset.requiresCwd && <input type="text" value={presetCwd} onChange={(e) => setPresetCwd(e.target.value)} placeholder="Ścieżka do google-flow-kit" className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5" />}
                {selectedPreset.secretKey && <input type="password" value={presetSecret} onChange={(e) => setPresetSecret(e.target.value)} placeholder={selectedPreset.secretLabel ?? selectedPreset.secretKey} className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5" />}
                <div className="flex gap-2">
                  <button type="button" onClick={installPreset} className="rounded-lg bg-[#3B82F6] px-3 py-1.5 font-medium text-white hover:bg-blue-500 cursor-pointer">Zainstaluj Connector</button>
                  <button type="button" onClick={() => setSelectedPreset(null)} className="rounded-lg bg-[#1B1B20] px-3 py-1.5 text-zinc-300 cursor-pointer">Anuluj</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-3.5">
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-zinc-200">
          <Sparkles className="h-3.5 w-3.5 text-[#3B82F6]" /> Dodaj przez AI
        </div>
        <div className="flex gap-2">
          <input value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="np. Podepnij mi MCP z https://github.com/..." className="flex-1 rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-1.5 outline-none focus:border-[#3B82F6]/60" />
          <button type="button" onClick={handleAiPrepare} className="rounded-xl bg-[#3B82F6] px-3.5 py-1.5 font-medium text-white hover:bg-blue-500 cursor-pointer">Przygotuj</button>
        </div>
        {aiDraft && (
          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-[#3B82F6]/30 bg-[#0F0F13] p-3">
            <p className="font-semibold text-blue-200">Zatwierdź: {aiDraft.name} ({aiDraft.kind})</p>
            {aiDraft.description && <p className="text-[11px] text-zinc-400">{aiDraft.description}</p>}
            {aiDraft.requiredSecrets.map((key) => (
              <input key={key} type="password" value={aiSecrets[key] ?? ''} onChange={(e) => setAiSecrets((prev) => ({ ...prev, [key]: e.target.value }))} placeholder={key} className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5" />
            ))}
            <button type="button" onClick={handleInstallDraft} className="self-start rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white cursor-pointer">Zainstaluj i testuj</button>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-white/[0.08] bg-[#141417]">
        <button type="button" onClick={() => setAdvancedOpen((v) => !v)} className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer">
          {advancedOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          Zaawansowane (Wklej JSON z Claude)
        </button>
        {advancedOpen && (
          <div className="flex flex-col gap-2 px-4 pb-3">
            <textarea rows={4} value={jsonText} onChange={(e) => setJsonText(e.target.value)} placeholder='{ "mcpServers": { ... } }' className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-2 font-mono outline-none" />
            <button type="button" onClick={handleImportJson} className="self-start rounded-lg bg-[#3B82F6] px-3 py-1.5 font-medium text-white cursor-pointer">Importuj JSON</button>
          </div>
        )}
      </div>
    </div>
  );
};
