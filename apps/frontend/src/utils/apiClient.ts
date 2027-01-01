const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let cachedCsrfToken: string | null = null;
let inflightSessionPromise: Promise<string> | null = null;
let cloudModeDetected = false;
let unauthorizedHandler: (() => void) | null = null;

export class UnauthorizedError extends Error {
  constructor(message = 'Wymagane logowanie.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export function clearCsrfToken(): void {
  cachedCsrfToken = null;
}

export async function loginCloud(password: string): Promise<{ ok: true; csrfToken: string }> {
  let res: Response;
  try {
    res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error('Brak połączenia z serwerem NEXUS. Spróbuj ponownie za chwilę.');
    }
    throw err;
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; csrfToken?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Nieprawidłowe hasło (HTTP ${res.status}).`);
  }
  cloudModeDetected = true;
  if (data.csrfToken) cachedCsrfToken = data.csrfToken;
  return { ok: true, csrfToken: data.csrfToken ?? '' };
}

export async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  if (cloudModeDetected) return '';
  if (inflightSessionPromise) return inflightSessionPromise;
  inflightSessionPromise = fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        throw new Error('Brak połączenia z backendem NEXUS (serwer offline). Uruchom `npm run dev:server` i spróbuj ponownie.');
      }
      throw err;
    })
    .then(async (res) => {
      if (res.status === 403) {
        cloudModeDetected = true;
        return '';
      }
      if (!res.ok) {
        throw new Error(`Failed to initialize local session (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { csrfToken?: string; mode?: string; authenticated?: boolean };
      if (data.mode === 'cloud' && !data.csrfToken) {
        cloudModeDetected = true;
        return '';
      }
      if (!data.csrfToken) {
        throw new Error('Session endpoint did not return a CSRF token.');
      }
      cachedCsrfToken = data.csrfToken;
      return data.csrfToken;
    })
    .finally(() => {
      inflightSessionPromise = null;
    });
  return inflightSessionPromise;
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const isMutating = STATE_CHANGING_METHODS.has(method);

  const buildHeaders = async (): Promise<Headers> => {
    const headers = new Headers(init?.headers ?? undefined);
    const token = await ensureCsrfToken();
    if (isMutating && token) {
      headers.set('X-Nexus-Csrf', token);
    }
    return headers;
  };

  let res: Response;
  try {
    res = await fetch(input, {
      ...init,
      credentials: 'include',
      headers: await buildHeaders(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error('Nie udało się połączyć z backendem NEXUS (połączenie przerwane lub serwer offline). Uruchom `npm run dev:server` i spróbuj ponownie.');
    }
    throw err;
  }

  if (res.status === 401) {
    clearCsrfToken();
    if (cloudModeDetected) {
      unauthorizedHandler?.();
      return res;
    }
    const nextToken = await ensureCsrfToken();
    if (cloudModeDetected || !nextToken) {
      unauthorizedHandler?.();
      return res;
    }
    res = await fetch(input, {
      ...init,
      credentials: 'include',
      headers: await buildHeaders(),
    });
  }

  return res;
}

export async function downloadViaApi(url: string, fallbackFilename = 'download'): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
  }
}
