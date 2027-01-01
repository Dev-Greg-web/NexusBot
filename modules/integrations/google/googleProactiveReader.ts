import { fetchPublicHttp } from '../../browser/ssrfFetch.ts';
import { wrapUntrustedScreenContent } from '../../computer-use/screenContentGuard.ts';
import { getConnectorSecret, setConnectorSecret } from '../../../shared/security/secrets.ts';

const GOOGLE_SECRET_NS = 'oauth-google';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const EXPIRY_BUFFER_MS = 60_000;

export interface GoogleCalendarEventItem {
  id: string;
  title: string;
  startAt: string;
  endAt: string | null;
  isAllDay: boolean;
  isBirthday: boolean;
  wrappedSummary: string;
}

export interface GoogleUnreadEmailItem {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  wrappedContent: string;
}

export interface GoogleReadResult<T> {
  connected: boolean;
  items: T[];
  error?: string;
}

export type GoogleHttpFetcher = typeof fetchPublicHttp;

async function resolveGoogleAccessToken(fetcher: GoogleHttpFetcher = fetchPublicHttp): Promise<string | null> {
  const accessToken = getConnectorSecret(GOOGLE_SECRET_NS, 'access_token')?.trim() || '';
  const refreshToken = getConnectorSecret(GOOGLE_SECRET_NS, 'refresh_token')?.trim() || '';
  const expiresAtRaw = getConnectorSecret(GOOGLE_SECRET_NS, 'expires_at')?.trim() || '';

  if (!accessToken && !refreshToken) return null;

  const expiresMs = expiresAtRaw ? Date.parse(expiresAtRaw) : Number.NaN;
  const isExpired = Number.isFinite(expiresMs) && expiresMs - Date.now() <= EXPIRY_BUFFER_MS;

  if (accessToken && !isExpired) return accessToken;
  if (!refreshToken) return accessToken || null;

  const clientId =
    getConnectorSecret(GOOGLE_SECRET_NS, 'client_id')?.trim() ||
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() ||
    '';
  const clientSecret =
    getConnectorSecret(GOOGLE_SECRET_NS, 'client_secret')?.trim() ||
    process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ||
    '';

  if (!clientId) return isExpired ? null : accessToken || null;

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
    });
    if (clientSecret) body.set('client_secret', clientSecret);

    const res = await fetcher(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      timeoutMs: 10_000,
    });
    if (!res.ok) return isExpired ? null : accessToken || null;
    const data = res.json<{ access_token?: string; expires_in?: number }>();
    if (!data.access_token) return isExpired ? null : accessToken || null;

    setConnectorSecret(GOOGLE_SECRET_NS, 'access_token', data.access_token);
    if (typeof data.expires_in === 'number' && data.expires_in > 0) {
      setConnectorSecret(
        GOOGLE_SECRET_NS,
        'expires_at',
        new Date(Date.now() + data.expires_in * 1000).toISOString(),
      );
    }
    return data.access_token;
  } catch {
    return isExpired ? null : accessToken || null;
  }
}

export async function fetchUpcomingCalendarEvents(
  hoursAhead = 48,
  opts?: { fetcher?: GoogleHttpFetcher; now?: Date },
): Promise<GoogleReadResult<GoogleCalendarEventItem>> {
  const fetcher = opts?.fetcher ?? fetchPublicHttp;
  const token = await resolveGoogleAccessToken(fetcher);
  if (!token) return { connected: false, items: [] };

  const now = opts?.now ?? new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(now.getTime() + Math.max(1, hoursAhead) * 3_600_000).toISOString();
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('timeMin', timeMin);
  url.searchParams.set('timeMax', timeMax);
  url.searchParams.set('maxResults', '25');

  try {
    const res = await fetcher(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      timeoutMs: 10_000,
    });
    if (!res.ok) return { connected: true, items: [], error: `Calendar HTTP ${res.status}` };
    const data = res.json<{
      items?: Array<{
        id?: string;
        summary?: string;
        eventType?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      }>;
    }>();
    const items: GoogleCalendarEventItem[] = (data.items ?? []).map((ev) => {
      const title = String(ev.summary ?? '(Bez tytułu)').trim();
      const startAt = String(ev.start?.dateTime ?? ev.start?.date ?? '');
      const endAt = ev.end?.dateTime ?? ev.end?.date ?? null;
      const isAllDay = Boolean(ev.start?.date && !ev.start?.dateTime);
      const isBirthday = ev.eventType === 'birthday' || /urodzin|birthday/i.test(title);
      return {
        id: String(ev.id ?? `${startAt}-${title.slice(0, 12)}`),
        title,
        startAt,
        endAt,
        isAllDay,
        isBirthday,
        wrappedSummary: wrapUntrustedScreenContent('calendar_read_events', `${title} (${startAt})`),
      };
    });
    return { connected: true, items };
  } catch (err) {
    return { connected: true, items: [], error: err instanceof Error ? err.message : 'Calendar error' };
  }
}

export async function fetchUnreadImportantEmails(
  maxResults = 10,
  opts?: { fetcher?: GoogleHttpFetcher },
): Promise<GoogleReadResult<GoogleUnreadEmailItem>> {
  const fetcher = opts?.fetcher ?? fetchPublicHttp;
  const token = await resolveGoogleAccessToken(fetcher);
  if (!token) return { connected: false, items: [] };

  const cap = Math.max(1, Math.min(20, maxResults));
  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  listUrl.searchParams.set('q', 'is:unread in:inbox');
  listUrl.searchParams.set('maxResults', String(cap));

  try {
    const listRes = await fetcher(listUrl.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      timeoutMs: 10_000,
    });
    if (!listRes.ok) return { connected: true, items: [], error: `Gmail HTTP ${listRes.status}` };
    const listData = listRes.json<{ messages?: Array<{ id?: string }> }>();
    const ids = (listData.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)).slice(0, cap);

    const items: GoogleUnreadEmailItem[] = [];
    for (const id of ids) {
      const msgUrl = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`);
      msgUrl.searchParams.set('format', 'metadata');
      msgUrl.searchParams.append('metadataHeaders', 'From');
      msgUrl.searchParams.append('metadataHeaders', 'Subject');
      const msgRes = await fetcher(msgUrl.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        timeoutMs: 10_000,
      });
      if (!msgRes.ok) continue;
      const msg = msgRes.json<{
        id?: string;
        snippet?: string;
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>();
      const headers = msg.payload?.headers ?? [];
      const from = headers.find((h) => h.name?.toLowerCase() === 'from')?.value ?? '';
      const subject = headers.find((h) => h.name?.toLowerCase() === 'subject')?.value ?? '(Brak tematu)';
      const snippet = String(msg.snippet ?? '');
      items.push({
        id: String(msg.id ?? id),
        from,
        subject,
        snippet,
        wrappedContent: wrapUntrustedScreenContent(
          'gmail_read_unread',
          `From: ${from}\nSubject: ${subject}\nSnippet: ${snippet}`,
        ),
      });
    }
    return { connected: true, items };
  } catch (err) {
    return { connected: true, items: [], error: err instanceof Error ? err.message : 'Gmail error' };
  }
}
