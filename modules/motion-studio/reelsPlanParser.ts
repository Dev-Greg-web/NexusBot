import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateApprovedPath } from '../computer-use/localFileService.ts';

export type ReelsPlanCta = 'DEMO' | 'FEEDBACK' | 'CONTRIBUTORS';

export interface ReelsPlanDay {
  day: number;
  type: string;
  cta: ReelsPlanCta;
  topic: string;
  done: boolean;
}

export interface ReelsPlanOptions {
  planPath?: string;
  statePath?: string;
}

interface ReelsPlanStateFile {
  doneDays: number[];
  updatedAt: string;
}

const DEFAULT_PLAN_PATH = path.resolve(process.cwd(), 'docs', 'marketing', 'NEXUS_90_DAY_REELS_PLAN.md');
const DEFAULT_STATE_PATH = path.resolve(process.cwd(), 'data', 'video-projects', 'reels-plan-state.json');

const FALLBACK_TYPES = ['Demo', 'Behind the Scenes', 'Workflow', 'Comparison', 'Tips', 'Community'];
const FALLBACK_CTAS: ReelsPlanCta[] = ['DEMO', 'FEEDBACK', 'CONTRIBUTORS'];
const FALLBACK_TOPICS = [
  'NEXUS autonomous desktop agent completing a multi-step research brief',
  'Zero-cost Chrome CDP automation with human-in-the-loop auth barrier',
  'Local TTS voiceover + FFmpeg ducking in NEXUS Video Studio',
  'Building a 3D animated product reel without paid video APIs',
  'Dual-bot collaboration inside NEXUS workspace',
  'Smart LLM routing between Gemini, Groq, and local Ollama',
  'Media Vault pipeline with automated L2 quality gate',
  'Turning a markdown plan into 90 days of short-form video',
  'Live screen awareness with NEXUS Vision pilot',
  'One-click export for YouTube Shorts, TikTok, and Instagram Reels',
];

function normalizeCta(raw: string): ReelsPlanCta {
  const upper = raw.toUpperCase();
  if (upper.includes('CONTRIBUTOR')) return 'CONTRIBUTORS';
  if (upper.includes('FEEDBACK')) return 'FEEDBACK';
  return 'DEMO';
}

function isDoneCell(cell?: string): boolean {
  if (!cell) return false;
  return /\[x\]|✅|done|published|opublikowano/i.test(cell.trim());
}

export function parseReelsPlanMarkdown(markdown: string, doneSet: Set<number> = new Set()): ReelsPlanDay[] {
  const lines = markdown.split(/\r?\n/);
  const days = new Map<number, ReelsPlanDay>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed
      .split('|')
      .map((c) => c.trim())
      .filter((c, i, arr) => !(i === 0 && c === '') && !(i === arr.length - 1 && c === ''));
    if (cells.length < 3) continue;
    if (/^[-:\s]+$/.test(cells[0])) continue;

    const dayMatch = cells[0].match(/^(?:day\s*)?(\d{1,2})$/i);
    if (!dayMatch) continue;
    const day = Number(dayMatch[1]);
    if (!Number.isInteger(day) || day < 1 || day > 90) continue;

    const type = cells[1].replace(/\*\*/g, '').trim() || 'Demo';
    let cta: ReelsPlanCta = 'DEMO';
    let topic = '';
    let cellDone = false;

    if (cells.length >= 4) {
      const c2Upper = cells[2].toUpperCase();
      if (/DEMO|FEEDBACK|CONTRIBUTOR/.test(c2Upper)) {
        cta = normalizeCta(cells[2]);
        topic = cells[3].replace(/\*\*/g, '').trim();
        cellDone = isDoneCell(cells[4]);
      } else {
        topic = cells[2].replace(/\*\*/g, '').trim();
        cta = normalizeCta(cells[3]);
        cellDone = isDoneCell(cells[4]);
      }
    } else {
      topic = cells[2].replace(/\*\*/g, '').trim();
    }

    if (!topic) continue;
    days.set(day, {
      day,
      type,
      cta,
      topic,
      done: doneSet.has(day) || cellDone,
    });
  }

  return Array.from(days.values()).sort((a, b) => a.day - b.day);
}

function buildFallbackDays(doneSet: Set<number>): ReelsPlanDay[] {
  const days: ReelsPlanDay[] = [];
  for (let day = 1; day <= 90; day++) {
    const type = FALLBACK_TYPES[(day - 1) % FALLBACK_TYPES.length];
    const cta = FALLBACK_CTAS[(day - 1) % FALLBACK_CTAS.length];
    const baseTopic = FALLBACK_TOPICS[(day - 1) % FALLBACK_TOPICS.length];
    days.push({
      day,
      type,
      cta,
      topic: `Day ${day}: ${baseTopic}`,
      done: doneSet.has(day),
    });
  }
  return days;
}

function resolveStatePath(opts?: ReelsPlanOptions): string {
  const raw = path.resolve(opts?.statePath ?? DEFAULT_STATE_PATH);
  const baseDir = path.dirname(raw);
  return validateApprovedPath(raw, [baseDir]);
}

function readDoneSet(opts?: ReelsPlanOptions): Set<number> {
  try {
    const statePath = resolveStatePath(opts);
    if (!fs.existsSync(statePath)) return new Set();
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<ReelsPlanStateFile>;
    if (!Array.isArray(parsed.doneDays)) return new Set();
    return new Set(parsed.doneDays.filter((n) => Number.isInteger(n) && n >= 1 && n <= 90));
  } catch {
    return new Set();
  }
}

export function loadReelsPlan(opts?: ReelsPlanOptions): { source: 'markdown' | 'fallback'; days: ReelsPlanDay[] } {
  const doneSet = readDoneSet(opts);
  const planPath = path.resolve(opts?.planPath ?? DEFAULT_PLAN_PATH);
  if (fs.existsSync(planPath)) {
    try {
      const md = fs.readFileSync(planPath, 'utf8');
      const parsed = parseReelsPlanMarkdown(md, doneSet);
      if (parsed.length > 0) {
        return { source: 'markdown', days: parsed };
      }
    } catch {
      // Fallback below
    }
  }
  return { source: 'fallback', days: buildFallbackDays(doneSet) };
}

export function setReelsPlanDayDone(day: number, done: boolean, opts?: ReelsPlanOptions): ReelsPlanDay {
  if (!Number.isInteger(day) || day < 1 || day > 90) {
    throw new Error(`Invalid reels plan day: ${day}. Expected integer 1..90.`);
  }
  const doneSet = readDoneSet(opts);
  if (done) doneSet.add(day);
  else doneSet.delete(day);

  const statePath = resolveStatePath(opts);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const payload: ReelsPlanStateFile = {
    doneDays: Array.from(doneSet).sort((a, b) => a - b),
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${statePath}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, statePath);

  const plan = loadReelsPlan(opts);
  const found = plan.days.find((d) => d.day === day);
  if (found) return found;
  return { day, type: 'Demo', cta: 'DEMO', topic: `Day ${day}`, done };
}
