import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP, SocketAddress } from 'node:net';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { analytics } from './analytics.mjs';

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

// Only identical complete files of the same format share a gallery slot.
const fingerprint = (format, bytes) => createHash('sha256').update(format).update(bytes).digest();

function prepareGallery(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(shared_files)').all().some(c => c.name === 'digest')) {
      db.exec('ALTER TABLE shared_files ADD COLUMN digest BLOB');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS shared_digest ON shared_files(digest)');
    const find = db.prepare('SELECT seq FROM shared_files WHERE digest=?');
    const remove = db.prepare('DELETE FROM download_previews WHERE seq=?');
    // The preview trigger trims to ten on insert. Free the duplicate slot first.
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
    db.exec('COMMIT');
    return keepNewest;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Open lazily so a read-only host can still serve media.
export function createCounter(file = resolve('data', 'visits.sqlite'), clock=Date.now) {
  let stats;
  let db, key, rememberIP, countIPs, increaseDownloads, readTotal, insert, recent, preview;
  let insertFull, fullSize, fullFile, keepNewest;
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
          digest BLOB
        );
        CREATE TRIGGER IF NOT EXISTS trim_previews AFTER INSERT ON download_previews
        BEGIN
          DELETE FROM download_previews WHERE seq NOT IN
            (SELECT seq FROM download_previews ORDER BY seq DESC LIMIT 10);
        END;
      `);
      keepNewest = prepareGallery(connection);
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
        SELECT p.seq, p.format, p.size, p.time, 1 AS shared
        FROM download_previews p JOIN shared_files f ON f.seq = p.seq
        ORDER BY p.seq DESC LIMIT 10
      `);
      // A slow preview may already have fallen outside the latest ten.
      insertFull = connection.prepare(`
        INSERT INTO shared_files(seq,bytes,digest) SELECT seq,?,? FROM download_previews WHERE seq=?
      `);
      fullSize = connection.prepare(`
        SELECT p.size FROM download_previews p JOIN shared_files f ON f.seq = p.seq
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
    return { total: readTotal.get()?.total ?? 0, items: recent.all() };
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
      return stats.report(range);
    },
    downloads,
    recordDownload(format, gallery=false) {
      open();
      db.exec('BEGIN IMMEDIATE');
      try {
        const total = increaseDownloads.get().total;
        if (format) stats.download(format,gallery);
        db.exec('COMMIT');
        return total;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
    publish(seq, format, size, time, gif, full) {
      open();
      if (!full || full.byteLength !== size) throw new RangeError('Shared file size mismatch');
      const digest = fingerprint(format,full);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (keepNewest(seq,digest)) {
          insert.run(seq, format, size, time, gif);
          insertFull.run(full, digest, seq);
        }
        db.exec('COMMIT');
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw err;
      }
    },
    sharedSize(seq, format) {
      open();
      return fullSize.get(seq, format)?.size;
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
      insertFull = fullSize = fullFile = keepNewest = undefined;
    }
  };
}
