import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, Link2, Plus, RefreshCw, ShieldCheck, Unlink } from 'lucide-react';
import {
  addCustomMcpServerApi,
  disconnectGitHubApi,
  disconnectOAuthApi,
  fetchIntegrationsOAuthStatus,
  pollGitHubDeviceFlowApi,
  saveOAuthClientIdApi,
  startGitHubDeviceFlowApi,
  startOAuthFlowApi,
  type GitHubDeviceStatus,
  type OAuthProviderStatus,
} from '../../utils/integrationsApi';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';
import { TelegramIntegrationCard } from './TelegramIntegrationCard';

export function IntegrationsSettingsTab() {
  const [github, setGithub] = useState<GitHubDeviceStatus>({ connected: false, accountLabel: null, hasClientId: false });
  const [providers, setProviders] = useState<OAuthProviderStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [ghClientId, setGhClientId] = useState('');
  const [ghFlow, setGhFlow] = useState<{ deviceFlowId: string; userCode: string; verificationUri: string } | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchIntegrationsOAuthStatus();
      setGithub(data.github);
      setProviders(data.providers);
    } catch (err) {
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Błąd ładowania integracji.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => stopPolling();
  }, [load, stopPolling]);

  const handleStartGitHub = async () => {
    setError(null); setStatusMsg(null);
    try {
      if (ghClientId.trim()) await saveOAuthClientIdApi('github', ghClientId.trim());
      const flow = await startGitHubDeviceFlowApi(ghClientId.trim() || undefined);
      setGhFlow(flow);
      stopPolling();
      pollTimerRef.current = setInterval(() => {
        void pollGitHubDeviceFlowApi(flow.deviceFlowId).then((res) => {
          if (res.status === 'connected') {
            stopPolling();
            setGhFlow(null);
            setStatusMsg(`Połączono z GitHub jako ${res.accountLabel || 'konto użytkownika'}.`);
            void load();
          } else if (res.status === 'expired' || res.status === 'error') {
            stopPolling();
            setGhFlow(null);
            setError(res.error || 'Autoryzacja GitHub wygasła.');
          }
        }).catch(() => {});
      }, Math.max(5000, flow.interval * 1000));
    } catch (err) {
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Nie udało się uruchomić Device Flow.'));
    }
  };

  const handleStartOAuth = async (providerId: string) => {
    setError(null); setStatusMsg(null);
    try {
      if (providerId === 'google' && googleClientId.trim()) {
        await saveOAuthClientIdApi('google', googleClientId.trim(), googleClientSecret.trim() || undefined);
      }
      const { authorizeUrl } = await startOAuthFlowApi(providerId);
      window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
      setStatusMsg(`Otwarto stronę autoryzacji OAuth 2.1 (PKCE S256) dla ${providerId}.`);
    } catch (err) {
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Nie udało się uruchomić OAuth.'));
    }
  };

  const handleAddCustomMcp = async () => {
    setError(null); setStatusMsg(null);
    if (!customUrl.trim()) { setError('Podaj adres URL serwera MCP.'); return; }
    try {
      const res = await addCustomMcpServerApi({ name: customName.trim(), mcpServerUrl: customUrl.trim() });
      setProviders(res.providers);
      setCustomName(''); setCustomUrl('');
      setStatusMsg('Dodano własny serwer MCP (OAuth 2.1).');
    } catch (err) {
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Nieprawidłowy URL serwera MCP.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#34D399]" />
          <h3 className="text-[14px] font-semibold text-zinc-100">Integracje — OAuth 2.1 (PKCE) & GitHub Device Flow</h3>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#141417] px-2.5 text-[12px] text-zinc-300 hover:border-white/20 cursor-pointer">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Odśwież
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-[12px] text-rose-200">{error}</div>}
      {statusMsg && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-300">{statusMsg}</div>}

      <TelegramIntegrationCard />

      {/* GitHub Device Flow tile */}
      <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-semibold text-zinc-100">GitHub</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${github.connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'}`}>
                {github.connected ? `Połączono (${github.accountLabel})` : 'Niepołączono'}
              </span>
            </div>
            <p className="text-[11.5px] text-zinc-400">Device Code Flow — działa lokalnie i w chmurze, token szyfrowany w sejfie.</p>
          </div>
          {github.connected ? (
            <button type="button" onClick={() => void disconnectGitHubApi().then(load)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-[12px] text-rose-300 cursor-pointer">
              <Unlink className="h-3.5 w-3.5" /> Odłącz
            </button>
          ) : (
            <button type="button" onClick={() => void handleStartGitHub()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2563EB] px-3 text-[12px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer">
              <Link2 className="h-3.5 w-3.5" /> Połącz
            </button>
          )}
        </div>
        {!github.connected && !github.hasClientId && (
          <input type="text" value={ghClientId} onChange={(e) => setGhClientId(e.target.value)} placeholder="Opcjonalny GITHUB_OAUTH_CLIENT_ID (z GitHub OAuth App)" className="w-full rounded-lg border border-white/10 bg-[#0B1120] px-3 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
        )}
        {ghFlow && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[12px] text-sky-200">
            <div className="flex items-center gap-2">
              <span>Kod:</span>
              <code className="rounded bg-black/40 px-2 py-0.5 font-mono text-[13px] font-bold text-white">{ghFlow.userCode}</code>
              <button type="button" onClick={() => void navigator.clipboard.writeText(ghFlow.userCode)} className="inline-flex items-center gap-1 rounded border border-white/15 px-1.5 py-0.5 text-[11px] hover:bg-white/10 cursor-pointer">
                <Copy className="h-3 w-3" /> Kopiuj
              </button>
            </div>
            <a href={ghFlow.verificationUri} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-sky-300 hover:underline">
              github.com/login/device <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>

      {/* Notion, Linear, Google, custom MCP tiles */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {providers.map((p) => (
          <div key={p.id} className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold text-zinc-100">{p.name}</span>
                  {p.connected && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />}
                </div>
                <p className="text-[11px] text-zinc-500">{p.connected ? `Połączono (${p.accountLabel})` : 'Niepołączono · OAuth 2.1 PKCE'}</p>
              </div>
              {p.connected ? (
                <button type="button" onClick={() => void disconnectOAuthApi(p.id).then(load)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 text-[11px] text-rose-300 cursor-pointer">
                  Odłącz
                </button>
              ) : (
                <button type="button" onClick={() => void handleStartOAuth(p.id)} className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer">
                  Połącz
                </button>
              )}
            </div>
            {p.id === 'google' && !p.connected && (
              <div className="grid grid-cols-1 gap-1.5">
                <input type="text" value={googleClientId} onChange={(e) => setGoogleClientId(e.target.value)} placeholder="Google Client ID (BYO)" className="w-full rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1 text-[11.5px] text-zinc-100 outline-none focus:border-[#2563EB]" />
                <input type="password" value={googleClientSecret} onChange={(e) => setGoogleClientSecret(e.target.value)} placeholder="Google Client Secret (opcjonalny)" className="w-full rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1 text-[11.5px] text-zinc-100 outline-none focus:border-[#2563EB]" />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Add custom MCP OAuth 2.1 server */}
      <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 space-y-2">
        <h4 className="text-[12.5px] font-semibold text-zinc-100">Dodaj własny serwer MCP (OAuth 2.1)</h4>
        <div className="flex flex-wrap gap-2">
          <input type="text" value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Nazwa (np. Figma MCP)" className="flex-1 min-w-[140px] rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
          <input type="url" value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" className="flex-[2] min-w-[200px] rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]" />
          <button type="button" onClick={() => void handleAddCustomMcp()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#10B981] px-3 text-[12px] font-semibold text-white hover:bg-[#059669] cursor-pointer">
            <Plus className="h-3.5 w-3.5" /> Dodaj
          </button>
        </div>
      </div>
    </div>
  );
}
