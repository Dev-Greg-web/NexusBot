import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { executeLiveInstantAction, extractLiveAction, findBestFuzzyAppMatch } from '../../modules/nexus-live/liveInstantActions.ts';

describe('liveInstantActions', () => {
  let tmpBase: string;
  let prevDirs: string[] = [];

  beforeEach(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-live-test-'));
    initDatabase(':memory:');
    prevDirs = computerUseService.getSettings().approvedDirs;
    computerUseService.updateSettings({ approvedDirs: [...prevDirs, tmpBase] });
  });

  afterEach(() => {
    computerUseService.updateSettings({ approvedDirs: prevDirs });
    closeDatabase();
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it('extracts <live_action> JSON and strips the tag from spoken text', () => {
    const parsed = extractLiveAction('Jasne, już tworzę! <live_action>{"action":"mkdir","path":"Desktop/Nexus"}</live_action>');
    expect(parsed.cleanedText).toBe('Jasne, już tworzę!');
    expect(parsed.action).toEqual({ action: 'mkdir', path: 'Desktop/Nexus' });
  });

  it('creates a directory in a temp path with mkdir', () => {
    const target = path.join(tmpBase, 'nested', 'folder');
    const res = executeLiveInstantAction({ action: 'mkdir', path: target });
    expect(res.ok).toBe(true);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('fuzzy matches minor Whisper typos against installed app names', () => {
    const apps = ['Obsidian', 'DaVinci Resolve', 'Discord', 'Spotify', 'Google Chrome'];
    expect(findBestFuzzyAppMatch('Obsygen', apps)).toBe('Obsidian');
    expect(findBestFuzzyAppMatch('da Vindy', apps)).toBe('DaVinci Resolve');
    expect(findBestFuzzyAppMatch('xyzzzyyqqq', apps)).toBeNull();
  });
});
