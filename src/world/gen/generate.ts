import { clamp, mod } from '../../core/math';
import { CylNoise } from '../../core/noise';
import { Rng } from '../../core/rng';
import {
  CLIMATE_H,
  CLIMATE_W,
  allocWorldBuffers,
  decPrecip,
  decTemp,
  type Volcano,
  type WorldBuffers,
  type WorldParams,
} from '../World';
import { computeClimateNormals, downscaleClimate, runoffMm } from './climate';
import { assignCover } from './cover';
import { placeDeposits } from './deposits';
import { createFlowState, erode, finalizeHydrology, type FlowState } from './hydrology';
import { blurElevation, buildTerrain } from './terrain';

export type ProgressFn = (stage: string, fraction: number) => void;

/** Seed offset of the noise used for local climate/vegetation variation (shared with runtime edits). */
export const COVER_NOISE_SEED = 4242;

/**
 * Normalised runoff per tile (1 = mean over land), from the climate bytes.
 * Reused at runtime when the player edits terrain or climate.
 */
export function computeRunoff(b: WorldBuffers, out: Float32Array): void {
  const n = out.length;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if (b.elevation[i] < 0) {
      out[i] = 0;
      continue;
    }
    const r = runoffMm(decPrecip(b.climate[i * 4 + 1]), decTemp(b.climate[i * 4]));
    out[i] = r;
    sum += r;
    cnt++;
  }
  // A fixed reference (mm) keeps river sizes comparable between dry and wet planets.
  const ref = cnt > 0 ? Math.max(120, Math.min(420, sum / cnt)) : 300;
  const inv = 1 / ref;
  for (let i = 0; i < n; i++) out[i] *= inv;
}

const SYL_A = ['Ka', 'To', 'Ma', 'Pe', 'Su', 'Ra', 'Vi', 'No', 'Ha', 'Te', 'Lo', 'Mi', 'Sa', 'Ku', 'Ne', 'Ba', 'Ti', 'Ou', 'Ar', 'El'];
const SYL_B = ['ra', 'lo', 'ti', 'ma', 'ne', 'ku', 'va', 'ri', 'so', 'pa', 'mo', 'le', 'ta', 'na', 'hu', 'ke'];
const SYL_C = ['n', 'r', 's', '', '', 'l', 'm', '', 'k', ''];

function featureName(rng: Rng): string {
  let s = rng.pick(SYL_A) + rng.pick(SYL_B);
  if (rng.chance(0.45)) s += rng.pick(SYL_B);
  return s + rng.pick(SYL_C);
}

/** Full procedural generation. Runs synchronously; call it from a worker in the browser. */
export function generateWorld(params: WorldParams, onProgress: ProgressFn = () => {}): WorldBuffers {
  const w = params.width;
  const h = w >> 1;
  const n = w * h;
  const b = allocWorldBuffers(params);
  const rng = new Rng(params.seed ^ 0x7f4a11);
  const coverNoise = new CylNoise(params.seed + COVER_NOISE_SEED, w);

  // 1 ── tectonics and raw relief
  onProgress('Placas tectônicas e relevo', 0);
  const terrain = buildTerrain(params, (f) => onProgress('Placas tectônicas e relevo', f * 0.24));
  b.elevation = terrain.elevation;
  blurElevation(b.elevation, w, h, 1);

  // 2 ── climate on the raw relief (rainfall decides where rivers cut)
  onProgress('Circulação atmosférica e clima', 0.25);
  computeClimateNormals(b, (f) => onProgress('Circulação atmosférica e clima', 0.25 + f * 0.13));
  downscaleClimate(b, coverNoise, 0, 0, w - 1, h - 1);

  // 3 ── fluvial erosion
  onProgress('Erosão e bacias hidrográficas', 0.4);
  const runoff = new Float32Array(n);
  computeRunoff(b, runoff);
  const flow: FlowState = createFlowState(w, h);
  erode(
    b.elevation,
    flow,
    runoff,
    b.discharge,
    { iterations: 5, k: 0.011, m: 0.5, diffusion: 0.11 },
    (f) => onProgress('Erosão e bacias hidrográficas', 0.4 + f * 0.3),
  );

  // 4 ── volcanoes
  b.volcanoes = placeVolcanoes(b, terrain.volcanism, rng);

  // 5 ── final climate bytes + drainage on the finished terrain
  onProgress('Rios e lagos', 0.72);
  downscaleClimate(b, coverNoise, 0, 0, w - 1, h - 1);
  computeRunoff(b, runoff);
  const basin = new Uint8Array(n);
  finalizeHydrology(b.elevation, flow, runoff, b.discharge, b.cover, b.river, basin);

  // 6 ── biomes, vegetation, soils
  onProgress('Biomas e vegetação', 0.8);
  const band = 64;
  for (let y0 = 0; y0 < h; y0 += band) {
    assignCover(b, coverNoise, 0, y0, w - 1, Math.min(h - 1, y0 + band - 1), {
      resetForest: true,
      resetFertility: true,
      volcanism: terrain.volcanism,
    });
    onProgress('Biomas e vegetação', 0.8 + 0.1 * (y0 / h));
  }

  // 7 ── mineral deposits
  onProgress('Recursos naturais', 0.9);
  placeDeposits(
    b,
    { orogeny: terrain.orogeny, volcanism: terrain.volcanism, craton: terrain.craton, basin },
    (f) => onProgress('Recursos naturais', 0.9 + f * 0.09),
  );

  // 8 ── seismic hazard on the climate grid
  const cell = w / CLIMATE_W;
  for (let cy = 0; cy < CLIMATE_H; cy++) {
    for (let cx = 0; cx < CLIMATE_W; cx++) {
      const s = terrain.seismic.sample((cx + 0.5) * cell, (cy + 0.5) * cell);
      b.hazard[cy * CLIMATE_W + cx] = Math.round(clamp(s, 0, 1) * 255);
    }
  }
  onProgress('Concluído', 1);
  return b;
}

/** Chooses volcano sites where volcanic potential is high and builds their cones. */
function placeVolcanoes(b: WorldBuffers, volcanism: import('../../core/field').CoarseField, rng: Rng): Volcano[] {
  const w = b.params.width;
  const h = w >> 1;
  const u = Math.sqrt(w / 2048);
  const maxCount = Math.round(46 * Math.pow(w / 2048, 1.25));
  const spacing = 16 * u;
  interface Cand {
    x: number;
    y: number;
    score: number;
  }
  const cands: Cand[] = [];
  const step = volcanism.step;
  for (let cy = 1; cy < volcanism.ch - 1; cy++) {
    for (let cx = 0; cx < volcanism.cw; cx++) {
      const v = volcanism.data[cy * volcanism.cw + cx];
      if (v < 0.3) continue;
      const x = cx * step;
      const y = Math.min(h - 1, cy * step);
      if (b.elevation[y * w + x] < -700) continue;
      cands.push({ x, y, score: v * (0.5 + rng.float()) });
    }
  }
  cands.sort((a, c) => c.score - a.score);
  const out: Volcano[] = [];
  for (const c of cands) {
    if (out.length >= maxCount) break;
    let ok = true;
    for (const o of out) {
      let dx = Math.abs(o.x - c.x);
      if (dx > w / 2) dx = w - dx;
      if (dx * dx + (o.y - c.y) * (o.y - c.y) < spacing * spacing) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    // Snap to the highest tile nearby so cones crown existing massifs.
    let bx = c.x;
    let by = c.y;
    let be = -Infinity;
    for (let dy = -3; dy <= 3; dy++) {
      const yy = c.y + dy;
      if (yy < 2 || yy >= h - 2) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const xx = mod(c.x + dx, w);
        const e = b.elevation[yy * w + xx];
        if (e > be) {
          be = e;
          bx = xx;
          by = yy;
        }
      }
    }
    const radius = rng.range(3.2, 5.2);
    const height = rng.range(450, 1500);
    buildCone(b.elevation, w, h, bx, by, radius, height);
    out.push({ x: bx, y: by, activity: clamp(c.score, 0.1, 1), lastEruption: -1, name: 'Monte ' + featureName(rng) });
  }
  return out;
}

/** Adds a volcanic cone (with a small summit crater) to the elevation layer. */
export function buildCone(elev: Float32Array, w: number, h: number, cx: number, cy: number, radius: number, height: number): void {
  const r = Math.ceil(radius);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > radius) continue;
      const x = mod(cx + dx, w);
      const t = 1 - d / radius;
      let add = height * Math.pow(t, 1.45);
      if (d < 0.7) add -= height * 0.07;
      const i = y * w + x;
      const before = elev[i];
      // Submarine cones only breach the surface if tall enough.
      elev[i] = before + add;
    }
  }
}
