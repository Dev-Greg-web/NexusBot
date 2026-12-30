import type { AgentRecord } from '../database/repositories/interfaces.ts';

export function canAgentReadMemory(agent: AgentRecord | null | undefined): boolean {
  if (!agent) return true; // Direct human/UI requests without an agent context
  return agent.permissions?.readMemory !== false;
}

export function canAgentWriteMemory(agent: AgentRecord | null | undefined): boolean {
  if (!agent) return true; // Direct human/UI requests without an agent context
  return agent.permissions?.writeMemory !== false;
}

export function canAgentDelegate(agent: AgentRecord | null | undefined): boolean {
  if (!agent) return true;
  return agent.permissions?.delegate !== false;
}
