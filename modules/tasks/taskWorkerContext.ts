import type { DatabaseSync } from 'node:sqlite';
import { agentHasAnyComputerPermission, buildComputerUsePromptBlock } from '../computer-use/computerUseLoop.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildPresentationDirective } from '../presentations/presentationPlanner.ts';
import { buildDocumentDirective, isDocumentRequest } from '../documents/documentDirective.ts';
import { extractPresentationRequirements, type PresentationRequirementsContract } from '../presentations/presentationRequirements.ts';
import { SqliteAgentMemoryRepository } from '../memory/sqliteAgentMemoryRepo.ts';
import { formatAsUntrustedPeerInput, type SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import type { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../memory/sqliteMemoryRepo.ts';
import { buildSharedWorkingContext } from '../memory/sharedContextBuilder.ts';
import type { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { TaskRecord } from './taskInterfaces.ts';
import { canAgentReadMemory } from '../../shared/security/memoryPermissions.ts';
import { planToolRouting, type ToolRoutingPlan } from '../tools/universalToolRouter.ts';
import { readTaskCheckpoints } from './taskWorkflowCheckpoints.ts';

const MAX_DEP_OUTPUT_CHARS = 4_000;

export function buildDependencyContext(
  taskRepo: SqliteTaskRepository,
  agentRepo: SqliteAgentRepository,
  task: TaskRecord,
  agentMsgRepo?: SqliteAgentMessageRepository,
): string | null {
  if (!task.dependsOn?.length) return null;
  const sections: string[] = [];
  for (const depId of task.dependsOn) {
    const depTask = taskRepo.getById(depId);
    if (!depTask) continue;
    const depAgent = agentRepo.getById(depTask.agentId);
    const runs = taskRepo.listRuns(depId);
    const completedRun = runs.find((run) => run.status === 'completed') ?? runs[0];
    let output = (completedRun?.outputText ?? '').trim().slice(0, MAX_DEP_OUTPUT_CHARS);
    if (!output && agentMsgRepo) {
      const msgs = agentMsgRepo.listMessages({ taskId: depId, limit: 5 });
      const resultMsg = [...msgs].reverse().find((m) => m.messageType === 'result' && m.content.trim());
      if (resultMsg) output = resultMsg.content.trim().slice(0, MAX_DEP_OUTPUT_CHARS);
    }
    const label = !output ? 'NO_RESULT' : depTask.verified ? 'VERIFIED RESULT' : 'UNVERIFIED RESULT';
    const errNote = depTask.lastError ? `\nError/limitation: ${depTask.lastError}` : '';
    sections.push(`[${label} from ${depAgent?.name ?? depTask.agentId} (${depId}) — "${depTask.prompt.slice(0, 100)}"]\n${output || '(no output returned)'}${errNote}\n[/${label}]`);
  }
  if (!sections.length) return null;
  const header = task.payload?.isRootPlan
    ? '## CHILD TASK OUTPUTS TO SYNTHESIZE\nSynthesize the results below into a cohesive final report. Clearly distinguish verified results, unverified outputs, and unresolved failures.'
    : '## UPSTREAM DEPENDENCY OUTPUTS\nUse the following completed dependency results as context.';
  return `${header}\n\n${sections.join('\n\n')}`;
}

export function prepareTaskMessages(opts: {
  db: DatabaseSync;
  agent: AgentRecord;
  task: TaskRecord;
  taskRepo: SqliteTaskRepository;
  agentRepo: SqliteAgentRepository;
  msgRepo: SqliteAgentMessageRepository;
  routingPlan?: ToolRoutingPlan;
}): {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  routingPlan: ToolRoutingPlan;
  presentationRequirements?: PresentationRequirementsContract;
} {
  const { db, agent, task, taskRepo, agentRepo, msgRepo } = opts;
  const canReadMem = canAgentReadMemory(agent);
  const memoryBlock = canReadMem ? new SqliteMemoryRepository(db).buildSelectivePromptBlock(task.prompt) : null;
  const privateMemBlock = canReadMem ? new SqliteAgentMemoryRepository(db).buildPrivateMemoryBlock(agent.id) : null;
  const sharedContextBlock = buildSharedWorkingContext({ db, agent });

  const unread = msgRepo.listUnreadForAgent(agent.id, 10);
  let peerBlock: string | null = null;
  if (unread.length > 0) {
    peerBlock = unread
      .map((m) => formatAsUntrustedPeerInput(m, agentRepo.getById(m.fromAgentId)?.name ?? m.fromAgentId))
      .join('\n\n');
    msgRepo.markRead(unread.map((m) => m.id));
  }

  const depBlock = buildDependencyContext(taskRepo, agentRepo, task, msgRepo);
  const checkpoints = readTaskCheckpoints(db, task.id);
  const checkpointBlock = checkpoints.groundingContext || checkpoints.completedToolKeys.length > 0
    ? [
        '## SAVED WORKFLOW CHECKPOINTS (DO NOT REPEAT COMPLETED STEPS)',
        checkpoints.completedToolKeys.length ? `Completed steps: ${checkpoints.completedToolKeys.join(', ')}.` : '',
        checkpoints.groundingContext ? `Saved web research grounding context:\n${checkpoints.groundingContext}` : '',
      ].filter(Boolean).join('\n')
    : null;
  const routingPlan = opts.routingPlan ?? planToolRouting({ text: task.prompt, agent });
  const computerBlock = !killSwitch.isStopped() && agentHasAnyComputerPermission(agent) ? buildComputerUsePromptBlock(agent, { guiOnly: routingPlan.guiOnly }) : null;
  const presentationRequirements = routingPlan.requiresPresentation
    ? extractPresentationRequirements(task.prompt, [depBlock, checkpointBlock].filter(Boolean).join('\n\n') || undefined)
    : undefined;
  const presentationBlock = !killSwitch.isStopped() && agentHasAnyComputerPermission(agent) && routingPlan.requiresPresentation
    ? buildPresentationDirective(task.prompt, presentationRequirements)
    : null;
  const documentBlock = !killSwitch.isStopped() && agentHasAnyComputerPermission(agent) && isDocumentRequest(task.prompt)
    ? buildDocumentDirective(task.prompt, checkpoints.groundingContext)
    : null;

  const systemParts = [agent.instructions?.trim(), memoryBlock, privateMemBlock, sharedContextBlock, peerBlock, depBlock, checkpointBlock, routingPlan.promptBlock, computerBlock, presentationBlock, documentBlock]
    .filter((p): p is string => Boolean(p));
  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [];
  if (systemParts.length > 0) messages.push({ role: 'system', content: systemParts.join('\n\n') });
  const chatContext = task.payload.chatContext;
  if (chatContext && typeof chatContext === 'object' && !Array.isArray(chatContext)) {
    const context = chatContext as Record<string, unknown>;
    const chatKey = typeof context.chatKey === 'string' ? context.chatKey : '';
    const excludedIds = new Set([context.userMessageId, context.assistantMessageId].filter((id): id is string => typeof id === 'string'));
    if (chatKey) {
      const history = new SqliteMessageRepository(db).listByAgent(agent.id, 20, chatKey)
        .filter((message) => !message.error && !excludedIds.has(message.id) && Boolean(message.content.trim()));
      for (const message of history) messages.push({ role: message.role, content: message.content });
    }
  }
  messages.push({ role: 'user', content: task.prompt });
  return { messages, routingPlan, presentationRequirements };
}


