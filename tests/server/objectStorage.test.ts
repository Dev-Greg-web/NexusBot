import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CloudflareR2Storage,
  createObjectStorage,
  getR2Config,
  isR2Configured,
  LocalFsStorage,
  normalizeObjectKey,
  type S3ClientLike,
} from '../../shared/storage/objectStorage.ts';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('objectStorage (LocalFsStorage & CloudflareR2Storage)', () => {
  it('supports put, getBuffer, getStream(range), exists, and delete on LocalFsStorage', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-store-'));
    tempDirs.push(root);
    const storage = new LocalFsStorage(root);
    const payload = Buffer.from('Hello NEXUS Cloud Storage!');

    expect(await storage.exists('documents/test.txt')).toBe(false);
    const res = await storage.put('documents/test.txt', payload);
    expect(res.sizeBytes).toBe(payload.byteLength);
    expect(await storage.exists('documents/test.txt')).toBe(true);

    const readBack = await storage.getBuffer('documents/test.txt');
    expect(readBack.toString('utf8')).toBe('Hello NEXUS Cloud Storage!');

    const chunks: Buffer[] = [];
    for await (const c of await storage.getStream('documents/test.txt', { start: 6, end: 10 })) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe('NEXUS');

    expect(await storage.delete('documents/test.txt')).toBe(true);
    expect(await storage.exists('documents/test.txt')).toBe(false);
    expect(await storage.delete('documents/test.txt')).toBe(false);
  });

  it('blocks path traversal and invalid keys', () => {
    expect(() => normalizeObjectKey('../secret.txt')).toThrow(/traversal/i);
    expect(() => normalizeObjectKey('/etc/passwd')).toThrow(/absolute/i);
    expect(() => normalizeObjectKey('a/../../b')).toThrow(/traversal/i);
    expect(() => normalizeObjectKey('bad\0key')).toThrow(/invalid/i);
    expect(normalizeObjectKey('documents\\sub/file.pdf')).toBe('documents/sub/file.pdf');
  });

  it('supports put, getBuffer, range stream, exists, delete, and headBucket on CloudflareR2Storage (mocked S3)', async () => {
    const bucket = new Map<string, Buffer>();
    const mockClient: S3ClientLike = {
      async send(cmd: unknown) {
        const c = cmd as { constructor: { name: string }; input: Record<string, unknown> };
        const key = String(c.input.Key ?? '');
        switch (c.constructor.name) {
          case 'PutObjectCommand':
            bucket.set(key, Buffer.from(c.input.Body as Buffer));
            return {};
          case 'GetObjectCommand': {
            const buf = bucket.get(key);
            if (!buf) {
              const e = new Error('NoSuchKey');
              e.name = 'NoSuchKey';
              throw e;
            }
            const range = typeof c.input.Range === 'string' ? c.input.Range : '';
            if (range.startsWith('bytes=')) {
              const [s, e] = range.slice(6).split('-').map(Number);
              return { Body: Readable.from([buf.subarray(s, e + 1)]) };
            }
            return { Body: Readable.from([buf]) };
          }
          case 'HeadObjectCommand':
            if (!bucket.has(key)) {
              const e = new Error('NotFound');
              e.name = 'NotFound';
              throw e;
            }
            return {};
          case 'DeleteObjectCommand':
            bucket.delete(key);
            return {};
          case 'HeadBucketCommand':
            return {};
          default:
            throw new Error(`Unexpected command: ${c.constructor.name}`);
        }
      },
    };

    const r2 = new CloudflareR2Storage(
      { accountId: 'acc123', accessKeyId: 'key', secretAccessKey: 'sec', bucketName: 'nexus-test' },
      mockClient,
    );

    expect(r2.provider).toBe('r2');
    expect(await r2.exists('documents/report.pdf')).toBe(false);
    await r2.put('documents/report.pdf', Buffer.from('%PDF-1.7-HELLO'), 'application/pdf');
    expect(await r2.exists('documents/report.pdf')).toBe(true);
    expect((await r2.getBuffer('documents/report.pdf')).toString('utf8')).toBe('%PDF-1.7-HELLO');

    const parts: Buffer[] = [];
    for await (const chunk of await r2.getStream('documents/report.pdf', { start: 9, end: 13 })) {
      parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    expect(Buffer.concat(parts).toString('utf8')).toBe('HELLO');

    expect((await r2.headBucket()).ok).toBe(true);
    expect(await r2.delete('documents/report.pdf')).toBe(true);
    expect(await r2.exists('documents/report.pdf')).toBe(false);
  });

  it('selects CloudflareR2Storage only when R2 env vars are complete in cloud or explicit r2 mode', () => {
    expect(isR2Configured({})).toBe(false);
    const r2Env = {
      R2_ACCOUNT_ID: 'acc',
      R2_ACCESS_KEY_ID: 'id',
      R2_SECRET_ACCESS_KEY: 'secret',
      R2_BUCKET_NAME: 'bucket',
    };
    expect(isR2Configured(r2Env)).toBe(true);
    expect(createObjectStorage({ NEXUS_RUNTIME_MODE: 'local', ...r2Env }).provider).toBe('local');
    expect(createObjectStorage({ NEXUS_RUNTIME_MODE: 'cloud', ...r2Env }).provider).toBe('r2');
    expect(createObjectStorage({ NEXUS_STORAGE_PROVIDER: 'r2', ...r2Env }).provider).toBe('r2');
    expect(createObjectStorage({ NEXUS_RUNTIME_MODE: 'cloud' }).provider).toBe('local');
  });

  it('supports custom S3_ENDPOINT and S3_REGION without R2_ACCOUNT_ID (e.g. Backblaze B2)', () => {
    const b2Env = {
      S3_ENDPOINT: 'https://s3.eu-central-003.backblazeb2.com',
      S3_REGION: 'eu-central-003',
      R2_ACCESS_KEY_ID: 'b2-key',
      R2_SECRET_ACCESS_KEY: 'b2-secret',
      R2_BUCKET_NAME: 'nexus-b2',
    };
    expect(isR2Configured(b2Env)).toBe(true);
    expect(getR2Config(b2Env)).toEqual({
      accountId: '',
      accessKeyId: 'b2-key',
      secretAccessKey: 'b2-secret',
      bucketName: 'nexus-b2',
      endpoint: 'https://s3.eu-central-003.backblazeb2.com',
      region: 'eu-central-003',
    });
    expect(createObjectStorage({ NEXUS_RUNTIME_MODE: 'cloud', ...b2Env }).provider).toBe('r2');
  });
});
