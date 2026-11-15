import { Rng } from './rng';
import { TAU } from './math';

/**
 * Seeded simplex noise (2D and 3D), after Stefan Gustavson's reference implementation.
 * Output range is roughly [-1, 1].
 */
const G3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0,
  -1, -1,
]);

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3c = 1 / 6;

export class Simplex {
  private perm = new Uint8Array(512);
  private pm12 = new Uint8Array(512);

  constructor(seed: number) {
    const rng = new Rng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = rng.int(i + 1);
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      this.pm12[i] = this.perm[i] % 12;
    }
  }

  noise2(xin: number, yin: number): number {
    const perm = this.perm;
    const pm12 = this.pm12;
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const g = pm12[ii + perm[jj]] * 3;
      t0 *= t0;
      n += t0 * t0 * (G3[g] * x0 + G3[g + 1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const g = pm12[ii + i1 + perm[jj + j1]] * 3;
      t1 *= t1;
      n += t1 * t1 * (G3[g] * x1 + G3[g + 1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const g = pm12[ii + 1 + perm[jj + 1]] * 3;
      t2 *= t2;
      n += t2 * t2 * (G3[g] * x2 + G3[g + 1] * y2);
    }
    return 70 * n;
  }

  noise3(xin: number, yin: number, zin: number): number {
    const perm = this.perm;
    const pm12 = this.pm12;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3c;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const z0 = zin - (k - t);
    let i1: number, j1: number, k1: number, i2: number, j2: number, k2: number;
    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
      } else if (x0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
      } else {
        i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
      }
    } else if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    }
    const x1 = x0 - i1 + G3c;
    const y1 = y0 - j1 + G3c;
    const z1 = z0 - k1 + G3c;
    const x2 = x0 - i2 + 2 * G3c;
    const y2 = y0 - j2 + 2 * G3c;
    const z2 = z0 - k2 + 2 * G3c;
    const x3 = x0 - 1 + 3 * G3c;
    const y3 = y0 - 1 + 3 * G3c;
    const z3 = z0 - 1 + 3 * G3c;
    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;
    let n = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) {
      const g = pm12[ii + perm[jj + perm[kk]]] * 3;
      t0 *= t0;
      n += t0 * t0 * (G3[g] * x0 + G3[g + 1] * y0 + G3[g + 2] * z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) {
      const g = pm12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3;
      t1 *= t1;
      n += t1 * t1 * (G3[g] * x1 + G3[g + 1] * y1 + G3[g + 2] * z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) {
      const g = pm12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3;
      t2 *= t2;
      n += t2 * t2 * (G3[g] * x2 + G3[g + 1] * y2 + G3[g + 2] * z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) {
      const g = pm12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3;
      t3 *= t3;
      n += t3 * t3 * (G3[g] * x3 + G3[g + 1] * y3 + G3[g + 2] * z3);
    }
    return 32 * n;
  }
}

/**
 * Noise sampled on a cylinder so that it wraps seamlessly east–west.
 *
 * World x ∈ [0, w) is mapped to an angle; `freq` is expressed in cycles per tile, so the cylinder
 * radius is chosen such that one trip around equals w·freq noise units.
 */
export class CylNoise {
  private readonly cosX: Float32Array;
  private readonly sinX: Float32Array;
  readonly simplex: Simplex;

  constructor(seed: number, private readonly w: number) {
    this.simplex = new Simplex(seed);
    this.cosX = new Float32Array(w);
    this.sinX = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      const a = (x / w) * TAU;
      this.cosX[x] = Math.cos(a);
      this.sinX[x] = Math.sin(a);
    }
  }

  /** Single octave at integer or fractional x. */
  sample(x: number, y: number, freq: number, zOff = 0): number {
    const r = (this.w * freq) / TAU;
    const xi = x | 0;
    if (xi === x && xi >= 0 && xi < this.w) {
      return this.simplex.noise3(this.cosX[xi] * r, this.sinX[xi] * r, y * freq + zOff);
    }
    const a = (x / this.w) * TAU;
    return this.simplex.noise3(Math.cos(a) * r, Math.sin(a) * r, y * freq + zOff);
  }

  /** Fractal Brownian motion; result normalised to roughly [-1, 1]. */
  fbm(x: number, y: number, freq: number, octaves: number, gain = 0.5, lacunarity = 2): number {
    let amp = 1;
    let f = freq;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.sample(x, y, f, o * 31.7);
      norm += amp;
      amp *= gain;
      f *= lacunarity;
    }
    return sum / norm;
  }

  /** Ridged multifractal in [0, 1]: sharp crests where the underlying noise crosses zero. */
  ridged(x: number, y: number, freq: number, octaves: number, gain = 0.5, lacunarity = 2): number {
    let amp = 1;
    let f = freq;
    let sum = 0;
    let norm = 0;
    let weight = 1;
    for (let o = 0; o < octaves; o++) {
      let v = 1 - Math.abs(this.sample(x, y, f, o * 19.3));
      v *= v;
      v *= weight;
      weight = v > 1 ? 1 : v < 0 ? 0 : v;
      sum += amp * v;
      norm += amp;
      amp *= gain;
      f *= lacunarity;
    }
    return sum / norm;
  }
}
