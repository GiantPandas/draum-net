// One-shot texture bakery for games/rounds3d/textures/. Pure node (zlib + a hand-rolled PNG
// writer) so the pass is deterministic and committed as real image files — the engine's material
// literals take `map: 'textures/<name>.png'` with repeat/offset. All patterns are TILEABLE: noise
// grids wrap, speckles stay off the seams. Run: node scripts/make-textures.mjs
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', 'games', 'rounds3d', 'textures');

// ---- tiny PNG writer (RGB, 8-bit) ---------------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
// ---- tileable value noise ------------------------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Periodic value-noise grid of g×g cells, bilinearly sampled with wrapped edges (tileable). */
function noiseGrid(rng, g) {
  const v = new Float32Array(g * g);
  for (let i = 0; i < v.length; i++) v[i] = rng();
  return (x, y) => { // x,y in [0,1)
    const fx = x * g, fy = y * g;
    const x0 = Math.floor(fx) % g, y0 = Math.floor(fy) % g;
    const x1 = (x0 + 1) % g, y1 = (y0 + 1) % g;
    const tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty); // smoothstep
    const a = v[y0 * g + x0], b = v[y0 * g + x1], c = v[y1 * g + x0], d = v[y1 * g + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}
function fbm(noises, x, y) { // equal-weight octaves; each sampler is tileable so the sum is too
  let s = 0;
  for (const n of noises) s += n(x, y);
  return s / noises.length;
}

// ---- recipes ----------------------------------------------------------------------------------------------------------
function grass(w, h) {
  const rng = mulberry32(20261215);
  const n4 = noiseGrid(rng, 4), n8 = noiseGrid(rng, 8), n16 = noiseGrid(rng, 16), n32 = noiseGrid(rng, 32);
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const t = fbm([n4, n8, n16, n32], u, v); // 0..1 mottle
      // base #6f9e5a pushed lighter/darker by the mottle
      let r = 111 + (t - 0.5) * 46, g = 158 + (t - 0.5) * 52, b = 90 + (t - 0.5) * 34;
      // fine blade speckle from the highest octave
      const s = n32(u * 3 % 1, v * 3 % 1);
      if (s > 0.82) { r += 26; g += 30; b += 18; } // bright grass glints
      else if (s < 0.14) { r -= 20; g -= 16; b -= 12; } // shaded tufts
      const i = (y * w + x) * 3;
      px[i] = Math.max(0, Math.min(255, r));
      px[i + 1] = Math.max(0, Math.min(255, g));
      px[i + 2] = Math.max(0, Math.min(255, b));
    }
  }
  return px;
}

function rock(w, h) {
  const rng = mulberry32(777001);
  const n4 = noiseGrid(rng, 4), n8 = noiseGrid(rng, 8), n16 = noiseGrid(rng, 16), n32 = noiseGrid(rng, 32);
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const t = fbm([n4, n8, n16, n32], u, v);
      // brown-grey stone #6b5a48
      let r = 107 + (t - 0.5) * 62, g = 90 + (t - 0.5) * 54, b = 72 + (t - 0.5) * 46;
      // darker crevice veins where mid-frequency noise crosses high
      const vein = n16(u * 2 % 1, v * 2 % 1);
      if (vein > 0.78) { r -= 30; g -= 26; b -= 20; }
      const i = (y * w + x) * 3;
      px[i] = Math.max(0, Math.min(255, r));
      px[i + 1] = Math.max(0, Math.min(255, g));
      px[i + 2] = Math.max(0, Math.min(255, b));
    }
  }
  return px;
}

function stone(w, h) {
  const rng = mulberry32(424242);
  const n8 = noiseGrid(rng, 8), n16 = noiseGrid(rng, 16), n32 = noiseGrid(rng, 32);
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const t = fbm([n8, n16, n32], u, v);
      // cool light stone #9aa3b2 with faint strata bands (stylised quarry look)
      let r = 154 + (t - 0.5) * 40, g = 163 + (t - 0.5) * 40, b = 178 + (t - 0.5) * 38;
      const band = Math.sin((v * 8 + t * 1.5) * Math.PI); // periodic in v: tileable vertically
      if (band > 0.86) { r -= 16; g -= 16; b -= 14; }
      const i = (y * w + x) * 3;
      px[i] = Math.max(0, Math.min(255, r));
      px[i + 1] = Math.max(0, Math.min(255, g));
      px[i + 2] = Math.max(0, Math.min(255, b));
    }
  }
  return px;
}

// ---- bake ---------------------------------------------------------------------------------------------
import fs from 'node:fs';
fs.mkdirSync(OUT, { recursive: true });
const bake = (name, fn, size = 256) => {
  const w = size, h = size;
  const px = fn(w, h);
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(px.buffer, px.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`${name}: ${png.length} bytes`);
};
bake('grass.png', grass);
bake('rock.png', rock);
bake('stone.png', stone);