import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { delegateToBot, type DelegationRecord } from './botDelegation.ts';
import type { ParsedDelegateTag } from './delegationParser.ts';
import { resourceSlotGate } from '../tasks/taskResourceCoordinator.ts';

export interface DelegationBatchResult {
  records: DelegationRecord[];
  succeeded: DelegationRecord[];
  failed: DelegationRecord[];
  allFailed: boolean;
  partialFailure: boolean;
  summaryContext: string;
  statusNote?: string;
}

export const MAX_PARALLEL_DELEGATIONS = 4;

export async function dispatchDelegations(opts: {
  db: DatabaseSync;
  fromBot: AgentRecord;
  tags: ParsedDelegateTag[];
  parentContext?: string;
  parentTaskId?: string;
  depth?: number;
  visitedChain?: string[];
  executedKeys?: Set<string>;
  onUpdate?: (record: DelegationRecord) => void;
  signal?: AbortSignal;
}): Promise<DelegationBatchResult> {
  const uniqueTags: ParsedDelegateTag[] = [];
  const localSeen = opts.executedKeys ?? new Set<string>();
  for (const tag of opts.tags) {
    if (localSeen.has(tag.dedupeKey)) continue;
    localSeen.add(tag.dedupeKey);
    uniqueTags.push(tag);
    if (uniqueTags.length >= MAX_PARALLEL_DELEGATIONS) break;
  }

  if (uniqueTags.length === 0) {
    return {
      records: [],
      succeeded: [],
      failed: [],
      allFailed: false,
      partialFailure: false,
      summaryContext: '',
    };
  }

  const slotTaskId = opts.parentTaskId ?? `delegation-${opts.fromBot.id}`;
  const records = await Promise.all(
    uniqueTags.map(async (tag) => {
      const releaseSlot = await resourceSlotGate.acquireSlot(slotTaskId, 'subagent_delegation');
      try {
        return await delegateToBot({
          db: opts.db,
          fromBot: opts.fromBot,
          targetIdentifier: tag.targetBotId,
          task: tag.task,
          parentContext: opts.parentContext,
          parentTaskId: opts.parentTaskId,
          depth: opts.depth ?? 0,
          visitedChain: opts.visitedChain ?? [opts.fromBot.id],
          onUpdate: opts.onUpdate,
          signal: opts.signal,
        }).catch((err): DelegationRecord => ({
          id: `del-err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fromBotId: opts.fromBot.id,
          fromBotName: opts.fromBot.name,
          targetBotId: tag.targetBotId,
          targetBotName: tag.targetBotId,
          task: tag.task,
          status: 'error',
          outcome: 'FAILED',
          error: err instanceof Error ? err.message : 'Delegation dispatch failed.',
          depth: opts.depth ?? 0,
        }));
      } finally {
        releaseSlot();
      }
    }),
  );

  const succeeded = records.filter((r) => r.status === 'done');
  const failed = records.filter((r) => r.status === 'error');
  const allFailed = records.length > 0 && succeeded.length === 0;
  const partialFailure = succeeded.length > 0 && failed.length > 0;

  const summaryContext = records
    .map((r) =>
      r.status === 'done'
        ? `### Result from ${r.targetBotName} (${r.targetBotId}, status: done)\n${r.result ?? ''}`
        : `### Error from ${r.targetBotName} (${r.targetBotId}, status: ${r.outcome ?? 'error'})\n${r.error ?? 'Unknown error'}`,
    )
    .join('\n\n');

  let statusNote: string | undefined;
  if (allFailed) {
    const details = failed.map((f) => `${f.targetBotName}: ${f.error ?? f.outcome ?? 'FAILED'}`).join('; ');
    statusNote = `FAILED: All ${failed.length} delegated agent call(s) failed (${details}).`;
  } else if (partialFailure) {
    const details = failed.map((f) => `${f.targetBotName}: ${f.error ?? f.outcome ?? 'FAILED'}`).join('; ');
    statusNote = `PARTIALLY_COMPLETED: ${succeeded.length}/${records.length} delegated agent(s) succeeded, ${failed.length} failed (${details}).`;
  }

  return { records, succeeded, failed, allFailed, partialFailure, summaryContext, statusNote };
}
