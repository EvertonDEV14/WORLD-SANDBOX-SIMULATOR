import { MinHeap } from '../core/heap';
import { clamp01, mod } from '../core/math';
import { BIOMES, Biome } from '../world/biomes';
import { ANIMALS, CROPS, CROP_COUNT, DEPOSIT_COUNT, Deposit, FOOD_GROUP_COUNT, FoodGroup, animalSuitability, cropSuitability } from '../world/resources';
import { DIST8, DX8, DY8, District, TileFlag, type World } from '../world/World';
import type { Simulation } from './Simulation';
import { emptyCatchment, type Catchment, type Settlement } from './Settlement';
import { Tech } from './tech';

/** Size (tiles) of a wild-resource cell. */
export const WILD_CELL = 4;

/** Longest distance (travel cost) over which any settlement can control land. */
export const REACH_MAX = 72;

/**
 * Wild food stocks (edible plants and game) on a coarse grid.
 *
 * Each cell holds a stock index 0..1 that regrows logistically and is drawn down by foraging and
 * hunting. Because the memory of exploitation stays in the land — not in the band that caused it —
 * hunter-gatherers that strip an area must move on, and can return once it has recovered.
 * Regrowth is evaluated lazily (closed-form logistic) only when a cell is touched.
 */
export class WildStock {
  readonly cw: number;
  readonly ch: number;
  plants: Float32Array;
  game: Float32Array;
  lastDay: Int32Array;

  constructor(world: World) {
    this.cw = Math.ceil(world.w / WILD_CELL);
    this.ch = Math.ceil(world.h / WILD_CELL);
    const n = this.cw * this.ch;
    this.plants = new Float32Array(n).fill(1);
    this.game = new Float32Array(n).fill(1);
    this.lastDay = new Int32Array(n);
  }

  cellOf(x: number, y: number): number {
    return ((y / WILD_CELL) | 0) * this.cw + ((x / WILD_CELL) | 0);
  }

  /** Brings a cell up to date with regrowth since it was last used. */
  touch(c: number, day: number): void {
    const dt = (day - this.lastDay[c]) / 365;
    if (dt <= 0) return;
    this.lastDay[c] = day;
    const p = this.plants[c];
    if (p < 0.999) this.plants[c] = 1 / (1 + (1 / Math.max(0.03, p) - 1) * Math.exp(-1.0 * dt));
    const g = this.game[c];
    if (g < 0.999) this.game[c] = 1 / (1 + (1 / Math.max(0.03, g) - 1) * Math.exp(-0.55 * dt));
  }
}

/** Radius (tiles) of the land a pre-state settlement works, by way of life and size. */
export function territoryRadius(pop: number, nomadic: boolean): number {
  if (nomadic) return 7.5;
  return Math.min(13.5, 6 + 0.9 * Math.log2(pop / 60 + 1));
}

/**
 * How far (in travel cost) a settlement controls land. Villages work the fields they can walk to;
 * once states administer provinces, towns govern a whole hinterland, and railways and roads
 * stretch that reach further — so territories become contiguous countries with frontiers.
 */
export function reachOf(s: Settlement, pop: number): number {
  // Travel cost grows over hills and around water, so the reach exceeds the plain radius a little.
  if (s.nomadic) return 8.6;
  let r = territoryRadius(pop, false) * 1.12;
  const k = s.tech;
  if (k[Tech.LAW]) r = Math.max(r, 11 + 2.5 * Math.log2(pop / 1000 + 1));
  if (k[Tech.FEUDALISM]) r = Math.max(r, 16 + 4 * Math.log2(pop / 1000 + 1));
  if (k[Tech.RAILWAY]) r *= 1.35;
  if (k[Tech.COMBUSTION]) r *= 1.25;
  return Math.min(r, REACH_MAX);
}

/** Extra pull of big settlements on the land between them and smaller neighbours. */
function sizeBonus(s: Settlement): number {
  if (s.nomadic) return 0;
  return Math.min(10, 1.5 * Math.log2(s.population() / 500 + 1));
}

// ───────────────────────────── territory assignment ─────────────────────────────

let heap = new MinHeap(4096);
let costBuf = new Float32Array(0);
let srcBuf = new Int32Array(0);
const limitById = new Float32Array(65536);

/**
 * Re-assigns land in a rectangle to the settlement that reaches it most cheaply (multi-source
 * Dijkstra over terrain: mountains and water are costly, open sea blocks). Only tiles inside the
 * write rectangle change owner; the search runs over a margin so that claims from outside are
 * respected. `exclude` settlements are treated as absent (they are leaving or gone).
 */
export function recomputeTerritory(sim: Simulation, rx0: number, ry0: number, rx1: number, ry1: number, exclude = -1): void {
  const world = sim.world;
  const { w, h } = world;
  ry0 = Math.max(0, Math.floor(ry0));
  ry1 = Math.min(h - 1, Math.ceil(ry1));
  rx0 = Math.floor(rx0);
  rx1 = Math.ceil(rx1);
  if (rx1 - rx0 + 1 >= w) {
    rx0 = 0;
    rx1 = w - 1;
  }
  // Margin: the largest reach of any settlement that could reach into the rectangle.
  let margin = 8;
  const day = sim.day;
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.id === exclude || (s.travel && day < s.travel.end)) continue;
    if (s.reach <= margin) continue;
    const dx = Math.abs(world.dist(s.x, 0, (rx0 + rx1) / 2, 0)) - (rx1 - rx0) / 2;
    const dy = Math.abs(s.y - (ry0 + ry1) / 2) - (ry1 - ry0) / 2;
    if (dx <= s.reach + 2 && dy <= s.reach + 2) margin = Math.max(margin, s.reach + 2);
  }
  margin = Math.ceil(margin);
  let ex0 = rx0 - margin;
  let ew = rx1 - rx0 + 1 + 2 * margin;
  const global = ew >= w;
  if (global) {
    ex0 = 0;
    ew = w;
  }
  const ey0 = Math.max(0, ry0 - margin);
  const ey1 = Math.min(h - 1, ry1 + margin);
  const eh = ey1 - ey0 + 1;
  const n = ew * eh;
  if (costBuf.length < n) {
    costBuf = new Float32Array(n);
    srcBuf = new Int32Array(n);
  }
  const cost = costBuf;
  const src = srcBuf;
  cost.fill(Infinity, 0, n);
  src.fill(-1, 0, n);
  heap.clear();
  const local = (x: number, y: number): number => {
    let lx = global ? mod(x, w) : x - ex0;
    if (!global) {
      // Bring x into the window, accounting for the wrap of the planet.
      if (lx < 0 || lx >= ew) lx = mod(x - ex0, w);
      if (lx < 0 || lx >= ew) return -1;
    }
    const ly = y - ey0;
    if (ly < 0 || ly >= eh) return -1;
    return ly * ew + lx;
  };
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.id === exclude || (s.travel && day < s.travel.end)) continue;
    const sx = mod(Math.round(s.x), w);
    const sy = Math.round(s.y);
    const li = local(sx, sy);
    if (li < 0) continue;
    const bonus = sizeBonus(s);
    limitById[s.id] = s.reach - bonus;
    const c0 = -bonus;
    if (c0 < cost[li]) {
      cost[li] = c0;
      src[li] = s.id;
      heap.push(c0, li);
    }
  }
  const elev = world.elevation;
  const cover = world.cover;
  while (heap.size > 0) {
    const li = heap.pop();
    const key = heap.lastKey;
    if (key > cost[li]) continue;
    const sid = src[li];
    const limit = limitById[sid];
    const ly = (li / ew) | 0;
    const lx = li - ly * ew;
    const wy = ly + ey0;
    const wx = global ? lx : mod(lx + ex0, w);
    const ea = Math.max(0, elev[wy * w + wx]);
    for (let d = 0; d < 8; d++) {
      const ny = ly + DY8[d];
      if (ny < 0 || ny >= eh) continue;
      let nx = lx + DX8[d];
      if (global) {
        if (nx < 0) nx += w;
        else if (nx >= w) nx -= w;
      } else if (nx < 0 || nx >= ew) continue;
      const nli = ny * ew + nx;
      const wi = (ny + ey0) * w + (global ? nx : mod(nx + ex0, w));
      const eb = elev[wi];
      let step: number;
      if (eb < 0 || cover[wi * 4 + 2] > 127) step = 5;
      else {
        step = 1 + Math.abs(eb - ea) / 600 + (eb > 2500 ? 0.8 : 0);
        if (cover[wi * 4 + 1] === Biome.ICE) step += 1;
      }
      const nc = key + step * DIST8[d];
      if (nc > limit || nc >= cost[nli]) continue;
      cost[nli] = nc;
      src[nli] = sid;
      heap.push(nc, nli);
    }
  }
  // Write ownership inside the rectangle.
  const owner = world.owner;
  let changed = false;
  let urbanChanged = false;
  for (let y = ry0; y <= ry1; y++) {
    for (let xx = rx0; xx <= rx1; xx++) {
      const x = mod(xx, w);
      const i = y * w + x;
      const li = local(x, y);
      let nid = li >= 0 && src[li] >= 0 ? src[li] : 0;
      if (elev[i] < 0 || cover[i * 4 + 2] > 127) nid = 0;
      const old = owner[i];
      if (old === nid) continue;
      owner[i] = nid;
      changed = true;
      // Fields of the previous owner are abandoned.
      world.landuse[i * 4] = 0;
      // Neighbourhoods nobody governs any more are not left behind on the map.
      if (nid === 0 && world.urban[i * 4] !== District.NONE) {
        world.urban.fill(0, i * 4, i * 4 + 4);
        world.landuse[i * 4 + 1] = 0;
        urbanChanged = true;
      }
    }
  }
  if (changed) {
    world.markDirty('owner', rx0, ry0, rx1, ry1);
    world.markDirty('landuse', rx0, ry0, rx1, ry1);
    if (urbanChanged) world.markDirty('urban', rx0, ry0, rx1, ry1);
  }
}

/** Re-assigns all land of the planet (used when a world is created in an advanced era). */
export function recomputeAllTerritory(sim: Simulation): void {
  recomputeTerritory(sim, 0, 0, sim.world.w - 1, sim.world.h - 1);
}

/** Takes possession of the land a settlement can reach. Returns the number of tiles it now owns nearby. */
export function claimTerritory(sim: Simulation, s: Settlement): number {
  s.reach = reachOf(s, s.population());
  const r = Math.ceil(s.reach) + 1;
  recomputeTerritory(sim, s.x - r, s.y - r, s.x + r, s.y + r);
  return countOwned(sim, s, r);
}

function countOwned(sim: Simulation, s: Settlement, r: number): number {
  const world = sim.world;
  let n = 0;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) if (world.owner[y * world.w + mod(cx + dx, world.w)] === s.id) n++;
  }
  return n;
}

/** Gives up the land beyond a new, smaller reach. */
export function shrinkTerritory(sim: Simulation, s: Settlement, radius: number): void {
  const old = Math.ceil(Math.max(s.reach, radius)) + 1;
  s.reach = radius;
  recomputeTerritory(sim, s.x - old, s.y - old, s.x + old, s.y + old);
}

/** Gives up all land and erases the settlement's footprint (fields, built-up ground). */
export function releaseTerritory(sim: Simulation, s: Settlement, keepRuins = false): void {
  const world = sim.world;
  const { w, h } = world;
  const ri = Math.ceil(Math.max(s.reach, s.radius, 14)) + 1;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  for (let dy = -ri; dy <= ri; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -ri; dx <= ri; dx++) {
      const i = y * w + mod(cx + dx, w);
      if (world.owner[i] !== s.id) continue;
      world.owner[i] = 0;
      world.landuse[i * 4] = 0;
      if (!keepRuins) world.landuse[i * 4 + 1] = 0;
      else world.landuse[i * 4 + 1] = Math.round(world.landuse[i * 4 + 1] * 0.45);
      // Ruins are kept as a list of places (sim.ruins), not as live districts on the map.
      if (world.urban[i * 4] !== District.NONE) world.urban.fill(0, i * 4, i * 4 + 4);
    }
  }
  world.markDirty('owner', cx - ri, cy - ri, cx + ri, cy + ri);
  world.markDirty('landuse', cx - ri, cy - ri, cx + ri, cy + ri);
  world.markDirty('urban', cx - ri, cy - ri, cx + ri, cy + ri);
  // Neighbours may take over the vacated land.
  recomputeTerritory(sim, cx - ri, cy - ri, cx + ri, cy + ri, s.id);
}

// ───────────────────────────── what the land offers ─────────────────────────────

/** Extra water (mm/year) crops get from a river: natural floodplain, more with irrigation. */
function riverWater(world: World, x: number, y: number, irrigation: boolean): number {
  const i = y * world.w + x;
  if (world.river[i * 2 + 1] > 0) return irrigation ? 800 : 380;
  const reach = irrigation ? 2 : 1;
  let best = 0;
  for (let dy = -reach; dy <= reach; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= world.h) continue;
    for (let dx = -reach; dx <= reach; dx++) {
      const j = yy * world.w + mod(x + dx, world.w);
      if (world.river[j * 2 + 1] > 0 || world.cover[j * 4 + 2] > 127) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        best = Math.max(best, irrigation ? (d === 1 ? 600 : 400) : 150);
      }
    }
  }
  return best;
}

/** Best staple yield (rations per cultivated tile-year) on a tile for a set of known crops. */
export function tileFarmYield(world: World, i: number, crops: Uint8Array, irrigation: boolean): number {
  const b = world.cover[i * 4 + 1];
  if (b === Biome.ICE || b === Biome.ALPINE || b === Biome.MANGROVE || b <= Biome.LAKE) return 0;
  if (b === Biome.WETLAND && !crops[1]) return 0;
  const x = i % world.w;
  const y = (i / world.w) | 0;
  const t = world.tempMean(i);
  const p = world.precip(i);
  const water = riverWater(world, x, y, irrigation);
  const fert = world.fertility[i] / 255;
  let best = 0;
  for (let c = 0; c < CROP_COUNT; c++) {
    if (!crops[c]) continue;
    const def = CROPS[c];
    if (def.fibre || (def.group !== FoodGroup.GRAIN && def.group !== FoodGroup.TUBER)) continue;
    const yv = def.yield * cropSuitability(def, t, p, water);
    if (yv > best) best = yv;
  }
  return best * (0.4 + 0.8 * fert);
}

const MAX_CELLS = 4096;
const SCRATCH_CELL = new Int32Array(MAX_CELLS);
const SCRATCH_PLANTS = new Float32Array(MAX_CELLS);
const SCRATCH_GAME = new Float32Array(MAX_CELLS);
/** Arable entries kept per settlement (the best ones). */
const MAX_ARABLE = 1500;

/** Recomputes what the settlement's territory offers. */
export function computeCatchment(sim: Simulation, s: Settlement): Catchment {
  const world = sim.world;
  const wild = sim.wild;
  const { w, h } = world;
  const c = emptyCatchment();
  const ri = Math.ceil(Math.max(s.reach, s.radius)) + 1;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  const irrigation = s.tech[Tech.IRRIGATION] === 1;
  const farming = s.tech[Tech.AGRICULTURE] === 1;
  const elev = world.elevation;
  const cover = world.cover;
  const owner = world.owner;
  const flags = world.tileFlags;
  const urban = world.urban;

  // ── pass 1, every tile: size, water, minerals ──
  let stoneTiles = 0;
  let riverTiles = 0;
  const deposits = new Float32Array(DEPOSIT_COUNT);
  for (let dy = -ri; dy <= ri; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    const up = y > 0 ? -w : 0;
    const dn = y < h - 1 ? w : 0;
    for (let dx = -ri; dx <= ri; dx++) {
      const x = mod(cx + dx, w);
      const i = y * w + x;
      if (owner[i] !== s.id) continue;
      c.tiles++;
      const rsize = world.river[i * 2 + 1];
      if (rsize > 0) {
        riverTiles++;
        c.fishMSY += 1 + (rsize / 255) * 4;
        c.freshWater = true;
        if (rsize > c.river) c.river = rsize;
      }
      const jl = x > 0 ? i - 1 : i + w - 1;
      const jr = x < w - 1 ? i + 1 : i - w + 1;
      const ju = i + up;
      const jd = i + dn;
      if (elev[jl] < 0 || elev[jr] < 0 || elev[ju] < 0 || elev[jd] < 0) {
        c.fishMSY += 4.5;
        c.coastal = true;
      }
      if (cover[jl * 4 + 2] > 127 || cover[jr * 4 + 2] > 127 || cover[ju * 4 + 2] > 127 || cover[jd * 4 + 2] > 127) {
        c.fishMSY += 3.5;
        c.freshWater = true;
      }
      if (elev[i] > 260 || cover[i * 4 + 1] === Biome.ALPINE) stoneTiles++;
      const dep = world.deposit[i * 2];
      if (dep !== 0) deposits[dep] += world.deposit[i * 2 + 1];
    }
  }

  // ── pass 2, sampled for large territories: vegetation, game, fields, pasture ──
  const stride = ri > 44 ? 3 : ri > 22 ? 2 : 1;
  const wgt = stride * stride;
  let nCells = 0;
  let lastCell = -1;
  let lastIdx = -1;
  const arable: { i: number; y: number; v: number }[] = [];
  const woods: { i: number; d: number }[] = [];
  let wood = 0;
  let pasture = 0;
  for (let dy = -ri; dy <= ri; dy += stride) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -ri; dx <= ri; dx += stride) {
      const x = mod(cx + dx, w);
      const i = y * w + x;
      if (owner[i] !== s.id) continue;
      const biome = BIOMES[cover[i * 4 + 1]];
      const forest = cover[i * 4] / 255;
      const burnt = world.landuse[i * 4 + 2] / 255;
      const district = urban[i * 4];
      const built = district !== District.NONE && district !== District.PARK;
      const protectedTile = (flags[i] & TileFlag.PROTECTED) !== 0;
      // Wild foods scale with how intact the vegetation is.
      const veg = built ? 0.05 : (0.55 + 0.45 * Math.min(1, forest / Math.max(0.05, biome.forest))) * (1 - 0.8 * burnt);
      const plants = biome.plants * veg * wgt;
      const game = biome.game * veg * wgt * (protectedTile ? 0.5 : 1);
      const cell = wild.cellOf(x, y);
      if (cell !== lastCell) {
        lastCell = cell;
        lastIdx = -1;
        for (let k = nCells - 1; k >= 0 && k >= nCells - 64; k--) {
          if (SCRATCH_CELL[k] === cell) {
            lastIdx = k;
            break;
          }
        }
        if (lastIdx < 0 && nCells < MAX_CELLS) {
          lastIdx = nCells++;
          SCRATCH_CELL[lastIdx] = cell;
          SCRATCH_PLANTS[lastIdx] = 0;
          SCRATCH_GAME[lastIdx] = 0;
        }
      }
      if (lastIdx >= 0) {
        SCRATCH_PLANTS[lastIdx] += plants;
        SCRATCH_GAME[lastIdx] += game;
      }
      c.plantsMSY += plants;
      c.gameMSY += game;
      if (built || protectedTile) continue;
      const dist = Math.hypot(dx, dy);
      if (farming) {
        const yv = tileFarmYield(world, i, s.crops, irrigation);
        if (yv >= 260) arable.push({ i, y: yv, v: yv / (1 + 0.07 * dist) });
      }
      if (forest > 0.22) {
        woods.push({ i, d: dist });
        wood += forest * wgt;
      }
      pasture += biome.pasture * (0.5 + 0.5 * (world.fertility[i] / 255)) * (1 - forest * 0.6) * wgt;
    }
  }

  c.cells = SCRATCH_CELL.slice(0, nCells);
  c.cellPlants = SCRATCH_PLANTS.slice(0, nCells);
  c.cellGame = SCRATCH_GAME.slice(0, nCells);
  arable.sort((a, b) => b.v - a.v);
  const na = Math.min(arable.length, MAX_ARABLE);
  c.arable = new Int32Array(na);
  c.arableYield = new Float32Array(na);
  c.arableWeight = new Float32Array(na);
  for (let j = 0; j < na; j++) {
    c.arable[j] = arable[j].i;
    c.arableYield[j] = arable[j].y;
    c.arableWeight[j] = wgt;
    c.arableTiles += wgt;
  }
  // Camps take wood wherever it is handy; villages work outwards from home.
  if (!s.nomadic) woods.sort((a, b) => a.d - b.d);
  c.woodTiles = new Int32Array(woods.length);
  for (let j = 0; j < woods.length; j++) c.woodTiles[j] = woods[j].i;
  c.woodStride = stride;
  c.wood = wood;
  c.pasture = pasture;
  c.stone = clamp01(0.15 + stoneTiles / 14 + deposits[Deposit.LIMESTONE] / 600);
  c.clay = clamp01(riverTiles / 6 + deposits[Deposit.CLAY] / 300 + 0.05);
  c.deposits = deposits;

  // Climate at the settlement itself.
  const ci = cy * w + mod(cx, w);
  c.tMean = world.tempMean(ci);
  const amp = world.tempAmp(ci);
  c.tCold = c.tMean - amp;
  c.tWarm = c.tMean + amp;
  c.precip = world.precip(ci);
  const oasis = c.river > 0 ? 28 : 0;
  c.growSum = 0;
  for (let m = 0; m < 12; m++) {
    const yf = (m + 0.5) / 12;
    const tm = world.tempAt(ci, yf);
    const pm = world.precipAt(ci, yf) + oasis;
    const g = clamp01((tm - 3) / 9) * clamp01(pm / 38);
    c.grow[m] = g;
    c.growSum += g;
  }

  // Composition of the harvest by food group.
  c.cropMix = new Float32Array(FOOD_GROUP_COUNT);
  if (farming) {
    let grain = 0;
    let tuber = 0;
    let veg = false;
    let fruit = false;
    for (let cr = 0; cr < CROP_COUNT; cr++) {
      if (!s.crops[cr]) continue;
      const def = CROPS[cr];
      const suit = cropSuitability(def, c.tMean, c.precip, c.river > 0 ? 380 : 0);
      if (suit < 0.15) continue;
      if (def.fibre) c.fibre = true;
      else if (def.group === FoodGroup.GRAIN) grain += suit * def.yield;
      else if (def.group === FoodGroup.TUBER) tuber += suit * def.yield;
      else if (def.group === FoodGroup.VEGETABLE) veg = true;
      else if (def.group === FoodGroup.FRUIT) fruit = true;
    }
    const vegShare = veg ? 0.13 : 0;
    const fruitShare = fruit ? 0.08 : 0;
    const staple = 1 - vegShare - fruitShare;
    const tot = grain + tuber;
    c.cropMix[FoodGroup.GRAIN] = tot > 0 ? (staple * grain) / tot : staple;
    c.cropMix[FoodGroup.TUBER] = tot > 0 ? (staple * tuber) / tot : 0;
    c.cropMix[FoodGroup.VEGETABLE] = vegShare;
    c.cropMix[FoodGroup.FRUIT] = fruitShare;
  }
  s.catchment = c;
  s.catchmentDay = sim.day;
  return c;
}

/**
 * How many people a site could feed (rations/year ÷ 12), judged with a given set of skills.
 * Used when a group looks for somewhere to settle. Samples the disc sparsely for speed.
 */
export function siteQuality(sim: Simulation, x: number, y: number, radius: number, s: Settlement): number {
  const world = sim.world;
  const wild = sim.wild;
  const { w, h } = world;
  const r = Math.ceil(radius);
  let food = 0;
  let free = 0;
  let total = 0;
  let water = false;
  const fishing = s.tech[Tech.FISHING] === 1;
  const farming = s.tech[Tech.AGRICULTURE] === 1;
  const irrigation = s.tech[Tech.IRRIGATION] === 1;
  for (let dy = -r; dy <= r; dy += 2) {
    const yy = y + dy;
    if (yy < 0 || yy >= h) continue;
    for (let dx = -r; dx <= r; dx += 2) {
      if (dx * dx + dy * dy > radius * radius) continue;
      total++;
      const xx = mod(x + dx, w);
      const i = yy * w + xx;
      if (world.elevation[i] < 0) {
        if (Math.abs(dx) <= 3 && Math.abs(dy) <= 3) food += fishing ? 5 : 1.5;
        continue;
      }
      if (world.owner[i] !== 0 && world.owner[i] !== s.id) continue;
      free++;
      const biome = BIOMES[world.cover[i * 4 + 1]];
      const cell = wild.cellOf(xx, yy);
      food += biome.plants * (0.4 + 0.6 * wild.plants[cell]) + biome.game * (0.4 + 0.6 * wild.game[cell]);
      if (world.river[i * 2 + 1] > 0) {
        water = true;
        food += fishing ? 3 : 1;
      }
      if (world.cover[i * 4 + 2] > 127) water = true;
      if (farming) food += tileFarmYield(world, i, s.crops, irrigation) * 0.02;
    }
  }
  if (total === 0 || free / total < 0.45) return 0;
  // Each sample stands for four tiles.
  let q = (food * 4) / 12;
  if (!water) q *= 0.6;
  return q;
}

/** Whether a group can walk (or paddle) from A to B: counts water tiles along the straight line. */
export function routeOpen(sim: Simulation, x0: number, y0: number, x1: number, y1: number, maxWater: number): boolean {
  const world = sim.world;
  let dx = x1 - x0;
  if (dx > world.w / 2) dx -= world.w;
  else if (dx < -world.w / 2) dx += world.w;
  const dy = y1 - y0;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)));
  let water = 0;
  for (let k = 1; k < steps; k++) {
    const x = mod(Math.round(x0 + (dx * k) / steps), world.w);
    const y = Math.round(y0 + (dy * k) / steps);
    if (y < 0 || y >= world.h) return false;
    const i = y * world.w + x;
    if (world.elevation[i] < 0 || world.cover[i * 4 + 2] > 127) {
      if (++water > maxWater) return false;
    }
  }
  return true;
}

/** Wild ancestors of domesticable species present in the settlement's territory. */
export function nativeSpecies(sim: Simulation, s: Settlement): { crops: number[]; animals: number[] } {
  const world = sim.world;
  const crops = new Set<number>();
  const animals = new Set<number>();
  const r = Math.ceil(Math.min(Math.max(s.radius, s.reach), 24));
  const step = r > 14 ? 3 : 2;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  for (let dy = -r; dy <= r; dy += step) {
    const y = cy + dy;
    if (y < 0 || y >= world.h) continue;
    for (let dx = -r; dx <= r; dx += step) {
      const x = mod(cx + dx, world.w);
      if (world.owner[y * world.w + x] !== s.id) continue;
      for (let c = 0; c < CROP_COUNT; c++) if (!crops.has(c) && sim.species.cropNative(c, x, y)) crops.add(c);
      for (let a = 0; a < ANIMALS.length; a++) if (!animals.has(a) && sim.species.animalNative(a, x, y)) animals.add(a);
    }
  }
  return { crops: Array.from(crops), animals: Array.from(animals) };
}

/** True when a crop can be grown at the settlement's site. */
export function cropViable(s: Settlement, crop: number): boolean {
  const c = s.catchment;
  if (!c) return false;
  return cropSuitability(CROPS[crop], c.tMean, c.precip, c.river > 0 ? 380 : 0) >= 0.2;
}

export function animalViable(s: Settlement, animal: number): boolean {
  const c = s.catchment;
  if (!c) return false;
  return animalSuitability(ANIMALS[animal], c.tMean, c.precip) >= 0.2;
}
