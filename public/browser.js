// The browser fallback is used only for an upstream network failure.
// It reads the same public endpoints, without cookies or a user login.
import { lookup, fetchMp4, parseInput } from './source.js';

function metadata(src, signal) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const error = () => finish(null);
    const timer = setTimeout(error, 12000);
    function finish(info) {
      clearTimeout(timer);
      signal.removeEventListener('abort', error);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      if (info) resolve(info);
      else reject(Error('invalidMedia'));
    }
    signal.addEventListener('abort', error, { once: true });
    video.muted = video.playsInline = true;
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const { videoWidth: width, videoHeight: height, duration } = video;
      finish(width && height && duration > 0 && Number.isFinite(duration) ? { width, height, duration } : null);
    };
    video.onerror = error;
    video.src = src;
  });
}

export async function readPublic(url, signal, sample = false) {
  if (sample) {
    const blob = await (await fetch(document.getElementById('sampleClip').textContent.trim(), { signal })).blob();
    const path = URL.createObjectURL(blob);
    const info = { name: 'loopdrop-example', sample: true, browser: true, url: '', account: '', selected: 1,
      animated: true, positions: [1], width: 560, height: 420, duration: 4, canGif: true, size: blob.size, path };
    return { info, blob, blobUrl: path };
  }
  const remote = (address, options) => {
    const timeout = options.signal;
    return fetch(address, {
      headers: { Accept: options.headers.Accept }, mode: 'cors', credentials: 'omit',
      redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any ? AbortSignal.any([timeout, signal]) : timeout
    });
  };
  const post = await lookup(url, remote);
  const selected = post.items.find(i => i.position === post.selected);
  signal.throwIfAborted();
  const bytes = await fetchMp4(selected.sources, remote);
  signal.throwIfAborted();
  const blob = new Blob([bytes], { type: 'video/mp4' });
  const path = URL.createObjectURL(blob);
  try {
    const meta = await metadata(path, signal);
    signal.throwIfAborted();
    const name = 'X-' + (parseInput(url).id || 'clip') + '-' + post.selected;
    const info = {
      name, browser: true, url: post.url, account: post.account, selected: post.selected,
      positions: post.items.map(i => i.position), animated: selected.gif,
      ...meta, canGif: meta.duration <= 30 && Math.max(meta.width,meta.height) <= 4096 && meta.width*meta.height <= 4096*2160, size: blob.size, path
    };
    return { info, blob, blobUrl: path };
  } catch (err) {
    URL.revokeObjectURL(path);
    throw err;
  }
}

import { Palette, GifWriter } from './encoder.js';

function waitVideo(video, type, signal, action) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const ready = () => finish();
    const failed = () => finish(Error('invalidMedia'));
    const timer = setTimeout(failed, 12000);
    function finish(err) {
      clearTimeout(timer);
      video.removeEventListener(type, ready);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', failed);
      if (err) reject(err); else resolve();
    }
    video.addEventListener(type, ready);
    video.addEventListener('error', failed);
    signal.addEventListener('abort', failed, { once: true });
    try { action(); } catch (err) { finish(err); }
  });
}

// All decoding, quantization and encoding stay on this device. Sample frames
// using their timestamps, not wall-clock playback, so slow devices retain timing.
export async function makeGif(info, compact, signal, progress) {
  const scale = Math.min(1, (compact ? 360 : 720) / Math.max(info.width, info.height));
  const width = Math.max(1, Math.round(info.width*scale));
  const height = Math.max(1, Math.round(info.height*scale));
  const frames = Math.max(1, Math.round(info.duration * (compact ? 10 : 15)));
  const samples = Math.min(12, frames);
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw Error('invalidMedia');
  const frame = async seconds => {
    await waitVideo(video, 'seeked', signal, () => { video.currentTime = seconds; });
    signal.throwIfAborted();
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  try {
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    await waitVideo(video, 'loadedmetadata', signal, () => { video.src = info.path; });
    canvas.width = Math.min(152,width);
    canvas.height = Math.min(152,height);
    const palette = new Palette();
    for (let i=0; i<samples; i++) {
      palette.sample(await frame(info.duration*(i+.5)/samples));
      progress(Math.floor((i+1)*8/samples));
    }
    const writer = new GifWriter(width, height, palette.build(compact ? 128 : 256));
    canvas.width = width;
    canvas.height = height;
    const timestamp = i => Math.round(i * info.duration * 100 / frames);
    for (let i=0; i<frames; i++) {
      const pixels = await frame(info.duration*(i+.24)/frames);
      writer.add(pixels, timestamp(i+1) - timestamp(i));
      progress(8 + Math.floor((i+1)*92/frames));
    }
    const blob = writer.finish();
    const blobUrl = URL.createObjectURL(blob);
    return { info: { name: info.name + (compact ? '-small' : ''), width, height, size: blob.size, path: blobUrl }, blob, blobUrl };
  } finally {
    video.removeAttribute('src');
    video.load();
    canvas.width = canvas.height = 1;
  }
}
