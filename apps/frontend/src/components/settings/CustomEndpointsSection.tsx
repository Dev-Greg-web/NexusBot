import { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Search, Server, Trash2 } from 'lucide-react';
import {
  deleteCustomEndpoint,
  discoverCustomModelsApi,
  fetchCustomEndpoints,
  saveCustomEndpoint,
  scanLocalAiServersApi,
  type CustomOpenAiEndpoint,
  type LocalAiServerStatus,
} from '../../utils/customProvidersApi';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';

export function CustomEndpointsSection() {
  const [endpoints, setEndpoints] = useState<CustomOpenAiEndpoint[]>([]);
  const [servers, setServers] = useState<LocalAiServerStatus[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEndpoints(await fetchCustomEndpoints());
    } catch {
      // Ignore if backend unreachable
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleScan = async () => {
    setScanning(true);
    setScanNotice(null);
    setErr(null);
    try {
      const res = await scanLocalAiServersApi();
      if (res.ok && res.servers) {
        setServers(res.servers);
        const found = res.servers.filter((s) => s.reachable).length;
        setScanNotice(found > 0 ? `Znaleziono ${found} lokalne serwery AI.` : 'Brak uruchomionych serwerów Ollama / LM Studio na 127.0.0.1.');
      } else {
        setScanNotice(res.error || 'Skan lokalnych serwerów AI jest niedostępny w trybie Cloud.');
      }
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd skanowania.'));
    } finally {
      setScanning(false);
    }
  };

  const handleDiscover = async () => {
    setErr(null); setMsg(null);
    if (!baseUrl.trim()) { setErr('Podaj Base URL (np. https://api.deepseek.com/v1).'); return; }
    setDiscovering(true);
    try {
      const res = await discoverCustomModelsApi(baseUrl.trim(), apiKey.trim() || undefined);
      if (res.ok && res.models.length > 0) {
        setDiscovered(res.models);
        setDefaultModel(res.models[0]);
        setMsg(`Wykryto ${res.models.length} modeli.`);
      } else {
        setErr(res.error || 'Endpoint nie zwrócił listy modeli.');
      }
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd odkrywania modeli.'));
    } finally {
      setDiscovering(false);
    }
  };

  const handleSave = async () => {
    setErr(null); setMsg(null);
    if (!baseUrl.trim()) { setErr('Podaj Base URL.'); return; }
    try {
      const next = await saveCustomEndpoint({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        models: discovered,
        defaultModel: defaultModel || discovered[0] || '',
        enabled: true,
      });
      setEndpoints(next);
      setName(''); setBaseUrl(''); setApiKey(''); setDiscovered([]); setDefaultModel('');
      setMsg('Zapisano własny endpoint (klucz zaszyfrowany w sejfie).');
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd zapisu endpointu.'));
    }
  };

  return (
    <div className="space-y-4 border-t border-white/[0.08] pt-4">
      {/* Local AI Scan card */}
      <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[#34D399]" />
            <h4 className="text-[13px] font-semibold text-zinc-100">Lokalne serwery AI</h4>
          </div>
          <button type="button" disabled={scanning} onClick={() => void handleScan()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B1120] px-2.5 text-[11.5px] font-medium text-zinc-200 hover:border-[#2563EB] cursor-pointer disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            Skanuj (Ollama / LM Studio)
          </button>
        </div>
        {scanNotice && <p className="text-[11.5px] text-zinc-400">{scanNotice}</p>}
        {servers.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {servers.map((s) => (
              <div key={s.id} className="rounded-lg border border-white/[0.07] bg-[#0B1120] p-2.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-zinc-100">{s.name}</span>
                  <span className={s.reachable ? 'text-emerald-400' : 'text-zinc-500'}>{s.reachable ? 'Online' : 'Offline'}</span>
                </div>
                {s.models.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {s.models.slice(0, 6).map((m) => (
                      <span key={m} className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">{m}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Custom OpenAI-compatible Endpoint form */}
      <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 space-y-2.5">
        <h4 className="text-[13px] font-semibold text-zinc-100">Własny endpoint OpenAI-compatible</h4>
        {err && <p className="text-[11.5px] text-rose-300">{err}</p>}
        {msg && <p className="text-[11.5px] text-emerald-300">{msg}</p>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nazwa (np. DeepSeek)" className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
          <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API Key (opcjonalny)" className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={discovering} onClick={() => void handleDiscover()} className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 text-[11.5px] font-medium text-sky-300 cursor-pointer disabled:opacity-50">
            <Search className="h-3.5 w-3.5" /> Wykryj modele
          </button>
          {discovered.length > 0 && (
            <select value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} className="rounded-lg border border-white/15 bg-[#0B1120] px-2.5 py-1 text-[12px] text-zinc-100">
              {discovered.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          <button type="button" onClick={() => void handleSave()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2563EB] px-3 text-[11.5px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer">
            <Plus className="h-3.5 w-3.5" /> Zapisz endpoint
          </button>
        </div>

        {endpoints.length > 0 && (
          <div className="space-y-1.5 pt-2">
            {endpoints.map((ep) => (
              <div key={ep.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0B1120] px-3 py-2 text-[12px]">
                <div className="min-w-0">
                  <span className="font-semibold text-zinc-100">{ep.name}</span>
                  <span className="ml-2 truncate font-mono text-[10.5px] text-zinc-500">{ep.baseUrl}</span>
                  {ep.defaultModel && <span className="ml-2 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-sky-300">{ep.defaultModel}</span>}
                </div>
                <button type="button" onClick={() => void deleteCustomEndpoint(ep.id).then(setEndpoints)} className="text-zinc-500 hover:text-rose-400 cursor-pointer" aria-label={`Usuń ${ep.name}`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
