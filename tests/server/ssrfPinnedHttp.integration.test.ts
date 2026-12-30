import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_RESPONSE_BODY_BYTES,
  fetchPublicPageResponse,
  pinnedHttpGet,
  type DnsLookupFn,
} from '../../modules/browser/ssrfGuard.ts';

type Closable = { close: (cb?: (err?: Error) => void) => unknown };
const openServers: Closable[] = [];

async function listenHttp(
  handler: http.RequestListener,
  host: '127.0.0.1' | '::1' = '127.0.0.1',
): Promise<{ port: number; server: http.Server }> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => resolve());
  });
  const addr = server.address() as net.AddressInfo;
  return { port: addr.port, server };
}

async function listenTcp(onSocket: (socket: net.Socket) => void): Promise<number> {
  const server = net.createServer(onSocket);
  openServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return (server.address() as net.AddressInfo).port;
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

describe('SSRF Guard Node 24 pinnedHttpGet integration (real node:http/node:net)', () => {
  it('fetches over IPv4 with real pinnedHttpGet and preserves Host header (no ERR_INVALID_IP_ADDRESS)', async () => {
    let seenHost = '';
    let seenPath = '';
    const { port } = await listenHttp((req, res) => {
      seenHost = req.headers.host ?? '';
      seenPath = req.url ?? '';
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ipv4-pinned-ok');
    }, '127.0.0.1');

    const target = new URL(`http://public.example:${port}/hello?x=1`);
    const res = await pinnedHttpGet(
      target,
      { address: '127.0.0.1', family: 4 },
      { headers: { 'User-Agent': 'nexus-test' }, timeoutMs: 3000 },
    );
    expect(res.status).toBe(200);
    expect(res.url).toBe(target.href);
    expect(await res.text()).toBe('ipv4-pinned-ok');
    expect(seenHost).toBe(`public.example:${port}`);
    expect(seenPath).toBe('/hello?x=1');
  });

  it('fetches over IPv6 loopback with real pinnedHttpGet when environment supports IPv6', async () => {
    let port = 0;
    let seenHost = '';
    try {
      const started = await listenHttp((req, res) => {
        seenHost = req.headers.host ?? '';
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ipv6-pinned-ok');
      }, '::1');
      port = started.port;
    } catch {
      return;
    }

    const target = new URL(`http://public6.example:${port}/v6`);
    const res = await pinnedHttpGet(
      target,
      { address: '::1', family: 6 },
      { headers: { 'User-Agent': 'nexus-test' }, timeoutMs: 3000 },
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ipv6-pinned-ok');
    expect(seenHost).toBe(`public6.example:${port}`);
  });

  it('enforces hard total deadline even when server trickles bytes continuously', async () => {
    const timers: ReturnType<typeof setInterval>[] = [];
    const { port } = await listenHttp((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('start');
      const iv = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write('a');
        else clearInterval(iv);
      }, 40);
      timers.push(iv);
    });

    try {
      const target = new URL(`http://slow.example:${port}/trickle`);
      await expect(
        pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, { headers: {}, timeoutMs: 180 }),
      ).rejects.toMatchObject({ name: 'TimeoutError', code: 'ETIMEDOUT' });
    } finally {
      for (const iv of timers) clearInterval(iv);
    }
  });

  it('rejects responses exceeding 5 MB via Content-Length and via chunked stream', async () => {
    const { port: clPort } = await listenHttp((_req, res) => {
      res.writeHead(200, { 'content-length': String(MAX_RESPONSE_BODY_BYTES + 1) });
      res.write(Buffer.alloc(1024));
    });
    await expect(
      pinnedHttpGet(
        new URL(`http://big.example:${clPort}/cl`),
        { address: '127.0.0.1', family: 4 },
        { headers: {}, timeoutMs: 3000 },
      ),
    ).rejects.toMatchObject({ name: 'ResponseSizeLimitError', code: 'ERR_BODY_TOO_LARGE' });

    const { port: streamPort } = await listenHttp((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      const chunk = Buffer.alloc(512 * 1024, 0x41);
      const sendNext = () => {
        if (res.destroyed || res.writableEnded) return;
        const ok = res.write(chunk);
        if (ok) setImmediate(sendNext);
        else res.once('drain', sendNext);
      };
      sendNext();
    });
    await expect(
      pinnedHttpGet(
        new URL(`http://big.example:${streamPort}/chunked`),
        { address: '127.0.0.1', family: 4 },
        { headers: {}, timeoutMs: 5000 },
      ),
    ).rejects.toMatchObject({ name: 'ResponseSizeLimitError', code: 'ERR_BODY_TOO_LARGE' });
  });

  it('follows valid public redirect chain via real fetchPublicPageResponse + real pinnedHttpGet', async () => {
    const seenValidatedIps: string[] = [];
    const { port } = await listenHttp((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { location: `http://target.example:${port}/final` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('public-redirect-final');
    });

    const dnsLookup: DnsLookupFn = async (host) => {
      if (host === 'start.example') return [{ address: '93.184.216.34', family: 4 }];
      if (host === 'target.example') return [{ address: '93.184.216.35', family: 4 }];
      throw Object.assign(new Error(`ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    };

    const { response, finalUrl, redirectCount, redirectStopped } = await fetchPublicPageResponse(
      `http://start.example:${port}/start`,
      {
        dnsLookup,
        timeoutMs: 3000,
        // Test seam: verify full SSRF validation produced a public IP, then route socket to local node:http server via real pinnedHttpGet.
        pinnedGet: (target, pinned, opts) => {
          seenValidatedIps.push(pinned.address);
          expect(pinned.address.startsWith('93.184.216.')).toBe(true);
          return pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, opts);
        },
      },
    );

    expect(redirectStopped).toBeUndefined();
    expect(redirectCount).toBe(1);
    expect(finalUrl).toBe(`http://target.example:${port}/final`);
    expect(seenValidatedIps).toEqual(['93.184.216.34', '93.184.216.35']);
    expect(await response.text()).toBe('public-redirect-final');
  });

  it('blocks redirect to literal private IP and to hostname resolving to private IP', async () => {
    let secretHits = 0;
    const { port } = await listenHttp((req, res) => {
      if (req.url === '/secret') {
        secretHits++;
        res.writeHead(200);
        res.end('SECRET');
        return;
      }
      if (req.url === '/to-loopback') {
        res.writeHead(302, { location: `http://127.0.0.1:${port}/secret` });
        res.end();
        return;
      }
      res.writeHead(302, { location: `http://internal.example:${port}/secret` });
      res.end();
    });

    const dnsLookup: DnsLookupFn = async (host) => {
      if (host === 'start.example') return [{ address: '93.184.216.34', family: 4 }];
      if (host === 'internal.example') return [{ address: '10.0.0.1', family: 4 }];
      throw new Error(`Unexpected DNS lookup: ${host}`);
    };

    const pinnedGet: typeof pinnedHttpGet = (target, pinned, opts) => {
      expect(pinned.address).toBe('93.184.216.34');
      return pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, opts);
    };

    await expect(
      fetchPublicPageResponse(`http://start.example:${port}/to-loopback`, { dnsLookup, pinnedGet, timeoutMs: 3000 }),
    ).rejects.toThrow(/SSRF blocked/i);
    await expect(
      fetchPublicPageResponse(`http://start.example:${port}/to-internal`, { dnsLookup, pinnedGet, timeoutMs: 3000 }),
    ).rejects.toThrow(/SSRF blocked/i);
    expect(secretHits).toBe(0);
  });

  it('cancels in-flight pinnedHttpGet via AbortController with AbortError distinct from TimeoutError', async () => {
    const { port } = await listenHttp((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('partial');
    });
    const controller = new AbortController();
    const promise = pinnedHttpGet(
      new URL(`http://abort.example:${port}/hang`),
      { address: '127.0.0.1', family: 4 },
      { headers: {}, timeoutMs: 5000, signal: controller.signal },
    );
    setTimeout(() => controller.abort(new Error('Cancelled by user')), 50);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });
  });

  it('propagates DNS lookup errors cleanly', async () => {
    const dnsLookup: DnsLookupFn = async (host) => {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    };
    await expect(
      fetchPublicPageResponse('http://missing.example/', { dnsLookup, timeoutMs: 3000 }),
    ).rejects.toMatchObject({ code: 'ENOTFOUND' });
  });

  it('rejects malformed HTTP responses with parse error distinct from TimeoutError', async () => {
    const port = await listenTcp((socket) => {
      socket.once('data', () => {
        socket.end('NOT_VALID_HTTP\r\n\r\n');
      });
    });
    let caught: unknown;
    try {
      await pinnedHttpGet(
        new URL(`http://broken.example:${port}/bad`),
        { address: '127.0.0.1', family: 4 },
        { headers: {}, timeoutMs: 3000 },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { name?: string }).name).not.toBe('TimeoutError');
    expect((caught as { code?: string }).code).toMatch(/HPE_/);
  });
});
