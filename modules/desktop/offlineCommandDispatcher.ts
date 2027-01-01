import { matchExtendedOfflineCommand } from './appActionGrammar.ts';
import { matchBrowserOfflineCommand } from './browserOfflineActions.ts';
import { matchClipboardOfflineCommand } from './clipboardOfflineActions.ts';
import { matchFileOfflineCommand } from './fileOfflineActions.ts';
import { matchNexusOfflineCommand } from './nexusOfflineActions.ts';
import type { OfflineActionResult } from './offlineActionResult.ts';
import { matchUtilityOfflineCommand } from './utilityOfflineActions.ts';

/**
 * Pojedynczy dispatcher dla kategorii offline 1–10 (0 LLM).
 * Kolejność: NEXUS → Narzędzia codzienne → Schowek → Pliki → Przeglądarka CDP → Okna/Pulpity/System/Media.
 */
export async function dispatchOfflineCategories(rawText: string): Promise<OfflineActionResult | null> {
  const nexusRes = matchNexusOfflineCommand(rawText);
  if (nexusRes) return nexusRes;

  const utilRes = matchUtilityOfflineCommand(rawText);
  if (utilRes) return utilRes;

  const clipRes = await matchClipboardOfflineCommand(rawText);
  if (clipRes) return clipRes;

  const fileRes = matchFileOfflineCommand(rawText);
  if (fileRes) return fileRes;

  const browserRes = await matchBrowserOfflineCommand(rawText);
  if (browserRes) return browserRes;

  const extRes = matchExtendedOfflineCommand(rawText);
  if (extRes) return extRes;

  return null;
}
