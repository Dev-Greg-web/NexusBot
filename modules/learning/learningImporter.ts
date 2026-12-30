import { randomUUID } from 'node:crypto';
import type { QuizQuestion } from './learningTypes.ts';

export interface ParsedCard {
  front: string;
  back: string;
  hint?: string;
  tags?: string[];
}

export function parseFlashcardsFromText(raw: string): ParsedCard[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Try JSON array or { cards: [...] }
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cards?: unknown[] }).cards)
          ? (parsed as { cards: unknown[] }).cards
          : [];
      return list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          front: String(item.front ?? item.question ?? item.term ?? '').trim(),
          back: String(item.back ?? item.answer ?? item.definition ?? '').trim(),
          hint: item.hint ? String(item.hint).trim() : undefined,
          tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
        }))
        .filter((c) => c.front && c.back);
    } catch {
      // fall through to line-based parser
    }
  }

  // Markdown / line-based parser ("Q: ... / A: ..." or "front | back" or "front :: back")
  const cards: ParsedCard[] = [];
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/^[-*]\s+/, '');
    if (line.includes('::')) {
      const [f, ...rest] = line.split('::');
      const b = rest.join('::').trim();
      if (f.trim() && b) cards.push({ front: f.trim(), back: b });
    } else if (/^(?:Q|Pytanie)\s*:/i.test(line) && i + 1 < lines.length && /^(?:A|Odp(?:owiedź)?)\s*:/i.test(lines[i + 1])) {
      const front = line.replace(/^(?:Q|Pytanie)\s*:\s*/i, '').trim();
      const back = lines[i + 1].replace(/^(?:A|Odp(?:owiedź)?)\s*:\s*/i, '').trim();
      if (front && back) cards.push({ front, back });
      i += 1;
    } else if (line.includes('|')) {
      const [f, ...rest] = line.split('|');
      const b = rest.join('|').trim();
      if (f.trim() && b) cards.push({ front: f.trim(), back: b });
    }
  }
  return cards;
}

export function parseQuizFromJson(raw: string): QuizQuestion[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { questions?: unknown[] }).questions)
        ? (parsed as { questions: unknown[] }).questions
        : [];
    return list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const typeRaw = String(item.type ?? 'single');
        const type: QuizQuestion['type'] =
          typeRaw === 'multiple' || typeRaw === 'boolean' || typeRaw === 'fill_blank' || typeRaw === 'open'
            ? typeRaw
            : 'single';
        return {
          id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `q-${randomUUID().slice(0, 8)}`,
          type,
          prompt: String(item.prompt ?? item.question ?? '').trim(),
          options: Array.isArray(item.options) ? item.options.map(String) : undefined,
          correctAnswer: (item.correctAnswer ?? item.answer ?? '') as QuizQuestion['correctAnswer'],
          explanation: item.explanation ? String(item.explanation).trim() : undefined,
          topic: item.topic ? String(item.topic).trim() : undefined,
        };
      })
      .filter((q) => q.prompt.length > 0);
  } catch {
    return [];
  }
}
