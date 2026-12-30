import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';

const strList = { type: 'array', items: { type: 'string' } };
const matrixSchema = { type: 'array', items: { type: 'array' } };

const FORBIDDEN_LINK_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /https?:\/\/[^\s)"'<>]*\.internal(?:[/:?#]|$)/i, label: '.internal domain' },
  { re: /\binternal\.nexus\.ai\b/i, label: 'internal.nexus.ai' },
  { re: /\b(?:https?:\/\/)?(?:www\.)?example\.com\b/i, label: 'example.com' },
  { re: /\bai\.research\.gov\b/i, label: 'ai.research.gov' },
  { re: /stackoverflow\.com\/questions\/(?:123456|1234567|999999)\b/i, label: 'placeholder stackoverflow.com URL' },
];

const GENERIC_TITLES = new Set(['raport', 'report', 'dokument', 'document', 'untitled', 'nowy raport', 'nowy dokument']);

export function resolveDocumentTitle(args: Record<string, unknown>, filePath?: string): string {
  const rawTitle = typeof args.title === 'string' ? args.title.trim() : '';
  if (rawTitle && !GENERIC_TITLES.has(rawTitle.toLowerCase())) return rawTitle;
  const cover = args.cover && typeof args.cover === 'object' ? (args.cover as Record<string, unknown>) : null;
  const candidates = [
    args.subtitle,
    cover?.title,
    cover?.subtitle,
    args.topic,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim() && !GENERIC_TITLES.has(c.trim().toLowerCase())) return c.trim();
  }
  if (filePath) {
    const base = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '';
    const humanized = base.replace(/[_-]+/g, ' ').replace(/\b\d{10,}\b/g, '').trim();
    if (humanized && !GENERIC_TITLES.has(humanized.toLowerCase())) return humanized;
  }
  return rawTitle || 'Dokument';
}

export interface DocumentContentValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (value.trim()) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectStrings(v, out);
  }
}

function countSentences(text: string): number {
  const cleaned = text.replace(/https?:\/\/\S+/g, '').trim();
  if (!cleaned) return 0;
  const parts = cleaned.split(/[.!?]+(?:\s+|$)/).map((s) => s.trim()).filter((s) => s.length >= 3);
  return parts.length;
}

export function validateDocumentContent(
  args: Record<string, unknown>,
  opts?: { ext?: string; toolName?: string },
): DocumentContentValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allStrings: string[] = [];
  for (const key of ['title', 'cover', 'paragraphs', 'bullets', 'headings', 'tables', 'callouts', 'sections', 'append_paragraphs', 'replace_text']) {
    if (args[key] !== undefined) collectStrings(args[key], allStrings);
  }
  if (opts?.toolName === 'doc_create' && (opts.ext === '.pdf' || opts.ext === '.docx')) {
    const bodyStrings: string[] = [];
    for (const key of ['paragraphs', 'bullets', 'sections', 'tables', 'callouts', 'kpis', 'charts']) {
      if (args[key] !== undefined) collectStrings(args[key], bodyStrings);
    }
    const bodyChars = bodyStrings.join(' ').replace(/\s+/g, ' ').trim().length;
    const rawTitle = typeof args.title === 'string' ? args.title.trim().toLowerCase() : '';
    const hasRichBlocks =
      (Array.isArray(args.kpis) && args.kpis.length > 0) ||
      (Array.isArray(args.charts) && args.charts.length > 0) ||
      (Array.isArray(args.tables) && args.tables.length > 0);
    const minChars = (!rawTitle || GENERIC_TITLES.has(rawTitle)) && !hasRichBlocks ? 180 : 30;
    if (bodyChars < minChars) {
      errors.push(`Document content is too short/empty to generate a valid report (${bodyChars} chars; minimum ${minChars}). Provide substantive sections, paragraphs, or data instead of a shallow 1-page report.`);
    }
  }
  const seenBlocked = new Set<string>();
  for (const text of allStrings) {
    for (const { re, label } of FORBIDDEN_LINK_PATTERNS) {
      if (re.test(text) && !seenBlocked.has(label)) {
        seenBlocked.add(label);
        errors.push(`Fabricated/placeholder link detected (${label}). Replace with a real verified URL from web search or remove it.`);
      }
    }
  }
  const sections = Array.isArray(args.sections) ? (args.sections as Array<Record<string, unknown>>) : [];
  let currentHeading: string | null = null;
  let currentText = '';
  const flushSection = () => {
    if (currentHeading !== null) {
      const sc = countSentences(currentText);
      if (sc < 2) {
        warnings.push(`Section "${currentHeading}" has only ${sc} sentence(s) (recommended >= 2 sentences for substantive depth).`);
      }
    }
  };
  for (const sec of sections) {
    if (!sec || typeof sec !== 'object') continue;
    const type = String(sec.type ?? '').toLowerCase();
    if (type === 'heading') {
      flushSection();
      currentHeading = String(sec.text ?? '').trim() || 'Untitled';
      currentText = '';
    } else if (type === 'paragraph' && typeof sec.text === 'string') {
      currentText += ` ${sec.text}`;
    } else if (type === 'bullets' && Array.isArray(sec.items)) {
      currentText += ` ${sec.items.map((x) => `${String(x)}.`).join(' ')}`;
    } else if (type === 'callout' && typeof sec.text === 'string') {
      currentText += ` ${sec.text}`;
    } else if (type === 'table' || type === 'chart' || type === 'kpi_row' || type === 'card_grid' || type === 'diagram') {
      currentText += ' Visual structured block. Data provided.';
    }
  }
  flushSection();
  return { valid: errors.length === 0, errors, warnings };
}

export const DOCUMENT_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'doc_create',
    source: 'local_fs',
    title: 'Create DOCX / PDF / XLSX Document',
    description:
      'Create a real binary OOXML .docx, Unicode .pdf (Playwright + ArtifactTheme auto; reportlab emergency fallback only), or .xlsx workbook (openpyxl) inside an approved directory. Supports auto theme selection or explicit themes (executive_navy, editorial_warm, tech_slate, emerald_modern, crimson_bold, minimal_mono, midnight_dark, nordic_clean), cover, kpis, callouts, charts, sections, columnFormats, and summaryRow. NEVER fabricate links (.internal, example.com, internal.nexus.ai, ai.research.gov), NEVER emit empty 1-sentence sections, and ground factual claims in real @web_search results. Refuses to overwrite an existing file unless overwrite=true.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Output file path ending in .docx, .pdf, or .xlsx.' },
        overwrite: { type: 'boolean', description: 'Explicitly allow overwriting an existing file (default false).' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        topic: { type: 'string' },
        headings: strList,
        paragraphs: strList,
        bullets: strList,
        includeFooter: { type: 'boolean', description: 'Optional: include footer line (default true).' },
        includeSources: { type: 'boolean', description: 'Optional: include sources section (default true).' },
        watermark: { type: 'object', description: 'Optional watermark configuration.' },
        tables: { type: 'array', items: matrixSchema },
        sheets: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name'],
            properties: {
              name: { type: 'string' },
              headers: { type: 'array' },
              rows: matrixSchema,
            },
          },
        },
        headers: { type: 'array' },
        rows: matrixSchema,
        theme: { type: 'string', description: 'Theme name: executive_navy, editorial_warm, tech_slate, emerald_modern, crimson_bold, minimal_mono, midnight_dark, or nordic_clean.' },
        cover: { type: 'object', additionalProperties: true },
        kpis: { type: 'array', items: { type: 'object', additionalProperties: true } },
        callouts: { type: 'array', items: { type: 'object', additionalProperties: true } },
        charts: { type: 'array', items: { type: 'object', additionalProperties: true } },
        sections: {
          type: 'array',
          description: 'Ordered blocks: heading, paragraph, bullets, table, kpi_row, callout, chart, diagram, card_grid, sources, page_break.',
          items: { type: 'object', additionalProperties: true },
        },
        columnFormats: strList,
        summaryRow: strList,
      },
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'doc_read',
    source: 'local_fs',
    title: 'Read & Validate DOCX / PDF / XLSX Document',
    description:
      'Read and structurally validate a .docx (OOXML ZIP), .pdf (%PDF- + pypdf), or .xlsx (openpyxl) file inside an approved directory. Rejects fake plain-text files disguised with binary extensions.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Path to an existing .docx, .pdf, or .xlsx file.' },
      },
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'doc_edit',
    source: 'local_fs',
    title: 'Edit Existing DOCX / PDF / XLSX Document',
    description:
      'Atomically edit an existing valid .docx (append_paragraphs / replace_text — XML-safe, fails if text not found), .pdf (append_paragraphs / replace_content: true — replace_text is unsupported on PDF), or .xlsx (updates / append_rows) file inside an approved directory.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Path to an existing .docx, .pdf, or .xlsx file.' },
        append_paragraphs: strList,
        replace_text: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['find', 'replace'],
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' },
            },
          },
        },
        replace_content: { type: 'boolean' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        topic: { type: 'string' },
        headings: strList,
        paragraphs: strList,
        bullets: strList,
        includeFooter: { type: 'boolean', description: 'Optional: include footer line (default true).' },
        includeSources: { type: 'boolean', description: 'Optional: include sources section (default true).' },
        watermark: { type: 'object', description: 'Optional watermark configuration.' },
        tables: { type: 'array', items: matrixSchema },
        sheet: { type: 'string' },
        updates: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['cell', 'value'],
            properties: {
              cell: { type: 'string' },
              value: {},
            },
          },
        },
        append_rows: matrixSchema,
      },
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
];
