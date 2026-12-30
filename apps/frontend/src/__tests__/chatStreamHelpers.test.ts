import { describe, expect, it } from 'vitest';
import { cloneBotAiConfig } from '../types/ai';
import { applyDeltaToMessage, applyErrorToMessage, shouldPlaySuccessChime } from '../utils/chatStreamHelpers';
import { isBackgroundComputerUseRequest } from '../utils/tasksApi';

describe('Wave 3 Frontend Helpers (AUDIT-003, AUDIT-016, AUDIT-017, AUDIT-021)', () => {
  it('AUDIT-003: replaces content on replace:true delta and preserves partial text on error', () => {
    const base = { id: 'm1', role: 'assistant' as const, content: 'Partial draft' };
    expect(applyDeltaToMessage(base, 'Recovered', true).content).toBe('Recovered');
    expect(applyDeltaToMessage(base, ' more', false).content).toBe('Partial draft more');
    const errored = applyErrorToMessage(base, 'Timeout');
    expect(errored.error).toBe(true);
    expect(errored.content).toContain('Partial draft');
    expect(errored.content).toContain('Timeout');
  });

  it('AUDIT-021: plays completion chime only when done received without interruption/error/abort', () => {
    expect(shouldPlaySuccessChime({ receivedDone: false, streamInterrupted: false, streamHadError: false, presCreateFailed: false, lastPresCreateError: '' }, false)).toBe(false);
    expect(shouldPlaySuccessChime({ receivedDone: true, streamInterrupted: true, streamHadError: false, presCreateFailed: false, lastPresCreateError: '' }, false)).toBe(false);
    expect(shouldPlaySuccessChime({ receivedDone: true, streamInterrupted: false, streamHadError: true, presCreateFailed: false, lastPresCreateError: '' }, false)).toBe(false);
    expect(shouldPlaySuccessChime({ receivedDone: true, streamInterrupted: false, streamHadError: false, presCreateFailed: false, lastPresCreateError: '' }, true)).toBe(false);
    expect(shouldPlaySuccessChime({ receivedDone: true, streamInterrupted: false, streamHadError: false, presCreateFailed: false, lastPresCreateError: '' }, false)).toBe(true);
  });

  it('AUDIT-017: cloneBotAiConfig preserves effort and allows maxTokens up to 65536', () => {
    const cloned = cloneBotAiConfig({ effort: 'high', params: { temperature: 0.4, maxTokens: 32768 } });
    expect(cloned.effort).toBe('high');
    expect(cloned.params.maxTokens).toBe(32768);
    expect(cloneBotAiConfig({ params: { temperature: 0.4, maxTokens: 999999 } }).params.maxTokens).toBe(65536);
  });

  it('AUDIT-016: detects @computerius and @computer-use while ignoring code blocks and quotes', () => {
    expect(isBackgroundComputerUseRequest('@computerius notebooklm summarize')).toBe(true);
    expect(isBackgroundComputerUseRequest('Please run @computer-use now')).toBe(true);
    expect(isBackgroundComputerUseRequest('`@computerius`')).toBe(false);
    expect(isBackgroundComputerUseRequest('"@computer-use test"')).toBe(false);
    expect(isBackgroundComputerUseRequest('```txt\n@computer-use\n```')).toBe(false);
    expect(isBackgroundComputerUseRequest('email@computer-use.example')).toBe(false);
  });
});
