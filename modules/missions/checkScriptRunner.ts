import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export type CheckScriptMode = 'disabled' | 'http_json' | 'local_command';

export interface CheckScriptConfig {
  mode: CheckScriptMode;
  url?: string;
  method?: 'GET' | 'HEAD';
  jsonPath?: string;
  command?: string;
  timeoutMs?: number;
}

export interface CheckScriptResult {
  wakeAgent: boolean;
  reason: string;
  hash?: string;
  statusCode?: number;
  skippedByCloud?: boolean;
  error?: string;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  return false;
}

function extractJsonPath(data: unknown, rawPath?: string): unknown {
  if (!rawPath?.trim()) return data;
  const parts = rawPath.trim().split('.').filter(Boolean);
  let cur: unknown = data;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export async function runCheckScript(
  config: CheckScriptConfig | null | undefined,
  prevHash?: string | null,
): Promise<CheckScriptResult> {
  if (!config || config.mode === 'disabled') {
    return { wakeAgent: true, reason: 'check_script_disabled' };
  }

  if (config.mode === 'http_json') {
    const rawUrl = String(config.url ?? '').trim();
    if (!rawUrl) return { wakeAgent: true, reason: 'Brak adresu URL — uruchomiono agenta.' };
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { wakeAgent: false, reason: 'Nieprawidłowy adres URL check-scriptu.', error: 'INVALID_URL' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { wakeAgent: false, reason: 'Dozwolone tylko http:// i https://.', error: 'INVALID_PROTOCOL' };
    }
    if (getRuntimeConfig().isCloud && isPrivateOrLoopbackHost(parsed.hostname)) {
      return { wakeAgent: false, reason: 'Zablokowano adres wewnętrzny (SSRF) w trybie Cloud.', error: 'SSRF_BLOCKED' };
    }
    const timeoutMs = Math.min(20_000, Math.max(1000, Number(config.timeoutMs ?? 10_000)));
    const method = config.method === 'HEAD' ? 'HEAD' : 'GET';
    try {
      const res = await fetch(parsed.toString(), { method, signal: AbortSignal.timeout(timeoutMs) });
      const bodyText = method === 'HEAD'
        ? `${res.status}|${res.headers.get('etag') ?? ''}|${res.headers.get('last-modified') ?? ''}`
        : await res.text();
      let hashInput = bodyText;
      if (method !== 'HEAD' && config.jsonPath?.trim()) {
        try {
          const extracted = extractJsonPath(JSON.parse(bodyText), config.jsonPath);
          hashInput = JSON.stringify(extracted ?? null);
        } catch {
          hashInput = bodyText;
        }
      }
      const hash = sha256(hashInput);
      if (prevHash && hash === prevHash) {
        return { wakeAgent: false, reason: 'Brak zmian (0 tokenów).', hash, statusCode: res.status };
      }
      return {
        wakeAgent: true,
        reason: prevHash ? 'Wykryto zmianę pod adresem URL.' : 'Pierwsze sprawdzenie URL (zapisano bazowy hash).',
        hash,
        statusCode: res.status,
      };
    } catch (err) {
      return {
        wakeAgent: false,
        reason: `Błąd sprawdzania URL: ${err instanceof Error ? err.message : 'timeout'}`,
        error: 'HTTP_CHECK_ERROR',
      };
    }
  }

  // local_command mode
  if (getRuntimeConfig().isCloud) {
    return {
      wakeAgent: false,
      skippedByCloud: true,
      reason: 'Lokalne komendy check-script są niedostępne w trybie Cloud (unavailable_in_cloud).',
      error: 'unavailable_in_cloud',
    };
  }
  const command = String(config.command ?? '').trim();
  if (!command) return { wakeAgent: true, reason: 'Brak komendy — uruchomiono agenta.' };
  if (killSwitch.isStopped()) {
    return { wakeAgent: false, reason: 'Emergency Stop aktywny.', error: 'EMERGENCY_STOP' };
  }
  const timeoutMs = Math.min(30_000, Math.max(1000, Number(config.timeoutMs ?? 15_000)));

  return new Promise<CheckScriptResult>((resolve) => {
    exec(command, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({
          wakeAgent: false,
          reason: err.killed ? `Przekroczono limit czasu (${timeoutMs} ms).` : `Błąd skryptu: ${err.message}`,
          error: err.killed ? 'TIMEOUT' : 'SCRIPT_ERROR',
        });
        return;
      }
      const lines = String(stdout ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const lastLine = lines.at(-1) ?? '';
      try {
        const parsed = JSON.parse(lastLine) as { wakeAgent?: boolean; reason?: string };
        if (typeof parsed.wakeAgent === 'boolean') {
          resolve({
            wakeAgent: parsed.wakeAgent,
            reason: typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim()
              : parsed.wakeAgent ? 'Skrypt zwrócił wakeAgent: true.' : 'Pominięto przez skrypt (0 tokenów).',
          });
          return;
        }
      } catch {
        // Fallback: non-JSON output wakes agent only if non-empty
      }
      resolve({
        wakeAgent: Boolean(lastLine),
        reason: lastLine ? 'Skrypt zwrócił dane — uruchamiam agenta.' : 'Puste wyjście skryptu (0 tokenów).',
      });
    });
  });
}
