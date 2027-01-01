import React, { useCallback, useEffect, useState } from 'react';
import { Plug, Search } from 'lucide-react';
import { apiFetch } from '../utils/apiClient';
import { subscribeSse } from '../utils/sseClient';

interface LiveUsageSummary {
  todayTokens: number;
  todayCostUsd: number;
  todayRequests: number;
  freeRequestsCount: number;
  freeSharePercent: number;
  activeConnectorsCount: number;
  totalConnectorsCount: number;
  activeTasksCount: number;
  emergencyStopped: boolean;
}

interface LiveQuotaBarProps {
  workingCount: number;
  emergencyStoppedFallback: boolean;
  onOpenCommandPalette: () => void;
  onOpenConnectors: () => void;
  onOpenMissionControl: () => void;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export const LiveQuotaBar: React.FC<LiveQuotaBarProps> = ({
  workingCount,
  emergencyStoppedFallback,
  onOpenCommandPalette,
  onOpenConnectors,
  onOpenMissionControl,
}) => {
  const [data, setData] = useState<LiveUsageSummary | null>(null);

  const load = useCallback(() => {
    void apiFetch('/api/usage/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: LiveUsageSummary | null) => {
        if (json && typeof json.todayTokens === 'number') setData(json);
      })
      .catch(() => { /* backend offline */ });
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 30_000);
    const unsub = subscribeSse((evt) => {
      const t = evt.type ?? '';
      if (t === 'agent.completed' || t.startsWith('task.') || t.startsWith('computer.')) {
        load();
      }
    });
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, [load]);

  const stopped = data?.emergencyStopped ?? emergencyStoppedFallback;
  const activeTasks = Math.max(data?.activeTasksCount ?? 0, workingCount);
  const freePct = data?.freeSharePercent ?? 100;
  const costStr = `$${(data?.todayCostUsd ?? 0).toFixed(2)}`;
  const tokStr = `${formatTokens(data?.todayTokens ?? 0)} tok`;
  const mcpActive = data?.activeConnectorsCount ?? 0;
  const mcpTotal = data?.totalConnectorsCount ?? 0;

  return (
    <footer className="hidden h-7 shrink-0 items-center justify-between border-t border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 text-[11px] text-[var(--nx-text-muted)] dark:bg-[#0C0C0F] md:flex">
      {/* Left */}
      <div className="flex items-center gap-3 min-w-0">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className={`h-1.5 w-1.5 rounded-full ${stopped ? 'animate-pulse bg-rose-500' : 'bg-emerald-400'}`} />
          <span className={stopped ? 'text-rose-400' : 'text-[var(--nx-text-secondary)]'}>
            {stopped ? 'EMERGENCY STOP' : 'NEXUS Online'}
          </span>
        </span>

        {activeTasks > 0 && (
          <button
            type="button"
            onClick={onOpenMissionControl}
            className="inline-flex items-center gap-1 rounded bg-[#3B82F6]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[#3B82F6] hover:bg-[#3B82F6]/25 cursor-pointer"
          >
            {activeTasks} {activeTasks >= 1 && activeTasks <= 4 ? 'aktywne' : 'aktywnych'}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden sm:inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <Search className="h-3 w-3" />
          <span>Ctrl+K Szukaj</span>
        </button>
      </div>

      {/* Right */}
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
          Free: {freePct}%
        </span>

        <span className="font-mono text-[10.5px] text-[var(--nx-text-secondary)]">
          {costStr} · {tokStr}
        </span>

        <button
          type="button"
          onClick={onOpenConnectors}
          title="Otwórz konektory MCP / API"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <Plug className="h-3 w-3 text-cyan-400" />
          <span>MCP: {mcpActive}/{mcpTotal}</span>
        </button>
      </div>
    </footer>
  );
};
