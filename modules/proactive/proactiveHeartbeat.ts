import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { ProactivePulseRepository, type ProactiveProposalRecord } from './proactivePulseRepo.ts';

function isWithinQuietHours(startHHMM: string, endHHMM: string, nowDate: Date): boolean {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const current = formatter.format(nowDate);
  if (startHHMM <= endHHMM) return current >= startHHMM && current < endHHMM;
  return current >= startHHMM || current < endHHMM;
}

export function runProactiveHeartbeat(opts: {
  db: DatabaseSync;
  ignoreQuietHours?: boolean;
  now?: Date;
}): { skippedReason?: string; createdProposals: ProactiveProposalRecord[] } {
  if (killSwitch.isStopped()) {
    return { skippedReason: 'emergency_stop', createdProposals: [] };
  }
  const repo = new ProactivePulseRepository(opts.db);
  const settings = repo.getSettings();
  if (settings.mode === 'off') {
    return { skippedReason: 'mode_off', createdProposals: [] };
  }

  const now = opts.now ?? new Date();
  if (!opts.ignoreQuietHours && isWithinQuietHours(settings.quietHoursStart, settings.quietHoursEnd, now)) {
    return { skippedReason: 'quiet_hours', createdProposals: [] };
  }

  const usedToday = repo.countProposalsToday(now.toISOString());
  const remaining = settings.dailyLimit - usedToday;
  if (remaining <= 0) {
    return { skippedReason: 'daily_limit_reached', createdProposals: [] };
  }

  const muted = new Set(settings.mutedKinds);
  const freshSignals = repo.listSignals('new', 100)
    .filter((s) => s.confidence >= settings.minConfidence && !muted.has(s.kind));
  if (freshSignals.length === 0) {
    return { createdProposals: [] };
  }

  // Group by kind
  const byKind = new Map<string, typeof freshSignals>();
  for (const s of freshSignals) {
    const arr = byKind.get(s.kind) ?? [];
    arr.push(s);
    byKind.set(s.kind, arr);
  }

  const createdProposals: ProactiveProposalRecord[] = [];
  for (const [kind, sigs] of byKind.entries()) {
    if (createdProposals.length >= remaining) break;
    const uniqueAgents = new Set(sigs.map((s) => s.sourceAgentId));
    const senderAgentId = uniqueAgents.size === 1 ? [...uniqueAgents][0] : 'nexus-orchestrator';
    const proposal = repo.createProposal({
      senderAgentId,
      kind,
      title: `Propozycja: ${kind.replace(/_/g, ' ')}`,
      message: sigs.map((s) => s.summary).join(' · '),
      proposedActionType: kind === 'automation_opportunity' ? 'create_workflow' : kind === 'recurring_pain' ? 'create_skill' : 'info',
      proposedPayload: { kind, signalCount: sigs.length },
      signalIds: sigs.map((s) => s.id),
    });
    repo.markSignalsStatus(sigs.map((s) => s.id), 'consumed');
    createdProposals.push(proposal);

    if (settings.mode === 'balanced' || settings.mode === 'high') {
      try {
        opts.db.prepare(`
          INSERT INTO notifications (id, type, severity, title, body, dedupe_key, read, created_at)
          VALUES (?, 'proactive_proposal', 'info', ?, ?, ?, 0, ?)
        `).run(
          `notif-prop-${proposal.id}`,
          proposal.title,
          proposal.message,
          `prop-${proposal.id}`,
          new Date().toISOString(),
        );
        emitTaskEvent({
          type: 'notification.created',
          notification: { id: `notif-prop-${proposal.id}`, title: proposal.title, message: proposal.message } as never,
        });
      } catch {
        // ignore if notifications schema differs
      }
    }
  }

  return { createdProposals };
}
