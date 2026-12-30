import { spawn } from 'node:child_process';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';

const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm)$/i;
const SFX_EXT_RE = /\.(wav|mp3|m4a|ogg)$/i;
const MUSIC_EXT_RE = /\.(mp3|wav|m4a)$/i;
const OVERLAY_EXT_RE = /\.(mp4|mov|webm)$/i;
const ICON_EXT_RE = /\.(png|svg|webp)$/i;
const FONT_EXT_RE = /\.(otf|ttf|woff2?)$/i;
const WHISPER_SERVER_URL = 'http://127.0.0.1:8178/inference';
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export type SfxCategory =
  | 'whoosh'
  | 'hit'
  | 'riser'
  | 'glitch'
  | 'pop'
  | 'foley'
  | 'ambience'
  | 'ding'
  | 'meme'
  | 'retro_8bit'
  | 'other';

export type OverlayCategory =
  | 'grain'
  | 'light_leak'
  | 'particles'
  | 'vhs_hud'
  | 'ink'
  | 'curated'
  | 'other';

export type MusicFolderMood =
  | 'royalty_free'
  | 'badass'
  | 'cool'
  | 'emotional'
  | 'funny'
  | 'scary'
  | 'troll'
  | 'vibe'
  | 'other';

export type TransitionCategory = 'film_burn' | 'luma_wipe' | 'video_trans';

export interface AssetLibrary {
  rootDir: string;
  sfx: Record<SfxCategory, string[]>;
  music: Record<MusicFolderMood, string[]>;
  overlays: string[];
  overlayCategories: Record<OverlayCategory, string[]>;
  transitions: Record<TransitionCategory, string[]>;
  verticalBackgrounds: string[];
  icons: Array<{ name: string; file: string; keywords: string[] }>;
  fonts: {
    minimal: { bold?: string; medium?: string; regular?: string };
    tech?: string;
    hormozi?: string;
  };
}

const assetLibraryCache = new Map<string, AssetLibrary>();

export function clearAssetLibraryCache(): void {
  assetLibraryCache.clear();
}

export function resolveNexusAssetsDir(): string {
  const fromEnv = process.env.NEXUS_ASSETS_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        if (key === 'NEXUS_ASSETS_DIR') {
          const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
          if (val) {
            process.env.NEXUS_ASSETS_DIR = val;
            return path.resolve(val);
          }
        }
      }
    }
  } catch {
    // Ignore .env read errors
  }
  return path.resolve(process.cwd(), 'assets');
}

function classifySfxCategory(relPathLower: string): SfxCategory {
  if (relPathLower.includes('01_whooshes_and_transitions')) return 'whoosh';
  if (relPathLower.includes('02_impacts_booms_and_subdrops')) return 'hit';
  if (relPathLower.includes('03_risers_and_downers')) return 'riser';
  if (relPathLower.includes('04_glitch_and_tech_hud')) return 'glitch';
  if (relPathLower.includes('05_clicks_ui_buttons_and_typing')) return 'pop';
  if (relPathLower.includes('06_camera_and_foley')) return 'foley';
  if (relPathLower.includes('07_tonal_drones_and_ambience')) return 'ambience';
  if (relPathLower.includes('08_piano_pings_and_bells')) return 'ding';
  if (relPathLower.includes('09_meme_and_comedy')) return 'meme';
  if (relPathLower.includes('10_8bit_retro_gaming')) return 'retro_8bit';
  if (/whoosh|swoosh|swish/.test(relPathLower)) return 'whoosh';
  if (/pop|bubble|snap/.test(relPathLower)) return 'pop';
  if (/riser|rise|build/.test(relPathLower)) return 'riser';
  if (/hit|impact|boom|slam|punch/.test(relPathLower)) return 'hit';
  if (/ding|chime|click|bell|notify/.test(relPathLower)) return 'ding';
  if (/glitch|hud/.test(relPathLower)) return 'glitch';
  if (/foley|camera|shutter/.test(relPathLower)) return 'foley';
  if (/drone|ambience|ambient/.test(relPathLower)) return 'ambience';
  if (/meme|comedy|vine/.test(relPathLower)) return 'meme';
  if (/8bit|retro/.test(relPathLower)) return 'retro_8bit';
  return 'other';
}

function classifyMusicMood(relPathLower: string): MusicFolderMood {
  if (/royalty[_\s-]*free/.test(relPathLower)) return 'royalty_free';
  if (/badass/.test(relPathLower)) return 'badass';
  if (/\/cool\/|\\cool\\/.test(relPathLower) || /\bcool\b/.test(relPathLower)) return 'cool';
  if (/emotional/.test(relPathLower)) return 'emotional';
  if (/funny/.test(relPathLower)) return 'funny';
  if (/scary/.test(relPathLower)) return 'scary';
  if (/troll/.test(relPathLower)) return 'troll';
  if (/vibe/.test(relPathLower)) return 'vibe';
  if (/energetic|hype|upbeat|fast|trap|beat/.test(relPathLower)) return 'badass';
  if (/chill|lofi|calm|ambient|soft/.test(relPathLower)) return 'vibe';
  if (/cinematic|epic|orchestral|dramatic/.test(relPathLower)) return 'emotional';
  return 'other';
}

function classifyOverlayCategory(relPathLower: string): OverlayCategory {
  if (relPathLower.includes('01_film_grain')) return 'grain';
  if (relPathLower.includes('02_light_leaks')) return 'light_leak';
  if (relPathLower.includes('03_particles')) return 'particles';
  if (relPathLower.includes('04_vhs_crt_glitch')) return 'vhs_hud';
  if (relPathLower.includes('05_ink_and_paper')) return 'ink';
  if (relPathLower.includes('06_curated_edit_overlays')) return 'curated';
  if (/grain/.test(relPathLower)) return 'grain';
  if (/leak|flare|glow/.test(relPathLower)) return 'light_leak';
  if (/particle|ember|snow|rain|dust/.test(relPathLower)) return 'particles';
  if (/vhs|crt|glitch|hud/.test(relPathLower)) return 'vhs_hud';
  if (/ink|paper/.test(relPathLower)) return 'ink';
  return 'other';
}

function sfxPriorityScore(filePath: string): number {
  const base = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const proScore = /^PRO_/i.test(base) ? 10 : 0;
  const extScore = ext === '.wav' ? 4 : ext === '.m4a' ? 2 : ext === '.ogg' ? 1 : 0;
  return proScore + extScore;
}

function sortAndDedupeSfx(files: string[]): string[] {
  const byStem = new Map<string, string>();
  const sorted = [...files].sort((a, b) => {
    const diff = sfxPriorityScore(b) - sfxPriorityScore(a);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
  for (const f of sorted) {
    const stem = path.basename(f, path.extname(f)).toLowerCase();
    if (!byStem.has(stem)) {
      byStem.set(stem, f);
    }
  }
  return Array.from(byStem.values());
}

function walkFilesRecursive(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFilesRecursive(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

export function scanAssetLibrary(rootDir?: string, useCache = true): AssetLibrary {
  const resolvedRoot = path.resolve(rootDir ?? resolveNexusAssetsDir());
  if (useCache) {
    const cached = assetLibraryCache.get(resolvedRoot);
    if (cached) return cached;
  }

  const lib: AssetLibrary = {
    rootDir: resolvedRoot,
    sfx: {
      whoosh: [],
      hit: [],
      riser: [],
      glitch: [],
      pop: [],
      foley: [],
      ambience: [],
      ding: [],
      meme: [],
      retro_8bit: [],
      other: [],
    },
    music: {
      royalty_free: [],
      badass: [],
      cool: [],
      emotional: [],
      funny: [],
      scary: [],
      troll: [],
      vibe: [],
      other: [],
    },
    overlays: [],
    overlayCategories: {
      grain: [],
      light_leak: [],
      particles: [],
      vhs_hud: [],
      ink: [],
      curated: [],
      other: [],
    },
    transitions: {
      film_burn: [],
      luma_wipe: [],
      video_trans: [],
    },
    verticalBackgrounds: [],
    icons: [],
    fonts: {
      minimal: {},
    },
  };

  if (!fs.existsSync(resolvedRoot)) {
    if (useCache) assetLibraryCache.set(resolvedRoot, lib);
    return lib;
  }

  const files = walkFilesRecursive(resolvedRoot).sort((a, b) => a.localeCompare(b));
  for (const file of files) {
    const rel = path.relative(resolvedRoot, file).replace(/\\/g, '/').toLowerCase();
    const baseName = path.basename(file, path.extname(file));
    const baseLower = path.basename(file).toLowerCase();

    // 09_FONTS
    if (rel.includes('09_fonts') && FONT_EXT_RE.test(file)) {
      if (baseLower === 'sfprodisplaybold.otf') lib.fonts.minimal.bold = file;
      else if (baseLower === 'sfprodisplaymedium.otf') lib.fonts.minimal.medium = file;
      else if (baseLower === 'sfprodisplayregular.otf') lib.fonts.minimal.regular = file;
      else if (baseLower === 'tacticsans-bld.otf') lib.fonts.tech = file;
      else if (baseLower === 'cubano copy.ttf' || baseLower === 'cubano.ttf') lib.fonts.hormozi = file;
      continue;
    }

    // 05_MOTION_BACKGROUNDS/02_4K_ProRes_Vertical_Reels_9x16
    if (rel.includes('02_4k_prores_vertical_reels_9x16') && OVERLAY_EXT_RE.test(file)) {
      lib.verticalBackgrounds.push(file);
      continue;
    }

    // 04_TRANSITIONS
    if (rel.includes('04_transitions') && OVERLAY_EXT_RE.test(file)) {
      if (rel.includes('01_film_burn_transitions')) lib.transitions.film_burn.push(file);
      else if (rel.includes('02_luma_mattes_and_wipes')) lib.transitions.luma_wipe.push(file);
      else if (rel.includes('03_curated_video_transitions')) lib.transitions.video_trans.push(file);
      continue;
    }

    // 08_GRAPHICS_TEXTURES_AND_FRAMES/04_Viral_Emojis_Icons_and_UI_Cards
    if (ICON_EXT_RE.test(file)) {
      const isExcludedIcon =
        /(^|\/)viral_emojis(\/|$)/.test(rel) ||
        /(^|\/)sprites(\/|$)/.test(rel) ||
        rel.includes('06_3d_models_obj_fbx') ||
        /nsfw|politic|trump|biden|nazi|gun|blood/.test(rel) ||
        /screenshot|picsart|pngtree|istockphoto|images\s*\(|copy|dssd|fasts|\bstill\b/.test(baseName.toLowerCase());
      const isAllowedIcon =
        rel.includes('icons_and_assets') ||
        rel.includes('apple_assets') ||
        rel.includes('ui_card_animations') ||
        /icon|logo|emoji/.test(rel);
      if (isAllowedIcon && !isExcludedIcon) {
        const keywords = baseName
          .toLowerCase()
          .split(/[\s_\-.]+/)
          .filter((k) => k.length >= 2);
        lib.icons.push({ name: baseName, file, keywords });
      }
      continue;
    }

    // 03_OVERLAYS_4K_AND_HD (exclude 07_Green_Screen_and_Loading!)
    if (OVERLAY_EXT_RE.test(file) && (rel.includes('03_overlays') || /overlay|leak|grain|glow|transition|dust/.test(rel))) {
      if (rel.includes('07_green_screen_and_loading')) continue;
      const cat = classifyOverlayCategory(rel);
      lib.overlayCategories[cat].push(file);
      lib.overlays.push(file);
      continue;
    }

    // 01_SFX (strictly before 02_MUSIC so cinematic SFX never land in music!)
    if (SFX_EXT_RE.test(file) && rel.includes('01_sfx')) {
      const cat = classifySfxCategory(rel);
      lib.sfx[cat].push(file);
      continue;
    }

    // 02_MUSIC (never from 01_SFX)
    if (
      MUSIC_EXT_RE.test(file) &&
      !rel.includes('01_sfx') &&
      (rel.includes('02_music') || /music|bgm|track|royalty|badass|cool|emotional|funny|scary|troll|vibe|energetic|chill|cinematic/.test(rel))
    ) {
      const mood = classifyMusicMood(rel);
      lib.music[mood].push(file);
      continue;
    }

    // Fallback SFX outside 01_SFX/02_MUSIC
    if (SFX_EXT_RE.test(file)) {
      const cat = classifySfxCategory(rel);
      lib.sfx[cat].push(file);
    }
  }

  for (const key of Object.keys(lib.sfx) as SfxCategory[]) {
    lib.sfx[key] = sortAndDedupeSfx(lib.sfx[key]);
  }

  if (useCache) assetLibraryCache.set(resolvedRoot, lib);
  return lib;
}

export interface MatchedReelIcon {
  word: string;
  start: number;
  end: number;
  file: string;
  name: string;
}

const ICON_STOPWORDS = new Set([
  'for', 'in', 'and', 'or', 'to', 'on', 'of', 'the', 'is', 'are', 'be', 'do', 'don',
  "don't", 'still', 'will', 'so', 'but', 'you', 'your', 'my', 'i', 'a', 'an', 'it',
  'that', 'this', 'if', 'not', 'no', 'go', 'into', 'at', 'by', 'with', 'from',
  'w', 'z', 'na', 'o', 'po', 'od', 'nie', 'się', 'że', 'jak', 'ale', 'czy', 'jest', 'już',
]);

export function matchIconsToWords(words: ReelWord[], icons: AssetLibrary['icons']): MatchedReelIcon[] {
  if (words.length === 0 || icons.length === 0) return [];
  const matched: MatchedReelIcon[] = [];
  let lastAt = -Infinity;
  let lastIconName = '';
  for (const w of words) {
    const clean = w.word.toLowerCase().replace(/[^\p{L}\p{N}$']+/gu, '');
    if (ICON_STOPWORDS.has(clean)) continue;
    const isShortException = clean === '$' || clean === 'ai' || clean === 'pc';
    if (!isShortException && clean.length < 5) continue;
    if (w.start - lastAt < 5) continue;
    const hit = icons.find((icon) => icon.keywords.some((kw) => kw === clean));
    if (hit && hit.name !== lastIconName) {
      matched.push({
        word: w.word,
        start: w.start,
        end: w.end,
        file: hit.file,
        name: hit.name,
      });
      lastAt = w.start;
      lastIconName = hit.name;
    }
  }
  return matched;
}

export interface ReelClipMeta {
  file: string;
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
  audioChannels: number;
}

export type SegmentSfxCue = 'whoosh' | 'pop' | 'riser' | 'hit' | 'ding' | 'none';

export interface ReelCallout {
  text: string;
  start: number;
  end: number;
}

export type ReelScene =
  | { type: 'talking_head'; start: number; end: number }
  | {
      type: 'dark_motion';
      start: number;
      end: number;
      eyebrow?: string;
      headline: string;
      accent?: string;
      bigNumber?: string;
    }
  | {
      type: 'light_halftone';
      start: number;
      end: number;
      headline: string;
      accent?: string;
      showCursor?: boolean;
      showWave?: boolean;
    }
  | {
      type: 'card_stack';
      start: number;
      end: number;
      items: string[];
    };

export function buildStoryboardScenes(segments: ReelSegment[]): ReelScene[] {
  const scenes: ReelScene[] = [];
  let cursor = 0;

  segments.forEach((seg, idx) => {
    const dur = Math.max(0.5, seg.end - seg.start);
    const start = Number(cursor.toFixed(3));
    const end = Number((cursor + dur).toFixed(3));
    cursor += dur;

    const text = (seg.caption ?? seg.text ?? '').trim();
    const listMatch = text.match(/hook[,;\s]+(?:the\s+)?(?:value[,;\s]+)?(?:and\s+)?(?:the\s+)?reward/i);
    if (listMatch) {
      scenes.push({
        type: 'card_stack',
        start,
        end,
        items: ['Hook', 'Value', 'Reward'],
      });
      return;
    }

    const numMatch = text.match(/(\$[\d,]+|\d+%|\b\d+\b)/);
    if (idx > 0 && numMatch) {
      scenes.push({
        type: 'dark_motion',
        start,
        end,
        eyebrow: text.split(/\s+/).slice(0, 2).join(' '),
        headline: truncateAtWord(text, 65),
        bigNumber: numMatch[1],
      });
      return;
    }

    if (idx === 0 || idx % 3 === 0) {
      scenes.push({ type: 'talking_head', start, end });
    } else if (idx % 3 === 1) {
      scenes.push({
        type: 'light_halftone',
        start,
        end,
        headline: truncateAtWord(text, 65),
        showCursor: /hook/i.test(text),
        showWave: true,
      });
    } else {
      scenes.push({
        type: 'dark_motion',
        start,
        end,
        headline: truncateAtWord(text, 65),
      });
    }
  });

  return scenes;
}

export interface ReelSegment {
  file: string;
  fileName: string;
  start: number;
  end: number;
  text: string;
  caption?: string;
  words?: ReelWord[];
  sfx?: SegmentSfxCue;
}

export type VoicePreset = 'reel_punchy' | 'podcast_warm' | 'voice_clean';
export type MusicMood =
  | 'royalty_free'
  | 'badass'
  | 'cool'
  | 'emotional'
  | 'funny'
  | 'scary'
  | 'troll'
  | 'vibe'
  | 'energetic'
  | 'chill'
  | 'cinematic'
  | 'none';
export type CaptionStyle = 'hormozi' | 'minimal' | 'tech';
export type ReelLanguage = 'auto' | 'pl' | 'en';

export interface ReelWord {
  word: string;
  start: number;
  end: number;
}

export interface EditReelInput {
  folderPath: string;
  targetDurationSec?: number;
  renderPreview?: boolean;
  outputDir?: string;
  narrativeProvider?: 'cloud' | 'local';
  voicePreset?: VoicePreset;
  musicMood?: MusicMood;
  enableZooms?: boolean;
  enableSfx?: boolean;
  enableTransitions?: boolean;
  enableOverlays?: boolean;
  captionStyle?: CaptionStyle;
  renderCaptionsOverlay?: boolean;
  language?: ReelLanguage;
}

export function mergeWordTokens(rawWords: ReelWord[]): ReelWord[] {
  if (rawWords.length === 0) return [];
  const merged: ReelWord[] = [];
  for (let i = 0; i < rawWords.length; i++) {
    const cur = { ...rawWords[i], word: rawWords[i].word.trim() };
    if (!cur.word) continue;

    // Merge currency prefix like "$" + "1" + "," + "000"
    if (cur.word === '$' && i + 1 < rawWords.length) {
      let combined = '$';
      let end = cur.end;
      while (i + 1 < rawWords.length) {
        const nxt = rawWords[i + 1];
        const t = nxt.word.trim();
        const prevEndsWithSep = /[\$,\.]$/.test(combined);
        if (prevEndsWithSep && /^\d+$/.test(t)) {
          combined += t;
          end = Math.max(end, nxt.end);
          i++;
        } else if (/\d$/.test(combined) && (t === ',' || t === '.') && i + 2 < rawWords.length && /^\d+$/.test(rawWords[i + 2].word.trim())) {
          combined += t;
          end = Math.max(end, nxt.end);
          i++;
        } else {
          break;
        }
      }
      merged.push({ word: combined, start: cur.start, end });
      continue;
    }

    const prev = merged[merged.length - 1];
    // Standalone punctuation or percent sign attaches to previous word
    if (prev && /^([.,!?;:%…]|\.\.\.)$/.test(cur.word)) {
      prev.word += cur.word;
      prev.end = Math.max(prev.end, cur.end);
      continue;
    }
    // Contractions ('t, 'll, 're, 've, 'm, 's, 'd)
    if (prev && /^'(t|ll|re|ve|m|s|d)$/i.test(cur.word)) {
      prev.word += cur.word;
      prev.end = Math.max(prev.end, cur.end);
      continue;
    }
    // Hyphenated words: life + - + changing -> life-changing
    if (prev && cur.word === '-' && i + 1 < rawWords.length) {
      const nxt = rawWords[i + 1];
      prev.word += `-${nxt.word.trim()}`;
      prev.end = Math.max(prev.end, nxt.end);
      i++;
      continue;
    }
    // Thousands separator: 1 + , + 000 -> 1,000
    if (prev && /\d$/.test(prev.word) && cur.word === ',' && i + 1 < rawWords.length && /^\d+$/.test(rawWords[i + 1].word.trim())) {
      const nxt = rawWords[i + 1];
      prev.word += `,${nxt.word.trim()}`;
      prev.end = Math.max(prev.end, nxt.end);
      i++;
      continue;
    }

    merged.push(cur);
  }

  // Fix zero-duration words (start === end) by spreading evenly until next valid timestamp
  for (let i = 0; i < merged.length; i++) {
    if (merged[i].end > merged[i].start) continue;
    let j = i;
    while (j < merged.length && merged[j].end <= merged[j].start) j++;
    const windowStart = merged[i].start;
    const windowEnd = j < merged.length ? Math.max(windowStart + 0.15 * (j - i), merged[j].start) : windowStart + 0.25 * (j - i);
    const step = (windowEnd - windowStart) / (j - i);
    for (let k = i; k < j; k++) {
      merged[k].start = Number((windowStart + (k - i) * step).toFixed(3));
      merged[k].end = Number((windowStart + (k - i + 1) * step).toFixed(3));
    }
    i = j - 1;
  }

  return merged;
}

function normalizeTakeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function takeSimilarity(aText: string, bText: string): number {
  const a = normalizeTakeWords(aText);
  const b = normalizeTakeWords(bText);
  if (a.length < 2 || b.length < 2) return 0;
  // Prefix overlap on first 3 words
  const prefixLen = Math.min(3, a.length, b.length);
  let prefixMatch = 0;
  for (let k = 0; k < prefixLen; k++) {
    if (a[k] === b[k]) prefixMatch++;
  }
  const prefixRatio = prefixMatch / prefixLen;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const tok of setA) if (setB.has(tok)) inter++;
  const jaccard = inter / Math.max(1, setA.size + setB.size - inter);
  return Math.max(jaccard, prefixRatio >= 1 ? 0.65 : 0);
}

export function dedupeRepeatedTakes(segments: ReelSegment[]): ReelSegment[] {
  if (segments.length <= 1) return segments;
  const drop = new Set<number>();

  for (let i = 0; i < segments.length; i++) {
    if (drop.has(i)) continue;
    // Check 2-segment window first: [i, i+1] vs [j, j+1]
    if (i + 3 < segments.length) {
      const aPair = `${segments[i].text} ${segments[i + 1].text}`;
      for (const j of [i + 2, i + 3]) {
        if (j + 1 >= segments.length) continue;
        const bPair = `${segments[j].text} ${segments[j + 1].text}`;
        if (takeSimilarity(aPair, bPair) >= 0.55) {
          drop.add(i);
          drop.add(i + 1);
          break;
        }
      }
      if (drop.has(i)) continue;
    }
    // Check 1-segment window: i vs j in [i+1..i+3]
    for (let j = i + 1; j <= Math.min(segments.length - 1, i + 3); j++) {
      if (takeSimilarity(segments[i].text, segments[j].text) >= 0.55) {
        drop.add(i);
        break;
      }
    }
  }

  return segments.filter((_, idx) => !drop.has(idx));
}

export function clampSegmentOverlaps(segments: ReelSegment[]): ReelSegment[] {
  const out = segments.map((s) => ({ ...s }));
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].file === out[i + 1].file && out[i].end > out[i + 1].start) {
      const mid = Number(((out[i].end + out[i + 1].start) / 2).toFixed(3));
      out[i].end = mid;
      out[i + 1].start = mid;
    }
  }
  return out;
}

export function interpolateWordTimestamps(segments: ReelSegment[]): ReelWord[] {
  const words: ReelWord[] = [];
  let cursor = 0;
  for (const seg of segments) {
    const dur = Math.max(0.1, seg.end - seg.start);
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      for (const w of seg.words) {
        const wStart = Math.max(seg.start, w.start) - seg.start + cursor;
        const wEnd = Math.min(seg.end, Math.max(w.start + 0.02, w.end)) - seg.start + cursor;
        words.push({
          word: w.word.trim(),
          start: Number(Math.max(cursor, wStart).toFixed(3)),
          end: Number(Math.min(cursor + dur, wEnd).toFixed(3)),
        });
      }
      cursor += dur;
      continue;
    }
    const text = (seg.caption ?? seg.text ?? '').trim();
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      cursor += dur;
      continue;
    }
    const totalChars = Math.max(1, tokens.reduce((sum, tok) => sum + tok.length, 0));
    let localCursor = cursor;
    for (const tok of tokens) {
      const share = (tok.length / totalChars) * dur;
      words.push({
        word: tok,
        start: Number(localCursor.toFixed(3)),
        end: Number((localCursor + share).toFixed(3)),
      });
      localCursor += share;
    }
    cursor += dur;
  }
  return mergeWordTokens(words);
}

const CALLOUT_TRAILING_STOPWORDS = new Set(['OF', 'THE', 'IN', 'AND', 'TO', 'FOR', 'A', 'AN']);

function truncateAtWord(text: string, maxChars = 65): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 16 ? sliced.slice(0, lastSpace) : sliced).trim();
}

export function extractCalloutsFromWords(words: ReelWord[]): ReelCallout[] {
  const callouts: ReelCallout[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/\d|%|\$/.test(w.word)) {
      const cleanedFirst = w.word.replace(/[.,!?]+$/g, '');
      const next = words[i + 1];
      const nextClean = next ? next.word.replace(/[.,!?]+$/g, '') : '';
      const useNext =
        nextClean.length > 0 &&
        !/[.,!?]$/.test(w.word) &&
        !CALLOUT_TRAILING_STOPWORDS.has(nextClean.toUpperCase());
      const text = useNext ? `${cleanedFirst} ${nextClean}` : cleanedFirst;
      callouts.push({
        text: text.toUpperCase(),
        start: w.start,
        end: Math.max(w.end, useNext && next ? next.end : w.end + 0.8),
      });
    }
  }
  return callouts.slice(0, 6);
}

export function buildPreviewFilterGraph(opts: {
  voicePreset?: VoicePreset;
  hasMusic?: boolean;
  hasSfx?: boolean;
  hasOverlay?: boolean;
  enableOverlays?: boolean;
  enableTransitions?: boolean;
}): { videoFilter: string; audioFilter: string } {
  const baseVideo = 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1';
  const videoFilter =
    opts.hasOverlay && opts.enableOverlays !== false
      ? `${baseVideo}[vbase];[ov][vbase]blend=all_mode=screen:all_opacity=0.22`
      : baseVideo;
  const voiceChain = buildVoicePresetFilter(opts.voicePreset ?? 'reel_punchy');
  if (opts.hasMusic && opts.hasSfx) {
    return {
      videoFilter,
      audioFilter: `[0:a]${voiceChain},asplit=2[vo_sc][vo_mix];[1:a]volume=0.18[mus];[mus][vo_sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=250[mus_duck];[2:a]adelay=150|150,volume=0.22[sfx];[vo_mix][mus_duck][sfx]amix=inputs=3:duration=first[aout]`,
    };
  }
  if (opts.hasMusic) {
    return {
      videoFilter,
      audioFilter: `[0:a]${voiceChain},asplit=2[vo_sc][vo_mix];[1:a]volume=0.18[mus];[mus][vo_sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=250[mus_duck];[vo_mix][mus_duck]amix=inputs=2:duration=first[aout]`,
    };
  }
  if (opts.hasSfx) {
    return {
      videoFilter,
      audioFilter: `[0:a]${voiceChain}[vo];[1:a]adelay=150|150,volume=0.22[sfx];[vo][sfx]amix=inputs=2:duration=first[aout]`,
    };
  }
  return {
    videoFilter,
    audioFilter: `[0:a]${voiceChain}[aout]`,
  };
}

export function buildVoicePresetFilter(preset: VoicePreset = 'reel_punchy'): string {
  switch (preset) {
    case 'podcast_warm':
      return 'highpass=f=80,afftdn=nf=-25,equalizer=f=180:t=q:w=1.2:g=2.5,equalizer=f=3500:t=q:w=1.5:g=1.5,acompressor=threshold=-20dB:ratio=3:attack=10:release=120,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=7';
    case 'voice_clean':
      return 'highpass=f=80,afftdn=nf=-28,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=100,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=7';
    case 'reel_punchy':
    default:
      return 'highpass=f=80,afftdn=nf=-24,equalizer=f=220:t=q:w=1.5:g=1.5,equalizer=f=4000:t=q:w=1.2:g=3,acompressor=threshold=-18dB:ratio=4:attack=5:release=80,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=7';
  }
}

export interface Fcp7XmlOptions {
  enableZooms?: boolean;
  enableTransitions?: boolean;
  captionStyle?: CaptionStyle;
  sfxFile?: string | null;
  musicFile?: string | null;
  overlayFile?: string | null;
  captionsOverlayFile?: string | null;
}

export interface EditReelResult {
  ok: boolean;
  summary: string;
  clipsCount?: number;
  cutsCount?: number;
  totalDurationSec?: number;
  xmlPath?: string;
  srtPath?: string;
  planPath?: string;
  previewPath?: string;
  captionsOverlayPath?: string;
  finalPath?: string;
}

export function resolveReelFolder(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/');
  const home = os.homedir();
  const aliases: Array<[RegExp, string]> = [
    [/^(desktop|pulpit)(\/|$)/i, path.join(home, 'Desktop')],
    [/^(downloads|pobrane)(\/|$)/i, path.join(home, 'Downloads')],
    [/^(videos|wideo)(\/|$)/i, path.join(home, 'Videos')],
    [/^(documents|dokumenty)(\/|$)/i, path.join(home, 'Documents')],
  ];
  for (const [re, base] of aliases) {
    if (re.test(cleaned)) {
      const rest = cleaned.replace(re, '').replace(/^\/+/, '');
      return rest ? path.join(base, rest) : base;
    }
  }
  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(home, rawPath);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function toFileUrlLocalhost(absPath: string): string {
  const normalized = path.resolve(absPath).replace(/\\/g, '/');
  const encoded = normalized
    .split('/')
    .map((part, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(part) ? part : encodeURIComponent(part)))
    .join('/');
  return normalized.startsWith('/') ? `file://localhost${encoded}` : `file://localhost/${encoded}`;
}

export function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(Math.min(999, ms), 3)}`;
}

export function buildSrt(segments: ReelSegment[]): string {
  let cursor = 0;
  const lines: string[] = [];
  segments.forEach((seg, idx) => {
    const dur = Math.max(0.05, seg.end - seg.start);
    const caption = (seg.caption ?? seg.text ?? '').trim();
    const startStr = formatSrtTime(cursor);
    const endStr = formatSrtTime(cursor + dur);
    cursor += dur;
    if (caption) {
      lines.push(`${idx + 1}\n${startStr} --> ${endStr}\n${caption}\n`);
    }
  });
  return lines.join('\n');
}

export function buildFcp7Xml(
  segments: ReelSegment[],
  clipMetaByFile: Map<string, ReelClipMeta>,
  sequenceName = 'NEXUS_Rolka',
  opts: Fcp7XmlOptions = {},
): string {
  const enableZooms = opts.enableZooms !== false;
  const firstMeta = clipMetaByFile.values().next().value as ReelClipMeta | undefined;
  const rawFps = firstMeta?.fps && firstMeta.fps > 0 ? firstMeta.fps : 30;
  const timebase = Math.round(rawFps);
  const ntsc = Math.abs(rawFps - 29.97) < 0.05 || Math.abs(rawFps - 59.94) < 0.05 ? 'TRUE' : 'FALSE';
  const toFrames = (sec: number) => Math.max(0, Math.round(sec * timebase));

  let timelineCursor = 0;
  const videoItems: string[] = [];
  const audioItems: string[] = [];
  const markers: string[] = [];
  const seenFileIds = new Map<string, string>();

  segments.forEach((seg, i) => {
    const meta = clipMetaByFile.get(seg.file) ?? {
      file: seg.file,
      fileName: path.basename(seg.file),
      durationSec: Math.max(seg.end, 1),
      width: 1080,
      height: 1920,
      fps: timebase,
      sampleRate: 48000,
      audioChannels: 2,
    };
    const inFrame = toFrames(seg.start);
    const outFrame = Math.max(inFrame + 1, toFrames(seg.end));
    const clipLen = outFrame - inFrame;
    const startFrame = timelineCursor;
    const endFrame = startFrame + clipLen;
    timelineCursor = endFrame;

    if (i > 0) {
      const allowTransition = opts.enableTransitions !== false && opts.captionStyle !== 'minimal';
      if (allowTransition) {
        const transFrames = Math.max(2, Math.round(0.15 * timebase));
        videoItems.push(`        <transitionitem>
          <start>${Math.max(0, startFrame - Math.floor(transFrames / 2))}</start>
          <end>${startFrame + Math.ceil(transFrames / 2)}</end>
          <alignment>center</alignment>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <effect>
            <name>Cross Dissolve</name>
            <effectid>Cross Dissolve</effectid>
            <effectcategory>Dissolve</effectcategory>
            <effecttype>transition</effecttype>
            <mediatype>video</mediatype>
          </effect>
        </transitionitem>`);
      }
      markers.push(`    <marker>
      <name>TRANSITION: WHIP_ZOOM</name>
      <comment>SFX: ${seg.sfx ?? 'whoosh'}</comment>
      <in>${startFrame}</in>
      <out>-1</out>
    </marker>`);
    }

    let fileId = seenFileIds.get(seg.file);
    const isFirstFileRef = !fileId;
    if (!fileId) {
      fileId = `file-${seenFileIds.size + 1}`;
      seenFileIds.set(seg.file, fileId);
    }

    const scale = enableZooms && i % 2 === 1 ? 112 : 100;
    const zoomFilter = enableZooms
      ? `<filter>
            <effect>
              <name>Basic Motion</name>
              <effectid>basic</effectid>
              <effectcategory>motion</effectcategory>
              <effecttype>motion</effecttype>
              <mediatype>video</mediatype>
              <parameter>
                <parameterid>scale</parameterid>
                <name>Scale</name>
                <value>${scale}</value>
              </parameter>
            </effect>
          </filter>`
      : '';

    const fileBlock = isFirstFileRef
      ? `<file id="${fileId}">
            <name>${escapeXml(meta.fileName)}</name>
            <pathurl>${escapeXml(toFileUrlLocalhost(meta.file))}</pathurl>
            <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
            <duration>${toFrames(meta.durationSec)}</duration>
            <media>
              <video>
                <samplecharacteristics>
                  <width>${meta.width}</width>
                  <height>${meta.height}</height>
                </samplecharacteristics>
              </video>
              <audio>
                <samplecharacteristics>
                  <depth>16</depth>
                  <samplerate>${meta.sampleRate}</samplerate>
                </samplecharacteristics>
                <channelcount>${meta.audioChannels}</channelcount>
              </audio>
            </media>
          </file>`
      : `<file id="${fileId}"/>`;

    videoItems.push(`        <clipitem id="clipitem-v-${i + 1}">
          <name>${escapeXml(meta.fileName)}</name>
          <duration>${toFrames(meta.durationSec)}</duration>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>${startFrame}</start>
          <end>${endFrame}</end>
          <in>${inFrame}</in>
          <out>${outFrame}</out>
          ${fileBlock}
          ${zoomFilter}
        </clipitem>`);

    audioItems.push(`        <clipitem id="clipitem-a-${i + 1}">
          <name>${escapeXml(meta.fileName)}</name>
          <duration>${toFrames(meta.durationSec)}</duration>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>${startFrame}</start>
          <end>${endFrame}</end>
          <in>${inFrame}</in>
          <out>${outFrame}</out>
          <file id="${fileId}"/>
        </clipitem>`);
  });

  const sfxTrackItems = opts.sfxFile
    ? `        <clipitem id="clipitem-sfx-1">
          <name>${escapeXml(path.basename(opts.sfxFile))}</name>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>0</start>
          <end>${Math.min(timelineCursor, timebase)}</end>
          <in>0</in>
          <out>${Math.min(timelineCursor, timebase)}</out>
          <file id="file-sfx-1">
            <name>${escapeXml(path.basename(opts.sfxFile))}</name>
            <pathurl>${escapeXml(toFileUrlLocalhost(opts.sfxFile))}</pathurl>
          </file>
        </clipitem>`
    : '';

  const musicTrackItems = opts.musicFile
    ? `        <clipitem id="clipitem-music-1">
          <name>${escapeXml(path.basename(opts.musicFile))}</name>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>0</start>
          <end>${timelineCursor}</end>
          <in>0</in>
          <out>${timelineCursor}</out>
          <file id="file-music-1">
            <name>${escapeXml(path.basename(opts.musicFile))}</name>
            <pathurl>${escapeXml(toFileUrlLocalhost(opts.musicFile))}</pathurl>
          </file>
        </clipitem>`
    : '';

  const overlayTrackItems = opts.overlayFile
    ? `        <clipitem id="clipitem-overlay-1">
          <name>${escapeXml(path.basename(opts.overlayFile))}</name>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>0</start>
          <end>${timelineCursor}</end>
          <in>0</in>
          <out>${timelineCursor}</out>
          <file id="file-overlay-1">
            <name>${escapeXml(path.basename(opts.overlayFile))}</name>
            <pathurl>${escapeXml(toFileUrlLocalhost(opts.overlayFile))}</pathurl>
          </file>
        </clipitem>`
    : '';

  const captionsTrackItems = opts.captionsOverlayFile
    ? `        <clipitem id="clipitem-captions-1">
          <name>${escapeXml(path.basename(opts.captionsOverlayFile))}</name>
          <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
          <start>0</start>
          <end>${timelineCursor}</end>
          <in>0</in>
          <out>${timelineCursor}</out>
          <file id="file-captions-1">
            <name>${escapeXml(path.basename(opts.captionsOverlayFile))}</name>
            <pathurl>${escapeXml(toFileUrlLocalhost(opts.captionsOverlayFile))}</pathurl>
          </file>
        </clipitem>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence>
    <name>${escapeXml(sequenceName)}</name>
    <duration>${timelineCursor}</duration>
    <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
${markers.join('\n')}
    <media>
      <video>
        <format>
          <samplecharacteristics>
            <rate><timebase>${timebase}</timebase><ntsc>${ntsc}</ntsc></rate>
            <width>1080</width>
            <height>1920</height>
            <pixelaspectratio>square</pixelaspectratio>
          </samplecharacteristics>
        </format>
        <track name="V1 - Video">
${videoItems.join('\n')}
        </track>
        <track name="V2 - Overlays">
${overlayTrackItems}
        </track>
        <track name="V3 - Captions">
${captionsTrackItems}
        </track>
      </video>
      <audio>
        <track name="A1 - Voice">
${audioItems.join('\n')}
        </track>
        <track name="A2 - SFX">
${sfxTrackItems}
        </track>
        <track name="A3 - Music">
${musicTrackItems}
        </track>
      </audio>
    </media>
  </sequence>
</xmeml>
`;
}

async function probeClip(filePath: string): Promise<ReelClipMeta | null> {
  try {
    const res = await runProcessAsync(
      'ffprobe',
      [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeoutMs: 10_000 },
    );
    if (!res.ok || !res.stdout) return null;
    const data = JSON.parse(res.stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const v = data.streams?.find((s) => s.codec_type === 'video');
    const a = data.streams?.find((s) => s.codec_type === 'audio');
    let fps = 30;
    if (v?.r_frame_rate && v.r_frame_rate.includes('/')) {
      const [num, den] = v.r_frame_rate.split('/').map(Number);
      if (num > 0 && den > 0) fps = Number((num / den).toFixed(3));
    }
    return {
      file: filePath,
      fileName: path.basename(filePath),
      durationSec: Number(data.format?.duration ?? 0) || 0,
      width: v?.width ?? 1080,
      height: v?.height ?? 1920,
      fps,
      sampleRate: Number(a?.sample_rate ?? 48000) || 48000,
      audioChannels: a?.channels ?? 2,
    };
  } catch {
    return null;
  }
}

async function extractWav16k(videoPath: string, wavPath: string): Promise<boolean> {
  const res = await runProcessAsync(
    'ffmpeg',
    ['-y', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wavPath],
    { timeoutMs: 30_000 },
  );
  return res.ok && fs.existsSync(wavPath);
}

async function transcribeWithWhisper(
  wavPath: string,
  language: ReelLanguage = 'auto',
): Promise<Array<{ start: number; end: number; text: string; words?: ReelWord[] }>> {
  try {
    const buf = fs.readFileSync(wavPath);
    const form = new FormData();
    form.append('file', new Blob([buf], { type: 'audio/wav' }), 'clip.wav');
    form.append('language', language);
    form.append('response_format', 'verbose_json');
    const res = await fetch(WHISPER_SERVER_URL, { method: 'POST', body: form });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      language?: string;
      segments?: Array<{
        start?: number;
        end?: number;
        text?: string;
        words?: Array<{ word?: string; start?: number; end?: number }>;
      }>;
      words?: Array<{ word?: string; start?: number; end?: number }>;
      text?: string;
    };
    if (data.language) {
      console.info('[reels-editor] whisper_language', JSON.stringify({ requested: language, detected: data.language }));
    }
    const topWords: ReelWord[] = Array.isArray(data.words)
      ? data.words
          .map((w) => ({
            word: String(w.word ?? '').trim(),
            start: Number(w.start ?? 0),
            end: Number(w.end ?? 0),
          }))
          .filter((w) => w.word.length > 0 && w.end >= w.start)
      : [];
    if (Array.isArray(data.segments) && data.segments.length > 0) {
      return data.segments
        .map((s) => {
          const sStart = Number(s.start ?? 0);
          const sEnd = Number(s.end ?? 0);
          const segWords = Array.isArray(s.words)
            ? s.words
                .map((w) => ({
                  word: String(w.word ?? '').trim(),
                  start: Number(w.start ?? 0),
                  end: Number(w.end ?? 0),
                }))
                .filter((w) => w.word.length > 0 && w.end >= w.start)
            : topWords.filter((w) => w.start >= sStart - 0.05 && w.end <= sEnd + 0.05);
          return {
            start: sStart,
            end: sEnd,
            text: String(s.text ?? '').trim(),
            ...(segWords.length > 0 ? { words: segWords } : {}),
          };
        })
        .filter((s) => s.end > s.start && s.text.length > 0);
    }
    return [];
  } catch {
    return [];
  }
}

async function pickEdlWithGroq(
  allSegments: ReelSegment[],
  targetDurationSec: number,
): Promise<ReelSegment[] | null> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey || allSegments.length === 0) return null;
  const listText = allSegments
    .map((s, i) => `[${i}] ${s.fileName} (${s.start.toFixed(2)}s-${s.end.toFixed(2)}s): ${s.text}`)
    .join('\n');
  try {
    const res = await fetch(GROQ_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        temperature: 0.2,
        max_tokens: 1024,
        messages: [
          {
            role: 'system',
            content: `Jesteś montażystą rolek/Shorts. Wybierz najlepsze fragmenty do rolki ok. ${targetDurationSec} s. Zacznij od najmocniejszego hooka, wytnij powtórki i zająknięcia. Gdy mówca powtarza to samo zdanie lub bardzo podobny początek 2–3 razy z rzędu (próby / czytanie z notatek), wyklucz wcześniejsze próby i wybierz ZAWSZE OSTATNI pełny, płynny dubel tego zdania. Usuwaj też długie pauzy, poprawki, zająknięcia i puste końcówki. Dla każdego segmentu możesz opcjonalnie dobrać sfx: "whoosh" | "pop" | "riser" | "hit" | "ding" | "none". Zwróć WYŁĄCZNIE czysty JSON: [{"file":"nazwa_pliku","start":1.2,"end":5.8,"caption":"krótki napis","sfx":"whoosh"}]`,
          },
          { role: 'user', content: listText },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? '';
    const match = content.match(/\[[\s\S]*\]/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]) as Array<{
      file?: string;
      start?: number;
      end?: number;
      caption?: string;
      sfx?: SegmentSfxCue;
    }>;
    const byName = new Map(allSegments.map((s) => [s.fileName, s.file]));
    const picked: ReelSegment[] = [];
    for (const item of parsed) {
      const file = byName.get(String(item.file ?? ''));
      const start = Number(item.start);
      const end = Number(item.end);
      if (file && Number.isFinite(start) && Number.isFinite(end) && end > start) {
        picked.push({
          file,
          fileName: path.basename(file),
          start,
          end,
          text: String(item.caption ?? '').trim(),
          caption: String(item.caption ?? '').trim(),
          ...(item.sfx ? { sfx: item.sfx } : {}),
        });
      }
    }
    return picked.length > 0 ? picked : null;
  } catch {
    return null;
  }
}

export async function editReel(input: EditReelInput): Promise<EditReelResult> {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — przerwano montaż rolki.' };
  }
  const folder = resolveReelFolder(input.folderPath);
  if (!fs.existsSync(folder)) {
    return { ok: false, summary: `Nie znaleziono folderu z klipami: ${folder}` };
  }

  const videoFiles = fs
    .readdirSync(folder)
    .filter((name) => VIDEO_EXT_RE.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => path.join(folder, name));

  if (videoFiles.length === 0) {
    return { ok: false, summary: `Brak plików wideo (.mp4, .mov, .mkv, .webm) w folderze: ${folder}` };
  }

  const outDir = input.outputDir ? resolveReelFolder(input.outputDir) : folder;
  fs.mkdirSync(outDir, { recursive: true });
  const targetDurationSec = input.targetDurationSec ?? 45;
  const clipMetaByFile = new Map<string, ReelClipMeta>();
  const allSegments: ReelSegment[] = [];
  const tempWavs: string[] = [];

  try {
    for (const file of videoFiles) {
      if (killSwitch.isStopped()) {
        return { ok: false, summary: 'Przerwano montaż przez Emergency Stop.' };
      }
      const meta = await probeClip(file);
      if (!meta) continue;
      clipMetaByFile.set(file, meta);

      const tmpWav = path.join(os.tmpdir(), `nexus-reel-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`);
      tempWavs.push(tmpWav);
      if (!(await extractWav16k(file, tmpWav))) {
        allSegments.push({
          file,
          fileName: meta.fileName,
          start: 0,
          end: Math.max(0.5, meta.durationSec),
          text: '',
        });
        continue;
      }

      const whisperSegs = await transcribeWithWhisper(tmpWav, input.language ?? 'auto');
      if (whisperSegs.length > 0) {
        for (const ws of whisperSegs) {
          const padStart = Math.max(0, ws.start - 0.12);
          const padEnd = Math.min(meta.durationSec || ws.end, ws.end + 0.12);
          allSegments.push({
            file,
            fileName: meta.fileName,
            start: padStart,
            end: padEnd,
            text: ws.text,
            caption: ws.text,
            ...(ws.words && ws.words.length > 0 ? { words: ws.words } : {}),
          });
        }
      } else {
        allSegments.push({
          file,
          fileName: meta.fileName,
          start: 0,
          end: Math.max(0.5, meta.durationSec),
          text: '',
        });
      }
    }

    const rawPicked = (await pickEdlWithGroq(allSegments, targetDurationSec)) ?? allSegments;
    const picked = clampSegmentOverlaps(dedupeRepeatedTakes(rawPicked));
    const totalDurationSec = Number(
      picked.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0).toFixed(2),
    );

    const assets = scanAssetLibrary();
    const enableSfx = input.enableSfx !== false;
    const musicMood: MusicMood = input.musicMood ?? 'chill';
    const captionStyle: CaptionStyle = input.captionStyle ?? 'minimal';

    // In minimal style, meme and retro_8bit SFX are opt-in only (excluded from auto-pick)
    const sfxFile = enableSfx
      ? assets.sfx.whoosh[0] ??
        assets.sfx.pop[0] ??
        assets.sfx.hit[0] ??
        assets.sfx.ding[0] ??
        assets.sfx.foley[0] ??
        assets.sfx.riser[0] ??
        assets.sfx.glitch[0] ??
        assets.sfx.ambience[0] ??
        assets.sfx.other[0] ??
        null
      : null;

    let musicFile: string | null = null;
    if (musicMood !== 'none') {
      const moodCandidates: MusicFolderMood[] =
        musicMood === 'chill'
          ? ['emotional', 'vibe', 'royalty_free', 'other']
          : musicMood === 'energetic'
            ? ['badass', 'cool', 'royalty_free', 'other']
            : musicMood === 'cinematic'
              ? ['emotional', 'scary', 'royalty_free', 'other']
              : [musicMood, 'royalty_free', 'other'];
      for (const cand of moodCandidates) {
        if (assets.music[cand]?.[0]) {
          musicFile = assets.music[cand][0];
          break;
        }
      }
      if (musicFile && !/royalty[_\s-]*free/i.test(musicFile)) {
        console.warn('[reels-editor] music_non_royalty_free', JSON.stringify({ musicFile, musicMood }));
      }
    }

    const overlayFile =
      assets.overlayCategories.grain[0] ??
      assets.overlayCategories.light_leak[0] ??
      assets.overlayCategories.curated[0] ??
      assets.overlays[0] ??
      null;

    const proTransitions = [
      ...assets.transitions.film_burn,
      ...assets.transitions.luma_wipe,
      ...assets.transitions.video_trans,
    ].filter((f) => /PRO_Trans_/i.test(path.basename(f)));
    const allTransitions =
      proTransitions.length > 0
        ? proTransitions
        : [...assets.transitions.film_burn, ...assets.transitions.luma_wipe, ...assets.transitions.video_trans];
    const selectedTransitions = picked.slice(1).map((seg, idx) => ({
      atSec: seg.start,
      file: allTransitions.length > 0 ? allTransitions[idx % allTransitions.length] : null,
    })).filter((t) => t.file !== null);

    const xmlPath = path.join(outDir, 'rolka.xml');
    const srtPath = path.join(outDir, 'rolka.srt');
    const planPath = path.join(outDir, 'rolka_plan.json');
    const words = interpolateWordTimestamps(picked);
    const icons = matchIconsToWords(words, assets.icons);
    const callouts = extractCalloutsFromWords(words);
    const scenes = buildStoryboardScenes(picked);

    const renderPreview = input.renderPreview !== false;
    const renderCaptionsOverlay = input.renderCaptionsOverlay !== false;

    let captionsOverlayPath: string | undefined;
    if (renderCaptionsOverlay) {
      const remotionDir = path.resolve(process.cwd(), 'reels-templates');
      if (!fs.existsSync(path.join(remotionDir, 'node_modules'))) {
        console.warn('[reels-editor] remotion_skipped', JSON.stringify({ reason: 'missing_node_modules', remotionDir }));
      } else {
        const targetOverlay = path.join(outDir, 'rolka_captions.webm');
        const propsPayload = JSON.stringify({
          durationSec: Math.max(1, totalDurationSec),
          style: captionStyle,
          transparentBg: true,
          words,
          icons,
          callouts,
          scenes,
        });
        const remCli = path.join(remotionDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
        const remArgs = [
          'render',
          'src/index.ts',
          'DynamicReel',
          targetOverlay,
          '--codec=vp8',
          '--props',
          propsPayload,
        ];
        console.info('[reels-editor] remotion_started', JSON.stringify({ targetOverlay, style: captionStyle, viaNode: fs.existsSync(remCli) }));
        const remRes = fs.existsSync(remCli)
          ? await runProcessAsync(process.execPath, [remCli, ...remArgs], {
              cwd: remotionDir,
              timeoutMs: 180_000,
            })
          : await runProcessAsync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['remotion', ...remArgs], {
              cwd: remotionDir,
              timeoutMs: 180_000,
            });
        if (remRes.ok && fs.existsSync(targetOverlay)) {
          captionsOverlayPath = targetOverlay;
          console.info('[reels-editor] remotion_completed', JSON.stringify({ targetOverlay }));
        } else {
          console.error(
            '[reels-editor] remotion_failed',
            JSON.stringify({
              status: remRes.code,
              timedOut: remRes.timedOut,
              aborted: remRes.aborted,
              stderr: remRes.stderr?.slice(-800),
            }),
          );
        }
      }
    }

    fs.writeFileSync(
      xmlPath,
      buildFcp7Xml(picked, clipMetaByFile, 'NEXUS_Rolka', {
        enableZooms: input.enableZooms,
        enableTransitions: input.enableTransitions,
        captionStyle,
        sfxFile,
        musicFile,
        overlayFile,
        captionsOverlayFile: captionsOverlayPath ?? null,
      }),
      'utf8',
    );
    fs.writeFileSync(srtPath, buildSrt(picked), 'utf8');
    fs.writeFileSync(
      planPath,
      JSON.stringify(
        {
          targetDurationSec,
          totalDurationSec,
          captionStyle,
          sfxFile,
          musicFile,
          overlayFile,
          captionsOverlayPath: captionsOverlayPath ?? null,
          transitions: selectedTransitions,
          fonts: assets.fonts,
          verticalBackgroundsCount: assets.verticalBackgrounds.length,
          icons,
          callouts,
          storyboard: scenes,
          scenes,
          cuts: picked,
          words,
        },
        null,
        2,
      ),
      'utf8',
    );

    let previewPath: string | undefined;
    if (renderPreview && picked.length > 0) {
      const targetPreview = path.join(outDir, 'rolka_preview.mp4');
      const hasMusic = Boolean(musicFile && fs.existsSync(musicFile));
      const hasSfx = Boolean(sfxFile && fs.existsSync(sfxFile));
      const { videoFilter, audioFilter } = buildPreviewFilterGraph({
        voicePreset: input.voicePreset,
        hasMusic,
        hasSfx,
      });

      const baseArgs = ['-y'];
      const concatLabels: string[] = [];
      const trimChains: string[] = [];
      picked.forEach((seg, idx) => {
        baseArgs.push('-ss', String(seg.start), '-to', String(seg.end), '-i', seg.file);
        trimChains.push(`[${idx}:v]${videoFilter}[v${idx}];[${idx}:a]asetpts=PTS-STARTPTS[a${idx}]`);
        concatLabels.push(`[v${idx}][a${idx}]`);
      });
      const musicIdx = picked.length;
      if (hasMusic && musicFile) {
        baseArgs.push('-stream_loop', '-1', '-i', musicFile);
      }
      const sfxIdx = hasMusic ? picked.length + 1 : picked.length;
      if (hasSfx && sfxFile) {
        baseArgs.push('-i', sfxFile);
      }
      const adjustedAudio = audioFilter
        .replace(/\[0:a\]/g, '[acat]')
        .replace(/\[1:a\]/g, `[${hasMusic ? musicIdx : sfxIdx}:a]`)
        .replace(/\[2:a\]/g, `[${sfxIdx}:a]`);
      const filterComplex = `${trimChains.join(';')};${concatLabels.join('')}concat=n=${picked.length}:v=1:a=1[vout][acat];${adjustedAudio}`;

      baseArgs.push(
        '-filter_complex', filterComplex,
        '-map', '[vout]',
        '-map', '[aout]',
        '-t', totalDurationSec.toFixed(3),
      );
      const nvencRes = await runProcessAsync('ffmpeg', [...baseArgs, '-c:v', 'h264_nvenc', '-c:a', 'aac', targetPreview], {
        timeoutMs: 120_000,
      });
      if (nvencRes.ok && fs.existsSync(targetPreview)) {
        previewPath = targetPreview;
        const pMeta = await probeClip(targetPreview);
        console.info('[reels-editor] ffmpeg_preview_completed', JSON.stringify({ encoder: 'h264_nvenc', durationSec: pMeta?.durationSec, expectedSec: totalDurationSec }));
      } else {
        const cpuRes = await runProcessAsync('ffmpeg', [...baseArgs, '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-c:a', 'aac', targetPreview], {
          timeoutMs: 120_000,
        });
        if (cpuRes.ok && fs.existsSync(targetPreview)) {
          previewPath = targetPreview;
          const pMeta = await probeClip(targetPreview);
          console.info('[reels-editor] ffmpeg_preview_completed', JSON.stringify({ encoder: 'libx264', durationSec: pMeta?.durationSec, expectedSec: totalDurationSec }));
        } else {
          console.error('[reels-editor] ffmpeg_preview_failed', JSON.stringify({ status: cpuRes.code, stderr: cpuRes.stderr?.slice(-800) }));
        }
      }
    }

    let finalPath: string | undefined;
    if (previewPath && captionsOverlayPath) {
      const targetFinal = path.join(outDir, 'rolka_final.mp4');
      const compositeArgs = [
        '-y',
        '-i', previewPath,
        '-c:v', 'libvpx',
        '-i', captionsOverlayPath,
        '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto[vout]',
        '-map', '[vout]',
        '-map', '0:a?',
        '-shortest',
      ];
      const nvencFinal = await runProcessAsync('ffmpeg', [...compositeArgs, '-c:v', 'h264_nvenc', '-c:a', 'copy', targetFinal], {
        timeoutMs: 90_000,
      });
      if (nvencFinal.ok && fs.existsSync(targetFinal)) {
        finalPath = targetFinal;
      } else {
        const cpuFinal = await runProcessAsync(
          'ffmpeg',
          [...compositeArgs, '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-c:a', 'copy', targetFinal],
          { timeoutMs: 90_000 },
        );
        if (cpuFinal.ok && fs.existsSync(targetFinal)) {
          finalPath = targetFinal;
        }
      }
    }

    try {
      const child = spawn('explorer.exe', [outDir], { windowsHide: false, detached: true, stdio: 'ignore' });
      child.unref();
    } catch {
      // Non-fatal
    }

    return {
      ok: true,
      summary: `Gotowa rolka: ${videoFiles.length} klipów, ${picked.length} cięć (${totalDurationSec} s). Zapisano rolka.xml, rolka.srt${finalPath ? ' i rolka_final.mp4' : ''} w ${outDir}.`,
      clipsCount: videoFiles.length,
      cutsCount: picked.length,
      totalDurationSec,
      xmlPath,
      srtPath,
      planPath,
      previewPath,
      captionsOverlayPath,
      finalPath,
    };
  } finally {
    for (const wav of tempWavs) {
      try {
        if (fs.existsSync(wav)) fs.unlinkSync(wav);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
