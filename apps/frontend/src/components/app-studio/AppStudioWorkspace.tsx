import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code2, Download, Eye, History, Monitor, RefreshCw, Save, Send, Smartphone, Sparkles, Trash2, X } from 'lucide-react';
import {
  createAppStudioProjectApi,
  deleteAppStudioProjectApi,
  fetchAppStudioProjects,
  fetchAppStudioTemplates,
  iterateAppStudioProjectApi,
  restoreAppStudioVersionApi,
  saveAppStudioToVaultApi,
  type AppStudioProject,
  type AppStudioTemplateMeta,
} from '../../utils/appStudioApi';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';

interface AppStudioWorkspaceProps {
  isOpen: boolean;
  onClose: () => void;
}

function buildBridgeScript(projectId: string): string {
  const safeId = JSON.stringify(projectId);
  return `<script>(function(){if(window.nexusAppStorage)return;var pid=${safeId},p={},n=0;window.addEventListener('message',function(e){var d=e&&e.data;if(!d||d.type!=='nexus:app-storage-res'||!d.reqId)return;var c=p[d.reqId];if(!c)return;delete p[d.reqId];c(d.value);});window.nexusAppStorage={get:function(k){return new Promise(function(r){var id='s'+(++n)+'-'+Date.now();p[id]=r;parent.postMessage({type:'nexus:app-storage-get',projectId:pid,key:String(k),reqId:id},'*');setTimeout(function(){if(p[id]){delete p[id];r(null);}},1200);});},set:function(k,v){parent.postMessage({type:'nexus:app-storage-set',projectId:pid,key:String(k),value:v},'*');return Promise.resolve(true);}};})();</script>`;
}

export function AppStudioWorkspace({ isOpen, onClose }: AppStudioWorkspaceProps) {
  const [templates, setTemplates] = useState<AppStudioTemplateMeta[]>([]);
  const [projects, setProjects] = useState<AppStudioProject[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const load = useCallback(async () => {
    try {
      const [tpls, projs] = await Promise.all([fetchAppStudioTemplates(), fetchAppStudioProjects()]);
      setTemplates(tpls);
      setProjects(projs);
      if (!activeId && projs[0]) setActiveId(projs[0].id);
    } catch (e) {
      setError(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd ładowania App Studio.'));
    }
  }, [activeId]);

  useEffect(() => {
    if (!isOpen) return;
    void load();
  }, [isOpen, load]);

  useEffect(() => {
    if (!isOpen) return;
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const d = ev.data as { type?: string; projectId?: string; key?: string; value?: unknown; reqId?: string };
      if (!d?.projectId || !d.key) return;
      const storageKey = `nexus_app_state:${d.projectId}`;
      try {
        const current = JSON.parse(localStorage.getItem(storageKey) || '{}') as Record<string, unknown>;
        if (d.type === 'nexus:app-storage-set') {
          current[d.key] = d.value;
          localStorage.setItem(storageKey, JSON.stringify(current));
        } else if (d.type === 'nexus:app-storage-get' && d.reqId) {
          iframeRef.current.contentWindow?.postMessage(
            { type: 'nexus:app-storage-res', reqId: d.reqId, value: current[d.key] ?? null },
            '*',
          );
        }
      } catch {
        // Ignore storage errors
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isOpen]);

  const active = useMemo(() => projects.find((p) => p.id === activeId) ?? null, [projects, activeId]);
  const currentVersion = useMemo(
    () => active?.versions.find((v) => v.version === active.currentVersion) ?? active?.versions.at(-1) ?? null,
    [active],
  );
  const previewSrcDoc = useMemo(() => {
    if (!active || !currentVersion) return '';
    const bridge = buildBridgeScript(active.id);
    return /<\/head>/i.test(currentVersion.html)
      ? currentVersion.html.replace(/<\/head>/i, `${bridge}</head>`)
      : `${bridge}${currentVersion.html}`;
  }, [active, currentVersion]);

  if (!isOpen) return null;

  const handleCreate = async (templateId: string, name: string) => {
    setError(null); setNotice(null); setBusy(true);
    try {
      const created = await createAppStudioProjectApi({ templateId, title: name });
      setProjects((prev) => [created, ...prev]);
      setActiveId(created.id);
      setNotice(`Utworzono projekt „${created.title}” (v1).`);
    } catch (e) {
      setError(formatUserFriendlyError(e instanceof Error ? e.message : 'Nie udało się utworzyć projektu.'));
    } finally { setBusy(false); }
  };

  const handleIterate = async () => {
    if (!active || !prompt.trim() || busy) return;
    setError(null); setNotice(null); setBusy(true);
    try {
      const updated = await iterateAppStudioProjectApi(active.id, prompt.trim());
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setPrompt('');
      setNotice(`Zapisano nową wersję v${updated.currentVersion}.`);
    } catch (e) {
      setError(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd iteracji AI.'));
    } finally { setBusy(false); }
  };

  const handleRestore = async (ver: number) => {
    if (!active) return;
    try {
      const updated = await restoreAppStudioVersionApi(active.id, ver);
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setNotice(`Przywrócono wersję v${ver}.`);
    } catch (e) {
      setError(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd przywracania wersji.'));
    }
  };

  const handleExport = () => {
    if (!active || !currentVersion) return;
    const blob = new Blob([currentVersion.html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.title.replace(/[^a-zA-Z0-9_-]+/g, '_')}_v${currentVersion.version}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveVault = async () => {
    if (!active) return;
    try {
      await saveAppStudioToVaultApi(active.id);
      setNotice('Zapisano w Media Vault.');
    } catch (e) {
      setError(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd zapisu do Media Vault.'));
    }
  };

  const handleDelete = async (id: string) => {
    await deleteAppStudioProjectApi(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeId === id) setActiveId(null);
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-[#0B1120] text-zinc-100">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#0F172A] px-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#34D399]" />
          <h2 className="text-[14px] font-semibold">NEXUS App Studio Lite</h2>
          <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] text-zinc-300">HTML / JS / Three.js</span>
        </div>
        <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer" aria-label="Zamknij App Studio">
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[340px_1fr]">
        {/* Left column: Starters + Projects + Iterative Chat + Versions */}
        <aside className="nx-scroll flex flex-col gap-3 overflow-y-auto border-r border-white/[0.08] bg-[#0D1322] p-3">
          {error && <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11.5px] text-rose-200">{error}</div>}
          {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11.5px] text-emerald-300">{notice}</div>}

          <div>
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">Nowy ze startera (1-click)</p>
            <div className="grid grid-cols-1 gap-1.5">
              {templates.map((t) => (
                <button key={t.id} type="button" disabled={busy} onClick={() => void handleCreate(t.id, t.name)} className="rounded-lg border border-white/[0.08] bg-[#141C2F] px-2.5 py-1.5 text-left hover:border-[#2563EB]/60 cursor-pointer disabled:opacity-50">
                  <div className="text-[12px] font-semibold text-zinc-100">{t.name}</div>
                  <div className="text-[10.5px] text-zinc-400">{t.description}</div>
                </button>
              ))}
            </div>
          </div>

          {projects.length > 0 && (
            <div>
              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">Projekty ({projects.length})</p>
              <div className="space-y-1">
                {projects.map((p) => (
                  <div key={p.id} className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[12px] ${p.id === activeId ? 'border-[#2563EB]/60 bg-[#2563EB]/15' : 'border-white/[0.07] bg-[#141C2F]'}`}>
                    <button type="button" onClick={() => setActiveId(p.id)} className="min-w-0 flex-1 truncate text-left cursor-pointer">
                      {p.title} <span className="text-[10px] text-zinc-400">v{p.currentVersion}</span>
                    </button>
                    <button type="button" onClick={() => void handleDelete(p.id)} className="ml-1 text-zinc-500 hover:text-rose-400 cursor-pointer" aria-label={`Usuń ${p.title}`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {active && (
            <>
              <div className="space-y-1.5 border-t border-white/[0.08] pt-2.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">Iteruj przez czat AI</p>
                <div className="flex gap-1.5">
                  <input value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void handleIterate()} placeholder="Np. dodaj tryb ciemny i wykres…" className="flex-1 rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
                  <button type="button" disabled={busy || !prompt.trim()} onClick={() => void handleIterate()} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer" aria-label="Wyślij zmianę">
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1 border-t border-white/[0.08] pt-2.5">
                <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                  <History className="h-3 w-3" /> Historia wersji
                </p>
                {active.versions.map((v) => (
                  <div key={v.version} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2 py-1 text-[11px]">
                    <span className="truncate text-zinc-300"><strong>v{v.version}</strong> · {v.prompt}</span>
                    {v.version !== active.currentVersion && (
                      <button type="button" onClick={() => void handleRestore(v.version)} className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-white/20 cursor-pointer">
                        Przywróć
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>

        {/* Right column: Toolbar + Sandboxed Live Preview / Code */}
        <main className="flex min-h-0 flex-col bg-[#020617]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0F172A] px-3 py-2 text-[11.5px]">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setViewMode('preview')} className={`inline-flex h-7 items-center gap-1 rounded-md px-2 cursor-pointer ${viewMode === 'preview' ? 'bg-[#2563EB] text-white' : 'bg-white/[0.06] text-zinc-300'}`}>
                <Eye className="h-3.5 w-3.5" /> Podgląd
              </button>
              <button type="button" onClick={() => setViewMode('code')} className={`inline-flex h-7 items-center gap-1 rounded-md px-2 cursor-pointer ${viewMode === 'code' ? 'bg-[#2563EB] text-white' : 'bg-white/[0.06] text-zinc-300'}`}>
                <Code2 className="h-3.5 w-3.5" /> Kod
              </button>
              <button type="button" onClick={() => setDevice(device === 'desktop' ? 'mobile' : 'desktop')} className="ml-1 inline-flex h-7 items-center gap-1 rounded-md bg-white/[0.06] px-2 text-zinc-300 hover:bg-white/10 cursor-pointer">
                {device === 'desktop' ? <Monitor className="h-3.5 w-3.5" /> : <Smartphone className="h-3.5 w-3.5" />}
                {device === 'desktop' ? 'Desktop' : '390×844'}
              </button>
              <button type="button" onClick={() => setRefreshKey((k) => k + 1)} className="inline-flex h-7 items-center gap-1 rounded-md bg-white/[0.06] px-2 text-zinc-300 hover:bg-white/10 cursor-pointer" title="Odśwież">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>

            {active && currentVersion && (
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => void handleSaveVault()} className="inline-flex h-7 items-center gap-1 rounded-md border border-white/15 bg-white/[0.05] px-2.5 text-zinc-200 hover:border-[#10B981] cursor-pointer">
                  <Save className="h-3.5 w-3.5" /> Zapisz w Media Vault
                </button>
                <button type="button" onClick={handleExport} className="inline-flex h-7 items-center gap-1 rounded-md bg-[#10B981] px-2.5 font-semibold text-white hover:bg-[#059669] cursor-pointer">
                  <Download className="h-3.5 w-3.5" /> Eksportuj .html
                </button>
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
            {!active || !currentVersion ? (
              <p className="text-[13px] text-zinc-400">Wybierz starter po lewej, aby uruchomić pierwszą aplikację w App Studio.</p>
            ) : viewMode === 'code' ? (
              <pre className="nx-scroll h-full w-full overflow-auto rounded-xl border border-white/[0.08] bg-[#0B1120] p-4 font-mono text-[11.5px] text-zinc-200">{currentVersion.html}</pre>
            ) : (
              <iframe
                key={`${active.id}-${currentVersion.version}-${refreshKey}`}
                ref={iframeRef}
                title={active.title}
                srcDoc={previewSrcDoc}
                sandbox="allow-scripts allow-forms allow-modals"
                className={`h-full rounded-xl border border-white/[0.1] bg-[#0B1120] shadow-2xl ${device === 'mobile' ? 'w-[390px] max-h-[844px]' : 'w-full'}`}
              />
            )}
          </div>
        </main>
      </div>
    </div>,
    document.body,
  );
}
