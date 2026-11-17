/** The application icon (a small planet), drawn by code as PNG. */
import { deflateSync } from 'node:zlib';

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c >>> 0;
}
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'ascii');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
export function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const hash = (x, y) => {
    let h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
    h ^= h >>> 13;
    return ((Math.imul(h, 1274126177) >>> 0) % 1000) / 1000;
  };
  const noise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const s = (t) => t * t * (3 - 2 * t);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * s(fx) + (c - a) * s(fy) + (a - b - c + d) * s(fx) * s(fy);
  };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const r = Math.hypot(u, v);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      if (r > 0.94) {
        raw[o + 3] = 0;
        continue;
      }
      const z = Math.sqrt(Math.max(0, 1 - (r / 0.94) ** 2));
      const lx = u / 0.94, ly = v / 0.94;
      // Continents from noise on the sphere.
      const nx = lx / (z + 0.6) * 3.2 + 7, ny = ly / (z + 0.6) * 3.2 + 3;
      const n = noise(nx, ny) * 0.6 + noise(nx * 2.1, ny * 2.1) * 0.3 + noise(nx * 4.3, ny * 4.3) * 0.1;
      const land = n > 0.52;
      let col = land ? (Math.abs(ly) > 0.78 ? [236, 240, 244] : n > 0.66 ? [150, 128, 92] : [74, 132, 70]) : [32, 94, 156];
      const light = Math.max(0.18, 0.35 + 0.75 * (-0.45 * lx - 0.55 * ly + 0.7 * z));
      col = col.map((c) => Math.min(255, c * light));
      // Atmosphere rim.
      const rim = Math.pow(1 - z, 3);
      col = col.map((c, k) => c + ([120, 180, 255][k] - c) * rim * 0.6);
      const edge = Math.min(1, (0.94 - r) * size * 0.5);
      raw[o] = col[0];
      raw[o + 1] = col[1];
      raw[o + 2] = col[2];
      raw[o + 3] = Math.round(255 * edge);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

