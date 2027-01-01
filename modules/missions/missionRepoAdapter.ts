import { getPgRepos, isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { PersistentMissionRepo, type MissionCheckpoint, type PersistentMissionRecord, type PersistentMissionStatus } from './persistentMissionRepo.ts';

export type MissionUpdatePatch = Partial<{
  executionMode: PersistentMissionRecord['executionMode'];
  workspaceBranch: string | null;
  reportAssetId: string | null;
  status: PersistentMissionStatus;
  iterationCount: number;
  tokensUsed: number;
  checkpoint: MissionCheckpoint;
  lastRunAt: string | null;
  nextRunAt: string;
  finalReport: string | null;
  updatedAt: string;
}>;

export interface MissionRepoAdapter {
  getById(id: string): Promise<PersistentMissionRecord | null>;
  listDue(nowIso: string): Promise<PersistentMissionRecord[]>;
  update(id: string, patch: MissionUpdatePatch): Promise<PersistentMissionRecord | null>;
  pauseAllActive(reason?: string): Promise<number>;
}

export function getMissionRepoAdapter(): MissionRepoAdapter {
  if (isCloudPostgresActive()) {
    const pg = getPgRepos().persistentMissions;
    return {
      getById: (id) => pg.getById(id),
      listDue: (nowIso) => pg.listDue(nowIso),
      update: (id, patch) => pg.update(id, patch),
      pauseAllActive: (reason) => pg.pauseAllActive(reason),
    };
  }
  const sq = new PersistentMissionRepo(getDatabase());
  return {
    getById: async (id) => sq.getById(id),
    listDue: async (nowIso) => sq.listDue(nowIso),
    update: async (id, patch) => sq.update(id, patch),
    pauseAllActive: async (reason) => sq.pauseAllActive(reason),
  };
}
