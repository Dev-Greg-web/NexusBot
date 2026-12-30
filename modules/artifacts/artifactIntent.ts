import type { ArtifactFormat } from './artifactThemes.ts';

export interface ArtifactIntentResult {
  isArtifactRequest: boolean;
  format: ArtifactFormat | null;
  topic: string;
  language?: string;
  targetPages?: number;
  includeSources?: boolean;
  skipQuestions: boolean;
  hasExplicitOptions: boolean;
  configRequired: boolean;
  missingFields: string[];
  clarificationPrompt: string | null;
  directiveBlock: string | null;
}

const GENERATE_VERB_RE =
  /\b(wygeneruj|stwórz|stworz|utwórz|utworz|zrób|zrob|przygotuj|napisz|zbuduj|generate|create|build|make|prepare|draft)\b/iu;

const FORMAT_PATTERNS: ReadonlyArray<{ format: ArtifactFormat; re: RegExp }> = [
  { format: 'pdf', re: /\b(pdf|\.pdf|raport\s+pdf)\b/iu },
  { format: 'docx', re: /\b(docx|\.docx|word(?:a|em|zie)?|dokument\s+word)\b/iu },
  { format: 'xlsx', re: /\b(xlsx|\.xlsx|excel(?:a|u|em)?|skoroszyt|arkusz(?:\s+kalkulacyjny)?)\b/iu },
  { format: 'pptx', re: /\b(pptx|\.pptx|prezentacj[aąeęioy]|powerpoint|slajd(?:y|ów)?|pitch\s*deck)\b/iu },
  { format: 'html', re: /\b(html|\.html|dashboard\s+html|interaktywn[ya]\s+raport)\b/iu },
  { format: 'md', re: /\b(markdown|\.md|plik\s+md)\b/iu },
];

const FAST_DEFAULT_RE =
  /(?:^|\s)(szybko|domyślnie|domyslnie|bez\s+pyta[ńn]|od\s+razu|natychmiast|auto|default|fast|no\s+questions|skip\s+questions)(?=$|[\s,.;:!?])/iu;

const THEME_MENTION_RE =
  /\b(styl|motyw|theme|palet[aęy]|midnight|forest|burgundy|indigo|ocean|graphite|editorial|nordic|terracotta|royal)\b/iu;

const PAGES_MENTION_RE = /\b(\d{1,2})\s*(stron|str\.|pages?|slajd|slides?|arkusz|sheets?)\b/iu;
const LANG_MENTION_RE = /\b(po\s+(polsku|angielsku|niemiecku|hiszpańsku|francusku)|in\s+(english|polish|german|spanish|french))\b/iu;
const WATERMARK_MENTION_RE = /\b(znak\s+wodny|watermark|poufne|szkic|draft|confidential)\b/iu;
const FOOTER_MENTION_RE = /\b(stopk[aęi]|bez\s+stopki|footer|no\s+footer)\b/iu;
const SOURCES_MENTION_RE = /\b(źródł|zrodl|bez\s+źródeł|bez\s+zrodel|sources|no\s+sources)\b/iu;

export function detectArtifactIntent(text: string): ArtifactIntentResult {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length < 6) {
    return {
      isArtifactRequest: false,
      format: null,
      topic: '',
      skipQuestions: false,
      hasExplicitOptions: false,
      configRequired: false,
      missingFields: [],
      clarificationPrompt: null,
      directiveBlock: null,
    };
  }

  let matchedFormat: ArtifactFormat | null = null;
  for (const fp of FORMAT_PATTERNS) {
    if (fp.re.test(raw)) {
      matchedFormat = fp.format;
      break;
    }
  }

  const hasVerb = GENERATE_VERB_RE.test(raw);
  const mentionsGenericReport = /\b(raport|whitepaper|briefing|dokument)\b/iu.test(raw);
  const isArtifactRequest = Boolean((matchedFormat && (hasVerb || raw.length <= 120)) || (hasVerb && mentionsGenericReport));

  if (!isArtifactRequest) {
    return {
      isArtifactRequest: false,
      format: null,
      topic: '',
      skipQuestions: false,
      hasExplicitOptions: false,
      configRequired: false,
      missingFields: [],
      clarificationPrompt: null,
      directiveBlock: null,
    };
  }

  const format: ArtifactFormat = matchedFormat ?? 'pdf';
  const pagesMatch = raw.match(PAGES_MENTION_RE);
  const targetPages = pagesMatch ? Math.max(1, Math.min(30, Number(pagesMatch[1]))) : undefined;
  const langMatch = raw.match(LANG_MENTION_RE);
  const langWord = (langMatch?.[2] ?? langMatch?.[3] ?? '').toLowerCase();
  const languageMap: Record<string, string> = {
    polsku: 'Polski', polish: 'Polski',
    angielsku: 'English', english: 'English',
    niemiecku: 'Deutsch', german: 'Deutsch',
    hiszpańsku: 'Español', spanish: 'Español',
    francusku: 'Français', french: 'Français',
  };
  const language = languageMap[langWord];
  const includeSources = /(?:^|\s)(bez\s+źródeł|bez\s+zrodel|no\s+sources)(?=$|[\s,.;:!?])/iu.test(raw)
    ? false
    : /(?:źródł|zrodl|\bsources\b)/iu.test(raw)
      ? true
      : undefined;

  const topic = raw
    .replace(GENERATE_VERB_RE, '')
    .replace(/\b(szybko|domyślnie|domyslnie|bez\s+pyta[ńn]|od\s+razu|mi|proszę|prosze|gotowy|dokument|plik|raport)\b/giu, '')
    .replace(/(?:^|\s)\.(pdf|docx|xlsx|pptx|html|md)\b/giu, ' ')
    .replace(/\b(pdf|docx|xlsx|pptx|html|md)\b/giu, ' ')
    .replace(/\b(na\s+temat|o)\b/iu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const skipQuestions = FAST_DEFAULT_RE.test(raw);
  const missingFields: string[] = [];
  if (!THEME_MENTION_RE.test(raw)) missingFields.push('styl');
  if (!PAGES_MENTION_RE.test(raw) && format !== 'md' && format !== 'html') missingFields.push('zakres/liczba stron');
  if (!LANG_MENTION_RE.test(raw)) missingFields.push('język');
  if (!SOURCES_MENTION_RE.test(raw)) missingFields.push('źródła');
  if (!FOOTER_MENTION_RE.test(raw)) missingFields.push('stopka');
  if (!WATERMARK_MENTION_RE.test(raw)) missingFields.push('znak wodny');

  const hasExplicitOptions = missingFields.length <= 2;
  const shouldAsk = !skipQuestions && !hasExplicitOptions;

  const clarificationPrompt = shouldAsk
    ? `Chętnie wygeneruję **${format.toUpperCase()}** na temat: *„${topic || raw}”*. Możesz doprecyzować: **styl** (lub \`auto\`), **liczbę stron/zakres**, **język**, **źródła**, **stopkę** lub **znak wodny** — albo napisz **„domyślnie”**, abym uruchomił generator od razu w stylu \`auto\`.`
    : null;

  const directiveBlock = [
    '## NEXUS ARTIFACT GENERATOR DIRECTIVE',
    `Detected format: **${format.toUpperCase()}**`,
    `Mode: ${shouldAsk ? 'ASK_CONCISE_OR_OFFER_DEFAULTS' : 'GENERATE_IMMEDIATELY_WITH_AUTO_DEFAULTS'}`,
    shouldAsk
      ? `Before generating, ask concisely about missing options (${missingFields.join(', ')}) OR offer one-click defaults ("domyślnie" → auto theme, 4 pages, Polski, sources on, footer on, no watermark).`
      : 'Proceed immediately using sensible defaults (theme: auto, targetPages: 4, language: Polski, includeSources: true, includeFooter: true, watermark: off) unless explicitly specified by the user.',
  ].join('\n');

  return {
    isArtifactRequest: true,
    format,
    topic: topic || raw,
    language,
    targetPages,
    includeSources,
    skipQuestions,
    hasExplicitOptions,
    configRequired: shouldAsk,
    missingFields,
    clarificationPrompt,
    directiveBlock,
  };
}
