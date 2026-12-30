export const MAX_STREAM_CHARS = 15_000;
export const MAX_TOOL_STREAM_CHARS = 96_000;

export interface RepetitionCheckResult {
  hit: boolean;
  reason?: 'length' | 'loop';
  trimChars?: number;
  notice?: string;
}

export interface RepetitionCheckOptions {
  maxChars?: number;
  checkLength?: boolean;
}

const ALNUM_RE = /[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9]/;

function hasRepeatedPhraseInLine(line: string, minPeriod = 12, maxPeriod = 220, repeats = 4): boolean {
  const len = line.length;
  if (len < minPeriod * repeats) return false;
  const maxP = Math.min(maxPeriod, Math.floor(len / repeats));
  for (let p = minPeriod; p <= maxP; p++) {
    const needed = p * (repeats - 1);
    let run = 0;
    for (let i = p; i < len; i++) {
      if (line.charCodeAt(i) === line.charCodeAt(i - p)) {
        if (++run >= needed && ALNUM_RE.test(line.slice(i - p + 1, i + 1))) return true;
      } else {
        run = 0;
      }
    }
  }
  return false;
}

function isInsideCodeFence(text: string): boolean {
  const fences = text.match(/```(?:html|htm|tsx|jsx|css|ts|js|typescript|javascript|svg)\b/gi);
  if (!fences) return false;
  const allFences = text.match(/```/g);
  return Boolean(allFences && allFences.length % 2 === 1);
}

function hasRepeatedLargeBlock(text: string, minBlockLen = 160, minRepeats = 4): boolean {
  const lines = text.split('\n');
  if (lines.length < minRepeats * 4) return false;
  // Check sliding multi-line blocks of 3..12 lines
  for (let blockLines = 3; blockLines <= 12; blockLines++) {
    if (lines.length < blockLines * minRepeats) continue;
    const tailSlice = lines.slice(-(blockLines * minRepeats));
    const blocks: string[] = [];
    for (let i = 0; i < minRepeats; i++) {
      blocks.push(tailSlice.slice(i * blockLines, (i + 1) * blockLines).join('\n').trim());
    }
    const first = blocks[0];
    if (first.length > minBlockLen && blocks.every((b) => b === first)) {
      return true;
    }
  }
  return false;
}

export function checkRepetitionGuard(
  accumulated: string,
  opts?: RepetitionCheckOptions,
): RepetitionCheckResult {
  const checkLength = opts?.checkLength !== false;
  const maxChars = opts?.maxChars ?? MAX_STREAM_CHARS;
  if (checkLength && accumulated.length > maxChars) {
    return {
      hit: true,
      reason: 'length',
      notice: '\n\n[Przerwano: osiągnięto bezpieczny limit długości odpowiedzi]',
    };
  }

  if (accumulated.length < 24) return { hit: false };

  const tail = accumulated.slice(-3000);

  // Wykryj pętlę powtarzających się osieroconych tagów zamykających </delegate>
  const orphanCloseMatches = tail.match(/<\/delegate\s*>/gi);
  if (orphanCloseMatches && orphanCloseMatches.length >= 4) {
    return { hit: true, reason: 'loop', notice: '\n\n[Przerwano: pętla powtórzeń modelu]' };
  }

  // Relax repetition guard inside code blocks (HTML forms, TSX/JSX, CSS, TS):
  // repeated <div class="form-group">, <label>, <input> are normal code.
  // Only abort if an identical >160-char block repeats >= 4 times consecutively.
  if (isInsideCodeFence(accumulated) || /```(?:html|htm|tsx|jsx|css|ts|js)\b/i.test(tail)) {
    if (hasRepeatedLargeBlock(tail, 160, 4)) {
      return { hit: true, reason: 'loop', notice: '\n\n[Przerwano: pętla powtórzeń modelu]' };
    }
    return { hit: false };
  }

  const phraseLoop = tail.split('\n').some((line) => hasRepeatedPhraseInLine(line));
  if (phraseLoop) {
    return { hit: true, reason: 'loop', notice: '\n\n[Przerwano: pętla powtórzeń modelu]' };
  }

  // Line Loop Guard: ta sama niepusta linia (>=12 znaków) >=4 razy w ostatnich 15 liniach
  const recentLines = tail
    .split('\n')
    .map((l) => l.replace(/<\/?delegate\b[^>]*>?/gi, '').trim())
    .filter((l) => l.length >= 12)
    .slice(-15);
  if (recentLines.length >= 4) {
    const counts = new Map<string, number>();
    for (const line of recentLines) {
      const next = (counts.get(line) ?? 0) + 1;
      if (next >= 4) {
        return { hit: true, reason: 'loop', notice: '\n\n[Przerwano: pętla powtórzeń modelu]' };
      }
      counts.set(line, next);
    }
  }

  return { hit: false };
}
