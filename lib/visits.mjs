import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Keep a single aggregate. Open lazily so a read-only host can still serve media.
export function createCounter(file = resolve('data', 'visits.sqlite')) {
  let db, increment;
  return {
    record() {
      if (!db) {
        mkdirSync(dirname(file), { recursive: true });
        const connection = new DatabaseSync(file);
        try {
          connection.exec(`
            PRAGMA busy_timeout = 1000;
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS visits (
              id INTEGER PRIMARY KEY CHECK (id = 1), total INTEGER NOT NULL
            );
          `);
          increment = connection.prepare(`
            INSERT INTO visits (id, total) VALUES (1, 1)
            ON CONFLICT(id) DO UPDATE SET total = total + 1 RETURNING total
          `);
          db = connection;
        } catch (error) {
          connection.close();
          throw error;
        }
      }
      return increment.get().total;
    },
    close() {
      db?.close();
      db = increment = undefined;
    }
  };
}
