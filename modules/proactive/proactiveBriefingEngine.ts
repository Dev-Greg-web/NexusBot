import { createHash, randomUUID } from 'node:crypto';
import {
  fetchUnreadImportantEmails,
  fetchUpcomingCalendarEvents,
  type GoogleCalendarEventItem,
  type GoogleHttpFetcher,
  type GoogleUnreadEmailItem,
} from '../integrations/google/googleProactiveReader.ts';
import { checkPriceWatchersOnce, type PriceWatcherSignal } from './priceWatcher.ts';
import { ProactivePulseRepository, type ProposalActionType } from './proactivePulseRepo.ts';
import { getPgRepos, isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { queryWithRetry } from '../../shared/database/cloud/pgPool.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { sendTelegramProactiveMessage } from '../integrations/telegram/telegramBridge.ts';
import { getTelegramConfig } from '../integrations/telegram/telegramConfigStore.ts';

export interface BriefingTickResult {
  skipped: boolean;
  reason?: string;
  llmTokensUsed: number;
  calendarCount: number;
  emailCount: number;
  watcherChanges: number;
  proposalId?: string;
  dedupeKey?: string;
}

export interface BriefingTickOptions {
  fetcher?: GoogleHttpFetcher;
  now?: Date;
  userName?: string;
  memoryReader?: () => Promise<Array<{ id: string; content: string }>>;
}

const recentBriefingKeys = new Set<string>();

async function loadRecentMemoryItems(limit = 3): Promise<Array<{ id: string; content: string }>> {
  try {
    if (isCloudPostgresActive()) {
      const state = await getPgRepos().memory.getState();
      return state.entries.filter((e) => e.enabled).slice(0, limit).map((e) => ({ id: e.id, content: e.content }));
    }
    const db = getDatabase();
    const rows = db
      .prepare('SELECT id, content FROM agent_memory_entries WHERE enabled = 1 ORDER BY importance DESC, updated_at DESC LIMIT ?')
      .all(limit) as Array<{ id?: string; content?: string }>;
    return rows.map((r) => ({ id: String(r.id ?? ''), content: String(r.content ?? '') }));
  } catch {
    return [];
  }
}

async function hasExistingBriefingKey(dedupeKey: string): Promise<boolean> {
  if (recentBriefingKeys.has(dedupeKey)) return true;
  try {
    if (isCloudPostgresActive()) {
      const list = await getPgRepos().proactivePulse.listProposals(30);
      return list.some((p) => p.proposedPayload?.dedupeKey === dedupeKey);
    }
    const list = new ProactivePulseRepository(getDatabase()).listProposals(30);
    return list.some((p) => p.proposedPayload?.dedupeKey === dedupeKey);
  } catch {
    return false;
  }
}

function buildPolishBriefingMessage(opts: {
  userName: string;
  events: GoogleCalendarEventItem[];
  emails: GoogleUnreadEmailItem[];
  watcherSignals: PriceWatcherSignal[];
  memoryItems: Array<{ id: string; content: string }>;
}): { title: string; message: string; actionType: ProposalActionType } {
  const total = opts.events.length + opts.emails.length + opts.watcherSignals.length;
  const parts: string[] = [];

  if (opts.events.length > 0) {
    const first = opts.events[0];
    const extra = opts.events.length > 1 ? ` (+${opts.events.length - 1})` : '';
    const label = first.isBirthday ? '🎂 Urodziny' : '📅 Kalendarz';
    parts.push(`${label}: ${first.title}${extra}`);
  }
  if (opts.emails.length > 0) {
    parts.push(`📧 Gmail: ${opts.emails.length} nieprzeczytane (np. „${opts.emails[0].subject}”)`);
  }
  if (opts.watcherSignals.length > 0) {
    parts.push(`🏷️ Ceny: ${opts.watcherSignals[0].summary}`);
  }
  if (opts.memoryItems.length > 0 && parts.length > 0) {
    parts.push(`🧠 Pamięć: ${opts.memoryItems.length} aktywne wątki w tle.`);
  }

  const labelCount = total === 1 ? '1 sprawę' : total >= 2 && total <= 4 ? `${total} sprawy` : `${total} spraw`;
  const title = `Briefing Pulse: ${labelCount}`;
  const message = `Cześć ${opts.userName} 👋 Mam ${labelCount} na dziś:\n• ${parts.join('\n• ')}`;
  // Actionable email suggestions always require explicit user Approval before any external action.
  const actionType: ProposalActionType = opts.emails.length > 0 ? 'reply_draft' : 'info';
  return { title, message, actionType };
}

export async function runProactiveBriefingTick(opts: BriefingTickOptions = {}): Promise<BriefingTickResult> {
  const now = opts.now ?? new Date();
  const day = now.toISOString().slice(0, 10);
  const fetcher = opts.fetcher;
  const userName = opts.userName ?? 'Grzegorz';

  const [calendar, emails, watchers, memoryItems] = await Promise.all([
    fetchUpcomingCalendarEvents(48, { fetcher, now }),
    fetchUnreadImportantEmails(10, { fetcher }),
    checkPriceWatchersOnce({ fetcher, now }),
    opts.memoryReader ? opts.memoryReader() : loadRecentMemoryItems(3),
  ]);

  const totalActionable = calendar.items.length + emails.items.length + watchers.signals.length;
  if (totalActionable === 0) {
    return {
      skipped: true,
      reason: 'no_new_items',
      llmTokensUsed: 0,
      calendarCount: 0,
      emailCount: 0,
      watcherChanges: 0,
    };
  }

  const rawKey = JSON.stringify({
    day,
    ev: calendar.items.map((e) => e.id).sort(),
    em: emails.items.map((e) => e.id).sort(),
    pw: watchers.signals.map((w) => `${w.watcherId}:${w.currentPrice ?? w.currentAvailability}`).sort(),
  });
  const dedupeKey = createHash('sha256').update(rawKey).digest('hex').slice(0, 16);

  if (await hasExistingBriefingKey(dedupeKey)) {
    return {
      skipped: true,
      reason: 'duplicate_briefing',
      llmTokensUsed: 0,
      calendarCount: calendar.items.length,
      emailCount: emails.items.length,
      watcherChanges: watchers.signals.length,
      dedupeKey,
    };
  }

  const { title, message, actionType } = buildPolishBriefingMessage({
    userName,
    events: calendar.items,
    emails: emails.items,
    watcherSignals: watchers.signals,
    memoryItems,
  });

  const payload = {
    dedupeKey,
    requiresApproval: actionType === 'reply_draft',
    calendarEventIds: calendar.items.map((e) => e.id),
    emailIds: emails.items.map((e) => e.id),
    watcherSignals: watchers.signals,
    wrappedEmails: emails.items.map((e) => ({ id: e.id, content: e.wrappedContent })),
  };

  let proposalId: string;
  if (isCloudPostgresActive()) {
    proposalId = `prop-${randomUUID().slice(0, 10)}`;
    const nowIso = now.toISOString();
    await queryWithRetry(
      `INSERT INTO proactive_proposals (
        id, sender_agent_id, kind, title, message, proposed_action_type, proposed_payload_json, signal_ids_json, status, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)`,
      [proposalId, 'nexus-pulse', 'morning_briefing', title, message, actionType, JSON.stringify(payload), '[]', nowIso],
    );
  } else {
    const repo = new ProactivePulseRepository(getDatabase());
    const created = repo.createProposal({
      senderAgentId: 'nexus-pulse',
      kind: 'morning_briefing',
      title,
      message,
      proposedActionType: actionType,
      proposedPayload: payload,
      signalIds: [],
    });
    proposalId = created.id;
  }

  recentBriefingKeys.add(dedupeKey);
  if (recentBriefingKeys.size > 50) {
    const first = recentBriefingKeys.values().next().value;
    if (first) recentBriefingKeys.delete(first);
  }

  if (getTelegramConfig().notifyBriefings) {
    void sendTelegramProactiveMessage(message, { proposalId, fetcher });
  }

  return {
    skipped: false,
    llmTokensUsed: 0,
    calendarCount: calendar.items.length,
    emailCount: emails.items.length,
    watcherChanges: watchers.signals.length,
    proposalId,
    dedupeKey,
  };
}
