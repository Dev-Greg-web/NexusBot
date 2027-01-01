import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getRuntimeConfig } from './runtimeMode.ts';

function parseEnvFallback(raw: string, target: NodeJS.ProcessEnv): void {
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!key || target[key] !== undefined) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    target[key] = val;
  }
}

/**
 * Safely loads `.env` from cwd (or a custom path) without overwriting existing `process.env` keys.
 */
export function loadDotEnvFile(envPath = resolve(process.cwd(), '.env')): boolean {
  if (!existsSync(envPath)) return false;
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
    return true;
  }
  parseEnvFallback(readFileSync(envPath, 'utf8'), process.env);
  return true;
}

const KNOWN_SECRET_PLACEHOLDERS = new Set([
  'your_admin_password_here',
  'your_api_token_here',
  'changeme',
  'placeholder',
]);

export function isPlaceholderSecret(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  return Boolean(normalized && KNOWN_SECRET_PLACEHOLDERS.has(normalized));
}

/**
 * Validates required environment variables for the active runtime mode and storage/db drivers.
 * Throws a descriptive startup error if any required secret or connection string is missing.
 */
export function validateStartupEnv(env: NodeJS.ProcessEnv = process.env): void {
  const cfg = getRuntimeConfig(env);
  const missing: string[] = [];

  const dbDriver = env.NEXUS_DB_DRIVER?.trim().toLowerCase();
  if ((cfg.isCloud || dbDriver === 'postgres') && !env.DATABASE_URL?.trim()) {
    missing.push('DATABASE_URL (required when NEXUS_RUNTIME_MODE=cloud or NEXUS_DB_DRIVER=postgres)');
  }

  if (cfg.isCloud) {
    if (isPlaceholderSecret(env.NEXUS_ADMIN_PASSWORD)) {
      missing.push('NEXUS_ADMIN_PASSWORD uses a forbidden placeholder value');
    }
    if (isPlaceholderSecret(env.NEXUS_API_TOKEN)) {
      missing.push('NEXUS_API_TOKEN uses a forbidden placeholder value');
    }
    if (!env.NEXUS_ADMIN_PASSWORD?.trim() && !env.NEXUS_API_TOKEN?.trim()) {
      missing.push('NEXUS_ADMIN_PASSWORD or NEXUS_API_TOKEN (required when NEXUS_RUNTIME_MODE=cloud)');
    }
  }

  const storageProvider = env.NEXUS_STORAGE_PROVIDER?.trim().toLowerCase();
  if (storageProvider === 'r2') {
    if (!env.R2_ACCOUNT_ID?.trim() && !env.S3_ENDPOINT?.trim()) {
      missing.push('R2_ACCOUNT_ID or S3_ENDPOINT (required when NEXUS_STORAGE_PROVIDER=r2)');
    }
    if (!env.R2_ACCESS_KEY_ID?.trim()) {
      missing.push('R2_ACCESS_KEY_ID (required when NEXUS_STORAGE_PROVIDER=r2)');
    }
    if (!env.R2_SECRET_ACCESS_KEY?.trim()) {
      missing.push('R2_SECRET_ACCESS_KEY (required when NEXUS_STORAGE_PROVIDER=r2)');
    }
    if (!env.R2_BUCKET_NAME?.trim()) {
      missing.push('R2_BUCKET_NAME (required when NEXUS_STORAGE_PROVIDER=r2)');
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s):\n- ${missing.join('\n- ')}\n`
      + 'Configure them in .env (see .env.example) or in your host environment before starting NEXUS.',
    );
  }
}
