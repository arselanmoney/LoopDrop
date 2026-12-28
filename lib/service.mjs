import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AppError, fetchMp4, lookup, parseInput } from './source.mjs';
import { convert, probe, makePreview } from './convert.mjs';

const lifetime = 10 * 60 * 1000;
const maxBytes = 128 * 1024 * 1024;
const demo = new URL('../sample.mp4', import.meta.url);
const expired = () => new AppError(410, 'expired');
const busy = () => new AppError(503, 'busy');

function gate(max, waiting = 0) {
  let active = 0;
  const queue = [];
  return async fn => {
    if (active < max) active++;
    else {
      if (queue.length >= waiting) throw busy();
      await new Promise(resolve => queue.push(resolve));
    }
    try { return await fn(); }
    finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  };
}

export function createService({ request = fetch, now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  const reading = gate(4);
  const workers = Math.min(3, Math.max(1, Number.parseInt(process.env.CONCURRENCY, 10) || 1));
  const render = gate(workers, 4);
  const thumbnails = gate(1, 3);

  // Items are LRU-ordered. Buffer limits apply across originals and both encodings.
  function sweep() {
    const footprint = entry => (entry.thumbnail?.length || 0) +
      Object.values(entry.files).reduce((n, f) => n + f.bytes.length, 0);
    let size = 0;
    for (const [id, entry] of cache) {
      if (entry.until <= now()) cache.delete(id);
      else size += footprint(entry);
    }
    for (const [id, entry] of cache) {
      if (size <= maxBytes && cache.size <= 64) break;
      size -= footprint(entry);
      cache.delete(id);
    }
  }
  const timer = setInterval(sweep, 30000);
  timer.unref();
  function touch(entry) {
    cache.delete(entry.info.id);
    entry.until = now() + lifetime;
    cache.set(entry.info.id, entry);
    sweep();
  }
  function get(id) {
    const entry = cache.get(id);
    if (!entry || entry.until <= now()) throw expired();
    return entry;
  }
  function once(key, fn) {
    if (!pending.has(key)) pending.set(key, fn().finally(() => pending.delete(key)));
    return pending.get(key);
  }
  async function resolve({ url, sample }) {
    const isDemo = sample === true;
    const parsed = isDemo ? {} : parseInput(url);
    const key = isDemo ? 'sample' : parsed.url + '#' + (parsed.position || 0);
    sweep();
    for (const entry of cache.values()) {
      if (entry.key === key) { touch(entry); return entry.info; }
    }
    return once(key, () => reading(async () => {
      const post = isDemo ? { url: '', account: '', selected: 1, items: [{ position: 1, gif: true }] } : await lookup(url, request);
      const selected = post.items.find(i => i.position === post.selected);
      const bytes = isDemo ? await readFile(demo) : await fetchMp4(selected.sources, request);
      const meta = await probe(bytes);
      const id = randomBytes(16).toString('hex');
      const name = isDemo ? 'loopdrop-example' : 'X-' + (parsed.id || id.slice(0, 10)) + '-' + selected.position;
      const info = {
        id, name, sample: isDemo, account: post.account, url: post.url, selected: post.selected,
        positions: post.items.map(i => i.position), animated: selected.gif,
        ...meta, size: bytes.length, path: '/media/' + id + '.mp4'
      };
      touch({ key, info, files: { mp4: { bytes, info } } });
      return info;
    }));
  }
  async function gif({ id, compact }) {
    const entry = get(id);
    const kind = compact === true ? 'small' : 'gif';
    const ready = entry.files[kind];
    if (ready) return ready.info;
    return once(id + ':' + kind, () => render(async () => {
      const { bytes, width, height, fps } = await convert(entry.files.mp4.bytes, entry.info, kind === 'small');
      const tag = kind === 'small' ? '-small' : '';
      const info = {
        width, height, fps, size: bytes.length, name: entry.info.name + tag,
        path: '/media/' + id + tag + '.gif'
      };
      entry.files[kind] = { bytes, info };
      touch(entry);
      return info;
    }));
  }
  function media(id, format) {
    const file = get(id).files[format];
    if (!file) throw expired();
    return file;
  }
  async function preview(id) {
    const entry = get(id);
    if (!entry.info.sample && !entry.info.url.startsWith('https://x.com/')) return null;
    return once('preview:' + id, () => thumbnails(async () => {
      if (!entry.thumbnail) entry.thumbnail = await makePreview(entry.files.mp4.bytes, entry.info);
      sweep();
      return entry.thumbnail;
    }));
  }
  return { resolve, gif, media, preview, close: () => { clearInterval(timer); cache.clear(); } };
}
