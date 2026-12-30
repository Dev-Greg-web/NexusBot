import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../../shared/database/repositories/interfaces.ts';
import { canAgentDelegate } from '../../../shared/security/memoryPermissions.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { dispatchDelegations, type DelegationBatchResult } from '../../../modules/agents/delegationDispatcher.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../../../modules/agents/delegationParser.ts';
import type { DelegationRecord } from '../../../modules/agents/botDelegation.ts';
import { routeChatStream, type RouteRequest, type RouterEvent } from '../../../modules/router/router.ts';

export function buildDelegationParentContext(lastUserText: string, messages: RouteRequest['messages']): string {
  const enriched = messages.at(-1)?.content;
  return [
    `Oryginalne polecenie użytkownika:\n${lastUserText}`,
    enriched && enriched !== lastUserText ? `Dodatkowy kontekst / wyniki narzędzi:\n${enriched.slice(0, 3200)}` : '',
  ].filter(Boolean).join('\n\n');
}

export function createChatDelegationRunner(opts: {
  db: DatabaseSync;
  agent: AgentRecord | null;
  assistantMessageId: string;
  parentContext: string;
  executedKeys: Set<string>;
  getAccText: () => string;
  setAccText: (next: string) => void;
  emitRaw: (payload: unknown) => void;
  emitDelegation: (record: DelegationRecord) => void;
  signal: AbortSignal;
}): (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult> {
  return async (tags: ParsedDelegateTag[]) => {
    if (!opts.agent || !canAgentDelegate(opts.agent)) {
      return { records: [], succeeded: [], failed: [], allFailed: false, partialFailure: false, summaryContext: '' };
    }
    const cleanAcc = stripDelegateTags(opts.getAccText());
    if (cleanAcc !== opts.getAccText()) {
      opts.setAccText(cleanAcc);
      opts.emitRaw({ type: 'delta', text: cleanAcc, replace: true });
    }
    return dispatchDelegations({
      db: opts.db,
      fromBot: opts.agent,
      tags,
      parentContext: opts.parentContext,
      parentTaskId: opts.assistantMessageId,
      depth: 0,
      visitedChain: [opts.agent.id],
      executedKeys: opts.executedKeys,
      onUpdate: opts.emitDelegation,
      signal: opts.signal,
    });
  };
}

export async function runPostLoopDelegations(opts: {
  agent: AgentRecord | null;
  accError: boolean;
  accAborted: boolean;
  loopHalted?: boolean;
  rawAssistantText: string;
  getAccText: () => string;
  appendAccText: (delta: string) => void;
  executedKeys: Set<string>;
  runDelegationBatch: (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult>;
  routeConfig: Omit<RouteRequest, 'messages'>;
  systemMessages: RouteRequest['messages'];
  emitRaw: (payload: unknown) => void;
  emitErrorOnce: (message: string) => void;
  guardedEmit: (event: RouterEvent) => void;
  signal: AbortSignal;
}): Promise<{ ran: boolean; allFailed: boolean; partialFailure: boolean; statusNote?: string }> {
  if (
    opts.loopHalted ||
    opts.accError ||
    opts.accAborted ||
    opts.signal.aborted ||
    killSwitch.isStopped() ||
    !opts.agent ||
    !canAgentDelegate(opts.agent)
  ) {
    return { ran: false, allFailed: false, partialFailure: false };
  }
  const delegateTags = parseDelegateTags(`${opts.rawAssistantText}\n${opts.getAccText()}`)
    .filter((t) => !opts.executedKeys.has(t.dedupeKey));
  if (delegateTags.length === 0) {
    return { ran: false, allFailed: false, partialFailure: false };
  }

  const batch = await opts.runDelegationBatch(delegateTags);
  if (batch.records.length === 0) {
    return { ran: false, allFailed: false, partialFailure: false };
  }
  if (batch.allFailed) {
    opts.emitErrorOnce(batch.statusNote ?? 'Wszystkie delegacje zakończyły się błędem.');
    return { ran: true, allFailed: true, partialFailure: false, statusNote: batch.statusNote };
  }

  // Never reset a prior accError; if an earlier step failed, outcome is at best partial.
  const partialFailure = batch.partialFailure || opts.accError;
  const statusNote = batch.statusNote ?? (opts.accError ? 'Status zadania: PARTIALLY_COMPLETED (wcześniejszy etap zakończył się błędem, delegacje dostarczyły wyniki).' : undefined);
  const divider = opts.getAccText().trim() ? '\n\n---\n\n' : '';
  if (divider) { opts.appendAccText(divider); opts.emitRaw({ type: 'delta', text: divider }); }
  const partialInstruction = partialFailure
    ? `\n\nIMPORTANT: ${statusNote} Clearly report both succeeded results and unresolved failures; do NOT claim full verified success.`
    : '';
  await routeChatStream(
    {
      ...opts.routeConfig,
      messages: [
        ...opts.systemMessages,
        { role: 'assistant', content: stripDelegateTags(opts.getAccText()) || 'Delegated subtasks to specialist bots.' },
        { role: 'user', content: `Here are the completed subtask results from delegated bots:\n\n${batch.summaryContext}${partialInstruction}\n\nSynthesize a concise, cohesive final report for the user in Polish.` },
      ],
    },
    opts.guardedEmit,
    opts.signal,
  );
  if (partialFailure && statusNote && !opts.getAccText().includes('PARTIALLY_COMPLETED')) {
    const note = `\n\n${statusNote}`;
    opts.appendAccText(note);
    opts.emitRaw({ type: 'delta', text: note });
  }
  return { ran: true, allFailed: false, partialFailure, statusNote };
}
