import type { DatabaseSync } from 'node:sqlite';

export interface CompactionMessage {
  id?: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompactionSettings {
  autoCompactEnabled: boolean;
  autoCompactThresholdPct: number;
  hardTokenLimit: number | null;
}

export interface CompactionCheckpoint {
  chatKey: string;
  agentId: string;
  lastMessageId: string;
  summary: string;
  tokensBefore: number;
  tokensAfter: number;
  failedAttempts: number;
  paused: boolean;
  updatedAt: string;
}

export interface CompactionResult {
  ok: boolean;
  compacted: boolean;
  checkpoint: CompactionCheckpoint | null;
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
  reductionPct: number;
  paused: boolean;
  warning: string | null;
  reason?: string;
}

export const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  autoCompactEnabled: true,
  autoCompactThresholdPct: 75,
  hardTokenLimit: null,
};

export const LOOP_GUARD_WARNING =
  'Kompakcja nie zmniejsza już tego czatu — rozpocznij nowy czat, aby zachować pełną jakość i limity.';

export function estimateTokens(text: string): number {
  const s = String(text ?? '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 3.8));
}

export function estimateMessagesTokens(messages: CompactionMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += 4 + estimateTokens(m.content);
  }
  return total;
}

export function resolveContextWindow(modelId?: string | null, hardTokenLimit?: number | null): number {
  const raw = String(modelId ?? '').toLowerCase();
  let windowSize = 32_000;
  if (raw.includes('groq') || raw.includes('gpt-oss-120b') || raw.includes('gpt-oss-20b') || raw.includes('llama-3.1-8b')) {
    windowSize = 6_500;
  } else if (raw.includes('ollama') || raw.includes('qwen3:4b')) {
    windowSize = 8_192;
  } else if (raw.includes('gemini')) {
    windowSize = 128_000;
  } else if (raw.includes('openrouter/free')) {
    windowSize = 16_000;
  }
  if (typeof hardTokenLimit === 'number' && Number.isFinite(hardTokenLimit) && hardTokenLimit >= 1024) {
    return Math.min(windowSize, Math.round(hardTokenLimit));
  }
  return windowSize;
}

export function getCompactionSettings(db: DatabaseSync): CompactionSettings {
  try {
    const row = db
      .prepare('SELECT auto_compact_enabled, auto_compact_threshold_pct, hard_token_limit FROM chat_compaction_settings WHERE id = 1')
      .get() as { auto_compact_enabled?: number; auto_compact_threshold_pct?: number; hard_token_limit?: number | null } | undefined;
    if (!row) return { ...DEFAULT_COMPACTION_SETTINGS };
    const pct = Math.min(95, Math.max(40, Number(row.auto_compact_threshold_pct ?? 75)));
    return {
      autoCompactEnabled: row.auto_compact_enabled !== 0,
      autoCompactThresholdPct: pct,
      hardTokenLimit: typeof row.hard_token_limit === 'number' && row.hard_token_limit >= 1024 ? row.hard_token_limit : null,
    };
  } catch {
    return { ...DEFAULT_COMPACTION_SETTINGS };
  }
}

export function updateCompactionSettings(db: DatabaseSync, patch: Partial<CompactionSettings>): CompactionSettings {
  const cur = getCompactionSettings(db);
  const next: CompactionSettings = {
    autoCompactEnabled: typeof patch.autoCompactEnabled === 'boolean' ? patch.autoCompactEnabled : cur.autoCompactEnabled,
    autoCompactThresholdPct:
      typeof patch.autoCompactThresholdPct === 'number' && Number.isFinite(patch.autoCompactThresholdPct)
        ? Math.min(95, Math.max(40, Math.round(patch.autoCompactThresholdPct)))
        : cur.autoCompactThresholdPct,
    hardTokenLimit:
      patch.hardTokenLimit === null
        ? null
        : typeof patch.hardTokenLimit === 'number' && Number.isFinite(patch.hardTokenLimit) && patch.hardTokenLimit >= 1024
          ? Math.round(patch.hardTokenLimit)
          : cur.hardTokenLimit,
  };
  db.prepare(`
    INSERT INTO chat_compaction_settings (id, auto_compact_enabled, auto_compact_threshold_pct, hard_token_limit, updated_at)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      auto_compact_enabled = excluded.auto_compact_enabled,
      auto_compact_threshold_pct = excluded.auto_compact_threshold_pct,
      hard_token_limit = excluded.hard_token_limit,
      updated_at = excluded.updated_at
  `).run(next.autoCompactEnabled ? 1 : 0, next.autoCompactThresholdPct, next.hardTokenLimit, new Date().toISOString());
  return next;
}

export function getCompactionCheckpoint(db: DatabaseSync, chatKey: string): CompactionCheckpoint | null {
  try {
    const row = db
      .prepare('SELECT * FROM chat_compaction_checkpoints WHERE chat_key = ?')
      .get(chatKey) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      chatKey: String(row.chat_key),
      agentId: String(row.agent_id),
      lastMessageId: String(row.last_message_id),
      summary: String(row.summary),
      tokensBefore: Number(row.tokens_before ?? 0),
      tokensAfter: Number(row.tokens_after ?? 0),
      failedAttempts: Number(row.failed_attempts ?? 0),
      paused: Number(row.paused ?? 0) === 1,
      updatedAt: String(row.updated_at),
    };
  } catch {
    return null;
  }
}

export function saveCompactionCheckpoint(db: DatabaseSync, cp: CompactionCheckpoint): void {
  db.prepare(`
    INSERT INTO chat_compaction_checkpoints
      (chat_key, agent_id, last_message_id, summary, tokens_before, tokens_after, failed_attempts, paused, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_key) DO UPDATE SET
      last_message_id = excluded.last_message_id,
      summary = excluded.summary,
      tokens_before = excluded.tokens_before,
      tokens_after = excluded.tokens_after,
      failed_attempts = excluded.failed_attempts,
      paused = excluded.paused,
      updated_at = excluded.updated_at
  `).run(
    cp.chatKey,
    cp.agentId,
    cp.lastMessageId,
    cp.summary,
    cp.tokensBefore,
    cp.tokensAfter,
    cp.failedAttempts,
    cp.paused ? 1 : 0,
    cp.updatedAt,
  );
}

/**
 * Deterministic fallback summary when no LLM summarizer is available or LLM returns empty text.
 */
export function buildDeterministicSummary(messages: CompactionMessage[], previousSummary?: string | null): string {
  const lines: string[] = [];
  if (previousSummary?.trim()) lines.push(previousSummary.trim().slice(0, 600));
  for (const m of messages) {
    const clean = m.content.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const roleLabel = m.role === 'user' ? 'Użytkownik' : m.role === 'assistant' ? 'Asystent' : 'System';
    lines.push(`- ${roleLabel}: ${clean.slice(0, 140)}${clean.length > 140 ? '…' : ''}`);
  }
  return lines.slice(-14).join('\n').slice(0, 1600);
}

export function buildCompactedPromptMessages(
  messages: CompactionMessage[],
  checkpoint: CompactionCheckpoint | null,
): CompactionMessage[] {
  if (!checkpoint || !checkpoint.summary.trim()) return messages;
  const sys = messages.filter((m) => m.role === 'system');
  const nonSys = messages.filter((m) => m.role !== 'system');
  const idx = nonSys.findIndex((m) => m.id && m.id === checkpoint.lastMessageId);
  const tail = idx >= 0 ? nonSys.slice(idx + 1) : nonSys;
  const summaryMsg: CompactionMessage = {
    role: 'system',
    content: `[Podsumowanie wcześniejszej rozmowy]\n${checkpoint.summary}`,
  };
  return [...sys, summaryMsg, ...tail];
}

export async function compactMessagesContext(opts: {
  db: DatabaseSync;
  chatKey: string;
  agentId: string;
  messages: CompactionMessage[];
  keepRecent?: number;
  force?: boolean;
  summarizer?: (older: CompactionMessage[], previousSummary: string | null) => Promise<string>;
}): Promise<CompactionResult> {
  const keepRecent = Math.min(8, Math.max(4, opts.keepRecent ?? 6));
  const prev = getCompactionCheckpoint(opts.db, opts.chatKey);
  const nonSys = opts.messages.filter((m) => m.role !== 'system');
  const tokensBefore = estimateMessagesTokens(nonSys);

  if (prev?.paused && !opts.force) {
    return {
      ok: true,
      compacted: false,
      checkpoint: prev,
      tokensBefore,
      tokensAfter: tokensBefore,
      savedTokens: 0,
      reductionPct: 0,
      paused: true,
      warning: LOOP_GUARD_WARNING,
      reason: 'paused_by_loop_guard',
    };
  }

  if (nonSys.length <= keepRecent) {
    return {
      ok: true,
      compacted: false,
      checkpoint: prev,
      tokensBefore,
      tokensAfter: tokensBefore,
      savedTokens: 0,
      reductionPct: 0,
      paused: Boolean(prev?.paused),
      warning: prev?.paused ? LOOP_GUARD_WARNING : null,
      reason: 'not_enough_messages',
    };
  }

  const older = nonSys.slice(0, nonSys.length - keepRecent);
  const recent = nonSys.slice(nonSys.length - keepRecent);
  const lastOlder = older[older.length - 1];
  const lastMessageId = lastOlder?.id ?? `cp-${older.length}`;

  let summary = '';
  if (opts.summarizer) {
    try {
      summary = (await opts.summarizer(older, prev?.summary ?? null)).trim();
    } catch {
      summary = '';
    }
  }
  if (!summary) {
    summary = buildDeterministicSummary(older, prev?.summary ?? null);
  }

  const tokensAfter = estimateMessagesTokens([
    { role: 'system', content: `[Podsumowanie wcześniejszej rozmowy]\n${summary}` },
    ...recent,
  ]);
  const savedTokens = Math.max(0, tokensBefore - tokensAfter);
  const reductionPct = tokensBefore > 0 ? Math.round(((tokensBefore - tokensAfter) / tokensBefore) * 100) : 0;

  const isLowReduction = reductionPct < 15;
  const failedAttempts = isLowReduction ? (prev?.failedAttempts ?? 0) + 1 : 0;
  const paused = failedAttempts >= 2;

  const checkpoint: CompactionCheckpoint = {
    chatKey: opts.chatKey,
    agentId: opts.agentId,
    lastMessageId,
    summary,
    tokensBefore,
    tokensAfter,
    failedAttempts,
    paused,
    updatedAt: new Date().toISOString(),
  };
  saveCompactionCheckpoint(opts.db, checkpoint);

  return {
    ok: true,
    compacted: true,
    checkpoint,
    tokensBefore,
    tokensAfter,
    savedTokens,
    reductionPct,
    paused,
    warning: paused ? LOOP_GUARD_WARNING : null,
  };
}
