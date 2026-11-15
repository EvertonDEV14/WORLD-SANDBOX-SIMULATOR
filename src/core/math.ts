/** Small numeric helpers shared by every system. Pure functions only. */

export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Positive modulo. */
export function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** Shortest signed horizontal delta on a cylinder of circumference w. */
export function wrapDelta(dx: number, w: number): number {
  if (dx > w * 0.5) return dx - w;
  if (dx < -w * 0.5) return dx + w;
  return dx;
}

export function gauss(x: number, sigma: number): number {
  const t = x / sigma;
  return Math.exp(-t * t);
}

/** Percentile of a Float32Array via histogram (fast, approximate). q in [0,1]. */
export function percentile(data: Float32Array, q: number, bins = 4096): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(hi > lo)) return lo;
  const hist = new Uint32Array(bins);
  const scale = (bins - 1) / (hi - lo);
  for (let i = 0; i < data.length; i++) hist[((data[i] - lo) * scale) | 0]++;
  const target = q * data.length;
  let acc = 0;
  for (let b = 0; b < bins; b++) {
    acc += hist[b];
    if (acc >= target) return lo + (b + 0.5) / scale;
  }
  return hi;
}

/** Format an integer with thin thousands separators (pt-BR style). */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('pt-BR');
}
