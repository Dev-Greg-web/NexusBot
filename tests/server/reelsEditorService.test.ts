import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildFcp7Xml,
  buildPreviewFilterGraph,
  buildSrt,
  buildStoryboardScenes,
  buildVoicePresetFilter,
  clampSegmentOverlaps,
  clearAssetLibraryCache,
  dedupeRepeatedTakes,
  extractCalloutsFromWords,
  interpolateWordTimestamps,
  matchIconsToWords,
  mergeWordTokens,
  scanAssetLibrary,
  type ReelClipMeta,
  type ReelSegment,
} from '../../modules/nexus-live/reelsEditorService.ts';

describe('reelsEditorService', () => {
  it('generates valid FCP7 XML (xmeml v4) with accurate frame offsets and file://localhost URLs', () => {
    const fileA = 'C:\\Users\\Test\\Desktop\\Rolka\\clip1.mp4';
    const metaMap = new Map<string, ReelClipMeta>([
      [
        fileA,
        {
          file: fileA,
          fileName: 'clip1.mp4',
          durationSec: 20,
          width: 1080,
          height: 1920,
          fps: 30,
          sampleRate: 48000,
          audioChannels: 2,
        },
      ],
    ]);
    const segments: ReelSegment[] = [
      { file: fileA, fileName: 'clip1.mp4', start: 1, end: 4, text: 'Pierwsze zdanie' },
      { file: fileA, fileName: 'clip1.mp4', start: 10, end: 12, text: 'Drugie zdanie' },
    ];

    const xml = buildFcp7Xml(segments, metaMap);
    expect(xml).toContain('<xmeml version="4">');
    expect(xml).toContain('<width>1080</width>');
    expect(xml).toContain('<height>1920</height>');
    expect(xml).toContain('file://localhost/C:/Users/Test/Desktop/Rolka/clip1.mp4');
    // Segment 1: 3s @ 30fps -> start 0, end 90, in 30, out 120
    expect(xml).toContain('<start>0</start>');
    expect(xml).toContain('<end>90</end>');
    expect(xml).toContain('<in>30</in>');
    expect(xml).toContain('<out>120</out>');
    // Segment 2: 2s @ 30fps -> start 90, end 150, in 300, out 360
    expect(xml).toContain('<start>90</start>');
    expect(xml).toContain('<end>150</end>');
    expect(xml).toContain('<in>300</in>');
    expect(xml).toContain('<out>360</out>');
    // Total sequence duration = 150 frames
    expect(xml).toContain('<duration>150</duration>');
  });

  it('recalculates SRT timestamps continuously on the cut timeline', () => {
    const segments: ReelSegment[] = [
      { file: 'a.mp4', fileName: 'a.mp4', start: 1.5, end: 4.5, text: 'Hook na start' },
      { file: 'a.mp4', fileName: 'a.mp4', start: 12.0, end: 14.5, text: 'Druga część' },
    ];

    const srt = buildSrt(segments);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:03,000\nHook na start');
    expect(srt).toContain('2\n00:00:03,000 --> 00:00:05,500\nDruga część');
  });

  it('builds multi-track FCP7 XML with A1/A2/A3, markers, and punch-in zoom filters', () => {
    const fileA = 'C:\\Users\\Test\\Desktop\\Rolka\\clip1.mp4';
    const metaMap = new Map<string, ReelClipMeta>([
      [fileA, { file: fileA, fileName: 'clip1.mp4', durationSec: 20, width: 1080, height: 1920, fps: 30, sampleRate: 48000, audioChannels: 2 }],
    ]);
    const segments: ReelSegment[] = [
      { file: fileA, fileName: 'clip1.mp4', start: 0, end: 2, text: 'A' },
      { file: fileA, fileName: 'clip1.mp4', start: 3, end: 5, text: 'B' },
    ];

    const xml = buildFcp7Xml(segments, metaMap, 'NEXUS_Pro', {
      enableZooms: true,
      sfxFile: 'C:\\Assets\\whoosh.wav',
      musicFile: 'C:\\Assets\\beat.mp3',
    });
    expect(xml).toContain('name="V1 - Video"');
    expect(xml).toContain('name="V2 - Overlays"');
    expect(xml).toContain('name="A1 - Voice"');
    expect(xml).toContain('name="A2 - SFX"');
    expect(xml).toContain('name="A3 - Music"');
    expect(xml).toContain('TRANSITION: WHIP_ZOOM');
    expect(xml).toContain('<transitionitem>');
    expect(xml).toContain('<name>Cross Dissolve</name>');
    expect(xml).toContain('<value>100</value>');
    expect(xml).toContain('<value>112</value>');
  });

  it('returns valid FFmpeg voice preset filter chains', () => {
    expect(buildVoicePresetFilter('reel_punchy')).toContain('loudnorm=I=-14:TP=-1.5:LRA=7');
    expect(buildVoicePresetFilter('podcast_warm')).toContain('highpass=f=80');
    expect(buildVoicePresetFilter('voice_clean')).toContain('acompressor');
  });

  it('interpolates word timestamps onto the cut timeline', () => {
    const words = interpolateWordTimestamps([
      { file: 'a.mp4', fileName: 'a.mp4', start: 2, end: 4, text: 'Cześć świecie' },
    ]);
    expect(words).toHaveLength(2);
    expect(words[0].word).toBe('Cześć');
    expect(words[0].start).toBe(0);
    expect(words[1].word).toBe('świecie');
    expect(words[1].end).toBeCloseTo(2, 2);
  });

  it('builds FFmpeg preview filter graph with SFX adelay and music sidechaincompress ducking', () => {
    const graph = buildPreviewFilterGraph({ voicePreset: 'reel_punchy', hasMusic: true, hasSfx: true });
    expect(graph.videoFilter).toContain('scale=1080:1920');
    expect(graph.audioFilter).toContain('sidechaincompress');
    expect(graph.audioFilter).toContain('adelay=');
    expect(graph.audioFilter).toContain('amix=inputs=3');
  });

  it('adds screen blend overlay filter when hasOverlay is true and extracts callouts from numbers', () => {
    const graph = buildPreviewFilterGraph({ hasOverlay: true, enableOverlays: true });
    expect(graph.videoFilter).toContain('blend=all_mode=screen:all_opacity=0.22');

    const callouts = extractCalloutsFromWords([
      { word: 'Save', start: 0, end: 0.3 },
      { word: '90%', start: 0.3, end: 0.7 },
      { word: 'effort', start: 0.7, end: 1.1 },
    ]);
    expect(callouts).toHaveLength(1);
    expect(callouts[0].text).toBe('90% EFFORT');
  });

  it('scans asset library recursively and categorizes SFX, music, overlays, and icons', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-assets-test-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'sfx', 'transitions'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'music', 'energetic'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'overlays'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'icons'), { recursive: true });

      fs.writeFileSync(path.join(tmpRoot, 'sfx', 'transitions', 'fast_whoosh.wav'), '');
      fs.writeFileSync(path.join(tmpRoot, 'sfx', 'ui_pop.mp3'), '');
      fs.writeFileSync(path.join(tmpRoot, 'music', 'energetic', 'track1.mp3'), '');
      fs.writeFileSync(path.join(tmpRoot, 'overlays', 'light_leak.mp4'), '');
      fs.writeFileSync(path.join(tmpRoot, 'icons', 'rocket_logo.png'), '');

      clearAssetLibraryCache();
      const lib = scanAssetLibrary(tmpRoot, true);
      expect(lib.sfx.whoosh).toHaveLength(1);
      expect(lib.sfx.pop).toHaveLength(1);
      expect(lib.music.badass).toHaveLength(1);
      expect(lib.overlays).toHaveLength(1);
      expect(lib.icons).toHaveLength(1);

      const matched = matchIconsToWords(
        [
          { word: 'for', start: 0.1, end: 0.2 },
          { word: 'in', start: 0.3, end: 0.4 },
          { word: 'and', start: 0.5, end: 0.6 },
          { word: 'to', start: 0.7, end: 0.8 },
          { word: 'rocket', start: 1.0, end: 1.5 },
        ],
        [{ name: 'rocket', file: '/icons/rocket.png', keywords: ['rocket'] }, { name: 'for', file: '/icons/for.png', keywords: ['for'] }],
      );
      expect(matched).toHaveLength(1);
      expect(matched[0].name).toBe('rocket');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('deduplicates repeated 1- and 2-segment takes keeping the last full take', () => {
    const seg = (start: number, end: number, text: string): ReelSegment => ({
      file: 'clip.mov',
      fileName: 'clip.mov',
      start,
      end,
      text,
    });
    const input: ReelSegment[] = [
      seg(0, 2, 'Nobody is giving you a warning'),
      seg(3, 5, 'Nobody is giving you a clear warning'),
      seg(6, 8, 'See sometimes you create great content'),
      seg(8, 10, 'sharing life-changing advice with everyone'),
      seg(11, 13, 'See sometimes you create great content'),
      seg(13, 15, 'sharing life-changing advice with everyone today'),
      seg(16, 18, "If you don't hook them in three seconds"),
      seg(19, 21, "If you don't hook them in three seconds they scroll"),
    ];
    const out = dedupeRepeatedTakes(input);
    expect(out).toHaveLength(4);
    expect(out[0].start).toBe(3);
    expect(out[1].start).toBe(11);
    expect(out[2].start).toBe(13);
    expect(out[3].start).toBe(19);
  });

  it('merges punctuation, currency, percent, and contractions in mergeWordTokens', () => {
    const merged = mergeWordTokens([
      { word: '$', start: 0, end: 0.1 },
      { word: '1', start: 0.1, end: 0.2 },
      { word: ',', start: 0.2, end: 0.2 },
      { word: '000', start: 0.2, end: 0.4 },
      { word: '90', start: 0.5, end: 0.7 },
      { word: '%', start: 0.7, end: 0.8 },
      { word: 'don', start: 0.9, end: 1.0 },
      { word: "'t", start: 1.0, end: 1.1 },
    ]);
    expect(merged.map((w) => w.word)).toEqual(['$1,000', '90%', "don't"]);
    for (const w of merged) {
      expect(w.end).toBeGreaterThan(w.start);
    }
  });

  it('clamps overlapping in/out frames and generates editorial storyboard scenes', () => {
    const clamped = clampSegmentOverlaps([
      { file: 'a.mov', fileName: 'a.mov', start: 0, end: 2.12, text: 'First hook' },
      { file: 'a.mov', fileName: 'a.mov', start: 1.88, end: 4.5, text: 'It has 3 parts: Hook, Value, Reward' },
      { file: 'a.mov', fileName: 'a.mov', start: 4.5, end: 7.0, text: 'Worth $1,000 easily' },
    ]);
    expect(clamped[0].end).toBe(clamped[1].start);

    const scenes = buildStoryboardScenes(clamped);
    expect(scenes[0].type).toBe('talking_head');
    expect(scenes[1].type).toBe('card_stack');
    expect(scenes[2].type).toBe('dark_motion');
  });

  it('indexes real EditingPack structure, prefers PRO_*.wav, and excludes green screen / viral emojis', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-editingpack-test-'));
    try {
      const mk = (...parts: string[]) => fs.mkdirSync(path.join(tmpRoot, ...parts), { recursive: true });
      const touch = (...parts: string[]) => fs.writeFileSync(path.join(tmpRoot, ...parts), '');

      mk('01_SFX', '01_Whooshes_and_Transitions');
      mk('01_SFX', '09_Meme_and_Comedy');
      mk('01_SFX', '10_8Bit_Retro_Gaming');
      mk('02_MUSIC', 'RoyaltyFree');
      mk('02_MUSIC', 'Badass');
      mk('03_OVERLAYS_4K_AND_HD', '01_Film_Grain_4K_ProRes');
      mk('03_OVERLAYS_4K_AND_HD', '07_Green_Screen_and_Loading');
      mk('04_TRANSITIONS', '01_Film_Burn_Transitions_4K_ProRes');
      mk('05_MOTION_BACKGROUNDS', '02_4K_ProRes_Vertical_Reels_9x16');
      mk('08_GRAPHICS_TEXTURES_AND_FRAMES', '04_Viral_Emojis_Icons_and_UI_Cards', 'Apple_Assets');
      mk('08_GRAPHICS_TEXTURES_AND_FRAMES', '04_Viral_Emojis_Icons_and_UI_Cards', 'Viral_Emojis');
      mk('09_FONTS', 'SF_Pro_Display');
      mk('09_FONTS', 'Tactic_Sans');
      mk('09_FONTS', 'Misc_Fonts');

      touch('01_SFX', '01_Whooshes_and_Transitions', 'whoosh_soft.mp3');
      touch('01_SFX', '01_Whooshes_and_Transitions', 'whoosh_soft.wav');
      touch('01_SFX', '01_Whooshes_and_Transitions', 'PRO_Whoosh_01.wav');
      touch('01_SFX', '09_Meme_and_Comedy', 'vine_boom.mp3');
      touch('01_SFX', '10_8Bit_Retro_Gaming', 'coin.wav');
      touch('02_MUSIC', 'RoyaltyFree', 'clean_beat.mp3');
      touch('02_MUSIC', 'Badass', 'heavy_track.mp3');
      touch('03_OVERLAYS_4K_AND_HD', '01_Film_Grain_4K_ProRes', 'grain_4k.mov');
      touch('03_OVERLAYS_4K_AND_HD', '07_Green_Screen_and_Loading', 'subscribe_gs.mp4');
      touch('04_TRANSITIONS', '01_Film_Burn_Transitions_4K_ProRes', 'PRO_Trans_Burn01.mov');
      touch('05_MOTION_BACKGROUNDS', '02_4K_ProRes_Vertical_Reels_9x16', 'bg_vertical.mov');
      touch('08_GRAPHICS_TEXTURES_AND_FRAMES', '04_Viral_Emojis_Icons_and_UI_Cards', 'Apple_Assets', 'apple_check.png');
      touch('08_GRAPHICS_TEXTURES_AND_FRAMES', '04_Viral_Emojis_Icons_and_UI_Cards', 'Viral_Emojis', 'laugh.png');
      touch('09_FONTS', 'SF_Pro_Display', 'SFPRODISPLAYBOLD.OTF');
      touch('09_FONTS', 'SF_Pro_Display', 'SFPRODISPLAYMEDIUM.OTF');
      touch('09_FONTS', 'SF_Pro_Display', 'SFPRODISPLAYREGULAR.OTF');
      touch('09_FONTS', 'Tactic_Sans', 'TacticSans-Bld.otf');
      touch('09_FONTS', 'Misc_Fonts', 'Cubano copy.ttf');

      clearAssetLibraryCache();
      const lib = scanAssetLibrary(tmpRoot, false);

      expect(lib.sfx.whoosh).toHaveLength(2);
      expect(path.basename(lib.sfx.whoosh[0])).toBe('PRO_Whoosh_01.wav');
      expect(path.basename(lib.sfx.whoosh[1])).toBe('whoosh_soft.wav');
      expect(lib.sfx.meme).toHaveLength(1);
      expect(lib.sfx.retro_8bit).toHaveLength(1);
      expect(lib.music.royalty_free).toHaveLength(1);
      expect(lib.music.badass).toHaveLength(1);
      expect(lib.overlays).toHaveLength(1);
      expect(lib.overlayCategories.grain).toHaveLength(1);
      expect(lib.transitions.film_burn).toHaveLength(1);
      expect(lib.verticalBackgrounds).toHaveLength(1);
      expect(lib.icons).toHaveLength(1);
      expect(lib.icons[0].name).toBe('apple_check');
      expect(lib.fonts.minimal.bold).toContain('SFPRODISPLAYBOLD.OTF');
      expect(lib.fonts.minimal.medium).toContain('SFPRODISPLAYMEDIUM.OTF');
      expect(lib.fonts.minimal.regular).toContain('SFPRODISPLAYREGULAR.OTF');
      expect(lib.fonts.tech).toContain('TacticSans-Bld.otf');
      expect(lib.fonts.hormozi).toContain('Cubano copy.ttf');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
