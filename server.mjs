import { headerLanguage, translate } from './public/i18n.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createService } from './lib/service.mjs';
import { AppError } from './lib/source.mjs';
import { checkTools } from './lib/convert.mjs';
import { createCounter } from './lib/visits.mjs';
import { createTrafficGuard } from './lib/traffic.mjs';
import { countryOf, sources } from './lib/analytics.mjs';
import { adminAccess } from './lib/admin.mjs';

const assets = new Map([
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin/', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin.css', ['admin.css', 'text/css; charset=utf-8']],
  ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
  ['/world.json', ['world.json', 'application/json']],
  ['/i18n.js', ['i18n.js', 'text/javascript; charset=utf-8']],
  ['/ranking.js', ['ranking.js', 'text/javascript; charset=utf-8']],
  ['/languages.js', ['languages.js', 'text/javascript; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/source.js', ['../lib/source.mjs', 'text/javascript; charset=utf-8']],
  ['/browser.js', ['browser.js', 'text/javascript; charset=utf-8']],
  ['/encoder.js', ['encoder.js', 'text/javascript; charset=utf-8']],
  ['/logo.svg', ['logo.svg', 'image/svg+xml']],
  ['/folder.webp', ['folder.webp', 'image/webp']],
  ['/xbrain.webp', ['xbrain.webp', 'image/webp']],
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
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && (!host || !['https://' + host, 'http://' + host].includes(origin))) {
    throw new AppError(403, 'badLink');
  }
  if (Number(req.headers['content-length']) > 16384) throw new AppError(413, 'badLink');
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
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

export function createHandler(service = createService(), counter = createCounter(), admin = adminAccess()) {
  const guard = createTrafficGuard();
  // Keep short-lived evidence for browser fallback and blobs saved after cache eviction.
  const recent = new Map();
  function allowReport(key, uses) {
    const now = Date.now();
    for (const [id, item] of recent) {
      if (item.until > now && recent.size < 2048) break;
      recent.delete(id);
    }
    recent.delete(key);
    recent.set(key, { uses, until:now + 30 * 60000 });
  }
  function useReport(key) {
    const item = recent.get(key);
    if (!item || item.until <= Date.now() || item.uses <= 0) throw new AppError(410, 'expired');
    item.uses--;
  }
  let sharedInFlight = 0;
  async function downloaded(format, size, previewId, full) {
    const seq = counter.recordDownload(format);
    const time = Date.now();
    if (previewId && full) {
      try {
        const original = service.media(previewId,'mp4').bytes;
        const thumbnail = await service.preview(previewId);
        if (thumbnail) counter.publish(seq, format, size, time, thumbnail, full, original);
      } catch { /* A missing clip or busy encoder should not lose a download. */ }
    }
    return counter.downloads();
  }
  return async (req, res) => {
    const send = (code, type, body, headers = {}) => {
      if (res.destroyed) return;
      res.writeHead(code, { ...policy, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, data) => send(status, 'application/json; charset=utf-8', JSON.stringify(data),
      status === 429 || status === 503 ? { 'Retry-After':'60' } : {});
    try {
      if (req.url === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) return json(200, { ok:true });
      const {ip,net} = guard.client(req);
      if (req.url.length > 4096 || !req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
        throw new AppError(400,'badLink');
      }
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (req.method !== 'POST' && (path.startsWith('/api/') || path.startsWith('/media/')) && req.headers['sec-fetch-site'] === 'cross-site') {
        throw new AppError(403, 'badLink');
      }
      const preview = /^\/api\/previews\/([1-9]\d{0,14})(?:\.gif)?$/.exec(path);
      const shared = /^\/api\/shared\/([1-9]\d{0,14})\.(gif|mp4)$/.exec(path);
      if ((preview || shared) && ['GET','HEAD'].includes(req.method)) {
        const seq = Number((shared || preview)[1]);
        const format = shared ? shared[2] : 'gif';
        guard.limit(net, shared ? 'downloads' : 'previews', shared ? 30 : 180);
        if (preview && url.searchParams.get('download') === '1') throw new AppError(404, 'notFound');
        const thumbnail = preview && counter.preview(seq);
        const info = shared && counter.sharedInfo(seq, format);
        const size = shared ? info?.size : thumbnail?.byteLength;
        if (!size) throw new AppError(404, 'notFound');
        // Legacy GIF previews remain readable during the rolling backfill.
        const type = thumbnail && Buffer.from(thumbnail.subarray(8,12)).toString() === 'WEBP'
          ? 'image/webp' : format === 'gif' ? 'image/gif' : 'video/mp4';
        const headers = shared ? {
          'Content-Disposition': 'attachment; filename="LoopDrop-' + seq + '.' + format + '"'
        } : {};
        if (req.method === 'HEAD') return send(200,type,'',{ ...headers, 'Content-Length':size });
        // Check limits before loading large files. Release the budget on disconnect, too.
        if (shared && sharedInFlight + size > 96 * 1024 * 1024) throw new AppError(503,'busy');
        guard.transfer(net, size);
        const bytes = shared ? counter.sharedFile(seq) : thumbnail;
        if (!bytes) throw new AppError(404, 'notFound');
        if (shared) {
          sharedInFlight += size;
          let released = false;
          const release = () => { if (!released) sharedInFlight -= size; released = true; };
          res.once('finish', release);
          res.once('close', release);
          res.once('finish', () => {
            // Attribute the completed response even if a newer share replaced it mid-transfer.
            try { counter.recordDownload(format,true,info.clip); } catch { /* file already sent */ }
          });
        }
        return send(200, type, bytes, headers);
      }
      if (path === '/api/downloads' && req.method === 'GET') {
        guard.limit(net, 'feed', 90);
        return json(200, counter.downloads());
      }
      // Blob downloads never hit the attachment route. Only accept explicit
      // download events, never a preview, conversion or share-sheet open.
      if (path === '/api/downloads' && req.method === 'POST') {
        guard.limit(net, 'downloads');
        const body = await payload(req);
        const { kind, size, id, shareFull = false } = body;
        const format = kind === 'small' ? 'gif' : kind;
        const max = (format === 'mp4' ? 32 : 24) * 1024 * 1024;
        if (!['gif','mp4'].includes(format) || !Number.isSafeInteger(size) || size < 1 || size > max ||
            (body.publish !== undefined && typeof body.publish !== 'boolean') ||
            typeof shareFull !== 'boolean' || (shareFull && (!id || body.publish !== true)) ||
            Object.keys(body).some(k => !['id','kind','size','publish','shareFull'].includes(k))) {
          throw new AppError(400, 'badLink');
        }
        let full;
        if (id !== undefined) {
          if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw new AppError(400, 'badLink');
          try {
            const file = service.media(id, kind);
            if (file.bytes.length !== size) throw new AppError(400, 'badLink');
            if (shareFull) full = file.bytes;
          } catch (err) {
            // A browser can still save a blob after its temporary server copy expired.
            if (err.status !== 410) throw err;
            useReport(ip + '/' + id + '/' + kind + '/' + size);
            return json(200, await downloaded(format, size));
          }
          useReport(ip + '/' + id + '/' + kind + '/' + size);
        } else useReport('fallback/' + ip);
        return json(200, await downloaded(format, size, body.publish ? id : null, full));
      }
      if (req.method === 'POST' && path.startsWith('/api/admin/')) {
        const login=path==='/api/admin/login';
        guard.limit(net,login?'login':'admin',login?5:40);
        const body=await payload(req);
        if (login) {
          const token=admin.login(body.password);
          return token ? json(200,{token}) : json(401,{ok:false});
        }
        const token=req.headers['x-loopdrop-session'];
        if (!admin.valid(token)) return json(401,{ok:false});
        if (path==='/api/admin/logout') {
          admin.logout(token);
          return json(200,{ok:true});
        }
        if (path==='/api/admin/moderation') return json(200,counter.moderation());
        if (path==='/api/admin/remove' || path==='/api/admin/unblock') {
          const validSeq=n=>Number.isSafeInteger(n) && n>0;
          let changed;
          if(path==='/api/admin/remove') {
            const {seqs,block}=body;
            if(!Array.isArray(seqs) || !seqs.length || seqs.length>120 ||
              !seqs.every(validSeq) || new Set(seqs).size!==seqs.length ||
              typeof block!=='boolean') throw new AppError(400,'badLink');
            changed=counter.removeShares(seqs,block);
          } else {
            if(!validSeq(body.seq)) throw new AppError(400,'badLink');
            changed=counter.unblockShare(body.seq);
          }
          return changed ? json(200,counter.moderation()) : json(409,{ok:false});
        }
        if (path!=='/api/admin/report' || ![0,1,7,30,90].includes(body.range)) throw new AppError(400,'badLink');
        return json(200,{...counter.report(body.range),edge:countryOf(req)});
      }
      if (req.method === 'POST' && ['/api/visit','/api/sponsor-click','/api/tip-click'].includes(path)) {
        const click=path==='/api/sponsor-click';
        const tip=path==='/api/tip-click';
        guard.limit(net,click || tip ? 'clicks':'visits',click || tip ? 12:30);
        const body = await payload(req);
        const {source='direct'}=body;
        if (Object.keys(body).some(k=>k!=='source') || !sources.includes(source)) throw new AppError(400, 'badLink');
        const total=counter.record(ip,{source,country:countryOf(req),click,tip});
        return json(200,click || tip ? {ok:true}:{total});
      }
      if (req.method === 'POST' && ['/api/resolve', '/api/gif'].includes(path)) {
        guard.limit(net, 'media');
        const body = await payload(req);
        const resolve = path === '/api/resolve';
        if (resolve ? (body.sample !== true && typeof body.url !== 'string') :
            (typeof body.id !== 'string' || !/^[0-9a-f]{32}$/.test(body.id))) throw new AppError(400, 'badLink');
        const result = await guard.work(net, async () => {
          try { return await (resolve ? service.resolve(body) : service.gif(body)); }
          catch (err) {
            if (resolve && [502,504].includes(err.status)) allowReport('fallback/' + ip, 3);
            throw err;
          }
        });
        return json(200, result);
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'error');
      if (assets.has(path)) {
        const [file, mime] = assets.get(path);
        const bytes = await readFile(new URL('./public/' + file, import.meta.url));
        return send(200, mime, bytes, { 'Cache-Control': mime.startsWith('image/') ? 'public, max-age=86400' : 'no-cache' });
      }
      const file = /^\/media\/([0-9a-f]{32})(\.mp4|\.gif|-small\.gif)$/.exec(path);
      if (!file) throw new AppError(404, 'notFound');
      guard.limit(net, 'files', 120);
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
      if (req.method === 'GET') {
        if (disposition === 'attachment') guard.limit(net, 'downloads');
        guard.transfer(net, range ? range.end - range.start + 1 : bytes.length);
        if (!range && disposition === 'inline') allowReport(ip + '/' + file[1] + '/' + format + '/' + bytes.length, 3);
      }
      if (disposition === 'attachment' && req.method === 'GET' &&
          (!range || (range.start === 0 && range.end === bytes.length - 1))) {
        const publish = url.searchParams.get('preview') === '1' && req.headers['sec-fetch-site'] === 'same-origin';
        const full = publish && url.searchParams.get('shareFull') === '1' ? bytes : undefined;
        res.once('finish', () => {
          downloaded(mp4 ? 'mp4' : 'gif', bytes.length, publish ? file[1] : null, full).catch(() => {});
        });
      }
      if (range === null) return send(200, type, bytes, headers);
      const { start, end } = range;
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
      return send(206, type, bytes.subarray(start, end + 1), headers);
    } catch (err) {
      const language = headerLanguage(req.headers['accept-language']?.slice(0,256));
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
  const server = createServer({ requestTimeout: 20000, headersTimeout: 10000,
    connectionsCheckingInterval: 5000, maxHeaderSize: 16384 }, createHandler(service, counter));
  server.maxConnections = 256;
  server.setTimeout(120000);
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
