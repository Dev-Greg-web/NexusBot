import { describe, expect, it } from 'vitest';
import { buildGeminiThinkingConfig, resolveProviderEffort } from '../../shared/providers/effortMapping.ts';

describe('resolveProviderEffort', () => {
  it('defaults gemini-3.8-flash to low and gemini-3.5-flash-lite to minimal thinkingLevel', () => {
    const g38 = resolveProviderEffort('gemini', 'gemini-3.8-flash');
    expect(g38).toMatchObject({
      supported: true,
      effectiveEffort: 'low',
      mode: 'thinkingLevel',
      geminiThinkingLevel: 'low',
    });
    expect(buildGeminiThinkingConfig(g38, 4096, false)).toEqual({
      thinkingLevel: 'low',
      includeThoughts: true,
    });

    const g35Lite = resolveProviderEffort('gemini', 'gemini-3.5-flash-lite');
    expect(g35Lite).toMatchObject({
      supported: true,
      effectiveEffort: 'low',
      mode: 'thinkingLevel',
      geminiThinkingLevel: 'minimal',
    });
    expect(buildGeminiThinkingConfig(g35Lite, 4096, false)).toEqual({
      thinkingLevel: 'minimal',
      includeThoughts: true,
    });
  });

  it('maps low/medium/high to Gemini thinkingBudget only on supported models', () => {
    expect(resolveProviderEffort('gemini', 'gemini-2.5-pro', 'low')).toEqual({
      supported: true,
      effectiveEffort: 'low',
      mode: 'thinkingConfig',
      geminiThinkingBudget: 1024,
    });
    expect(resolveProviderEffort('gemini', 'gemini-2.5-flash', 'medium').geminiThinkingBudget).toBe(4096);
    expect(resolveProviderEffort('gemini', 'gemini-2.5-pro', 'high').geminiThinkingBudget).toBe(8192);
    expect(resolveProviderEffort('gemini', 'gemini-1.5-flash', 'high')).toEqual({
      supported: false,
      effectiveEffort: 'auto',
      mode: 'unsupported',
    });
  });

  it('maps effort to OpenRouter reasoning only on reasoning-capable models', () => {
    expect(resolveProviderEffort('openrouter', 'deepseek/deepseek-r1:free', 'high')).toEqual({
      supported: true,
      effectiveEffort: 'high',
      mode: 'reasoning',
    });
    expect(resolveProviderEffort('openrouter', 'meta-llama/llama-3.3-70b-instruct:free', 'high')).toEqual({
      supported: false,
      effectiveEffort: 'auto',
      mode: 'unsupported',
    });
  });

  it('detects AntiGravity variant IDs vs unsupported param', () => {
    expect(resolveProviderEffort('antigravity', 'claude-sonnet-4-high', 'low')).toEqual({
      supported: true,
      effectiveEffort: 'high',
      mode: 'variant-id',
    });
    expect(resolveProviderEffort('antigravity', 'agy-default', 'high')).toEqual({
      supported: false,
      effectiveEffort: 'auto',
      mode: 'unsupported',
    });
  });
});
