import { hash3 } from '../core/rng';
import { PRECIP_MAX, TEMP_MIN, TEMP_RANGE } from '../world/World';

/**
 * Procedural detail textures generated once at start-up. No image assets are shipped:
 * everything the terrain shader needs is synthesised here.
 */

// ───────────── tileable gradient noise ─────────────

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function gradDot(seed: number, ix: number, iy: number, per: number, dx: number, dy: number): number {
  const hx = ((ix % per) + per) % per;
  const hy = ((iy % per) + per) % per;
  const a = (hash3(seed, hx, hy) / 4294967296) * Math.PI * 2;
  return Math.cos(a) * dx + Math.sin(a) * dy;
}

function periodicPerlin(seed: number, x: number, y: number, per: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);
  const a = gradDot(seed, ix, iy, per, fx, fy);
  const b = gradDot(seed, ix + 1, iy, per, fx - 1, fy);
  const c = gradDot(seed, ix, iy + 1, per, fx, fy - 1);
  const d = gradDot(seed, ix + 1, iy + 1, per, fx - 1, fy - 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function periodicFbm(seed: number, size: number, baseFreq: number, octaves: number, gain: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        out[y * size + x] += amp * periodicPerlin(seed + o * 101, (x / size) * freq, (y / size) * freq, freq);
      }
    }
    norm += amp;
    amp *= gain;
    freq *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm * 0.72;
  return out;
}

export const NOISE_SIZE = 256;

/**
 * RGBA tiling noise. R = fbm value, G/B = its x/y derivatives (for detail normals),
 * A = an independent fbm used for colour mottling. All channels are centred on 0.5.
 */
export function makeNoiseTexture(): Uint8Array {
  const s = NOISE_SIZE;
  const a = periodicFbm(911, s, 4, 5, 0.55);
  const b = periodicFbm(1733, s, 5, 4, 0.5);
  const out = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const xl = a[y * s + ((x + s - 1) % s)];
      const xr = a[y * s + ((x + 1) % s)];
      const yu = a[((y + s - 1) % s) * s + x];
      const yd = a[((y + 1) % s) * s + x];
      const dx = (xr - xl) * 0.5 * 9;
      const dy = (yd - yu) * 0.5 * 9;
      out[i * 4] = clampByte(128 + a[i] * 127);
      out[i * 4 + 1] = clampByte(128 + dx * 127);
      out[i * 4 + 2] = clampByte(128 + dy * 127);
      out[i * 4 + 3] = clampByte(128 + b[i] * 127);
    }
  }
  return out;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

// ───────────── tree canopy ─────────────

export const CANOPY_SIZE = 512;

interface Crown {
  x: number;
  y: number;
  r: number;
  id: number;
}

/** Poisson-disc style scatter on a torus (dart throwing with a spatial grid). */
function scatter(seed: number, size: number, minDist: number, rMin: number, rMax: number): Crown[] {
  const cell = minDist;
  const gw = Math.ceil(size / cell);
  const grid: number[][] = Array.from({ length: gw * gw }, () => []);
  const crowns: Crown[] = [];
  let state = seed >>> 0;
  const rnd = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const attempts = Math.round(((size * size) / (minDist * minDist)) * 14);
  for (let a = 0; a < attempts; a++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    let ok = true;
    for (let oy = -1; oy <= 1 && ok; oy++) {
      for (let ox = -1; ox <= 1 && ok; ox++) {
        const c = grid[((gy + oy + gw) % gw) * gw + ((gx + ox + gw) % gw)];
        for (const k of c) {
          let dx = Math.abs(crowns[k].x - x);
          let dy = Math.abs(crowns[k].y - y);
          if (dx > size / 2) dx = size - dx;
          if (dy > size / 2) dy = size - dy;
          if (dx * dx + dy * dy < minDist * minDist) {
            ok = false;
            break;
          }
        }
      }
    }
    if (!ok) continue;
    grid[(gy % gw) * gw + (gx % gw)].push(crowns.length);
    crowns.push({ x, y, r: rMin + rnd() * (rMax - rMin), id: rnd() });
  }
  return crowns;
}

/**
 * RGBA tiling canopy: R = broadleaf crown height, G = crown id (0..1, used to thin the stand),
 * B = conifer crown height, A = conifer id. One repeat spans one tile.
 */
export function makeCanopyTexture(): Uint8Array {
  const s = CANOPY_SIZE;
  const out = new Uint8Array(s * s * 4);
  // Empty ground carries id 1.0 so that filtering at a crown's rim never lets a hidden crown leak through.
  for (let i = 0; i < s * s; i++) {
    out[i * 4 + 1] = 255;
    out[i * 4 + 3] = 255;
  }
  const hBroad = new Float32Array(s * s);
  const hCon = new Float32Array(s * s);
  const paint = (crowns: Crown[], height: Float32Array, idCh: number, hCh: number, cone: boolean): void => {
    for (const c of crowns) {
      const r = Math.ceil(c.r);
      const cx = Math.floor(c.x);
      const cy = Math.floor(c.y);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const px = (cx + dx + s) % s;
          const py = (cy + dy + s) % s;
          const ddx = cx + dx + 0.5 - c.x;
          const ddy = cy + dy + 0.5 - c.y;
          // Slightly lumpy outline so crowns are not perfect discs.
          const ang = Math.atan2(ddy, ddx);
          const lump = 1 + 0.12 * Math.sin(ang * 3 + c.id * 40) + 0.08 * Math.sin(ang * 5 + c.id * 90);
          const d = Math.hypot(ddx, ddy) / (c.r * lump);
          if (d >= 1) continue;
          const z = cone ? Math.pow(1 - d, 0.8) : Math.sqrt(1 - d * d);
          const hgt = z * (0.7 + 0.3 * c.id);
          const i = py * s + px;
          if (hgt > height[i]) {
            height[i] = hgt;
            out[i * 4 + hCh] = clampByte(hgt * 255);
            out[i * 4 + idCh] = clampByte(c.id * 255);
          }
        }
      }
    }
  };
  paint(scatter(77, s, 25, 13, 19.5), hBroad, 1, 0, false);
  paint(scatter(199, s, 15, 7, 11), hCon, 3, 2, true);
  return out;
}

// ───────────── ground colour lookup ─────────────

export const LUT_SIZE = 64;

interface Anchor {
  t: number;
  p: number;
  c: [number, number, number];
}

/**
 * Bare-ground / herb-layer colours by climate (annual mean °C, mm of rain), sampled from the
 * muted palette of satellite imagery. Trees are layered on top by the shader.
 */
const GROUND: Anchor[] = [
  { t: -22, p: 150, c: [158, 156, 150] },
  { t: -12, p: 250, c: [138, 134, 118] },
  { t: -7, p: 450, c: [122, 122, 98] },
  { t: -2, p: 550, c: [104, 110, 82] },
  { t: 3, p: 650, c: [86, 100, 66] },
  { t: 4, p: 250, c: [150, 144, 112] },
  { t: 7, p: 120, c: [172, 160, 136] },
  { t: 9, p: 450, c: [128, 130, 84] },
  { t: 9, p: 850, c: [88, 114, 62] },
  { t: 10, p: 1600, c: [70, 104, 56] },
  { t: 15, p: 320, c: [164, 152, 108] },
  { t: 15, p: 600, c: [130, 132, 80] },
  { t: 16, p: 1100, c: [84, 114, 60] },
  { t: 18, p: 1700, c: [66, 104, 54] },
  { t: 20, p: 140, c: [204, 178, 134] },
  { t: 22, p: 30, c: [218, 192, 148] },
  { t: 27, p: 60, c: [214, 178, 128] },
  { t: 25, p: 300, c: [186, 158, 108] },
  { t: 25, p: 650, c: [156, 148, 86] },
  { t: 25, p: 1100, c: [118, 132, 68] },
  { t: 26, p: 1700, c: [78, 108, 54] },
  { t: 26, p: 2800, c: [56, 90, 46] },
  { t: 31, p: 500, c: [176, 152, 100] },
];

export function makeGroundLut(): Uint8Array {
  const s = LUT_SIZE;
  const out = new Uint8Array(s * s * 4);
  for (let py = 0; py < s; py++) {
    const pv = (py + 0.5) / s;
    const p = pv * pv * PRECIP_MAX;
    for (let tx = 0; tx < s; tx++) {
      const t = ((tx + 0.5) / s) * TEMP_RANGE + TEMP_MIN;
      let r = 0;
      let g = 0;
      let b = 0;
      let wsum = 0;
      for (const a of GROUND) {
        const dt = (t - a.t) / 5.5;
        const dp = (Math.sqrt(p) - Math.sqrt(a.p)) / 6.5;
        const w = Math.exp(-(dt * dt + dp * dp) * 1.4) + 1e-6;
        r += a.c[0] * w;
        g += a.c[1] * w;
        b += a.c[2] * w;
        wsum += w;
      }
      const i = (py * s + tx) * 4;
      out[i] = clampByte(r / wsum);
      out[i + 1] = clampByte(g / wsum);
      out[i + 2] = clampByte(b / wsum);
      out[i + 3] = 255;
    }
  }
  return out;
}
