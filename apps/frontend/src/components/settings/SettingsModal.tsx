import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Brain, Cpu, FileUp, Info, Layers, Link2, MessageSquare, Mic, Plug, RefreshCw, Route, SlidersHorizontal, X, Zap } from 'lucide-react';
import type { CatalogModel, ProviderId, ProviderStatus } from '../../types/ai';
import {
  connectProvider,
  disconnectProvider,
  fetchModelsCatalog,
  fetchProvidersStatus,
  testProvider,
} from '../../utils/api';
import { ModelCatalog } from '../ai/ModelCatalog';
import { AgentMemoryTab } from './AgentMemoryTab';
import { DockSettingsTab } from './DockSettingsTab';
import { EnvImportModal } from './EnvImportModal';
import { AgyQuotaCard } from './AgyQuotaCard';
import { ProviderCard } from './ProviderCard';
import { SmartRouterTab } from './SmartRouterTab';
import { ConnectorsTab } from './ConnectorsTab';
import { AboutAppSection } from '../updates/AboutAppSection';
import type { AppUpdaterController } from '../updates/useAppUpdater';
import { ChatCompactionSettingsTab } from './ChatCompactionSettingsTab';
import { VoiceSettingsTab } from './VoiceSettingsTab';
import { IntegrationsSettingsTab } from './IntegrationsSettingsTab';
import { CustomEndpointsSection } from './CustomEndpointsSection';
import { InstantCommandsTab } from './InstantCommandsTab';

export type SettingsTab = 'providers' | 'catalog' | 'router' | 'memory' | 'connectors' | 'integrations' | 'dock' | 'voice' | 'commands' | 'chat' | 'about';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  updater?: AppUpdaterController;
}

export function SettingsModal({ isOpen, onClose, initialTab = 'providers', updater }: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [isEnvImportOpen, setIsEnvImportOpen] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setBackendError(null);
    try {
      setProviders(await fetchProvidersStatus());
    } catch {
      setBackendError(
        'Local backend proxy (127.0.0.1:8787) is offline. Run `npm run dev:server` to configure AI providers securely.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const res = await fetchModelsCatalog();
      setModels(res.models);
    } catch {
      setModels([]);
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    loadStatus();
    loadModels();
  }, [isOpen, initialTab, loadStatus, loadModels]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleConnect = async (id: Exclude<ProviderId, 'antigravity' | 'ollama'>, apiKey: string) => {
    const res = await connectProvider(id, apiKey);
    setProviders(res.providers);
    loadModels();
  };

  const handleDisconnect = async (id: Exclude<ProviderId, 'antigravity' | 'ollama'>) => {
    setProviders(await disconnectProvider(id));
    loadModels();
  };

  const navBtn = (id: SettingsTab, label: string, Icon: typeof Cpu) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={`relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] sm:text-[13px] font-medium transition-colors cursor-pointer ${
        tab === id
          ? 'bg-[#3B82F6]/15 text-[#3B82F6]'
          : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
      }`}
    >
      {tab === id && <span className="absolute left-0 top-1/2 hidden h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#3B82F6] sm:block" />}
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="fixed inset-0 bg-black/60 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-[95dvh] w-full max-w-[100vw] flex-col overflow-hidden rounded-t-2xl border border-white/[0.1] bg-[#0F0F13] shadow-2xl shadow-black/60 sm:max-h-[90dvh] sm:max-w-4xl sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#141417] px-4 py-3.5 sm:px-5 sm:py-4">
          <div>
            <h2 id="settings-modal-title" className="text-[16px] font-semibold text-[var(--nx-text)]">
              Settings
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--nx-text-muted)]">
              API keys are encrypted in the local backend vault and never stored in browser storage.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav className="no-scrollbar flex shrink-0 flex-nowrap gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#0F0F13] p-2.5 sm:w-52 sm:flex-col sm:overflow-visible sm:border-b-0 sm:border-r sm:p-3">
            {navBtn('providers', 'AI Providers', Cpu)}
            {navBtn('catalog', 'Model Catalog', Layers)}
            {navBtn('router', 'Smart Router', Route)}
            {navBtn('memory', 'Agent Memory', Brain)}
            {navBtn('connectors', 'Connectors', Plug)}
            {navBtn('integrations', 'Integracje', Link2)}
            {navBtn('dock', 'Dock Settings', SlidersHorizontal)}
            {navBtn('voice', 'Głos', Mic)}
            {navBtn('commands', 'Komendy głosowe', Zap)}
            {navBtn('chat', 'AI / Czat', MessageSquare)}
            {navBtn('about', 'O aplikacji', Info)}
          </nav>

          <div className="nx-scroll flex-1 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
            {tab === 'providers' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">AI Providers</h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEnvImportOpen(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3B82F6]/40 bg-[#3B82F6]/10 px-2.5 text-[12px] font-medium text-[#60A5FA] hover:bg-[#3B82F6]/20 cursor-pointer"
                    >
                      <FileUp className="h-3.5 w-3.5" />
                      Importuj .env
                    </button>
                    <button
                      type="button"
                      onClick={loadStatus}
                      disabled={loading}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>
                </div>

                {backendError && (
                  <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-[12.5px] text-amber-500">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{backendError}</span>
                  </div>
                )}

                {providers.map((provider) => (
                  <ProviderCard
                    key={provider.id}
                    provider={provider}
                    onConnect={handleConnect}
                    onDisconnect={handleDisconnect}
                    onTest={(id, key) => testProvider(id, key)}
                  />
                ))}
                <AgyQuotaCard />
                <CustomEndpointsSection />
              </div>
            )}

            {tab === 'catalog' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">
                    Model Catalog ({models.length})
                  </h3>
                  <button
                    type="button"
                    onClick={loadModels}
                    disabled={modelsLoading}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
                <ModelCatalog models={models} loading={modelsLoading} maxHeightClass="max-h-[55vh]" />
              </div>
            )}

            {tab === 'router' && <SmartRouterTab />}
            {tab === 'memory' && <AgentMemoryTab />}
            {tab === 'connectors' && <ConnectorsTab />}
            {tab === 'integrations' && <IntegrationsSettingsTab />}
            {tab === 'dock' && <DockSettingsTab />}
            {tab === 'voice' && <VoiceSettingsTab />}
            {tab === 'commands' && <InstantCommandsTab />}
            {tab === 'chat' && <ChatCompactionSettingsTab />}
            {tab === 'about' && <AboutAppSection updater={updater} />}
          </div>
        </div>
      </div>
      <EnvImportModal
        isOpen={isEnvImportOpen}
        onClose={() => setIsEnvImportOpen(false)}
        onImported={(nextProviders) => {
          if (nextProviders) setProviders(nextProviders);
          else void loadStatus();
          void loadModels();
        }}
      />
    </div>
  );
}
