import type { DatabaseSync } from 'node:sqlite';
import { ProactivePulseRepository } from './proactivePulseRepo.ts';
import { CustomSkillRepository } from '../skills/customSkillRepo.ts';
import { WorkflowRepository } from '../workflows/workflowRepo.ts';

export function acceptProposal(db: DatabaseSync, proposalId: string) {
  const repo = new ProactivePulseRepository(db);
  const prop = repo.getProposal(proposalId);
  if (!prop) return { ok: false as const, error: 'Proposal not found.' };
  if (prop.status === 'accepted') {
    return { ok: true as const, proposal: prop, alreadyProcessed: true as const };
  }
  if (prop.status === 'dismissed') {
    return { ok: false as const, error: 'Proposal was already dismissed.' };
  }

  if (prop.proposedActionType === 'create_skill') {
    new CustomSkillRepository(db).create({
      name: prop.title,
      command: `/${prop.kind.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${prop.id.slice(-4)}`,
      description: prop.message,
      instructions: prop.message,
    });
  } else if (prop.proposedActionType === 'create_workflow') {
    new WorkflowRepository(db).create({
      name: prop.title,
      description: prop.message,
      steps: [{ key: 'step1', prompt: prop.message }],
    });
  }

  const resolved = repo.resolveProposal(proposalId, 'accepted');
  return { ok: true as const, proposal: resolved };
}

export function dismissProposal(db: DatabaseSync, proposalId: string, note?: string) {
  const repo = new ProactivePulseRepository(db);
  const prop = repo.getProposal(proposalId);
  if (!prop) return { ok: false as const, error: 'Proposal not found.' };
  if (prop.status === 'dismissed') {
    return { ok: true as const, proposal: prop, alreadyProcessed: true as const };
  }
  const resolved = repo.resolveProposal(proposalId, 'dismissed', note);
  if (!resolved) return { ok: false as const, error: 'Proposal not found.' };
  return { ok: true as const, proposal: resolved };
}
