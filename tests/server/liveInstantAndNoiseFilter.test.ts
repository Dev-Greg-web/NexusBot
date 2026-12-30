import { describe, expect, it } from 'vitest';
import { parseDeterministicUrlIntent } from '../../modules/nexus-live/liveInstantActions.ts';
import { filterSttNoise } from '../../modules/nexus-live/sttNoiseFilter.ts';
import {
  diversifyModelsByFamily,
  isLiveModelInCooldown,
  markLiveModelCooldown,
} from '../../modules/nexus-live/liveBrainCooldown.ts';

describe('NEXUS LIVE hotfixes — URL intent, Whisper noise filter, 429 family diversity', () => {
  it('recognizes natural Polish URL commands and strips Whisper trailing punctuation', () => {
    expect(parseDeterministicUrlIntent('Wejdź na stronę chess.com.')).toEqual({
      url: 'https://chess.com',
      displayName: 'chess.com',
    });
    expect(parseDeterministicUrlIntent('otwórz stronę youtube.com!')).toEqual({
      url: 'https://youtube.com',
      displayName: 'youtube.com',
    });
    expect(parseDeterministicUrlIntent('odpal github.com?')).toEqual({
      url: 'https://github.com',
      displayName: 'github.com',
    });
    expect(parseDeterministicUrlIntent('przejdź na gmail.com,')).toEqual({
      url: 'https://gmail.com',
      displayName: 'gmail.com',
    });
    expect(parseDeterministicUrlIntent('chess.com.')).toEqual({
      url: 'https://chess.com',
      displayName: 'chess.com',
    });
    expect(parseDeterministicUrlIntent('wejdź na notebooklm')).toEqual({
      url: 'https://notebooklm.google.com',
      displayName: 'notebooklm.google.com',
    });
    expect(parseDeterministicUrlIntent('wejdź na google flow')).toEqual({
      url: 'https://labs.google/fx/tools/flow',
      displayName: 'Google Flow',
    });
    expect(parseDeterministicUrlIntent('jaka jest dzisiaj pogoda?')).toBeNull();
  });

  it('filters Polish Whisper hallucinations while preserving stop and real commands', () => {
    for (const noise of ['wdech', 'wydech', 'Wdech.', 'cisza', 'muzyka', 'brawa', 'śmiech', 'kaszel', 'westchnienie', 'Dziękuję za obejrzenie.', 'Dzięki za uwagę!', 'Napisy stworzone przez', 'subskrybuj', '...', '']) {
      const res = filterSttNoise(noise, 0.2);
      expect(res.ignored, `Expected "${noise}" to be ignored`).toBe(true);
      expect(res.text).toBe('');
    }

    for (const valid of ['stop', 'stój', 'czekaj', 'przestań', 'anuluj', 'Wejdź na stronę chess.com']) {
      const res = filterSttNoise(valid, 0.2);
      expect(res.ignored, `Expected "${valid}" to pass`).toBe(false);
      expect(res.text).toBe(valid);
    }
  });

  it('diversifies OpenRouter :free candidates across model families and applies cooldown on 429', () => {
    const ids = [
      'google/gemma-4-27b-it:free',
      'google/gemma-4-12b-it:free',
      'google/gemma-3-4b-it:free',
      'meta-llama/llama-3.3-70b-instruct:free',
      'qwen/qwen3-32b:free',
      'mistralai/mistral-small:free',
    ];
    const diversified = diversifyModelsByFamily(ids, () => 0);
    // First 4 entries must all come from distinct families (not 3 google/gemma in a row!)
    const first4Prefixes = diversified.slice(0, 4).map((id) => id.split('/')[0]);
    expect(new Set(first4Prefixes).size).toBe(4);

    markLiveModelCooldown('openrouter', 'google/gemma-4-27b-it:free', 5_000);
    expect(isLiveModelInCooldown('openrouter', 'google/gemma-4-27b-it:free')).toBe(true);
    expect(isLiveModelInCooldown('openrouter', 'meta-llama/llama-3.3-70b-instruct:free')).toBe(false);
  });
});
