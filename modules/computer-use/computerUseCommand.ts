export type ComputeriusSpecialization =
  | 'auto'
  | 'notebooklm'
  | 'gemini'
  | 'video-editing'
  | 'davinci-resolve'
  | 'browser'
  | 'desktop-control';

export interface ParsedComputerUseCommand {
  invoked: boolean;
  task: string;
  specialization?: ComputeriusSpecialization;
  aliasUsed?: 'computerius' | 'computer-use';
  error?: string;
}

const KNOWN_SPECIALIZATIONS: readonly ComputeriusSpecialization[] = [
  'notebooklm',
  'gemini',
  'video-editing',
  'davinci-resolve',
  'browser',
  'desktop-control',
];

/**
 * Strips fenced code blocks, inline code spans, and quoted strings so mentions of
 * `@computerius` / `@computer-use` inside documentation, code snippets, or quotes never trigger execution.
 */
function stripNonExecutableSpans(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, ' ');
}

/**
 * Detects an explicit user invocation of `@computerius [specialization]` or legacy `@computer-use`
 * at the start of the message or start of a line (outside code blocks/inline code/quotes).
 */
export function parseComputerUseCommand(rawText: string): ParsedComputerUseCommand {
  if (!rawText || typeof rawText !== 'string') {
    return { invoked: false, task: '' };
  }

  const sanitized = stripNonExecutableSpans(rawText);
  const cmdMatch = sanitized.match(/(?:^|\n)[ \t]*@(computerius|computer-use)(?=$|\s|:|,)/i);
  if (!cmdMatch) {
    return { invoked: false, task: '' };
  }

  const rawMatch = rawText.match(/(?:^|\n)[ \t]*@(computerius|computer-use)(?=$|\s|:|,)/i);
  if (!rawMatch || rawMatch.index === undefined) {
    return { invoked: false, task: '' };
  }

  const aliasUsed = rawMatch[1].toLowerCase() === 'computerius' ? 'computerius' : 'computer-use';
  const afterIdx = rawMatch.index + rawMatch[0].length;
  let remainder = rawText.slice(afterIdx).replace(/^[\s:,]+/, '').trim();
  let specialization: ComputeriusSpecialization = 'auto';

  if (aliasUsed === 'computerius' && remainder) {
    const firstTokenMatch = remainder.match(/^([a-z-]+)(?=$|\s|:|,)/i);
    if (firstTokenMatch) {
      const candidate = firstTokenMatch[1].toLowerCase() as ComputeriusSpecialization;
      if (KNOWN_SPECIALIZATIONS.includes(candidate)) {
        specialization = candidate;
        remainder = remainder.slice(firstTokenMatch[0].length).replace(/^[\s:,]+/, '').trim();
      }
    }
  }

  if (!remainder) {
    const label = aliasUsed === 'computerius' && specialization !== 'auto'
      ? `@computerius ${specialization}`
      : `@${aliasUsed}`;
    return {
      invoked: true,
      task: '',
      specialization,
      aliasUsed,
      error: `Please provide a task after ${label} (for example: \`${label} <task description>\`).`,
    };
  }

  return {
    invoked: true,
    task: remainder,
    specialization,
    aliasUsed,
  };
}
