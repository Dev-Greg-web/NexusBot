import { clearCsrfToken, ensureCsrfToken } from './apiClient';

export interface SseStreamEvent {
  type?: string;
  seq?: number;
  id?: string;
  [key: string]: unknown;
}

type SseListener = (event: SseStreamEvent) => void;

interface Subscriber {
  listener: SseListener;
  onOpen?: () => void;
}

const subscribers = new Set<Subscriber>();
const seenIds: string[] = [];
const seenIdSet = new Set<string>();
const MAX_SEEN_IDS = 600;

let eventSource: EventSource | null = null;
let lastSeq = 0;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
let connectionState: 'closed' | 'connecting' | 'open' = 'closed';

function rememberEventId(id: string): boolean {
  if (seenIdSet.has(id)) return false;
  seenIdSet.add(id);
  seenIds.push(id);
  if (seenIds.length > MAX_SEEN_IDS) {
    const oldest = seenIds.shift();
    if (oldest) seenIdSet.delete(oldest);
  }
  return true;
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
}

function closeEventSource(): void {
  if (eventSource) {
    eventSource.onopen = null;
    eventSource.onmessage = null;
    eventSource.onerror = null;
    eventSource.close();
    eventSource = null;
  }
  connectionState = 'closed';
}

function scheduleReconnect(): void {
  if (subscribers.size === 0 || reconnectTimer !== null) return;
  const delayMs = Math.min(15_000, Math.round(1_000 * Math.pow(1.6, reconnectAttempt)));
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (subscribers.size > 0) connect();
  }, delayMs);
}

function connect(): void {
  if (eventSource || subscribers.size === 0) return;
  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
  connectionState = 'connecting';
  const openStream = () => {
    if (eventSource || subscribers.size === 0) return;
    const url = lastSeq > 0 ? `/api/stream?sinceSeq=${lastSeq}` : '/api/stream';
    const es = new EventSource(url, { withCredentials: true });
    eventSource = es;

    es.onopen = () => {
      if (eventSource !== es) return;
      connectionState = 'open';
      reconnectAttempt = 0;
      for (const sub of [...subscribers]) {
        try { sub.onOpen?.(); } catch { /* ignore subscriber errors */ }
      }
    };

    es.onmessage = (ev) => {
      if (eventSource !== es) return;
      let parsed: SseStreamEvent;
      try {
        parsed = JSON.parse(ev.data) as SseStreamEvent;
      } catch {
        return;
      }
      if (typeof parsed.seq === 'number' && Number.isFinite(parsed.seq) && parsed.seq > lastSeq) {
        lastSeq = parsed.seq;
      }
      const dedupeId =
        typeof parsed.id === 'string' && parsed.id
          ? parsed.id
          : typeof parsed.seq === 'number'
            ? `seq:${parsed.seq}`
            : '';
      if (dedupeId && !rememberEventId(dedupeId)) {
        return;
      }
      if (parsed.type === 'stream.ready') return;

      for (const sub of [...subscribers]) {
        try { sub.listener(parsed); } catch { /* ignore subscriber errors */ }
      }
    };

    es.onerror = () => {
      if (eventSource !== es) return;
      closeEventSource();
      if (typeof window !== 'undefined') {
        clearCsrfToken();
        void ensureCsrfToken().catch(() => {});
      }
      scheduleReconnect();
    };
  };

  if (typeof window !== 'undefined') {
    void ensureCsrfToken().catch(() => {}).finally(openStream);
  } else {
    openStream();
  }
}

export function subscribeSse(
  listener: SseListener,
  opts?: { onOpen?: () => void },
): () => void {
  const sub: Subscriber = { listener, onOpen: opts?.onOpen };
  subscribers.add(sub);

  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
  if (!eventSource && reconnectTimer === null) {
    connect();
  } else if (connectionState === 'open' && opts?.onOpen) {
    try { opts.onOpen(); } catch { /* ignore */ }
  }

  return () => {
    subscribers.delete(sub);
    if (subscribers.size === 0 && disconnectGraceTimer === null) {
      disconnectGraceTimer = setTimeout(() => {
        disconnectGraceTimer = null;
        if (subscribers.size === 0) {
          clearTimers();
          closeEventSource();
        }
      }, 250);
    }
  };
}

export function getSseConnectionState(): {
  state: 'closed' | 'connecting' | 'open';
  subscriberCount: number;
  lastSeq: number;
  active: boolean;
} {
  return {
    state: connectionState,
    subscriberCount: subscribers.size,
    lastSeq,
    active: eventSource !== null,
  };
}

export function _resetSseClientForTest(): void {
  clearTimers();
  closeEventSource();
  subscribers.clear();
  seenIds.length = 0;
  seenIdSet.clear();
  lastSeq = 0;
  reconnectAttempt = 0;
}
