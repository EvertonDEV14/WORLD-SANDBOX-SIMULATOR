import { MinHeap } from '../core/heap';
import { clamp, clamp01, mod } from '../core/math';
import { hash3 } from '../core/rng';
import { DX8, DY8, District, TileFlag } from '../world/World';
import type { Simulation } from './Simulation';
import { Landmark, type Settlement } from './Settlement';
import { Tech, eraOf } from './tech';
import { Good } from './types';

/**
 * Cities as urban fabric.
 *
 * Small villages are drawn house by house. Once a settlement becomes a town, it is laid out on
 * the map as a set of built-up tiles (1 km² each), every one with a district (historic centre,
 * residential, commercial, financial centre, industry, port, airport, park, slum…), a density, a
 * level of wealth and the era in which it was built. The layout is recomputed as the city grows,
 * shrinks, gets richer or poorer: historic centres stay, new neighbourhoods are built in the
 * style of their time, poor fast-growing cities sprawl into slums, shrinking ones decay.
 * Only dry, reasonably flat land can be built on.
 */

/** Population from which a settlement is drawn as a town instead of individual houses. */
export const URBAN_MIN_POP = 1200;

export function urbanMode(s: Settlement): boolean {
  return !s.nomadic && s.population() >= URBAN_MIN_POP;
}

/**
 * Built-up tiles (≈ km²) of a town. Small towns are spread out — houses with yards and gardens —
 * and big cities are denser, so the area grows like pop^0.6: about 3 tiles at 1,200 people, 12 at
 * 13,000, 40 at 100,000 and 160 at a million. Modern, richer cities sprawl a little more.
 */
export function urbanTilesFor(pop: number, era: number, wealth: number): number {
  const sprawl = era >= 10 ? 1.2 + 0.3 * wealth : era >= 9 ? 1.1 : 1;
  return clamp(Math.round(0.04 * Math.pow(Math.max(1, pop), 0.6) * sprawl), 1, 4000);
}

const heap = new MinHeap(1024);

/** Rebuilds the urban layout of a town. */
export function layoutCity(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const { w, h } = world;
  const pop = s.population();
  const era = eraOf(s.tech);
  const wealth = clamp01(s.econ.wealth);
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  s.urbanDay = sim.day;
  const ci = cy * w + mod(cx, w);
  // Collect the current fabric.
  const r0 = Math.ceil(Math.max(s.reach, 8)) + 2;
  const existing: number[] = [];
  for (let dy = -r0; dy <= r0; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -r0; dx <= r0; dx++) {
      const i = y * w + mod(cx + dx, w);
      if (world.owner[i] === s.id && world.urban[i * 4] !== District.NONE) existing.push(i);
    }
  }
  if (!urbanMode(s)) {
    for (const i of existing) clearTile(world, i);
    s.urbanTiles = 0;
    if (existing.length > 0) markAll(sim, cx, cy, r0);
    return;
  }
  const want = urbanTilesFor(pop, era, wealth);
  // How crowded each built-up tile is: sparse in small towns, packed in big cities.
  const perTile = pop / want;
  const crowd = clamp(perTile / 6000, 0.22, 1);
  // Grow outwards from the centre over buildable land (cheapest paths first: flat, near water).
  const order: number[] = [];
  const seen = new Set<number>();
  heap.clear();
  if (world.owner[ci] === s.id && buildable(sim, ci)) heap.push(0, ci);
  seen.add(ci);
  const maxSearch = want * 6 + 50;
  while (heap.size > 0 && order.length < want + 16 && seen.size < maxSearch) {
    const i = heap.pop();
    const key = heap.lastKey;
    order.push(i);
    const x = i % w;
    const y = (i / w) | 0;
    for (let d = 0; d < 8; d += 1) {
      const ny = y + DY8[d];
      if (ny < 0 || ny >= h) continue;
      const j = ny * w + mod(x + DX8[d], w);
      if (seen.has(j)) continue;
      seen.add(j);
      if (world.owner[j] !== s.id || !buildable(sim, j)) continue;
      const slope = Math.abs(world.elevation[j] - world.elevation[i]);
      const jitter = (hash3(s.placeId, j, 7) / 4294967296) * 0.35;
      const diag = d % 2 === 1 ? 1.41 : 1;
      heap.push(key + diag * (1 + slope / 60 + jitter), j);
    }
  }
  const built = order.slice(0, want);
  const keep = new Set(built);
  // Shrinking towns: outer neighbourhoods decay for a few years, then disappear. Land that can no
  // longer be built on (flooded, under lava, a crater lake, a nature reserve) is cleared at once.
  let degraded = 0;
  for (const i of existing) {
    if (keep.has(i)) continue;
    if (!buildable(sim, i)) {
      clearTile(world, i);
      continue;
    }
    if (world.urban[i * 4] === District.DEGRADED || world.urban[i * 4] === District.AIRPORT) {
      if (sim.rng.chance(0.5)) clearTile(world, i);
      else degraded++;
      continue;
    }
    world.urban[i * 4] = District.DEGRADED;
    world.urban[i * 4 + 2] = Math.min(world.urban[i * 4 + 2], 40);
    degraded++;
  }
  // ── districts ──
  const n = built.length;
  const coastal = (i: number): boolean => {
    for (let d = 0; d < 8; d += 2) {
      const j = world.neighbor(i, d);
      if (j >= 0 && world.elevation[j] < 0) return true;
    }
    return false;
  };
  const nearWater = (i: number): boolean => {
    if (world.river[i * 2 + 1] > 0) return true;
    for (let d = 0; d < 8; d += 2) {
      const j = world.neighbor(i, d);
      if (j >= 0 && (world.elevation[j] < 0 || world.cover[j * 4 + 2] > 127)) return true;
    }
    return false;
  };
  const industrialAngle = (hash3(s.placeId, 3, 3) / 4294967296) * Math.PI * 2;
  const slumShare = s.econ.slum;
  const walled = (s.tech[Tech.CASTLES] || s.tech[Tech.MASONRY]) && pop > 3000 ? 128 : 0;
  const hasPort = s.landmarks[Landmark.PORT] > 0;
  let portTiles = 0;
  const modern = era >= 10;
  for (let k = 0; k < n; k++) {
    const i = built[k];
    const r = n > 1 ? k / (n - 1) : 0;
    const x = i % w;
    const y = (i / w) | 0;
    const old = world.urban[i * 4];
    const oldStyle = world.urban[i * 4 + 3] & 15;
    const hsh = hash3(s.placeId, i, 11) / 4294967296;
    let district: number;
    let style = era;
    if (era < 9) {
      // A compact old core; around it, houses with yards — more of them in small towns.
      district = r < clamp(perTile / 4500, 0.25, 0.7) || n < 3 ? District.OLD_TOWN : District.RES_LOW;
      if (k === 0) district = District.OLD_TOWN;
    } else {
      // Historic centres survive modernisation.
      if (old === District.OLD_TOWN && oldStyle < 9 && r < 0.2) district = District.OLD_TOWN;
      else if (modern && r < 0.035 && pop > 300000 && wealth > 0.3) district = District.CBD;
      else if (r < (modern ? 0.13 : 0.1)) district = District.COMMERCIAL;
      else if (r < 0.45) district = pop > 120000 && era >= 10 ? District.RES_HIGH : District.RES_MID;
      else district = District.RES_LOW;
      // Industry gathers on one side of town, by the water when possible.
      const ang = Math.atan2(y - s.y, mod(x - s.x + w / 2, w) - w / 2);
      const da = Math.abs(((ang - industrialAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (s.tech[Tech.INDUSTRY] && r > 0.2 && (da < 0.55 || (nearWater(i) && hsh < 0.3)) && hsh < 0.75) district = District.INDUSTRIAL;
      if (hasPort && portTiles < 2 + Math.floor(n / 150) && coastal(i) && r > 0.05) {
        district = District.PORT;
        portTiles++;
      }
      if (r > 1 - slumShare && district !== District.PORT && district !== District.INDUSTRIAL) district = District.SLUM;
      if (district !== District.CBD && hsh > (modern ? 0.955 : 0.97)) district = District.PARK;
      else if (r > 0.1 && r < 0.6 && hsh < 0.03 && pop > 50000) district = District.CIVIC;
    }
    // Neighbourhoods keep the look of the era in which they were built, until renewed.
    if (old !== District.NONE && old !== District.DEGRADED) {
      style = oldStyle;
      if (era - oldStyle >= 2 && district !== District.OLD_TOWN && sim.rng.chance(wealth * 0.12 + 0.02)) style = era;
      if (district === District.OLD_TOWN) style = Math.min(oldStyle, era);
    }
    if (district === District.CBD || district === District.RES_HIGH) style = Math.max(style, 10);
    let density = Math.round(255 * clamp((Math.pow(1 - r, 0.6) * (district === District.RES_LOW ? 0.5 : 1) + (district === District.CBD ? 0.25 : 0)) * (0.35 + 0.65 * crowd), 0.08, 1));
    if (district === District.PARK) density = 30;
    let tw = wealth + (district === District.CBD ? 0.2 : district === District.COMMERCIAL ? 0.08 : district === District.SLUM ? -0.5 : district === District.RES_LOW && wealth > 0.5 ? 0.12 : 0) + (hsh - 0.5) * 0.15;
    tw = clamp01(tw);
    world.urban[i * 4] = district;
    world.urban[i * 4 + 1] = density;
    world.urban[i * 4 + 2] = Math.round(tw * 255);
    world.urban[i * 4 + 3] = (style & 15) | (district === District.OLD_TOWN ? walled : 0);
    // Built-up ground: no fields, few trees; parks keep theirs.
    world.landuse[i * 4] = 0;
    world.landuse[i * 4 + 1] = district === District.PARK ? 90 : Math.max(120, density);
    const maxCover = district === District.PARK ? 170 : district === District.RES_LOW ? 70 : 25;
    if (world.cover[i * 4] > maxCover) world.cover[i * 4] = maxCover;
  }
  // ── airport outside the city ──
  if (s.landmarks[Landmark.AIRPORT] > 0 && n > 20) {
    const edge = built.slice(Math.floor(n * 0.85));
    let placed = 0;
    for (const i of edge) {
      if (placed >= 3) break;
      if (world.urban[i * 4] === District.PORT) continue;
      world.urban[i * 4] = District.AIRPORT;
      world.urban[i * 4 + 1] = 60;
      placed++;
    }
  }
  const before = s.urbanTiles;
  s.urbanTiles = n + degraded;
  markAll(sim, cx, cy, r0 + 2);
  // Built-up land is no longer arable or wooded: refresh what the land offers when the town grew.
  if (s.catchment && Math.abs(s.urbanTiles - before) > Math.max(2, before * 0.08)) s.catchment = null;
}

function buildable(sim: Simulation, i: number): boolean {
  const world = sim.world;
  if (world.elevation[i] < 0 || world.cover[i * 4 + 2] > 127) return false;
  if ((world.tileFlags[i] & TileFlag.PROTECTED) !== 0) return false;
  if (world.elevation[i] > 3200) return false;
  if (world.landuse[i * 4 + 3] > 0) return false;
  return true;
}

function clearTile(world: Simulation['world'], i: number): void {
  world.urban[i * 4] = 0;
  world.urban[i * 4 + 1] = 0;
  world.urban[i * 4 + 2] = 0;
  world.urban[i * 4 + 3] = 0;
  world.landuse[i * 4 + 1] = 0;
}

function markAll(sim: Simulation, cx: number, cy: number, r: number): void {
  sim.world.markDirty('urban', cx - r, cy - r, cx + r, cy + r);
  sim.world.markDirty('landuse', cx - r, cy - r, cx + r, cy + r);
  sim.world.markDirty('cover', cx - r, cy - r, cx + r, cy + r);
}

/** Removes a settlement's built-up tiles (when it is abandoned without ruins). */
export function clearCity(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const r = Math.ceil(Math.max(s.reach, 8)) + 2;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const i = y * world.w + mod(cx + dx, world.w);
      if (world.owner[i] === s.id && world.urban[i * 4] !== 0) clearTile(world, i);
    }
  }
  markAll(sim, cx, cy, r);
}

/** Notable buildings a city has, given its size, wealth, era and role. */
export function updateLandmarks(sim: Simulation, s: Settlement): void {
  const L = s.landmarks;
  const pop = s.population();
  const era = eraOf(s.tech);
  const k = s.tech;
  const wealth = s.econ.wealth;
  const p = sim.polities[s.polity];
  const isCapital = !!p && p.capital === s.id;
  const coastal = !!s.catchment && s.catchment.coastal;
  const set = (id: number, v: number): void => {
    L[id] = clamp(Math.round(v), 0, 999);
  };
  set(Landmark.PALACE, pop > 3000 || isCapital ? 1 : 0);
  set(Landmark.TEMPLE, pop > 400 ? Math.min(40, 1 + pop / 80000) : 0);
  if (k[Tech.CASTLES] && pop > 2000 && era <= 8) set(Landmark.CASTLE, 1);
  if ((k[Tech.CASTLES] || k[Tech.MASONRY]) && pop > 3000) set(Landmark.WALLS, 1);
  set(Landmark.MARKET, (k[Tech.COINAGE] || k[Tech.POTTERY]) && pop > 1000 ? Math.min(300, 1 + pop / 25000) : 0);
  // Heavy industry and the modern food chain.
  const ironAt = s.goods[Good.IRON] > 1 || s.metalAccess[2] === 1;
  set(Landmark.STEEL_MILL, k[Tech.STEEL] && pop > 30000 && ironAt ? Math.min(4, 1 + pop / 1.5e6) : 0);
  set(Landmark.FOOD_INDUSTRY, k[Tech.INDUSTRY] && pop > 20000 ? Math.min(10, 1 + pop / 600000) : 0);
  set(Landmark.DISTRIBUTION, era >= 10 && pop > 50000 ? Math.min(20, 1 + pop / 400000) : 0);
  const children = pop * 0.25;
  const p0 = p ? p.eco.literacy : 0;
  set(Landmark.SCHOOL, era >= 7 ? Math.min(600, (children * p0) / 900) : 0);
  set(Landmark.UNIVERSITY, k[Tech.UNIVERSITY] && pop > 30000 ? Math.min(12, 1 + pop / 1.5e6) : 0);
  set(Landmark.HOSPITAL, k[Tech.VACCINES] ? Math.min(200, 1 + (pop / 120000) * (0.5 + (p ? p.eco.healthcare : 0))) : pop > 5000 ? 1 : 0);
  const workers = s.econ.jobMix[14] * s.econ.workers;
  set(Landmark.FACTORY, k[Tech.INDUSTRY] ? Math.min(80, workers / 2500) : 0);
  set(Landmark.TRAIN_STATION, k[Tech.RAILWAY] && pop > 15000 && sim.hasRail(s.id) ? Math.min(10, 1 + pop / 4e6) : 0);
  set(Landmark.PORT, coastal && (k[Tech.NAVIGATION] || k[Tech.STEAM]) && pop > 15000 ? 1 : 0);
  set(Landmark.AIRPORT, k[Tech.AVIATION] && pop > 150000 ? (pop > 5e6 ? 2 : 1) : 0);
  set(Landmark.STADIUM, era >= 10 && pop > 150000 ? Math.min(8, 1 + pop / 3e6) : 0);
  set(Landmark.MALL, era >= 10 && wealth > 0.35 && pop > 80000 ? Math.min(40, 1 + pop / 500000) : 0);
  set(Landmark.SKYSCRAPER, k[Tech.SKYSCRAPERS] && pop > 300000 && wealth > 0.3 ? Math.min(400, pop / 25000) : 0);
  set(Landmark.WINDMILL, k[Tech.WATERMILL] && era <= 8 && pop < 60000 ? 1 + Math.min(4, pop / 8000) : 0);
  set(Landmark.LIGHTHOUSE, coastal && k[Tech.SAILING] && pop > 2000 ? 1 : 0);
  set(Landmark.PARKING, era >= 10 && pop > 100000 && wealth > 0.3 ? Math.min(60, pop / 250000) : 0);
  set(Landmark.PARLIAMENT, isCapital && p && p.stage >= 3 ? 1 : 0);
  set(Landmark.SPACEPORT, isCapital && k[Tech.SPACEFLIGHT] && p && p.eco.gdp > 2e11 ? 1 : 0);
  // Bridges on the roads that leave the city.
  let bridges = 0;
  for (const e of sim.roadEdges) if (e.bridges > 0 && (e.a === s.id || e.b === s.id)) bridges++;
  set(Landmark.BRIDGE, bridges);
  // One mining centre runs all the city's mines.
  set(Landmark.MINING_CENTER, s.mines.length > 0 ? 1 : 0);
}

/** Housing in towns: everybody has a roof, the poor in informal settlements. */
export function urbanHousing(s: Settlement): number {
  return 1 - s.econ.slum * 0.15;
}
