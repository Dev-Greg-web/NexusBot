import { useEffect, useRef, useState } from 'react';
import type { Bot } from '../types/bot';
import { fetchAgentsApi, importLocalStorageApi } from '../utils/agentsApi';
import { setUnauthorizedHandler, UnauthorizedError } from '../utils/apiClient';
import { reconcileRemoteAndLocalBots } from '../utils/botMigration';
import {
  hasStoredLocalBots,
  isLocalBotsMigrated,
  loadBots,
  loadSelectedBotId,
  markLocalBotsMigrated,
  saveBots,
  saveSelectedBotId,
} from '../utils/storage';

export function useAgentsBootstrap(showToast: (msg: string) => void) {
  const [authRequired, setAuthRequired] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [bots, setBots] = useState<Bot[]>(() => loadBots());
  const [selectedBotId, setSelectedBotId] = useState<string | null>(() => {
    const saved = loadSelectedBotId();
    const initial = loadBots();
    return saved && initial.some((b) => b.id === saved) ? saved : (initial[0]?.id ?? null);
  });
  const hydratedRef = useRef(false);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuthRequired(true));
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const remote = await reconcileRemoteAndLocalBots({
          fetchAgents: fetchAgentsApi,
          importLocalStorage: importLocalStorageApi,
          loadLocalBots: loadBots,
          hasStoredLocalBots,
          isMigrated: isLocalBotsMigrated,
          markMigrated: markLocalBotsMigrated,
        });
        if (!active) return;
        hydratedRef.current = true;
        setAuthRequired(false);
        setAuthReady(true);
        const deepAgent = new URLSearchParams(window.location.search).get('agent');
        setBots(remote);
        setSelectedBotId((prev) =>
          deepAgent && remote.some((b) => b.id === deepAgent) ? deepAgent
            : prev && remote.some((b) => b.id === prev) ? prev
              : (remote.find((b) => b.id === 'nexus-orchestrator')?.id ?? remote[0]?.id ?? null),
        );
      } catch (err) {
        if (!active) return;
        if (err instanceof UnauthorizedError) {
          setAuthRequired(true);
          setAuthReady(false);
          return;
        }
        setAuthReady(true);
        showToast('Backend unavailable — showing cached local bots.');
      }
    })();
    return () => { active = false; };
  }, [showToast]);

  // Guard persistence so a failed/partial bootstrap never overwrites cached local bots.
  useEffect(() => {
    if (hydratedRef.current) saveBots(bots);
  }, [bots]);

  useEffect(() => {
    saveSelectedBotId(selectedBotId);
  }, [selectedBotId]);

  return { bots, setBots, selectedBotId, setSelectedBotId, authRequired, authReady };
}
