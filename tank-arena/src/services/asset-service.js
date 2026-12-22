// 服务层：静态资源的路径校验、MIME 判定与读取（零依赖）。
// 只服务 publicDir 之内的文件；URL 编码非法 → 400，越界 → 403，不存在/非文件 → 404。

import fsp from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../core/errors.js';

export const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
});

export function resolveAssetPath(publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'URL 编码非法');
  }
  if (decoded === '/') decoded = '/index.html';
  const relative = path.normalize(decoded).replace(/^[/\\]+/, '');
  const fullPath = path.resolve(publicDir, relative);
  const rootWithSep = publicDir.endsWith(path.sep) ? publicDir : publicDir + path.sep;
  if (fullPath !== publicDir && !fullPath.startsWith(rootWithSep)) {
    throw new ApiError(403, 'FORBIDDEN', '禁止访问该路径');
  }
  return fullPath;
}

export function createAssetService(publicDir) {
  async function serve(req, res, pathname) {
    const fullPath = resolveAssetPath(publicDir, pathname);
    let stat;
    try {
      stat = await fsp.stat(fullPath);
    } catch {
      throw new ApiError(404, 'NOT_FOUND', '资源不存在');
    }
    if (!stat.isFile()) throw new ApiError(404, 'NOT_FOUND', '资源不存在');
    const ext = path.extname(fullPath).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const data = await fsp.readFile(fullPath);
    res.end(data);
  }
  return { serve, resolveAssetPath: (pathname) => resolveAssetPath(publicDir, pathname) };
}
