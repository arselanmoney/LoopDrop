import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createService } from '../lib/service.mjs';
import { createHandler } from '../server.mjs';
import { createCounter } from '../lib/visits.mjs';
import { refreshPreviews } from '../lib/refresh-previews.mjs';
import { groupLegacy } from '../lib/group-legacy.mjs';
import { rankClips } from '../public/ranking.js';
import { adminAccess } from '../lib/admin.mjs';
import { createTrafficGuard } from '../lib/traffic.mjs';
import { AppError } from '../lib/source.mjs';
import { translations } from '../public/languages.js';
import { probe, convert } from '../lib/convert.mjs';
import { Palette, GifWriter } from '../public/encoder.js';

const mp4 = await readFile(new URL('../sample.mp4',import.meta.url));
const id = '1234567890123456789';
const link = 'https://x.com/example_author/status/' + id;
const address = 'https://video.twimg.com/tweet_video/sample_clip.mp4';

function endpoint(service, counter = { recordDownload: () => 1, downloads: () => ({total:1,items:[]}) }, admin) {
  const handler = createHandler(service, counter, admin);
  return async function call(url, body, headers = {}, method = body ? 'POST' : 'GET') {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { method, url, headers:{'content-type':'application/json',...headers}, socket:{remoteAddress:'127.0.0.1'} });
    const result = {};
    await handler(req, Object.assign(new EventEmitter(), {
      writeHead(code,values){result.status = code; result.headers = values;},
      end(buffer){result.data = buffer; if (result.headers['Content-Type'].startsWith('application/json') && buffer) result.json = JSON.parse(buffer); this.emit('finish');}
    }));
    return result;
  };
}

test('Ko-fi clicks are private and independent of ads, deduplicated daily at UTC+8',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-tip-'));
  let now=Date.parse('2026-12-27T23:59:59+08:00');
  const counter=createCounter(join(folder,'stats.sqlite'),()=>now);
  t.after(async()=>{counter.close();await rm(folder,{recursive:true,force:true})});
  const call=endpoint({},counter), tip='/api/tip-click';
  assert.equal((await call(tip,{amount:1})).status,400);
  assert.equal((await call(tip,{source:'bad'})).status,400);
  assert.equal((await call(tip,{}, {'sec-fetch-site':'cross-site'})).status,403);
  assert.equal(counter.report(0).tipClicks,0);
  assert.deepEqual((await call(tip,{source:'github'})).json,{ok:true});
  counter.close();
  await call(tip,{});
  assert.equal(counter.report(1).adClicks,0);
  await call('/api/sponsor-click',{});
  counter.record('192.0.2.1',{tip:true});
  counter.record('::ffff:192.0.2.1',{tip:true});
  const today=counter.report(1);
  assert.deepEqual([today.visitors,today.adClicks,today.todayTips,today.tipClicks],[2,1,2,2]);
  now+=1000;
  assert.equal(counter.report(7).todayTips,0);
  await call(tip,{});
  assert.equal(counter.report(1).tipClicks,1);
  const week=counter.report(7);
  assert.deepEqual(week.timeline.map(d=>d.tips),[2,1]);
  assert.equal(week.tipClicks,3);
  now+=91*86400000;
  assert.equal(counter.report(90).tipClicks,0);
  assert.equal(counter.report(0).tipClicks,3);
});

test('Ko-fi links open separately and only the admin dashboard shows tip statistics',async()=>{
  const call=endpoint({});
  const page=(await call('/')).data.toString();
  assert.equal((page.match(/href="https:\/\/ko-fi\.com\/arselanmoney" target="_blank" rel="noopener noreferrer"/g)||[]).length,2);
  assert.match(page,/id="coffeePrompt" hidden/);
  assert.doesNotMatch(page,/id="todayTips"/);
  assert.match((await call('/admin')).data.toString(),/id="todayTips"/);
});

test('daily sponsor clicks reset at UTC+8 midnight and retain historical totals after restart and pruning',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-analytics-'));
  let now=Date.parse('2026-12-27T23:59:59+08:00');
  const counter=createCounter(join(folder,'stats.sqlite'),()=>now);
  t.after(async()=>{counter.close();await rm(folder,{recursive:true,force:true})});
  const ip='192.0.2.1';
  counter.record(ip,{country:'JP',source:'github'});
  counter.record(ip,{click:true});
  counter.record('::ffff:192.0.2.1',{click:true});
  counter.record('192.0.2.2');
  counter.recordDownload('gif');
  counter.close();
  assert.equal(counter.report(1).todayClicks,1);
  now+=1000;
  assert.equal(counter.report(1).todayClicks,0);
  counter.record(ip,{click:true});
  counter.record(ip,{click:true});
  counter.recordDownload('mp4',true);
  const week=counter.report(7);
  assert.deepEqual([week.visitors,week.clicks,week.adClicks,week.todayClicks],[2,1,2,1]);
  assert.deepEqual(week.timeline.map(d=>d.clicks),[1,1]);
  assert.deepEqual([week.gif,week.mp4,week.gallery,week.downloads],[1,1,1,2]);
  assert.equal(counter.report(1).visitors,1);
  assert.equal(counter.report(1).countries[0].name,'JP');
  assert.equal(counter.report(1).sources[0].name,'github');
  assert.ok(!JSON.stringify(week).includes(ip));
  now+=91*86400000;
  assert.equal(counter.report(90).visitors,0);
  assert.equal(counter.report(0).adClicks,2);
  assert.equal(counter.report(0).clicks,1);
});

test('admin sessions, country trust, source validation and private click counts',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-admin-'));
  const file=join(folder,'admin.key'),password='a'.repeat(64);
  const counter=createCounter(join(folder,'stats.sqlite'));
  let now=0;
  const call=endpoint({},counter,adminAccess(file,()=>now));
  const env=['TRUST_PROXY','TRUST_CF_COUNTRY'].map(key=>[key,process.env[key]]);
  t.after(async()=>{
    for(const [key,value] of env) {if(value===undefined)delete process.env[key];else process.env[key]=value;}
    counter.close();await rm(folder,{recursive:true,force:true});
  });
  const login='/api/admin/login',report='/api/admin/report',click='/api/sponsor-click';
  assert.equal((await call(report,{range:0})).status,401);
  assert.equal((await call(login,{password})).status,401);
  await writeFile(file,password);
  assert.equal((await call(login,{password:'bad'})).status,401);
  assert.equal((await call(login,{password},{'sec-fetch-site':'cross-site'})).status,403);
  const auth={'x-loopdrop-session':(await call(login,{password})).json.token};
  process.env.TRUST_PROXY='1';
  process.env.TRUST_CF_COUNTRY='0';
  const headers={'x-real-ip':'192.0.2.2','cf-ipcountry':'US'};
  assert.equal((await call(click,{source:'https://example.org/'})).status,400);
  assert.equal((await call(click,{}, {'sec-fetch-site':'cross-site'})).status,403);
  assert.deepEqual((await call(click,{source:'x'},headers)).json,{ok:true});
  assert.equal((await call(report,{range:1},auth)).json.countries[0].name,'XX');
  process.env.TRUST_CF_COUNTRY='1';
  assert.deepEqual((await call('/api/visit',{},headers)).json,{total:1});
  const stats=await call(report,{range:0},auth);
  assert.equal(stats.json.countries[0].name,'US');
  assert.equal(stats.json.adClicks,1);
  assert.match(stats.headers['Cache-Control'],/no-store/);
  assert.equal((await call(report,{range:8},auth)).status,400);
  await call('/api/admin/logout',{},auth);
  assert.equal((await call(report,{range:0},auth)).status,401);
  const second={'x-loopdrop-session':(await call(login,{password})).json.token};
  now+=4*3600000;
  assert.equal((await call(report,{range:1},second)).status,401);
  for(const url of ['/admin','/admin.js','/admin.css','/world.json'])assert.equal((await call(url)).status,200);
  assert.equal((await call('/data/admin.key')).status,404);
});

test('one visit per IP across refreshes, connections and restarts, independent of old page views', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-views-'));
  const oldPath = join(folder, 'old.sqlite');
  const legacy = new DatabaseSync(oldPath);
  legacy.exec('CREATE TABLE visits(id INTEGER PRIMARY KEY, total INTEGER); INSERT INTO visits VALUES(1,99)');
  legacy.close();
  const counter = createCounter(oldPath);
  const other = createCounter(oldPath);
  t.after(async () => {
    counter.close();
    other.close();
    await rm(folder, { recursive: true, force: true });
  });
  const call = endpoint({}, counter);
  const visit = '/api/visit';
  assert.equal((await call(visit)).status, 404);
  assert.equal((await call(visit, {}, {'sec-fetch-site':'cross-site'})).status, 403);
  assert.equal((await call(visit, {total:100})).status, 400);
  assert.equal((await call('/healthz')).status, 200);
  const results = await Promise.all(Array.from({ length: 10 }, () => call(visit, {})));
  assert.deepEqual(results.map(r => r.json.total), Array(10).fill(1));
  assert.match(results[0].headers['Cache-Control'], /no-store/);
  assert.equal(other.record('::ffff:127.0.0.1'), 1);
  assert.equal(other.record('192.0.2.12'), 2);
  assert.equal(counter.record('::ffff:c000:20c'), 2);
  assert.equal(other.record('2001:DB8::1'), 3);
  assert.equal(counter.record('2001:0db8:0:0:0:0:0:1'), 3);
  assert.throws(() => counter.record('invalid'));
  counter.close();
  other.close();
  assert.equal(counter.record('192.0.2.12'), 3);
  const db = new DatabaseSync(oldPath, {readOnly:true});
  try {
    assert.equal(db.prepare('SELECT total FROM visits').get().total, 99);
    const rows = db.prepare('SELECT * FROM unique_visitors').all();
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row), ['tag']);
      assert.equal(row.tag.byteLength, 32);
    }
  } finally { db.close(); }
  counter.close();
  await rm(oldPath + '.key');
  assert.throws(() => counter.record('192.0.2.12'), {code:'ENOENT'});
});

test('visitor IP comes from the configured proxy only, never arbitrary forwarding headers', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-proxy-'));
  const counter = createCounter(join(folder, 'stats.sqlite'));
  const trust = process.env.TRUST_PROXY;
  t.after(async () => {
    if (trust === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = trust;
    counter.close();
    await rm(folder, { recursive:true, force:true });
  });
  const call = endpoint({},counter);
  const visit = async headers => (await call('/api/visit', {}, headers)).json.total;
  process.env.TRUST_PROXY = '0';
  assert.equal(await visit({'x-real-ip':'192.0.2.1'}), 1);
  assert.equal(await visit({'x-real-ip':'192.0.2.2'}), 1);
  process.env.TRUST_PROXY = '1';
  assert.equal(await visit({'x-real-ip':'192.0.2.1'}), 2);
  assert.equal(await visit({'x-real-ip':'192.0.2.1','cf-connecting-ip':'192.0.2.3','x-forwarded-for':'192.0.2.4'}), 2);
  assert.equal(await visit({'x-real-ip':'192.0.2.2'}), 3);
  assert.equal(await visit({'x-real-ip':'192.0.2.1'}), 3);
});

test('admin deletion is authenticated, version-specific and atomic across both boards',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-remove-'));
  const key=join(folder,'admin.key'),password='a'.repeat(64);
  await writeFile(key,password);
  const c=createCounter(join(folder,'test.sqlite'));
  t.after(async()=>{c.close();await rm(folder,{recursive:true,force:true});});
  const call=endpoint({},c,adminAccess(key));
  const share=(format,value,source=value)=>{
    const seq=c.recordDownload(format);
    c.publish(seq,format,1,seq,Buffer.of(4),Buffer.of(value),Buffer.of(source));
    return seq;
  };
  const gif=share('gif',1),mp4=share('mp4',1),other=share('gif',2);
  const action='/api/admin/remove',list='/api/admin/moderation',unlock='/api/admin/unblock';
  const request={seqs:[gif],block:false};
  for(const route of [action,list,unlock])assert.equal((await call(route,request)).status,401);
  const auth={'x-loopdrop-session':(await call('/api/admin/login',{password})).json.token};
  assert.equal((await call(action,request,{...auth,'sec-fetch-site':'cross-site'})).status,403);
  assert.notEqual((await call(action,null,auth)).status,200);
  for(const body of [{},{seqs:[gif]},...[[0],[],[gif,gif],['1'],[1.5],Array.from({length:121},(_,i)=>i+1)].map(seqs=>({seqs,block:true}))])
    assert.equal((await call(action,body,auth)).status,400);
  const newer=share('gif',3,2);
  assert.equal((await call(action,{seqs:[gif,other],block:true},auth)).status,409);
  assert.ok(c.sharedFile(gif));
  assert.deepEqual((await call(list,{},auth)).json.blocked,[]);
  const before=c.downloads().total;
  const result=await call(action,request,auth);
  assert.equal(result.status,200);
  assert.ok(result.json.items.some(r=>r.seq===mp4&&!r.alternate));
  assert.ok(c.sharedFile(newer));
  assert.equal((await call('/api/shared/'+gif+'.gif')).status,404);
  assert.equal((await call('/api/previews/'+gif+'.gif')).status,404);
  assert.equal((await call('/api/shared/'+mp4+'.mp4',null,{},'HEAD')).status,200);
  assert.deepEqual(c.report(0).topGifs.map(x=>x.seq),[newer]);
  assert.equal(c.downloads().total,before);
  const again=share('gif',1);
  assert.equal(c.downloads().items[0].downloads,2);
  assert.equal((await call(action,{seqs:[again,mp4,newer],block:true},auth)).status,200);
  c.close();
  assert.equal(c.downloads().items.length,0);
  assert.equal(c.downloads().total,before+1);
  assert.equal(c.sharedFile(mp4),undefined);
  assert.equal(c.preview(newer),undefined);
  const blocked=(await call(list,{},auth)).json.blocked;
  assert.equal(blocked.length,3);
  assert.deepEqual(Object.keys(blocked[0]).sort(),['format','removed','seq']);
  share('gif',9,1); share('mp4',1); share('gif',3,8);
  assert.deepEqual(c.downloads(),{items:[],total:before+4});
  assert.equal((await call(unlock,{seq:again},auth)).status,200);
  assert.equal((await call(unlock,{seq:again},auth)).status,409);
  assert.equal(c.downloads().items.length,0);
  const republished=share('gif',9,1);
  share('mp4',1);
  assert.deepEqual(c.downloads().items.map(x=>x.seq),[republished]);
  assert.equal(c.downloads().items[0].downloads,3);
  await call('/api/admin/logout',{},auth);
  assert.equal((await call(action,{seqs:[republished],block:true},auth)).status,401);
  assert.ok(c.sharedFile(republished));
});

test('download total survives trimming, concurrent arrivals, opt-out and reopen', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-downloads-'));
  const counter = createCounter(join(folder, 'stats.sqlite'));
  t.after(async () => { counter.close(); await rm(folder, {recursive:true, force:true}); });
  assert.equal(counter.record('192.0.2.1'), 1);
  assert.deepEqual(counter.downloads(), {total:0, items:[]});
  const ids = Array.from({length:32}, () => counter.recordDownload());
  for (const seq of ids.reverse()) counter.publish(seq, seq%2 ? 'gif':'mp4', 120, seq, Buffer.of(seq), Buffer.alloc(120,seq));
  counter.recordDownload();
  counter.close();
  assert.equal(counter.record('192.0.2.2'), 2);
  assert.equal(counter.downloads().total, 33);
  assert.deepEqual(counter.downloads().items.map(i => i.seq), Array.from({length:30},(_,i)=>32-i));
  assert.equal(counter.preview(2), undefined);
  assert.equal(counter.preview(3)[0], 3);
});

test('existing duplicate shares collapse to the latest full file without changing totals', async t => {
  const folder = await mkdtemp(join(tmpdir(),'loopdrop-upgrade-'));
  const file = join(folder,'stats.sqlite');
  const counter = createCounter(file);
  t.after(async () => { counter.close(); await rm(folder,{recursive:true,force:true}); });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE download_total(id INTEGER PRIMARY KEY,total INTEGER);
    INSERT INTO download_total VALUES (1,55);
    CREATE TABLE download_previews(seq INTEGER PRIMARY KEY,format TEXT,size INTEGER,time INTEGER,gif BLOB);
    CREATE TABLE shared_files(seq INTEGER PRIMARY KEY REFERENCES download_previews(seq) ON DELETE CASCADE,bytes BLOB);
    INSERT INTO download_previews VALUES
      (42,'gif',1,42,X'11'),(43,'gif',1,43,X'11'),(44,'gif',1,44,X'11'),
      (45,'gif',1,45,X'11'),(46,'gif',1,46,X'22');
    INSERT INTO shared_files VALUES (42,X'AA'),(43,X'AA'),(44,X'AA'),(45,X'BB'),(46,X'BB');
  `);
  db.close();
  for(let pass=0;pass<2;pass++){
    assert.equal(counter.downloads().total,55);
    assert.deepEqual(counter.downloads().items.map(i=>i.seq),[46,44]);
    assert.equal(counter.preview(45),undefined);
    assert.equal(counter.sharedFile(42),undefined);
    assert.equal(counter.sharedFile(44)[0],0xaa);
    assert.equal(counter.sharedFile(46)[0],0xbb);
    counter.close();
  }
});

test('repeat shares move to the top without evicting unrelated files or accepting late duplicates', async t => {
  const folder = await mkdtemp(join(tmpdir(),'loopdrop-repeat-'));
  const counter = createCounter(join(folder,'stats.sqlite'));
  t.after(async () => { counter.close(); await rm(folder,{recursive:true,force:true}); });
  const publish=(seq,n)=>counter.publish(seq,'gif',1,seq,Buffer.of(1),Buffer.of(n));
  for(let i=1;i<=30;i++) publish(counter.recordDownload('gif'),i);
  const late=counter.recordDownload('gif');
  publish(counter.recordDownload('gif'),5);
  publish(late,5);
  assert.deepEqual(counter.downloads().items.map(i=>i.seq),[32,...Array.from({length:30},(_,i)=>30-i).filter(n=>n!==5)]);
  assert.equal(counter.sharedFile(5),undefined);
  assert.equal(counter.sharedFile(31),undefined);
  assert.equal(counter.report(1).gif,32);
  assert.equal(counter.downloads().total,32);
  publish(counter.recordDownload('gif'),33);
  assert.equal(counter.sharedFile(1),undefined);
  assert.equal(counter.downloads().items.length,30);
});

test('legacy preview-only rows stay out of the gallery and cannot be retrieved', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-legacy-'));
  const path = join(folder,'stats.sqlite');
  const counter = createCounter(path);
  t.after(async () => { counter.close(); await rm(folder, {recursive:true, force:true}); });
  counter.recordDownload();
  counter.close();
  const db = new DatabaseSync(path);
  db.exec("INSERT INTO download_previews VALUES (1,'gif',120,1,X'01')");
  db.close();
  assert.deepEqual(counter.downloads(), {total:1, items:[]});
  assert.equal(counter.preview(1), undefined);
  assert.equal(counter.sharedFile(1), undefined);
  assert.throws(() => counter.publish(2,'gif',120,2,Buffer.of(2)), RangeError);
  assert.throws(() => counter.publish(2,'gif',120,2,Buffer.of(2),Buffer.alloc(119)), RangeError);
});

test('ordinary saves and legacy preview consent count without publishing', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-gallery-'));
  const counter = createCounter(join(folder, 'stats.sqlite'));
  const service = createService({request: async () => new Response(mp4)});
  t.after(async () => { service.close(); counter.close(); await rm(folder, {recursive:true, force:true}); });
  const call = endpoint(service, counter);
  const stats = '/api/downloads';
  const clip = (await call('/api/resolve',{sample:true})).json;
  const gif = (await call('/api/gif',{id:clip.id,compact:true})).json;
  const event = {id:clip.id, kind:'small',size:gif.size,publish:true};
  await call(gif.path);
  await call(clip.path);
  await call(clip.path+'?download=1',null,{},'HEAD');
  await call(clip.path+'?download=1',null,{range:'bytes=0-30'});
  assert.equal((await call(stats,event,{'sec-fetch-site':'cross-site'})).status,403);
  for (const bad of [{kind:'jpeg'}, {size:1}, {publish:'true'}, {url:link}]) {
    assert.equal((await call(stats,{...event,...bad})).status,400);
  }
  assert.equal((await call(stats)).json.total,0);
  const result = (await call(stats,event)).json;
  assert.equal(result.total,1);
  assert.deepEqual(result.items,[]);
  assert.equal((await call('/api/shared/1.gif')).status,404);
  assert.equal((await call('/api/shared/1.mp4')).status,404);
  assert.equal((await call('/api/previews/1.gif')).status,404);
  await call(clip.path+'?download=1&preview=1',null,{'sec-fetch-site':'same-origin'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(counter.downloads().items,[]);
  await call(stats,{...event,publish:false});
  assert.equal((await call(stats,{kind:'mp4',size:200})).status,410);
  const direct = (await call('/api/resolve',{url:address})).json;
  await call(direct.path);
  await call(stats,{id:direct.id,kind:'mp4',size:direct.size,publish:true,shareFull:true});
  assert.equal(counter.downloads().total,4);
  assert.equal(counter.downloads().items.length,0);
  assert.equal((await call('/api/previews/5.gif')).status,404);
});

test('legacy GIF and MP4 merge only when a complete re-encode matches', async t => {
  const folder = await mkdtemp(join(tmpdir(),'loopdrop-legacy-clips-'));
  const file = join(folder,'stats.sqlite');
  const counter = createCounter(file);
  t.after(async () => { counter.close(); await rm(folder,{recursive:true,force:true}); });
  const {bytes}=await convert(mp4,await probe(mp4),false);
  const thumb=Buffer.of(1);
  counter.publish(1,'gif',1,1,thumb,Buffer.of(1));
  counter.publish(2,'gif',bytes.length,2,thumb,bytes);
  counter.publish(3,'mp4',mp4.length,3,thumb,mp4);
  assert.equal(counter.downloads().items.length,3);
  assert.equal(await groupLegacy(file),1);
  assert.deepEqual(counter.downloads().items.map(r=>r.seq),[3,1]);
  assert.equal(counter.downloads().items[0].alternate.seq,2);
  assert.deepEqual(Buffer.from(counter.sharedFile(2)),bytes);
  assert.equal(await groupLegacy(file),0);
});

test('30 cards retain both formats, with only the latest GIF per source across restarts',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-variants-'));
  const counter=createCounter(join(folder,'stats.sqlite'));
  t.after(async()=>{counter.close();await rm(folder,{recursive:true,force:true});});
  const publish=(seq,format,n,source=n)=>counter.publish(seq,format,1,seq,Buffer.of(1),Buffer.of(n),Buffer.of(source));
  for(let i=1;i<=30;i++) { publish(i,'mp4',i); publish(i+30,'gif',i); }
  publish(62,'gif',42,2);
  publish(61,'gif',41,2);
  counter.close();
  const cards=counter.downloads().items;
  assert.equal(cards.length,30);
  assert.ok(cards.every(card=>card.format==='gif' && card.alternate.format==='mp4'));
  assert.equal(cards[0].seq,62);
  assert.equal(cards[0].alternate.seq,2);
  assert.equal(counter.sharedFile(61),undefined);
  assert.equal(counter.sharedFile(32),undefined);
  assert.equal(counter.sharedFile(1)[0],1);
  publish(63,'gif',45);
  const retained=counter.downloads().items;
  assert.equal(retained.length,31);
  assert.equal(counter.sharedFile(1)[0],1);
  assert.equal(counter.sharedFile(31)[0],1);
  assert.ok(rankClips(retained).some(row=>row.files[0].seq===31));
  assert.ok(!rankClips(retained,'all','recent').some(row=>row.files[0].seq===31));
});

test('disjoint boards hold 60 clips, deduplicate overlap and update on gallery saves',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-boards-'));
  let now=100;
  const c=createCounter(join(folder,'stats.sqlite'),()=>++now);
  t.after(async()=>{c.close();await rm(folder,{recursive:true,force:true});});
  const share=(n,format='gif')=>{
    const seq=c.recordDownload(format);
    c.publish(seq,format,1,++now,Buffer.of(n),Buffer.of(n),Buffer.of(n));
    return seq;
  };
  for(let i=1;i<=30;i++){share(i,'gif');share(i,'mp4');}
  assert.equal(c.downloads().items.length,30);
  for(let i=31;i<=60;i++) share(i);
  c.close();
  const board=(order,category='all')=>rankClips(c.downloads().items,category,order);
  const ids=order=>board(order).map(r=>r.files[0].seq);
  assert.equal(c.downloads().items.length,60);
  assert.deepEqual(ids('popular'),Array.from({length:30},(_,i)=>60-2*i));
  assert.deepEqual(ids('recent'),Array.from({length:30},(_,i)=>90-i));
  assert.equal(board('popular','gif').length,30);
  assert.equal(board('recent','mp4').length,30);
  share(61);
  assert.equal(c.sharedFile(61),undefined);
  assert.equal(c.sharedFile(1)[0],1);
  assert.equal(c.sharedFile(2)[0],1);
  const before=c.downloads().total;
  c.recordDownload('gif',true,c.sharedInfo(1,'gif').clip);
  assert.equal(c.downloads().total,before+1);
  assert.equal(c.downloads().items.length,59);
  assert.equal(c.sharedFile(62),undefined);
  for (const order of ['recent','popular']) {
    assert.equal(new Set(ids(order)).size,30);
    assert.equal(ids(order)[0],2);
    assert.equal(board(order)[0].downloads,3);
  }
  const newer=share(1);
  c.close();
  assert.equal(c.sharedFile(1),undefined);
  assert.equal(c.sharedFile(2)[0],1);
  assert.equal(c.downloads().items.length,59);
  assert.equal(ids('popular')[0],newer);
  assert.equal(board('popular')[0].downloads,4);
  assert.equal(c.report(0).topGifs[0].downloads,3);
});

test('format filters rank by the matching file only and recent order breaks ties',()=>{
  const gif={seq:1,format:'gif',downloads:5,lastDownload:50};
  const dual={seq:3,format:'mp4',downloads:12,lastDownload:55,alternate:gif};
  const more={seq:4,format:'gif',downloads:6,lastDownload:40};
  const newer={seq:6,format:'gif',downloads:5,lastDownload:90};
  const video={seq:8,format:'mp4',downloads:1,lastDownload:100};
  const items=[video,newer,more,dual];
  const rows=(cat,order)=>rankClips(items,cat,order).map(r=>[r.files[0].seq,r.downloads]);
  assert.deepEqual(rows('all','popular'),[[3,17],[4,6],[6,5],[8,1]]);
  assert.deepEqual(rows('gif','popular'),[[4,6],[6,5],[1,5]]);
  assert.deepEqual(rows('gif','recent'),[[6,5],[1,5],[4,6]]);
  assert.deepEqual(rows('mp4','recent'),[[8,1],[3,12]]);
  assert.deepEqual(rankClips([video],'gif'),[]);
  assert.equal(items[3].alternate,gif);
});

test('a source keeps separate GIF and MP4 counts through replacements, eviction and restart',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-ranking-'));
  let now=10;
  const c=createCounter(join(folder,'stats.sqlite'),()=>++now);
  t.after(async()=>{c.close();await rm(folder,{recursive:true,force:true})});
  function share(format,id,original=id) {
    const seq=c.recordDownload(format);
    c.publish(seq,format,1,++now,Buffer.of(1),Buffer.of(id),Buffer.of(original));
    return seq;
  }
  const first=share('gif',1);
  const transfer=c.sharedInfo(first,'gif');
  share('mp4',1);
  const compact=share('gif',2,1);
  c.recordDownload('gif',true,transfer.clip);
  c.recordDownload('gif');
  assert.equal(c.downloads().total,5);
  assert.equal(c.downloads().items[0].downloads,3);
  assert.equal(c.downloads().items[0].alternate.downloads,1);
  assert.equal(c.report(0).topGifs[0].seq,compact);
  for(let i=3;i<33;i++) share('gif',i);
  assert.ok(c.sharedFile(compact));
  for(let i=3;i<33;i++) for(let n=0;n<4;n++) share('gif',i);
  assert.equal(c.sharedFile(compact),undefined);
  c.close();
  share('gif',1);
  assert.equal(c.downloads().items[0].downloads,4);
  const again=share('gif',1);
  assert.equal(c.downloads().items[0].downloads,5);
  assert.equal(c.report(0).topGifs.length,5);
  assert.equal(c.report(0).topGifs[0].seq,again);
  assert.ok(!JSON.stringify(c.downloads()).includes('clip'));
});

// Inspect the actual WebP container. Older FFprobe builds cannot read ANMF.
function assertLoop(data, seconds) {
  const bytes=Buffer.from(data);
  assert.equal(bytes.toString('ascii',8,12),'WEBP');
  assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
  assert.ok(bytes.length<=2*1024*1024);
  let duration=0, loop, width, height;
  for(let i=12;i+8<=bytes.length;){
    const size=bytes.readUInt32LE(i+4);
    const name=bytes.toString('ascii',i,i+4);
    if(name==='VP8X'){
      width=bytes.readUIntLE(i+12,3)+1;
      height=bytes.readUIntLE(i+15,3)+1;
    }
    if(name==='ANIM') loop=bytes.readUInt16LE(i+12);
    if(name==='ANMF') duration+=bytes.readUIntLE(i+20,3);
    i+=8+size+(size%2);
  }
  assert.ok(width<=224 && height<=224);
  assert.equal(loop,0);
  assert.ok(Math.abs(duration-seconds*1000)<=105,'duration '+duration+'ms');
}

test('upgrading GIF and MP4 previews keeps downloads, files, rankings and URLs intact',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'loopdrop-preview-'));
  const path=join(folder,'stats.sqlite');
  const counter=createCounter(path);
  t.after(async()=>{counter.close();await rm(folder,{recursive:true,force:true})});
  const call=endpoint({},counter);
  const meta=await probe(mp4);
  const gif=(await convert(mp4,meta,true)).bytes;
  const legacy=Buffer.from('GIF89a');
  counter.publish(counter.recordDownload('mp4'),'mp4',mp4.length,10,legacy,mp4);
  counter.publish(counter.recordDownload('gif'),'gif',gif.length,11,legacy,gif,mp4);
  const before=counter.downloads();
  assert.equal((await call('/api/previews/1')).headers['Content-Type'],'image/gif');
  assert.deepEqual(await refreshPreviews(path),{updated:2,failed:[]});
  assert.deepEqual(await refreshPreviews(path),{updated:0,failed:[]});
  for(const seq of [1,2]){
    const image=await call('/api/previews/'+seq);
    assert.equal(image.headers['Content-Type'],'image/webp');
    assertLoop(image.data,meta.duration);
    assert.deepEqual(Buffer.from(counter.sharedFile(seq)),seq===1?mp4:gif);
  }
  assert.deepEqual(counter.downloads(),before);
});

test('gallery saves only share the selected file, count once and expire with the preview', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-shared-'));
  const counter = createCounter(join(folder, 'stats.sqlite'));
  const service = createService();
  t.after(async () => { service.close(); counter.close(); await rm(folder, {recursive:true,force:true}); });
  const call = endpoint(service, counter);
  const clip = (await call('/api/resolve',{sample:true})).json;
  const gif = (await call('/api/gif',{id:clip.id,compact:true})).json;
  const original = await call(gif.path);
  const event = {id:clip.id,kind:'small',size:gif.size,publish:true,shareFull:true};
  for (const bad of [{publish:false},{shareFull:'1'},{id:undefined}]) {
    assert.equal((await call('/api/downloads',{...event,...bad})).status,400);
  }
  const result = (await call('/api/downloads',event)).json;
  assert.equal(result.items[0].shared,1);
  assert.equal(result.items[0].size,gif.size);
  counter.close();
  const save = '/api/shared/1.gif';
  const preview = '/api/previews/1';
  const image = await call(preview);
  assert.deepEqual(Object.keys(result.items[0]).sort(),['downloads','format','lastDownload','seq','shared','size','time']);
  assert.equal(result.items[0].downloads,1);
  assert.equal(image.headers['Content-Type'],'image/webp');
  assert.equal(image.headers['Content-Disposition'],undefined);
  assertLoop(image.data,clip.duration);
  assert.deepEqual((await call(preview+'.gif')).data,image.data);
  assert.equal((await call(save,null,{},'HEAD')).headers['Content-Length'],gif.size);
  assert.equal((await call(save,null,{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await call('/api/shared/1.mp4')).status,404);
  assert.equal(counter.downloads().total,1);
  assert.equal(counter.downloads().items[0].downloads,1);
  const saved = await call(save);
  assert.equal(saved.headers['Content-Type'],'image/gif');
  assert.match(saved.headers['Content-Disposition'],/attachment; filename="LoopDrop-1.gif"/);
  assert.deepEqual(Buffer.from(saved.data),original.data);
  assert.equal((await call(preview+'?download=1')).status,404);
  assert.equal(counter.downloads().total,2);
  assert.deepEqual(counter.downloads().items.map(i=>i.seq),[1]);
  await call(clip.path+'?download=1&preview=1&shareFull=1',null,{'sec-fetch-site':'same-origin'});
  await new Promise(resolve => setImmediate(resolve));
  const video = await call('/api/shared/3.mp4');
  const grouped = (await call('/api/downloads')).json;
  assert.equal(grouped.items.length,1);
  assert.equal(grouped.items[0].seq,3);
  assert.equal(grouped.items[0].downloads,2);
  assert.equal(grouped.items[0].alternate.downloads,2);
  assert.equal(grouped.items[0].alternate.seq,1);
  assert.equal(grouped.items[0].alternate.format,'gif');
  assert.equal(grouped.items[0].alternate.size,gif.size);
  assert.equal(counter.report(0).topGifs[0].downloads,2);
  assert.equal(video.headers['Content-Type'],'video/mp4');
  assert.deepEqual(Buffer.from(video.data),mp4);
  assert.equal(counter.downloads().total,4);
  for(let i=0;i<30;i++) counter.publish(counter.recordDownload(),'gif',120,Date.now(),image.data,Buffer.alloc(120,i));
  assert.equal((await call(save,null,{},'HEAD')).status,200);
  assert.equal((await call('/api/shared/3.mp4',null,{},'HEAD')).status,200);
  // Once both lists have displaced this clip, both file URLs expire.
  for(let i=0;i<30;i++) for(let n=0;n<4;n++)
    counter.publish(counter.recordDownload(),'gif',120,Date.now(),image.data,Buffer.alloc(120,i));
  assert.equal((await call(save)).status,404);
  assert.equal((await call(preview)).status,404);
  assert.equal((await call('/api/shared/3.mp4')).status,404);
  assert.equal(counter.sharedFile(1),undefined);
  assert.equal(counter.sharedFile(3),undefined);
});

test('download reporting requires media delivery or a recent browser fallback', async () => {
  const call = endpoint({
    resolve: async () => {throw new AppError(502, 'network');},
    media: () => {throw new AppError(410, 'expired');}
  });
  const item = {kind:'mp4',size:1234};
  const report = body => call('/api/downloads',body);
  assert.equal((await report(item)).status,410);
  assert.equal((await report({...item,id:'a'.repeat(32)})).status,410);
  assert.equal((await call('/api/resolve',{url:link})).status,502);
  for(let i=0;i<3;i++) assert.equal((await report(item)).status,200);
  assert.equal((await report(item)).status,410);
});

test('limits are bounded by network, time, concurrent work and actual transfer size', async () => {
  let now = 123;
  const guard = createTrafficGuard(() => now);
  const net = remoteAddress => guard.client({headers:{},socket:{remoteAddress}}).net;
  const one = net('2001:db8::1');
  assert.equal(one,net('2001:db8::ffff'));
  assert.notEqual(one,net('2001:db8:1::1'));
  guard.transfer(one,320*1024*1024);
  assert.throws(() => guard.transfer(one,1),{status:429});
  now += 60000;
  guard.transfer(one,1);
  let release;
  const wait = new Promise(resolve => {release=resolve;});
  const tasks = [guard.work(one,()=>wait),guard.work(one,()=>wait)];
  await assert.rejects(guard.work(one,async()=>1),{status:429});
  assert.equal(await guard.work(net('192.0.2.4'),async()=>2),2);
  release();
  await Promise.all(tasks);
  assert.equal(await guard.work(one,async()=>3),3);
});

test('reject foreign origins, oversized JSON and cross-site media; limit feed reads independently',async()=>{
  const call = endpoint({resolve:async()=>({ok:true})});
  const req = headers=>call('/api/resolve',{sample:true},{host:'site.test',...headers});
  assert.equal((await req({origin:'https://elsewhere.test'})).status,403);
  assert.equal((await req({origin:'https://site.test','sec-fetch-site':'same-origin'})).status,200);
  assert.equal((await req({'content-length':'20000'})).status,413);
  assert.equal((await call('/api/downloads',null,{'sec-fetch-site':'cross-site'})).status,403);
  for(let i=0;i<90;i++) assert.equal((await call('/api/downloads')).status,200);
  const limited=await call('/api/downloads');
  assert.equal(limited.status,429);
  assert.equal(limited.headers['Retry-After'],'60');
  assert.equal((await call('/healthz')).status,200);
});

test('visit rate limits are independent of media requests', async () => {
  const call = endpoint({ resolve: () => ({ok:true}) }, { record: () => 1 });
  for (let n=0; n<30; n++) assert.equal((await call('/api/visit', {})).status, 200);
  assert.equal((await call('/api/visit', {})).status, 429);
  assert.equal((await call('/api/resolve', {sample:true})).status, 200);
});

test('HTTP errors return a stable code and a translated message', async t => {
  const service = createService();
  t.after(() => service.close());
  const call = endpoint(service);
  for (const [header, code] of [['zh-HK','zh-TW'], ['ar-EG','ar'], ['de;q=.8, ja;q=1','ja'],['xx','en']]) {
    const result = await call('/api/resolve', {url:'not a link'}, {'accept-language':header});
    assert.equal(result.status, 400);
    assert.deepEqual(result.json, {code:'badLink', error:translations[code].badLink});
  }
});

async function inspect(bytes, expectedFrames) {
  assert.equal(bytes.subarray(0,6).toString(),'GIF89a');
  assert.equal(bytes.at(-1),59);
  assert.ok(bytes.includes(Buffer.from('NETSCAPE2.0\x03\x01\x00\x00')));
  const folder = await mkdtemp(join(tmpdir(),'loopdrop-test-'));
  try {
    const path = join(folder,'test.gif');
    await writeFile(path,bytes);
    const stream = JSON.parse(execFileSync(process.env.FFPROBE_PATH || 'ffprobe', [
      '-v','error','-show_entries','stream=nb_frames,width,height,duration','-of','json',path
    ],{ windowsHide:true })).streams[0];
    assert.equal(Number(stream.nb_frames),expectedFrames);
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg',['-v','error','-xerror','-i',path,'-f','null','-'],{windowsHide:true});
    return stream;
  } finally { await rm(folder,{recursive:true,force:true}); }
}

test('full HTTP handler: injected upstream, actual MP4, real conversion, seek, save and expiry', async t => {
  let now = 0, pulls = 0;
  const service = createService({ now:()=>now, request:async target => {
    pulls++;
    if (target === address) return new Response(mp4);
    assert.equal(target, 'https://api.fxtwitter.com/2/status/' + id);
    return Response.json({status:{id,author:{screen_name:'example_author'},media:{all:[{type:'gif',url:address,duration:0}]}}});
  }});
  t.after(()=>service.close());
  const call = endpoint(service);
  const [a,b] = await Promise.all([call('/api/resolve',{url:link}),call('/api/resolve',{url:link+'?s=46'})]);
  assert.equal(a.status,200);
  assert.equal(a.json.id,b.json.id);
  assert.equal(pulls,2);
  assert.equal(a.json.duration,4);
  const range = await call(a.json.path,null,{range:'bytes=0-15'});
  assert.equal(range.status,206);
  assert.deepEqual(range.data,mp4.subarray(0,16));
  assert.equal((await call(a.json.path,null,{range:'bytes=-0'})).status,416);
  const original = await call(a.json.path+'?download=1');
  assert.deepEqual(original.data,mp4);
  assert.match(original.headers['Content-Disposition'],/^attachment; filename="X-\d+-1.mp4"$/);
  for (const compact of [false,true]) {
    const output = await call('/api/gif',{id:a.json.id,compact});
    assert.equal(output.status,200);
    const saved = await call(output.json.path+'?download=1');
    assert.equal(saved.headers['Content-Type'],'image/gif');
    assert.equal(saved.data.length,output.json.size);
    const stream = await inspect(saved.data,compact?40:60);
    assert.equal(stream.width,compact?360:560);
    assert.ok(Math.abs(Number(stream.duration)-4)<.05);
  }
  now = 601000;
  assert.equal((await call(a.json.path)).status,410);
  assert.equal((await call('/api/gif',{id:a.json.id})).status,410);
});

test('the sponsor uses a local WebP and a separate, labeled external link', async () => {
  const call = endpoint({});
  const page = (await call('/')).data.toString();
  assert.match(page, /href="https:\/\/xbrain\.win\/" rel="sponsored noopener noreferrer" target="_blank"/);
  assert.match(page, /id="partnerTag">赞助商</);
  assert.match(page, /src="\/xbrain\.webp"/);
  const logo = await call('/xbrain.webp');
  assert.equal(logo.headers['Content-Type'],'image/webp');
  assert.equal(logo.data.subarray(8,12).toString(),'WEBP');
});

test('demo, site assets, invalid requests, cross-origin guards and rate limit',async t=>{
  const service = createService({request:()=>assert.fail('offline demo must not fetch')});
  t.after(()=>service.close());
  const call = endpoint(service);
  for (const url of ['/','/app.js','/i18n.js','/languages.js','/app.css','/logo.svg','/folder.webp','/encoder.js','/source.js','/browser.js','/apple-touch-icon.png','/healthz']) {
    const result = await call(url);
    assert.equal(result.status,200,url);
    assert.ok(result.data.length > 0);
  }
  assert.equal((await call('/../server.mjs')).status,404);
  assert.equal((await call('/api/resolve',{sample:true})).status,200);
  assert.equal((await call('/api/resolve',{url:link},{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await call('/api/resolve',{url:link},{'content-type':'text/plain'})).status,403);
  assert.equal((await call('/api/resolve',{url:'x'.repeat(17000)})).status,413);
  for(let i=0;i<26;i++) assert.equal((await call('/api/resolve',{url:'invalid'})).status,400);
  assert.equal((await call('/api/resolve',{url:'invalid'})).status,429);
});

test('unsupported files and overlong clips fail without truncation',async()=>{
  await assert.rejects(probe(Buffer.from('not video')),{status:422});
  await assert.rejects(convert(mp4,{canGif:false,duration:40}),{status:422});
});

test('browser encoder survives dictionary resets and repeated frames, with exact timing', async () => {
  const width = 176, height = 124;
  const palette = new Palette();
  let random = 317;
  const rgba = Uint8Array.from({length:width*height*4},(_,i)=>{
    random = (Math.imul(random,1664525)+1013904223)>>>0;
    return i%4 === 3 ? 255 : random>>>24;
  });
  palette.sample(rgba);
  const writer = new GifWriter(width,height,palette.build());
  writer.add(rgba,7);
  writer.add(rgba,6);
  writer.add(rgba.reverse(),7);
  const stream = await inspect(Buffer.from(await writer.finish().arrayBuffer()),3);
  assert.equal(Number(stream.duration),0.20);
});
