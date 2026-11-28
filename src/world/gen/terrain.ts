import { CoarseField } from '../../core/field';
import { clamp, clamp01, gauss, lerp, percentile, smoothstep, wrapDelta } from '../../core/math';
import { CylNoise } from '../../core/noise';
import { Rng } from '../../core/rng';
import type { WorldParams } from '../World';

/**
 * Stage 1 of world generation: tectonic plates → raw elevation.
 *
 * Mountains are not noise blobs. A set of plates (continental / oceanic) drifts over the cylinder;
 * what happens along each boundary depends on the relative motion:
 *   convergent continent–continent → wide collision range (Himalaya)
 *   convergent ocean–continent     → coastal cordillera + offshore trench + volcanic arc (Andes)
 *   convergent ocean–ocean         → island arc + trench (Japan, Aleutians)
 *   divergent ocean–ocean          → mid-ocean ridge
 *   divergent continent–continent  → rift valley (East Africa)
 * The same fields later drive seismic hazard, volcano placement and ore geology.
 */

interface Plate {
  x: number;
  y: number;
  continental: boolean;
  vx: number;
  vy: number;
  weight: number;
}

export interface TerrainFields {
  elevation: Float32Array;
  /** Orogenic (mountain-building) intensity 0..1. */
  orogeny: CoarseField;
  /** Volcanic potential 0..1. */
  volcanism: CoarseField;
  /** Seismic activity 0..1. */
  seismic: CoarseField;
  /** Stable continental interior 0..1 (old shields). */
  craton: CoarseField;
}

const STEP = 4;

export function buildTerrain(p: WorldParams, progress: (f: number) => void): TerrainFields {
  const w = p.width;
  const h = w >> 1;
  const n = w * h;
  const rng = new Rng(p.seed ^ 0x51ab3c);
  const u = Math.sqrt(w / 2048); // feature widths grow slowly with planet size

  // ── plates ──
  const nCont = clamp(Math.round(p.continents), 1, 14);
  const nTotal = clamp(Math.round(nCont * 2.1 + 6), 8, 36);
  const land = 1 - p.oceanFraction;
  const contShare = clamp(land * 1.32 + 0.05, 0.1, 0.9);
  const plates: Plate[] = [];
  const place = (continental: boolean, candidates: number): void => {
    let best = { x: 0, y: 0, score: -1 };
    for (let c = 0; c < candidates; c++) {
      const x = rng.float() * w;
      const y = continental ? rng.range(0.2, 0.8) * h : rng.range(0.05, 0.95) * h;
      let dmin = Infinity;
      for (const q of plates) {
        const dx = wrapDelta(x - q.x, w);
        const dy = y - q.y;
        dmin = Math.min(dmin, Math.sqrt(dx * dx + dy * dy));
      }
      if (dmin > best.score) best = { x, y, score: dmin };
    }
    const ang = rng.float() * Math.PI * 2;
    const speed = rng.range(0.45, 1);
    const base = continental ? Math.sqrt(contShare / nCont) : Math.sqrt((1 - contShare) / (nTotal - nCont));
    plates.push({
      x: best.x,
      y: best.y,
      continental,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
      weight: base * rng.range(0.72, 1.3),
    });
  };
  for (let i = 0; i < nCont; i++) place(true, 5);
  for (let i = nCont; i < nTotal; i++) place(false, 14);

  // ── low-frequency helper noises (coarse grids) ──
  const nWarpA = new CylNoise(p.seed + 11, w);
  const nWarpB = new CylNoise(p.seed + 12, w);
  const nCont1 = new CylNoise(p.seed + 13, w);
  const nMod = new CylNoise(p.seed + 14, w);
  const nDetail = new CylNoise(p.seed + 15, w);
  const nRidge = new CylNoise(p.seed + 16, w);
  const nOld = new CylNoise(p.seed + 17, w);

  const warpAmp = w * 0.06;
  const warpAmp2 = w * 0.022;
  const fW = 1 / (w * 0.3);
  const fW2 = 1 / (w * 0.075);

  const contF = new CoarseField(w, h, STEP);
  const uplF = new CoarseField(w, h, STEP);
  const depF = new CoarseField(w, h, STEP);
  const ridgeF = new CoarseField(w, h, STEP);
  const oroF = new CoarseField(w, h, STEP);
  const volcF = new CoarseField(w, h, STEP);
  const seisF = new CoarseField(w, h, STEP);
  const cratF = new CoarseField(w, h, STEP);
  const landBoost = new CoarseField(w, h, STEP);

  const wBlend = w * 0.035;
  const cw = contF.cw;
  const ch = contF.ch;
  for (let cy = 0; cy < ch; cy++) {
    const y = Math.min(h - 1, cy * STEP);
    for (let cx = 0; cx < cw; cx++) {
      const x = cx * STEP;
      const wx = x + warpAmp * nWarpA.fbm(x, y, fW, 3) + warpAmp2 * nWarpA.fbm(x + 500, y, fW2, 3);
      const wy = y + warpAmp * nWarpB.fbm(x, y, fW, 3) + warpAmp2 * nWarpB.fbm(x + 500, y, fW2, 3);
      let d1 = Infinity;
      let d2 = Infinity;
      let k1 = 0;
      let k2 = 0;
      for (let k = 0; k < plates.length; k++) {
        const q = plates[k];
        const dx = wrapDelta(wx - q.x, w);
        const dy = wy - q.y;
        const d = Math.sqrt(dx * dx + dy * dy) / q.weight;
        if (d < d1) {
          d2 = d1;
          k2 = k1;
          d1 = d;
          k1 = k;
        } else if (d < d2) {
          d2 = d;
          k2 = k;
        }
      }
      const a = plates[k1];
      const b2 = plates[k2];
      const meanW = (a.weight + b2.weight) * 0.5;
      const bd = (d2 - d1) * meanW; // tiles from the boundary
      // Boundary normal (from this plate towards the neighbour) and relative motion.
      let nx = wrapDelta(b2.x - a.x, w);
      let ny = b2.y - a.y;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      const rvx = a.vx - b2.vx;
      const rvy = a.vy - b2.vy;
      const rel = clamp(rvx * nx + rvy * ny, -1.25, 1.25); // >0 convergent
      const shear = Math.abs(rvx * ny - rvy * nx);

      // Continental crust fills the inner part of a continental plate; its fringe is ocean floor,
      // so passive coasts do not trace plate boundaries.
      const ratio = d1 / (d2 + 1e-6);
      const c1 = a.continental ? lerp(1, -0.75, smoothstep(0.5, 0.97, ratio)) : -1;
      const c2 = b2.continental ? -0.75 : -1;
      const s = smoothstep(0, wBlend, bd);
      const cont = lerp((c1 + c2) * 0.5, c1, s);
      let upl = 0;
      let dep = 0;
      let ridge = 0;
      let oro = 0;
      let volc = 0;
      let boost = 0;
      // Strength varies along the range so that chains have high massifs and low passes.
      const along = 0.62 + 0.38 * nMod.fbm(x, y, 1 / (150 * u), 2);
      if (rel > 0.05) {
        const r = rel * along;
        if (a.continental && b2.continental) {
          upl = r * (gauss(bd, 44 * u) * 0.75 + gauss(bd, 16 * u) * 0.35);
          oro = upl;
          // Collision welds the two continents together.
          boost = r * gauss(bd, 70 * u) * 2.4;
        } else if (a.continental && !b2.continental) {
          upl = r * gauss(bd - 20 * u, 18 * u) * 0.92;
          oro = upl;
          volc = r * gauss(bd - 22 * u, 12 * u);
          boost = r * gauss(bd - 16 * u, 26 * u) * 1.7;
        } else if (!a.continental && b2.continental) {
          dep = -r * gauss(bd - 7 * u, 8 * u);
        } else if (k1 < k2) {
          const arc = r * gauss(bd - 15 * u, 8 * u);
          upl = arc * 0.72;
          volc = arc;
          oro = arc * 0.5;
        } else {
          dep = -r * gauss(bd - 5 * u, 8 * u);
        }
      } else if (rel < -0.05) {
        const m = -rel * along;
        if (!a.continental && !b2.continental) {
          ridge = m * gauss(bd, 24 * u);
          volc = m * gauss(bd, 8 * u) * 0.25;
        } else if (a.continental && b2.continental) {
          dep = -m * gauss(bd, 9 * u) * 0.42;
          upl = m * (gauss(bd - 22 * u, 10 * u) * 0.16); // rift shoulders
          volc = m * gauss(bd, 13 * u) * 0.6;
        }
      }
      const i = cy * cw + cx;
      contF.data[i] = cont;
      uplF.data[i] = upl;
      depF.data[i] = dep;
      ridgeF.data[i] = ridge;
      oroF.data[i] = clamp01(oro);
      volcF.data[i] = clamp01(volc);
      seisF.data[i] = clamp01((Math.abs(rel) * 0.8 + shear * 0.5) * gauss(bd, 34 * u));
      cratF.data[i] = a.continental ? smoothstep(50 * u, 190 * u, bd) : 0;
      landBoost.data[i] = boost;
    }
    if ((cy & 31) === 0) progress(0.25 * (cy / ch));
  }

  // ── hotspots: mid-plate volcanic island chains ──
  // (The same draws whatever the setting, so a seed keeps its continents.)
  const hotspots = Math.round((3 + rng.int(3) + Math.round(u * 2)) * (p.islands ?? 1));
  for (let hs = 0; hs < hotspots; hs++) {
    let hx = rng.float() * w;
    let hy = rng.range(0.12, 0.88) * h;
    const ang = rng.float() * Math.PI * 2;
    const len = 3 + rng.int(4);
    for (let s = 0; s < len; s++) {
      const rad = (7 + rng.float() * 4) * u;
      const strength = (1 - s / (len + 1)) * rng.range(0.55, 0.85);
      const r2 = Math.ceil((rad * 2.5) / STEP);
      const ccx = Math.round(hx / STEP);
      const ccy = Math.round(hy / STEP);
      for (let dy = -r2; dy <= r2; dy++) {
        const cy = ccy + dy;
        if (cy < 0 || cy >= ch) continue;
        for (let dx = -r2; dx <= r2; dx++) {
          const cx = (((ccx + dx) % cw) + cw) % cw;
          const d = Math.hypot(dx, dy) * STEP;
          const g = gauss(d, rad) * strength;
          const i = cy * cw + cx;
          uplF.data[i] += g * 0.75;
          volcF.data[i] = clamp01(volcF.data[i] + g);
        }
      }
      hx += Math.cos(ang) * 26 * u * rng.range(0.8, 1.3);
      hy += Math.sin(ang) * 26 * u * rng.range(0.8, 1.3);
      if (hy < 4 || hy > h - 4) break;
    }
  }

  // Continental-shape noise (low octaves on the coarse grid).
  const fC = 1 / (w * 0.21);
  const contNoise = new CoarseField(w, h, STEP).fill((x, y) => nCont1.fbm(x, y, fC, 5, 0.52));
  // Old, worn-down ranges and plateaus in continental interiors.
  const oldMask = new CoarseField(w, h, STEP).fill((x, y) => {
    const m = smoothstep(0.05, 0.5, nOld.fbm(x + 999, y, 1 / (w * 0.16), 2));
    const r = nOld.ridged(x, y, 1 / (w * 0.085), 2);
    return m * r * r;
  });
  const plateau = new CoarseField(w, h, STEP).fill((x, y) => Math.max(0, nOld.fbm(x, y + 555, 1 / (w * 0.12), 3) - 0.18));
  progress(0.32);

  // ── continentalness at full resolution ──
  const cont = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    // Pull the shoreline slightly away from the map edge at the poles.
    const edge = Math.min(y, h - 1 - y) / h;
    const polar = -0.35 * (1 - smoothstep(0, 0.06, edge));
    for (let x = 0; x < w; x++) {
      cont[row + x] =
        contF.sample(x, y) * 0.5 +
        contNoise.sample(x, y) * 1.0 +
        nDetail.fbm(x, y, 1 / 52, 5, 0.56) * 0.3 +
        landBoost.sample(x, y) * 0.5 +
        polar;
    }
    if ((y & 63) === 0) progress(0.32 + 0.3 * (y / h));
  }
  const sea = percentile(cont, p.oceanFraction);

  // ── compose elevation in metres ──
  const elevation = new Float32Array(n);
  const relief = p.relief;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const c = cont[i] - sea;
      let e: number;
      if (c >= 0) {
        const cc = Math.min(c, 1.6);
        e = 6 + 210 * cc + 520 * cc * cc;
      } else {
        const v = -c;
        e = -150 * smoothstep(0, 0.09, v) - 3700 * smoothstep(0.07, 0.36, v) - 600 * Math.min(1, v);
      }
      const upl = uplF.sample(x, y);
      if (upl > 0.01) {
        const rd = nRidge.ridged(x, y, 1 / (30 * u), 4, 0.5);
        e += upl * (2300 + 3500 * rd) * relief;
      }
      const dep = depF.sample(x, y);
      if (dep < -0.01) e += dep * 3600;
      const ridge = ridgeF.sample(x, y);
      if (ridge > 0.01 && c < 0) e += ridge * 1500;
      if (c > 0) {
        const landness = smoothstep(0, 0.12, c);
        const om = oldMask.sample(x, y);
        if (om > 0.01) e += om * 2600 * relief * landness * (0.7 + 0.6 * nRidge.ridged(x + 4000, y, 1 / 22, 3));
        e += plateau.sample(x, y) * 1500 * landness;
        // Rolling hill country at an intermediate scale.
        e += Math.max(0, nDetail.fbm(x + 2500, y + 900, 1 / 70, 3, 0.5) + 0.05) * 420 * landness * relief;
        // Local roughness grows with altitude (plains are smooth, highlands are rugged).
        const rough = 28 + Math.min(600, Math.max(0, e)) * 0.14;
        e += nDetail.fbm(x + 7000, y, 1 / 14, 4, 0.5) * rough;
        if (e < 1) e = 1 + c * 6;
      } else {
        e += nDetail.fbm(x + 7000, y, 1 / 40, 3, 0.5) * 240 * smoothstep(0.05, 0.3, -c);
      }
      elevation[i] = e;
    }
    if ((y & 63) === 0) progress(0.62 + 0.38 * (y / h));
  }

  return { elevation, orogeny: oroF, volcanism: volcF, seismic: seisF, craton: cratF };
}

/** In-place 3×3 box blur on land-and-sea elevation, wrapping east–west. */
export function blurElevation(elev: Float32Array, w: number, h: number, passes: number): void {
  const tmp = new Float32Array(elev.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : y;
      const y1 = y < h - 1 ? y + 1 : y;
      for (let x = 0; x < w; x++) {
        const xa = x > 0 ? x - 1 : w - 1;
        const xb = x < w - 1 ? x + 1 : 0;
        const c = elev[y * w + x];
        const s =
          elev[y0 * w + xa] + elev[y0 * w + x] + elev[y0 * w + xb] +
          elev[y * w + xa] + c * 2 + elev[y * w + xb] +
          elev[y1 * w + xa] + elev[y1 * w + x] + elev[y1 * w + xb];
        let v = s / 10;
        // Never let smoothing move a tile across sea level: coastlines stay where they are.
        if (c >= 0 && v < 0.5) v = 0.5;
        else if (c < 0 && v > -0.5) v = -0.5;
        tmp[y * w + x] = v;
      }
    }
    elev.set(tmp);
  }
}
