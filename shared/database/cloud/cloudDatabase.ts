import { getRuntimeConfig } from '../../config/runtimeMode.ts';
import { PgAgentRepository, PgMessageRepository } from './pgCoreRepos.ts';
import { PgMediaVaultRepository, PgStudyGuideRepository, PgUsageRepository } from './pgMediaUsageRepos.ts';
import { PgPersistentMissionRepo } from './pgPersistentMissionRepo.ts';
import { runCloudMigrationsIfNeeded } from './pgMigrations.ts';
import { closePostgresPool, getPostgresPool, pingPostgres } from './pgPool.ts';

export function isCloudPostgresActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return getRuntimeConfig(env).usePostgres;
}

export async function initCloudDatabaseIfNeeded(): Promise<{ active: boolean; schemaVersion?: number; applied?: number[] }> {
  if (!isCloudPostgresActive()) return { active: false };
  const pool = getPostgresPool();
  const result = await runCloudMigrationsIfNeeded(pool);
  return { active: true, ...result };
}

export function getPgRepos() {
  return {
    agents: new PgAgentRepository(),
    messages: new PgMessageRepository(),
    mediaVault: new PgMediaVaultRepository(),
    usage: new PgUsageRepository(),
    studyGuides: new PgStudyGuideRepository(),
    persistentMissions: new PgPersistentMissionRepo(),
  };
}

export { closePostgresPool, pingPostgres };
