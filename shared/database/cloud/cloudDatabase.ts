import { getRuntimeConfig } from '../../config/runtimeMode.ts';
import { PgAgentRepository, PgMessageRepository } from './pgCoreRepos.ts';
import { PgMediaVaultRepository, PgStudyGuideRepository, PgUsageRepository } from './pgMediaUsageRepos.ts';
import { PgAgentMemoryRepository, PgMemoryRepository } from './pgMemoryRepo.ts';
import { PgPersistentMissionRepo } from './pgPersistentMissionRepo.ts';
import { PgProactiveEventsRepository, PgProactivePulseRepository } from './pgProactiveRepo.ts';
import { runCloudMigrationsIfNeeded } from './pgMigrations.ts';
import { closePostgresPool, getPostgresPool, pingPostgres } from './pgPool.ts';
import { seedCloudStarterDataIfEmpty } from './pgStarterSeed.ts';

export function isCloudPostgresActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return getRuntimeConfig(env).usePostgres;
}

export async function initCloudDatabaseIfNeeded(): Promise<{
  active: boolean;
  schemaVersion?: number;
  applied?: number[];
  seeded?: { seededAgents: number; seededWorkflows: number };
}> {
  if (!isCloudPostgresActive()) return { active: false };
  const pool = getPostgresPool();
  const result = await runCloudMigrationsIfNeeded(pool);
  const seeded = await seedCloudStarterDataIfEmpty(pool);
  if (seeded.seededAgents > 0 || seeded.seededWorkflows > 0) {
    console.log(`[nexus-cloud-seed] Seeded ${seeded.seededAgents} starter agents and ${seeded.seededWorkflows} starter workflow(s).`);
  }
  return { active: true, ...result, seeded };
}

export function getPgRepos() {
  return {
    agents: new PgAgentRepository(),
    messages: new PgMessageRepository(),
    mediaVault: new PgMediaVaultRepository(),
    usage: new PgUsageRepository(),
    studyGuides: new PgStudyGuideRepository(),
    persistentMissions: new PgPersistentMissionRepo(),
    memory: new PgMemoryRepository(),
    agentMemory: new PgAgentMemoryRepository(),
    proactivePulse: new PgProactivePulseRepository(),
    proactiveEvents: new PgProactiveEventsRepository(),
  };
}

export { closePostgresPool, pingPostgres };
