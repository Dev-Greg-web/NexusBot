import { describe, expect, it } from 'vitest';
import { executeChromeSessionTool } from '../../modules/browser/chromeSessionTools.ts';
import { cdpBrowserAction } from '../../modules/nexus-live/cdpBrowserActions.ts';

describe('CDP SSRF guard', () => {
  it('blocks loopback and metadata URLs in browser_navigate', async () => {
    for (const url of ['http://127.0.0.1:8787/api/health', 'http://localhost:8787/', 'http://169.254.169.254/latest/meta-data/']) {
      const res = await executeChromeSessionTool('browser_navigate', { url }, { started: Date.now() });
      expect(res.ok).toBe(false);
      expect(res.status).toBe('blocked');
    }
  });

  it('blocks loopback and metadata URLs in cdpBrowserAction browser_open_url', async () => {
    for (const url of ['http://127.0.0.1:8787/', 'http://169.254.169.254/']) {
      const res = await cdpBrowserAction('browser_open_url', { url });
      expect(res.ok).toBe(false);
    }
  });
});
