import type { Bot } from '../types/bot';
import { DEFAULT_ACTIVE_GEMINI_MODEL, isAllowedGeminiModel, isDeprecatedModelId } from './deprecatedModels';

export function migrateBotDeprecatedModels(bot: Bot): Bot {
  const ai = bot.aiConfig;
  if (!ai) return bot;
  let changed = false;
  let primary = ai.primary;
  if (primary && (isDeprecatedModelId(primary.modelId) || (primary.provider === 'gemini' && !isAllowedGeminiModel(primary.modelId)))) {
    primary = { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL };
    changed = true;
  }
  const fallbacks = (ai.fallbacks ?? []).map((f) => {
    if (isDeprecatedModelId(f.modelId) || (f.provider === 'gemini' && !isAllowedGeminiModel(f.modelId))) {
      changed = true;
      return { provider: 'gemini' as const, modelId: DEFAULT_ACTIVE_GEMINI_MODEL };
    }
    return f;
  });
  return changed ? { ...bot, aiConfig: { ...ai, primary, fallbacks } } : bot;
}

export interface ReconcileBotsDeps {
  fetchAgents: () => Promise<Bot[]>;
  importLocalStorage: (payload: { bots: Bot[] }) => Promise<{ agents: Bot[] }>;
  loadLocalBots: () => Bot[];
  hasStoredLocalBots: () => boolean;
  isMigrated: () => boolean;
  markMigrated: () => void;
}

function isSystemBot(bot: Bot): boolean {
  return Boolean(bot.isSystem) || bot.id === 'nexus-orchestrator';
}

/**
 * Safely reconciles SQLite-backed agents with legacy localStorage bots.
 *
 * SQLite always seeds `nexus-orchestrator` on startup, so checking
 * `remote.length === 0` would never trigger migration and would overwrite all
 * user bots in localStorage with `[nexus-orchestrator]`.
 *
 * This migration runs idempotently until `markMigrated()` succeeds, never
 * overwrites existing remote bots, and never resurrects deleted bots after the
 * migration marker is recorded.
 */
export async function reconcileRemoteAndLocalBots(deps: ReconcileBotsDeps): Promise<Bot[]> {
  let remote = (await deps.fetchAgents()).map(migrateBotDeprecatedModels);
  if (deps.isMigrated()) {
    return remote;
  }

  const hasStored = deps.hasStoredLocalBots();
  const remoteUserBots = remote.filter((b) => !isSystemBot(b));
  const shouldInspectLocal = hasStored || remoteUserBots.length === 0;

  if (!shouldInspectLocal) {
    deps.markMigrated();
    return remote;
  }

  const localBots = deps.loadLocalBots().map(migrateBotDeprecatedModels);
  const remoteIds = new Set(remote.map((b) => b.id));
  const toImport = localBots.filter((b) => !isSystemBot(b) && b.id && !remoteIds.has(b.id));

  if (toImport.length > 0) {
    // Only mark migrated AFTER importLocalStorage succeeds. If it throws, the
    // caller must not overwrite localStorage so the next startup retries cleanly.
    const imported = await deps.importLocalStorage({ bots: toImport });
    remote = imported.agents.map(migrateBotDeprecatedModels);
  }

  deps.markMigrated();
  return remote;
}
