// Calendar days in China Standard Time (UTC+8). Retain per-day IP tags for 90 days.
const DAY = 86400000;
const dayOf = time => Math.floor((time + 8 * 3600000) / DAY);
export const sources = ['direct','x','github','google','bing','baidu','telegram','other'];

export function countryOf(req) {
  const cc = req.headers['cf-ipcountry'];
  return process.env.TRUST_PROXY === '1' && process.env.TRUST_CF_COUNTRY === '1' &&
    /^[A-Z]{2}$/.test(cc || '') ? cc : 'XX';
}

export function analytics(db, clock) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audience (
      tag BLOB PRIMARY KEY REFERENCES unique_visitors(tag),
      country TEXT NOT NULL, source TEXT NOT NULL, first INTEGER NOT NULL,
      last INTEGER NOT NULL, clicked INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS audience_days (
      day INTEGER NOT NULL, tag BLOB NOT NULL, clicked INTEGER NOT NULL,
      PRIMARY KEY(day,tag)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS download_days (
      day INTEGER PRIMARY KEY, gif INTEGER NOT NULL, mp4 INTEGER NOT NULL, gallery INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS click_days (
      day INTEGER PRIMARY KEY, clicks INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tip_visitors (
      day INTEGER NOT NULL, tag BLOB NOT NULL, PRIMARY KEY(day,tag)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS tip_days (
      day INTEGER PRIMARY KEY, clicks INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS analytics_start (id INTEGER PRIMARY KEY, time INTEGER NOT NULL);
  `);
  db.prepare('INSERT OR IGNORE INTO analytics_start VALUES (1,?)').run(clock());
  const seen = db.prepare(`
    INSERT INTO audience VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(tag) DO UPDATE SET last=excluded.last,
      country=CASE WHEN audience.country='XX' THEN excluded.country ELSE audience.country END,
      clicked=MAX(audience.clicked,excluded.clicked)`);
  const daily = db.prepare(`
    INSERT INTO audience_days VALUES (?,?,?)
    ON CONFLICT(day,tag) DO UPDATE SET clicked=1 WHERE excluded.clicked AND NOT clicked`);
  const save = db.prepare(`
    INSERT INTO download_days VALUES (?,?,?,?)
    ON CONFLICT(day) DO UPDATE SET gif=gif+excluded.gif,mp4=mp4+excluded.mp4,gallery=gallery+excluded.gallery`);
  const addClick=db.prepare('INSERT INTO click_days VALUES (?,1) ON CONFLICT(day) DO UPDATE SET clicks=clicks+1');
  const tipVisitor=db.prepare('INSERT OR IGNORE INTO tip_visitors VALUES (?,?)');
  const addTip=db.prepare('INSERT INTO tip_days VALUES (?,1) ON CONFLICT(day) DO UPDATE SET clicks=clicks+1');
  let cleaned;
  function trim(day) {
    if (day === cleaned) return;
    db.prepare('DELETE FROM audience_days WHERE day < ?').run(day-89);
    db.prepare('DELETE FROM tip_visitors WHERE day < ?').run(day-89);
    cleaned=day;
  }
  return {
    visit(tag, {country='XX',source='direct',click=false,tip=false}) {
      const now=clock(), day=dayOf(now);
      trim(day);
      seen.run(tag,country,source,now,now,Number(click));
      const result=daily.run(day,tag,Number(click));
      if (click && result.changes) addClick.run(day);
      if (tip && tipVisitor.run(day,tag).changes) addTip.run(day);
    },
    download(format,gallery) {
      save.run(dayOf(clock()),Number(format==='gif'),Number(format==='mp4'),Number(gallery));
    },
    report(range) {
      const now=clock(), today=dayOf(now);
      trim(today);
      const start=today-(range || 90)+1;
      const started=db.prepare('SELECT time FROM analytics_start WHERE id=1').get().time;
      const cohort=range ? `SELECT a.tag, a.country, a.source, a.first, a.last, d.clicked
        FROM audience a JOIN (SELECT tag,MAX(clicked) AS clicked FROM audience_days
        WHERE day>=? GROUP BY tag) d ON d.tag=a.tag` : 'SELECT * FROM audience';
      const query=sql=>db.prepare('WITH cohort AS ('+cohort+') '+sql).all(...(range?[start]:[]));
      const groups=field=>query('SELECT '+field+' AS name,COUNT(*) AS visitors,SUM(clicked) AS clicks FROM cohort GROUP BY '+field+' ORDER BY visitors DESC');
      const countries=groups('country');
      const counted=countries.reduce((n,r)=>n+r.visitors,0);
      const clicks=countries.reduce((n,r)=>n+r.clicks,0);
      const total=db.prepare('SELECT COUNT(*) n FROM unique_visitors').get().n;
      const dailyVisits=db.prepare('SELECT day,COUNT(*) visitors,SUM(clicked) clicks FROM audience_days WHERE day>=? GROUP BY day').all(start);
      const saves=db.prepare('SELECT day,gif,mp4,gallery FROM download_days WHERE day>=?').all(start);
      const formats=db.prepare('SELECT total(gif) gif,total(mp4) mp4,total(gallery) gallery FROM download_days WHERE day>=?').get(range?start:0);
      const downloads=range ? formats.gif+formats.mp4 : db.prepare('SELECT total FROM download_total WHERE id=1').get()?.total || 0;
      const tips=db.prepare('SELECT day,clicks AS tips FROM tip_days WHERE day>=?').all(start);
      const tipClicks=db.prepare('SELECT total(clicks) n FROM tip_days WHERE day>=?').get(range?start:0).n;
      const timeline=[];
      for(let day=Math.max(start,dayOf(started));day<=today;day++) {
        timeline.push({day,visitors:0,clicks:0,tips:0,gif:0,mp4:0,gallery:0,...dailyVisits.find(r=>r.day===day),...saves.find(r=>r.day===day),...tips.find(r=>r.day===day)});
      }
      const todayClicks=db.prepare('SELECT clicks FROM click_days WHERE day=?').get(today)?.clicks || 0;
      const adClicks=db.prepare('SELECT total(clicks) n FROM click_days WHERE day>=?').get(range?start:0).n;
      return {now,started,range,visitors:range?counted:total,tracked:counted,clicks,downloads,adClicks,todayClicks,tipClicks,todayTips:timeline.at(-1)?.tips || 0,...formats,
        countries,sources:groups('source'),timeline,
        recent:query('SELECT substr(hex(tag),1,12) AS id,country,source,first,last,clicked FROM cohort ORDER BY last DESC LIMIT 100')};
    }
  };
}
