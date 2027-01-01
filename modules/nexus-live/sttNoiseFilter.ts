export const NO_SPEECH_PROB_THRESHOLD = 0.62;
export const AVG_LOGPROB_THRESHOLD = -0.95;
export const QUIET_NOISE_RMS_MAX = 0.055;
export const CLEAR_SPEECH_RMS_MIN = 0.05;
export const CLEAR_SPEECH_MIN_MS = 450;

export interface SttNoiseFilterResult {
  text: string;
  ignored: boolean;
  reason?: string;
}

export interface SttConfidenceCheckInput {
  text: string;
  rmsPeak: number;
  durationMs?: number;
  lowConfidence?: boolean;
  noSpeechProb?: number | null;
  avgLogprob?: number | null;
}

export interface SttConfidenceCheckResult {
  lowConfidence: boolean;
  action: 'accept' | 'ignore_silent' | 'ask_repeat';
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

/**
 * Evaluates Whisper segment confidence and speech energy to prevent
 * hallucinated transcripts from reaching the LLM or Instant Commands.
 */
export function evaluateSttConfidence(input: SttConfidenceCheckInput): SttConfidenceCheckResult {
  const rms = Number.isFinite(input.rmsPeak) ? input.rmsPeak : 0;
  const dur = Number.isFinite(input.durationMs) ? Number(input.durationMs) : 0;
  const trimmed = (input.text ?? '').trim();
  const isClearSpeech = rms >= CLEAR_SPEECH_RMS_MIN && dur >= CLEAR_SPEECH_MIN_MS;

  let reason: string | undefined;
  if (typeof input.noSpeechProb === 'number' && Number.isFinite(input.noSpeechProb) && input.noSpeechProb > NO_SPEECH_PROB_THRESHOLD) {
    reason = `no_speech_prob:${input.noSpeechProb.toFixed(2)}`;
  } else if (typeof input.avgLogprob === 'number' && Number.isFinite(input.avgLogprob) && input.avgLogprob < AVG_LOGPROB_THRESHOLD) {
    reason = `avg_logprob:${input.avgLogprob.toFixed(2)}`;
  } else if (input.lowConfidence) {
    reason = 'whisper_low_confidence';
  } else if (!trimmed && isClearSpeech) {
    reason = 'empty_on_clear_speech';
  }

  if (!reason) {
    return { lowConfidence: false, action: 'accept' };
  }
  if (rms < QUIET_NOISE_RMS_MAX) {
    return { lowConfidence: true, action: 'ignore_silent', reason };
  }
  return { lowConfidence: true, action: 'ask_repeat', reason };
}
