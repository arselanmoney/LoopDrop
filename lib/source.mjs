export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const badLink = () => new AppError(400, 'badLink');
const unavailable = () => new AppError(404, 'notFound');
const offline = () => new AppError(502, 'network');
const postPath = /^\/(?:[a-z0-9_]{1,15}|i\/web)\/status(?:es)?\/([1-9]\d{1,19})(?:\/(?:video|photo)\/([1-4]))?\/?$/i;
export const MAX_INPUT = 32 * 1024 * 1024;

// Re-check URLs returned by upstream services and each redirect, too.
export function cdnUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.origin !== 'https://video.twimg.com' || u.username || u.password) return null;
  if (!/^\/(?:tweet_video|ext_tw_video|amplify_video|video)\/[a-zA-Z0-9_./-]+\.mp4$/i.test(u.pathname)) return null;
  u.hash = '';
  return u.href;
}

export function parseInput(input) {
  if (typeof input !== 'string' || input.length > 4096) throw badLink();
  const clean = input.replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').trim();
  const found = clean.match(/(?:^|[\s（(「【<“"'：:])((?:https?:\/\/)?(?:(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com|video\.twimg\.com)\/[^\s\\<>"'，。！？、）】」”]+)/i);
  if (!found || clean.includes('\\')) throw badLink();
  const raw = found[1].replace(/[),.!;]+$/, '');
  const address = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  const direct = cdnUrl(address);
  if (direct) return { direct, url: direct };
  let u;
  try { u = new URL(address); } catch { throw badLink(); }
  const match = postPath.exec(u.pathname);
  if (!/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(u.hostname) ||
      u.port || !match || u.username || u.password) throw badLink();
  const [, id, pos] = match;
  return { id, position: pos ? Number(pos) : null, url: 'https://x.com/i/status/' + id };
}

async function readLimit(response, limit, error) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw offline();
  }
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel();
    throw error;
  }
  const parts = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > limit) throw error;
    parts.push(chunk);
  }
  if (typeof Buffer !== 'undefined') return Buffer.concat(parts, bytes);
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

function candidates(media) {
  const options = [
    ...(media.formats || media.video_info?.variants || media.variants || []),
    { url: media.url }
  ];
  const sorted = options.map(item => ({
    url: cdnUrl(item.url || item.src),
    rate: Number(item.bitrate ?? item.bit_rate ?? 0)
  })).filter(item => item.url).sort((a, b) => b.rate - a.rate);
  return [...new Set(sorted.map(item => item.url))];
}

export function decodePost(data, id) {
  const post = data.status ?? data.tweet ?? data;
  if (String(post.id_str ?? post.id ?? '') !== id) throw unavailable();
  const user = post.author ?? post.user;
  if (user?.protected) throw new AppError(403, 'privatePost');
  const account = /^[a-z0-9_]{1,15}$/i.test(user?.screen_name ?? '') ? user.screen_name : '';
  const raw = post.media?.all ?? post.mediaDetails ?? post.media?.videos ?? (post.video ? [post.video] : []);
  const items = raw.slice(0, 4).map((media, i) => {
    const sources = candidates(media);
    if (!sources.length || media.type === 'photo') return null;
    return { sources, position: i + 1, gif: ['gif', 'animated_gif'].includes(media.type) || sources[0].includes('/tweet_video/') };
  }).filter(Boolean);
  if (!items.length) throw new AppError(422, 'noMedia');
  return { items, account, url: 'https://x.com/' + (account || 'i') + '/status/' + id };
}

export async function lookup(input, request = fetch) {
  const link = parseInput(input);
  if (link.direct) {
    return { url: link.url, account: '', items: [{ position: 1, sources: [link.direct], gif: link.direct.includes('/tweet_video/') }], selected: 1 };
  }
  const { id, position } = link;
  const endpoints = [
    'https://api.fxtwitter.com/2/status/' + id,
    'https://cdn.syndication.twimg.com/tweet-result?id=' + id + '&lang=en&token=1'
  ];
  let last = offline();
  let result;
  for (const endpoint of endpoints) {
    try {
      const response = await request(endpoint, {
        redirect: 'error', signal: AbortSignal.timeout(8500),
        headers: { Accept: 'application/json', 'User-Agent': 'LoopDrop/1.0' }
      });
      if ([404, 410].includes(response.status)) {
        await response.body?.cancel();
        throw unavailable();
      }
      const body = JSON.parse(new TextDecoder().decode(await readLimit(response, 1024 * 1024, offline())));
      if ([404, 410].includes(body.code) || body.__typename === 'TweetUnavailable') throw unavailable();
      result = decodePost(body, id);
      break;
    } catch (err) {
      if (err.status === 403) throw err;
      if (err.status === 422 || (err.status === 404 && last.status !== 422)) last = err;
    }
  }
  if (!result) throw last;
  // Shared links may count all attachments, or just the playable ones.
  const selected = position ? result.items.find(x => x.position === position) ?? result.items[position - 1] : result.items[0];
  if (!selected) throw new AppError(422, 'wrongIndex');
  return { ...result, selected: selected.position };
}

export async function fetchMp4(sources, request = fetch) {
  let error = new AppError(502, 'network');
  const tooBig = new AppError(413, 'largeVideo');
  const signal = AbortSignal.timeout(30000);
  for (const source of sources.slice(0, 3)) {
    try {
      let address = cdnUrl(source);
      for (let attempt = 0; address && attempt < 3; attempt++) {
        const response = await request(address, {
          redirect: 'manual', signal, headers: { Accept: 'video/mp4,application/octet-stream' }
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const target = response.headers.get('location');
          address = target && cdnUrl(new URL(target, address).href);
          continue;
        }
        if (response.status !== 200) { await response.body?.cancel(); break; }
        const data = await readLimit(response, MAX_INPUT, tooBig);
        if (String.fromCharCode(...data.subarray(4, 8)) === 'ftyp') return data;
        break;
      }
    } catch (err) {
      if (err.status === 413) error = err;
      if (signal.aborted) break;
    }
  }
  throw error;
}
