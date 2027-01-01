const SECRET_PATTERNS: RegExp[] = [
  /\bgsk_[A-Za-z0-9_-]{12,}/g,
  /\bAIza[0-9A-Za-z_-]{16,}/g,
  /\bsk-or-[A-Za-z0-9_-]{10,}/g,
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\bghp_[A-Za-z0-9]{16,}/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g,
  /postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@[^\s]+/gi,
];

const KEY_VALUE_SECRET_RE = /\b(api[_-]?key|password|secret|token)(\s*[:=]\s*['"]?)[^\s,;'"`}\]]+/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Redacts known API key/token patterns and explicit secret values (len >= 8) as whole tokens
 * without corrupting ordinary words (`true`, `false`), short phrases, or normal URLs.
 */
export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  let out = String(text ?? '');
  if (!out) return out;

  for (const rawSecret of knownSecrets) {
    const secret = String(rawSecret ?? '').trim();
    if (secret.length < 8) continue;
    // Skip ordinary URLs without embedded credentials
    if (/^https?:\/\/[^@\s]+$/i.test(secret)) continue;
    const escaped = escapeRegExp(secret);
    const tokenRe = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g');
    out = out.replace(tokenRe, '[REDACTED]');
  }

  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }

  out = out.replace(KEY_VALUE_SECRET_RE, '$1$2[REDACTED]');

  return out;
}

/**
 * Returns true if the input text contains a recognizable secret pattern.
 */
export function containsSecret(text: string): boolean {
  const input = String(text ?? '');
  if (!input) return false;
  return redactSecrets(input) !== input;
}
