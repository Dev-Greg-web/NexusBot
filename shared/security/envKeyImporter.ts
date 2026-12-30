import { getRuntimeConfig } from '../config/runtimeMode.ts';
import type { ProviderId } from '../contracts/types.ts';
import { addApiKey, getKeyValueById, listKeysMeta, maskApiKey, withVaultLock } from './secrets.ts';

export type ImportableProviderId = Extract<ProviderId, 'gemini' | 'openrouter' | 'groq'>;

export interface ParsedEnvKey {
  provider: ImportableProviderId;
  sourceVar: string;
  label: string;
  value: string;
  last4: string;
  maskedKey: string;
}

export interface EnvImportKeyPreview {
  provider: ImportableProviderId;
  sourceVar: string;
  label: string;
  last4: string;
  maskedKey: string;
  isDuplicate: boolean;
  added: boolean;
}

export interface EnvImportResult {
  ok: boolean;
  dryRun: boolean;
  cloudMode: boolean;
  warning?: string;
  summary: Record<ImportableProviderId, { total: number; newCount: number; duplicateCount: number }>;
  keys: EnvImportKeyPreview[];
  detectedInfoVars: string[];
  addedCount: number;
  skippedCount: number;
}

const PROVIDER_PREFIXES: Array<{ provider: ImportableProviderId; base: string }> = [
  { provider: 'gemini', base: 'GEMINI_API_KEY' },
  { provider: 'openrouter', base: 'OPENROUTER_API_KEY' },
  { provider: 'groq', base: 'GROQ_API_KEY' },
];

const INFO_VAR_RE = /^(OLLAMA_BASE_URL|DATABASE_URL|S3_ENDPOINT|S3_REGION|R2_[A-Z0-9_]+)$/;

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/\\'/g, "'").trim();
  }
  // Remove inline comment only for unquoted values
  const hashIdx = trimmed.indexOf(' #');
  return (hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed).trim();
}

function isPlaceholder(val: string): boolean {
  if (!val || val.length < 4) return true;
  if (/^<[^>]+>$/.test(val)) return true;
  if (/^(your[_-]|replace[_-]|changeme|example|placeholder|todo|xxx+|\.\.\.)/i.test(val)) return true;
  return false;
}

function matchProviderVar(name: string): { provider: ImportableProviderId; suffix: string } | null {
  for (const { provider, base } of PROVIDER_PREFIXES) {
    if (name === base) return { provider, suffix: '' };
    if (name.startsWith(`${base}_`) && /^\d+$/.test(name.slice(base.length + 1))) {
      return { provider, suffix: name.slice(base.length + 1) };
    }
  }
  return null;
}

export function parseEnvContent(content: string): { keys: ParsedEnvKey[]; detectedInfoVars: string[] } {
  const keys: ParsedEnvKey[] = [];
  const seen = new Set<string>();
  const infoVars = new Set<string>();
  const countByProvider: Record<ImportableProviderId, number> = { gemini: 0, openrouter: 0, groq: 0 };

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();

    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const varName = line.slice(0, eqIdx).trim();
    const rawVal = stripQuotes(line.slice(eqIdx + 1));
    if (!varName) continue;

    const matched = matchProviderVar(varName);
    if (!matched) {
      if (INFO_VAR_RE.test(varName) && !isPlaceholder(rawVal)) {
        infoVars.add(varName);
      }
      continue;
    }

    for (const part of rawVal.split(',')) {
      const value = stripQuotes(part);
      if (isPlaceholder(value)) continue;
      const dedupeKey = `${matched.provider}:${value}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      countByProvider[matched.provider] += 1;
      const idx = countByProvider[matched.provider];
      const last4 = value.slice(-4);
      keys.push({
        provider: matched.provider,
        sourceVar: varName,
        label: `ENV #${idx}`,
        value,
        last4,
        maskedKey: maskApiKey(value) || `••••${last4}`,
      });
    }
  }

  return { keys, detectedInfoVars: [...infoVars].sort() };
}

function loadExistingValues(provider: ImportableProviderId): Set<string> {
  const existing = new Set<string>();
  try {
    for (const meta of listKeysMeta(provider)) {
      const val = getKeyValueById(provider, meta.id);
      if (val) existing.add(val.trim());
    }
  } catch {
    // Vault may be absent in cloud mode
  }
  return existing;
}

export async function importEnvKeys(content: string, opts?: { dryRun?: boolean }): Promise<EnvImportResult> {
  const dryRun = opts?.dryRun !== false;
  const cloudMode = getRuntimeConfig().isCloud;
  const { keys: parsed, detectedInfoVars } = parseEnvContent(content);

  const existingByProvider: Record<ImportableProviderId, Set<string>> = {
    gemini: loadExistingValues('gemini'),
    openrouter: loadExistingValues('openrouter'),
    groq: loadExistingValues('groq'),
  };

  const summary: EnvImportResult['summary'] = {
    gemini: { total: 0, newCount: 0, duplicateCount: 0 },
    openrouter: { total: 0, newCount: 0, duplicateCount: 0 },
    groq: { total: 0, newCount: 0, duplicateCount: 0 },
  };

  const previews: EnvImportKeyPreview[] = [];
  let addedCount = 0;
  let skippedCount = 0;
  let warning: string | undefined;

  const toWrite: ParsedEnvKey[] = [];
  for (const item of parsed) {
    const isDuplicate = existingByProvider[item.provider].has(item.value);
    summary[item.provider].total += 1;
    if (isDuplicate) {
      summary[item.provider].duplicateCount += 1;
      skippedCount += 1;
      previews.push({
        provider: item.provider,
        sourceVar: item.sourceVar,
        label: item.label,
        last4: item.last4,
        maskedKey: item.maskedKey,
        isDuplicate: true,
        added: false,
      });
    } else {
      summary[item.provider].newCount += 1;
      toWrite.push(item);
      previews.push({
        provider: item.provider,
        sourceVar: item.sourceVar,
        label: item.label,
        last4: item.last4,
        maskedKey: item.maskedKey,
        isDuplicate: false,
        added: false,
      });
    }
  }

  if (!dryRun && toWrite.length > 0) {
    try {
      await withVaultLock(() => {
        for (const item of toWrite) {
          addApiKey(item.provider, item.label, item.value);
          addedCount += 1;
          const match = previews.find((p) => p.provider === item.provider && p.last4 === item.last4 && !p.isDuplicate && !p.added);
          if (match) match.added = true;
        }
      });
    } catch (err) {
      warning = cloudMode
        ? 'Tryb cloud używa zmiennych środowiskowych na serwerze (Render). Ustaw klucze w panelu Environment lub lokalnie w vaulcie.'
        : (err instanceof Error ? err.message : 'Nie udało się zapisać kluczy do vaultu.');
    }
  } else if (cloudMode && toWrite.length > 0 && dryRun) {
    warning = 'Tryb cloud: trwałe klucze najlepiej ustawić jako zmienne środowiskowe na Renderze (np. GEMINI_API_KEY, GEMINI_API_KEY_2).';
  }

  return {
    ok: !warning || addedCount > 0 || dryRun,
    dryRun,
    cloudMode,
    ...(warning ? { warning } : {}),
    summary,
    keys: previews,
    detectedInfoVars,
    addedCount,
    skippedCount,
  };
}
