import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../../shared/database/repositories/interfaces.ts';
import type { RouteRequest, RouterEvent } from '../../../modules/router/router.ts';
import { canAgentWriteMemory } from '../../../shared/security/memoryPermissions.ts';
import { runUpgradeMemory } from '../../../modules/skills/upgradeMemory.ts';
import { runSummarizeSkill } from '../../../modules/skills/summarizeSkill.ts';
import { runReviewSkill } from '../../../modules/skills/reviewSkill.ts';
import { CustomSkillRepository } from '../../../modules/skills/customSkillRepo.ts';
import { computerUseService } from '../../../modules/computer-use/computerUseService.ts';
import type { IncomingAttachment, ToolStepPayload } from '../../../modules/tools/toolRunner.ts';
import type { ProviderId } from '../../../shared/contracts/types.ts';

export async function tryHandleSlashSkill(opts: {
  trimmedUser: string;
  db: DatabaseSync;
  botId: string;
  botName: string;
  chatKey: string;
  agent: AgentRecord | null;
  primary: RouteRequest['primary'];
  rawMessages: RouteRequest['messages'];
  attachments: IncomingAttachment[];
  routeConfig: Omit<RouteRequest, 'messages'>;
  guardedEmit: (event: RouterEvent) => void;
  emitToolStep: (step: ToolStepPayload) => void;
  signal: AbortSignal;
}): Promise<{ handled: boolean; provider?: ProviderId; modelId?: string }> {
  const { trimmedUser, guardedEmit, primary, routeConfig } = opts;

  if (/^\/upgrade_memory(?:\s|$)/i.test(trimmedUser)) {
    if (opts.agent && !canAgentWriteMemory(opts.agent)) {
      guardedEmit({ type: 'error', message: `Agent "${opts.agent.name}" does not have writeMemory permission.` });
      return { handled: true };
    }
    const hint = trimmedUser.replace(/^\/upgrade_memory\s*/i, '').trim();
    const provider = primary?.provider ?? 'openrouter';
    const modelId = primary?.modelId ?? 'shared-memory';
    const result = await runUpgradeMemory({
      db: opts.db, botId: opts.botId, botName: opts.botName, chatKey: opts.chatKey,
      hint, routeConfig, emitStep: opts.emitToolStep, signal: opts.signal,
    });
    guardedEmit({ type: 'meta', provider, modelId, mode: routeConfig.mode });
    guardedEmit({ type: 'delta', text: result.summary });
    guardedEmit({ type: 'done', provider, modelId, finishReason: 'stop' });
    return { handled: true, provider, modelId };
  }

  if (/^\/summarize(?:\s|$)/i.test(trimmedUser)) {
    const priorMsgs = opts.rawMessages.slice(0, -1).map((m) => `[${m.role}] ${m.content}`).join('\n');
    const result = await runSummarizeSkill({
      text: trimmedUser, attachments: opts.attachments, conversationText: priorMsgs || null,
      routeConfig, emitStep: opts.emitToolStep, signal: opts.signal,
    });
    const provider = primary?.provider ?? 'openrouter';
    const modelId = primary?.modelId ?? 'summarize-engine';
    guardedEmit({ type: 'meta', provider, modelId, mode: routeConfig.mode });
    if (!result.ok) { guardedEmit({ type: 'error', message: result.error ?? result.summary }); return { handled: true, provider, modelId }; }
    guardedEmit({ type: 'delta', text: result.summary });
    guardedEmit({ type: 'done', provider, modelId, finishReason: 'stop' });
    return { handled: true, provider, modelId };
  }

  if (/^\/review(?:\s|$)/i.test(trimmedUser)) {
    const cuSettings = computerUseService.getSettings();
    const result = await runReviewSkill({
      text: trimmedUser, attachments: opts.attachments,
      approvedDirs: cuSettings.approvedDirs, allowAllUserDirs: cuSettings.allowAllUserDirs,
      routeConfig, emitStep: opts.emitToolStep, signal: opts.signal,
    });
    const provider = primary?.provider ?? 'openrouter';
    const modelId = primary?.modelId ?? 'review-engine';
    guardedEmit({ type: 'meta', provider, modelId, mode: routeConfig.mode });
    if (!result.ok) { guardedEmit({ type: 'error', message: result.error ?? result.report }); return { handled: true, provider, modelId }; }
    guardedEmit({ type: 'delta', text: result.report });
    guardedEmit({ type: 'done', provider, modelId, finishReason: 'stop' });
    return { handled: true, provider, modelId };
  }

  if (trimmedUser.startsWith('/')) {
    const cmd = trimmedUser.split(/\s+/)[0].toLowerCase();
    try {
      const custom = new CustomSkillRepository(opts.db).list().find((s) => s.enabled && s.command.toLowerCase() === cmd);
      if (custom) {
        const provider = primary?.provider ?? 'openrouter';
        const modelId = primary?.modelId ?? 'custom-skill';
        opts.emitToolStep({
          id: `skill-${Date.now()}`,
          kind: 'tool_call',
          title: `Skill ${custom.command}`,
          text: custom.description || custom.name,
          status: 'done',
          timestamp: Date.now(),
        });
        guardedEmit({ type: 'meta', provider, modelId, mode: routeConfig.mode });
        guardedEmit({ type: 'delta', text: custom.instructions });
        guardedEmit({ type: 'done', provider, modelId, finishReason: 'stop' });
        return { handled: true, provider, modelId };
      }
    } catch {
      // ignore if custom_skills table missing
    }
  }

  return { handled: false };
}

