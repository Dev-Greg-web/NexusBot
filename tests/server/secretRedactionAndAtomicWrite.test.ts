import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { redactSecrets } from '../../shared/security/secretRedaction.ts';
import { writeFileAtomicWithRetry } from '../../shared/utils/atomicWrite.ts';

describe('redactSecrets', () => {
  it('masks known provider key prefixes, Bearer tokens, JWTs, and DATABASE_URL credentials', () => {
    const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abc123def456'].join('.');
    const fakePg = 'postgresql://' + 'admin:' + 's3cr3tPass@ep-cool.neon.tech/neondb?sslmode=require';
    const sample = [
      'groq=gsk_1234567890abcdef1234',
      'gemini=AIzaSyA1234567890abcdefghij',
      'openrouter=sk-or-v1-1234567890abcdef',
      'openai=sk-proj1234567890abcdef',
      'github=ghp_1234567890abcdefghij',
      'Authorization: Bearer super_secret_token_1234',
      `jwt=${fakeJwt}`,
      `db=${fakePg}`,
    ].join(' | ');

    const out = redactSecrets(sample);
    expect(out).not.toContain('gsk_1234567890abcdef1234');
    expect(out).not.toContain('AIzaSyA1234567890abcdefghij');
    expect(out).not.toContain('sk-or-v1-1234567890abcdef');
    expect(out).not.toContain('sk-proj1234567890abcdef');
    expect(out).not.toContain('ghp_1234567890abcdefghij');
    expect(out).not.toContain('super_secret_token_1234');
    expect(out).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(out).not.toContain('s3cr3tPass');
    expect(out).toContain('[REDACTED]');
  });

  it('masks explicit known secrets (len >= 8) as whole tokens without false positives', () => {
    const input = 'flag=true enabled=false url=https://example.com/docs note=my_super_secret_val partial=my_super_secret_val_extended short=abc';
    const out = redactSecrets(input, ['true', 'false', 'abc', 'https://example.com/docs', 'my_super_secret_val']);
    expect(out).toContain('flag=true');
    expect(out).toContain('enabled=false');
    expect(out).toContain('url=https://example.com/docs');
    expect(out).toContain('short=abc');
    expect(out).toContain('note=[REDACTED]');
    expect(out).toContain('partial=my_super_secret_val_extended');
  });
});

describe('writeFileAtomicWithRetry', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('retries rename on transient EBUSY/EPERM/EACCES locks and leaves no .tmp file', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-atomic-'));
    dirs.push(dir);
    const target = path.join(dir, 'state.json');

    let attempts = 0;
    const { promises: fsp } = await import('node:fs');
    await writeFileAtomicWithRetry(target, '{"ok":true}', {
      retries: 4,
      baseDelayMs: 5,
      maxDelayMs: 10,
      renameFn: async (from, to) => {
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        if (attempts === 2) throw Object.assign(new Error('perm'), { code: 'EPERM' });
        if (attempts === 3) throw Object.assign(new Error('access'), { code: 'EACCES' });
        await fsp.rename(from, to);
      },
    });

    expect(attempts).toBe(4);
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('{"ok":true}');
  });
});
