import { describe, expect, it } from 'vitest';
import { buildGeminiGuideEvent, emitGeminiGuide, getLatestGeminiGuide } from '../../modules/integrations/gemini/geminiGuideEmitter.ts';

describe('gemini_workflow_guide SSE guide events', () => {
  it('builds lightweight Polish guide events for steps 0 -> 1 -> 1b -> 2 -> 3 -> done + error without leaking prompts', () => {
    const auth = buildGeminiGuideEvent('gem-test-1', 'auth');
    expect(auth).toMatchObject({ type: 'gemini_workflow_guide', projectId: 'gem-test-1', step: 0, state: 'awaiting_user', actionLabel: 'Sprawdź i Start', actionType: 'resume_auth' });

    const s1 = buildGeminiGuideEvent('gem-test-1', 'step1_chat');
    expect(s1).toMatchObject({ step: 1, state: 'working' });
    expect(s1.startedAt).toBeTypeOf('number');

    const s1b = buildGeminiGuideEvent('gem-test-1', 'step1_pdf');
    expect(s1b).toMatchObject({ step: 1, state: 'working' });
    expect(s1b.instruction).toContain('Promptbook.md');

    const s2 = buildGeminiGuideEvent('gem-test-1', 'step2_lyria');
    expect(s2).toMatchObject({ step: 2, state: 'awaiting_user', actionLabel: 'Kopiuj prompt', actionType: 'copy_lyria_prompt', secondaryActionLabel: 'Otwórz NEXUS', secondaryActionType: 'open_nexus' });
    expect(JSON.stringify(s2)).not.toContain('musicPrompt');

    const s3Open = buildGeminiGuideEvent('gem-test-1', 'step3_opening');
    expect(s3Open).toMatchObject({ step: 3, state: 'working' });

    const s3Wait = buildGeminiGuideEvent('gem-test-1', 'step3_waiting_mp4');
    expect(s3Wait).toMatchObject({ step: 3, state: 'awaiting_user' });
    expect(s3Wait.instruction).toContain('.mp4');

    const done = buildGeminiGuideEvent('gem-test-1', 'done');
    expect(done).toMatchObject({ step: 4, state: 'done', actionLabel: 'Otwórz w NEXUS', actionType: 'open_nexus' });

    const err = buildGeminiGuideEvent('gem-test-1', 'error', { errorMessage: 'FFmpeg failed' });
    expect(err).toMatchObject({ state: 'error', instruction: 'FFmpeg failed' });

    emitGeminiGuide('gem-test-1', 'done');
    expect(getLatestGeminiGuide()?.state).toBe('done');
  });
});
