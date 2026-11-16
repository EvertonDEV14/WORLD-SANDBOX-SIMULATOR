import { clamp, clamp01, gauss, mod, smoothstep } from '../../core/math';
import type { CylNoise } from '../../core/noise';
import { CLIMATE_H, CLIMATE_W, encAmp, encPrecip, encSeason, encTemp, type WorldBuffers } from '../World';

/**
 * Climate normals from a small atmospheric model on a 256×128 grid.
 *
 * Temperature: latitude + continentality + altitude (lapse rate).
 * Rainfall: moisture is evaporated from the oceans, carried by the prevailing winds (trade winds,
 * westerlies, summer monsoon inflow) and rained out by convection, fronts and — crucially — by
 * mountains. Air that has crossed a range arrives dry, so rain shadows and continental interiors
 * emerge on their own instead of being painted by noise. Four seasons are solved to a steady state,
 * which also yields the rainfall seasonality that separates savanna, monsoon forest and
 * mediterranean climates.
 */

const CW = CLIMATE_W;
const CH = CLIMATE_H;
const CC = CW * CH;

function boxBlur(src: Float32Array, radius: number, passes: number): Float32Array {
  let a: Float32Array = new Float32Array(src);
  let b: Float32Array = new Float32Array(CC);
  const inv = 1 / (2 * radius + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < CH; y++) {
      for (let x = 0; x < CW; x++) {
        let s = 0;
        for (let k = -radius; k <= radius; k++) s += a[y * CW + mod(x + k, CW)];
        b[y * CW + x] = s * inv;
      }
    }
    for (let y = 0; y < CH; y++) {
      for (let x = 0; x < CW; x++) {
        let s = 0;
        for (let k = -radius; k <= radius; k++) s += b[clamp(y + k, 0, CH - 1) * CW + x];
        a[y * CW + x] = s * inv;
      }
    }
  }
  void b;
  return a;
}

function bilinear(f: Float32Array, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const xa = mod(x0, CW);
  const xb = mod(x0 + 1, CW);
  const ya = clamp(y0, 0, CH - 1);
  const yb = clamp(y0 + 1, 0, CH - 1);
  const a = f[ya * CW + xa] * (1 - tx) + f[ya * CW + xb] * tx;
  const b = f[yb * CW + xa] * (1 - tx) + f[yb * CW + xb] * tx;
  return a * (1 - ty) + b * ty;
}

export function latitudeOfCell(cy: number): number {
  return 90 - ((cy + 0.5) / CH) * 180;
}

/** Fills seaTemp, seaAmp, precipC and seasonC from the elevation layer. */
export function computeClimateNormals(b: WorldBuffers, progress: (f: number) => void): void {
  const w = b.params.width;
  const h = w >> 1;
  const cell = w / CW;
  const elev = b.elevation;

  // ── coarse geography ──
  const landFrac = new Float32Array(CC);
  const elevKm = new Float32Array(CC);
  for (let cy = 0; cy < CH; cy++) {
    for (let cx = 0; cx < CW; cx++) {
      let land = 0;
      let sum = 0;
      let cnt = 0;
      for (let yy = 0; yy < cell; yy++) {
        const row = (cy * cell + yy) * w;
        for (let xx = 0; xx < cell; xx++) {
          const e = elev[row + cx * cell + xx];
          cnt++;
          if (e >= 0) {
            land++;
            sum += e;
          }
        }
      }
      landFrac[cy * CW + cx] = land / cnt;
      elevKm[cy * CW + cx] = sum / cnt / 1000;
    }
  }
  const landWide = boxBlur(landFrac, 9, 2);
  const landMid = boxBlur(landFrac, 4, 2);
  const elevS = boxBlur(elevKm, 1, 1);
  const dEx = new Float32Array(CC);
  const dEy = new Float32Array(CC);
  const dLx = new Float32Array(CC);
  const dLy = new Float32Array(CC);
  for (let cy = 0; cy < CH; cy++) {
    const ya = Math.max(0, cy - 1);
    const yb = Math.min(CH - 1, cy + 1);
    for (let cx = 0; cx < CW; cx++) {
      const xa = mod(cx - 1, CW);
      const xb = mod(cx + 1, CW);
      const i = cy * CW + cx;
      dEx[i] = (elevS[cy * CW + xb] - elevS[cy * CW + xa]) * 0.5;
      dEy[i] = (elevS[yb * CW + cx] - elevS[ya * CW + cx]) * 0.5;
      dLx[i] = (landMid[cy * CW + xb] - landMid[cy * CW + xa]) * 0.5;
      dLy[i] = (landMid[yb * CW + cx] - landMid[ya * CW + cx]) * 0.5;
    }
  }

  // ── temperature normals at sea level ──
  const bias = b.params.temperatureBias;
  for (let cy = 0; cy < CH; cy++) {
    const lat = latitudeOfCell(cy);
    const latR = (lat * Math.PI) / 180;
    const sl = Math.abs(Math.sin(latR));
    const u0 = -Math.cos(3 * latR);
    const shift = Math.sign(u0) * Math.round(9 * Math.abs(u0));
    for (let cx = 0; cx < CW; cx++) {
      const i = cy * CW + cx;
      // Air arriving from the ocean keeps a coast maritime; arriving from the interior, continental.
      const cEff = clamp01((landWide[i] * 0.5 + landWide[cy * CW + mod(cx - shift, CW)] * 0.5) * 1.3);
      b.seaTemp[i] = 28 - 40 * sl * sl * sl - 8 * cEff * sl * sl + bias;
      b.seaAmp[i] = Math.max(0.5, (2.2 + 24 * Math.pow(cEff, 0.85)) * Math.pow(sl, 0.75));
    }
  }

  // ── moisture transport, four seasons ──
  const q = new Float32Array(CC);
  const q2 = new Float32Array(CC);
  const soil = new Float32Array(CC);
  const seasonP = [new Float32Array(CC), new Float32Array(CC), new Float32Array(CC), new Float32Array(CC)];
  const yearFracs = [0.04, 0.29, 0.54, 0.79];
  const uRow = new Float32Array(CH);
  const vRow = new Float32Array(CH);
  const bandRow = new Float32Array(CH);
  const monsoonW = new Float32Array(CH);
  const windU = new Float32Array(CC);
  const windV = new Float32Array(CC);
  const qsatC = new Float32Array(CC);
  const rateC = new Float32Array(CC);
  for (let i = 0; i < CC; i++) q[i] = 4;

  for (let s = 0; s < 4; s++) {
    const northWarm = Math.cos((yearFracs[s] - 0.538) * Math.PI * 2);
    const itcz = 9 * northWarm;
    for (let cy = 0; cy < CH; cy++) {
      const lat = latitudeOfCell(cy);
      const lp = lat - itcz * Math.cos((lat * Math.PI) / 180);
      const t = (3 * lp * Math.PI) / 180;
      const ct = Math.cos(t);
      uRow[cy] = -ct * 1.5;
      // Positive v = southward (increasing row).
      vRow[cy] = Math.sign(lp) * 0.42 * ct;
      const alp = Math.abs(lp);
      const band = 0.07 + 1.15 * gauss(lp, 9.5) + 0.42 * gauss(alp - 50, 14);
      bandRow[cy] = band * (1 - 0.86 * gauss(alp - 25, 9));
      monsoonW[cy] = gauss(Math.abs(lat) - 20, 17);
    }
    // Season-constant per-cell terms: wind, saturation humidity, convection.
    for (let cy = 0; cy < CH; cy++) {
      const warm = cy < CH / 2 ? northWarm : -northWarm;
      const mw = monsoonW[cy] * warm * 7.5;
      for (let cx = 0; cx < CW; cx++) {
        const i = cy * CW + cx;
        let uc = uRow[cy] + dLx[i] * mw;
        let vc = vRow[cy] + dLy[i] * mw;
        const sp = Math.hypot(uc, vc);
        if (sp > 2.2) {
          uc *= 2.2 / sp;
          vc *= 2.2 / sp;
        }
        windU[i] = uc;
        windV[i] = vc;
        const T = b.seaTemp[i] + b.seaAmp[i] * warm - 6.5 * elevS[i];
        qsatC[i] = 5 * Math.exp(0.062 * T);
        const up = uc * dEx[i] + vc * dEy[i];
        const oro = up > 0 ? up * 2.2 : 0;
        const lee = up < 0 ? -up * 3 : 0;
        const landConv = landFrac[i] > 0.5 && warm > 0 ? 0.3 * warm * smoothstep(16, 24, T) : 0;
        rateC[i] = (0.045 * (bandRow[cy] + landConv) + 0.1 * oro) / (1 + lee);
      }
    }
    const iters = s === 0 ? 170 : 95;
    const accumFrom = iters - 40;
    const P = seasonP[s];
    for (let it = 0; it < iters; it++) {
      for (let cy = 0; cy < CH; cy++) {
        const row = cy * CW;
        for (let cx = 0; cx < CW; cx++) {
          const i = row + cx;
          // Semi-Lagrangian advection: where did this air come from?
          const sx = cx - windU[i];
          const sy = cy - windV[i];
          const x0 = Math.floor(sx);
          const y0 = Math.floor(sy);
          const tx = sx - x0;
          const ty = sy - y0;
          const xa = x0 < 0 ? x0 + CW : x0 >= CW ? x0 - CW : x0;
          const xb = xa + 1 >= CW ? 0 : xa + 1;
          const ya = y0 < 0 ? 0 : y0 >= CH ? CH - 1 : y0;
          const yb = y0 + 1 < 0 ? 0 : y0 + 1 >= CH ? CH - 1 : y0 + 1;
          const qa = q[ya * CW + xa] * (1 - tx) + q[ya * CW + xb] * tx;
          const qb = q[yb * CW + xa] * (1 - tx) + q[yb * CW + xb] * tx;
          let qv = qa * (1 - ty) + qb * ty;
          const qsat = qsatC[i];
          if (landFrac[i] < 0.5) {
            if (qv < qsat) qv += 0.085 * (qsat - qv);
          } else if (qv < qsat) {
            const et = Math.min(soil[i] * 0.15, 0.05 * (qsat - qv));
            qv += et;
            soil[i] -= et;
          }
          let rh = qv / qsat;
          if (rh > 1.3) rh = 1.3;
          let rate = rateC[i] * rh * Math.sqrt(rh);
          if (rate > 0.7) rate = 0.7;
          let rain = qv * rate;
          qv -= rain;
          if (qv > qsat) {
            const ex = (qv - qsat) * 0.6;
            rain += ex;
            qv -= ex;
          }
          if (landFrac[i] >= 0.5) {
            const sl = soil[i] + rain;
            soil[i] = sl > 6 ? 6 : sl;
          }
          if (it >= accumFrom) P[i] += rain;
          q2[i] = qv;
        }
      }
      q.set(q2);
    }
    progress((s + 1) / 4);
  }

  // ── annual totals, seasonality, normalisation to mm ──
  const total = new Float32Array(CC);
  let landSum = 0;
  let landW = 0;
  for (let i = 0; i < CC; i++) {
    total[i] = seasonP[0][i] + seasonP[1][i] + seasonP[2][i] + seasonP[3][i];
    landSum += total[i] * landFrac[i];
    landW += landFrac[i];
  }
  const smooth = boxBlur(total, 1, 1);
  const scale = landW > 0 && landSum > 0 ? (780 * b.params.humidity) / (landSum / landW) : 1;
  for (let cy = 0; cy < CH; cy++) {
    const north = cy < CH / 2;
    for (let cx = 0; cx < CW; cx++) {
      const i = cy * CW + cx;
      b.precipC[i] = clamp(smooth[i] * scale, 12, 4800);
      const summer = north ? seasonP[2][i] : seasonP[0][i];
      const winter = north ? seasonP[0][i] : seasonP[2][i];
      b.seasonC[i] = clamp((summer - winter) / (summer + winter + 1e-6), -1, 1);
    }
  }
  const seasonS = boxBlur(b.seasonC, 1, 1);
  b.seasonC.set(seasonS);
}

function bspline(f: Float32Array, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  let sum = 0;
  for (let j = -1; j <= 2; j++) {
    const wy = bw(j, ty);
    const yy = clamp(y0 + j, 0, CH - 1) * CW;
    for (let i = -1; i <= 2; i++) {
      sum += f[yy + mod(x0 + i, CW)] * bw(i, tx) * wy;
    }
  }
  return sum;
}

/** Cubic B-spline weight of tap k ∈ {-1,0,1,2} at fraction t. */
function bw(k: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  if (k === -1) return (1 - 3 * t + 3 * t2 - t3) / 6;
  if (k === 0) return (4 - 6 * t2 + 3 * t3) / 6;
  if (k === 1) return (1 + 3 * t + 3 * t2 - 3 * t3) / 6;
  return t3 / 6;
}

/** Smooth (bicubic B-spline) sample of a coarse climate field at tile coordinates. */
export function sampleClimate(field: Float32Array, x: number, y: number, cell: number): number {
  return bspline(field, (x + 0.5) / cell - 0.5, (y + 0.5) / cell - 0.5);
}

/** Writes the per-tile climate bytes for a rectangle (inclusive) from coarse normals + elevation. */
export function downscaleClimate(b: WorldBuffers, noise: CylNoise, x0: number, y0: number, x1: number, y1: number): void {
  const w = b.params.width;
  const h = w >> 1;
  const cell = w / CW;
  y0 = clamp(y0, 0, h - 1);
  y1 = clamp(y1, 0, h - 1);
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const x = mod(xx, w);
      const i = y * w + x;
      const e = Math.max(0, b.elevation[i]);
      const t = sampleClimate(b.seaTemp, x, y, cell) - 0.0065 * e;
      const amp = sampleClimate(b.seaAmp, x, y, cell) * (1 - 0.07 * Math.min(3, e / 1000));
      // Local variability (soils, exposure, small relief) breaks up the smooth large-scale pattern.
      const local = Math.max(0.35, 1 + 0.42 * noise.fbm(x, y, 1 / 44, 4, 0.55));
      const p = sampleClimate(b.precipC, x, y, cell) * local;
      b.climate[i * 4] = encTemp(t);
      b.climate[i * 4 + 1] = encPrecip(p);
      b.climate[i * 4 + 2] = encAmp(amp);
      b.climate[i * 4 + 3] = encSeason(sampleClimate(b.seasonC, x, y, cell));
    }
  }
}

/** Annual runoff (mm) from precipitation and temperature (Schreiber's formula). */
export function runoffMm(precip: number, tMean: number): number {
  const pet = Math.max(40, 58 * Math.max(0, tMean));
  return precip * Math.exp(-pet / Math.max(1, precip));
}
