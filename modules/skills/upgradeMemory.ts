import type { DatabaseSync } from 'node:sqlite';
import { SqliteMemoryRepository } from '../memory/sqliteMemoryRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';

interface UpgradeStep {
  id: string;
  kind: 'tool_call' | 'tool_error';
  title: string;
  text: string;
  status: 'done' | 'error';
  timestamp: number;
}

interface ParsedPlan {
  add?: unknown;
  update?: unknown;
  summary?: unknown;
}

export interface UpgradeMemoryResult {
  added: string[];
  updated: Array<{ id: string; content: string }>;
  summary: string;
  totalChars: number;
  count: number;
}

function parseExtractionJson(raw: string): ParsedPlan | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as ParsedPlan;
  } catch {
    return null;
  }
}

export async function runUpgradeMemory(opts: {
  db: DatabaseSync;
  botId: string;
  botName: string;
  chatKey?: string;
  hint?: string;
  routeConfig: Omit<RouteRequest, 'messages'>;
  emitStep?: (step: UpgradeStep) => void;
  signal?: AbortSignal;
}): Promise<UpgradeMemoryResult> {
  const memoryRepo = new SqliteMemoryRepository(opts.db);
  const msgRepo = new SqliteMessageRepository(opts.db);
  const state = memoryRepo.getState();

  const currentChat = opts.botId && opts.botId !== 'unknown'
    ? msgRepo.listByAgent(opts.botId, 20, opts.chatKey)
    : [];
  const crossBot = msgRepo.listRecentAcrossAgents(36);
  const transcriptLines: string[] = [];
  for (const m of crossBot) {
    if (!m.content.trim() || m.content.trim().startsWith('/upgrade_memory')) continue;
    transcriptLines.push(`[${m.agentName} | ${m.role}] ${m.content.slice(0, 420)}`);
  }
  for (const m of currentChat) {
    if (!m.content.trim() || m.error || m.content.trim().startsWith('/upgrade_memory')) continue;
    const line = `[${opts.botName} | ${m.role}] ${m.content.slice(0, 420)}`;
    if (!transcriptLines.includes(line)) transcriptLines.push(line);
  }

  const existingList = state.entries.map((e) => `- (${e.id}) ${e.content}`).join('\n') || '(empty)';
  const hint = opts.hint?.trim() || '';

  opts.emitStep?.({
    id: `skill-mem-read-${Date.now()}`,
    kind: 'tool_call',
    title: '/upgrade_memory',
    text: `Analizuję ${transcriptLines.length} wiadomości i ${state.entries.length} obecnych wpisów wspólnej pamięci…`,
    status: 'done',
    timestamp: Date.now(),
  });

  const extractionMessages: RouteRequest['messages'] = [
    {
      role: 'system',
      content:
        'You are a memory curation engine for a multi-agent workspace. Extract ONLY durable, useful facts about the user (preferences, tech stack, working style, active projects, rules). Do NOT duplicate existing entries. Return STRICT JSON only with no extra text: {"add":["fact 1"],"update":[{"id":"mem-...","content":"refined fact"}],"summary":"short Polish summary"}. If nothing new should be saved, return {"add":[],"update":[],"summary":"Brak nowych trwałych faktów do dodania."}.',
    },
    {
      role: 'user',
      content: `CURRENT SHARED MEMORY:\n${existingList}\n\nUSER HINT:\n${hint || '(none)'}\n\nRECENT CONVERSATIONS:\n${transcriptLines.slice(-40).join('\n') || '(no recent messages)'}`,
    },
  ];

  let modelOut = '';
  let modelErr = false;
  try {
    await routeChatStream(
      { ...opts.routeConfig, messages: extractionMessages },
      (ev) => {
        if (ev.type === 'delta') modelOut = ev.replace ? ev.text : modelOut + ev.text;
        else if (ev.type === 'error') modelErr = true;
      },
      opts.signal,
    );
  } catch {
    modelErr = true;
  }

  const parsed = !modelErr ? parseExtractionJson(modelOut) : null;
  const existingNorm = new Set(state.entries.map((e) => e.content.trim().toLowerCase()));
  const existingIds = new Set(state.entries.map((e) => e.id));
  const added: string[] = [];
  const updated: Array<{ id: string; content: string }> = [];

  if (parsed) {
    if (Array.isArray(parsed.add)) {
      for (const raw of parsed.add) {
        if (typeof raw !== 'string') continue;
        const clean = raw.trim();
        if (!clean || existingNorm.has(clean.toLowerCase())) continue;
        try {
          memoryRepo.addEntry(clean, true, { sourceAgentId: opts.botId });
          existingNorm.add(clean.toLowerCase());
          added.push(clean);
        } catch {
          // Skip invalid or secret-containing entry without aborting the batch
        }
      }
    }
    if (Array.isArray(parsed.update)) {
      for (const item of parsed.update) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.id !== 'string' || typeof rec.content !== 'string') continue;
        const clean = rec.content.trim();
        if (!clean || !existingIds.has(rec.id)) continue;
        try {
          memoryRepo.updateEntry(rec.id, { content: clean, changedBy: opts.botId });
          updated.push({ id: rec.id, content: clean });
        } catch {
          // Skip invalid or secret-containing update
        }
      }
    }
  } else if (hint && !existingNorm.has(hint.toLowerCase())) {
    try {
      memoryRepo.addEntry(hint, true, { sourceAgentId: opts.botId });
      added.push(hint);
    } catch {
      // Ignore invalid hint
    }
  }

  const after = memoryRepo.getState();
  if (added.length > 0 || updated.length > 0) {
    try {
      emitTaskEvent({ type: 'memory.updated', totalChars: after.totalChars, count: after.entries.length });
    } catch {
      // Ignore event broadcast failure
    }
  }

  const lines = ['### Shared Agent Memory zaktualizowana'];
  if (added.length > 0) lines.push(`**Dodano (${added.length}):**\n${added.map((a) => `- ${a}`).join('\n')}`);
  if (updated.length > 0) lines.push(`**Zaktualizowano (${updated.length}):**\n${updated.map((u) => `- ${u.content}`).join('\n')}`);
  if (added.length === 0 && updated.length === 0) {
    lines.push(modelErr && !hint ? 'Nie udało się połączyć z aktywnym modelem do analizy historii. Dodaj wskazówkę po `/upgrade_memory ...` lub sprawdź klucz API.' : 'Nie wykryto nowych trwałych faktów — pamięć jest aktualna.');
  }
  lines.push(`**Łącznie w pamięci globalnej:** ${after.entries.length} wpisów (${after.totalChars} / ${after.maxChars} znaków).`);

  opts.emitStep?.({
    id: `skill-mem-done-${Date.now()}`,
    kind: modelErr && added.length === 0 ? 'tool_error' : 'tool_call',
    title: '/upgrade_memory',
    text: `Dodano: ${added.length}, zaktualizowano: ${updated.length}. Łącznie: ${after.entries.length} wpisów.`,
    status: modelErr && added.length === 0 ? 'error' : 'done',
    timestamp: Date.now(),
  });

  return {
    added,
    updated,
    summary: lines.join('\n\n'),
    totalChars: after.totalChars,
    count: after.entries.length,
  };
}
