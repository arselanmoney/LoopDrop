// Optional one-time upgrade for shares that predate source fingerprints.
// Keep FFmpeg work out of the HTTP request path and never infer a match
// from the first three seconds alone.
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { convert, probe } from './convert.mjs';
import { createCounter } from './visits.mjs';

export async function groupLegacy(file='data/visits.sqlite') {
  const counter=createCounter(file);
  try { counter.downloads(); } finally { counter.close(); }
  const db=new DatabaseSync(file);
  let merged=0;
  try {
    db.exec('PRAGMA busy_timeout=2000');
    // The one-time re-link also moves existing GIF counts to the verified clip.
    db.exec(`
      CREATE TEMP TRIGGER relink_score AFTER UPDATE OF clip ON main.shared_files
      WHEN NEW.clip<>OLD.clip
      BEGIN
        INSERT INTO clip_downloads
          SELECT NEW.clip,format,downloads,lastDownload FROM clip_downloads
          WHERE clip=OLD.clip AND format='gif'
        ON CONFLICT(clip,format) DO UPDATE SET downloads=downloads+excluded.downloads,
          lastDownload=max(lastDownload,excluded.lastDownload);
        DELETE FROM clip_downloads WHERE clip=OLD.clip AND format='gif';
      END;
    `);
    const candidates=db.prepare(`
      SELECT DISTINCT m.seq FROM download_previews m
      JOIN download_previews g ON m.gif=g.gif
      JOIN shared_files f ON f.seq=g.seq
      WHERE m.format='mp4' AND g.format='gif' AND f.clip=f.digest
    `).all();
    const read=db.prepare('SELECT bytes FROM shared_files WHERE seq=?');
    // Re-check both rows atomically in case the gallery changed during conversion.
    const merge=db.prepare(`
      UPDATE shared_files SET clip=(SELECT clip FROM shared_files WHERE seq=?1)
      WHERE clip=digest AND bytes=?2
        AND seq IN (SELECT seq FROM download_previews WHERE format='gif')
        AND EXISTS (SELECT 1 FROM shared_files WHERE seq=?1)
        AND NOT EXISTS (SELECT 1 FROM shared_files WHERE clip=(SELECT clip FROM shared_files WHERE seq=?1) AND seq<>?1)
    `);
    for (const {seq} of candidates) {
      const input=read.get(seq)?.bytes;
      if (!input) continue;
      const meta=await probe(input);
      if (!meta.canGif) continue;
      for(const compact of [false,true]) {
        let output;
        try { output=await convert(input,meta,compact); }
        catch(error) { if(error.status===413) continue; throw error; }
        if(merge.run({'?1':seq,'?2':output.bytes}).changes) { merged++; break; }
      }
    }
    return merged;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log('Verified legacy pairs:',await groupLegacy());
}
