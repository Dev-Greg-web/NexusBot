import { readFileSync } from 'node:fs';
import path from 'node:path';

export type ArtifactFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'md';
export type HeroVariant = 'dark_gradient_mesh' | 'split_cover_accent' | 'clean_light_editorial' | 'geometric_corner_band';
export type SectionVariant = 'pill_number' | 'accent_bar' | 'outlined_badge';
export type CardsVariant = 'icon_grid_2x3' | 'accent_top_strip' | 'compact_horizontal_rows';
export type XlsxScope = 'compact' | 'standard' | 'full';

export type WatermarkPosition =
  | 'diagonal_center'
  | 'horizontal_center'
  | 'top_header'
  | 'bottom_footer'
  | 'side_left'
  | 'side_right'
  | 'corner_tl'
  | 'corner_tr'
  | 'corner_bl'
  | 'corner_br';

export type WatermarkSizePreset = 'small' | 'medium' | 'large';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  sizePreset?: WatermarkSizePreset;
  scale?: number; // font size pt or multiplier
  opacity: number; // 0.03 - 0.60
  rotation: number; // -90 to 90 deg
  replaceFooter?: boolean;
}

export interface ArtifactTheme {
  id: string;
  name: string;
  mood: string;
  keywords: string[];
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  border: string;
  insight: string;
  warning: string;
  decision: string;
  risk: string;
  headingFont: string;
  bodyFont: string;
}

export interface ArtifactLayoutChoice {
  themeId: string;
  theme: ArtifactTheme;
  heroVariant: HeroVariant;
  sectionVariant: SectionVariant;
  cardsVariant: CardsVariant;
}

export interface ArtifactSpec {
  topic: string;
  format: ArtifactFormat;
  title: string;
  subtitle?: string;
  badge?: string;
  theme?: string;
  heroVariant?: HeroVariant;
  sectionVariant?: SectionVariant;
  cardsVariant?: CardsVariant;
  language?: string;
  targetPages?: number;
  xlsxScope?: XlsxScope;
  includeSources?: boolean;
  includeFooter?: boolean;
  footerText?: string;
  watermark?: WatermarkConfig;
  kpis?: Array<{ label: string; value: string; delta?: string }>;
  sections?: Array<Record<string, unknown>>;
  tables?: Array<{ name?: string; headers: string[]; rows: Array<Array<string | number>>; columnFormats?: string[]; summaryRow?: string[] }>;
  charts?: Array<Record<string, unknown>>;
  cards?: Array<{ title: string; description: string; gain?: string; color?: string }>;
  roadmap?: Array<{ step: string; detail: string }>;
  sources?: Array<{ id?: string; title: string; url?: string }>;
  interactiveHtml?: string;
  outputPath?: string;
}

interface ThemeRegistryJson {
  defaultTheme: string;
  layoutVariants: { hero: HeroVariant[]; section: SectionVariant[]; cards: CardsVariant[] };
  themes: ArtifactTheme[];
}

let cachedRegistry: ThemeRegistryJson | null = null;
let autoRotationCounter = 0;

function loadRegistry(): ThemeRegistryJson {
  if (cachedRegistry) return cachedRegistry;
  const jsonPath = path.resolve(process.cwd(), 'scripts', 'artifact_themes.json');
  const raw = JSON.parse(readFileSync(jsonPath, 'utf8')) as ThemeRegistryJson;
  cachedRegistry = raw;
  return raw;
}

export function listArtifactThemes(): ArtifactTheme[] {
  return loadRegistry().themes;
}

export function getArtifactTheme(themeId?: string | null): ArtifactTheme {
  const reg = loadRegistry();
  const key = String(themeId ?? '').trim().toLowerCase();
  return reg.themes.find((t) => t.id === key) ?? reg.themes[0];
}

export function getDefaultWatermarkRotation(position: WatermarkPosition): number {
  switch (position) {
    case 'diagonal_center': return -32;
    case 'side_left': return -90;
    case 'side_right': return 90;
    default: return 0;
  }
}

export function getDefaultWatermarkOpacity(position: WatermarkPosition): number {
  if (position === 'diagonal_center' || position === 'horizontal_center') return 0.06;
  return 0.35;
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Deterministic + anti-clone layout resolver.
 * Scores themes by topic keywords and rotates layout variants so consecutive
 * documents never look identical.
 */
export function resolveArtifactLayout(
  topic: string,
  requestedTheme?: string | null,
  options?: { sequenceIndex?: number; usedSignatures?: Set<string> },
): ArtifactLayoutChoice {
  const reg = loadRegistry();
  const cleanTopic = String(topic ?? '').toLowerCase();
  const seq = options?.sequenceIndex ?? autoRotationCounter++;
  const req = String(requestedTheme ?? 'auto').trim().toLowerCase();

  let chosenTheme: ArtifactTheme;
  if (req && req !== 'auto') {
    chosenTheme = getArtifactTheme(req);
  } else {
    const scored = reg.themes.map((t, idx) => {
      let score = 0;
      for (const kw of t.keywords) {
        if (cleanTopic.includes(kw.toLowerCase())) score += 2;
      }
      return { theme: t, score, idx };
    });
    const maxScore = Math.max(...scored.map((s) => s.score));
    const pool = maxScore > 0 ? scored.filter((s) => s.score === maxScore) : scored;
    const pick = pool[(stableHash(cleanTopic) + seq) % pool.length];
    chosenTheme = pick.theme;
  }

  const h = stableHash(`${cleanTopic}|${chosenTheme.id}`);
  let heroVariant = reg.layoutVariants.hero[(h + seq) % reg.layoutVariants.hero.length];
  let sectionVariant = reg.layoutVariants.section[(h + seq * 3) % reg.layoutVariants.section.length];
  let cardsVariant = reg.layoutVariants.cards[(h + seq * 5) % reg.layoutVariants.cards.length];

  if (options?.usedSignatures) {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const sig = `${chosenTheme.id}:${heroVariant}:${sectionVariant}:${cardsVariant}`;
      if (!options.usedSignatures.has(sig)) {
        options.usedSignatures.add(sig);
        break;
      }
      heroVariant = reg.layoutVariants.hero[(h + seq + attempt) % reg.layoutVariants.hero.length];
      sectionVariant = reg.layoutVariants.section[(h + seq + attempt * 2) % reg.layoutVariants.section.length];
      cardsVariant = reg.layoutVariants.cards[(h + seq + attempt * 3) % reg.layoutVariants.cards.length];
    }
  }

  return { themeId: chosenTheme.id, theme: chosenTheme, heroVariant, sectionVariant, cardsVariant };
}

export function resetAutoRotationForTests(): void {
  autoRotationCounter = 0;
}

export function buildAutoFooterText(title: string, language = 'pl'): string {
  const now = new Date();
  const locale = language.toLowerCase().startsWith('en')
    ? 'en-US'
    : language.toLowerCase().startsWith('de')
      ? 'de-DE'
      : language.toLowerCase().startsWith('es')
        ? 'es-ES'
        : language.toLowerCase().startsWith('fr')
          ? 'fr-FR'
          : 'pl-PL';
  const monthYear = now.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const cleanTitle = (title || 'Dokument').trim().slice(0, 72);
  return `${cleanTitle} — ${monthYear}`;
}
