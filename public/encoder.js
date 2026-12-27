// A browser-only GIF89a encoder for the network fallback and static edition.
// Build one palette from a sample of the entire clip to avoid color flicker.
const bin = (r,g,b) => ((r & 248) << 7) | ((g & 248) << 2) | (b >> 3);
const limit = x => Math.max(0, Math.min(255, x));

export class Palette {
  constructor() {
    this.bins = new Map();
  }
  sample(rgba) {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i], g = rgba[i+1], b = rgba[i+2];
      const key = bin(r,g,b);
      let item = this.bins.get(key);
      if (!item) this.bins.set(key, item = [0, 0, 0, 0]);
      item[0] += r; item[1] += g; item[2] += b; item[3]++;
    }
  }
  build(colors = 256) {
    function box(points) {
      const lo = [255,255,255], hi = [0,0,0];
      let pop = 0;
      for (const p of points) {
        pop += p[3];
        for (let c = 0; c < 3; c++) {
          lo[c] = Math.min(lo[c], p[c]);
          hi[c] = Math.max(hi[c], p[c]);
        }
      }
      const ranges = hi.map((v,i) => (v - lo[i]) * [1,1.25,.85][i]);
      const span = Math.max(...ranges);
      return { points, pop, axis: ranges.indexOf(span), score: span * Math.pow(pop, .4) };
    }
    const points = [...this.bins.values()].map(([r,g,b,n]) => [r/n,g/n,b/n,n]);
    if (!points.length) throw Error('invalidMedia');
    const boxes = [box(points)];
    while (boxes.length < colors) {
      let winner = 0;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[winner].score) winner = i;
      const group = boxes[winner];
      if (group.points.length < 2) break;
      const { axis, points, pop } = group;
      points.sort((a,b) => a[axis] - b[axis]);
      let half = 0, cut = 0;
      while (cut < points.length - 1 && half < pop/2) half += points[cut++][3];
      boxes[winner] = box(points.slice(0,cut));
      boxes.push(box(points.slice(cut)));
    }
    const palette = new Uint8Array(768);
    boxes.forEach(({points,pop}, i) => {
      for (let c = 0; c < 3; c++) {
        palette[i*3+c] = Math.round(points.reduce((sum,p) => sum + p[c]*p[3],0) / pop);
      }
    });
    const mapping = new Uint8Array(32768);
    for (let k = 0; k < mapping.length; k++) {
      const r = ((k >> 10) * 8) + 4, g = ((k >> 5 & 31) * 8) + 4, b = ((k & 31) * 8) + 4;
      let min = Infinity;
      for (let i = 0; i < boxes.length; i++) {
        const x = palette[i*3]-r, y = palette[i*3+1]-g, z = palette[i*3+2]-b;
        const dist = 3*x*x + 4*y*y + 2*z*z;
        if (dist < min) { min = dist; mapping[k] = i; }
      }
    }
    return { palette, mapping };
  }
}

// GIF packs LZW codes least-significant bit first, in sub-blocks of <= 255 bytes.
function compress(indexes) {
  const out = new Uint8Array(indexes.length * 2 + 4096);
  const keys = new Int32Array(8192);
  const codes = new Uint16Array(8192);
  let len = 0, bits = 9, next = 258, pending = 0, nbits = 0;
  function emit(code) {
    pending |= code << nbits;
    nbits += bits;
    while (nbits >= 8) {
      out[len++] = pending & 255;
      pending >>>= 8;
      nbits -= 8;
    }
    if (next === (1 << bits) && bits < 12) bits++;
  }
  keys.fill(-1);
  emit(256);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const last = indexes[i];
    const key = (prefix << 8) | last;
    let slot = ((prefix * 257) ^ (last * 4051)) & 8191;
    while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) & 8191;
    if (keys[slot] === key) { prefix = codes[slot]; continue; }
    emit(prefix);
    if (next < 4096) {
      keys[slot] = key;
      codes[slot] = next++;
    } else {
      emit(256);
      keys.fill(-1);
      bits = 9; next = 258;
    }
    prefix = last;
  }
  emit(prefix); emit(257);
  if (nbits) out[len++] = pending & 255;
  const packets = new Uint8Array(len + Math.ceil(len/255) + 2);
  let pos = 0;
  packets[pos++] = 8;
  for (let i = 0; i < len; i += 255) {
    const amount = Math.min(255, len - i);
    packets[pos++] = amount;
    packets.set(out.subarray(i, i + amount), pos);
    pos += amount;
  }
  return packets;
}

const le = n => [n & 255, n >>> 8 & 255];
const dither = [-4,0,-3,1, 2,-2,3,-1, -3,1,-4,0, 3,-1,2,-2];

export class GifWriter {
  constructor(width, height, colors) {
    this.width = width; this.height = height;
    this.mapping = colors.mapping;
    this.parts = [
      'GIF89a', new Uint8Array([...le(width), ...le(height), 247,0,0]), colors.palette,
      new Uint8Array([33,255,11]), 'NETSCAPE2.0', new Uint8Array([3,1,0,0,0])
    ];
    this.size = 800;
  }
  add(rgba, delay) {
    const {width:w, height:h, previous, mapping} = this;
    const pixels = new Uint8Array(w*h);
    let left = w, top = h, right = -1, bottom = -1;
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        const shift = dither[(y & 3)*4 + (x & 3)];
        const k = bin(limit(rgba[4*p]+shift), limit(rgba[4*p+1]+shift), limit(rgba[4*p+2]+shift));
        pixels[p] = mapping[k];
        if (!previous || previous[p] !== pixels[p]) {
          left = Math.min(left,x); right = Math.max(right,x);
          top = Math.min(top,y); bottom = y;
        }
      }
    }
    this.previous = pixels;
    if (right === -1) left = right = top = bottom = 0;
    const dw = right-left+1, dh = bottom-top+1;
    let indexes = pixels;
    if (dw !== w || dh !== h) {
      indexes = new Uint8Array(dw*dh);
      for (let row = 0; row < dh; row++) {
        const start = (row + top)*w + left;
        indexes.set(pixels.subarray(start,start+dw),row*dw);
      }
    }
    const data = compress(indexes);
    const header = new Uint8Array([
      33,249,4,4,...le(Math.max(2,delay)),0,0,
      44,...le(left),...le(top),...le(dw),...le(dh),0
    ]);
    this.size += header.length + data.length;
    if (this.size >= 24 * 1024 * 1024) throw Error('largeGif');
    this.parts.push(header, data);
  }
  finish() {
    return new Blob([...this.parts, new Uint8Array([59])], { type: 'image/gif' });
  }
}
