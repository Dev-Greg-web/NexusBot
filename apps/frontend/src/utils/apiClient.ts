const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let cachedCsrfToken: string | null = null;
let inflightSessionPromise: Promise<string> | null = null;

export function clearCsrfToken(): void {
  cachedCsrfToken = null;
}

export async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  if (inflightSessionPromise) return inflightSessionPromise;
  inflightSessionPromise = fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'same-origin',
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
      if (!res.ok) {
        throw new Error(`Failed to initialize local session (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { csrfToken?: string };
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
    if (isMutating) {
      headers.set('X-Nexus-Csrf', token);
    }
    return headers;
  };

  let res: Response;
  try {
    res = await fetch(input, {
      ...init,
      credentials: 'same-origin',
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
    await ensureCsrfToken();
    res = await fetch(input, {
      ...init,
      credentials: 'same-origin',
      headers: await buildHeaders(),
    });
  }

  return res;
}
