import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  formatNaturalHandoffSpoken,
  formatNaturalUrlSummary,
  sanitizeSpeechText,
} from '../../modules/nexus-live/speechTextSanitizer.ts';
import { DEFAULT_LIVE_CONFIG } from '../../modules/nexus-live/liveTypes.ts';
import {
  buildNaturalTaskAlert,
  isDuplicateSummary,
} from '../../modules/nexus-live/liveWsBridgeEngine.ts';
import { evaluateLiveModelAccess } from '../../modules/nexus-live/liveCostPolicy.ts';
import { parseDeterministicUrlIntent } from '../../modules/nexus-live/liveInstantActions.ts';
import { getVoiceSettings } from '../../modules/nexus-live/tinyAsrStt.ts';

function loadSkydiveStore() {
  const code = readFileSync(path.resolve(process.cwd(), 'apps/desktop/skydiveState.js'), 'utf8');
  const ctx: { window?: { nexusSkydiveState?: { createSkydiveStore: (opts?: { maxCards?: number }) => { applyEvent: (msg: unknown) => { cards: Array<{ role: string; text: string }>; activeHandoffTaskId: string | null } } } } } = {};
  ctx.window = {};
  vm.runInNewContext(code, ctx);
  return ctx.window.nexusSkydiveState!.createSkydiveStore({ maxCards: 6 });
}

describe('NEXUS Live speech quality, Edge Neural default & dedup', () => {
  it('defaults to Edge Neural TTS (pl-PL-ZofiaNeural), whisper locally, and tinyasr in cloud', () => {
    expect(DEFAULT_LIVE_CONFIG.ttsEngine).toBe('edge');
    expect(DEFAULT_LIVE_CONFIG.ttsVoice).toBe('pl-PL-ZofiaNeural');
    expect(DEFAULT_LIVE_CONFIG.sttEngine).toBe('whisper');
    const prevMode = process.env.NEXUS_RUNTIME_MODE;
    const prevSettings = process.env.NEXUS_VOICE_SETTINGS_PATH;
    try {
      process.env.NEXUS_VOICE_SETTINGS_PATH = path.resolve(process.cwd(), 'data', '__nonexistent_voice_settings__.json');
      delete process.env.NEXUS_RUNTIME_MODE;
      expect(getVoiceSettings().effectiveEngine).toBe('whisper');
      process.env.NEXUS_RUNTIME_MODE = 'cloud';
      expect(getVoiceSettings().effectiveEngine).toBe('tinyasr');
    } finally {
      if (prevMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
      else process.env.NEXUS_RUNTIME_MODE = prevMode;
      if (prevSettings === undefined) delete process.env.NEXUS_VOICE_SETTINGS_PATH;
      else process.env.NEXUS_VOICE_SETTINGS_PATH = prevSettings;
    }
  });

  it('allows Groq Free Tier in FREE_ONLY mode and recognizes Polish URL inflections', () => {
    const groqAccess = evaluateLiveModelAccess({
      config: DEFAULT_LIVE_CONFIG,
      modelId: 'openai/gpt-oss-120b',
      provider: 'groq',
      pricingInput: 0,
      pricingOutput: 0,
      isFree: true,
      currentSessionSpendUsd: 0,
    });
    expect(groqAccess.allowed).toBe(true);
    expect(parseDeterministicUrlIntent('otwórz notebooka LM')?.url).toBe('https://notebooklm.google.com');
    expect(parseDeterministicUrlIntent('otwórz youtuba')?.url).toBe('https://www.youtube.com');
    expect(parseDeterministicUrlIntent('otwórz czatgpt')?.url).toBe('https://chatgpt.com');
  });

  it('guards tinyasr SPEAKING mode against echo leak and formats Windows TTS badge', () => {
    const audioJs = readFileSync(path.resolve(process.cwd(), 'apps/desktop/liveAudioEngine.js'), 'utf8');
    const viewJs = readFileSync(path.resolve(process.cwd(), 'apps/desktop/liveViewHelpers.js'), 'utf8');
    expect(audioJs).toContain("if (st.mode === 'SPEAKING' && !vadSpeaking)");
    expect(audioJs).toContain('if (rawRms >= 0.022)');
    expect(audioJs).toContain('if (bargeFrames >= 3)');
    expect(audioJs).toContain('preRoll');
    expect(viewJs).toContain('Windows TTS');
  });

  it('sanitizes URLs, task IDs, UUIDs, Markdown, and robotic orchestrator prefixes', () => {
    const raw = '**Gotowe!** `Delegowano do Orchestratora: task-17988abc` # Otwarto stronę w sesji Chrome Nexus: https://notebooklm.google.com 123e4567-e89b-12d3-a456-426614174000';
    const clean = sanitizeSpeechText(raw);
    expect(clean).not.toMatch(/https?:\/\//i);
    expect(clean).not.toMatch(/task-17988abc/i);
    expect(clean).not.toMatch(/Delegowano do Orchestratora/i);
    expect(clean).not.toMatch(/123e4567-e89b/);
    expect(clean).not.toMatch(/[*`#]/);
    expect(clean).toContain('NotebookLM');
  });

  it('formats natural Polish replies for URLs, handoffs, and task alerts', () => {
    expect(formatNaturalUrlSummary('https://notebooklm.google.com')).toBe('NotebookLM');
    expect(formatNaturalHandoffSpoken('Otwórz notatnik Fizyka KL7')).toBe('Jasne, otwieram notatnik Fizyka KL7.');
    expect(formatNaturalHandoffSpoken('Uruchom NotebookLM')).toBe('Jasne, już otwieram NotebookLM.');
    expect(buildNaturalTaskAlert('completed', 'notatnik Fizyka KL7')).toBe('Gotowe, wszedłem do notatnika Fizyka KL7.');
    expect(buildNaturalTaskAlert('failed')).toBe('Nie udało się dokończyć zadania w tle.');
  });

  it('detects duplicate summaries between tool result and assistant reply', () => {
    expect(isDuplicateSummary('Otwieram NotebookLM.', 'Otwieram NotebookLM')).toBe(true);
    expect(isDuplicateSummary('Przeanalizowano stronę', 'Znalazłem trzy wyniki na temat fizyki.')).toBe(false);
  });

  it('skydiveState deduplicates repeated transcript cards and keeps taskId silent on handoff.created', () => {
    const store = loadSkydiveStore();
    store.applyEvent({ type: 'transcript', entry: { role: 'system', source: 'tool', text: 'Otwieram NotebookLM.' } });
    let st = store.applyEvent({ type: 'transcript', entry: { role: 'assistant', source: 'voice', text: 'Otwieram NotebookLM.' } });
    expect(st.cards).toHaveLength(1);

    st = store.applyEvent({ type: 'handoff.created', taskId: 'task-179889999', prompt: 'Otwórz Fizyka KL7' });
    expect(st.activeHandoffTaskId).toBe('task-179889999');
    expect(st.cards.some((c) => /Delegowano do Orchestratora|task-179889999/i.test(c.text))).toBe(false);
  });
});
