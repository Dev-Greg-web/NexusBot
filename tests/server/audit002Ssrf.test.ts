import { describe, expect, it, vi } from 'vitest';
import { assertPublicHttpUrl, createPinnedLookup, fetchPublicPageResponse } from '../../modules/browser/ssrfGuard.ts';
import { searchWeb } from '../../modules/tools/webSearch.ts';

function htmlRes(body: string, _url = '', status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html' },
  });
}

function redirectRes(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

describe('AUDIT-002: SSRF redirect & IPv4/IPv6 validation', () => {
  it('blocks SSRF redirects in searchWeb (no redirect: follow bypass)', async () => {
    const requestedUrls: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      if (url.startsWith('https://www.bing.com/search')) {
        return htmlRes(
          '<li class="b_algo"><h2><a href="https://public.example/go">Public</a></h2><p>Snippet only</p></li>' +
          '<li class="b_algo"><h2><a href="https://public.example/meta">Meta</a></h2><p>Meta snippet</p></li>',
        );
      }
      expect(init?.redirect).toBe('manual');
      if (url === 'https://public.example/go') {
        return redirectRes('http://127.0.0.1:8787/api/health');
      }
      if (url === 'https://public.example/meta') {
        return redirectRes('http://169.254.169.254/latest/meta-data/');
      }
      throw new Error(`Unexpected fetch to blocked target: ${url}`);
    });

    const results = await searchWeb('ssrf test', fetcher as unknown as typeof fetch);
    expect(results).toHaveLength(2);
    expect(results[0].content).toBeUndefined();
    expect(results[1].content).toBeUndefined();
    expect(requestedUrls.some((u) => u.includes('127.0.0.1') || u.includes('169.254.169.254'))).toBe(false);
  });

  it('blocks multi-hop redirect chain ending in private IP and caps redirect loops', async () => {
    const chainFetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://a.example/start') return redirectRes('https://b.example/hop1');
      if (url === 'https://b.example/hop1') return redirectRes('http://[::ffff:127.0.0.1]:8080/secret');
      throw new Error(`Should not fetch ${url}`);
    });
    await expect(
      fetchPublicPageResponse('https://a.example/start', { fetcher: chainFetcher as unknown as typeof fetch }),
    ).rejects.toThrow(/SSRF blocked/i);

    let hop = 0;
    const loopFetcher = vi.fn(async () => redirectRes(`https://loop.example/step-${++hop}`));
    const loopRes = await fetchPublicPageResponse('https://loop.example/step-0', { fetcher: loopFetcher as unknown as typeof fetch });
    expect(loopRes.redirectStopped).toMatch(/Too many redirects/i);
    expect(loopRes.redirectCount).toBe(5);
  });

  it('allows valid public redirect chains', async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://old.example/doc') return redirectRes('https://new.example/doc', 301);
      if (url === 'https://new.example/doc') return htmlRes('<html><body>OK public</body></html>', url);
      throw new Error(`Unexpected ${url}`);
    });
    const res = await fetchPublicPageResponse('https://old.example/doc', { fetcher: fetcher as unknown as typeof fetch });
    expect(res.redirectStopped).toBeUndefined();
    expect(res.finalUrl).toBe('https://new.example/doc');
    expect(res.redirectCount).toBe(1);
    expect(await res.response.text()).toContain('OK public');
  });

  it('rejects private, reserved, IPv4-mapped IPv6, trailing-dot, and alternate numeric IP URLs', async () => {
    const blocked = [
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[0:0:0:0:0:ffff:c0a8:101]/',
      'http://[0:0:0:0:0:0:0:1]/',
      'http://[::1]/',
      'http://[fe80::1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456::1]/',
      'http://[64:ff9b::127.0.0.1]/',
      'http://[2002:7f00:0001::]/',
      'http://localhost./',
      'http://sub.localhost./',
      'http://router.local./',
      'http://api.internal/',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://0177.0.0.1/',
      'http://127.1/',
      'http://198.18.0.1/',
      'http://user:pass@example.com/',
      'file:///etc/passwd',
    ];
    for (const url of blocked) {
      await expect(assertPublicHttpUrl(url, { skipDns: true }), `Expected blocked: ${url}`).rejects.toThrow();
    }
  });

  it('allows public IPv4 and IPv6 literals', async () => {
    await expect(assertPublicHttpUrl('https://1.1.1.1/', { skipDns: true })).resolves.toBeTruthy();
    await expect(assertPublicHttpUrl('https://[2606:4700:4700::1111]/', { skipDns: true })).resolves.toBeTruthy();
  });
});

describe('createPinnedLookup unit tests', () => {
  it('returns an address array when opts.all is true (Node 24 autoSelectFamily contract)', () => {
    const lookup4 = createPinnedLookup({ address: '1.1.1.1', family: 4 });
    let result4: unknown;
    lookup4('example.com', { hints: 0, all: true }, (err, address) => {
      expect(err).toBeNull();
      result4 = address;
    });
    expect(result4).toEqual([{ address: '1.1.1.1', family: 4 }]);

    const lookup6 = createPinnedLookup({ address: '2606:4700:4700::1111', family: 6 });
    let result6: unknown;
    lookup6('example.com', { hints: 0, all: true }, (err, address) => {
      expect(err).toBeNull();
      result6 = address;
    });
    expect(result6).toEqual([{ address: '2606:4700:4700::1111', family: 6 }]);
  });

  it('returns a single address and family when opts.all is omitted or false', () => {
    const lookup4 = createPinnedLookup({ address: '1.1.1.1', family: 4 });
    let res4: [unknown, unknown] | undefined;
    lookup4('example.com', { hints: 0 }, (err, address, family) => {
      expect(err).toBeNull();
      res4 = [address, family];
    });
    expect(res4).toEqual(['1.1.1.1', 4]);

    const lookup6 = createPinnedLookup({ address: '2606:4700:4700::1111', family: 6 });
    let res6: [unknown, unknown] | undefined;
    lookup6('example.com', {}, (err, address, family) => {
      expect(err).toBeNull();
      res6 = [address, family];
    });
    expect(res6).toEqual(['2606:4700:4700::1111', 6]);
  });
});
