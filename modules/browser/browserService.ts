import { formatSearchResults, searchWeb } from '../tools/webSearch.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateToolArgs } from '../computer-use/toolSchemaValidator.ts';
import { assessSearchRelevance, detectPageAccessBarrier } from './browserRelevance.ts';
import { BROWSER_TOOLS } from './browserTools.ts';
import { assertPublicHttpUrl, fetchPublicPageResponse, isPrivateOrReservedIp } from './ssrfGuard.ts';

export { assertPublicHttpUrl, isPrivateOrReservedIp };

const decodeHtml = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

const textOnly = (s: string) =>
  decodeHtml(s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());

export async function fetchPublicUrl(
  rawUrl: string,
  opts: { timeoutMs?: number; maxChars?: number; followRedirects?: boolean; fetcher?: typeof fetch } = {},
): Promise<{
  ok: boolean;
  url: string;
  finalUrl: string;
  statusCode: number | null;
  contentType: string;
  title: string;
  text: string;
  truncated: boolean;
  redirectCount: number;
  error?: string;
}> {
  const maxChars = Math.min(20_000, Math.max(500, opts.maxChars ?? 8000));
  const { response: res, finalUrl, redirectCount, redirectStopped } = await fetchPublicPageResponse(rawUrl, {
    timeoutMs: opts.timeoutMs,
    followRedirects: opts.followRedirects,
    fetcher: opts.fetcher,
    module: 'browser-service',
  });

  const contentType = res.headers.get('content-type') ?? '';
  if (redirectStopped) {
    return {
      ok: false,
      url: rawUrl,
      finalUrl,
      statusCode: res.status,
      contentType,
      title: '',
      text: '',
      truncated: false,
      redirectCount,
      error: redirectStopped,
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      url: rawUrl,
      finalUrl,
      statusCode: res.status,
      contentType,
      title: '',
      text: '',
      truncated: false,
      redirectCount,
      error: `HTTP ${res.status} ${res.statusText || 'error'} for ${finalUrl}.`,
    };
  }

  const rawBody = await res.text();
  let title = '';
  let cleanText = '';
  if (/html/i.test(contentType) || /<html/i.test(rawBody.slice(0, 512))) {
    const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    title = titleMatch ? textOnly(titleMatch[1]) : '';
    cleanText = textOnly(
      rawBody
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' '),
    );
  } else {
    cleanText = rawBody.trim();
  }
  const truncated = cleanText.length > maxChars;
  return {
    ok: true,
    url: rawUrl,
    finalUrl,
    statusCode: res.status,
    contentType,
    title,
    text: truncated ? cleanText.slice(0, maxChars) : cleanText,
    truncated,
    redirectCount,
  };
}

export async function executeBrowserTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { fetcher?: typeof fetch; taskId?: string } = {},
): Promise<ComputerToolResult> {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    killSwitch.assertAuthorized();
    const schema = BROWSER_TOOLS.find((t) => t.name === toolName)?.inputSchema;
    if (schema) {
      const check = validateToolArgs(schema, args);
      if (!check.valid) {
        return { ...base, ok: false, status: 'error', text: '', error: `Invalid arguments: ${check.errors.join(' ')}`, verified: false, durationMs: Date.now() - started };
      }
    }

    if (toolName !== 'browser_open_url' && toolName !== 'browser_web_search') {
      const { executeChromeSessionTool } = await import('./chromeSessionTools.ts');
      return await executeChromeSessionTool(toolName, args, { taskId: opts.taskId, started });
    }

    if (toolName === 'browser_open_url') {
      const result = await fetchPublicUrl(String(args.url), {
        timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
        maxChars: typeof args.maxChars === 'number' ? args.maxChars : undefined,
        followRedirects: typeof args.followRedirects === 'boolean' ? args.followRedirects : true,
        fetcher: opts.fetcher,
      });
      const barrier = result.ok
        ? detectPageAccessBarrier(result.finalUrl, result.title, result.text)
        : { blocked: false as const };
      const verified = result.ok && !barrier.blocked;
      const barrierPrefix = barrier.blocked ? `[PAGE BARRIER: ${barrier.kind}] ${barrier.reason}\n` : '';
      return {
        ...base,
        ok: result.ok,
        status: !result.ok ? 'error' : verified ? 'verified' : 'executed',
        text: result.ok
          ? `${barrierPrefix}URL: ${result.finalUrl}\nStatus: ${result.statusCode}\nTitle: ${result.title || '(untitled)'}\nContent (${result.text.length} chars${result.truncated ? ', truncated' : ''}):\n${result.text}`
          : '',
        error: result.error,
        raw: { ...result, sourceType: 'fetched_page', barrier: barrier.blocked ? barrier : undefined },
        verified,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'browser_web_search') {
      const query = String(args.query);
      const maxResults = typeof args.maxResults === 'number' ? Math.min(8, Math.max(1, Math.round(args.maxResults))) : 8;
      const results = (await searchWeb(query, opts.fetcher)).slice(0, maxResults);
      const relevance = assessSearchRelevance(query, results);
      const verified = relevance.withContentCount > 0 && relevance.relevantCount > 0;
      const warningPrefix = relevance.warning ? `[SEARCH WARNING] ${relevance.warning}\n\n` : '';
      return {
        ...base,
        ok: true,
        status: verified ? 'verified' : 'executed',
        text: `${warningPrefix}${formatSearchResults(results)}`,
        raw: {
          query,
          count: results.length,
          withContentCount: relevance.withContentCount,
          relevantCount: relevance.relevantCount,
          snippetOnly: relevance.snippetOnly,
          lowRelevance: relevance.lowRelevance,
          results,
        },
        verified,
        durationMs: Date.now() - started,
      };
    }

    return { ...base, ok: false, status: 'error', text: '', error: `Unknown browser tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const blocked = /SSRF blocked|Blocked URL|Emergency Stop/i.test(msg);
    return { ...base, ok: false, status: blocked ? 'blocked' : 'error', text: '', error: msg, verified: false, durationMs: Date.now() - started };
  }
}

export interface DevServerVerificationResult {
  ok: boolean;
  consoleErrors: string[];
  screenshotBuffer?: Buffer;
  url: string;
}

export async function verifyLocalDevServerInChrome(opts: {
  url: string;
  taskId: string;
  executionId: string;
  timeoutMs?: number;
}): Promise<DevServerVerificationResult> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const consoleErrors: string[] = [];
  let ws: import('ws').WebSocket | null = null;

  try {
    killSwitch.assertAuthorized();
    const { chromeSessionManager } = await import('./chromeSessionManager.ts');
    await chromeSessionManager.ensureConnected({ startIfMissing: true });
    const { target } = await chromeSessionManager.openOrFocusUrl(opts.url, { taskId: opts.taskId });
    const wsUrl = target.webSocketDebuggerUrl;
    if (!wsUrl) {
      return { ok: false, consoleErrors: ['No webSocketDebuggerUrl available for Chrome target.'], url: opts.url };
    }

    const { default: WebSocket } = await import('ws');
    ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), Math.min(timeoutMs, 5_000));
      ws!.once('open', () => { clearTimeout(timer); resolve(); });
      ws!.once('error', (err) => { clearTimeout(timer); reject(err); });
    });

    let nextId = 1;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
          method?: string;
          params?: Record<string, unknown>;
        };
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const p = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP command error'));
          else p.resolve(msg.result);
          return;
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          const args = Array.isArray(msg.params.args) ? msg.params.args : [];
          const text = args
            .map((a) => {
              const obj = a as { value?: unknown; description?: string };
              return typeof obj.value === 'string' ? obj.value : obj.description ?? JSON.stringify(obj.value ?? '');
            })
            .join(' ')
            .trim();
          if (text) consoleErrors.push(text.slice(0, 500));
        } else if (msg.method === 'Runtime.exceptionThrown') {
          const details = msg.params?.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
          const text = details?.exception?.description || details?.text || 'Unhandled runtime exception';
          consoleErrors.push(String(text).slice(0, 500));
        }
      } catch {
        // ignore malformed CDP frames
      }
    });

    const sendCdp = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        });
        ws!.send(JSON.stringify({ id, method, params }));
      });

    await sendCdp('Runtime.enable');
    await sendCdp('Page.enable');
    await sendCdp('Page.navigate', { url: opts.url });
    await new Promise((r) => setTimeout(r, 1_000));

    let screenshotBuffer: Buffer | undefined;
    try {
      const shot = (await sendCdp('Page.captureScreenshot', { format: 'png' })) as { data?: string };
      if (shot?.data) screenshotBuffer = Buffer.from(shot.data, 'base64');
    } catch {
      // Screenshot is best-effort
    }

    return {
      ok: consoleErrors.length === 0,
      consoleErrors,
      screenshotBuffer,
      url: opts.url,
    };
  } catch (err) {
    return {
      ok: false,
      consoleErrors: [...consoleErrors, err instanceof Error ? err.message : String(err)],
      url: opts.url,
    };
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore close errors
    }
  }
}
