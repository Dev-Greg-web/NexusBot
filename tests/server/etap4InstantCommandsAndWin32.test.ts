import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  matchCustomInstantCommand,
  type CustomInstantCommand,
} from '../../modules/desktop/customInstantCommands.ts';
import { parsePolishInstantCommands } from '../../modules/desktop/polishInstantCommands.ts';
import { launchAppFast } from '../../modules/desktop/startupAppIndex.ts';
import {
  closeWindowGracefullyFast,
  createFolderStructureFast,
  focusWindowFast,
  listVisibleWindowsFast,
  minimizeWindowFast,
} from '../../modules/desktop/windowsDirectControl.ts';

describe('Etap 4: Win32 Direct Control (koffi) + Polish & Custom Instant Commands', () => {
  const prevMode = process.env.NEXUS_RUNTIME_MODE;

  afterEach(() => {
    if (prevMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = prevMode;
  });

  it('matchCustomInstantCommand tolerates Polish diacritics, punctuation and STT typos', () => {
    const commands: CustomInstantCommand[] = [
      {
        id: 'cmd-montaz',
        name: 'Przygotuj projekt pod montaż',
        enabled: true,
        triggers: ['przygotuj projekt pod montaż', 'przygotuj davinci resolve pod montaż'],
        spokenReply: 'Gotowe.',
        steps: [{ type: 'open_app', appQueryOrPath: 'DaVinci Resolve' }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'cmd-disabled',
        name: 'Wyłączona',
        enabled: false,
        triggers: ['nieaktywna komenda'],
        spokenReply: 'Nie.',
        steps: [{ type: 'open_app', appQueryOrPath: 'notepad' }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const m1 = matchCustomInstantCommand('przygotuj, projekt pod montarz.', commands);
    expect(m1).not.toBeNull();
    expect(m1?.command.id).toBe('cmd-montaz');
    expect(m1!.score).toBeGreaterThanOrEqual(0.82);

    const m2 = matchCustomInstantCommand('Przygotuj davinci resolve pod montaz!', commands);
    expect(m2?.command.id).toBe('cmd-montaz');

    const m3 = matchCustomInstantCommand('nieaktywna komenda', commands);
    expect(m3).toBeNull();

    const m4 = matchCustomInstantCommand('jaka będzie jutro pogoda w Krakowie', commands);
    expect(m4).toBeNull();
  });

  it('createFolderStructureFast expands {{YYYY-MM-DD}} and creates folders on disk quickly', () => {
    const tmpBase = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'nexus-etap4-folders-')));
    try {
      const res = createFolderStructureFast(
        tmpBase,
        ['Footage', 'Audio', 'Exports', 'Project'],
        'Projekt_{{YYYY-MM-DD}}',
        [tmpBase],
      );
      expect(res.ok).toBe(true);
      const today = new Date();
      const yyyy = String(today.getFullYear());
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const expectedRoot = path.join(tmpBase, `Projekt_${yyyy}-${mm}-${dd}`);
      expect(existsSync(expectedRoot)).toBe(true);
      expect(existsSync(path.join(expectedRoot, 'Footage'))).toBe(true);
      expect(existsSync(path.join(expectedRoot, 'Audio'))).toBe(true);
      expect(existsSync(path.join(expectedRoot, 'Exports'))).toBe(true);
      expect(existsSync(path.join(expectedRoot, 'Project'))).toBe(true);
      expect(res.durationMs).toBeLessThan(200);
      console.log(`[etap4-bench] createFolderStructureFast: ${res.durationMs} ms (${res.createdDirs.length} dirs)`);
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('listVisibleWindowsFast runs directly via koffi user32.dll on Windows', () => {
    if (process.platform !== 'win32') return;
    const res = listVisibleWindowsFast();
    expect(Array.isArray(res.windows)).toBe(true);
    expect(res.durationMs).toBeLessThan(500);
    console.log(`[etap4-bench] listVisibleWindowsFast: ${res.durationMs} ms (${res.windows.length} windows)`);
  });

  it('parsePolishInstantCommands splits multi-command Polish sentences deterministically', () => {
    const actions = parsePolishInstantCommands('Otwórz NotebookLM, YouTube i Obsidian, zamknij VS Code');
    expect(actions).toHaveLength(4);
    expect(actions[0]).toMatchObject({ kind: 'open', target: 'NotebookLM', url: 'https://notebooklm.google.com' });
    expect(actions[1]).toMatchObject({ kind: 'open', target: 'YouTube', url: 'https://www.youtube.com' });
    expect(actions[2]).toMatchObject({ kind: 'open', target: 'Obsidian' });
    expect(actions[3]).toMatchObject({ kind: 'close', target: 'VS Code' });

    const focus = parsePolishInstantCommands('Przełącz na Chrome');
    expect(focus).toEqual([{ kind: 'focus', target: 'Chrome' }]);

    const min = parsePolishInstantCommands('Zminimalizuj Discord');
    expect(min).toEqual([{ kind: 'minimize', target: 'Discord' }]);
  });

  it('returns unavailable_in_cloud safely in cloud mode without loading koffi', () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    expect(launchAppFast('notepad').error).toBe('unavailable_in_cloud');
    expect(focusWindowFast('Chrome').error).toBe('unavailable_in_cloud');
    expect(minimizeWindowFast('Chrome').error).toBe('unavailable_in_cloud');
    expect(closeWindowGracefullyFast('Chrome').error).toBe('unavailable_in_cloud');
    expect(createFolderStructureFast(os.tmpdir(), ['A'], 'T', [os.tmpdir()]).error).toBe('unavailable_in_cloud');
    expect(listVisibleWindowsFast().windows).toEqual([]);
  });
});
