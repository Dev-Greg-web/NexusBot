import { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Plug,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ProviderId, ProviderStatus, TestConnectionResult } from '../../types/ai';
import { ProviderKeyList } from './ProviderKeyList';

interface ProviderCardProps {
  provider: ProviderStatus;
  onConnect: (id: Exclude<ProviderId, 'antigravity' | 'ollama'>, apiKey: string) => Promise<void>;
  onDisconnect: (id: Exclude<ProviderId, 'antigravity' | 'ollama'>) => Promise<void>;
  onTest: (id: ProviderId, oneTimeKey?: string) => Promise<TestConnectionResult>;
}

export function ProviderCard({ provider, onConnect, onDisconnect, onTest }: ProviderCardProps) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [busy, setBusy] = useState<'connect' | 'disconnect' | 'test' | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const isKeyless = provider.id === 'antigravity' || provider.id === 'ollama';
  const isConnected = provider.status === 'connected';
  const isGroq = provider.id === 'groq';
  const isOllama = provider.id === 'ollama';

  const handleConnect = async () => {
    if (isKeyless) return;
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setFeedback({ ok: false, text: 'Enter an API key first.' });
      return;
    }
    setBusy('connect');
    setFeedback(null);
    try {
      await onConnect(provider.id as Exclude<ProviderId, 'antigravity' | 'ollama'>, trimmed);
      setApiKeyInput('');
      setFeedback({ ok: true, text: 'API key verified and stored in encrypted backend vault.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Connection failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    if (isKeyless) return;
    setBusy('disconnect');
    setFeedback(null);
    try {
      await onDisconnect(provider.id as Exclude<ProviderId, 'antigravity' | 'ollama'>);
      setFeedback({ ok: true, text: 'Disconnected and removed key from vault.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to disconnect.' });
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    setBusy('test');
    setFeedback(null);
    try {
      const result = await onTest(provider.id, apiKeyInput.trim() || undefined);
      setFeedback({
        ok: result.ok,
        text: `${result.message} (${result.latencyMs} ms)`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] text-[var(--nx-text)]">
            {isKeyless ? <Terminal className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--nx-text)]">{provider.name}</h3>
            <p className="text-[11.5px] text-[var(--nx-text-muted)]">{provider.authMethod}</p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            isConnected
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
              : 'border-[var(--nx-border)] bg-[var(--nx-panel)] text-[var(--nx-text-muted)]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isConnected ? 'bg-emerald-500' : 'bg-zinc-400'
            }`}
          />
          {isConnected ? 'Connected' : 'Not connected'}
        </span>
      </div>

      <p className="mt-2.5 text-[12.5px] leading-relaxed text-[var(--nx-text-secondary)]">
        {provider.message}
        {provider.configured && provider.last4 && (
          <span className="ml-1.5 rounded-md border border-[var(--nx-border)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--nx-text-muted)]">
            ••••{provider.last4}
          </span>
        )}
      </p>
      {isGroq && (
        <p className="mt-1.5 text-[11px] text-[var(--nx-text-muted)]">
          Darmowy klucz API wygenerujesz w <span className="font-mono text-zinc-300">console.groq.com/keys</span>.
        </p>
      )}
      {isOllama && (
        <p className="mt-1.5 text-[11px] text-[var(--nx-text-muted)]">
          Pod 6 GB VRAM polecamy <span className="font-mono text-zinc-300">ollama pull qwen3:4b</span> (~2,6 GB, <span className="font-mono">num_ctx: 8192</span>).
        </p>
      )}

      {!isKeyless && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={
              provider.configured ? 'Enter new key to replace...' : `Paste ${provider.name} API key...`
            }
            autoComplete="off"
            spellCheck={false}
            className="h-9 flex-1 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 text-[12.5px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none focus:border-[var(--nx-border-strong)]"
          />
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleConnect}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--nx-primary-bg)] px-3.5 text-[12.5px] font-semibold text-[var(--nx-primary-fg)] transition-colors hover:bg-[var(--nx-primary-hover)] disabled:opacity-50 cursor-pointer"
          >
            {busy === 'connect' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plug className="h-3.5 w-3.5" />
            )}
            Connect
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={handleTest}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 text-[12px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] disabled:opacity-50 cursor-pointer"
        >
          {busy === 'test' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Test connection
        </button>

        {!isKeyless && provider.source === 'vault' && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleDisconnect}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 text-[12px] font-medium text-rose-500 transition-colors hover:bg-rose-500/12 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'disconnect' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Disconnect
          </button>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px] ${
            feedback.ok
              ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-500'
              : 'border-rose-500/25 bg-rose-500/8 text-rose-500'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {!isKeyless && <ProviderKeyList providerId={provider.id} providerName={provider.name} />}
    </div>
  );
}
