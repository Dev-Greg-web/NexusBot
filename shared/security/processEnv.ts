const EXPLICIT_SECRET_ENV_KEYS = new Set([
  'DATABASE_URL',
  'NEXUS_ADMIN_PASSWORD',
  'NEXUS_API_TOKEN',
  'NEXUS_MASTER_KEY',
  'PGPASSWORD',
  'REDIS_URL',
]);

const SECRET_ENV_SUFFIX_RE = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)$/i;
const CLOUD_STORAGE_ENV_PREFIX_RE = /^(?:AWS|S3|R2|B2)_/i;

export function isSensitiveEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  if (EXPLICIT_SECRET_ENV_KEYS.has(upper)) return true;
  if (SECRET_ENV_SUFFIX_RE.test(upper)) return true;
  if (CLOUD_STORAGE_ENV_PREFIX_RE.test(upper)) return true;
  return false;
}

/**
 * Returns a copy of `process.env` with all API keys, tokens, secrets, database
 * credentials, and cloud storage (AWS/S3/R2/B2) variables removed.
 * Optional `extra` variables are merged in afterwards (skipping `undefined`).
 */
export function buildSanitizedProcessEnv(
  extra?: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (isSensitiveEnvKey(key)) continue;
    env[key] = value;
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined) env[key] = value;
    }
  }
  return env;
}
