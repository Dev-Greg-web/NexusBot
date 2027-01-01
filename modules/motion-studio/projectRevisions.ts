import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { resolveVideoProjectsDir, saveVideoProject, type ProjectStoreOptions } from './projectStore.ts';
import { getSceneStableId } from './sceneCache.ts';
import { CinematicSceneIRSchema, type CinematicSceneIR } from './sceneIrSchema.ts';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const REV_FILE_RE = /^rev_(\d+)\.json$/;

export interface ProjectRevisionReceipt {
  rev: number;
  timestamp: string;
  summary: string;
  changedSceneIds: string[];
}

export interface ProjectRevisionRecord {
  receipt: ProjectRevisionReceipt;
  ir: CinematicSceneIR;
}

export interface UndoRevisionResult {
  ok: true;
  projectId: string;
  undoneRev: number;
  restoredRev: number;
  receipt: ProjectRevisionReceipt;
  ir: CinematicSceneIR;
}

export function detectChangedSceneIds(
  prevIr: CinematicSceneIR | null,
  nextIr: CinematicSceneIR,
): string[] {
  if (!prevIr) {
    return nextIr.scenes.map((s, i) => getSceneStableId(s, i));
  }
  const prevMap = new Map<string, string>();
  prevIr.scenes.forEach((s, i) => {
    prevMap.set(getSceneStableId(s, i), JSON.stringify(s));
  });
  const nextIds = new Set<string>();
  const changed: string[] = [];
  nextIr.scenes.forEach((s, i) => {
    const id = getSceneStableId(s, i);
    nextIds.add(id);
    if (prevMap.get(id) !== JSON.stringify(s)) {
      changed.push(id);
    }
  });
  for (const prevId of prevMap.keys()) {
    if (!nextIds.has(prevId)) changed.push(prevId);
  }
  return changed;
}

function resolveRevisionsDir(
  projectId: string,
  opts?: ProjectStoreOptions,
): { rootDir: string; revisionsDir: string } {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid video projectId for revisions: "${projectId}"`);
  }
  const rootDir = resolveVideoProjectsDir(opts);
  const revisionsDir = validateApprovedPath(path.join(rootDir, projectId, 'revisions'), [rootDir]);
  return { rootDir, revisionsDir };
}

function readRevNumbers(revisionsDir: string): number[] {
  if (!fs.existsSync(revisionsDir)) return [];
  const nums: number[] = [];
  for (const name of fs.readdirSync(revisionsDir)) {
    const m = name.match(REV_FILE_RE);
    if (m) nums.push(Number(m[1]));
  }
  return nums.sort((a, b) => a - b);
}

export function getProjectRevision(
  projectId: string,
  rev: number,
  opts?: ProjectStoreOptions,
): ProjectRevisionRecord | null {
  const { rootDir, revisionsDir } = resolveRevisionsDir(projectId, opts);
  const filePath = validateApprovedPath(path.join(revisionsDir, `rev_${rev}.json`), [rootDir]);
  if (!fs.existsSync(filePath)) return null;
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ProjectRevisionRecord;
  const ir = CinematicSceneIRSchema.parse(parsed.ir);
  return { receipt: parsed.receipt, ir };
}

export function recordProjectRevision(
  projectId: string,
  ir: CinematicSceneIR,
  summary: string,
  opts?: ProjectStoreOptions,
): ProjectRevisionRecord {
  const { rootDir, revisionsDir } = resolveRevisionsDir(projectId, opts);
  fs.mkdirSync(revisionsDir, { recursive: true });
  const existing = readRevNumbers(revisionsDir);
  const prevRev = existing.length > 0 ? existing[existing.length - 1] : null;
  const prevRecord = prevRev !== null ? getProjectRevision(projectId, prevRev, opts) : null;
  const nextRev = prevRev !== null ? prevRev + 1 : 1;
  const validatedIr = CinematicSceneIRSchema.parse(ir);
  const changedSceneIds = detectChangedSceneIds(prevRecord?.ir ?? null, validatedIr);

  const record: ProjectRevisionRecord = {
    receipt: {
      rev: nextRev,
      timestamp: new Date().toISOString(),
      summary: summary.trim() || `Revision ${nextRev}`,
      changedSceneIds,
    },
    ir: validatedIr,
  };

  const target = validateApprovedPath(path.join(revisionsDir, `rev_${nextRev}.json`), [rootDir]);
  const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, target);
  return record;
}

export function listProjectRevisions(
  projectId: string,
  opts?: ProjectStoreOptions,
): ProjectRevisionReceipt[] {
  const { revisionsDir } = resolveRevisionsDir(projectId, opts);
  const nums = readRevNumbers(revisionsDir);
  const receipts: ProjectRevisionReceipt[] = [];
  for (const rev of nums) {
    const rec = getProjectRevision(projectId, rev, opts);
    if (rec) receipts.push(rec.receipt);
  }
  return receipts;
}

export function undoProjectRevision(
  projectId: string,
  opts?: ProjectStoreOptions,
): UndoRevisionResult | { ok: false; error: string } {
  const { rootDir, revisionsDir } = resolveRevisionsDir(projectId, opts);
  const nums = readRevNumbers(revisionsDir);
  if (nums.length < 2) {
    return { ok: false, error: 'Brak wcześniejszej rewizji do cofnięcia.' };
  }
  const latestRev = nums[nums.length - 1];
  const prevRev = nums[nums.length - 2];
  const prevRecord = getProjectRevision(projectId, prevRev, opts);
  if (!prevRecord) {
    return { ok: false, error: `Nie można odczytać rewizji rev_${prevRev}.` };
  }

  saveVideoProject(projectId, prevRecord.ir, opts);
  const latestPath = validateApprovedPath(path.join(revisionsDir, `rev_${latestRev}.json`), [rootDir]);
  fs.rmSync(latestPath, { force: true });

  return {
    ok: true,
    projectId,
    undoneRev: latestRev,
    restoredRev: prevRev,
    receipt: prevRecord.receipt,
    ir: prevRecord.ir,
  };
}
