import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type tls from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_REDIRECTS,
  assertPublicHttpUrl,
  fetchPublicPageResponse,
  pinnedHttpGet,
  type DnsLookupFn,
} from '../../modules/browser/ssrfGuard.ts';

type Closable = { close: (cb?: (err?: Error) => void) => unknown };
const openServers: Closable[] = [];
const prevCa = https.globalAgent.options.ca;
let tmpDir = '';
let certPem: Buffer;
let keyPem: Buffer;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ssrf-tls-'));
  const keyPath = path.join(tmpDir, 'key.pem');
  const certPath = path.join(tmpDir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath, '-days', '1',
      '-subj', '/CN=tls-test.example',
      '-addext', 'subjectAltName=DNS:tls-test.example,IP:127.0.0.1',
    ],
    { stdio: 'pipe' },
  );
  keyPem = fs.readFileSync(keyPath);
  certPem = fs.readFileSync(certPath);
});

afterEach(async () => {
  https.globalAgent.options.ca = prevCa;
  https.globalAgent.destroy();
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

afterAll(() => { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); });

async function listenHttps(handler: http.RequestListener): Promise<number> {
  const server = https.createServer({ key: keyPem, cert: certPem }, handler);
  openServers.push(server);
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
  return (server.address() as net.AddressInfo).port;
}

async function listenHttp(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
  return (server.address() as net.AddressInfo).port;
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

describe('Suite A: real HTTPS/TLS via production pinnedHttpGet', () => {
  it('sends original hostname as SNI, validates certificate, and connects to pinned IP', async () => {
    let seenSni: string | false | null = null;
    let seenLocalAddress: string | undefined;
    let seenHost = '';
    const port = await listenHttps((req, res) => {
      const sock = req.socket as tls.TLSSocket;
      seenSni = sock.servername;
      seenLocalAddress = sock.localAddress;
      seenHost = req.headers.host ?? '';
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('tls-pinned-ok');
    });

    https.globalAgent.options.ca = certPem;
    const res = await pinnedHttpGet(
      new URL(`https://tls-test.example:${port}/secure`),
      { address: '127.0.0.1', family: 4 },
      { headers: { 'User-Agent': 'nexus-tls-test' }, timeoutMs: 3000 },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('tls-pinned-ok');
    expect(seenSni).toBe('tls-test.example');
    expect(seenLocalAddress).toBe('127.0.0.1');
    expect(seenHost).toBe(`tls-test.example:${port}`);
  });

  it('rejects mismatched hostname and untrusted self-signed certificate', async () => {
    const port = await listenHttps((_req, res) => { res.writeHead(200); res.end('should-not-succeed'); });

    https.globalAgent.options.ca = certPem;
    await expect(
      pinnedHttpGet(new URL(`https://wrong-host.example:${port}/`), { address: '127.0.0.1', family: 4 }, { headers: {}, timeoutMs: 3000 }),
    ).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' });

    https.globalAgent.options.ca = prevCa;
    https.globalAgent.destroy();
    await expect(
      pinnedHttpGet(new URL(`https://tls-test.example:${port}/`), { address: '127.0.0.1', family: 4 }, { headers: {}, timeoutMs: 3000 }),
    ).rejects.toMatchObject({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  });

  it('does not send IP literal as SNI while still validating IP SAN', async () => {
    let seenSni: string | false | null = null;
    let seenLocalAddress: string | undefined;
    const port = await listenHttps((req, res) => {
      const sock = req.socket as tls.TLSSocket;
      seenSni = sock.servername;
      seenLocalAddress = sock.localAddress;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ip-san-ok');
    });

    https.globalAgent.options.ca = certPem;
    const res = await pinnedHttpGet(
      new URL(`https://127.0.0.1:${port}/ip`),
      { address: '127.0.0.1', family: 4 },
      { headers: {}, timeoutMs: 3000 },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ip-san-ok');
    expect(seenSni).toBeFalsy();
    expect(seenSni).not.toBe('127.0.0.1');
    expect(seenLocalAddress).toBe('127.0.0.1');
  });
});

describe('Suite B: public redirects, DNS rebinding protection & 5-redirect cap', () => {
  it('re-validates every hop in a multi-hop public redirect chain', async () => {
    const port = await listenHttp((req, res) => {
      if (req.url === '/h0') { res.writeHead(302, { location: `http://b.example:${port}/h1` }); res.end(); return; }
      if (req.url === '/h1') { res.writeHead(307, { location: `http://c.example:${port}/h2` }); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('chain-complete');
    });

    const lookedUpHosts: string[] = [];
    const pinnedIps: string[] = [];
    const ipMap: Record<string, string> = { 'a.example': '93.184.216.10', 'b.example': '93.184.216.20', 'c.example': '93.184.216.30' };
    const dnsLookup: DnsLookupFn = async (host) => { lookedUpHosts.push(host); return [{ address: ipMap[host], family: 4 }]; };

    const result = await fetchPublicPageResponse(`http://a.example:${port}/h0`, {
      dnsLookup,
      timeoutMs: 3000,
      pinnedGet: (target, pinned, opts) => {
        pinnedIps.push(pinned.address);
        return pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, opts);
      },
    });

    expect(result.redirectStopped).toBeUndefined();
    expect(result.redirectCount).toBe(2);
    expect(result.finalUrl).toBe(`http://c.example:${port}/h2`);
    expect(lookedUpHosts).toEqual(['a.example', 'b.example', 'c.example']);
    expect(pinnedIps).toEqual(['93.184.216.10', '93.184.216.20', '93.184.216.30']);
    expect(await result.response.text()).toBe('chain-complete');
  });

  it('blocks DNS rebinding on redirect hop without requesting the rebound target', async () => {
    let step2Hits = 0;
    const port = await listenHttp((req, res) => {
      if (req.url === '/step2') { step2Hits++; res.writeHead(200); res.end('REBOUND_SECRET'); return; }
      res.writeHead(302, { location: `http://rebind.example:${port}/step2` });
      res.end();
    });

    let lookupCount = 0;
    const dnsLookup: DnsLookupFn = async (host) => {
      expect(host).toBe('rebind.example');
      lookupCount++;
      return lookupCount === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '169.254.169.254', family: 4 }];
    };

    await expect(
      fetchPublicPageResponse(`http://rebind.example:${port}/step1`, {
        dnsLookup,
        timeoutMs: 3000,
        pinnedGet: (target, pinned, opts) => {
          expect(pinned.address).toBe('93.184.216.34');
          return pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, opts);
        },
      }),
    ).rejects.toThrow(/SSRF blocked/i);
    expect(lookupCount).toBe(2);
    expect(step2Hits).toBe(0);
  });

  it('stops after MAX_REDIRECTS (5) and never requests hop 6', async () => {
    const requestedPaths: string[] = [];
    const port = await listenHttp((req, res) => {
      const urlPath = req.url ?? '/';
      requestedPaths.push(urlPath);
      const n = Number(urlPath.replace('/hop-', ''));
      res.writeHead(302, { location: `http://loop.example:${port}/hop-${n + 1}` });
      res.end();
    });

    const dnsLookup: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
    const result = await fetchPublicPageResponse(`http://loop.example:${port}/hop-0`, {
      dnsLookup,
      timeoutMs: 3000,
      pinnedGet: (target, _pinned, opts) => pinnedHttpGet(target, { address: '127.0.0.1', family: 4 }, opts),
    });

    expect(MAX_REDIRECTS).toBe(5);
    expect(result.redirectCount).toBe(5);
    expect(result.redirectStopped).toMatch(/Too many redirects/i);
    expect(requestedPaths).toEqual(['/hop-0', '/hop-1', '/hop-2', '/hop-3', '/hop-4', '/hop-5']);
    expect(requestedPaths).not.toContain('/hop-6');
  });
});

describe('Suite C: DNS abort and deadline handling (no unhandled rejections)', () => {
  it('aborts caller promptly during pending DNS lookup and suppresses late DNS rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      let rejectDns!: (err: Error) => void;
      const dnsLookup: DnsLookupFn = () => new Promise((_, reject) => { rejectDns = reject; });
      const controller = new AbortController();
      const started = Date.now();
      setTimeout(() => controller.abort(new Error('user cancelled DNS')), 40);

      await expect(
        fetchPublicPageResponse('http://hang-dns.example/', { dnsLookup, signal: controller.signal, timeoutMs: 5000 }),
      ).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });

      expect(Date.now() - started).toBeLessThan(500);
      rejectDns(new Error('late DNS failure after abort'));
      await flushMicrotasks();
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('times out caller promptly during pending DNS lookup and suppresses late DNS rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const dnsLookup: DnsLookupFn = () => new Promise((_, reject) => { setTimeout(() => reject(new Error('late DNS failure after timeout')), 120); });
      const started = Date.now();

      await expect(
        assertPublicHttpUrl('http://slow-dns.example/', { dnsLookup, deadlineAt: Date.now() + 80 }),
      ).rejects.toMatchObject({ name: 'TimeoutError', code: 'ETIMEDOUT' });

      expect(Date.now() - started).toBeLessThan(500);
      await new Promise<void>((resolve) => setTimeout(resolve, 140));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
