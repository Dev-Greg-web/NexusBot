import type { RouteRequest } from '../../../modules/router/router.ts';
import { SqliteAgentMemoryRepository } from '../../../modules/memory/sqliteAgentMemoryRepo.ts';
import { formatAsUntrustedPeerInput, SqliteAgentMessageRepository } from '../../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../../modules/memory/sqliteMemoryRepo.ts';
import { SqliteMessageRepository } from '../../../shared/database/repositories/sqliteMessageRepo.ts';
import { buildSharedWorkingContext } from '../../../modules/memory/sharedContextBuilder.ts';
import { canAgentReadMemory } from '../../../shared/security/memoryPermissions.ts';
import { buildRegistryPromptSummary } from '../../../modules/agents/agentRegistry.ts';
import { buildOrchestratorPrompt } from '../../../modules/agents/botDelegation.ts';
import { getPgRepos, isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';

export async function loadChatContextCloud(botId: string, rawMessages: RouteRequest['messages']) {
  const { agents, memory, agentMemory } = getPgRepos();
  const agent = await agents.getById(botId);
  const lastUser = [...rawMessages].reverse().find((message) => message.role === 'user');
  const lastUserText = lastUser?.content ?? '';
  const canReadMem = canAgentReadMemory(agent);
  const [memoryBlock, privateMemBlock] = await Promise.all([
    canReadMem ? memory.buildSelectivePromptBlock(lastUserText) : Promise.resolve(null),
    agent && canReadMem ? agentMemory.buildPrivateMemoryBlock(agent.id) : Promise.resolve(null),
  ]);
  return {
    agent,
    persistAgent: agent !== null,
    lastUser,
    lastUserText,
    memoryBlock,
    privateMemBlock,
    sharedContextBlock: null,
    peerInboxBlock: null,
    unreadPeerMessageIds: [] as string[],
    registryBlock: null,
    orchBlock: null,
  };
}

export { isCloudPostgresActive };

export function loadChatContext(db: ReturnType<typeof getDatabase>, botId: string, rawMessages: RouteRequest['messages']) {
  const agentRepo = new SqliteAgentRepository(db);
  const agent = agentRepo.getById(botId);
  const persistAgent = agent !== null;
  const msgRepo = new SqliteMessageRepository(db);
  const lastUser = [...rawMessages].reverse().find((message) => message.role === 'user');
  const lastUserText = lastUser?.content ?? '';
  const canReadMem = canAgentReadMemory(agent);
  const memoryBlock = canReadMem ? new SqliteMemoryRepository(db).buildSelectivePromptBlock(lastUserText) : null;
  const privateMemBlock = agent && canReadMem ? new SqliteAgentMemoryRepository(db).buildPrivateMemoryBlock(agent.id) : null;
  const sharedContextBlock = buildSharedWorkingContext({ db, agent });
  const agentMsgRepo = new SqliteAgentMessageRepository(db);
  const unread = agent ? agentMsgRepo.listUnreadForAgent(agent.id, 10) : [];
  const peerInboxBlock = unread.length
    ? unread.map((message) => formatAsUntrustedPeerInput(message, agentRepo.getById(message.fromAgentId)?.name ?? message.fromAgentId)).join('\n\n')
    : null;
  const unreadPeerMessageIds = unread.map((message) => message.id);
  return {
    agent, persistAgent, msgRepo, agentMsgRepo, unreadPeerMessageIds, lastUser, lastUserText, memoryBlock, privateMemBlock, sharedContextBlock, peerInboxBlock,
    registryBlock: agent?.role === 'system_orchestrator' ? `## DYNAMIC AGENT REGISTRY\n${buildRegistryPromptSummary(db)}` : null,
    orchBlock: agent ? buildOrchestratorPrompt(agent, agentRepo.list()) : null,
  };
}

