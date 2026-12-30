import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { WorkflowStageAggregation } from '../computer-use/workflowOutcomeAggregation.ts';
import { canAgentDelegate } from '../../shared/security/memoryPermissions.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { dispatchDelegations, type DelegationBatchResult } from '../agents/delegationDispatcher.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../agents/delegationParser.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import { getCompletedDelegationKeys } from './taskWorkflowCheckpoints.ts';

export function createTaskDelegationRunner(opts: {
  db: DatabaseSync;
  agent: AgentRecord;
  taskId: string;
  taskPrompt: string;
  signal: AbortSignal;
}) {
  const executedKeys = new Set<string>(getCompletedDelegationKeys(opts.db, opts.taskId));
  const run = async (tags: ParsedDelegateTag[]): Promise<DelegationBatchResult> =>
    dispatchDelegations({
      db: opts.db, fromBot: opts.agent, tags, parentContext: opts.taskPrompt,
      parentTaskId: opts.taskId, depth: 0, visitedChain: [opts.agent.id],
      executedKeys, signal: opts.signal,
    });
  return { executedKeys, run };
}

export async function resolveRemainingTaskDelegations(opts: {
  agent: AgentRecord;
  taskId: string;
  runId: string;
  output: string;
  messages: RouteRequest['messages'];
  routeConfig: Omit<RouteRequest, 'messages'>;
  executedKeys: Set<string>;
  runDelegations: (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult>;
  onTouch: () => void;
  signal: AbortSignal;
}): Promise<{ output: string; errorMsg?: string; partialSummary?: WorkflowStageAggregation }> {
  if (!canAgentDelegate(opts.agent) || opts.signal.aborted || killSwitch.isStopped()) {
    return { output: opts.output };
  }
  const tags = parseDelegateTags(opts.output).filter((t) => !opts.executedKeys.has(t.dedupeKey));
  if (tags.length === 0) return { output: opts.output };

  const batch = await opts.runDelegations(tags);
  const cleanOutput = stripDelegateTags(opts.output);
  if (batch.allFailed) return { output: cleanOutput, errorMsg: batch.statusNote ?? 'All delegated agent calls failed.' };
  if (batch.records.length === 0) return { output: cleanOutput };

  let synthesized = '';
  let synthError: string | undefined;
  const partialHint = batch.partialFailure ? `\n\nIMPORTANT: ${batch.statusNote}` : '';
  await routeChatStream(
    {
      ...opts.routeConfig,
      taskId: opts.taskId,
      executionId: `${opts.runId}:delegation-synthesis`,
      messages: [
        ...opts.messages,
        { role: 'assistant', content: cleanOutput || 'Delegated subtasks to specialist agents.' },
        { role: 'user', content: `Delegated agent results:\n\n${batch.summaryContext}${partialHint}\n\nSynthesize a concise final report in Polish.` },
      ],
    },
    (ev) => {
      opts.onTouch();
      if (ev.type === 'delta') synthesized = ev.replace ? ev.text : synthesized + ev.text;
      else if (ev.type === 'error') synthError = ev.message;
    },
    opts.signal,
  );

  const finalText = synthError ? [cleanOutput, batch.summaryContext, batch.statusNote].filter(Boolean).join('\n\n') : synthesized.trim() || batch.summaryContext;
  const partialSummary: WorkflowStageAggregation | undefined = batch.partialFailure
    ? { outcome: 'PARTIALLY_COMPLETED', verified: false, artifactVerified: false, verifiedArtifacts: [], succeededStages: [], failedStages: [], incompleteReasons: [batch.statusNote ?? 'Partial delegation failure.'], summaryNote: batch.statusNote }
    : undefined;
  return { output: batch.partialFailure && batch.statusNote && !finalText.includes('PARTIALLY_COMPLETED') ? `${finalText}\n\n${batch.statusNote}` : finalText, partialSummary };
}
