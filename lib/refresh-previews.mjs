import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { makePreview, probe } from './convert.mjs';

// Rebuild only legacy GIF thumbnails from files still publicly shared.
// Run once outside the HTTP process. Safe to stop and resume.
export async function refreshPreviews(file='data/visits.sqlite') {
  const db = new DatabaseSync(file);
  let updated = 0;
  const failed = [];
  try {
    db.exec('PRAGMA busy_timeout=4000');
    const rows = db.prepare(`
      SELECT seq,format FROM download_previews JOIN shared_files USING(seq)
      WHERE substr(gif,1,3)=X'474946' ORDER BY seq
    `).all();
    const read = db.prepare('SELECT bytes,digest FROM shared_files WHERE seq=?');
    // Do not hold a write lock during conversion or recreate removed content.
    const save = db.prepare(`
      UPDATE download_previews SET gif=?
      WHERE seq=? AND substr(gif,1,3)=X'474946'
        AND EXISTS (SELECT 1 FROM shared_files WHERE seq=download_previews.seq AND digest IS ?)
    `);
    for (const {seq,format} of rows) {
      const current = read.get(seq);
      if (!current) continue;
      try {
        const meta = await probe(current.bytes,format);
        const thumbnail = await makePreview(current.bytes,meta,format);
        updated += save.run(thumbnail,seq,current.digest).changes;
      } catch {
        failed.push(seq);
      }
    }
    return {updated,failed};
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const result = await refreshPreviews();
  console.log(result);
  if (result.failed.length) process.exitCode = 1;
}
