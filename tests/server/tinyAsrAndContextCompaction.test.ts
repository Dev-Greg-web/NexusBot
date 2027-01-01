import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  buildCompactedPromptMessages,
  compactMessagesContext,
  estimateMessagesTokens,
  estimateTokens,
  LOOP_GUARD_WARNING,
  resolveContextWindow,
  type CompactionMessage,
} from '../../modules/chat/contextCompaction.ts';
import { getTinyAsrManifest, resolveEffectiveSttEngine } from '../../modules/nexus-live/tinyAsrStt.ts';
import { runMigrations } from '../../shared/database/db/migrations.ts';

function makeDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  return db;
}

describe('TinyASR manifest and dual-engine resolution', () => {
  it('loads Apache 2.0 manifest with pl-cs-sk and en packs', () => {
    const manifest = getTinyAsrManifest();
    expect(manifest.engine).toBe('tinyasr');
    expect(manifest.license).toBe('Apache-2.0');
    const ids = manifest.packs.map((p) => p.id);
    expect(ids).toContain('pl-cs-sk');
    expect(manifest.packs.some((p) => p.id === 'en-ru-uk' && p.languages.includes('en'))).toBe(true);
  });

  it('allows whisper locally and forces tinyasr fallback in cloud mode', () => {
    expect(resolveEffectiveSttEngine('whisper', false)).toEqual({
      effective: 'whisper',
      forcedFallback: false,
      reason: null,
    });
    const cloud = resolveEffectiveSttEngine('whisper', true);
    expect(cloud.effective).toBe('tinyasr');
    expect(cloud.forcedFallback).toBe(true);
    expect(cloud.reason).toBeTruthy();
  });
});

describe('context compaction engine & loop guard', () => {
  it('estimates tokens deterministically and respects Groq/Ollama limits', () => {
    expect(estimateTokens('hello world')).toBeGreaterThan(0);
    expect(estimateMessagesTokens([{ role: 'user', content: 'abc' }])).toBeGreaterThan(4);
    expect(resolveContextWindow('groq/openai/gpt-oss-120b', null)).toBe(6_500);
    expect(resolveContextWindow('ollama/qwen3:4b', null)).toBe(8_192);
    expect(resolveContextWindow('gemini-4-hydrogen', 10_000)).toBe(10_000);
  });

  it('keeps last 6 messages untouched and injects summary into prompt', async () => {
    const db = makeDb();
    const messages: CompactionMessage[] = Array.from({ length: 10 }, (_, i) => ({
      id: `m-${i + 1}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Wiadomość nr ${i + 1} ` + 'szczegółowy kontekst testowy '.repeat(12),
    }));

    const res = await compactMessagesContext({
      db,
      chatKey: 'bot::thread-1',
      agentId: 'bot',
      messages,
      keepRecent: 6,
      summarizer: async () => '- Decyzja: używamy TinyASR Apache 2.0.\n- Plik: modules/chat/contextCompaction.ts',
    });

    expect(res.compacted).toBe(true);
    expect(res.reductionPct).toBeGreaterThanOrEqual(15);
    expect(res.checkpoint?.lastMessageId).toBe('m-4');
    expect(res.paused).toBe(false);

    const promptMsgs = buildCompactedPromptMessages(messages, res.checkpoint);
    expect(promptMsgs[0].role).toBe('system');
    expect(promptMsgs[0].content).toContain('[Podsumowanie wcześniejszej rozmowy]');
    expect(promptMsgs.slice(1).map((m) => m.id)).toEqual(['m-5', 'm-6', 'm-7', 'm-8', 'm-9', 'm-10']);
    db.close();
  });

  it('pauses auto-compaction after 2 consecutive low-reduction (<15%) attempts', async () => {
    const db = makeDb();
    const messages: CompactionMessage[] = Array.from({ length: 8 }, (_, i) => ({
      id: `s-${i + 1}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Krótka wiadomość ${i + 1}.`,
    }));
    const bloatedSummary = 'B'.repeat(4000);

    const first = await compactMessagesContext({
      db,
      chatKey: 'bot::loop',
      agentId: 'bot',
      messages,
      keepRecent: 6,
      summarizer: async () => bloatedSummary,
    });
    expect(first.paused).toBe(false);
    expect(first.checkpoint?.failedAttempts).toBe(1);

    const second = await compactMessagesContext({
      db,
      chatKey: 'bot::loop',
      agentId: 'bot',
      messages,
      keepRecent: 6,
      summarizer: async () => bloatedSummary,
    });
    expect(second.paused).toBe(true);
    expect(second.warning).toBe(LOOP_GUARD_WARNING);

    const thirdAuto = await compactMessagesContext({
      db,
      chatKey: 'bot::loop',
      agentId: 'bot',
      messages,
      keepRecent: 6,
      force: false,
    });
    expect(thirdAuto.compacted).toBe(false);
    expect(thirdAuto.paused).toBe(true);
    expect(thirdAuto.reason).toBe('paused_by_loop_guard');
    db.close();
  });
});
