import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, cdnUrl, fetchMp4, lookup, decodePost, MAX_INPUT } from '../lib/source.mjs';
import { rangeOf } from '../server.mjs';

const id = '1234567890123456780';
const url = 'https://x.com/sample_author/status/' + id;
const mp4 = 'https://video.twimg.com/tweet_video/sample_loop.mp4';
const meta = { id, author: { screen_name: 'sample_author' }, media: { all: [
  { type: 'gif', url: mp4, width: 340, height: 606, duration: 0, formats: [{ url: mp4, bitrate: 0, container:'mp4' }] }
] } };

test('iOS directional controls, share text and 19-digit IDs', () => {
  const link = parseInput('分享：\u202a' + url + '/video/1?t=example&s=46\u202c');
  assert.deepEqual(link, { id, position: 1, url: 'https://x.com/i/status/' + id });
  for (const u of ['twitter.com/i/web/status/', 'https://mobile.twitter.com/u/statuses/',
    'https://www.x.com/i/status/', 'x.com/user/status/']) {
    assert.equal(parseInput(u + id).id, id);
  }
  assert.equal(parseInput('https://x.com/example_author/status/1234567890123456789').id, '1234567890123456789');
});

test('raw MP4s stay on the HTTPS allowlist', async () => {
  const direct = 'https://video.twimg.com/tweet_video/sample_clip.mp4';
  const item = await lookup(direct, () => assert.fail('No metadata query for a media link'));
  assert.deepEqual(item.items[0].sources, [direct]);
  for (const u of ['http://video.twimg.com/tweet_video/a.mp4', 'https://video.twimg.com.attacker.invalid/a.mp4',
    'https://video.twimg.com:1234/tweet_video/a.mp4','https://name@video.twimg.com/tweet_video/a.mp4',
    'https://video.twimg.com/tweet_video/xx.txt','file:///etc/passwd','https://127.0.0.1/a.mp4']) {
    assert.equal(cdnUrl(u), null);
    assert.throws(() => parseInput(u), { status: 400 });
  }
  for (const u of ['', null, 'https://x.com/bad/status/text', 'https://x.com/u/status/12/video/9',
    'https://notx.com/u/status/123', 'https://x.com.bad/u/status/123', 'https://x.com@evil.invalid/u/status/123']) {
    assert.throws(() => parseInput(u), { status: 400 });
  }
});

test('FxTwitter V2, share parameters never go upstream', async () => {
  const item = await lookup(url + '/video/1?s=46', async requestUrl => {
    assert.equal(requestUrl, 'https://api.fxtwitter.com/2/status/' + id);
    return Response.json({ code: 200, status: meta });
  });
  assert.equal(item.url,url);
  assert.equal(item.account,'sample_author');
  assert.deepEqual(item.items,[{ sources:[mp4],position:1,gif:true }]);
  assert.equal(item.selected,1);
});

test('multi-media position and MP4 variant ordering, skip photos & HLS', async () => {
  const other = 'https://video.twimg.com/ext_tw_video/45/pu/vid/avc1/720x480/sample.mp4?tag=12';
  const data = { id, media: { all:[
    { type: 'photo', url: 'https://pbs.twimg.com/media/sample.jpg' },
    { type: 'video', formats: [
      { url: mp4, bitrate: 3000 },
      { url: other, bitrate: 6000 },
      { url: 'https://video.twimg.com/ext_tw_video/45/live.m3u8', bitrate: 9000 },
      { url: 'https://example.org/video.mp4', bitrate: 12000 }
    ] }, meta.media.all[0]
  ] } };
  const parsed = await lookup(url+'/video/3',async()=>Response.json({status:data}));
  assert.deepEqual(parsed.items[0].sources,[other,mp4]);
  assert.equal(parsed.selected,3);
  await assert.rejects(lookup(url+'/video/4',async()=>Response.json({status:data})),{status:422});
});

test('fallback reads native X animated_gif variants', async () => {
  const requests = [];
  const item = await lookup(url, async endpoint => {
    requests.push(endpoint);
    if (requests.length === 1) return new Response('busy', {status:503});
    return Response.json({id_str:id, mediaDetails:[{type:'animated_gif', video_info:{variants:[{url:mp4}]}}]});
  });
  assert.equal(requests.length,2);
  assert.equal(item.items[0].sources[0],mp4);
  assert.equal(item.items[0].gif,true);
});

test('unavailable, protected or non-video posts do not produce fake media', async () => {
  assert.throws(()=>decodePost({status:{...meta,id:'20'}},id), {status:404});
  assert.throws(()=>decodePost({status:{...meta,author:{protected:true}}},id),{status:403});
  assert.throws(()=>decodePost({id,media:{all:[{type:'photo'}]}},id), {status:422});
  await assert.rejects(lookup(url, async()=>new Response('', {status:404})), {status:404});
  await assert.rejects(lookup(url, async()=>{throw Error('offline');}), {status:502});
});

test('media redirect allowlist, content size and MP4 signature checks',async () => {
  let count = 0;
  await assert.rejects(fetchMp4([mp4],async()=>{count++; return Response.redirect('https://example.invalid/x.mp4');}),{status:502});
  assert.equal(count,1);
  await assert.rejects(fetchMp4([mp4],async()=>new Response('not an mp4')),{status:502});
  await assert.rejects(fetchMp4([mp4],async()=>new Response('large',{headers:{'content-length':String(MAX_INPUT+1)}})),{status:413});
  const data = Buffer.from('0000ftypisom');
  assert.deepEqual(await fetchMp4([mp4],async()=>new Response(data)),data);
});

test('Safari byte ranges, suffix, open end and invalid requests', () => {
  assert.deepEqual(rangeOf('bytes=0-1',42),{start:0,end:1});
  assert.deepEqual(rangeOf('bytes=-9',42),{start:33,end:41});
  assert.deepEqual(rangeOf('bytes=11-',42),{start:11,end:41});
  assert.deepEqual(rangeOf('bytes=39-111',42),{start:39,end:41});
  for (const i of ['bytes=42-','bytes=0-1,3-8','bytes=20-19','bytes=-','bytes=-0']) assert.equal(rangeOf(i,42),false);
});
