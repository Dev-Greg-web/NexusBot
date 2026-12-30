export interface HtmlQualityReport {
  ok: boolean;
  requiresInteractivity: boolean;
  controlsCount: number;
  hasScript: boolean;
  hasEventHandler: boolean;
  hasPlaceholders: boolean;
  errors: string[];
}

const INTERACTIVE_TOPIC_RE =
  /kalkulator|calculator|symulator|simulator|interaktywn|interactive|konwerter|converter|quiz|planer|planner|budżet|dashboard|narzędzie|tool|app|aplikacj|gra\b|game\b/i;

const PLACEHOLDER_CODE_RE = /\/\/\s*(?:TODO|reszta logiki|implement here|placeholder)|lorem ipsum/i;

export function requiresInteractiveHtml(topic: string): boolean {
  return INTERACTIVE_TOPIC_RE.test(topic || '');
}

export function verifyInteractiveHtml(html: string, topic = ''): HtmlQualityReport {
  const src = String(html ?? '');
  const trimmed = src.trim();
  const needsInteractive = requiresInteractiveHtml(topic);
  const errors: string[] = [];

  if (trimmed.length < 250) {
    errors.push('Kod HTML jest zbyt krótki (poniżej 250 znaków).');
  }

  const inputMatches = trimmed.match(/<(input|select|textarea)\b/gi) ?? [];
  const buttonMatches = trimmed.match(/<button\b/gi) ?? [];
  const controlsCount = inputMatches.length + buttonMatches.length;

  const scriptBlocks = [...trimmed.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? '');
  const hasScript = scriptBlocks.some((b) => b.trim().length > 20);
  const allScript = scriptBlocks.join('\n');

  const hasEventHandler =
    /addEventListener\s*\(|on(?:click|input|change|submit)\s*=/i.test(trimmed) &&
    (hasScript || /on(?:click|input|change|submit)\s*=/i.test(trimmed));

  const hasPlaceholders = PLACEHOLDER_CODE_RE.test(allScript) || /lorem ipsum/i.test(trimmed);
  if (hasPlaceholders) {
    errors.push('Wykryto placeholdery (TODO / reszta logiki / Lorem ipsum).');
  }

  if (hasScript) {
    const openBraces = (allScript.match(/\{/g) ?? []).length;
    const closeBraces = (allScript.match(/\}/g) ?? []).length;
    if (Math.abs(openBraces - closeBraces) > 1) {
      errors.push('Nieparzyste nawiasy klamrowe w bloku <script> — prawdopodobny błąd składni JS.');
    }
  }

  if (needsInteractive) {
    if (controlsCount === 0) {
      errors.push('Aplikacja interaktywna musi zawierać co najmniej jedną kontrolkę (<input>, <select> lub <button>).');
    }
    if (!hasScript || !hasEventHandler) {
      errors.push('Aplikacja interaktywna musi zawierać działający blok <script> z obsługą zdarzeń (addEventListener / onclick / oninput).');
    }
  }

  return {
    ok: errors.length === 0,
    requiresInteractivity: needsInteractive,
    controlsCount,
    hasScript,
    hasEventHandler,
    hasPlaceholders,
    errors,
  };
}
