import { createHash, randomUUID } from 'node:crypto';
import { fetchPublicHttp } from '../browser/ssrfFetch.ts';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { queryWithRetry } from '../../shared/database/cloud/pgPool.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';

export interface PriceWatcherRecord {
  id: string;
  title: string;
  url: string;
  targetPrice: number | null;
  currency: string;
  lastPrice: number | null;
  lastAvailability: string | null;
  lastHash: string | null;
  lastCheckedAt: string | null;
  enabled: boolean;
  createdAt: string;
}

export interface CreatePriceWatcherInput {
  title: string;
  url: string;
  targetPrice?: number | null;
  currency?: string;
}

export interface ExtractedPriceInfo {
  price: number | null;
  currency: string;
  availability: string | null;
  hash: string;
}

export interface PriceWatcherSignal {
  watcherId: string;
  title: string;
  url: string;
  reason: 'price_drop' | 'target_reached' | 'availability_changed';
  previousPrice: number | null;
  currentPrice: number | null;
  currency: string;
  previousAvailability: string | null;
  currentAvailability: string | null;
  summary: string;
}

export interface PriceWatcherCheckResult {
  checked: number;
  changed: number;
  signals: PriceWatcherSignal[];
  errors: Array<{ watcherId: string; error: string }>;
}

function normalizePriceNumber(raw: string): number | null {
  const cleaned = raw.replace(/\u00a0/g, ' ').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    normalized = parts[parts.length - 1].length <= 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  }
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
}

function normalizeCurrency(raw?: string): string {
  const c = (raw ?? 'PLN').trim().toUpperCase();
  if (c === 'ZŁ' || c === 'ZL') return 'PLN';
  if (c === '€') return 'EUR';
  if (c === '$') return 'USD';
  return c.slice(0, 8) || 'PLN';
}

function parseAvailability(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.toLowerCase();
  if (s.includes('outofstock') || s.includes('out of stock') || s.includes('brak w magazynie') || s.includes('niedostępn')) {
    return 'out_of_stock';
  }
  if (s.includes('instock') || s.includes('in stock') || s.includes('dostępny') || s.includes('w magazynie')) {
    return 'in_stock';
  }
  return null;
}

function scanJsonLdOffers(node: unknown): { price: number | null; currency: string | null; availability: string | null } {
  if (!node || typeof node !== 'object') return { price: null, currency: null, availability: null };
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = scanJsonLdOffers(item);
      if (found.price !== null || found.availability !== null) return found;
    }
    return { price: null, currency: null, availability: null };
  }
  const rec = node as Record<string, unknown>;
  const type = String(rec['@type'] ?? '').toLowerCase();
  if (type === 'offer' || type === 'aggregateoffer') {
    const rawPrice = rec.price ?? rec.lowPrice;
    const price = rawPrice !== undefined ? normalizePriceNumber(String(rawPrice)) : null;
    const currency = typeof rec.priceCurrency === 'string' ? normalizeCurrency(rec.priceCurrency) : null;
    const availability = parseAvailability(rec.availability);
    if (price !== null || availability !== null) return { price, currency, availability };
  }
  if (rec.offers) {
    const found = scanJsonLdOffers(rec.offers);
    if (found.price !== null || found.availability !== null) return found;
  }
  if (rec['@graph']) {
    const found = scanJsonLdOffers(rec['@graph']);
    if (found.price !== null || found.availability !== null) return found;
  }
  return { price: null, currency: null, availability: null };
}

export function extractPriceFromHtml(html: string, fallbackCurrency = 'PLN'): ExtractedPriceInfo {
  let price: number | null = null;
  let currency = normalizeCurrency(fallbackCurrency);
  let availability: string | null = null;

  // 1) JSON-LD Offer / AggregateOffer
  const jsonLdRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonLdRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      const found = scanJsonLdOffers(parsed);
      if (found.price !== null && price === null) price = found.price;
      if (found.currency) currency = found.currency;
      if (found.availability && !availability) availability = found.availability;
      if (price !== null && availability !== null) break;
    } catch {
      // ignore malformed JSON-LD block
    }
  }

  // 2) Meta product:price:amount / itemprop="price"
  if (price === null) {
    const metaMatch = html.match(/<meta[^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["'][^>]+content=["']([^"']+)["']/i)
      ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["']/i)
      ?? html.match(/itemprop=["']price["'][^>]+content=["']([^"']+)["']/i);
    if (metaMatch?.[1]) price = normalizePriceNumber(metaMatch[1]);
    const currMatch = html.match(/<meta[^>]+(?:property|name)=["'](?:product:price:currency|og:price:currency)["'][^>]+content=["']([^"']+)["']/i);
    if (currMatch?.[1]) currency = normalizeCurrency(currMatch[1]);
  }

  // 3) Regex fallback for PLN / zł / EUR / € / USD / $
  if (price === null) {
    const textOnly = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
    const plnMatch = textOnly.match(/(\d{1,3}(?:[\s\u00a0.]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(PLN|zł|zl)(?![a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ])/i);
    const eurMatch = textOnly.match(/(EUR|€)\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(EUR|€)/i);
    const usdMatch = textOnly.match(/(USD|\$)\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(USD|\$)/i);
    if (plnMatch?.[1]) {
      price = normalizePriceNumber(plnMatch[1]);
      currency = 'PLN';
    } else if (eurMatch) {
      price = normalizePriceNumber(eurMatch[2] ?? eurMatch[3] ?? '');
      currency = 'EUR';
    } else if (usdMatch) {
      price = normalizePriceNumber(usdMatch[2] ?? usdMatch[3] ?? '');
      currency = 'USD';
    }
  }

  if (!availability) {
    availability = parseAvailability(html.replace(/<[^>]+>/g, ' '));
  }

  const hash = createHash('sha256').update(`${price ?? 'none'}|${currency}|${availability ?? 'unknown'}`).digest('hex').slice(0, 16);
  return { price, currency, availability, hash };
}

function rowToWatcher(r: Record<string, unknown>): PriceWatcherRecord {
  return {
    id: String(r.id),
    title: String(r.title),
    url: String(r.url),
    targetPrice: r.target_price === null || r.target_price === undefined ? null : Number(r.target_price),
    currency: String(r.currency ?? 'PLN'),
    lastPrice: r.last_price === null || r.last_price === undefined ? null : Number(r.last_price),
    lastAvailability: r.last_availability ? String(r.last_availability) : null,
    lastHash: r.last_hash ? String(r.last_hash) : null,
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    enabled: Boolean(Number(r.enabled ?? 1)),
    createdAt: String(r.created_at),
  };
}

export async function listPriceWatchers(): Promise<PriceWatcherRecord[]> {
  if (isCloudPostgresActive()) {
    const res = await queryWithRetry('SELECT * FROM price_watchers ORDER BY created_at DESC');
    return res.rows.map((r) => rowToWatcher(r as Record<string, unknown>));
  }
  const db = getDatabase();
  const rows = db.prepare('SELECT * FROM price_watchers ORDER BY created_at DESC').all() as unknown as Record<string, unknown>[];
  return rows.map(rowToWatcher);
}

export async function createPriceWatcher(input: CreatePriceWatcherInput): Promise<PriceWatcherRecord> {
  const url = input.url.trim();
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('URL musi zaczynać się od http:// lub https://');
  }
  const rec: PriceWatcherRecord = {
    id: `pw-${randomUUID().slice(0, 10)}`,
    title: input.title.trim() || parsed.hostname,
    url: parsed.toString(),
    targetPrice: typeof input.targetPrice === 'number' && Number.isFinite(input.targetPrice) && input.targetPrice > 0
      ? Math.round(input.targetPrice * 100) / 100 : null,
    currency: normalizeCurrency(input.currency),
    lastPrice: null, lastAvailability: null, lastHash: null, lastCheckedAt: null, enabled: true,
    createdAt: new Date().toISOString(),
  };
  if (isCloudPostgresActive()) {
    await queryWithRetry(
      `INSERT INTO price_watchers (id, title, url, target_price, currency, enabled, created_at) VALUES ($1,$2,$3,$4,$5,1,$6)`,
      [rec.id, rec.title, rec.url, rec.targetPrice, rec.currency, rec.createdAt],
    );
    return rec;
  }
  getDatabase().prepare(
    `INSERT INTO price_watchers (id, title, url, target_price, currency, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(rec.id, rec.title, rec.url, rec.targetPrice, rec.currency, rec.createdAt);
  return rec;
}

export async function deletePriceWatcher(id: string): Promise<boolean> {
  if (isCloudPostgresActive()) {
    const res = await queryWithRetry('DELETE FROM price_watchers WHERE id = $1', [id]);
    return Number(res.rowCount ?? 0) > 0;
  }
  const info = getDatabase().prepare('DELETE FROM price_watchers WHERE id = ?').run(id);
  return Number(info.changes ?? 0) > 0;
}

async function updatePriceWatcherState(id: string, extracted: ExtractedPriceInfo, checkedAt: string): Promise<void> {
  if (isCloudPostgresActive()) {
    await queryWithRetry(
      `UPDATE price_watchers SET last_price = $1, currency = $2, last_availability = $3, last_hash = $4, last_checked_at = $5 WHERE id = $6`,
      [extracted.price, extracted.currency, extracted.availability, extracted.hash, checkedAt, id],
    );
    return;
  }
  getDatabase().prepare(
    `UPDATE price_watchers SET last_price = ?, currency = ?, last_availability = ?, last_hash = ?, last_checked_at = ? WHERE id = ?`,
  ).run(extracted.price, extracted.currency, extracted.availability, extracted.hash, checkedAt, id);
}

export async function checkPriceWatchersOnce(opts?: {
  fetcher?: typeof fetchPublicHttp;
  now?: Date;
}): Promise<PriceWatcherCheckResult> {
  const fetcher = opts?.fetcher ?? fetchPublicHttp;
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const watchers = (await listPriceWatchers()).filter((w) => w.enabled);
  const signals: PriceWatcherSignal[] = [];
  const errors: Array<{ watcherId: string; error: string }> = [];

  for (const w of watchers) {
    try {
      const res = await fetcher(w.url, { method: 'GET', timeoutMs: 10_000, maxBodyBytes: 1_500_000 });
      if (!res.ok) { errors.push({ watcherId: w.id, error: `HTTP ${res.status}` }); continue; }
      const extracted = extractPriceFromHtml(res.text(), w.currency);
      const priceDropped = extracted.price !== null && w.lastPrice !== null && extracted.price < w.lastPrice;
      const targetHit = extracted.price !== null && w.targetPrice !== null && extracted.price <= w.targetPrice
        && (w.lastPrice === null || w.lastPrice > w.targetPrice);
      const availChanged = extracted.availability !== null && w.lastAvailability !== null
        && extracted.availability !== w.lastAvailability;

      if (targetHit || priceDropped || availChanged) {
        const reason: PriceWatcherSignal['reason'] = targetHit ? 'target_reached' : priceDropped ? 'price_drop' : 'availability_changed';
        const summary = reason === 'availability_changed'
          ? `${w.title}: zmiana dostępności (${w.lastAvailability} → ${extracted.availability}).`
          : `${w.title}: cena ${extracted.price} ${extracted.currency}${w.lastPrice !== null ? ` (było ${w.lastPrice} ${w.currency})` : ''}.`;
        signals.push({
          watcherId: w.id, title: w.title, url: w.url, reason,
          previousPrice: w.lastPrice, currentPrice: extracted.price, currency: extracted.currency,
          previousAvailability: w.lastAvailability, currentAvailability: extracted.availability, summary,
        });
      }
      await updatePriceWatcherState(w.id, extracted, nowIso);
    } catch (err) {
      errors.push({ watcherId: w.id, error: err instanceof Error ? err.message : 'Fetch error' });
    }
  }
  return { checked: watchers.length, changed: signals.length, signals, errors };
}
