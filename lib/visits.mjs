import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP, SocketAddress } from 'node:net';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { analytics } from './analytics.mjs';

const MAX_CLIPS = 30;
// Each card can hold one original MP4 (32 MiB) and one GIF (24 MiB).
const MAX_GALLERY_BYTES = MAX_CLIPS * (32 + 24) * 1024 * 1024;

function visitorKey(path, populated) {
  try {
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error('Invalid visitor key');
    return key;
  } catch (error) {
    // Never silently change the key for an existing visitor set.
    if (error.code !== 'ENOENT' || populated) throw error;
    const key = randomBytes(32);
    try {
      writeFileSync(path, key, { flag: 'wx', mode: 0o600 });
      return key;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      return visitorKey(path, true);
    }
  }
}

function canonicalIP(ip) {
  const family = isIP(ip);
  if (!family) throw new TypeError('Missing visitor IP');
  if (family === 4) return ip;
  // Treat an IPv4-mapped IPv6 address as the same visitor as its IPv4 form.
  const { address } = new SocketAddress({ address: ip, family: 'ipv6' });
  return address.replace(/^::ffff:(?=\d+\.)/, '');
}

// File digests deduplicate exact copies. Clip digests group exports of one MP4.
const fingerprint = (format, bytes) => createHash('sha256').update(format).update(bytes).digest();

function prepareGallery(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(shared_files)').all().map(c => c.name);
    if (!columns.includes('digest')) {
      db.exec('ALTER TABLE shared_files ADD COLUMN digest BLOB');
    }
    if (!columns.includes('clip')) db.exec('ALTER TABLE shared_files ADD COLUMN clip BLOB');
    // The old trigger counted files before both formats could be grouped.
    db.exec('DROP TRIGGER IF EXISTS trim_previews');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS shared_digest ON shared_files(digest)');
    const find = db.prepare('SELECT seq FROM shared_files WHERE digest=?');
    const remove = db.prepare('DELETE FROM download_previews WHERE seq=?');
    function keepNewest(seq, digest) {
      const old = find.get(digest);
      if (old && old.seq >= seq) return false;
      if (old) remove.run(old.seq);
      return true;
    }
    // Migrate existing shares one file at a time, including rows from older builds.
    const pending = db.prepare(`
      SELECT seq,format FROM shared_files JOIN download_previews USING(seq)
      WHERE digest IS NULL ORDER BY seq DESC
    `).all();
    const read = db.prepare('SELECT bytes FROM shared_files WHERE seq=?');
    const update = db.prepare('UPDATE shared_files SET digest=? WHERE seq=?');
    for (const {seq,format} of pending) {
      const digest = fingerprint(format,read.get(seq).bytes);
      if (keepNewest(seq,digest)) update.run(digest,seq);
      else remove.run(seq);
    }
    // Original MP4s already have the right digest. Legacy GIFs without a
    // verified original stay separate, even when their short previews match.
    db.exec('UPDATE shared_files SET clip=digest WHERE clip IS NULL');
    const candidates = db.prepare(`
      SELECT seq,format,size,hex(clip) AS id
      FROM shared_files JOIN download_previews USING(seq) ORDER BY seq DESC
    `);
    function trim() {
      // At most two files per card. Check sequence order, not encoder completion order.
      const groups = new Map();
      for (const row of candidates.all()) {
        if (!groups.has(row.id)) groups.set(row.id, new Map());
        const formats = groups.get(row.id);
        if (formats.has(row.format)) remove.run(row.seq);
        else formats.set(row.format,row);
      }
      let bytes=0, cards=0;
      for (const formats of groups.values()) {
        for (const row of formats.values()) bytes+=row.size;
        if (++cards>MAX_CLIPS || bytes>MAX_GALLERY_BYTES) {
          for (const row of formats.values()) remove.run(row.seq);
        }
      }
    }
    trim();
    // Each retained format proves one public download. Older anonymous site
    // totals cannot be attributed to a clip. Reopening never increments a score.
    db.exec(`
      CREATE TABLE IF NOT EXISTS clip_downloads (
        clip BLOB NOT NULL, format TEXT NOT NULL CHECK(format IN ('gif','mp4')),
        downloads INTEGER NOT NULL, lastDownload INTEGER NOT NULL,
        PRIMARY KEY(clip,format)
      ) WITHOUT ROWID;
      INSERT OR IGNORE INTO clip_downloads
        SELECT clip,format,1,time FROM shared_files JOIN download_previews USING(seq);
    `);
    const increment = db.prepare(`
      INSERT INTO clip_downloads VALUES(?,?,1,?)
      ON CONFLICT(clip,format) DO UPDATE SET
        downloads=downloads+1, lastDownload=max(lastDownload,excluded.lastDownload)
    `);
    // Upgrade a legacy GIF's file-only identity once its MP4 becomes known.
    const transfer = db.prepare(`
      INSERT INTO clip_downloads
        SELECT ?,format,downloads,lastDownload FROM clip_downloads WHERE clip=? AND format='gif'
      ON CONFLICT(clip,format) DO UPDATE SET
        downloads=downloads+excluded.downloads,lastDownload=max(lastDownload,excluded.lastDownload)
    `);
    const clearOld = db.prepare("DELETE FROM clip_downloads WHERE clip=? AND format='gif'");
    function count(clip,format,time,digest) {
      if (format==='gif' && digest && !clip.equals(digest) && transfer.run(clip,digest).changes) clearOld.run(digest);
      increment.run(clip,format,time);
    }
    db.exec('COMMIT');
    return {keepNewest,trim,count};
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Open lazily so a read-only host can still serve media.
export function createCounter(file = resolve('data', 'visits.sqlite'), clock=Date.now) {
  let stats;
  let db, key, rememberIP, countIPs, increaseDownloads, readTotal, insert, recent, preview;
  let insertFull, fullSize, fullFile, gallery;
  function open() {
    if (db) return;
    mkdirSync(dirname(file), { recursive: true });
    const connection = new DatabaseSync(file);
    try {
      connection.exec(`
        PRAGMA busy_timeout = 1000;
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS unique_visitors (
          tag BLOB PRIMARY KEY CHECK(length(tag) = 32)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS download_total (
          id INTEGER PRIMARY KEY CHECK (id = 1), total INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS download_previews (
          seq INTEGER PRIMARY KEY,
          format TEXT NOT NULL CHECK(format IN ('gif','mp4')),
          size INTEGER NOT NULL CHECK(size > 0),
          time INTEGER NOT NULL,
          gif BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS shared_files (
          seq INTEGER PRIMARY KEY REFERENCES download_previews(seq) ON DELETE CASCADE,
          bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 33554432),
          digest BLOB, clip BLOB
        );
      `);
      gallery = prepareGallery(connection);
      // Old "visits" rows contain page views, not unique IPs. Leave them intact.
      rememberIP = connection.prepare('INSERT INTO unique_visitors(tag) VALUES (?) ON CONFLICT(tag) DO NOTHING');
      countIPs = connection.prepare('SELECT count(*) AS total FROM unique_visitors');
      increaseDownloads = connection.prepare(`
        INSERT INTO download_total (id, total) VALUES (1, 1)
        ON CONFLICT(id) DO UPDATE SET total = total + 1 RETURNING total
      `);
      readTotal = connection.prepare('SELECT total FROM download_total WHERE id = 1');
      insert = connection.prepare('INSERT INTO download_previews (seq,format,size,time,gif) VALUES (?,?,?,?,?)');
      recent = connection.prepare(`
        SELECT p.seq, p.format, p.size, p.time, 1 AS shared, hex(f.clip) AS clip,
          coalesce(d.downloads,1) AS downloads,coalesce(d.lastDownload,p.time) AS lastDownload
        FROM download_previews p JOIN shared_files f ON f.seq = p.seq
        LEFT JOIN clip_downloads d ON d.clip=f.clip AND d.format=p.format
        ORDER BY p.seq DESC
      `);
      insertFull = connection.prepare(`
        INSERT INTO shared_files(seq,bytes,digest,clip) VALUES(?,?,?,?)
      `);
      fullSize = connection.prepare(`
        SELECT p.size,f.clip FROM download_previews p JOIN shared_files f ON f.seq = p.seq
        WHERE p.seq=? AND p.format=?
      `);
      fullFile = connection.prepare('SELECT bytes FROM shared_files WHERE seq=?');
      preview = connection.prepare(`
        SELECT p.gif FROM download_previews p JOIN shared_files f ON f.seq = p.seq WHERE p.seq = ?
      `);
      stats = analytics(connection,clock);
      db = connection;
    } catch (error) {
      connection.close();
      throw error;
    }
  }
  function downloads() {
    open();
    const cards = new Map();
    for (const {clip,...file} of recent.all()) {
      const card = cards.get(clip);
      if (!card) cards.set(clip,file);
      else card.alternate = file;
    }
    return { total: readTotal.get()?.total ?? 0, items: [...cards.values()] };
  }
  return {
    record(ip, details={}) {
      const address = canonicalIP(ip);
      open();
      key ??= visitorKey(file + '.key', countIPs.get().total > 0);
      const tag = createHmac('sha256', key).update(address).digest();
      db.exec('BEGIN IMMEDIATE');
      try {
        rememberIP.run(tag);
        stats.visit(tag,details);
        db.exec('COMMIT');
      } catch (error) {
        if(db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      return countIPs.get().total;
    },
    report(range) {
      open();
      const topGifs = recent.all().filter(file=>file.format==='gif')
        .sort((a,b)=>b.downloads-a.downloads || b.lastDownload-a.lastDownload || b.seq-a.seq)
        .slice(0,5).map(({seq,downloads,lastDownload})=>({seq,downloads,lastDownload}));
      return {...stats.report(range),topGifs};
    },
    downloads,
    recordDownload(format, fromGallery=false, clip) {
      open();
      db.exec('BEGIN IMMEDIATE');
      try {
        const total = increaseDownloads.get().total;
        if (format) stats.download(format,fromGallery);
        if (fromGallery && clip) gallery.count(clip,format,clock());
        db.exec('COMMIT');
        return total;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
    publish(seq, format, size, time, gif, full, original) {
      open();
      if (!full || full.byteLength !== size) throw new RangeError('Shared file size mismatch');
      const digest = fingerprint(format,full);
      const clip = format==='gif' && original ? fingerprint('mp4',original) : digest;
      db.exec('BEGIN IMMEDIATE');
      try {
        gallery.count(clip,format,time,digest);
        if (gallery.keepNewest(seq,digest)) {
          insert.run(seq, format, size, time, gif);
          insertFull.run(seq,full,digest,clip);
          gallery.trim();
        }
        db.exec('COMMIT');
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw err;
      }
    },
    sharedInfo(seq, format) {
      open();
      return fullSize.get(seq, format);
    },
    sharedFile(seq) {
      open();
      return fullFile.get(seq)?.bytes;
    },
    preview(seq) {
      open();
      return preview.get(seq)?.gif;
    },
    close() {
      db?.close();
      db = key = rememberIP = countIPs = increaseDownloads = readTotal = insert = recent = preview = undefined;
      insertFull = fullSize = fullFile = gallery = undefined;
    }
  };
}
