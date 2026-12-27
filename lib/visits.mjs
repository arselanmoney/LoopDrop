import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Open lazily so a read-only host can still serve media.
export function createCounter(file = resolve('data', 'visits.sqlite')) {
  let db, increment, increaseDownloads, readTotal, insert, recent, preview;
  function open() {
    if (db) return;
    mkdirSync(dirname(file), { recursive: true });
    const connection = new DatabaseSync(file);
    try {
      connection.exec(`
        PRAGMA busy_timeout = 1000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS visits (
          id INTEGER PRIMARY KEY CHECK (id = 1), total INTEGER NOT NULL
        );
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
        CREATE TRIGGER IF NOT EXISTS trim_previews AFTER INSERT ON download_previews
        BEGIN
          DELETE FROM download_previews WHERE seq NOT IN
            (SELECT seq FROM download_previews ORDER BY seq DESC LIMIT 10);
        END;
      `);
      increment = connection.prepare(`
        INSERT INTO visits (id, total) VALUES (1, 1)
        ON CONFLICT(id) DO UPDATE SET total = total + 1 RETURNING total
      `);
      increaseDownloads = connection.prepare(`
        INSERT INTO download_total (id, total) VALUES (1, 1)
        ON CONFLICT(id) DO UPDATE SET total = total + 1 RETURNING total
      `);
      readTotal = connection.prepare('SELECT total FROM download_total WHERE id = 1');
      insert = connection.prepare('INSERT INTO download_previews (seq,format,size,time,gif) VALUES (?,?,?,?,?)');
      recent = connection.prepare('SELECT seq,format,size,time FROM download_previews ORDER BY seq DESC LIMIT 10');
      preview = connection.prepare('SELECT gif FROM download_previews WHERE seq = ?');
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
    record() {
      open();
      return increment.get().total;
    },
    downloads,
    recordDownload() {
      open();
      return increaseDownloads.get().total;
    },
    publish(seq, format, size, time, gif) {
      open();
      insert.run(seq, format, size, time, gif);
    },
    preview(seq) {
      open();
      return preview.get(seq)?.gif;
    },
    close() {
      db?.close();
      db = increment = increaseDownloads = readTotal = insert = recent = preview = undefined;
    }
  };
}
