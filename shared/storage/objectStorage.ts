import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getRuntimeConfig } from '../config/runtimeMode.ts';

export interface ObjectByteRange {
  start: number;
  end: number;
}

export interface ObjectStorage {
  readonly provider: 'local' | 'r2';
  put(key: string, content: Buffer, contentType?: string): Promise<{ sizeBytes: number }>;
  getBuffer(key: string): Promise<Buffer>;
  getStream(key: string, range?: ObjectByteRange): Promise<Readable>;
  delete(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
  headBucket?(): Promise<{ ok: boolean; error?: string }>;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint?: string;
  region?: string;
}

export function getR2Config(env: NodeJS.ProcessEnv = process.env): R2Config | null {
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? '';
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const bucketName = env.R2_BUCKET_NAME?.trim() ?? '';
  const endpoint = env.S3_ENDPOINT?.trim() || undefined;
  const region = env.S3_REGION?.trim() || undefined;
  if ((!endpoint && !accountId) || !accessKeyId || !secretAccessKey || !bucketName) return null;
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    ...(endpoint ? { endpoint } : {}),
    ...(region ? { region } : {}),
  };
}

export function isR2Configured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getR2Config(env) !== null;
}

export function normalizeObjectKey(rawKey: string): string {
  if (!rawKey || typeof rawKey !== 'string' || rawKey.includes('\0')) {
    throw new Error('Invalid storage key.');
  }
  const unified = rawKey.replace(/\\/g, '/').trim();
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) {
    throw new Error('Path traversal blocked: absolute keys are not allowed.');
  }
  const parts = unified.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) {
    throw new Error('Path traversal blocked: ".." segments are not allowed.');
  }
  const normalized = parts.join('/');
  if (!normalized) throw new Error('Storage key cannot be empty.');
  return normalized;
}

export class LocalFsStorage implements ObjectStorage {
  readonly provider = 'local' as const;
  readonly rootDir: string;

  constructor(rootDir = process.env.NEXUS_MEDIA_DIR?.trim() || path.resolve(process.cwd(), 'data', 'media')) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafePath(key: string): string {
    const cleanKey = normalizeObjectKey(key);
    const resolvedRoot = fs.existsSync(this.rootDir) ? fs.realpathSync(this.rootDir) : this.rootDir;
    const candidate = path.resolve(resolvedRoot, cleanKey);
    const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
    if (candidate !== resolvedRoot && !candidate.startsWith(prefix)) {
      throw new Error('Path traversal blocked: key escapes storage root.');
    }
    return candidate;
  }

  async put(key: string, content: Buffer): Promise<{ sizeBytes: number }> {
    const target = this.resolveSafePath(key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, content);
    return { sizeBytes: content.byteLength };
  }

  async getBuffer(key: string): Promise<Buffer> {
    const target = this.resolveSafePath(key);
    return fs.promises.readFile(target);
  }

  async getStream(key: string, range?: ObjectByteRange): Promise<Readable> {
    const target = this.resolveSafePath(key);
    return range
      ? fs.createReadStream(target, { start: range.start, end: range.end })
      : fs.createReadStream(target);
  }

  async delete(key: string): Promise<boolean> {
    const target = this.resolveSafePath(key);
    if (!fs.existsSync(target)) return false;
    await fs.promises.unlink(target);
    return true;
  }

  async exists(key: string): Promise<boolean> {
    try {
      return fs.existsSync(this.resolveSafePath(key));
    } catch {
      return false;
    }
  }
}

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

function toNodeReadable(body: unknown): Readable {
  if (body instanceof Readable) return body;
  if (body && typeof (body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === 'function') {
    return Readable.from(
      (async function* () {
        const bytes = await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
        yield Buffer.from(bytes);
      })(),
    );
  }
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    return Readable.from([Buffer.from(body)]);
  }
  if (typeof body === 'string') {
    return Readable.from([Buffer.from(body, 'utf8')]);
  }
  throw new Error('Unexpected S3 response body type.');
}

export class CloudflareR2Storage implements ObjectStorage {
  readonly provider = 'r2' as const;
  readonly bucketName: string;
  private readonly client: S3ClientLike;

  constructor(config: R2Config, injectedClient?: S3ClientLike) {
    this.bucketName = config.bucketName;
    const customEndpoint = config.endpoint?.trim() || '';
    const isCustomS3 = Boolean(customEndpoint && !customEndpoint.includes('r2.cloudflarestorage.com'));
    const b2RegionMatch = /s3\.([a-z0-9-]+)\.backblazeb2\.com/i.exec(customEndpoint);
    const resolvedRegion = config.region?.trim() || b2RegionMatch?.[1] || 'auto';
    this.client =
      injectedClient ??
      new S3Client({
        region: resolvedRegion,
        endpoint: customEndpoint || `https://${config.accountId}.r2.cloudflarestorage.com`,
        ...(isCustomS3 ? { forcePathStyle: true } : {}),
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  async put(key: string, content: Buffer, contentType?: string): Promise<{ sizeBytes: number }> {
    const cleanKey = normalizeObjectKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: cleanKey,
        Body: content,
        ContentType: contentType ?? 'application/octet-stream',
      }),
    );
    return { sizeBytes: content.byteLength };
  }

  async getBuffer(key: string): Promise<Buffer> {
    const stream = await this.getStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async getStream(key: string, range?: ObjectByteRange): Promise<Readable> {
    const cleanKey = normalizeObjectKey(key);
    const res = (await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: cleanKey,
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }),
    )) as { Body?: unknown };
    return toNodeReadable(res.Body);
  }

  async delete(key: string): Promise<boolean> {
    const cleanKey = normalizeObjectKey(key);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: cleanKey,
      }),
    );
    return true;
  }

  async exists(key: string): Promise<boolean> {
    const cleanKey = normalizeObjectKey(key);
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: cleanKey,
        }),
      );
      return true;
    } catch (err) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (code === 'NotFound' || code === 'NoSuchKey' || status === 404) return false;
      throw err;
    }
  }

  async headBucket(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
      return { ok: true };
    } catch (err) {
      const e = err as { name?: string; message?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
      const code = e?.Code || e?.name || 'Error';
      const status = e?.$metadata?.httpStatusCode;
      const msg = e?.message && e.message !== 'UnknownError' ? e.message : '';
      const parts = [code, status ? `HTTP ${status}` : '', msg].filter(Boolean);
      return { ok: false, error: parts.join(' | ') || 'Unknown S3 error' };
    }
  }
}

export function createObjectStorage(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  const r2 = getR2Config(env);
  const preferR2 = env.NEXUS_STORAGE_PROVIDER?.trim().toLowerCase() === 'r2' || getRuntimeConfig(env).isCloud;
  if (r2 && preferR2) {
    return new CloudflareR2Storage(r2);
  }
  return new LocalFsStorage(env.NEXUS_MEDIA_DIR?.trim() || path.resolve(process.cwd(), 'data', 'media'));
}
