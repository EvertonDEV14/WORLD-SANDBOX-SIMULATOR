import { MinHeap } from '../../core/heap';
import { DIST8, DX8, DY8, NO_FLOW } from '../World';

/**
 * Drainage: where does rain go?
 *
 * 1. Priority-Flood (Barnes et al. 2014) from the sea inward produces a depression-free surface
 *    ("filled") so every land tile has a strictly descending path to the ocean.
 * 2. Each tile drains to its steepest-descent neighbour on that surface (D8).
 * 3. Runoff is accumulated downstream → discharge. Tiles with enough discharge are rivers.
 * 4. Fluvial erosion (implicit stream-power law, Braun & Willett 2013) carves valley networks.
 *
 * The same code runs during generation and again whenever the player reshapes the terrain.
 */

export interface FlowState {
  w: number;
  h: number;
  filled: Float32Array;
  /** Land tiles in ascending order of filled elevation (outlets first). */
  order: Int32Array;
  count: number;
  /** Flow direction code per tile (NO_FLOW for sea). */
  dir: Uint8Array;
  visited: Uint8Array;
  heap: MinHeap;
}

export function createFlowState(w: number, h: number): FlowState {
  const n = w * h;
  return {
    w,
    h,
    filled: new Float32Array(n),
    order: new Int32Array(n),
    count: 0,
    dir: new Uint8Array(n),
    visited: new Uint8Array(n),
    heap: new MinHeap(Math.max(1024, n >> 4)),
  };
}

const EPS = 0.012;

/** Neighbour index in direction d, −1 beyond the poles. */
export function nb(i: number, d: number, w: number, h: number): number {
  const y = (i / w) | 0;
  const ny = y + DY8[d];
  if (ny < 0 || ny >= h) return -1;
  let nx = i - y * w + DX8[d];
  if (nx < 0) nx += w;
  else if (nx >= w) nx -= w;
  return ny * w + nx;
}

/** Steps 1–2: fill depressions and compute flow directions. */
export function floodAndRoute(elev: Float32Array, st: FlowState): void {
  const { w, h, filled, order, dir, visited, heap } = st;
  const n = w * h;
  heap.clear();
  visited.fill(0);
  let anySea = false;
  for (let i = 0; i < n; i++) {
    if (elev[i] < 0) {
      visited[i] = 1;
      filled[i] = 0;
      dir[i] = NO_FLOW;
      anySea = true;
    }
  }
  if (anySea) {
    for (let i = 0; i < n; i++) {
      if (elev[i] >= 0) continue;
      for (let d = 0; d < 8; d++) {
        const j = nb(i, d, w, h);
        if (j >= 0 && elev[j] >= 0) {
          heap.push(0, i);
          break;
        }
      }
    }
  } else {
    // A planet without seas still needs an outlet: drain towards its lowest point.
    let lo = 0;
    for (let i = 1; i < n; i++) if (elev[i] < elev[lo]) lo = i;
    visited[lo] = 1;
    filled[lo] = elev[lo];
    dir[lo] = NO_FLOW;
    heap.push(elev[lo], lo);
  }
  let count = 0;
  while (heap.size > 0) {
    const c = heap.pop();
    const key = heap.lastKey;
    // The lowest tile of a sea-less world keeps NO_FLOW and acts as the sink.
    if (elev[c] >= 0 && dir[c] !== NO_FLOW) order[count++] = c;
    const cy = (c / w) | 0;
    const cx = c - cy * w;
    for (let d = 0; d < 8; d++) {
      const ny = cy + DY8[d];
      if (ny < 0 || ny >= h) continue;
      let nx = cx + DX8[d];
      if (nx < 0) nx += w;
      else if (nx >= w) nx -= w;
      const j = ny * w + nx;
      if (visited[j]) continue;
      visited[j] = 1;
      const e = elev[j];
      const f = e > key + EPS ? e : key + EPS;
      filled[j] = f;
      dir[j] = 0; // provisional; marks the tile as land with a route
      heap.push(f, j);
    }
  }
  st.count = count;
  // Steepest descent on the filled surface.
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const y = (i / w) | 0;
    const x = i - y * w;
    const fi = filled[i];
    let best = -1;
    let bestSlope = 0;
    for (let d = 0; d < 8; d++) {
      const ny = y + DY8[d];
      if (ny < 0 || ny >= h) continue;
      let nx = x + DX8[d];
      if (nx < 0) nx += w;
      else if (nx >= w) nx -= w;
      const j = ny * w + nx;
      const slope = (fi - filled[j]) / DIST8[d];
      if (slope > bestSlope) {
        bestSlope = slope;
        best = d;
      }
    }
    dir[i] = best >= 0 ? best : NO_FLOW;
  }
}

/**
 * Step 3: accumulate runoff downstream.
 * @param loss optional per-tile fraction of through-flow lost (evaporation in arid basins).
 */
export function accumulate(st: FlowState, runoff: Float32Array, discharge: Float32Array, loss?: Float32Array): void {
  const { w, h, order, dir, count } = st;
  for (let k = 0; k < count; k++) {
    const i = order[k];
    discharge[i] = runoff[i];
  }
  for (let k = count - 1; k >= 0; k--) {
    const i = order[k];
    const d = dir[i];
    if (d === NO_FLOW) continue;
    const r = nb(i, d, w, h);
    if (r < 0) continue;
    const q = loss ? discharge[i] * (1 - loss[i]) : discharge[i];
    if (dir[r] !== NO_FLOW) discharge[r] += q;
  }
}

export interface ErosionOptions {
  iterations: number;
  /** Erodibility. */
  k: number;
  /** Discharge exponent. */
  m: number;
  /** Hillslope diffusion per iteration (0..0.25). */
  diffusion: number;
}

/** Step 4: carve valleys. Modifies `elev` in place. */
export function erode(
  elev: Float32Array,
  st: FlowState,
  runoff: Float32Array,
  discharge: Float32Array,
  opt: ErosionOptions,
  progress: (f: number) => void,
): void {
  const { w, h } = st;
  const n = w * h;
  const tmp = new Float32Array(n);
  for (let it = 0; it < opt.iterations; it++) {
    floodAndRoute(elev, st);
    accumulate(st, runoff, discharge);
    const { order, dir, count } = st;
    for (let k = 0; k < count; k++) {
      const i = order[k];
      const d = dir[i];
      if (d === NO_FLOW) continue;
      const r = nb(i, d, w, h);
      const hr = elev[r] < 0 ? 0 : elev[r];
      const hi = elev[i];
      const f = (opt.k * Math.pow(discharge[i], opt.m)) / DIST8[d];
      if (hi >= hr) {
        elev[i] = (hi + f * hr) / (1 + f);
      } else {
        // Pit: sediment carried by the water fills it gradually.
        const t = 0.3 + f;
        elev[i] = hi + (hr - hi) * (t > 0.9 ? 0.9 : t);
      }
    }
    if (opt.diffusion > 0) {
      const D = opt.diffusion;
      for (let y = 0; y < h; y++) {
        const up = y > 0 ? -w : 0;
        const dn = y < h - 1 ? w : 0;
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const c = elev[i];
          if (c < 0) {
            tmp[i] = c;
            continue;
          }
          const l = elev[x > 0 ? i - 1 : i + w - 1];
          const r = elev[x < w - 1 ? i + 1 : i - w + 1];
          const u = elev[i + up];
          const dd = elev[i + dn];
          const avg = ((l < 0 ? 0 : l) + (r < 0 ? 0 : r) + (u < 0 ? 0 : u) + (dd < 0 ? 0 : dd)) * 0.25;
          const v = c + (avg - c) * D;
          tmp[i] = v < 0.5 ? 0.5 : v;
        }
      }
      elev.set(tmp);
    }
    progress((it + 1) / opt.iterations);
  }
}

/** Discharge (tile-equivalents of mean runoff) above which a tile shows a river. */
export const RIVER_THRESHOLD = 42;

export function riverSizeByte(q: number): number {
  if (q < RIVER_THRESHOLD) return 0;
  const s = 1 + 26 * Math.log2(q / RIVER_THRESHOLD);
  return s > 255 ? 255 : Math.round(s);
}

/** Inverse of riverSizeByte: approximate discharge for a size byte. */
export function riverDischarge(size: number): number {
  return size <= 0 ? 0 : RIVER_THRESHOLD * Math.pow(2, (size - 1) / 26);
}

export interface HydroResult {
  /** Number of lake tiles created. */
  lakes: number;
  rivers: number;
}

/**
 * Final pass: flow routing on the finished terrain, lakes in humid depressions, river bytes.
 *
 * @param runoff  normalised runoff per tile (1 = mean of land)
 * @param cover   RGBA cover layer; channel 2 receives the lake mask
 * @param river   RG river layer (direction, size)
 * @param basin   optional output: depth (m, clamped 0..255) of dry closed basins, for salt/lithium geology
 */
export function finalizeHydrology(
  elev: Float32Array,
  st: FlowState,
  runoff: Float32Array,
  discharge: Float32Array,
  cover: Uint8Array,
  river: Uint8Array,
  basin: Uint8Array | null,
): HydroResult {
  const { w, h } = st;
  const n = w * h;
  floodAndRoute(elev, st);
  const { filled, order, dir, count } = st;
  const LAKE_MIN = 7;
  const loss = new Float32Array(n);
  // Classify depressions before accumulating so that dry basins swallow their rivers.
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const depth = filled[i] - elev[i];
    const arid = runoff[i] < 0.18;
    // Rivers lose water crossing dry country; they die quickly inside closed desert basins.
    loss[i] = arid ? (depth > 2 ? 0.3 : 0.006) : 0;
  }
  accumulate(st, runoff, discharge, loss);
  let lakes = 0;
  for (let i = 0; i < n; i++) cover[i * 4 + 2] = 0;
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const depth = filled[i] - elev[i];
    if (depth <= 0.05) continue;
    const wet = runoff[i] >= 0.18 || discharge[i] >= 260;
    if (depth >= LAKE_MIN && wet) {
      cover[i * 4 + 2] = 255;
      lakes++;
    } else if (wet || depth < LAKE_MIN) {
      elev[i] = filled[i];
    } else if (basin) {
      basin[i] = depth > 255 ? 255 : depth;
    }
  }
  // Remove speckle: a lake tile needs at least two lake neighbours.
  for (let k = 0; k < count; k++) {
    const i = order[k];
    if (cover[i * 4 + 2] === 0) continue;
    let c = 0;
    for (let d = 0; d < 8; d++) {
      const j = nb(i, d, w, h);
      if (j >= 0 && cover[j * 4 + 2] !== 0) c++;
    }
    if (c < 2) {
      cover[i * 4 + 2] = 0;
      elev[i] = filled[i];
      lakes--;
    }
  }
  let rivers = 0;
  for (let i = 0; i < n; i++) {
    const d = elev[i] < 0 ? NO_FLOW : dir[i];
    river[i * 2] = d;
    let size = 0;
    if (d !== NO_FLOW && cover[i * 4 + 2] === 0) {
      size = riverSizeByte(discharge[i]);
      // No visible channel inside a dry closed basin.
      if (size > 0 && filled[i] - elev[i] > 2) size = 0;
      if (size > 0) rivers++;
    }
    river[i * 2 + 1] = size;
    if (elev[i] < 0) discharge[i] = 0;
  }
  return { lakes, rivers };
}
