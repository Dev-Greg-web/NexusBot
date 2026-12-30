import type { ResponseTone } from './ComposerChipsBar';

export function buildComposerContextPrefix(opts: {
  deepResearch: boolean;
  planFirst: boolean;
  factCheck: boolean;
  tone: ResponseTone;
  clipboardText: string | null;
  workingDir: string | null;
}): string {
  const parts: string[] = [];
  if (opts.deepResearch) {
    parts.push('[TRYB: DEEP RESEARCH] Przeprowadź dogłębny research ze sprawdzonymi źródłami, datami i linkami.');
  }
  if (opts.planFirst) {
    parts.push('[TRYB: PLAN-FIRST] Najpierw przedstaw zwięzły plan kroków i czekaj na potwierdzenie przed edycją/akcją.');
  }
  if (opts.factCheck) {
    parts.push('[TRYB: FACT-CHECK] Zweryfikuj każdą kluczową tezę w źródłach i wyraźnie oznacz niepewne informacje.');
  }
  const toneDirectives: Partial<Record<ResponseTone, string>> = {
    'ultra-short': '[TON: ULTRA-KRÓTKO] Odpowiadaj maksymalnie zwięźle — same konkrety i punkty.',
    beginner: '[TON: POCZĄTKUJĄCY] Tłumacz prostym językiem, krok po kroku, na czytelnych przykładach.',
    senior: '[TON: SENIOR ARCHITEKT] Odpowiadaj na poziomie eksperckim: kompromisy, architektura, ryzyka, wydajność.',
    critic: '[TON: KRYTYK] Bądź konstruktywnie krytyczny — szukaj luk, błędów, ryzyk i kontrargumentów.',
  };
  if (opts.tone !== 'default' && toneDirectives[opts.tone]) {
    parts.push(toneDirectives[opts.tone]!);
  }
  if (opts.workingDir?.trim()) {
    parts.push(`[FOLDER ROBOCZY: ${opts.workingDir.trim()}]`);
  }
  if (opts.clipboardText?.trim()) {
    parts.push(`[ZAŁĄCZONY SCHOWEK]\n${opts.clipboardText.trim()}`);
  }
  return parts.join('\n');
}
