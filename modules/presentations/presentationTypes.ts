export type SlideLayoutType =
  | 'hero'
  | 'split'
  | 'image_text'
  | 'comparison'
  | 'timeline'
  | 'process_diagram'
  | 'statistics'
  | 'cards'
  | 'infographic'
  | 'chart'
  | 'quote'
  | 'conclusion'
  | 'sources';

export const ALL_SLIDE_LAYOUTS: readonly SlideLayoutType[] = [
  'hero',
  'split',
  'image_text',
  'comparison',
  'timeline',
  'process_diagram',
  'statistics',
  'cards',
  'infographic',
  'chart',
  'quote',
  'conclusion',
  'sources',
] as const;

export type PresentationSourcesMode = 'with_sources' | 'without_sources';

export interface PresentationSourceEntry {
  id?: string;
  title: string;
  url: string;
  publisher?: string;
  note?: string;
}

export type PresentationThemeId =
  | 'executive_navy'
  | 'editorial_warm'
  | 'tech_slate'
  | 'emerald_modern'
  | 'crimson_bold';

export interface PresentationPalette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  primary: string;
  secondary: string;
  accent: string;
  textPrimary: string;
  textSecondary: string;
  textOnPrimary: string;
  border: string;
  headingFont: string;
  bodyFont: string;
}

export const PRESENTATION_THEMES: Record<PresentationThemeId, PresentationPalette> = {
  executive_navy: {
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceAlt: '#EEF2F7',
    primary: '#0F2544',
    secondary: '#1E4E79',
    accent: '#D97706',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textOnPrimary: '#FFFFFF',
    border: '#CBD5E1',
    headingFont: 'Segoe UI',
    bodyFont: 'Segoe UI',
  },
  editorial_warm: {
    bg: '#FAF7F2',
    surface: '#FFFFFF',
    surfaceAlt: '#F2ECE1',
    primary: '#2C241E',
    secondary: '#5C4B3B',
    accent: '#C2410C',
    textPrimary: '#1F1A17',
    textSecondary: '#57534E',
    textOnPrimary: '#FAF7F2',
    border: '#D6CFC4',
    headingFont: 'Georgia',
    bodyFont: 'Segoe UI',
  },
  tech_slate: {
    bg: '#0B1220',
    surface: '#141E33',
    surfaceAlt: '#1B2945',
    primary: '#38BDF8',
    secondary: '#818CF8',
    accent: '#22D3EE',
    textPrimary: '#F1F5F9',
    textSecondary: '#94A3B8',
    textOnPrimary: '#0B1220',
    border: '#2A3A5A',
    headingFont: 'Segoe UI',
    bodyFont: 'Segoe UI',
  },
  emerald_modern: {
    bg: '#F4F9F6',
    surface: '#FFFFFF',
    surfaceAlt: '#E6F2EC',
    primary: '#064E3B',
    secondary: '#047857',
    accent: '#D97706',
    textPrimary: '#0F241B',
    textSecondary: '#405B50',
    textOnPrimary: '#FFFFFF',
    border: '#C6DFD2',
    headingFont: 'Segoe UI',
    bodyFont: 'Segoe UI',
  },
  crimson_bold: {
    bg: '#FFFFFF',
    surface: '#F8F7F7',
    surfaceAlt: '#F3EAEA',
    primary: '#7F1D1D',
    secondary: '#1F2937',
    accent: '#DC2626',
    textPrimary: '#111827',
    textSecondary: '#4B5563',
    textOnPrimary: '#FFFFFF',
    border: '#E5E7EB',
    headingFont: 'Segoe UI',
    bodyFont: 'Segoe UI',
  },
};

export interface SlideOutlineItem {
  slideNumber: number;
  layout: SlideLayoutType;
  purpose: string;
  keyMessage: string;
}

export interface PresentationPlan {
  topic: string;
  audience?: string;
  coreThesis: string;
  language?: string;
  visualStyle?: string;
  typographyNote?: string;
  slideOutline?: SlideOutlineItem[];
}

export interface PresentationCardItem {
  title: string;
  body: string;
  badge?: string;
  icon?: 'target' | 'chart' | 'shield' | 'bolt' | 'layers' | 'check' | 'globe' | 'users' | 'clock' | 'star' | 'code' | 'trend';
}

export interface PresentationStatItem {
  value: string;
  label: string;
  delta?: string;
  detail?: string;
}

export interface PresentationComparisonColumn {
  heading: string;
  subtitle?: string;
  points: string[];
  highlight?: boolean;
}

export interface PresentationStepItem {
  phase?: string;
  title: string;
  detail: string;
}

export interface PresentationChartSeries {
  name: string;
  values: number[];
}

export interface PresentationChartSpec {
  type: 'bar' | 'barh' | 'line' | 'donut' | 'grouped_bar';
  title?: string;
  labels: string[];
  values?: number[];
  series?: PresentationChartSeries[];
  unit?: string;
  yLabel?: string;
}

export interface PresentationSlideSpec {
  layout: SlideLayoutType;
  kicker?: string;
  title: string;
  subtitle?: string;
  content?: string;
  highlights?: string[];
  footerLabel?: string;
  // split / image_text
  leftTitle?: string;
  leftBullets?: string[];
  rightTitle?: string;
  rightBullets?: string[];
  bullets?: string[];
  imagePath?: string;
  imageCaption?: string;
  // comparison
  columns?: PresentationComparisonColumn[];
  // timeline / process_diagram
  steps?: PresentationStepItem[];
  // statistics
  stats?: PresentationStatItem[];
  takeaway?: string;
  // cards / infographic / conclusion
  cards?: PresentationCardItem[];
  centerLabel?: string;
  // chart
  chart?: PresentationChartSpec;
  insightTitle?: string;
  insightPoints?: string[];
  // quote
  quoteText?: string;
  quoteAuthor?: string;
  quoteRole?: string;
  // conclusion / hero optional chips
  badges?: string[];
  // sources
  sources?: PresentationSourceEntry[];
}

export interface PresentationEffectsSpec {
  enabled: boolean;
  transition: 'fade' | 'push' | 'wipe' | 'none';
  transitionDurationSec?: number;
  entranceAnimations?: 'subtle' | 'none';
}

export interface PresentationSpec {
  title: string;
  subtitle?: string;
  theme?: PresentationThemeId;
  customPalette?: Partial<PresentationPalette>;
  sourcesMode?: PresentationSourcesMode;
  sources?: PresentationSourceEntry[];
  plan: PresentationPlan;
  slides: PresentationSlideSpec[];
  effects?: PresentationEffectsSpec;
  author?: string;
  explicitAuthorRequested?: boolean;
  speakerNotes?: boolean;
}

export interface PresentationValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  sanitizedSpec: PresentationSpec;
  distinctLayouts: SlideLayoutType[];
}

export interface PresentationInspectIssue {
  slide: number;
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface PresentationInspectResult {
  valid: boolean;
  filePath: string;
  slideCount: number;
  author: string;
  effectsSaved?: {
    transitionsCount: number;
    animationsCount: number;
  };
  issues: PresentationInspectIssue[];
  warnings: PresentationInspectIssue[];
  slides: Array<{
    index: number;
    title: string;
    shapeCount: number;
    textLength: number;
  }>;
}
