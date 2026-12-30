import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { ALL_SLIDE_LAYOUTS } from './presentationTypes.ts';

const str = { type: 'string' };
const strList = { type: 'array', items: str };
const cardSchema = {
  type: 'object', additionalProperties: false, required: ['title', 'body'],
  properties: { title: str, body: str, badge: str, icon: { type: 'string', enum: ['target', 'chart', 'shield', 'bolt', 'layers', 'check', 'globe', 'users', 'clock', 'star', 'code', 'trend'] } },
};
const sourceEntrySchema = {
  type: 'object', additionalProperties: false, required: ['title', 'url'],
  properties: { id: str, title: str, url: str, publisher: str, note: str },
};
const presentationSpecSchema = {
  type: 'object', additionalProperties: false, required: ['title', 'plan', 'slides'],
  properties: {
    title: str, subtitle: str,
    theme: { type: 'string', enum: ['executive_navy', 'editorial_warm', 'tech_slate', 'emerald_modern', 'crimson_bold'] },
    customPalette: { type: 'object' },
    sourcesMode: { type: 'string', enum: ['with_sources', 'without_sources'] },
    sources: { type: 'array', items: sourceEntrySchema },
    author: str, explicitAuthorRequested: { type: 'boolean' }, speakerNotes: { type: 'boolean' },
    plan: { type: 'object', additionalProperties: false, required: ['topic', 'coreThesis'], properties: {
      topic: str, audience: str, coreThesis: str, language: str, visualStyle: str, typographyNote: str,
      slideOutline: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['slideNumber', 'layout', 'purpose', 'keyMessage'], properties: { slideNumber: { type: 'integer' }, layout: { type: 'string', enum: [...ALL_SLIDE_LAYOUTS] }, purpose: str, keyMessage: str } } },
    } },
    slides: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, required: ['layout', 'title'], properties: {
      layout: { type: 'string', enum: [...ALL_SLIDE_LAYOUTS] }, title: str, kicker: str, subtitle: str, content: str, footerLabel: str,
      highlights: strList, badges: strList, leftTitle: str, leftBullets: strList, rightTitle: str, rightBullets: strList, bullets: strList,
      imagePath: str, imageCaption: str,
      columns: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['heading', 'points'], properties: { heading: str, subtitle: str, points: { type: 'array', minItems: 1, items: str }, highlight: { type: 'boolean' } } } },
      steps: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'object', additionalProperties: false, required: ['title', 'detail'], properties: { phase: str, title: str, detail: str } } },
      stats: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['value', 'label'], properties: { value: str, label: str, delta: str, detail: str } } },
      cards: { type: 'array', minItems: 1, maxItems: 6, items: cardSchema }, centerLabel: str, takeaway: str,
      chart: { type: 'object', additionalProperties: false, required: ['type', 'labels'], properties: { type: { type: 'string', enum: ['bar', 'barh', 'line', 'donut', 'grouped_bar'] }, title: str, labels: { type: 'array', minItems: 1, items: str }, values: { type: 'array', items: { type: 'number' } }, series: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'values'], properties: { name: str, values: { type: 'array', items: { type: 'number' } } } } }, unit: str, yLabel: str } },
      insightTitle: str, insightPoints: strList, quoteText: str, quoteAuthor: str, quoteRole: str,
      sources: { type: 'array', items: sourceEntrySchema },
    } } },
    effects: { type: 'object', additionalProperties: false, required: ['enabled', 'transition'], properties: { enabled: { type: 'boolean' }, transition: { type: 'string', enum: ['fade', 'push', 'wipe', 'none'] }, transitionDurationSec: { type: 'number' }, entranceAnimations: { type: 'string', enum: ['subtle', 'none'] } } },
  },
};

export const PRESENTATION_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'presentation_create',
    source: 'local_fs',
    title: 'Create Professional Presentation',
    description:
      'Build a 16:9 PPTX using the exact nested PresentationSpec JSON Schema. Top-level args MUST contain ONLY { outputPath, spec, applyEffects } (put theme, effects, title, subtitle, speakerNotes, sourcesMode, sources strictly inside spec). sourcesMode supports "with_sources" (sequential [1], [2], ... footnotes + final sources slide with clickable links) and "without_sources" (no source markers or empty sources slide). hero allowed fields: title, kicker, subtitle, content, highlights, badges, footerLabel (no centerLabel). conclusion allowed fields: title, kicker, subtitle, bullets OR cards, badges, takeaway, footerLabel (NOT insightTitle/insightPoints). comparison uses columns:[{heading,points:[string,...],subtitle?,highlight?}] (2–3 columns; >=1 point each). split uses leftTitle,leftBullets:[string,...],rightTitle,rightBullets:[string,...]. Inspect/render only after create returns success and the fresh outputPath.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outputPath: { type: 'string', description: 'Absolute path for the output .pptx file inside an approved directory.' },
        spec: presentationSpecSchema,
        applyEffects: { type: 'boolean', description: 'Apply subtle PowerPoint COM transitions/animations (default true).' },
      },
      required: ['outputPath', 'spec', 'applyEffects'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'presentation_inspect',
    source: 'local_fs',
    title: 'Inspect Presentation Structure & Geometry QA',
    description:
      'Validate OOXML integrity, slide count, text extraction, author PII check, out-of-bounds shapes, text overflow estimates, overlapping text boxes, and minimum font size legibility on a .pptx file.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to the .pptx file.' },
      },
      required: ['filePath'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'presentation_render_previews',
    source: 'local_fs',
    title: 'Render Slide Previews for Visual QA',
    description:
      'Export every slide of a .pptx file to PNG images using an isolated PowerPoint COM instance (leaves pre-existing user PowerPoint windows untouched) and return them as vision images for mandatory Visual QA.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to the .pptx file.' },
        outputDir: { type: 'string', description: 'Optional directory for PNG previews (defaults to a sibling temp folder).' },
        slideIndices: {
          type: 'array',
          items: { type: 'number' },
          description: 'Optional 1-based slide indices to attach as images (defaults to up to 6 slides per call).',
        },
        width: { type: 'number', description: 'Export width in pixels (default 1280).' },
        height: { type: 'number', description: 'Export height in pixels (default 720).' },
      },
      required: ['filePath'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
];
