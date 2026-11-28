import { clamp, mod } from '../core/math';
import { BIOMES, Biome } from '../world/biomes';
import { computeRunoff } from '../world/gen/generate';
import { downscaleClimate } from '../world/gen/climate';
import { assignCover } from '../world/gen/cover';
import { createFlowState, finalizeHydrology, type FlowState } from '../world/gen/hydrology';
import { CLIMATE_H, CLIMATE_W } from '../world/World';
import { drownIfSubmerged } from './disasters';
import { abandon } from './migration';
import type { Simulation } from './Simulation';
import { mineralsForTerrain } from './mining';
import { applyLanduse } from './Simulation';
import { SPECIES } from './animals';
import { DAYS_PER_YEAR } from './Clock';
import type { Settlement } from './Settlement';
import { Tech } from './tech';
import { claimTerritory, territoryRadius } from './territory';
import { Building, COHORTS, Good } from './types';

/**
 * God powers: the player's direct interventions on the planet. Every tool here changes the same
 * data the simulation runs on, so consequences follow by themselves — raise a mountain range and
 * the rivers, the climate bytes and the biomes around it are recomputed; dry out a region and its
 * harvests fail.
 */

export type BrushOp = 'raise' | 'lower' | 'smooth' | 'forest' | 'clear' | 'fertile' | 'barren' | 'warm' | 'cool' | 'wet' | 'dry';

let flowState: FlowState | null = null;

function falloff(d: number, radius: number): number {
  const t = d / radius;
  if (t >= 1) return 0;
  const c = Math.cos(t * Math.PI * 0.5);
  return c * c;
}

/** Applies one dab of a brush centred on (x, y). `strength` is 0..1. */
export function applyBrush(sim: Simulation, op: BrushOp, x: number, y: number, radius: number, strength: number): void {
  const world = sim.world;
  const { w, h } = world;
  const cx = mod(Math.round(x), w);
  const cy = clamp(Math.round(y), 0, h - 1);
  const r = Math.ceil(radius);

  if (op === 'warm' || op === 'cool' || op === 'wet' || op === 'dry') {
    climateBrush(sim, op, cx, cy, Math.max(radius, world.cell * 1.5), strength);
    return;
  }

  const terrain = op === 'raise' || op === 'lower' || op === 'smooth';
  let snapshot: Float32Array | null = null;
  if (op === 'smooth') {
    // Read from a copy so smoothing is order-independent.
    snapshot = new Float32Array((2 * r + 3) * (2 * r + 3));
    for (let dy = -r - 1; dy <= r + 1; dy++) {
      const yy = clamp(cy + dy, 0, h - 1);
      for (let dx = -r - 1; dx <= r + 1; dx++) snapshot[(dy + r + 1) * (2 * r + 3) + dx + r + 1] = world.elevation[yy * w + mod(cx + dx, w)];
    }
  }
  for (let dy = -r; dy <= r; dy++) {
    const yy = cy + dy;
    if (yy < 0 || yy >= h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const f = falloff(Math.hypot(dx, dy), radius);
      if (f <= 0) continue;
      const i = yy * w + mod(cx + dx, w);
      const c4 = i * 4;
      switch (op) {
        case 'raise':
          world.elevation[i] += 160 * strength * f;
          break;
        case 'lower':
          world.elevation[i] -= 160 * strength * f;
          break;
        case 'smooth': {
          const s = snapshot as Float32Array;
          const W2 = 2 * r + 3;
          const o = (dy + r + 1) * W2 + dx + r + 1;
          const avg = (s[o - 1] + s[o + 1] + s[o - W2] + s[o + W2] + s[o]) / 5;
          const before = world.elevation[i];
          let v = before + (avg - before) * Math.min(1, 0.6 * strength * f + 0.1 * f);
          // Smoothing never moves the shoreline by itself.
          if (before >= 0 && v < 0.5) v = 0.5;
          if (before < 0 && v > -0.5) v = -0.5;
          world.elevation[i] = v;
          break;
        }
        case 'forest':
          if (world.elevation[i] >= 0 && world.cover[c4 + 2] < 128 && world.cover[c4 + 1] !== Biome.ICE) {
            const v = Math.min(255, world.cover[c4] + Math.round(70 * strength * f) + 1);
            world.cover[c4] = v;
            sim.noteDisturbed(i, v);
          }
          break;
        case 'clear':
          if (world.cover[c4] > 0) {
            const v = Math.max(0, world.cover[c4] - Math.round(70 * strength * f) - 1);
            world.cover[c4] = v;
            sim.noteDisturbed(i, v);
          }
          break;
        case 'fertile':
          if (world.elevation[i] >= 0) world.fertility[i] = Math.min(255, world.fertility[i] + Math.round(40 * strength * f) + 1);
          break;
        case 'barren':
          world.fertility[i] = Math.max(0, world.fertility[i] - Math.round(40 * strength * f) - 1);
          break;
        default:
          break;
      }
    }
  }
  if (terrain) {
    world.hydrologyStale = true;
    afterTerrainChange(sim, cx - r, cy - r, cx + r, cy + r);
  } else {
    world.markDirty('cover', cx - r, cy - r, cx + r, cy + r);
  }
}

/**
 * Brings the derived layers of a rectangle back in line after its elevation changed:
 * temperature (altitude), biome, shoreline, ownership of drowned tiles, drowned settlements.
 */
export function afterTerrainChange(sim: Simulation, x0: number, y0: number, x1: number, y1: number): void {
  const world = sim.world;
  const { w, h } = world;
  y0 = clamp(y0, 0, h - 1);
  y1 = clamp(y1, 0, h - 1);
  const wasWater = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1));
  let k = 0;
  for (let y = y0; y <= y1; y++) for (let xx = x0; xx <= x1; xx++) wasWater[k++] = world.cover[(y * w + mod(xx, w)) * 4 + 1] <= Biome.LAKE ? 1 : 0;
  const b = world.buffers();
  downscaleClimate(b, sim.coverNoise, x0, y0, x1, y1);
  // Sea level decides water vs land; lakes are cleared where the ground rose or sank below the sea.
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = y * w + mod(xx, w);
      if (world.elevation[i] < 0) {
        world.cover[i * 4 + 2] = 0;
        if (world.owner[i] !== 0) world.owner[i] = 0;
        world.landuse[i * 4] = 0;
        world.landuse[i * 4 + 1] = 0;
        world.landuse[i * 4 + 2] = 0;
        world.landuse[i * 4 + 3] = 0;
        world.river[i * 2 + 1] = 0;
        world.deposit[i * 2] = world.elevation[i] < -180 ? 0 : world.deposit[i * 2];
        sim.disturbed.delete(i);
        sim.fires.delete(i);
      }
    }
  }
  assignCover(b, sim.coverNoise, x0, y0, x1, y1, { resetForest: false, resetFertility: false });
  // New land starts bare and is colonised by vegetation over the following decades.
  k = 0;
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = y * w + mod(xx, w);
      const isWater = world.cover[i * 4 + 1] <= Biome.LAKE;
      if (wasWater[k] && !isWater) {
        world.cover[i * 4] = 0;
        if (world.fertility[i] === 0) world.fertility[i] = 70;
        sim.noteDisturbed(i, Math.round(BIOMES[world.cover[i * 4 + 1]].forest * 230));
      }
      k++;
    }
  }
  // The player's choice about glaciers holds for remade land too.
  if (sim.config.weather.glaciers === 1 || sim.config.weather.glaciers === 2) meltIce(sim, sim.config.weather.glaciers, x0, y0, x1, y1);
  for (const layer of ['elevation', 'climate', 'cover', 'landuse', 'owner', 'river'] as const) world.markDirty(layer, x0, y0, x1, y1);
  // Anyone whose ground is now under water.
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    if (Math.abs(s.y - (y0 + y1) / 2) > (y1 - y0) / 2 + 2) continue;
    if (drownIfSubmerged(sim, s)) abandon(sim, s, 'submersão');
  }
}

function climateBrush(sim: Simulation, op: BrushOp, cx: number, cy: number, radius: number, strength: number): void {
  const world = sim.world;
  const cell = world.cell;
  const ccx = cx / cell;
  const ccy = cy / cell;
  const cr = radius / cell;
  const r = Math.ceil(cr);
  for (let dy = -r; dy <= r; dy++) {
    const yy = Math.round(ccy) + dy;
    if (yy < 0 || yy >= CLIMATE_H) continue;
    for (let dx = -r; dx <= r; dx++) {
      const f = falloff(Math.hypot(dx, dy), cr + 0.5);
      if (f <= 0) continue;
      const c = yy * CLIMATE_W + mod(Math.round(ccx) + dx, CLIMATE_W);
      if (op === 'warm') world.seaTemp[c] = Math.min(45, world.seaTemp[c] + 1.2 * strength * f);
      else if (op === 'cool') world.seaTemp[c] = Math.max(-45, world.seaTemp[c] - 1.2 * strength * f);
      else if (op === 'wet') world.precipC[c] = Math.min(4800, world.precipC[c] * (1 + 0.12 * strength * f) + 6 * strength * f);
      else world.precipC[c] = Math.max(8, world.precipC[c] * (1 - 0.12 * strength * f));
    }
  }
  const pad = Math.ceil(radius + cell * 2);
  const x0 = cx - pad;
  const x1 = cx + pad;
  const y0 = clamp(cy - pad, 0, world.h - 1);
  const y1 = clamp(cy + pad, 0, world.h - 1);
  const b = world.buffers();
  const before = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1));
  let k = 0;
  for (let y = y0; y <= y1; y++) for (let xx = x0; xx <= x1; xx++) before[k++] = world.cover[(y * world.w + mod(xx, world.w)) * 4 + 1];
  downscaleClimate(b, sim.coverNoise, x0, y0, x1, y1);
  assignCover(b, sim.coverNoise, x0, y0, x1, y1, { resetForest: false, resetFertility: false });
  // Vegetation follows the new climate over time: forests spread into wetter land, die back in drier.
  k = 0;
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = y * world.w + mod(xx, world.w);
      const biome = world.cover[i * 4 + 1];
      if (biome !== before[k] && biome > Biome.LAKE) sim.noteDisturbed(i, Math.round(BIOMES[biome].forest * 230));
      k++;
    }
  }
  world.markDirty('climate', x0, y0, x1, y1);
  world.markDirty('cover', x0, y0, x1, y1);
  world.hydrologyStale = true;
}

/** Recomputes rivers and lakes for the whole planet after terrain or rainfall changed. */
export function rehydrate(sim: Simulation): { lakes: number; rivers: number } | null {
  const world = sim.world;
  if (!world.hydrologyStale) return null;
  world.hydrologyStale = false;
  const { w, h, n } = world;
  if (!flowState || flowState.w !== w || flowState.h !== h) flowState = createFlowState(w, h);
  const runoff = new Float32Array(n);
  const b = world.buffers();
  computeRunoff(b, runoff);
  for (const [i, q] of sim.springs) if (world.elevation[i] >= 0) runoff[i] += q;
  const lakeBefore = new Uint8Array(n);
  for (let i = 0; i < n; i++) lakeBefore[i] = world.cover[i * 4 + 2] > 127 ? 1 : 0;
  const res = finalizeHydrology(world.elevation, flowState, runoff, world.discharge, world.cover, world.river, null);
  // Keep biome ids consistent with the new lakes; release drowned land.
  let x0 = w;
  let x1 = 0;
  let y0 = h;
  let y1 = 0;
  for (let i = 0; i < n; i++) {
    const lake = world.cover[i * 4 + 2] > 127 ? 1 : 0;
    if (lake === lakeBefore[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (lake) {
      world.cover[i * 4] = 0;
      world.cover[i * 4 + 1] = Biome.LAKE;
      world.owner[i] = 0;
      world.landuse[i * 4] = 0;
      world.landuse[i * 4 + 1] = 0;
    }
  }
  if (x1 >= x0) {
    // Dried lake beds get a land biome again.
    assignCover(b, sim.coverNoise, x0, y0, x1, y1, { resetForest: false, resetFertility: false });
  }
  world.markAllDirty('elevation');
  world.markAllDirty('river');
  world.markAllDirty('cover');
  world.markAllDirty('owner');
  world.markAllDirty('landuse');
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.travel) continue;
    const i = Math.round(s.y) * w + mod(Math.round(s.x), w);
    if (world.cover[i * 4 + 2] > 127) {
      s.note(sim.day, 'Um lago formou-se sobre o povoado.');
      sim.events.add(sim.day, 'disaster', `${s.name} foi coberta por um lago recém-formado.`, s.x, s.y, 2);
      abandon(sim, s, 'inundação');
    } else sim.refreshCatchment(s);
  }
  return res;
}

/**
 * Scatters small mineral deposits over the brush (or clears them). With `type` −1 each deposit is
 * a mineral the terrain favours — metals in hills and mountains, coal, clay and limestone in
 * lowlands, salt and lithium in dry basins, bauxite in the wet tropics, gold along rivers, oil and
 * gas offshore. Returns how many deposit tiles were placed (or removed).
 */
export function scatterMinerals(sim: Simulation, x: number, y: number, type: number, radius: number, density = 0.5): number {
  const world = sim.world;
  const cx = mod(Math.round(x), world.w);
  const cy = clamp(Math.round(y), 0, world.h - 1);
  const r = Math.ceil(radius);
  const rng = sim.rng;
  let count = 0;
  if (type === 0) {
    for (let dy = -r; dy <= r; dy++) {
      const yy = cy + dy;
      if (yy < 0 || yy >= world.h) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.hypot(dx, dy) > radius) continue;
        const i = yy * world.w + mod(cx + dx, world.w);
        if (world.deposit[i * 2] === 0) continue;
        world.deposit[i * 2] = 0;
        world.deposit[i * 2 + 1] = 0;
        count++;
      }
    }
  } else {
    // A few small deposits (1–3 tiles) rather than a solid field.
    const clusters = Math.max(1, Math.round((Math.PI * radius * radius) * 0.06 * (0.4 + density)));
    for (let k = 0; k < clusters; k++) {
      const a = rng.float() * Math.PI * 2;
      const d = Math.sqrt(rng.float()) * radius;
      let tx = mod(Math.round(cx + Math.cos(a) * d), world.w);
      let ty = clamp(Math.round(cy + Math.sin(a) * d), 1, world.h - 2);
      const i0 = ty * world.w + tx;
      if (world.elevation[i0] < -180 || world.cover[i0 * 4 + 2] > 127) continue;
      let dep = type;
      if (dep < 0) {
        const opts = mineralsForTerrain(world, i0);
        let total = 0;
        for (const [, w] of opts) total += w;
        let pick = rng.float() * total;
        dep = opts[0][0];
        for (const [id, w] of opts) {
          pick -= w;
          if (pick <= 0) {
            dep = id;
            break;
          }
        }
      }
      const size = 1 + rng.int(3);
      for (let n = 0; n < size; n++) {
        const i = ty * world.w + tx;
        if (world.elevation[i] >= -180 && world.cover[i * 4 + 2] <= 127) {
          world.deposit[i * 2] = dep;
          world.deposit[i * 2 + 1] = 90 + rng.int(150);
          count++;
        }
        tx = mod(tx + rng.int(3) - 1, world.w);
        ty = clamp(ty + rng.int(3) - 1, 1, world.h - 2);
      }
    }
  }
  world.markDirty('deposit', cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2);
  for (const s of sim.settlements) if (s && s.alive && world.dist(s.x, s.y, cx, cy) < s.radius + r + 1) sim.refreshCatchment(s);
  return count;
}

/** A spring: a permanent source of water that feeds a new river downhill. */
export function addSpring(sim: Simulation, x: number, y: number): boolean {
  const world = sim.world;
  const i = clamp(Math.round(y), 0, world.h - 1) * world.w + mod(Math.round(x), world.w);
  if (world.elevation[i] < 0) return false;
  sim.springs.set(i, (sim.springs.get(i) ?? 0) + 260);
  world.hydrologyStale = true;
  return true;
}

/** Nearest living settlement to a point, within a range. */
export function nearestSettlement(sim: Simulation, x: number, y: number, range: number): Settlement | null {
  let best: Settlement | null = null;
  let bd = range;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const pos = s.position(sim.day);
    const d = sim.world.dist(x, y, pos.x, pos.y);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/**
 * Founds a permanent village with the given population. It inherits the knowledge of the nearest
 * existing people (or a minimal survival kit if the world is empty).
 */
export function createVillage(sim: Simulation, x: number, y: number, pop: number): Settlement | null {
  const world = sim.world;
  const xi = mod(Math.round(x), world.w);
  const yi = clamp(Math.round(y), 1, world.h - 2);
  if (world.isWater(yi * world.w + xi)) return null;
  const model = nearestSettlement(sim, xi, yi, 160);
  const nInd = Math.min(Math.round(pop), 90);
  const s = sim.spawnBand(xi, yi, nInd, -1, -1, model ? model.culture : -1);
  if (!s) return null;
  if (model) {
    s.tech.set(model.tech);
    s.crops.set(model.crops);
    s.animals.set(model.animals);
  }
  for (const t of [Tech.STONE_TOOLS, Tech.FIRE, Tech.LANGUAGE, Tech.CLOTHING, Tech.SHELTER]) s.tech[t] = 1;
  s.nomadic = false;
  // The rest of the inhabitants join the statistical crowd with a young age pyramid.
  const rest = Math.max(0, pop - s.members.length);
  if (rest > 0) {
    const pyramid = [0.15, 0.13, 0.12, 0.11, 0.1, 0.09, 0.08, 0.06, 0.05, 0.04, 0.03, 0.02, 0.01, 0.006, 0.003, 0.001];
    for (let b = 0; b < COHORTS; b++) s.agg[b] += rest * pyramid[b];
  }
  const total = s.population();
  s.buildings[Building.SHELTER] = 0;
  s.buildings[Building.HUT] = Math.ceil(total / 6);
  for (let fg = 0; fg < s.food.length; fg++) s.food[fg] = 0;
  s.food[0] = total * 2;
  s.food[2] = total;
  s.food[4] = total;
  s.goods[Good.WOOD] = 20 + total * 0.1;
  s.goods[Good.TOOLS] = total * 0.4;
  s.radius = territoryRadius(total, false);
  claimTerritory(sim, s);
  sim.refreshCatchment(s);
  applyLanduse(sim, s);
  s.note(sim.day, `Povoado criado por vontade divina com ${Math.round(total)} habitantes.`);
  sim.events.add(sim.day, 'god', `Um novo povoado surge por vontade divina: ${s.name} (${Math.round(total)} habitantes).`, s.x, s.y, 2, s.id);
  return s;
}

// ───────────────────────────── the modern god's powers ─────────────────────────────

/** Declares a nature reserve: no logging, farming or building; forests recover faster. */
export function protectArea(sim: Simulation, x: number, y: number, radius: number, on: boolean): number {
  const world = sim.world;
  const r = Math.ceil(radius);
  const cx = Math.round(x);
  const cy = Math.round(y);
  let n = 0;
  for (let dy = -r; dy <= r; dy++) {
    const yy = cy + dy;
    if (yy < 0 || yy >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const i = yy * world.w + (((cx + dx) % world.w) + world.w) % world.w;
      if (world.elevation[i] < 0) continue;
      if (on) {
        if (world.urban[i * 4] !== 0) continue;
        world.tileFlags[i] |= 1;
        world.landuse[i * 4] = 0;
      } else world.tileFlags[i] &= ~1;
      n++;
    }
  }
  world.markDirty('deposit', cx - r, cy - r, cx + r, cy + r);
  world.markDirty('landuse', cx - r, cy - r, cx + r, cy + r);
  for (const s of sim.settlements) if (s && s.alive && world.dist(s.x, s.y, x, y) < radius + s.reach) s.catchment = null;
  return n;
}

/** Brings animals of a species into being (wild, or the livestock of the nearest settlement). */
export function spawnAnimals(sim: Simulation, species: number, x: number, y: number, count: number): number {
  const world = sim.world;
  const def = SPECIES[species];
  if (!def) return 0;
  let home = 0;
  if (def.domestic) {
    const s = nearestSettlement(sim, x, y, 25);
    if (s) home = s.id;
  }
  let made = 0;
  for (let k = 0; k < count; k++) {
    const ax = x + sim.natureRng.range(-1.2, 1.2);
    const ay = y + sim.natureRng.range(-1.2, 1.2);
    const i = Math.max(0, Math.min(world.h - 1, Math.round(ay))) * world.w + (((Math.round(ax) % world.w) + world.w) % world.w);
    if (world.isWater(i)) continue;
    sim.animals.add(species, ax, ay, home, sim.day - sim.natureRng.int(DAYS_PER_YEAR * Math.max(1, Math.floor(def.lifespan / 3))), sim.natureRng.int(def.coats.length), sim.natureRng.int(2));
    made++;
  }
  return made;
}

// ───────────────────────────── shaping land (god powers) ─────────────────────────────

export type StampKind = 'continent' | 'island' | 'mountain' | 'plain' | 'beach' | 'lake' | 'peninsula';

/** Smooth value noise in 0 … 1 (cheap, deterministic, for the shapes of coasts). */
function shapeNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const h = (a: number, b: number): number => {
    const v = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = h(x0, y0) + (h(x0 + 1, y0) - h(x0, y0)) * sx;
  const b = h(x0, y0 + 1) + (h(x0 + 1, y0 + 1) - h(x0, y0 + 1)) * sx;
  return a + (b - a) * sy;
}

function fbm(x: number, y: number, seed: number): number {
  return shapeNoise(x, y, seed) * 0.55 + shapeNoise(x * 2.1, y * 2.1, seed + 3) * 0.3 + shapeNoise(x * 4.3, y * 4.3, seed + 7) * 0.15;
}

/**
 * Shapes the land at a point: a continent or an island with a ragged coast, a mountain range, a
 * flat plain, a beach along the shore, a lake fed by a spring, or a peninsula pulled out from the
 * nearest coast to the point. Climate, biomes, rivers and lakes are recomputed as for the brushes.
 * Returns false when nothing could be made there.
 */
export function stampTerrain(sim: Simulation, kind: StampKind, x: number, y: number, radius: number, strength: number): boolean {
  const world = sim.world;
  const { w, h } = world;
  const seed = (Math.round(x) * 73 + Math.round(y) * 37 + sim.day) % 1000;
  let R = radius;
  if (kind === 'continent') R = clamp(radius * 4, 30, 160);
  else if (kind === 'island') R = clamp(radius * 1.4, 4, 40);
  else if (kind === 'mountain') R = clamp(radius * 1.2, 4, 40);
  // Peninsula: from the nearest land toward the point.
  let ax = x;
  let ay = y;
  if (kind === 'peninsula') {
    let best = -1;
    let bd = Infinity;
    const r = Math.ceil(clamp(radius * 5, 10, 90));
    for (let dy = -r; dy <= r; dy++) {
      const yy = Math.round(y) + dy;
      if (yy < 1 || yy >= h - 1) continue;
      for (let dx = -r; dx <= r; dx++) {
        const i = yy * w + mod(Math.round(x) + dx, w);
        if (world.elevation[i] < 0) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    }
    if (best < 0) return false;
    ax = best % w;
    ay = Math.floor(best / w);
  }
  const reach = Math.ceil(kind === 'peninsula' ? world.dist(ax, ay, x, y) + radius + 4 : R * 1.35 + 2);
  const ox = kind === 'peninsula' ? (ax + x) / 2 : x;
  const oy = kind === 'peninsula' ? (ay + y) / 2 : y;
  const cx = mod(Math.round(ox), w);
  const cy = clamp(Math.round(oy), 0, h - 1);
  let touched = 0;
  // Segment of the peninsula, in the wrapped frame.
  let pdx = x - ax;
  if (pdx > w / 2) pdx -= w;
  if (pdx < -w / 2) pdx += w;
  const pdy = y - ay;
  const plen = Math.max(1, Math.hypot(pdx, pdy));
  for (let dy = -reach; dy <= reach; dy++) {
    const yy = cy + dy;
    if (yy < 1 || yy >= h - 1) continue;
    for (let dx = -reach; dx <= reach; dx++) {
      const i = yy * w + mod(cx + dx, w);
      const px = ox + dx;
      const py = oy + dy;
      const n = fbm(px / 14, py / 14, seed);
      const e = world.elevation[i];
      switch (kind) {
        case 'continent':
        case 'island': {
          const d = Math.hypot(dx, dy) / R;
          // A ragged coast: noise eats into the disc.
          const mask = 1 - d + (n - 0.5) * 0.7;
          if (mask <= 0) continue;
          const peak = (kind === 'continent' ? 900 : 350) * (0.5 + strength);
          const target = 6 + mask * peak * (0.6 + 0.8 * fbm(px / 30, py / 30, seed + 11));
          if (e < target) {
            world.elevation[i] = e < 0 ? Math.max(target * Math.min(1, mask * 3), 2) : e + (target - e) * Math.min(1, mask * 2);
            touched++;
          }
          break;
        }
        case 'mountain': {
          const d = Math.hypot(dx, dy) / R;
          if (d >= 1) continue;
          // Ridges along a direction given by the noise.
          const ridge = 1 - Math.abs(fbm(px / 9, py / 9, seed + 5) * 2 - 1);
          const lift = Math.pow(1 - d * d, 2) * (900 + 2600 * strength) * (0.45 + 0.75 * ridge);
          world.elevation[i] = Math.max(e, 0) + lift * (e < 0 ? 0.6 : 1);
          touched++;
          break;
        }
        case 'plain': {
          const d = Math.hypot(dx, dy) / R;
          if (d >= 1 || e < 0) continue;
          const target = 60 + 90 * n;
          world.elevation[i] = e + (target - e) * falloff(d * R, R) * Math.min(1, 0.4 + strength);
          touched++;
          break;
        }
        case 'beach': {
          const d = Math.hypot(dx, dy) / R;
          if (d >= 1) continue;
          if (e >= 0 && e < 120 && world.coastal(i)) {
            world.elevation[i] = 1 + 4 * n;
            touched++;
          } else if (e < 0 && e > -60) {
            world.elevation[i] = -2 - 8 * n;
            touched++;
          }
          break;
        }
        case 'lake': {
          const d = Math.hypot(dx, dy) / R;
          if (d >= 1 || e < 0) continue;
          // A basin below the rim (the spring fills it).
          world.elevation[i] = Math.max(1, e - falloff(d * R, R) * (40 + 120 * strength));
          touched++;
          break;
        }
        case 'peninsula': {
          // Distance to the segment from the coast to the point.
          let qx = px - ax;
          if (qx > w / 2) qx -= w;
          if (qx < -w / 2) qx += w;
          const qy = py - ay;
          const t = clamp((qx * pdx + qy * pdy) / (plen * plen), 0, 1);
          const dist = Math.hypot(qx - pdx * t, qy - pdy * t);
          const width = Math.max(2, radius * (1 - 0.5 * t)) * (0.8 + 0.5 * n);
          if (dist >= width) continue;
          const target = 8 + (1 - dist / width) * (120 + 260 * strength) * (1 - 0.4 * t);
          if (e < target) {
            world.elevation[i] = target;
            touched++;
          }
          break;
        }
      }
    }
  }
  if (touched === 0) return false;
  if (kind === 'lake') addSpring(sim, x, y);
  world.hydrologyStale = true;
  afterTerrainChange(sim, cx - reach, cy - reach, cx + reach, cy + reach);
  return true;
}

/**
 * A planet of water only: every land sinks into the ocean (for the player to raise new ones).
 * Called on a fresh world, before any people exist.
 */
export function drownWorld(world: { w: number; h: number; elevation: Float32Array; cover: Uint8Array; river: Uint8Array; landuse: Uint8Array; owner: Uint16Array | Uint8Array | Int32Array; fertility: Uint8Array; deposit: Uint8Array }, seed: number): void {
  const n = world.w * world.h;
  for (let i = 0; i < n; i++) {
    const x = i % world.w;
    const y = (i / world.w) | 0;
    const depth = 900 + 2600 * fbm(x / 60, y / 60, seed);
    world.elevation[i] = -depth;
    world.cover[i * 4] = 0;
    world.cover[i * 4 + 1] = depth < 1200 ? Biome.SHELF : Biome.OCEAN;
    world.cover[i * 4 + 2] = 0;
    world.cover[i * 4 + 3] = 0;
    world.river[i * 2] = 0;
    world.river[i * 2 + 1] = 0;
    world.landuse[i * 4] = 0;
    world.landuse[i * 4 + 1] = 0;
    world.landuse[i * 4 + 2] = 0;
    world.landuse[i * 4 + 3] = 0;
    world.owner[i] = 0;
    world.fertility[i] = 0;
    world.deposit[i * 2] = 0;
    world.deposit[i * 2 + 1] = 0;
  }
}

/**
 * Glaciers and ice caps: reduced (only the coldest ice stays) or removed (ice gives way to
 * tundra, which people can settle). `mode` 1 reduce, 2 remove. Returns the tiles that melted.
 */
export function meltIce(sim: Simulation, mode: number, x0 = 0, y0 = 0, x1 = sim.world.w - 1, y1 = sim.world.h - 1): number {
  const world = sim.world;
  let n = 0;
  for (let y = Math.max(0, y0); y <= Math.min(world.h - 1, y1); y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = y * world.w + mod(xx, world.w);
      if (world.cover[i * 4 + 1] !== Biome.ICE) continue;
      if (mode === 1 && world.tempMean(i) < -14) continue;
      world.cover[i * 4 + 1] = Biome.TUNDRA;
      if (world.fertility[i] < 25) world.fertility[i] = 25;
      n++;
    }
  }
  if (n > 0) world.markDirty('cover', x0, Math.max(0, y0), x1, Math.min(world.h - 1, y1));
  return n;
}

/** Glaciers come back where the climate makes them (the "keep" option after a melt). */
export function restoreIce(sim: Simulation): void {
  const world = sim.world;
  const b = world.buffers();
  assignCover(b, sim.coverNoise, 0, 0, world.w - 1, world.h - 1, { resetForest: false, resetFertility: false });
  world.markAllDirty('cover');
}
