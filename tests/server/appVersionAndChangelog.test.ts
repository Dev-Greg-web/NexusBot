import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAppMetaPayload, getAppVersion, parseChangelog } from '../../apps/backend/routes/appMetaRoutes.ts';

const require = createRequire(import.meta.url);
const { normalizeReleaseNotes } = require('../../apps/desktop/autoUpdater.cjs') as {
  normalizeReleaseNotes: (raw: unknown) => string | null;
};

describe('app version and CHANGELOG parsing', () => {
  it('reads version from package.json', () => {
    const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string };
    expect(getAppVersion()).toBe(pkg.version.replace(/^v/i, ''));
  });

  it('parses CHANGELOG.md sections into structured entries', () => {
    const payload = buildAppMetaPayload();
    expect(payload.entries.length).toBeGreaterThanOrEqual(3);
    expect(payload.entries.map((e) => e.version)).toContain('1.1.0');
    expect(payload.entries.map((e) => e.version)).toContain('1.0.3');
    expect(payload.entries.map((e) => e.version)).toContain('1.0.0');
    expect(payload.latestReleaseNotes).toBeTruthy();
  });

  it('handles custom markdown headings cleanly', () => {
    const parsed = parseChangelog('# Notes\n\n## v2.0.0 — 2027-02-01\n- Added feature X\n\n## v1.9.0\n- Fixed Y\n');
    expect(parsed).toEqual([
      { version: '2.0.0', title: 'v2.0.0', date: '2027-02-01', body: '- Added feature X' },
      { version: '1.9.0', title: 'v1.9.0', date: null, body: '- Fixed Y' },
    ]);
  });

  it('normalizes electron-updater HTML and array releaseNotes', () => {
    expect(normalizeReleaseNotes('<h3>Nowości</h3><ul><li>Test <strong>OK</strong></li></ul>')).toBe(
      '### Nowości\n- Test **OK**',
    );
    expect(normalizeReleaseNotes([{ version: '1.2.0', note: '<p>Bugfix</p>' }])).toBe(
      '## v1.2.0\nBugfix',
    );
    expect(normalizeReleaseNotes(null)).toBeNull();
  });
});
