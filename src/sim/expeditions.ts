import { clamp, mod } from '../core/math';
import { polityDisplayName, type Polity } from './country';
import { arrive, splitOff } from './migration';
import type { Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech } from './tech';
import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import { T, hasTrait } from './traits';
import { Job, Mem, Sex, TRAIT_COUNT, Trait } from './types';

/**
 * Exploring the seas.
 *
 * Peoples who build boats look beyond the horizon. A coastal town sends out a ship — dugout
 * canoes along the coast, sailing ships across seas, ocean-going navigators and steamers across
 * oceans — towards land it cannot reach on foot: another island, another continent. The first
 * voyage to a new land is an exploration (the land becomes known to the people); later voyages
 * carry settlers who found a colony of the same people and country. Long voyages in small boats
 * can be lost at sea. Colonies then exchange migrants with the mother country by ship.
 *
 * Expeditions are saved with the world; `landmass` (which island or continent each tile belongs
 * to) is derived from the terrain and recomputed when needed.
 */

export interface Expedition {
  id: number;
  polity: number;
  /** Port settlement it sailed from. */
  from: number;
  kind: 'exploracao' | 'colonia';
  /** Departure and landing points on the water, and the land tile to settle. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tx: number;
  ty: number;
  start: number;
  arrive: number;
  /** Sailors or settlers on board. */
  people: number;
  /** 0 canoe, 1 sailing ship, 2 ocean-going ship, 3 steamship. */
  ship: number;
  /** Landmass of the destination. */
  land: number;
  /** uid of the captain who leads it (0: unknown, older saves). */
  captain?: number;
  /** After a detour: the landing point it still has to reach (the current leg ends at a waypoint). */
  goal?: [number, number];
  /** Sailing back home, the course blocked by new land. */
  back?: boolean;
}

/** The captain of a voyage: a bold, curious adult of the port (seafarers and traders first). */
function pickCaptain(sim: Simulation, port: Settlement): number {
  const p = sim.people;
  let best = -1;
  let bestScore = -Infinity;
  for (const i of port.members) {
    const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (age < 20 || age > 60 || (p.flags[i] & PFlag.RULER) !== 0) continue;
    const tb = i * TRAIT_COUNT;
    const job = p.job[i];
    const score = p.traits[tb + Trait.COURAGE] + p.traits[tb + Trait.OPENNESS] * 0.8 + (job === Job.FISHER || job === Job.MERCHANT ? 40 : job === Job.SOLDIER ? 20 : 0) + (hasTrait(p, i, T.CURIOUS) ? 30 : 0) + (hasTrait(p, i, T.BRAVE) ? 25 : 0) + sim.rng.float() * 30;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best < 0 && port.aggPop() >= 2) best = sim.materialize(port, 25 + sim.rng.int(20), Sex.MALE);
  return best >= 0 ? p.uid[best] : 0;
}

/** How far each kind of ship can go (tiles) and how fast (tiles a day). */
const RANGE = [14, 70, 260, 700];
const SPEED = [0.4, 1.2, 2.5, 6];
/** Chance a long voyage is lost at sea. */
const LOSS = [0.12, 0.06, 0.03, 0.005];
export const SHIP_NAMES = ['canoas', 'um navio a vela', 'uma caravela', 'um navio a vapor'];

/** Best ship a town can build (−1: none). */
export function shipTier(s: Settlement): number {
  if (s.tech[Tech.STEAM]) return 3;
  if (s.tech[Tech.NAVIGATION]) return 2;
  if (s.tech[Tech.SAILING]) return 1;
  if (s.tech[Tech.RAFTS]) return 0;
  return -1;
}

/** Island or continent of every tile (0 = water); recomputed when the terrain was edited. */
export function landmassMap(sim: Simulation): Int32Array {
  const world = sim.world;
  if (sim.landmass && sim.landmassStamp === world.terrainVersion) return sim.landmass;
  const n = world.w * world.h;
  const out = new Int32Array(n);
  let id = 0;
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (out[i] !== 0 || world.elevation[i] < 0) continue;
    id++;
    out[i] = id;
    stack.push(i);
    while (stack.length > 0) {
      const j = stack.pop() as number;
      for (let d = 0; d < 8; d++) {
        const k = world.neighbor(j, d);
        if (k >= 0 && out[k] === 0 && world.elevation[k] >= 0) {
          out[k] = id;
          stack.push(k);
        }
      }
    }
  }
  sim.landmass = out;
  sim.landmassStamp = world.terrainVersion;
  // Coasts: land tiles beside the sea, where ships can land.
  const coast: number[] = [];
  for (let i = 0; i < n; i++) {
    if (out[i] === 0 || world.cover[i * 4 + 2] > 127) continue;
    for (let d = 0; d < 8; d += 2) {
      const k = world.neighbor(i, d);
      if (k >= 0 && world.elevation[k] < -2) {
        coast.push(i);
        break;
      }
    }
  }
  sim.coastTiles = Int32Array.from(coast);
  return out;
}

/** Open water next to a land point (a place to anchor), or null. */
function waterBeside(sim: Simulation, x: number, y: number, maxR = 4): [number, number] | null {
  const world = sim.world;
  for (let r = 1; r <= maxR; r++) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const px = mod(Math.round(x + Math.cos(a) * r), world.w);
      const py = Math.round(y + Math.sin(a) * r);
      if (py < 1 || py >= world.h - 1) continue;
      if (world.elevation[py * world.w + px] < -2) return [px + 0.5, py + 0.5];
    }
  }
  return null;
}

/** True when the straight course between two points is open water (no land in the way). */
function openCourse(sim: Simulation, x0: number, y0: number, x1: number, y1: number): boolean {
  const world = sim.world;
  let dx = x1 - x0;
  if (dx > world.w / 2) dx -= world.w;
  else if (dx < -world.w / 2) dx += world.w;
  const steps = Math.max(6, Math.ceil(Math.hypot(dx, y1 - y0) / 1.5));
  let land = 0;
  for (let k = 1; k < steps; k++) {
    const f = k / steps;
    const px = mod(Math.round(x0 + dx * f), world.w);
    const py = clamp(Math.round(y0 + (y1 - y0) * f), 0, world.h - 1);
    if (world.elevation[py * world.w + px] >= 0) land++;
  }
  // Small islets on the way are sailed around.
  return land <= Math.max(1, steps * 0.12);
}

/** Yearly: coastal peoples who can build boats send out expeditions. */
export function expeditionsYearly(sim: Simulation): void {
  const world = sim.world;
  const lm = landmassMap(sim);
  const rng = sim.rng;
  const busy = new Set(sim.expeditions.map((e) => e.polity));
  for (const pol of sim.polities) {
    if (!pol.alive || pol.stage < 1 || busy.has(pol.id)) continue;
    // The port: the biggest coastal town that builds the best ships.
    let port: Settlement | null = null;
    let tier = -1;
    for (const id of pol.settlements) {
      const s = sim.settlements[id];
      if (!s || !s.alive || s.travel || !s.catchment?.coastal) continue;
      const t = shipTier(s);
      if (t < 0) continue;
      if (t > tier || (t === tier && port && s.population() > port.population())) {
        tier = t;
        port = s;
      }
    }
    if (!port || tier < 0) continue;
    const crowded = port.population() > port.capacity * 0.85 ? 0.12 : 0;
    if (!rng.chance(0.04 + 0.04 * tier + crowded + (pol.stage >= 3 ? 0.04 : 0))) continue;
    const home = lm[Math.round(port.y) * world.w + mod(Math.round(port.x), world.w)];
    if (!pol.knownLands.includes(home) && home > 0) pol.knownLands.push(home);
    const from = waterBeside(sim, port.x, port.y);
    if (!from) continue;
    // Look for unclaimed, livable coast on another island or continent within reach.
    const range = RANGE[tier];
    const coast = sim.coastTiles;
    if (!coast || coast.length === 0) continue;
    let best: { x: number; y: number; land: number; q: number; wx: number; wy: number } | null = null;
    for (let k = 0; k < 260; k++) {
      const i = coast[rng.int(coast.length)];
      const x = i % world.w;
      const y = Math.floor(i / world.w);
      if (y < 3 || y >= world.h - 3) continue;
      const d = world.dist(port.x, port.y, x, y);
      if (d > range || d < 3) continue;
      const land = lm[i];
      if (land === 0 || land === home || world.isWater(i) || world.owner[i] !== 0) continue;
      if (world.tempMean(i) - world.tempAmp(i) < (port.tech[Tech.CLOTHING] ? -12 : 5)) continue;
      const landing = waterBeside(sim, x + 0.5, y + 0.5, 3);
      if (!landing || !openCourse(sim, from[0], from[1], landing[0], landing[1])) continue;
      const known = pol.knownLands.includes(land) ? 0.4 : 0;
      const q = world.fertility[i] / 255 + (world.hasRiver(i) ? 0.4 : 0) + known - (d / range) * 0.6;
      if (!best || q > best.q) best = { x: x + 0.5, y: y + 0.5, land, q, wx: landing[0], wy: landing[1] };
    }
    if (!best) continue;
    const explore = !pol.knownLands.includes(best.land);
    if (!explore && port.population() < 120) continue;
    const people = explore ? 6 + rng.int(10) : Math.min(80, Math.max(15, Math.round(port.population() * 0.06)));
    const dist = world.dist(from[0], from[1], best.wx, best.wy);
    const e: Expedition = {
      id: sim.nextExpeditionId++,
      polity: pol.id,
      from: port.id,
      kind: explore ? 'exploracao' : 'colonia',
      x0: from[0],
      y0: from[1],
      x1: best.wx,
      y1: best.wy,
      tx: best.x,
      ty: best.y,
      start: sim.day,
      arrive: sim.day + Math.max(3, Math.ceil(dist / SPEED[tier])),
      people,
      ship: tier,
      land: best.land,
      captain: pickCaptain(sim, port),
    };
    sim.expeditions.push(e);
    busy.add(pol.id);
    port.note(sim.day, explore ? `Partiu uma expedição em ${SHIP_NAMES[tier]} rumo ao desconhecido.` : `${people} colonos partiram em ${SHIP_NAMES[tier]} para fundar uma colônia além-mar.`);
    if (pol.stage >= 2 || explore) {
      sim.events.add(sim.day, 'found', explore ? `${port.name} envia ${SHIP_NAMES[tier]} para explorar terras além do mar.` : `${people} colonos de ${polityDisplayName(pol)} zarpam de ${port.name} para fundar uma colônia além-mar.`, from[0], from[1], explore ? 1 : 0, port.id);
    }
  }
}

/** Where a ship is now on its current leg. */
export function shipPosition(sim: Simulation, e: Expedition, day = sim.day): [number, number] {
  const world = sim.world;
  const f = clamp((day - e.start) / Math.max(1, e.arrive - e.start), 0, 1);
  let dx = e.x1 - e.x0;
  if (dx > world.w / 2) dx -= world.w;
  else if (dx < -world.w / 2) dx += world.w;
  return [mod(e.x0 + dx * f, world.w), e.y0 + (e.y1 - e.y0) * f];
}

/** Sailing days for a distance on this ship. */
function sailDays(e: Expedition, dist: number): number {
  return Math.max(2, Math.round((dist / RANGE[e.ship]) * 40));
}

/**
 * The land changed (a god raised an island, a continent, a peninsula): every ship at sea checks
 * its course. A blocked course is sailed around through a waypoint of open water; if there is no
 * way, the ship turns back to its port. Ships are never left stuck in the land.
 */
export function rerouteShips(sim: Simulation): void {
  const world = sim.world;
  for (const e of sim.expeditions) {
    if (sim.day >= e.arrive) continue;
    const [px, py] = shipPosition(sim, e);
    const here = world.idx(Math.floor(px), clamp(Math.floor(py), 0, world.h - 1));
    let sx = px;
    let sy = py;
    const onLand = world.elevation[here] >= 0;
    // Swallowed by the new land: back to the nearest open water first.
    if (onLand) {
      const w = waterBeside(sim, px, py, 12);
      if (!w) {
        e.arrive = sim.day;
        e.back = true;
        continue;
      }
      [sx, sy] = w;
    }
    const target: [number, number] = e.goal ?? [e.x1, e.y1];
    if (!onLand && openCourse(sim, sx, sy, target[0], target[1])) continue;
    // Look for a waypoint of open water from which both legs are clear.
    let best: [number, number] | null = null;
    let bestLen = Infinity;
    let dx = target[0] - sx;
    if (dx > world.w / 2) dx -= world.w;
    else if (dx < -world.w / 2) dx += world.w;
    const dy = target[1] - sy;
    const len = Math.max(4, Math.hypot(dx, dy));
    for (let k = 0; k < 48; k++) {
      const side = (k % 2 === 0 ? 1 : -1) * (0.3 + 0.12 * Math.floor(k / 2));
      const along = 0.35 + (0.3 * ((k * 7) % 5)) / 4;
      const wx = mod(sx + dx * along - (dy / len) * side * len, world.w);
      const wy = clamp(sy + dy * along + (dx / len) * side * len, 2, world.h - 3);
      const wi = world.idx(Math.floor(wx), Math.floor(wy));
      if (world.elevation[wi] >= -2) continue;
      if (!openCourse(sim, sx, sy, wx, wy) || !openCourse(sim, wx, wy, target[0], target[1])) continue;
      const total = world.dist(sx, sy, wx, wy) + world.dist(wx, wy, target[0], target[1]);
      if (total < bestLen) {
        bestLen = total;
        best = [wx, wy];
      }
    }
    if (best) {
      e.goal = target;
      e.x0 = sx;
      e.y0 = sy;
      e.x1 = best[0];
      e.y1 = best[1];
      e.start = sim.day;
      e.arrive = sim.day + sailDays(e, world.dist(sx, sy, best[0], best[1]));
    } else {
      // No passage: home again.
      const port = sim.settlements[e.from];
      const home = port ? waterBeside(sim, port.x, port.y, 6) : null;
      e.goal = undefined;
      e.back = true;
      e.x0 = sx;
      e.y0 = sy;
      if (home && openCourse(sim, sx, sy, home[0], home[1])) {
        e.x1 = home[0];
        e.y1 = home[1];
        e.start = sim.day;
        e.arrive = sim.day + sailDays(e, world.dist(sx, sy, home[0], home[1]));
      } else e.arrive = sim.day;
    }
  }
}

/** Daily: ships reach waypoints, landings or home (or are lost at sea). */
export function expeditionsDaily(sim: Simulation): void {
  if (sim.expeditions.length === 0) return;
  if (sim.shipTerrain !== sim.world.terrainVersion) {
    sim.shipTerrain = sim.world.terrainVersion;
    rerouteShips(sim);
  }
  const done: Expedition[] = [];
  for (const e of sim.expeditions) {
    if (sim.day < e.arrive) continue;
    // A waypoint: on to the landing point.
    if (e.goal && !e.back) {
      const [gx, gy] = e.goal;
      e.goal = undefined;
      e.x0 = e.x1;
      e.y0 = e.y1;
      e.x1 = gx;
      e.y1 = gy;
      e.start = sim.day;
      e.arrive = sim.day + sailDays(e, sim.world.dist(e.x0, e.y0, gx, gy));
      continue;
    }
    done.push(e);
  }
  if (done.length === 0) return;
  sim.expeditions = sim.expeditions.filter((e) => !done.includes(e));
  for (const e of done) {
    if (e.back) {
      const pol = sim.polities[e.polity];
      const port = sim.settlements[e.from];
      sim.events.add(sim.day, 'move', `${e.kind === 'colonia' ? 'O navio de colonos' : 'A expedição'}${pol ? ` de ${polityDisplayName(pol)}` : ''} encontrou terra nova no caminho, não achou passagem e voltou ao porto.`, port ? port.x : e.x1, port ? port.y : e.y1, 0, port?.id ?? 0);
      continue;
    }
    land(sim, e);
  }
}

function land(sim: Simulation, e: Expedition): void {
  const pol = sim.polities[e.polity];
  const port = sim.settlements[e.from];
  if (!pol || !pol.alive) return;
  const dist = sim.world.dist(e.x0, e.y0, e.x1, e.y1);
  const cap = e.captain ? sim.people.slotOf(e.captain) : -1;
  const captain = cap >= 0 ? sim.personName(cap) : '';
  if (sim.rng.chance(LOSS[e.ship] * Math.min(1.5, dist / RANGE[e.ship]))) {
    sim.events.add(sim.day, 'disaster', `${e.kind === 'colonia' ? 'O navio de colonos' : 'A expedição'} de ${polityDisplayName(pol)}${captain ? `, comandad${e.kind === 'colonia' ? 'o' : 'a'} por ${captain},` : ''} desapareceu no mar.`, e.x1, e.y1, 1, port?.id ?? 0);
    logVoyage(sim, e, false, false);
    return;
  }
  const first = !sim.polities.some((o) => o.id !== pol.id && o.knownLands.includes(e.land));
  if (!pol.knownLands.includes(e.land)) pol.knownLands.push(e.land);
  logVoyage(sim, e, true, first && e.kind === 'exploracao');
  if (cap >= 0) {
    sim.people.remember(cap, e.kind === 'exploracao' ? Mem.DISCOVERY : Mem.FOUNDED, sim.day, e.land);
    sim.people.flags[cap] |= PFlag.NOTABLE;
  }
  if (e.kind === 'exploracao') {
    sim.events.news(sim.day, 'discovery', first ? `Exploradores de ${polityDisplayName(pol)}${captain ? `, liderados por ${captain},` : ''} desembarcam numa terra nunca vista por nenhum povo.` : `Exploradores de ${polityDisplayName(pol)}${captain ? `, liderados por ${captain},` : ''} chegam a uma terra nova para eles, além do mar.`, e.tx, e.ty, first ? 2 : 1, {
      country: pol.id,
      person: e.captain ?? 0,
      headline: first ? `${pol.name} descobre uma nova terra` : `${pol.name} chega a novas terras`,
    });
    return;
  }
  // Settlers: a colony of the same people, on the spot if it is still free.
  if (!port || !port.alive || port.population() < 40) return;
  const world = sim.world;
  const i = Math.round(e.ty) * world.w + mod(Math.round(e.tx), world.w);
  if (world.owner[i] !== 0 || world.isWater(i)) return;
  const colony = splitOff(sim, port, e.tx, e.ty, Math.min(0.3, e.people / Math.max(1, port.population())));
  if (!colony) return;
  // They came by sea: they are already there.
  if (colony.travel) {
    colony.travel.end = sim.day;
    arrive(sim, colony);
  }
  colony.note(sim.day, `Colônia fundada por colonos de ${port.name}, vindos pelo mar.`);
  sim.events.news(sim.day, 'polity', `${polityDisplayName(pol)} funda a colônia de ${colony.name} além-mar.`, colony.x, colony.y, 2, {
    country: pol.id,
    settlement: colony.id,
    headline: `Nasce a colônia de ${colony.name}`,
  });
}

/** Records a voyage for the explorers' ranking. */
function logVoyage(sim: Simulation, e: Expedition, ok: boolean, first: boolean): void {
  if (!e.captain) return;
  sim.voyages.push({ uid: e.captain, day: sim.day, kind: e.kind, ok, first });
  if (sim.voyages.length > 1500) sim.voyages.splice(0, sim.voyages.length - 1500);
}

/**
 * Yearly: ships carry migrants between the islands of a country — from crowded towns to colonies
 * with room to grow.
 */
export function overseasMigration(sim: Simulation, pol: Polity): void {
  const lm = landmassMap(sim);
  const world = sim.world;
  const towns = pol.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive && !s.travel && shipTier(s) >= 1);
  if (towns.length < 2) return;
  const landOf = (s: Settlement): number => lm[Math.round(s.y) * world.w + mod(Math.round(s.x), world.w)];
  const crowded = towns.filter((s) => s.population() > s.capacity * 0.92 && s.aggPop() > 40);
  const roomy = towns.filter((s) => s.population() < s.capacity * 0.7);
  for (const from of crowded) {
    const to = roomy.find((s) => landOf(s) !== landOf(from));
    if (!to) continue;
    const n = Math.min(from.aggPop() * 0.03, 400);
    let moved = 0;
    for (let b = 3; b <= 7; b++) {
      const m = Math.min(from.agg[b], (n / 5));
      from.agg[b] -= m;
      to.agg[b] += m;
      moved += m;
    }
    if (moved >= 20 && sim.rng.chance(0.3)) sim.events.add(sim.day, 'found', `${Math.round(moved)} migrantes de ${from.name} cruzam o mar rumo a ${to.name}.`, to.x, to.y, 0, to.id);
  }
}
