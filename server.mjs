import { headerLanguage, translate } from './public/i18n.js';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createService } from './lib/service.mjs';
import { AppError } from './lib/source.mjs';
import { checkTools } from './lib/convert.mjs';
import { createCounter } from './lib/visits.mjs';

const assets = new Map([
  ['/i18n.js', ['i18n.js', 'text/javascript; charset=utf-8']],
  ['/languages.js', ['languages.js', 'text/javascript; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/source.js', ['../lib/source.mjs', 'text/javascript; charset=utf-8']],
  ['/browser.js', ['browser.js', 'text/javascript; charset=utf-8']],
  ['/encoder.js', ['encoder.js', 'text/javascript; charset=utf-8']],
  ['/logo.svg', ['logo.svg', 'image/svg+xml']],
  ['/folder.webp', ['folder.webp', 'image/webp']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']]
]);
const policy = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' https://api.fxtwitter.com https://cdn.syndication.twimg.com https://video.twimg.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'private, no-store'
};

async function payload(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') || req.headers['sec-fetch-site'] === 'cross-site') {
    throw new AppError(403, 'badLink');
  }
  const parts = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 16384) throw new AppError(413, 'badLink');
    parts.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* invalid JSON */ }
  throw new AppError(400, 'badLink');
}

export function rangeOf(header, length) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(length - 1, Number(match[2])) : length - 1;
  return start <= end && start < length ? { start, end } : false;
}

export function createHandler(service = createService(), counter = createCounter()) {
  const visitors = new Map();
  async function downloaded(format, size, previewId) {
    const seq = counter.recordDownload();
    const time = Date.now();
    if (previewId) {
      try {
        const gif = await service.preview(previewId);
        if (gif) counter.publish(seq, format, size, time, gif);
      } catch { /* A missing clip or busy encoder should not lose a download. */ }
    }
    return counter.downloads();
  }
  function limit(req, bucket = 'media') {
    const forwarded = req.headers['x-real-ip'];
    const ip = process.env.TRUST_PROXY === '1' && isIP(forwarded || '') ? forwarded : req.socket.remoteAddress;
    const now = Date.now();
    if (visitors.size > 8192) {
      for (const [key, row] of visitors) if (row.until < now) visitors.delete(key);
      if (visitors.size > 8192) throw new AppError(503, 'busy');
    }
    const key = bucket + '/' + ip;
    let row = visitors.get(key);
    if (!row || now >= row.until) {
      row = { until: now + 60000, count: 0 };
      visitors.set(key, row);
    }
    if (++row.count > 30) throw new AppError(429, 'rate');
    return ip;
  }
  return async (req, res) => {
    const send = (code, type, body, headers = {}) => {
      if (res.destroyed) return;
      res.writeHead(code, { ...policy, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, data) => send(status, 'application/json; charset=utf-8', JSON.stringify(data));
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const preview = /^\/api\/previews\/([1-9]\d{0,14})\.gif$/.exec(path);
      if (preview && ['GET','HEAD'].includes(req.method)) {
        const gif = counter.preview(Number(preview[1]));
        if (!gif) throw new AppError(404, 'notFound');
        return send(200, 'image/gif', gif);
      }
      if (path === '/api/downloads' && req.method === 'GET') {
        return json(200, counter.downloads());
      }
      // Blob downloads never hit the attachment route. Only accept explicit
      // download events, never a preview, conversion or share-sheet open.
      if (path === '/api/downloads' && req.method === 'POST') {
        limit(req, 'downloads');
        const body = await payload(req);
        const { kind, size, id } = body;
        const format = kind === 'small' ? 'gif' : kind;
        const max = (format === 'mp4' ? 32 : 24) * 1024 * 1024;
        if (!['gif','mp4'].includes(format) || !Number.isSafeInteger(size) || size < 1 || size > max ||
            (body.publish !== undefined && typeof body.publish !== 'boolean') ||
            Object.keys(body).some(k => !['id','kind','size','publish'].includes(k))) {
          throw new AppError(400, 'badLink');
        }
        if (id !== undefined) {
          if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw new AppError(400, 'badLink');
          try {
            const file = service.media(id, kind);
            if (file.bytes.length !== size) throw new AppError(400, 'badLink');
          } catch (err) {
            // A browser can still save a blob after its temporary server copy expired.
            if (err.status !== 410) throw err;
            return json(200, await downloaded(format, size));
          }
        }
        return json(200, await downloaded(format, size, body.publish ? id : null));
      }
      if (req.method === 'POST' && path === '/api/visit') {
        const ip = limit(req, 'visits');
        const body = await payload(req);
        if (Object.keys(body).length) throw new AppError(400, 'badLink');
        return json(200, { total: counter.record(ip) });
      }
      if (req.method === 'POST' && ['/api/resolve', '/api/gif'].includes(path)) {
        limit(req);
        const body = await payload(req);
        return json(200, await (path === '/api/resolve' ? service.resolve(body) : service.gif(body)));
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'error');
      if (path === '/healthz') return json(200, { ok: true });
      if (assets.has(path)) {
        const [file, mime] = assets.get(path);
        const bytes = await readFile(new URL('./public/' + file, import.meta.url));
        return send(200, mime, bytes, { 'Cache-Control': mime.startsWith('image/') ? 'public, max-age=86400' : 'no-cache' });
      }
      const file = /^\/media\/([0-9a-f]{32})(\.mp4|\.gif|-small\.gif)$/.exec(path);
      if (!file) throw new AppError(404, 'notFound');
      const format = file[2] === '.mp4' ? 'mp4' : file[2] === '.gif' ? 'gif' : 'small';
      const { bytes, info } = service.media(file[1], format);
      const mp4 = format === 'mp4';
      const type = mp4 ? 'video/mp4' : 'image/gif';
      const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
      const headers = {
        'Accept-Ranges': 'bytes',
        'Content-Disposition': disposition + '; filename="' + info.name + (mp4 ? '.mp4' : '.gif') + '"'
      };
      const range = rangeOf(req.headers.range, bytes.length);
      if (range === false) return send(416, type, '', { 'Content-Range': 'bytes */' + bytes.length });
      if (disposition === 'attachment' && req.method === 'GET' &&
          (!range || (range.start === 0 && range.end === bytes.length - 1))) {
        const publish = url.searchParams.get('preview') === '1' && req.headers['sec-fetch-site'] === 'same-origin';
        res.once('finish', () => {
          downloaded(mp4 ? 'mp4' : 'gif', bytes.length, publish ? file[1] : null).catch(() => {});
        });
      }
      if (range === null) return send(200, type, bytes, headers);
      const { start, end } = range;
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
      return send(206, type, bytes.subarray(start, end + 1), headers);
    } catch (err) {
      const language = headerLanguage(req.headers['accept-language']);
      const errorResponse = code => ({ code, error: translate(language,code) });
      if (err instanceof AppError) return json(err.status, errorResponse(err.message));
      console.error('Request failed:', err.code || err.name);
      return json(500, errorResponse('error'));
    }
  };
}

export async function start(service, port = Number(process.env.PORT || 3210), host = process.env.HOST || '127.0.0.1') {
  await checkTools();
  const counter = createCounter();
  const server = createServer({ requestTimeout: 20000, headersTimeout: 10000 }, createHandler(service, counter));
  server.once('close', () => counter.close());
  server.listen(port, host, () => console.log('LoopDrop  http://' + host + ':' + server.address().port + '/'));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch(err => {
    console.error('启动失败，请检查 FFmpeg 和 FFprobe 是否在 PATH 内。', err.code || err.name);
    process.exitCode = 1;
  });
}
