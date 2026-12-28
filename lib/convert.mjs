import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from './source.mjs';

const execute = promisify(execFile);
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
export const MAX_SECONDS = 30;
const MAX_GIF = 24 * 1024 * 1024;
const input = ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0',
  '-max_pixels', String(4096 * 2160), '-threads', '2', '-i', 'clip.mp4'];
const options = { windowsHide: true, timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024 };

export async function checkTools() {
  await Promise.all([ffprobe, ffmpeg].map(program => execute(program, ['-version'], options)));
}

// Work on an isolated local MP4. No external URL, filename or shell expression
// supplied by the client is passed to either executable.
async function withClip(data, processFile) {
  const cwd = await mkdtemp(join(tmpdir(), 'loopdrop-'));
  try {
    await writeFile(join(cwd, 'clip.mp4'), data, { mode: 0o600 });
    return await processFile(cwd);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err.code === 'ENOENT') throw new AppError(503, 'tools');
    if (err.killed) throw new AppError(504, 'timeout');
    if (process.env.DEBUG_MEDIA === '1') console.error(err.stderr?.slice(-400) || err.code);
    throw new AppError(422, 'invalidMedia');
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

// GIF input is only used to rebuild existing, already published previews.
function mediaInput(format) {
  return format === 'gif' ? ['-protocol_whitelist','file','-f','gif','-ignore_loop','1',
    '-max_pixels',String(4096 * 2160),'-threads','1','-i','clip.mp4'] : input;
}

export async function probe(data, format = 'mp4') {
  return withClip(data, async cwd => {
    const { stdout } = await execute(ffprobe, [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height,avg_frame_rate,duration:format=duration', '-of', 'json', ...mediaInput(format)
    ], { ...options, cwd });
    const meta = JSON.parse(stdout);
    const video = meta.streams?.[0];
    const duration = Number(video?.duration) || Number(meta.format?.duration);
    if (!(duration > 0 && duration < 86400 && video?.width > 0 && video?.height > 0)) {
      throw new AppError(422, 'invalidMedia');
    }
    const { width, height } = video;
    const [n, d] = video.avg_frame_rate.split('/').map(Number);
    const fps = Math.min(15, Math.max(1, Math.ceil(n / d || 15)));
    const canGif = duration <= MAX_SECONDS && width * height <= 4096 * 2160 && Math.max(width, height) <= 4096;
    return { width, height, duration, fps, canGif };
  });
}

export function gifSize(meta, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(meta.width, meta.height));
  return [meta.width, meta.height].map(px => Math.max(1, Math.round(px * scale)));
}

// Full silent loops. Limit thumbnail pixels and frames per second rather than
// trimming the timeline. Use the streaming WebP encoder, not a buffered palette.
const maxPreview = 2 * 1024 * 1024;
export async function makePreview(data, meta, format = 'mp4') {
  if (meta.width * meta.height > 4096 * 2160) throw new AppError(422, 'clipLimit');
  return withClip(data, async cwd => {
    const deadline = Date.now() + 35000;
    const path = join(cwd, 'preview.webp');
    // Long videos get a smaller animation. Retry once at lower resolution
    // if a particularly noisy source exceeds the byte budget.
    const edge = meta.duration <= 20 ? 224 : meta.duration <= 60 ? 176 : 144;
    const fps = Math.max(1, Math.min(10, Math.floor(480 / meta.duration)));
    for (const [size, rate, quality] of [[edge, fps, 68], [112, Math.min(fps, 5), 48]]) {
      const [w, h] = gifSize(meta, size);
      const filter = 'setpts=PTS-STARTPTS,fps=' + rate + ':eof_action=pass,scale=' +
        w + ':' + h + ':flags=bicubic,setsar=1';
      const timeout = deadline - Date.now();
      if (timeout <= 0) throw new AppError(504,'timeout');
      await execute(ffmpeg, [
        '-v','error','-nostdin','-y','-filter_threads','1', ...mediaInput(format),
        '-map','0:v:0','-an','-map_metadata','-1','-vf',filter,
        '-c:v','libwebp','-compression_level','2','-quality',String(quality),
        '-loop','0','-fs',String(maxPreview + 1),'preview.webp'
      ], { ...options, cwd, timeout });
      if ((await stat(path)).size > maxPreview) continue;
      const bytes = await readFile(path);
      if (bytes.toString('ascii',8,12)==='WEBP' && bytes.readUInt32LE(4)+8===bytes.length) return bytes;
    }
    throw new AppError(413,'largeGif');
  });
}

// Two passes keep memory bounded even for a 30 s clip. Try a smaller
// conversion when the full animation is large. Never serve a truncated GIF.
export async function convert(data, meta, compact = false) {
  if (!meta.canGif) throw new AppError(422, 'clipLimit');
  return withClip(data, async cwd => {
    const deadline = Date.now() + 68000;
    const run = async args => {
      if (Date.now() >= deadline) throw new AppError(504, 'timeout');
      await execute(ffmpeg, [
        '-hide_banner', '-v', 'error', '-y', '-nostdin', '-filter_threads', '1',
        '-filter_complex_threads', '1', ...input, ...args
      ], { ...options, cwd, timeout: Math.max(1, deadline - Date.now()) });
    };
    const settings = compact ? [[360, 10], [270, 8]] : [[720, 15], [500, 12]];
    for (const [maxEdge, maxFps] of settings) {
      const [width, height] = gifSize(meta, maxEdge);
      const fps = Math.min(maxFps, meta.fps);
      const filter = 'trim=duration=30,setpts=PTS-STARTPTS,fps=' + fps +
        ',scale=' + width + ':' + height + ':flags=lanczos,setsar=1';
      await run(['-map', '0:v:0', '-an', '-vf', filter + ',palettegen=stats_mode=diff:max_colors=' + (compact ? '128' : '256'),
        '-frames:v', '1', '-threads', '1', '-update', '1', 'palette.png']);
      await run(['-protocol_whitelist', 'file', '-i', 'palette.png', '-filter_complex',
        '[0:v:0]' + filter + '[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle[gif]',
        '-map', '[gif]', '-an', '-loop', '0', '-fs', String(MAX_GIF + 1), 'loop.gif']);
      const path = join(cwd, 'loop.gif');
      if ((await stat(path)).size > MAX_GIF) continue;
      const bytes = await readFile(path);
      if (bytes.subarray(0, 6).toString() === 'GIF89a' && bytes.at(-1) === 0x3b) {
        return { bytes, width, height, fps };
      }
    }
    throw new AppError(413, 'largeGif');
  });
}
