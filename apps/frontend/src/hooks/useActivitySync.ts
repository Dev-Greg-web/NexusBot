import { useEffect, useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import { subscribeSse } from '../utils/sseClient';

interface SnapshotAgent {
  agentId: string;
  state?: string;
  updatedAt?: string;
}

const ACTIVE_STATES = new Set(['WORKING', 'THINKING', 'WAITING', 'NEEDS_APPROVAL']);
const STALE_MS = 110_000;

function extractWorkingIds(agents: SnapshotAgent[]): string[] {
  const now = Date.now();
  const ids: string[] = [];
  for (const a of agents) {
    const st = String(a.state ?? '').toUpperCase();
    if (!ACTIVE_STATES.has(st)) continue;
    const updatedMs = a.updatedAt ? Date.parse(a.updatedAt) : NaN;
    if (Number.isFinite(updatedMs) && now - updatedMs > STALE_MS) continue;
    ids.push(a.agentId);
  }
  return ids;
}

export function useActivitySync(enabled = true): string[] {
  const [remoteWorkingBotIds, setRemoteWorkingBotIds] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) {
      setRemoteWorkingBotIds([]);
      return;
    }
    let active = true;
    const syncSnapshot = async () => {
      try {
        const res = await apiFetch('/api/activity/snapshot');
        if (!res.ok) return;
        const data = (await res.json()) as { agents?: SnapshotAgent[] };
        if (active && Array.isArray(data.agents)) {
          setRemoteWorkingBotIds(extractWorkingIds(data.agents));
        }
      } catch {
        // Backend offline; keep local state
      }
    };

    void syncSnapshot();
    const unsubscribe = subscribeSse(
      (data) => {
        if (data.type?.startsWith('agent.') || data.type?.startsWith('task.')) {
          void syncSnapshot();
        }
      },
      {
        onOpen: () => {
          void syncSnapshot();
        },
      },
    );
    const sweep = window.setInterval(() => {
      void syncSnapshot();
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(sweep);
      unsubscribe();
    };
  }, [enabled]);

  return remoteWorkingBotIds;
}
