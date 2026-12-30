export interface SttNoiseFilterResult {
  text: string;
  ignored: boolean;
  reason?: string;
}

const INTERRUPT_COMMANDS_RE = /^(?:stop|stój|stoj|czekaj|przestań|przestan|anuluj)$/i;

const HALLUCINATION_EXACT_RE =
  /^(?:wdech|wydech|cisza|muzyka|brawa|śmiech|smiech|kaszel|westchnienie|westchnięcie|chrząknięcie|chrzakniecie|pauza|szum|oddech|szept|nuci|śpiew|spiew|applause|music|laughter|silence|sigh|cough|inhale|exhale|subskrybuj)(?:\s+(?:się|nas|kanał))?$/i;

const HALLUCINATION_PHRASE_RE =
  /(?:dziękuj[eę]\s+za\s+(?:obejrzenie|oglądanie|uwagę|wysłuchanie)|dzięki\s+za\s+(?:uwagę|obejrzenie|oglądanie)|napisy\s+(?:stworzone|wykona|tłumacz|przez)|amara\.org|subskrybuj\s+(?:kanał|nas|i\s+zostaw)|3k\s+video\s+downloader|^napisy\s*[:\-])/i;

/**
 * Filters out common Polish/English Whisper hallucinations produced on silence,
 * breaths, or background noise, while always preserving real interrupt commands.
 */
export function filterSttNoise(raw: string, rmsPeak = 1): SttNoiseFilterResult {
  const stripped = (raw ?? '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/♪[^♪]*♪/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped || /^[\p{P}\p{S}\s]+$/u.test(stripped)) {
    return { text: '', ignored: true, reason: 'empty_or_punctuation' };
  }

  const normalized = stripped.replace(/^[.,!?…\-–—\s]+|[.,!?…\-–—\s]+$/g, '').trim();
  if (!normalized) {
    return { text: '', ignored: true, reason: 'empty_or_punctuation' };
  }

  if (INTERRUPT_COMMANDS_RE.test(normalized)) {
    return { text: stripped, ignored: false };
  }

  if (HALLUCINATION_EXACT_RE.test(normalized)) {
    return { text: '', ignored: true, reason: `hallucination_token:${normalized.toLowerCase()}` };
  }

  if (HALLUCINATION_PHRASE_RE.test(stripped)) {
    return { text: '', ignored: true, reason: 'hallucination_phrase' };
  }

  if (
    rmsPeak < 0.095 &&
    (/^(?:dziękuj[eę]|prosz[eę]|hm+|uh+|mhm)\.?$/i.test(normalized) ||
      (normalized.length <= 2 && !/^ok$/i.test(normalized)))
  ) {
    return { text: '', ignored: true, reason: 'low_rms_filler' };
  }

  return { text: stripped, ignored: false };
}
