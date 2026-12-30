import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowMatches } from '../../shared/desktop-control/desktopControlAuth.ts';
import { executeLocalFsTool } from '../../modules/computer-use/localFileService.ts';

describe('focusGuard & local FS hardening', () => {
  it('rejects different hwnd on same chrome.exe PID', () => {
    const ok = windowMatches(
      { id: '0x111', pid: 4242, title: 'Docs - Google Chrome' },
      'Bank - Google Chrome',
      '0x222',
      4242,
    );
    expect(ok).toBe(false);
  });

  it('preserves literal $& and $1 in fs_edit_file replacement', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-fs-edit-'));
    try {
      const file = path.join(dir, 'sample.txt');
      writeFileSync(file, 'PRICE_TOKEN here', 'utf8');
      const res = executeLocalFsTool(
        'fs_edit_file',
        { path: file, target: 'PRICE_TOKEN', replacement: '$&$1$$100' },
        [dir],
      );
      expect(res.ok).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe('$&$1$$100 here');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('blocks fs_delete on an approved root directory', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-fs-del-'));
    try {
      const res = executeLocalFsTool('fs_delete', { path: dir, recursive: true }, [dir]);
      expect(res.ok).toBe(false);
      expect(res.status).toBe('blocked');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
