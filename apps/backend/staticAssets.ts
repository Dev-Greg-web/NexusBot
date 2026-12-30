import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const DIST_ROOT = path.resolve(process.cwd(), 'dist');

export function tryServeStaticFrontend(pathname: string, res: ServerResponse, method = 'GET'): boolean {
  if (pathname.startsWith('/api/') || pathname === '/api' || pathname.startsWith('/ws')) {
    return false;
  }
  if (!fs.existsSync(DIST_ROOT)) {
    return false;
  }

  const decoded = (() => {
    try { return decodeURIComponent(pathname); } catch { return pathname; }
  })();
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_ROOT, rel);
  const prefix = DIST_ROOT.endsWith(path.sep) ? DIST_ROOT : `${DIST_ROOT}${path.sep}`;

  if (resolved !== DIST_ROOT && !resolved.startsWith(prefix)) {
    return false;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (path.extname(rel)) return false;
    filePath = path.join(DIST_ROOT, 'index.html');
    if (!fs.existsSync(filePath)) return false;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (method.toUpperCase() === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(filePath).pipe(res);
  return true;
}
