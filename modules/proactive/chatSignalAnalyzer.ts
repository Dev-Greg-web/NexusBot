import type { DatabaseSync } from 'node:sqlite';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { ProactivePulseRepository, type ProactiveSignalRecord } from './proactivePulseRepo.ts';

export interface ExtractedSignalCandidate {
  kind: string;
  summary: string;
  evidence: string[];
  confidence: number;
}

export type LlmSignalExtractor = (
  agentName: string,
  messages: Array<{ seq: number; role: string; content: string }>,
) => Promise<ExtractedSignalCandidate[]>;

function defaultHeuristicExtractor(
  _agentName: string,
  messages: Array<{ seq: number; role: string; content: string }>,
): Promise<ExtractedSignalCandidate[]> {
  const userMsgs = messages.filter((m) => m.role === 'user');
  const errorHits = userMsgs.filter((m) => /\b(error|błąd|fail|problem|crash|again|znowu)\b/i.test(m.content));
  if (errorHits.length >= 2) {
    return Promise.resolve([{
      kind: 'recurring_pain',
      summary: `Repeated issue reported (${errorHits.length} messages).`,
      evidence: errorHits.map((m) => m.content.slice(0, 120)),
      confidence: 0.85,
    }]);
  }
  return Promise.resolve([]);
}

export async function runChatSignalAnalyzer(opts: {
  db: DatabaseSync;
  ignoreMinMessages?: boolean;
  llmExtractFn?: LlmSignalExtractor;
}): Promise<{ analyzedAgents: number; createdSignals: ProactiveSignalRecord[] }> {
  const pulseRepo = new ProactivePulseRepository(opts.db);
  const agents = new SqliteAgentRepository(opts.db).list().filter((a) => a.proactive !== false);
  const extractor = opts.llmExtractFn ?? defaultHeuristicExtractor;
  const createdSignals: ProactiveSignalRecord[] = [];
  let analyzedAgents = 0;

  for (const agent of agents) {
    const cursor = pulseRepo.getCursor(agent.id);
    const rows = opts.db.prepare(`
      SELECT seq, role, content FROM chat_messages
      WHERE agent_id = ? AND seq > ? AND error = 0
      ORDER BY seq ASC LIMIT 40
    `).all(agent.id, cursor) as unknown as Array<{ seq: number; role: string; content: string }>;

    if (rows.length === 0) continue;
    const userCount = rows.filter((r) => r.role === 'user').length;
    if (!opts.ignoreMinMessages && userCount < 3) continue;

    analyzedAgents += 1;
    let candidates: ExtractedSignalCandidate[] = [];
    try {
      candidates = await extractor(agent.name, rows);
    } catch {
      candidates = [];
    }

    for (const c of candidates) {
      if (!c.summary?.trim()) continue;
      const sig = pulseRepo.createSignal({
        sourceAgentId: agent.id,
        sourceType: 'chat',
        kind: c.kind || 'recurring_pain',
        summary: c.summary.trim(),
        evidence: Array.isArray(c.evidence) ? c.evidence : [],
        confidence: Math.max(0, Math.min(1, Number(c.confidence ?? 0.5))),
      });
      createdSignals.push(sig);
    }

    const maxSeq = rows[rows.length - 1].seq;
    pulseRepo.setCursor(agent.id, maxSeq);
  }

  return { analyzedAgents, createdSignals };
}
