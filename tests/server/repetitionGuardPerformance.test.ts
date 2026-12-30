import { describe, expect, it } from 'vitest';
import { checkRepetitionGuard } from '../../shared/providers/repetitionGuard.ts';

describe('repetitionGuard performance & accuracy', () => {
  it('handles 15,000 chars without newlines in under 15ms', () => {
    const payload = JSON.stringify({ tool: 'presentation_create', data: 'a'.repeat(14_950) });
    const start = performance.now();
    const res = checkRepetitionGuard(payload, { checkLength: false });
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(15);
    expect(res.hit).toBe(true);
    expect(res.reason).toBe('loop');
  });

  it('detects 4x repeated phrase without catastrophic backtracking', () => {
    const phrase = 'To jest testowa fraza powtórzona ';
    const res = checkRepetitionGuard(phrase.repeat(4));
    expect(res.hit).toBe(true);
    expect(res.reason).toBe('loop');
  });

  it('does not flag unique long text', () => {
    let text = '';
    for (let i = 0; i < 150; i++) text += `UniqueSegment_${i}_xyz `;
    const start = performance.now();
    const res = checkRepetitionGuard(text, { checkLength: false });
    expect(performance.now() - start).toBeLessThan(15);
    expect(res.hit).toBe(false);
  });
});
