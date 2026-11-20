import { MinHeap } from '../core/heap';
import { mod } from '../core/math';
import { DIST8, DX8, DY8 } from '../world/World';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech, eraOf } from './tech';

/**
 * Roads and railways between towns.
 *
 * Each country links its towns to their nearest neighbours; links follow the cheapest path over
 * the terrain (around mountains and lakes, with short bridges over rivers and straits). Roads
 * improve with the era — tracks, paved roads, highways — and railways and high-speed lines are
 * laid between the larger cities. Links are stored as tile paths (which vehicles follow) and as
 * per-tile connection bits (which the terrain shader draws).
 */

export const RoadClass = { NONE: 0, TRACK: 1, ROAD: 2, PAVED: 3, HIGHWAY: 4 } as const;
export const ROAD_NAMES = ['', 'Trilha', 'Estrada', 'Estrada pavimentada', 'Rodovia'];

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  path: number[];
  cls: number;
  /** 0 none, 1 railway, 2 high-speed railway. */
  rail: number;
  built: number;
  /** Tiles of the path over water (bridges). */
  bridges: number;
}

export interface RoadJob {
  a: number;
  b: number;
  cls: number;
  rail: number;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/** Road class a town can build with its knowledge and size. */
function roadClassFor(s: Settlement, other: Settlement): number {
  const k = s.tech;
  const big = Math.min(s.population(), other.population());
  if (k[Tech.COMBUSTION] && big > 50000) return RoadClass.HIGHWAY;
  if (k[Tech.STEAM] || k[Tech.COMBUSTION]) return RoadClass.PAVED;
  if (k[Tech.WHEEL] && (k[Tech.LAW] || k[Tech.MASONRY])) return RoadClass.ROAD;
  if (k[Tech.WHEEL]) return RoadClass.TRACK;
  return RoadClass.NONE;
}

function railFor(s: Settlement, other: Settlement): number {
  const k = s.tech;
  const big = Math.min(s.population(), other.population());
  if (k[Tech.HIGH_SPEED_RAIL] && big > 1e6) return 2;
  if (k[Tech.RAILWAY] && big > 20000) return 1;
  return 0;
}

/** Yearly: plans links for a country's towns (nearest neighbours, plus rail between large cities). */
export function planRoads(sim: Simulation, countryId: number): void {
  const p = sim.polities[countryId];
  if (!p || !p.alive || p.stage < 2) return;
  const towns = p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive && !s.nomadic && s.population() >= 300 && s.occupiedBy < 0);
  if (towns.length < 2) return;
  const maxDist = (s: Settlement): number => (s.tech[Tech.COMBUSTION] ? 160 : s.tech[Tech.RAILWAY] ? 120 : s.tech[Tech.LAW] ? 70 : 45);
  for (const s of towns) {
    if (roadClassFor(s, s) === RoadClass.NONE) continue;
    const near = towns
      .filter((o) => o !== s)
      .map((o) => ({ o, d: sim.world.dist(s.x, s.y, o.x, o.y) }))
      .filter((e) => e.d <= maxDist(s))
      .sort((a, b) => a.d - b.d)
      .slice(0, s.population() > 100000 ? 4 : 2);
    for (const { o } of near) request(sim, s, o, roadClassFor(s, o), railFor(s, o));
  }
  // International highways between friendly neighbours' capitals.
  const cap = sim.settlements[p.capital];
  if (cap && cap.tech[Tech.COMBUSTION]) {
    for (const o of sim.polities) {
      if (!o.alive || o === p || o.stage < 3) continue;
      const r = sim.relations.get(p.id < o.id ? p.id * 65536 + o.id : o.id * 65536 + p.id);
      if (!r || !r.trade || r.war) continue;
      const oc = sim.settlements[o.capital];
      if (oc && sim.world.dist(cap.x, cap.y, oc.x, oc.y) < 220) request(sim, cap, oc, RoadClass.HIGHWAY, 0);
    }
  }
}

function request(sim: Simulation, a: Settlement, b: Settlement, cls: number, rail: number): void {
  if (cls === RoadClass.NONE && rail === 0) return;
  const key = edgeKey(a.id, b.id);
  const e = sim.roadIndex.get(key);
  // −1: no route could be found (open sea, too many bridges); not worth searching again.
  if (e === -1) return;
  if (e !== undefined) {
    const cur = sim.roadEdges[e];
    if (cur && cur.cls >= cls && cur.rail >= rail) return;
  }
  if (sim.roadQueue.some((j) => edgeKey(j.a, j.b) === key)) return;
  sim.roadQueue.push({ a: a.id, b: b.id, cls, rail });
}

const heap = new MinHeap(4096);
const MAX_NODES = 60000;
// Search state reused between calls; `stamp` marks which entries belong to the current search.
let gCost = new Float32Array(0);
let cameFrom = new Int32Array(0);
let seen = new Int32Array(0);
let stamp = 0;

/**
 * Longest stretch of water a people can bridge (tiles): none before masonry, stone arches over a
 * river or a narrow strait, then steel trusses and, in modern times, long spans. The open sea is
 * never bridged.
 */
export function bridgeSpan(s: Settlement): number {
  if (s.tech[Tech.MECHANIZATION]) return 5;
  if (s.tech[Tech.STEEL]) return 3;
  if (s.tech[Tech.MASONRY]) return 1;
  return 0;
}

/** Water a bridge may cross: lakes and shallow straits, not the open sea. */
function bridgeable(world: Simulation['world'], i: number): boolean {
  return world.cover[i * 4 + 2] > 127 || world.elevation[i] > -60;
}

/** A* over the tile grid from one town to another. */
function findPath(sim: Simulation, a: Settlement, b: Settlement): number[] | null {
  const world = sim.world;
  const { w, h } = world;
  const span = Math.max(bridgeSpan(a), bridgeSpan(b));
  if (gCost.length !== w * h) {
    gCost = new Float32Array(w * h);
    cameFrom = new Int32Array(w * h);
    seen = new Int32Array(w * h);
    stamp = 0;
  }
  stamp++;
  const start = Math.round(a.y) * w + mod(Math.round(a.x), w);
  const goal = Math.round(b.y) * w + mod(Math.round(b.x), w);
  const gx = goal % w;
  const gy = (goal / w) | 0;
  heap.clear();
  seen[start] = stamp;
  gCost[start] = 0;
  cameFrom[start] = -1;
  heap.push(0, start);
  let expanded = 0;
  const heur = (i: number): number => {
    const x = i % w;
    const y = (i / w) | 0;
    let dx = Math.abs(x - gx);
    if (dx > w / 2) dx = w - dx;
    const dy = Math.abs(y - gy);
    return Math.max(dx, dy) + 0.41 * Math.min(dx, dy);
  };
  let found = false;
  while (heap.size > 0) {
    const i = heap.pop();
    if (i === goal) {
      found = true;
      break;
    }
    if (++expanded > MAX_NODES) return null;
    const gi = gCost[i];
    const x = i % w;
    const y = (i / w) | 0;
    const ei = Math.max(0, world.elevation[i]);
    for (let d = 0; d < 8; d++) {
      const ny = y + DY8[d];
      if (ny < 0 || ny >= h) continue;
      const j = ny * w + mod(x + DX8[d], w);
      const ej = world.elevation[j];
      let cost: number;
      if (ej < 0 || world.cover[j * 4 + 2] > 127) {
        // A bridge: only where this people can build one, never across the open sea.
        if (span === 0 || !bridgeable(world, j)) continue;
        cost = 14;
      } else {
        cost = 1 + Math.abs(ej - ei) / 40 + (ej > 2200 ? 2 : 0);
        if (world.river[j * 2 + 1] > 0) cost += 1.5;
        if (world.cover[j * 4 + 3] > 120) cost += 1.5; // marsh
        if (world.urban[j * 4] !== 0) cost *= 0.7; // through towns
        if (world.roads[j * 4] !== 0) cost *= 0.55; // reuse existing roads
      }
      const ng = gi + cost * DIST8[d];
      if (seen[j] === stamp && gCost[j] <= ng) continue;
      seen[j] = stamp;
      gCost[j] = ng;
      cameFrom[j] = i;
      heap.push(ng + heur(j), j);
    }
  }
  if (!found && seen[goal] !== stamp) return null;
  const path = [goal];
  let cur = goal;
  let guard = 0;
  while (cur !== start && guard++ < 200000) {
    cur = cameFrom[cur];
    if (cur < 0) return null;
    path.push(cur);
  }
  path.reverse();
  return path;
}

/** Writes connection bits for a path into the road layer. */
function paint(sim: Simulation, path: number[], cls: number, rail: number): void {
  const world = sim.world;
  const w = world.w;
  let x0 = w;
  let x1 = 0;
  let y0 = world.h;
  let y1 = 0;
  for (let k = 0; k < path.length; k++) {
    const i = path[k];
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    for (const nb of [path[k - 1], path[k + 1]]) {
      if (nb === undefined) continue;
      const nx = nb % w;
      const ny = (nb / w) | 0;
      let dx = nx - x;
      if (dx > 1) dx -= w;
      else if (dx < -1) dx += w;
      const dy = ny - y;
      let dir = -1;
      for (let d = 0; d < 8; d++) if (DX8[d] === dx && DY8[d] === dy) dir = d;
      if (dir < 0) continue;
      if (cls > 0) {
        world.roads[i * 4] |= 1 << dir;
        world.roads[i * 4 + 1] = Math.max(world.roads[i * 4 + 1], cls);
      }
      if (rail > 0) {
        world.roads[i * 4 + 2] |= 1 << dir;
        world.roads[i * 4 + 3] = Math.max(world.roads[i * 4 + 3], rail);
      }
    }
  }
  if (x1 - x0 > w / 2) {
    x0 = 0;
    x1 = w - 1;
  }
  world.markDirty('roads', x0, y0, x1, y1);
}

/** Builds the next queued link (one A* search). */
export function buildNextRoad(sim: Simulation): void {
  const job = sim.roadQueue.shift();
  if (!job) return;
  const a = sim.settlements[job.a];
  const b = sim.settlements[job.b];
  if (!a || !b || !a.alive || !b.alive) return;
  const key = edgeKey(a.id, b.id);
  const idx = sim.roadIndex.get(key);
  if (idx === -1) return;
  let edge = idx !== undefined ? sim.roadEdges[idx] : undefined;
  if (!edge) {
    const path = findPath(sim, a, b);
    if (!path) {
      sim.roadIndex.set(key, -1);
      return;
    }
    // The longest stretch of water on the way must be within reach of the builders' bridges.
    let bridges = 0;
    let run = 0;
    let longest = 0;
    for (const i of path) {
      if (sim.world.elevation[i] < 0 || sim.world.cover[i * 4 + 2] > 127) {
        bridges++;
        run++;
        if (run > longest) longest = run;
      } else run = 0;
    }
    const span = Math.max(bridgeSpan(a), bridgeSpan(b));
    if (longest > span || bridges > span * 3) {
      sim.roadIndex.set(key, -1);
      return;
    }
    edge = { id: sim.roadEdges.length, a: a.id, b: b.id, path, cls: 0, rail: 0, built: sim.day, bridges };
    sim.roadEdges.push(edge);
    sim.roadIndex.set(key, edge.id);
  }
  edge.cls = Math.max(edge.cls, job.cls);
  edge.rail = Math.max(edge.rail, job.rail);
  paint(sim, edge.path, edge.cls, edge.rail);
  if (job.rail > 0 && (a.population() > 500000 || b.population() > 500000) && sim.rng.chance(0.3)) {
    sim.events.news(sim.day, 'build', `Inaugurada ${job.rail === 2 ? 'a linha de trem de alta velocidade' : 'a ferrovia'} entre ${a.name} e ${b.name}.`, (a.x + b.x) / 2, (a.y + b.y) / 2, 1, { country: a.polity });
  }
}

/** Whether a city is on the railway network. */
export function hasRail(sim: Simulation, sid: number): boolean {
  for (const e of sim.roadEdges) if (e.rail > 0 && (e.a === sid || e.b === sid)) return true;
  return false;
}

/** Removes links that lead to settlements that no longer exist (the asphalt stays on the map). */
export function pruneRoads(sim: Simulation): void {
  const before = sim.roadEdges.length;
  sim.roadEdges = sim.roadEdges.filter((e) => sim.settlements[e.a]?.alive && sim.settlements[e.b]?.alive);
  // Every twenty years, routes that could not be built are tried again (new bridges, new towns).
  if (sim.roadEdges.length === before && sim.year % 20 !== 0) return;
  // Forget failed searches too: towns change and new routes may open.
  sim.roadIndex.clear();
  sim.roadEdges.forEach((e, k) => {
    e.id = k;
    sim.roadIndex.set(edgeKey(e.a, e.b), k);
  });
}

/** Traffic on a link (vehicles shown per 10 tiles), from the size and wealth of its ends. */
export function traffic(sim: Simulation, e: RoadEdge): number {
  const a = sim.settlements[e.a];
  const b = sim.settlements[e.b];
  if (!a || !b) return 0;
  const era = eraOf(a.tech);
  const pop = Math.sqrt(a.population() * b.population());
  const motor = era >= 10 ? 1 : era >= 9 ? 0.25 : 0.12;
  return Math.min(30, Math.log10(pop + 10) * motor * (0.5 + a.econ.wealth + b.econ.wealth) * (e.cls >= 4 ? 2 : 1));
}

/**
 * Destroys the routes that pass through a devastated area (meteor, eruption): their tiles lose the
 * asphalt and the rails, the links are forgotten (so no vehicle runs on them) and will be planned
 * again if the towns at both ends still need them.
 */
export function cutRoads(sim: Simulation, x: number, y: number, radius: number): number {
  const world = sim.world;
  const w = world.w;
  let cut = 0;
  const keep: RoadEdge[] = [];
  for (const e of sim.roadEdges) {
    let broken = false;
    for (const i of e.path) {
      const px = i % w;
      const py = (i / w) | 0;
      if (Math.abs(py - y) > radius) continue;
      // A link is broken where its own tiles lost their surface.
      if (world.dist(px, py, x, y) <= radius && world.roads[i * 4] === 0 && world.roads[i * 4 + 2] === 0) {
        broken = true;
        break;
      }
    }
    if (broken) cut++;
    else keep.push(e);
  }
  if (cut === 0) return 0;
  sim.roadEdges = keep;
  sim.roadIndex.clear();
  sim.roadEdges.forEach((e, k) => {
    e.id = k;
    sim.roadIndex.set(e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`, k);
  });
  sim.roadQueue = sim.roadQueue.filter((j) => sim.settlements[j.a]?.alive && sim.settlements[j.b]?.alive);
  return cut;
}

/**
 * Bridges brought down by an earthquake, a flood or a battle: each bridge with water tiles within
 * `radius` falls with probability `chance`; its link is forgotten until it is rebuilt.
 * Returns how many fell.
 */
export function breakBridges(sim: Simulation, x: number, y: number, radius: number, chance: number): number {
  const world = sim.world;
  const w = world.w;
  let broken = 0;
  for (const e of sim.roadEdges) {
    if (e.bridges === 0) continue;
    let near = false;
    for (const i of e.path) {
      if (!(world.elevation[i] < 0 || world.cover[i * 4 + 2] > 127)) continue;
      if (world.dist(i % w, (i / w) | 0, x, y) <= radius) {
        near = true;
        break;
      }
    }
    if (!near || !sim.rng.chance(chance)) continue;
    // The deck goes into the water: the tiles over water lose their road and rails.
    for (const i of e.path) {
      if (!(world.elevation[i] < 0 || world.cover[i * 4 + 2] > 127)) continue;
      world.roads.fill(0, i * 4, i * 4 + 4);
      const px = i % w;
      const py = (i / w) | 0;
      world.markDirty('roads', px, py, px, py);
    }
    broken++;
    const a = sim.settlements[e.a];
    const b = sim.settlements[e.b];
    if (a && b) sim.events.add(sim.day, 'disaster', `A ponte entre ${a.name} e ${b.name} desabou.`, (a.x + b.x) / 2, (a.y + b.y) / 2, 1, a.id);
  }
  if (broken > 0) cutRoads(sim, x, y, radius);
  return broken;
}