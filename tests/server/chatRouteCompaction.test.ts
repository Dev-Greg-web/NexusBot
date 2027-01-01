import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { CHAT_COMPACTION_MIGRATION } from '../../shared/database/db/migrationCompaction.ts';
import {
  getCompactionCheckpoint,
  saveCompactionCheckpoint,
  updateCompactionSettings,
} from '../../modules/chat/contextCompaction.ts';
import {
  maybeAutoCompactForChat,
  type ChatCompactionEventPayload,
} from '../../apps/backend/routes/chatRouteCompaction.ts';
import { getTinyAsrManifest } from '../../modules/nexus-live/tinyAsrStt.ts';

function createTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(CHAT_COMPACTION_MIGRATION.sql);
  return db;
}

function makeLongThread(count: number) {
  const msgs: Array<{ id?: string; role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: 'Jesteś asystentem NEXUS.' },
  ];
  for (let i = 1; i <= count; i++) {
    msgs.push({
      id: `m-${i}`,
      role: i % 2 === 1 ? 'user' : 'assistant',
      content: `Wiadomość numer ${i}. ` + 'Długi kontekst testowy o architekturze projektu NEXUS i decyzjach technicznych. '.repeat(12),
    });
  }
  return msgs;
}

describe('chatRouteCompaction integration', () => {
  it('auto-compacts over-threshold thread, emits SSE event, and sends shortened prompt', async () => {
    const db = createTestDb();
    updateCompactionSettings(db, {
      autoCompactEnabled: true,
      autoCompactThresholdPct: 65,
      hardTokenLimit: 4096,
    });

    const messages = makeLongThread(14);
    const events: ChatCompactionEventPayload[] = [];
    let summarizerCalls = 0;

    const result = await maybeAutoCompactForChat({
      db,
      chatKey: 'bot-1::groq/gpt-oss-120b',
      agentId: 'bot-1',
      modelId: 'groq/gpt-oss-120b',
      messages: messages as never,
      keepRecent: 4,
      emitCompaction: (ev) => events.push(ev),
      summarizer: async () => {
        summarizerCalls++;
        return '- Ustalono architekturę NEXUS.\n- Otwarte: testy E2E.';
      },
    });

    expect(summarizerCalls).toBe(1);
    expect(result.compactionResult?.compacted).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('compaction');
    expect(events[0].savedTokens).toBeGreaterThan(0);

    // Model receives: [system] + [Podsumowanie] + [last 4 messages]
    expect(result.messages.length).toBe(6);
    expect(result.messages[0].role).toBe('system');
    expect(result.messages[1].role).toBe('system');
    expect(result.messages[1].content).toContain('[Podsumowanie wcześniejszej rozmowy]');
    expect(result.messages[1].content).toContain('Ustalono architekturę NEXUS.');
    expect(result.messages[5].content).toContain('Wiadomość numer 14.');

    const saved = getCompactionCheckpoint(db, 'bot-1::groq/gpt-oss-120b');
    expect(saved?.lastMessageId).toBe('m-10');
    db.close();
  });

  it('skips auto-compaction when thread is below threshold', async () => {
    const db = createTestDb();
    updateCompactionSettings(db, {
      autoCompactEnabled: true,
      autoCompactThresholdPct: 75,
    });

    const events: ChatCompactionEventPayload[] = [];
    const result = await maybeAutoCompactForChat({
      db,
      chatKey: 'bot-1::gemini',
      agentId: 'bot-1',
      modelId: 'gemini-4-hydrogen',
      messages: [
        { role: 'system', content: 'Sys' },
        { role: 'user', content: 'Cześć' },
      ],
      emitCompaction: (ev) => events.push(ev),
    });

    expect(result.compactionResult).toBeNull();
    expect(events).toHaveLength(0);
    expect(result.messages).toHaveLength(2);
    db.close();
  });

  it('respects paused loop-guard flag while still applying existing checkpoint summary', async () => {
    const db = createTestDb();
    updateCompactionSettings(db, {
      autoCompactEnabled: true,
      autoCompactThresholdPct: 50,
      hardTokenLimit: 2048,
    });
    saveCompactionCheckpoint(db, {
      chatKey: 'bot-1::paused',
      agentId: 'bot-1',
      lastMessageId: 'm-10',
      summary: '- Istniejące podsumowanie.',
      tokensBefore: 3000,
      tokensAfter: 2900,
      failedAttempts: 2,
      paused: true,
      updatedAt: new Date().toISOString(),
    });

    let summarizerCalls = 0;
    const result = await maybeAutoCompactForChat({
      db,
      chatKey: 'bot-1::paused',
      agentId: 'bot-1',
      modelId: 'groq/gpt-oss-120b',
      messages: makeLongThread(14) as never,
      summarizer: async () => {
        summarizerCalls++;
        return 'nie powinno się wykonać';
      },
    });

    expect(summarizerCalls).toBe(0);
    expect(result.compactionResult).toBeNull();
    expect(result.messages.some((m) => m.content.includes('Istniejące podsumowanie.'))).toBe(true);
    db.close();
  });

  it('tinyasr manifest points to real Apache-2.0 wasm and .tzf.gz packs', () => {
    const manifest = getTinyAsrManifest();
    expect(manifest.license).toBe('Apache-2.0');
    expect(manifest.wasmUrl).toMatch(/tinyasr\.wasm$/);
    expect(manifest.vadUrl).toMatch(/silero_vad\.onnx\.gz$/);
    expect(manifest.packs.some((p) => p.id === 'pl-cs-sk' && p.url.endsWith('pl-cs-sk.tzf.gz'))).toBe(true);
    expect(manifest.packs.some((p) => p.languages.includes('en') && p.url.endsWith('en-ru-uk.tzf.gz'))).toBe(true);
  });
});
