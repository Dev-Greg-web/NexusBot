import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FALLBACK_MODELS, loadGroupedModels, type ModelProviderKey } from '../services/models';
import type { ProviderId, ProviderStatus } from '../types/ai';
import { fetchProvidersStatus, fetchRouterSettings } from '../utils/api';
import { groupModels, type GroupedModel } from '../utils/modelGrouping';
import { deduplicatePreviewModels, isDeprecatedModel } from '../utils/deprecatedModels';
import type { ModelHealthTone } from '../components/ModelSelectorTrigger';

export function useModelCatalog() {
  const [groups, setGroups] = useState<GroupedModel[]>(() =>
    groupModels(FALLBACK_MODELS.filter((m) => !isDeprecatedModel(m.id, { name: m.name }))),
  );
  const [loading, setLoading] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [liveCount, setLiveCount] = useState(0);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [cooldownKeys, setCooldownKeys] = useState<Set<string>>(() => new Set());
  const retriedProvidersRef = useRef<Set<string>>(new Set());

  const refreshModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await loadGroupedModels();
      setGroups(
        deduplicatePreviewModels(
          res.groups.filter((g) => !isDeprecatedModel(g.baseModelId, { displayName: g.displayName })),
        ),
      );
      setLiveCount(res.liveProviders.length);
      setLoadedOnce(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const [statusList, routerData] = await Promise.all([
        fetchProvidersStatus(),
        fetchRouterSettings(),
      ]);
      setProviders(statusList);
      setCooldownKeys(new Set(routerData.cooldowns.map((c) => c.key)));
    } catch {
      // Backend offline; keep last known status
    }
  }, []);

  useEffect(() => {
    void refreshModels();
    void refreshHealth();
  }, [refreshModels, refreshHealth]);

  useEffect(() => {
    if (!loadedOnce || loading || providers.length === 0) return;
    const newlyMissing = providers.filter(
      (p) =>
        (p.configured || p.status === 'connected') &&
        !groups.some((g) => g.providerId === p.id) &&
        !retriedProvidersRef.current.has(p.id),
    );
    if (newlyMissing.length > 0) {
      for (const p of newlyMissing) retriedProvidersRef.current.add(p.id);
      void refreshModels();
    }
  }, [providers, groups, loadedOnce, loading, refreshModels]);

  const providerHealthMap = useMemo<Record<ProviderId, ModelHealthTone>>(() => {
    const map: Record<ProviderId, ModelHealthTone> = {
      gemini: 'missing',
      groq: 'missing',
      openrouter: 'missing',
      antigravity: 'missing',
      ollama: 'missing',
    };
    for (const p of providers) {
      if (!p.configured && p.status !== 'connected') {
        map[p.id] = 'missing';
        continue;
      }
      const hasCooldown = [...cooldownKeys].some((k) => k.startsWith(`${p.id}:`));
      map[p.id] = hasCooldown ? 'cooldown' : 'ok';
    }
    return map;
  }, [providers, cooldownKeys]);

  const getModelHealth = useCallback(
    (g: GroupedModel): ModelHealthTone => {
      const provStatus = providers.find((p) => p.id === g.providerId);
      if (providers.length > 0 && !provStatus?.configured && provStatus?.status !== 'connected') {
        return 'missing';
      }
      if (
        cooldownKeys.has(`${g.providerId}:${g.defaultModelId}`) ||
        cooldownKeys.has(`${g.providerId}:${g.baseModelId}`)
      ) {
        return 'cooldown';
      }
      return 'ok';
    },
    [providers, cooldownKeys],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: groups.length };
    for (const g of groups) map[g.provider] = (map[g.provider] ?? 0) + 1;
    return map;
  }, [groups]);

  return {
    groups,
    loading,
    loadedOnce,
    liveCount,
    providers,
    counts,
    providerHealthMap,
    getModelHealth,
    refreshHealth,
    refreshModels,
  };
}

export type { ModelProviderKey };
