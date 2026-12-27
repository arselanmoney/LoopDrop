import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createService } from '../lib/service.mjs';
import { createHandler } from '../server.mjs';
import { createCounter } from '../lib/visits.mjs';
import { translations } from '../public/languages.js';
import { probe, convert } from '../lib/convert.mjs';
import { Palette, GifWriter } from '../public/encoder.js';

const mp4 = await readFile(new URL('../sample.mp4',import.meta.url));
const id = '1234567890123456789';
const link = 'https://x.com/example_author/status/' + id;
const address = 'https://video.twimg.com/tweet_video/sample_clip.mp4';

function endpoint(service, counter = { recordDownload: () => 1, downloads: () => ({total:1,items:[]}) }) {
  const handler = createHandler(service, counter);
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

test('visits count once per valid request and survive reopening the database', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-views-'));
  const path = join(folder, 'data', 'visits.sqlite');
  const counter = createCounter(path);
  const other = createCounter(path);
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
  assert.deepEqual(results.map(r => r.json.total).sort((a,b) => a-b), [1,2,3,4,5,6,7,8,9,10]);
  assert.match(results[0].headers['Cache-Control'], /no-store/);
  assert.equal(other.record(), 11);
  counter.close();
  other.close();
  assert.equal(counter.record(), 12);
});

test('download total survives trimming, concurrent arrivals, opt-out and reopen', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'loopdrop-downloads-'));
  const counter = createCounter(join(folder, 'stats.sqlite'));
  t.after(async () => { counter.close(); await rm(folder, {recursive:true, force:true}); });
  assert.equal(counter.record(), 1);
  assert.deepEqual(counter.downloads(), {total:0, items:[]});
  const ids = Array.from({length:12}, () => counter.recordDownload());
  for (const seq of ids.reverse()) counter.publish(seq, seq%2 ? 'gif':'mp4', 120, Date.now(), Buffer.of(seq));
  counter.recordDownload();
  counter.close();
  assert.equal(counter.record(), 2);
  assert.equal(counter.downloads().total, 13);
  assert.deepEqual(counter.downloads().items.map(i => i.seq), [12,11,10,9,8,7,6,5,4,3]);
  assert.equal(counter.preview(2), undefined);
  assert.equal(counter.preview(3)[0], 3);
});

test('downloads distinguish explicit saves from previews and only publish verified animations', async t => {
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
  assert.equal(result.items[0].format,'gif');
  assert.deepEqual(Object.keys(result.items[0]).sort(),['format','seq','size','time']);
  const image = await call('/api/previews/1.gif');
  assert.equal(image.headers['Content-Type'],'image/gif');
  const info = await inspect(Buffer.from(image.data),24);
  assert.ok(info.width <= 224 && Number(info.duration) <= 3.1);
  await call(clip.path+'?download=1&preview=1',null,{'sec-fetch-site':'same-origin'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(counter.downloads().items.map(i=>i.format),['mp4','gif']);
  await call(stats,{...event,publish:false});
  await call(stats,{kind:'mp4',size:200});
  const direct = (await call('/api/resolve',{url:address})).json;
  await call(stats,{id:direct.id,kind:'mp4',size:direct.size,publish:true});
  assert.equal(counter.downloads().total,5);
  assert.equal(counter.downloads().items.length,2);
  assert.equal((await call('/api/previews/5.gif')).status,404);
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
