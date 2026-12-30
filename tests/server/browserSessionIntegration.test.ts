import { describe, expect, it, vi, afterEach } from 'vitest';
import { chromeAuthBarrier, detectLiveAuthBarrier } from '../../modules/browser/chromeAuthBarrier.ts';
import { chromeSessionManager } from '../../modules/browser/chromeSessionManager.ts';
import { executeNotebookLmTool } from '../../modules/integrations/notebooklm/notebooklmService.ts';
import { executeGeminiTool } from '../../modules/integrations/gemini/geminiService.ts';
import { executeBrowserTool } from '../../modules/browser/browserService.ts';

describe('Stage 2: Browser, NotebookLM, Gemini & Auth Barrier Integration', () => {
  afterEach(() => {
    chromeAuthBarrier.clearAwaiting('task-nlm');
    chromeAuthBarrier.clearAwaiting('task-gem');
    vi.restoreAllMocks();
  });

  it('detects Google login, MFA, and CAPTCHA barriers on live URL/DOM', () => {
    expect(detectLiveAuthBarrier('https://accounts.google.com/v3/signin/identifier', 'Sign in', '').kind).toBe('login_required');
    expect(detectLiveAuthBarrier('https://accounts.google.com/v3/signin/challenge/totp', '2-Step Verification', 'Enter the code').kind).toBe('mfa_required');
    expect(detectLiveAuthBarrier('https://example.com/app', 'Just a moment...', 'Verify you are human (Turnstile)').kind).toBe('captcha_required');
    expect(detectLiveAuthBarrier('https://notebooklm.google.com/notebook/123', 'My Notebook', 'Source summary content').blocked).toBe(false);
  });

  it('routes notebooklm_open through ChromeSessionManager and pauses on login redirect', async () => {
    vi.spyOn(chromeSessionManager, 'openOrFocusUrl').mockResolvedValue({
      target: { id: 't-nlm-1', type: 'page', title: 'Sign in', url: 'https://accounts.google.com/' },
      reused: false,
    });
    vi.spyOn(chromeSessionManager.cdp, 'evaluate').mockResolvedValue({
      url: 'https://accounts.google.com/v3/signin/identifier',
      title: 'Sign in - Google Accounts',
      text: 'Use your Google Account',
    });

    const res = await executeNotebookLmTool(
      'notebooklm_open',
      { notebookUrl: 'https://notebooklm.google.com/' },
      { approvedDirs: [], taskId: 'task-nlm' },
    );

    expect(res.ok).toBe(true);
    expect(res.verified).toBe(false);
    expect(res.text).toContain('AWAITING_HUMAN_AUTH: login_required');
    expect(chromeAuthBarrier.getAwaiting('task-nlm')?.kind).toBe('login_required');
  });

  it('routes gemini_open_web through ChromeSessionManager and verifies signed-in page', async () => {
    vi.spyOn(chromeSessionManager, 'openOrFocusUrl').mockResolvedValue({
      target: { id: 't-gem-1', type: 'page', title: 'Gemini', url: 'https://gemini.google.com/app' },
      reused: true,
    });
    vi.spyOn(chromeSessionManager.cdp, 'evaluate').mockResolvedValue({
      url: 'https://gemini.google.com/app',
      title: 'Google Gemini',
      text: 'Hello, how can I help you today?',
    });

    const res = await executeGeminiTool(
      'gemini_open_web',
      { url: 'https://gemini.google.com/app' },
      { approvedDirs: [], taskId: 'task-gem' },
    );

    expect(res.ok).toBe(true);
    expect(res.verified).toBe(true);
    expect(res.text).toContain('Focused existing Google Gemini tab');
  });

  it('keeps browser_open_url backward-compatible with mocked fetcher', async () => {
    const fakeFetcher = vi.fn(async () => new Response('<html><title>Docs</title><body>Hello world from public docs page.</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const res = await executeBrowserTool('browser_open_url', { url: 'https://93.184.216.34/' }, { fetcher: fakeFetcher });
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Hello world from public docs page.');
  });
});
