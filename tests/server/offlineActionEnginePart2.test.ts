import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const writeClipMock = vi.fn(() => true);

vi.mock('../../modules/desktop/clipboardOfflineActions.ts', async () => {
  const actual = await vi.importActual<typeof import('../../modules/desktop/clipboardOfflineActions.ts')>(
    '../../modules/desktop/clipboardOfflineActions.ts',
  );
  return { ...actual, writeSystemClipboard: (t: string) => writeClipMock(t) };
});

import { parseBrowserOfflineIntent } from '../../modules/desktop/browserOfflineActions.ts';
import { transformClipboardText } from '../../modules/desktop/clipboardOfflineActions.ts';
import { executeFileOfflineAction, sortDownloadsByType } from '../../modules/desktop/fileOfflineActions.ts';
import { matchNexusOfflineCommand } from '../../modules/desktop/nexusOfflineActions.ts';
import { computeOfflineCommandCount, FIXED_OFFLINE_COMMAND_COUNT } from '../../modules/desktop/startupAppIndex.ts';
import {
  calculateOfflinePolish,
  convertUnitOffline,
  matchUtilityOfflineCommand,
} from '../../modules/desktop/utilityOfflineActions.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

describe('Offline-First Action Engine (Część 2)', () => {
  let tmpDir = '';
  const origMode = process.env.NEXUS_RUNTIME_MODE;

  beforeEach(() => {
    tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-part2-')));
    writeClipMock.mockClear();
    writeClipMock.mockReturnValue(true);
    killSwitch.release();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
    killSwitch.release();
  });

  it('sorts downloads without overwriting existing files and skips subfolders', () => {
    const dlDir = path.join(tmpDir, 'Downloads');
    fs.mkdirSync(dlDir, { recursive: true });
    fs.mkdirSync(path.join(dlDir, 'Obrazy'), { recursive: true });
    fs.mkdirSync(path.join(dlDir, 'KeepFolder'), { recursive: true });
    fs.writeFileSync(path.join(dlDir, 'Obrazy', 'pic.png'), 'old', 'utf8');
    fs.writeFileSync(path.join(dlDir, 'pic.png'), 'new', 'utf8');
    fs.writeFileSync(path.join(dlDir, 'raport.pdf'), 'pdf', 'utf8');
    fs.writeFileSync(path.join(dlDir, 'clip.mp4'), 'vid', 'utf8');
    fs.writeFileSync(path.join(dlDir, 'setup.exe'), 'exe', 'utf8');

    const res = sortDownloadsByType({ overrideApprovedDirs: [tmpDir], downloadsDirOverride: dlDir });
    expect(res.ok).toBe(true);
    expect(res.ok && res.reply).toContain('4');
    // Original file untouched, new file saved with suffix
    expect(fs.readFileSync(path.join(dlDir, 'Obrazy', 'pic.png'), 'utf8')).toBe('old');
    expect(fs.readFileSync(path.join(dlDir, 'Obrazy', 'pic_1.png'), 'utf8')).toBe('new');
    expect(fs.existsSync(path.join(dlDir, 'Dokumenty', 'raport.pdf'))).toBe(true);
    expect(fs.existsSync(path.join(dlDir, 'Wideo', 'clip.mp4'))).toBe(true);
    expect(fs.existsSync(path.join(dlDir, 'Instalatory', 'setup.exe'))).toBe(true);
    expect(fs.existsSync(path.join(dlDir, 'KeepFolder'))).toBe(true);
  });

  it('creates folder/file, computes folder_size, and requires confirmation to delete a folder', () => {
    const opts = { overrideApprovedDirs: [tmpDir] };
    expect(executeFileOfflineAction('create_folder', { folder: tmpDir, name: 'TestDir' }, opts).ok).toBe(true);
    const createdDir = path.join(tmpDir, 'TestDir');
    expect(fs.existsSync(createdDir)).toBe(true);

    expect(executeFileOfflineAction('create_file', { folder: createdDir, name: 'notatka.md' }, opts).ok).toBe(true);
    fs.writeFileSync(path.join(createdDir, 'notatka.md'), 'hello world', 'utf8');

    const sizeRes = executeFileOfflineAction('folder_size', { folder: createdDir }, opts);
    expect(sizeRes.ok).toBe(true);
    expect(sizeRes.ok && sizeRes.reply).toContain('B.');

    const delDir = executeFileOfflineAction('delete_to_trash', { targetPath: createdDir }, opts);
    expect(delDir).toMatchObject({ ok: false, errorCode: 'CONFIRMATION_REQUIRED', retriableByAi: false });
  });

  it('evaluates safe Polish calculator, unit converter, and clipboard-only password_gen', () => {
    expect(calculateOfflinePolish('15% z 240')).toBe(36);
    expect(calculateOfflinePolish('12 razy 7')).toBe(84);
    expect(calculateOfflinePolish('pierwiastek z 144')).toBe(12);
    expect(calculateOfflinePolish('2,5 plus 1,5')).toBe(4);
    expect(calculateOfflinePolish('process.exit(1)')).toBeNull();

    expect(convertUnitOffline('1024 MB na GB')).toBe('1 GB');
    expect(convertUnitOffline('0 °C na F')).toBe('32 °F');
    expect(convertUnitOffline('32 px na rem')).toBe('2 rem');

    const pwdRes = matchUtilityOfflineCommand('wygeneruj hasło');
    expect(pwdRes).toMatchObject({ ok: true, reply: 'Gotowe.' });
    expect(writeClipMock).toHaveBeenCalledOnce();
    const generated = writeClipMock.mock.calls[0]?.[0] as unknown as string;
    expect(typeof generated).toBe('string');
    expect(generated.length).toBe(20);
    // Ensure zero password leak in reply
    expect(pwdRes?.ok && pwdRes.reply.includes(generated)).toBe(false);
  });

  it('parses Chrome CDP commands, clipboard JSON/count, and NEXUS view navigation', () => {
    expect(parseBrowserOfflineIntent('Wyszukaj w Google TypeScript 6')).toEqual({ op: 'search_google', query: 'TypeScript 6' });
    expect(parseBrowserOfflineIntent('Przywróć zamkniętą kartę')).toEqual({ op: 'reopen_tab' });
    expect(parseBrowserOfflineIntent('Przewiń na sam dół')).toEqual({ op: 'scroll_bottom' });
    expect(parseBrowserOfflineIntent('Zapisz stronę jako PDF')).toEqual({ op: 'save_page_pdf' });
    expect(parseBrowserOfflineIntent('Przewiń do przodu')).toEqual({ op: 'media_seek_fwd' });

    expect(transformClipboardText('clip_count', 'hello world').ok).toBe(true);
    expect(transformClipboardText('clip_count', 'hello world').reply).toContain('11 znaków, 2 słów');

    const goodJson = transformClipboardText('clip_json_format', '{"a":1}');
    expect(goodJson.ok).toBe(true);
    expect((goodJson.ok && (goodJson.data as { text?: string })?.text) || '').toContain('\n');

    const badJson = transformClipboardText('clip_json_format', '{bad}');
    expect(badJson.ok).toBe(false);
    expect(!badJson.ok && badJson.reply).toContain('Błąd:');

    const nav = matchNexusOfflineCommand('Otwórz App Studio');
    expect(nav).toMatchObject({ ok: true, reply: 'Gotowe.', action: 'nexus:open_view:app_studio' });
    expect(computeOfflineCommandCount(0)).toBe(FIXED_OFFLINE_COMMAND_COUNT);
    expect(FIXED_OFFLINE_COMMAND_COUNT).toBeGreaterThanOrEqual(100);
  });

  it('returns CLOUD_UNAVAILABLE for local file/git ops in cloud mode while calculator/units keep working', () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const fileRes = executeFileOfflineAction('open_folder', { folder: 'Pobrane' });
    expect(fileRes).toMatchObject({ ok: false, errorCode: 'CLOUD_UNAVAILABLE', retriableByAi: false });

    const gitRes = matchNexusOfflineCommand('Status Gita');
    expect(gitRes).toMatchObject({ ok: false, errorCode: 'CLOUD_UNAVAILABLE', retriableByAi: false });

    const calcRes = matchUtilityOfflineCommand('12 razy 7');
    expect(calcRes).toMatchObject({ ok: true, reply: '84.' });
    const unitRes = matchUtilityOfflineCommand('1024 MB na GB');
    expect(unitRes).toMatchObject({ ok: true, reply: '1 GB.' });
  });
});
