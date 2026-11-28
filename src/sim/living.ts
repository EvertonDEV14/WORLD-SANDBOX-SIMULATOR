import { clamp, clamp01, mod } from '../core/math';
import { hashFloat } from '../core/rng';
import { District } from '../world/World';
import { DAYS_PER_YEAR } from './Clock';
import { chooseJob, setJob } from './life';
import { PFlag } from './People';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { marry } from './social';
import { setOrderJourney, settleAt } from './sandbox';
import { Tech, eraOf } from './tech';
import { T, hasTrait } from './traits';
import { Death, Job, Mem, Sex, TRAIT_COUNT, Trait } from './types';

/**
 * Living Population mode.
 *
 * Every human is an individual with needs (food, rest, company, safety, leisure), a home and a
 * workplace on the map, and a plan for each day made from those needs and from what is going on
 * around them: sleeping, working, studying, shopping at the market, visiting friends, praying,
 * building and rebuilding, looking for work, drilling or marching with the army, sheltering from
 * storms, fleeing wars and disasters, protesting, travelling between towns and countries. What they
 * do has consequences: friendships, marriages and rivalries form, the unemployed find jobs, damaged
 * towns are rebuilt, protests stir the country, families move to where there is work or safety, and
 * moods follow how well their needs are met.
 *
 * Optimisation: a person decides at most once a day (every 2 or 3 days at lower quality, staggered
 * over the population), and the decision is a plan of timed activities — positions during the day
 * are derived from the plan (by the renderer, by tornadoes looking for victims, by the selection
 * tool) instead of being simulated hour by hour. Everybody keeps living off screen; nothing here
 * depends on the camera. Plans are interrupted by events (storms, wars) when the person next thinks.
 *
 * Population: in this mode there is no statistical crowd. A country grows to the limit chosen by
 * the player (its births slow down as it approaches it) and its people gather where the work is —
 * above all in the capital.
 */

export const Act = {
  SLEEP: 0,
  HOME: 1,
  WORK: 2,
  STUDY: 3,
  MARKET: 4,
  SOCIAL: 5,
  WORSHIP: 6,
  BUILD: 7,
  TRAVEL: 8,
  JOBSEEK: 9,
  ARMY: 10,
  FLEE: 11,
  SHELTER: 12,
  PLAY: 13,
  PROTEST: 14,
  LEISURE: 15,
} as const;
export const ACT_NAMES = ['Dormindo', 'Em casa', 'Trabalhando', 'Estudando', 'No mercado', 'Visitando amigos', 'No templo', 'Construindo', 'Viajando', 'Procurando emprego', 'No exército', 'Fugindo', 'Abrigado', 'Brincando', 'Protestando', 'Lazer'];
/** Activities done indoors (the person is not drawn while doing them). */
export const INDOORS = new Set<number>([Act.SLEEP, Act.HOME, Act.SHELTER]);

export const Need = { FOOD: 0, REST: 1, SOCIAL: 2, SAFETY: 3, LEISURE: 4 } as const;
export const NEED_NAMES = ['Fome', 'Cansaço', 'Solidão', 'Medo', 'Falta de lazer'];
export const NEED_COUNT = 5;

export const Trip = { NONE: 0, MOVE: 1, TRIP: 2, RETURN: 3, FLEE: 4, ORDER: 5 } as const;
export const TRIP_NAMES = ['', 'Mudança', 'Viagem de negócios', 'Volta para casa', 'Fuga', 'Ordem do jogador'];

/** True when the world runs in Living Population mode. */
export function livingOn(sim: Simulation): boolean {
  return sim.config.living.enabled;
}

// ───────────────────────────── population limits ─────────────────────────────

const counts = new WeakMap<Simulation, { day: number; by: Map<number, number> }>();

/** Individuals living in a country (or community) — cached for the day. */
export function countryCount(sim: Simulation, polity: number): number {
  let c = counts.get(sim);
  if (!c || c.day !== sim.day) {
    c = { day: sim.day, by: new Map() };
    for (const s of sim.settlements) if (s && s.alive) c.by.set(s.polity, (c.by.get(s.polity) ?? 0) + s.members.length);
    counts.set(sim, c);
  }
  return c.by.get(polity) ?? 0;
}

/** Recount after people are born, die or move (cheap: next query rebuilds). */
export function countsChanged(sim: Simulation): void {
  counts.delete(sim);
}

export function capOf(sim: Simulation): number {
  return Math.max(50, sim.config.living.perCountry);
}

/** World-wide safety limit of individuals. */
export function totalCapOf(sim: Simulation): number {
  return Math.max(500, sim.config.living.maxTotal || 60000);
}

/** Births are welcome while a country is below its limit, and stop as it reaches it. */
export function birthRoom(sim: Simulation, s: Settlement): number {
  const fill = Math.max(countryCount(sim, s.polity) / capOf(sim), sim.people.count / totalCapOf(sim));
  if (fill >= 1) return 0;
  return clamp(1.35 * (1 - fill) / 0.4, 0, 1.35);
}

/** Whether one more individual can be born or arrive in a settlement in living mode. */
export function livingCanAdd(sim: Simulation, s: Settlement): boolean {
  return countryCount(sim, s.polity) < capOf(sim) * 1.03 && sim.people.count < totalCapOf(sim);
}

/** In living mode cities are drawn and equipped as if each person stood for this many. */
export const LIVING_URBAN_SCALE = 60;
/** …and money thresholds (companies, news) shrink with the small populations. */
export const LIVING_MONEY_SCALE = 0.02;

/** Population used by the size rules of cities (layout, landmarks, plants, clubs). */
export function urbanPop(sim: Simulation, s: Settlement): number {
  return s.population() * (sim.config.living.enabled ? LIVING_URBAN_SCALE : 1);
}

/** Scale of absolute money thresholds (1 in the classic mode). */
export function moneyScale(sim: Simulation): number {
  return sim.config.living.enabled ? LIVING_MONEY_SCALE : 1;
}

// ───────────────────────────── places in a town ─────────────────────────────

interface Spots {
  key: number;
  homes: number[];
  work: number[];
  shops: number[];
  civic: number[];
  parks: number[];
  fields: number[];
  forest: number[];
}

const spotCache = new WeakMap<Simulation, Map<number, Spots>>();

/** Places of each kind a town has (urban districts, or fields and woods around a village). */
export function spotsOf(sim: Simulation, s: Settlement): Spots {
  let m = spotCache.get(sim);
  if (!m) spotCache.set(sim, (m = new Map()));
  const key = s.urbanTiles > 0 ? s.urbanDay * 7 + s.urbanTiles : -1 - Math.floor(sim.day / 180);
  const hit = m.get(s.id);
  if (hit && hit.key === key) return hit;
  const world = sim.world;
  const out: Spots = { key, homes: [], work: [], shops: [], civic: [], parks: [], fields: [], forest: [] };
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  const r = s.urbanTiles > 0 ? Math.ceil(Math.sqrt(s.urbanTiles) + 3) : 3;
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 1 || y >= world.h - 1) continue;
    for (let dx = -r; dx <= r; dx++) {
      const i = y * world.w + mod(cx + dx, world.w);
      if (world.isWater(i)) continue;
      const d = world.urban[i * 4];
      if (world.owner[i] === s.id && d !== District.NONE && d !== District.AIRPORT && d !== District.PORT) {
        if (d === District.OLD_TOWN || d === District.RES_LOW || d === District.RES_MID || d === District.RES_HIGH || d === District.SLUM || d === District.DEGRADED) out.homes.push(i);
        if (d === District.INDUSTRIAL) out.work.push(i);
        if (d === District.COMMERCIAL || d === District.CBD || d === District.OLD_TOWN) out.shops.push(i);
        if (d === District.CIVIC || d === District.CBD || d === District.COMMERCIAL) out.civic.push(i);
        if (d === District.PARK) out.parks.push(i);
      } else if (world.owner[i] === s.id || s.urbanTiles === 0) {
        if (world.landuse[i * 4] > 90) out.fields.push(i);
        else if (world.cover[i * 4] > 110) out.forest.push(i);
      }
    }
  }
  m.set(s.id, out);
  return out;
}

function tilePoint(sim: Simulation, tile: number, h1: number, h2: number): [number, number] {
  const w = sim.world.w;
  return [(tile % w) + 0.15 + 0.7 * h1, Math.floor(tile / w) + 0.15 + 0.7 * h2];
}

/** A point in a village (around its centre, farther out for bigger villages). */
function villagePoint(s: Settlement, key: number, salt: number, spread = 1): [number, number] {
  const a = hashFloat(key, salt, 301) * Math.PI * 2;
  const size = Math.min(1.4, 0.12 + Math.sqrt(Math.max(1, s.population())) * 0.035);
  const r = (0.06 + 0.94 * Math.sqrt(hashFloat(key, salt, 302))) * size * spread;
  return [s.x + Math.cos(a) * r, s.y + Math.sin(a) * r * 0.8];
}

function pick(list: number[], key: number, salt: number): number {
  return list[Math.floor(hashFloat(key, salt, 303) * list.length) % list.length];
}

/** The tile of a list nearest to a point (among a few candidates, so neighbours share places). */
function nearPick(sim: Simulation, list: number[], x: number, y: number, key: number, salt: number): number {
  const w = sim.world.w;
  let best = list[0];
  let bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = pick(list, key, salt + k);
    const d = Math.abs((t % w) + 0.5 - x) + Math.abs(Math.floor(t / w) + 0.5 - y);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

/** Where a kind of place is in a town, for a person (urban: a district tile; village: a spot). */
function placeFor(sim: Simulation, s: Settlement, kind: 'home' | 'work' | 'shop' | 'civic' | 'park' | 'field' | 'forest', key: number, salt: number, nearX: number, nearY: number): [number, number] {
  const sp = spotsOf(sim, s);
  const list = kind === 'home' ? sp.homes : kind === 'work' ? sp.work : kind === 'shop' ? sp.shops : kind === 'civic' ? sp.civic : kind === 'park' ? sp.parks : kind === 'field' ? sp.fields : sp.forest;
  if (list.length > 0) {
    const t = kind === 'home' ? pick(list, key, salt) : nearPick(sim, list, nearX, nearY, key, salt);
    return tilePoint(sim, t, hashFloat(key, salt, 304), hashFloat(key, salt, 305));
  }
  if (s.urbanTiles > 0) {
    const any = sp.homes.length > 0 ? sp.homes : sp.shops.length > 0 ? sp.shops : sp.civic;
    if (any.length > 0) return tilePoint(sim, nearPick(sim, any, nearX, nearY, key, salt), hashFloat(key, salt, 306), hashFloat(key, salt, 307));
  }
  // Village: homes all around, the market and the shrine at the centre, fields and woods outside.
  if (kind === 'home') return villagePoint(s, key, salt);
  if (kind === 'shop' || kind === 'civic' || kind === 'park') return villagePoint(s, key, salt + 9, 0.3);
  return villagePoint(s, key, salt + 17, 1.8);
}

/** Workplace by trade. */
function workPlace(sim: Simulation, s: Settlement, i: number, hx: number, hy: number): [number, number] {
  const p = sim.people;
  const uid = p.uid[i];
  switch (p.job[i]) {
    case Job.FARMER:
    case Job.HERDER:
      return placeFor(sim, s, 'field', uid, 11, hx, hy);
    case Job.WOODCUTTER:
    case Job.HUNTER:
    case Job.FORAGER:
      return placeFor(sim, s, 'forest', uid, 12, hx, hy);
    case Job.MINER:
      if (s.mines.length > 0) {
        const m = s.mines[Math.floor(hashFloat(uid, 13, 308) * s.mines.length) % s.mines.length];
        return tilePoint(sim, m.t, hashFloat(uid, 14, 309), hashFloat(uid, 15, 310));
      }
      return placeFor(sim, s, 'work', uid, 13, hx, hy);
    case Job.FISHER:
      return placeFor(sim, s, 'park', uid, 16, s.x, s.y);
    case Job.WORKER:
    case Job.SMITH:
    case Job.ENGINEER:
    case Job.DRIVER:
    case Job.BUILDER:
      return placeFor(sim, s, 'work', uid, 17, hx, hy);
    case Job.MERCHANT:
    case Job.BUSINESS:
    case Job.CLERK:
    case Job.PROGRAMMER:
    case Job.ARTIST:
    case Job.ARTISAN:
      return placeFor(sim, s, 'shop', uid, 18, hx, hy);
    default:
      return placeFor(sim, s, 'civic', uid, 19, hx, hy);
  }
}

/** Gives a person a home (shared by the household) and a workplace in their town. */
export function settleIn(sim: Simulation, s: Settlement, i: number): void {
  const p = sim.people;
  const hh = p.household[i] || p.uid[i];
  const [hx, hy] = placeFor(sim, s, 'home', hh, 1, s.x, s.y);
  p.homeXY[i * 2] = hx;
  p.homeXY[i * 2 + 1] = hy;
  const [wx, wy] = workPlace(sim, s, i, hx, hy);
  p.workXY[i * 2] = wx;
  p.workXY[i * 2 + 1] = wy;
}

// ───────────────────────────── dangers ─────────────────────────────

const dangerCache = new WeakMap<Simulation, { day: number; danger: Map<number, number>; storm: Map<number, number> }>();

function dayCache(sim: Simulation): { day: number; danger: Map<number, number>; storm: Map<number, number> } {
  let c = dangerCache.get(sim);
  if (!c || c.day !== sim.day) dangerCache.set(sim, (c = { day: sim.day, danger: new Map(), storm: new Map() }));
  return c;
}

/** How dangerous staying in a town is today (0 safe … 1 deadly): war, disasters, storms, radiation. */
export function dangerAt(sim: Simulation, s: Settlement): number {
  const c = dayCache(sim);
  const hit = c.danger.get(s.id);
  if (hit !== undefined) return hit;
  const v = computeDanger(sim, s);
  c.danger.set(s.id, v);
  return v;
}

function computeDanger(sim: Simulation, s: Settlement): number {
  let d = 0;
  if (s.occupiedBy >= 0) d = Math.max(d, 0.85);
  const war = sim.warStatus(s.polity);
  if (war !== 0) {
    // Front-line towns: enemy armies near, or a battle nearby in the last days.
    let near = 0;
    for (const e of sim.effects) {
      if (sim.day - e.day > 12) continue;
      const dd = sim.world.dist(e.x, e.y, s.x, s.y);
      if (e.kind === 'battle' && dd < 8) near = Math.max(near, dd < 3 ? 1 : 0.6);
    }
    d = Math.max(d, 0.2 + 0.7 * near);
  }
  for (const e of sim.effects) {
    if (sim.day - e.day > 8 || e.kind === 'battle' || e.kind === 'bless' || e.kind === 'launch') continue;
    const dd = sim.world.dist(e.x, e.y, s.x, s.y);
    if (dd < e.radius + 2) d = Math.max(d, e.kind === 'storm' ? 0.55 : 0.8);
  }
  if (s.damage > 0.3) d = Math.max(d, 0.35 + s.damage * 0.4);
  d = Math.max(d, sim.hazards.at(s.x, s.y));
  return clamp01(d);
}

/** Bad weather expected today in a town (0 … 1): people stay indoors. */
export function stormAt(sim: Simulation, s: Settlement): number {
  const c = dayCache(sim);
  const hit = c.storm.get(s.id);
  if (hit !== undefined) return hit;
  const v = clamp01(sim.hazards.storm(s.x, s.y));
  c.storm.set(s.id, v);
  return v;
}

// ───────────────────────────── the daily round ─────────────────────────────

/** Fleeing, protesting and other things worth a story, counted per town during a day. */
interface Tally {
  fled: Map<number, { n: number; why: string; to: number }>;
  /** Refugees going back home, by home town. */
  back: Map<number, number>;
  protest: Map<number, number>;
  fights: number;
}

/** Decisions of the day (staggered), journeys that end, and the stories they make. */
export function livingDaily(sim: Simulation): void {
  if (!sim.config.living.enabled) return;
  const p = sim.people;
  const every = [3, 2, 1][clamp(Math.round(sim.config.living.quality), 0, 2)];
  const tally: Tally = { fled: new Map(), back: new Map(), protest: new Map(), fights: 0 };
  // Journeys first: those who arrive today start living in their new town.
  for (let i = 0; i < p.hi; i++) if (p.alive[i] && p.travelTo[i] > 0 && sim.day >= p.travelEnd[i]) arrive(sim, i);
  const phase = sim.day % every;
  for (let i = phase; i < p.hi; i += every) {
    if (!p.alive[i]) continue;
    think(sim, i, every, tally);
  }
  report(sim, tally);
}

function think(sim: Simulation, i: number, dt: number, tally: Tally): void {
  const p = sim.people;
  const s = sim.settlements[p.settlement[i]];
  if (!s || !s.alive) return;
  if (p.homeXY[i * 2] === 0 && p.homeXY[i * 2 + 1] === 0) settleIn(sim, s, i);
  p.thinkDay[i] = sim.day;
  // Grudges fade with time.
  if (p.rival[i] !== 0 && sim.rng.chance(0.004 * dt)) p.rival[i] = 0;
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  const danger = dangerAt(sim, s);
  const storm = stormAt(sim, s);
  updateNeeds(sim, s, i, age, dt, danger);
  if (p.travelTo[i] > 0) {
    // Nights on the road rest less than at home.
    p.needs[i * 5 + Need.REST] = Math.max(0, p.needs[i * 5 + Need.REST] - 6 * dt);
    planJourney(sim, i);
    return;
  }
  if (s.travel) {
    // The whole band is on the move: everybody walks with it.
    plan(p, i, [[Act.TRAVEL, 0, s.x, s.y]]);
    return;
  }
  if (considerLeaving(sim, s, i, age, danger, tally)) {
    planJourney(sim, i);
    return;
  }
  dayPlan(sim, s, i, age, storm, danger, dt, tally);
}

// ───────────────────────────── needs ─────────────────────────────

function updateNeeds(sim: Simulation, s: Settlement, i: number, age: number, dt: number, danger: number): void {
  const p = sim.people;
  const n = i * 5;
  const tb = i * TRAIT_COUNT;
  const nd = p.needs;
  const k = Math.min(1, 0.45 * dt);
  // Food: what the town has and whether the person can pay for it (farmers eat what they grow).
  const own = p.job[i] === Job.FARMER || p.job[i] === Job.HERDER || p.job[i] === Job.FORAGER || p.job[i] === Job.HUNTER || p.job[i] === Job.FISHER;
  const money = age < 16 ? 1 : own ? 1 : p.wealth[i] > 0.05 ? 1 : 0.55;
  const access = clamp01(s.ration) * money;
  const foodTarget = (1 - access) * 100;
  nd[n + Need.FOOD] = clamp(Math.round(nd[n + Need.FOOD] + (foodTarget - nd[n + Need.FOOD]) * k + 4 * dt * (access < 0.95 ? 1 : 0)), 0, 100);
  // Hunger that lasts weakens the body.
  if (nd[n + Need.FOOD] > 65) p.nutrition[i] = Math.max(15, p.nutrition[i] - dt);
  else if (nd[n + Need.FOOD] < 25 && p.nutrition[i] < 95) p.nutrition[i] = Math.min(100, p.nutrition[i] + Math.ceil(dt / 2));
  // Rest: a waking day tires (heavy work, old age and illness more); the night's sleep, planned
  // in dayPlan, restores it — the tired go to bed earlier.
  const tired = 8 + (age > 60 ? 6 : 0) + (p.health[i] < 50 ? 8 : 0) + (p.job[i] === Job.MINER || p.job[i] === Job.BUILDER || p.job[i] === Job.SOLDIER ? 6 : 0);
  nd[n + Need.REST] = clamp(Math.round(nd[n + Need.REST] + tired * dt * 0.9), 0, 100);
  // Company: sociable people miss others sooner; those who live alone more so.
  const sociable = Math.max(0, p.traits[tb + Trait.SOCIABILITY]);
  nd[n + Need.SOCIAL] = clamp(Math.round(nd[n + Need.SOCIAL] + (6 + sociable / 12 + (p.spouse[i] === 0 && age > 20 ? 3 : 0)) * dt), 0, 100);
  // Safety follows the dangers around (courage dampens fear).
  const courage = p.traits[tb + Trait.COURAGE] / 100;
  const fearTarget = clamp01(danger * (1.15 - 0.4 * courage) + (hasTrait(p, i, T.COWARD) ? 0.15 : 0)) * 100;
  nd[n + Need.SAFETY] = clamp(Math.round(nd[n + Need.SAFETY] + (fearTarget - nd[n + Need.SAFETY]) * Math.min(1, 0.6 * dt)), 0, 100);
  nd[n + Need.LEISURE] = clamp(Math.round(nd[n + Need.LEISURE] + 5 * dt), 0, 100);
  // Mood: how well the needs are met.
  const unmet = nd[n] * 0.32 + nd[n + 1] * 0.12 + nd[n + 2] * 0.16 + nd[n + 3] * 0.26 + nd[n + 4] * 0.14;
  const target = clamp(100 - unmet, 0, 100);
  p.mood[i] = clamp(Math.round(p.mood[i] + (target - p.mood[i]) * Math.min(1, 0.15 * dt)), 0, 100);
}

// ───────────────────────────── journeys ─────────────────────────────

/** Tiles per day a traveller covers in their town's era. */
function speedOf(sim: Simulation, s: Settlement): number {
  const era = eraOf(s.tech);
  if (era >= 10) return 14;
  if (era >= 9) return sim.hasRail(s.id) ? 9 : 4;
  if (era >= 5) return 2.4;
  return 1.3;
}

function startJourney(sim: Simulation, i: number, dest: Settlement, kind: number, fromX: number, fromY: number): void {
  const p = sim.people;
  const s = sim.settlements[p.settlement[i]];
  const dist = sim.world.dist(fromX, fromY, dest.x, dest.y);
  const days = Math.max(1, Math.ceil(dist / (s ? speedOf(sim, s) : 2)));
  p.travelTo[i] = dest.id + 1;
  p.travelXY[i * 2] = fromX;
  p.travelXY[i * 2 + 1] = fromY;
  p.travelStart[i] = sim.day;
  p.travelEnd[i] = sim.day + days;
  p.travelKind[i] = kind;
}

/** Sends a whole household (those living in the same town) on a journey. */
function moveHousehold(sim: Simulation, s: Settlement, i: number, dest: Settlement, kind: number): number {
  const p = sim.people;
  const hh = p.household[i];
  let n = 0;
  const fx = p.homeXY[i * 2] || s.x;
  const fy = p.homeXY[i * 2 + 1] || s.y;
  for (const j of s.members) {
    if (j !== i && (hh === 0 || p.household[j] !== hh)) continue;
    if (p.travelTo[j] > 0 || (p.flags[j] & PFlag.RULER) !== 0) continue;
    startJourney(sim, j, dest, kind, fx, fy);
    // Refugees remember home (the first one, if they flee again).
    if (kind === Trip.FLEE && p.fledFrom[j] === 0) p.fledFrom[j] = s.id + 1;
    n++;
  }
  return n;
}

/** Order from the player (selection tool): walk to a place and live in the town there. */
export function orderJourney(sim: Simulation, i: number, dest: Settlement, x: number, y: number): void {
  const p = sim.people;
  const s = sim.settlements[p.settlement[i]];
  const fx = s ? (p.homeXY[i * 2] || s.x) : x;
  const fy = s ? (p.homeXY[i * 2 + 1] || s.y) : y;
  startJourney(sim, i, dest, Trip.ORDER, fx, fy);
  p.travelXY[i * 2] = fx;
  p.travelXY[i * 2 + 1] = fy;
  // Where in the destination they will stand: the clicked point.
  p.workXY[i * 2] = x;
  p.workXY[i * 2 + 1] = y;
  planJourney(sim, i);
}

function arrive(sim: Simulation, i: number): void {
  const p = sim.people;
  const dest = sim.settlements[p.travelTo[i] - 1];
  const kind = p.travelKind[i];
  const from = sim.settlements[p.settlement[i]];
  p.travelTo[i] = 0;
  p.travelKind[i] = Trip.NONE;
  if (!dest || !dest.alive) {
    p.homeXY[i * 2] = 0;
    p.homeXY[i * 2 + 1] = 0;
    return;
  }
  if (kind === Trip.TRIP) {
    // Business done: back home in a few days.
    if (from && from.alive) startJourney(sim, i, from, Trip.RETURN, dest.x, dest.y);
    return;
  }
  if (kind === Trip.RETURN) return;
  const wasOrdered = kind === Trip.ORDER;
  const standX = p.workXY[i * 2];
  const standY = p.workXY[i * 2 + 1];
  // Sent by the player to a place with no community yet: the first to arrive founds it.
  let home = dest;
  if (wasOrdered && (standX !== 0 || standY !== 0) && sim.world.dist(standX, standY, dest.x, dest.y) > 5) home = settleAt(sim, standX, standY, from && from.alive ? from : dest);
  sim.movePerson(i, home, true);
  countsChanged(sim);
  settleIn(sim, home, i);
  if (p.fledFrom[i] === home.id + 1) p.fledFrom[i] = 0;
  if (wasOrdered && (standX !== 0 || standY !== 0)) {
    p.homeXY[i * 2] = standX;
    p.homeXY[i * 2 + 1] = standY;
  }
  if (kind === Trip.FLEE) p.remember(i, Mem.REFUGEE, sim.day, home.placeId);
}

/** The plan of a day on the road: walking from the start to the destination. */
function planJourney(sim: Simulation, i: number): void {
  const p = sim.people;
  const dest = sim.settlements[p.travelTo[i] - 1];
  if (!dest) {
    p.travelTo[i] = 0;
    return;
  }
  const act = p.travelKind[i] === Trip.FLEE ? Act.FLEE : Act.TRAVEL;
  plan(p, i, [[act, 0, dest.x, dest.y]]);
}

/** Where a person is on a journey at a given time (days, with fraction). */
export function journeyPoint(sim: Simulation, i: number, t: number): [number, number] {
  const p = sim.people;
  const dest = sim.settlements[p.travelTo[i] - 1];
  const x0 = p.travelXY[i * 2];
  const y0 = p.travelXY[i * 2 + 1];
  if (!dest) return [x0, y0];
  const span = Math.max(1, p.travelEnd[i] - p.travelStart[i]);
  const f = clamp01((t - p.travelStart[i]) / span);
  // The shortest way around the cylinder.
  let dx = dest.x - x0;
  const w = sim.world.w;
  if (dx > w / 2) dx -= w;
  if (dx < -w / 2) dx += w;
  return [mod(x0 + dx * f, w), y0 + (dest.y - y0) * f];
}

/** Leaving town: fleeing danger, moving for work, seeking the capital, trading trips. */
function considerLeaving(sim: Simulation, s: Settlement, i: number, age: number, danger: number, tally: Tally): boolean {
  const p = sim.people;
  if ((p.flags[i] & (PFlag.RULER | PFlag.LEADER)) !== 0 || p.job[i] === Job.SOLDIER || p.squad[i] > 0) return false;
  const rng = sim.rng;
  const tb = i * TRAIT_COUNT;
  const fear = p.needs[i * 5 + Need.SAFETY];
  // Children travel with their household, never alone.
  if (age < 16) return false;
  // ── fleeing ──
  if (fear >= 75 && danger >= 0.5 && rng.chance(0.35 + (hasTrait(p, i, T.COWARD) ? 0.3 : 0) - Math.max(0, p.traits[tb + Trait.COURAGE]) / 300)) {
    const refuge = safestTown(sim, s);
    if (refuge) {
      const n = moveHousehold(sim, s, i, refuge, Trip.FLEE);
      const t = tally.fled.get(s.id) ?? { n: 0, why: s.occupiedBy >= 0 || sim.warStatus(s.polity) !== 0 ? 'a guerra' : 'o desastre', to: refuge.id };
      t.n += n;
      tally.fled.set(s.id, t);
      return true;
    }
  }
  // ── going home: refugees return once their town is safe again ──
  if (p.fledFrom[i] > 0) {
    const home = sim.settlements[p.fledFrom[i] - 1];
    if (!home || !home.alive || home.travel || home.id === s.id) p.fledFrom[i] = 0;
    else if (danger < 0.3 && dangerAt(sim, home) < 0.2 && rng.chance(0.05)) {
      const n = moveHousehold(sim, s, i, home, Trip.MOVE);
      tally.back.set(home.id, (tally.back.get(home.id) ?? 0) + n);
      return true;
    }
  }
  if (age > 60) return false;
  // ── moving for work: out of work for months, with openings (or a big city) elsewhere ──
  const jobless = p.job[i] === Job.UNEMPLOYED && sim.day - p.jobSince[i] > 90;
  const ambitious = age < 32 && p.traits[tb + Trait.AMBITION] > 30 && p.spouse[i] === 0;
  if ((jobless && rng.chance(0.08)) || (ambitious && rng.chance(0.004))) {
    const dest = betterTown(sim, s, i);
    if (dest) {
      moveHousehold(sim, s, i, dest, Trip.MOVE);
      return true;
    }
  }
  // ── business trips: merchants and drivers visit partner towns and come back ──
  if ((p.job[i] === Job.MERCHANT || p.job[i] === Job.DRIVER || p.job[i] === Job.BUSINESS) && rng.chance(0.015)) {
    const dest = tradeTown(sim, s);
    if (dest) {
      startJourney(sim, i, dest, Trip.TRIP, p.homeXY[i * 2] || s.x, p.homeXY[i * 2 + 1] || s.y);
      return true;
    }
  }
  return false;
}

/**
 * Everyone leaves a town at once (a nuclear accident, a dam about to break): households walk to the
 * safest town of their country. Returns how many set out.
 */
export function evacuate(sim: Simulation, s: Settlement): number {
  if (!sim.config.living.enabled) return 0;
  const refuge = safestTown(sim, s);
  if (!refuge) return 0;
  const p = sim.people;
  let n = 0;
  for (const i of s.members.slice()) {
    if (!p.alive[i] || p.travelTo[i] > 0 || p.squad[i] > 0) continue;
    n += moveHousehold(sim, s, i, refuge, Trip.FLEE);
  }
  if (n > 0) countsChanged(sim);
  return n;
}

function townsOf(sim: Simulation, polity: number): Settlement[] {
  const pol = sim.polities[polity];
  if (!pol) return [];
  return pol.settlements.map((id) => sim.settlements[id]).filter((x): x is Settlement => !!x && x.alive && !x.travel);
}

/** The safest town within reach: own country first, then a neighbour at peace. */
/**
 * Whether people of a town can get to another: over land, or across water if their people builds
 * boats (cached per pair of towns for the terrain version).
 */
const reachCache = new WeakMap<Simulation, { v: number; map: Map<number, boolean> }>();
function reachable(sim: Simulation, s: Settlement, o: Settlement): boolean {
  if (s.tech[Tech.RAFTS]) return true;
  let c = reachCache.get(sim);
  if (!c || c.v !== sim.world.terrainVersion) reachCache.set(sim, (c = { v: sim.world.terrainVersion, map: new Map() }));
  const key = s.id * 65536 + o.id;
  const hit = c.map.get(key);
  if (hit !== undefined) return hit;
  const world = sim.world;
  let dx = o.x - s.x;
  if (dx > world.w / 2) dx -= world.w;
  if (dx < -world.w / 2) dx += world.w;
  const steps = Math.max(4, Math.ceil(Math.hypot(dx, o.y - s.y)));
  let wet = 0;
  for (let k = 1; k < steps; k++) {
    const f = k / steps;
    const i = world.idx(Math.floor(mod(s.x + dx * f, world.w)), clamp(Math.floor(s.y + (o.y - s.y) * f), 0, world.h - 1));
    if (world.isWater(i)) wet++;
  }
  const ok = wet <= 2;
  c.map.set(key, ok);
  return ok;
}

function safestTown(sim: Simulation, s: Settlement): Settlement | null {
  let best: Settlement | null = null;
  let bestScore = -Infinity;
  const consider = (o: Settlement, abroad: boolean): void => {
    if (o === s || o.occupiedBy >= 0 || !reachable(sim, s, o)) return;
    const d = sim.world.dist(o.x, o.y, s.x, s.y);
    if (d > 70) return;
    const score = -dangerAt(sim, o) * 100 - d * 0.6 - (abroad ? 25 : 0) + Math.sqrt(o.population()) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  };
  for (const o of townsOf(sim, s.polity)) consider(o, false);
  if (!best) for (const o of sim.settlements) if (o && o.alive && !o.travel && o.polity !== s.polity && sim.warStatus(o.polity) === 0) consider(o, true);
  return best;
}

/** A town of the same country with work (or the capital, for the ambitious). */
function betterTown(sim: Simulation, s: Settlement, i: number): Settlement | null {
  const p = sim.people;
  let best: Settlement | null = null;
  let bestScore = 0;
  const cap = sim.polities[s.polity]?.capital;
  for (const o of townsOf(sim, s.polity)) {
    if (o === s || o.occupiedBy >= 0 || !reachable(sim, s, o)) continue;
    let openings = 0;
    for (let j = 1; j < o.gap.length; j++) if (j !== Job.UNEMPLOYED && o.gap[j] > 0) openings += o.gap[j];
    const d = sim.world.dist(o.x, o.y, s.x, s.y);
    const score = openings * 2 + o.econ.wealth * 30 + (o.id === cap ? 25 : 0) + Math.sqrt(o.population()) * 0.5 - d * 0.4 - dangerAt(sim, o) * 60 - (o.housed < 0.7 ? 20 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  void p;
  void i;
  return best;
}

/** A partner town for trade: a neighbour linked by road, at peace. */
function tradeTown(sim: Simulation, s: Settlement): Settlement | null {
  let best: Settlement | null = null;
  let bestScore = 0;
  for (const e of sim.roadEdges) {
    if (e.a !== s.id && e.b !== s.id) continue;
    const o = sim.settlements[e.a === s.id ? e.b : e.a];
    if (!o || !o.alive || o.travel || o.occupiedBy >= 0 || !reachable(sim, s, o)) continue;
    if (o.polity !== s.polity && sim.relations.get(o.polity < s.polity ? o.polity * 65536 + s.polity : s.polity * 65536 + o.polity)?.war) continue;
    const score = Math.sqrt(o.population()) + sim.rng.float() * 10;
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return best;
}

// ───────────────────────────── the plan of a day ─────────────────────────────

type Seg = [number, number, number, number];

// Scratch plan being built (no allocations in the hot path).
const SEG_A = new Uint8Array(8);
const SEG_H = new Uint8Array(8);
const SEG_X = new Float32Array(8);
const SEG_Y = new Float32Array(8);
let segN = 0;

function segPush(act: number, h: number, x: number, y: number): void {
  if (segN >= 8) return;
  SEG_A[segN] = act;
  // A plan never goes back in time (an early riser's work starts when they are up).
  SEG_H[segN] = clamp(Math.round(h), segN > 0 ? SEG_H[segN - 1] : 0, 95);
  SEG_X[segN] = x;
  SEG_Y[segN] = y;
  segN++;
}

function segCommit(p: Simulation['people'], i: number): void {
  for (let k = 0; k < segN; k++) {
    p.planA[i * 8 + k] = SEG_A[k];
    p.planH[i * 8 + k] = SEG_H[k];
    p.planX[i * 8 + k] = SEG_X[k];
    p.planY[i * 8 + k] = SEG_Y[k];
  }
  p.planN[i] = segN;
  p.act[i] = SEG_A[0];
}

/** Stores a plan: [activity, start quarter-hour, x, y] per segment. */
function plan(p: Simulation['people'], i: number, segs: Seg[]): void {
  const n = Math.min(8, segs.length);
  for (let k = 0; k < n; k++) {
    p.planA[i * 8 + k] = segs[k][0];
    p.planH[i * 8 + k] = clamp(Math.round(segs[k][1]), 0, 95);
    p.planX[i * 8 + k] = segs[k][2];
    p.planY[i * 8 + k] = segs[k][3];
  }
  p.planN[i] = n;
  p.act[i] = segs[0][0];
}

const SCHOOL_ERA = 7;

function dayPlan(sim: Simulation, s: Settlement, i: number, age: number, storm: number, danger: number, dt: number, tally: Tally): void {
  const p = sim.people;
  const rng = sim.rng;
  const uid = p.uid[i];
  const n = i * 5;
  const nd = p.needs;
  const tb = i * TRAIT_COUNT;
  const hx = p.homeXY[i * 2];
  const hy = p.homeXY[i * 2 + 1];
  const wx = p.workXY[i * 2];
  const wy = p.workXY[i * 2 + 1];
  const job = p.job[i];
  const era = eraOf(s.tech);
  const weekend = sim.day % 7 >= 5;
  const pol = sim.polities[s.polity];
  // Sleep: earlier for the tired, later for night owls.
  const wake = 24 + Math.round(hashFloat(uid, 1, 311) * 6) - (job === Job.FARMER || job === Job.FISHER ? 4 : 0);
  const bed = 88 - Math.round(hashFloat(uid, 2, 311) * 6) - (nd[n + Need.REST] > 60 ? 6 : 0);
  // The night's sleep: about 3 points of rest per hour beyond the first five and a half.
  nd[n + Need.REST] = clamp(Math.round(nd[n + Need.REST] - ((96 - bed + wake) / 4 - 5.5) * 3 * dt), 0, 100);
  segN = 0;
  segPush(Act.SLEEP, 0, hx, hy);
  segPush(Act.HOME, wake, hx, hy);
  const essential = job === Job.DOCTOR || job === Job.HEALER || job === Job.POLICE || job === Job.SOLDIER;
  const indoorsDay = storm > 0.55 && !essential;
  // ── storms: everybody indoors (except those whose work cannot wait) ──
  if (indoorsDay) {
    segPush(Act.SHELTER, wake + 2, hx, hy);
    segPush(Act.SLEEP, bed, hx, hy);
    segCommit(p, i);
    p.needs[n + Need.LEISURE] = Math.min(100, p.needs[n + Need.LEISURE] + 4);
    return;
  }
  // ── soldiers: with their army group, or drilling at the barracks ──
  if (job === Job.SOLDIER || p.squad[i] > 0) {
    const g = p.squad[i] > 0 ? sim.armyPos(p.squad[i] - 1) : null;
    if (g) {
      plan(p, i, [[Act.ARMY, 0, g[0], g[1]]]);
      return;
    }
    const [bx, by] = placeFor(sim, s, 'civic', s.id, 61, s.x, s.y);
    segPush(Act.ARMY, wake + 4, bx, by);
    segPush(Act.HOME, 70, hx, hy);
    segPush(Act.SLEEP, bed, hx, hy);
    segCommit(p, i);
    return;
  }
  if (age < 6) {
    // Little ones stay home, with short walks.
    if (hashFloat(uid, sim.day, 312) < 0.5) {
      const [px, py] = placeFor(sim, s, 'park', uid, 50 + (sim.day % 3), hx, hy);
      segPush(Act.PLAY, 42, px, py);
      segPush(Act.HOME, 48, hx, hy);
    }
    segPush(Act.SLEEP, 80, hx, hy);
    segCommit(p, i);
    nd[n + Need.LEISURE] = Math.max(0, nd[n + Need.LEISURE] - 20 * dt);
    return;
  }
  if (age < 16) {
    const school = era >= SCHOOL_ERA && !weekend && (s.landmarks[Landmark.SCHOOL] > 0 || s.econ.education > 0.2);
    if (school) {
      const [sx, sy] = placeFor(sim, s, 'civic', s.id, 70 + (uid % 3), s.x, s.y);
      segPush(Act.STUDY, 32, sx, sy);
    } else if (age >= 12 && era < SCHOOL_ERA && !weekend) {
      // Helping the family at work.
      segPush(Act.WORK, 32, wx || hx, wy || hy);
    }
    const [px, py] = placeFor(sim, s, 'park', uid, 50 + (sim.day % 3), hx, hy);
    segPush(Act.PLAY, 56, px, py);
    segPush(Act.HOME, 70, hx, hy);
    segPush(Act.SLEEP, 84, hx, hy);
    segCommit(p, i);
    nd[n + Need.LEISURE] = Math.max(0, nd[n + Need.LEISURE] - 35 * dt);
    nd[n + Need.SOCIAL] = Math.max(0, nd[n + Need.SOCIAL] - 25 * dt);
    return;
  }
  const retired = job === Job.RETIRED || age >= 68;
  const unemployed = job === Job.UNEMPLOYED || job === Job.NONE;
  const striking = (pol?.eco.strike ?? 0) > 0 && (job === Job.WORKER || job === Job.DRIVER || job === Job.MINER);
  const protest = !!pol && pol.stage >= 3 && pol.unrest > 0.45 && p.mood[i] < 45 && rng.chance(0.25 + pol.unrest * 0.3);
  // ── the working day ──
  let afternoon = 68;
  if (!retired && !unemployed && !striking && (!weekend || job === Job.FARMER || job === Job.MERCHANT || job === Job.DOCTOR || job === Job.POLICE || job === Job.HERDER)) {
    const start = job === Job.FARMER || job === Job.FISHER ? 24 : 30 + Math.round(hashFloat(uid, 3, 311) * 4);
    const end = job === Job.TEACHER ? 56 : job === Job.FARMER ? 64 : 68;
    const lunchOut = nd[n + Need.FOOD] > 35 && s.urbanTiles > 0;
    if (job === Job.BUILDER && s.damage > 0.02) {
      // Rebuilding what was destroyed.
      const [bx, by] = placeFor(sim, s, 'home', uid + sim.day, 80, wx, wy);
      segPush(Act.BUILD, start, bx, by);
      s.damage = Math.max(0, s.damage - 0.0006 * dt);
    } else segPush(Act.WORK, start, wx, wy);
    if (lunchOut) {
      const [mx, my] = placeFor(sim, s, 'shop', uid, 40 + (sim.day % 5), hx, hy);
      segPush(Act.MARKET, 48, mx, my);
      segPush(job === Job.BUILDER && s.damage > 0.02 ? Act.BUILD : Act.WORK, 52, wx, wy);
    }
    afternoon = end;
  } else if (unemployed && !retired) {
    // Looking for work: knocking on doors where people are hired.
    const [jx, jy] = placeFor(sim, s, sim.day % 2 === 0 ? 'work' : 'shop', uid, 90 + (sim.day % 7), hx, hy);
    segPush(Act.JOBSEEK, 32, jx, jy);
    segPush(Act.HOME, 48, hx, hy);
    seekWork(sim, s, i);
    afternoon = 56;
  } else if (striking) {
    const [cx, cy] = placeFor(sim, s, 'civic', s.id, 77, s.x, s.y);
    segPush(Act.PROTEST, 36, cx, cy);
    afternoon = 64;
    tally.protest.set(s.id, (tally.protest.get(s.id) ?? 0) + 1);
  } else if (retired) {
    segPush(Act.HOME, wake + 4, hx, hy);
  }
  // Volunteers help rebuild on their free days.
  if (s.damage > 0.08 && (weekend || unemployed) && p.traits[tb + Trait.ALTRUISM] > 20 && age < 60) {
    const [bx, by] = placeFor(sim, s, 'home', uid + sim.day, 81, hx, hy);
    segPush(Act.BUILD, Math.max(afternoon, 40), bx, by);
    s.damage = Math.max(0, s.damage - 0.0003 * dt);
    afternoon = Math.max(afternoon, 40) + 12;
  }
  // ── after work: the most pressing needs (the two strongest) ──
  const faith = p.traits[tb + Trait.FAITH] + (hasTrait(p, i, T.DEVOUT) ? 50 : 0);
  let a1 = -1;
  let s1 = -1e9;
  let a2 = -1;
  let s2 = -1e9;
  const consider = (act: number, score: number): void => {
    if (score > s1) {
      a2 = a1;
      s2 = s1;
      a1 = act;
      s1 = score;
    } else if (score > s2) {
      a2 = act;
      s2 = score;
    }
  };
  if (protest && afternoon < 80) consider(Act.PROTEST, 90);
  if (nd[n + Need.FOOD] >= 30 || (sim.day + (p.household[i] % 3)) % 3 === 0) consider(Act.MARKET, nd[n + Need.FOOD] + 20);
  consider(Act.SOCIAL, nd[n + Need.SOCIAL]);
  if (faith > 30 && (sim.day % 7 === 6 || nd[n + Need.LEISURE] > 50)) consider(Act.WORSHIP, nd[n + Need.LEISURE] + faith / 3);
  consider(Act.LEISURE, nd[n + Need.LEISURE] - 10);
  let h = afternoon;
  for (let k = 0; k < 2 && h < bed - 6; k++) {
    const act = k === 0 ? a1 : a2;
    const score = k === 0 ? s1 : s2;
    if (act < 0 || (score < 25 && act !== Act.PROTEST)) break;
    let x = hx;
    let y = hy;
    if (act === Act.MARKET) [x, y] = placeFor(sim, s, 'shop', uid, 40 + (sim.day % 5), hx, hy);
    else if (act === Act.SOCIAL) [x, y] = socialPlace(sim, s, i);
    else if (act === Act.WORSHIP) [x, y] = placeFor(sim, s, 'civic', s.id, 66, s.x, s.y);
    else if (act === Act.LEISURE) [x, y] = era >= 10 && rng.chance(0.4) ? placeFor(sim, s, 'shop', uid, 40 + (sim.day % 5), hx, hy) : placeFor(sim, s, 'park', uid, 50 + (sim.day % 3), hx, hy);
    else if (act === Act.PROTEST) {
      [x, y] = placeFor(sim, s, 'civic', s.id, 77, s.x, s.y);
      tally.protest.set(s.id, (tally.protest.get(s.id) ?? 0) + 1);
    }
    segPush(act, h, x, y);
    doErrand(sim, s, i, act, dt, tally);
    h += act === Act.PROTEST ? 12 : 6;
  }
  segPush(Act.HOME, Math.min(h, bed - 2), hx, hy);
  segPush(Act.SLEEP, bed, hx, hy);
  segCommit(p, i);
  void danger;
}

/** Where to meet friends: a friend's home, a square or a café. */
function socialPlace(sim: Simulation, s: Settlement, i: number): [number, number] {
  const p = sim.people;
  for (let k = 0; k < 3; k++) {
    const f = p.slotOf(p.friends[i * 3 + k]);
    if (f >= 0 && p.settlement[f] === p.settlement[i] && (p.homeXY[f * 2] !== 0 || p.homeXY[f * 2 + 1] !== 0) && (sim.day + k) % 3 === 0) return [p.homeXY[f * 2] + 0.03, p.homeXY[f * 2 + 1]];
  }
  return placeFor(sim, s, sim.day % 2 === 0 ? 'park' : 'shop', p.uid[i], 60 + (sim.day % 4), p.homeXY[i * 2], p.homeXY[i * 2 + 1]);
}

/** What an errand changes: money, needs, friendships, love, rivalries. */
function doErrand(sim: Simulation, s: Settlement, i: number, act: number, dt: number, tally: Tally): void {
  const p = sim.people;
  const n = i * 5;
  const nd = p.needs;
  switch (act) {
    case Act.MARKET: {
      const spend = Math.min(p.wealth[i] * 0.05, 0.02 * dt);
      p.wealth[i] -= spend;
      nd[n + Need.FOOD] = Math.max(0, nd[n + Need.FOOD] - Math.round(35 * clamp01(s.ration + 0.2)));
      break;
    }
    case Act.SOCIAL:
      meet(sim, s, i, tally);
      nd[n + Need.SOCIAL] = Math.max(0, nd[n + Need.SOCIAL] - 45);
      nd[n + Need.LEISURE] = Math.max(0, nd[n + Need.LEISURE] - 10);
      break;
    case Act.WORSHIP:
      nd[n + Need.LEISURE] = Math.max(0, nd[n + Need.LEISURE] - 40);
      nd[n + Need.SOCIAL] = Math.max(0, nd[n + Need.SOCIAL] - 15);
      nd[n + Need.SAFETY] = Math.max(0, nd[n + Need.SAFETY] - 8);
      break;
    case Act.LEISURE:
      p.wealth[i] = Math.max(0, p.wealth[i] - Math.min(p.wealth[i] * 0.02, 0.01 * dt));
      nd[n + Need.LEISURE] = Math.max(0, nd[n + Need.LEISURE] - 35);
      break;
    case Act.PROTEST: {
      const pol = sim.polities[s.polity];
      if (pol) pol.unrest = Math.min(1, pol.unrest + 0.00004 * dt);
      nd[n + Need.SOCIAL] = Math.max(0, nd[n + Need.SOCIAL] - 20);
      break;
    }
    default:
      break;
  }
}

/** Looking for work: the town's openings, matched to the person (life.ts rules). */
function seekWork(sim: Simulation, s: Settlement, i: number): void {
  const p = sim.people;
  if (!sim.rng.chance(0.35)) return;
  const j = chooseJob(sim, s, i);
  if (j !== Job.UNEMPLOYED && j !== Job.FORAGER && s.gap[j] > 0.2) {
    setJob(sim, s, i, j);
    p.remember(i, Mem.HIRED, sim.day, j);
    p.workXY[i * 2] = 0;
    settleIn(sim, s, i);
  }
}

/** Two people spend time together: friendship, love or a grudge. */
function meet(sim: Simulation, s: Settlement, i: number, tally: Tally): void {
  const p = sim.people;
  const rng = sim.rng;
  const m = s.members;
  if (m.length < 2) return;
  // Friends first; otherwise somebody of about the same age.
  let j = -1;
  for (let k = 0; k < 3 && j < 0; k++) {
    const f = p.slotOf(p.friends[i * 3 + k]);
    if (f >= 0 && p.settlement[f] === s.id && rng.chance(0.6)) j = f;
  }
  const ai = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  for (let t = 0; t < 6 && j < 0; t++) {
    const c = m[rng.int(m.length)];
    if (c === i || p.uid[c] === p.rival[i]) continue;
    const ac = (sim.day - p.birthDay[c]) / DAYS_PER_YEAR;
    if (ac < 14 || Math.abs(ac - ai) > 15) continue;
    j = c;
  }
  if (j < 0) return;
  const ti = i * TRAIT_COUNT;
  const tj = j * TRAIT_COUNT;
  const tr = p.traits;
  const clash = (Math.max(0, tr[ti + Trait.AGGRESSION]) + Math.max(0, tr[tj + Trait.AGGRESSION])) / 200 + Math.abs(tr[ti + Trait.FAITH] - tr[tj + Trait.FAITH]) / 400 + Math.abs(tr[ti + Trait.OPENNESS] - tr[tj + Trait.OPENNESS]) / 400;
  const warmth = (Math.max(0, tr[ti + Trait.SOCIABILITY]) + Math.max(0, tr[tj + Trait.SOCIABILITY]) + Math.max(0, tr[ti + Trait.ALTRUISM]) + Math.max(0, tr[tj + Trait.ALTRUISM])) / 400;
  if (clash > 0.62 && rng.chance((clash - 0.6) * 0.5)) {
    // A quarrel: rivals, and sometimes blows.
    if (p.rival[i] === p.uid[j] && rng.chance(0.12)) {
      const loser = rng.chance(0.5) ? i : j;
      p.health[loser] = Math.max(1, p.health[loser] - 10 - rng.int(20));
      tally.fights++;
      if (p.health[loser] < 8 && rng.chance(0.15)) sim.killPerson(loser, Death.ATTACK);
      return;
    }
    p.rival[i] = p.uid[j];
    p.rival[j] = p.uid[i];
    return;
  }
  if (rng.chance(0.25 + warmth * 0.5)) befriend(p, i, j);
  // Love: two single adults of about the same age.
  if (p.spouse[i] === 0 && p.spouse[j] === 0 && p.sex[i] !== p.sex[j] && ai >= 18 && ai < 50 && Math.abs(ai - (sim.day - p.birthDay[j]) / DAYS_PER_YEAR) < 12 && !related(p, i, j) && rng.chance(0.006 + warmth * 0.01)) {
    marry(sim, i, j);
    // Newly-weds share a home.
    p.homeXY[j * 2] = p.homeXY[i * 2];
    p.homeXY[j * 2 + 1] = p.homeXY[i * 2 + 1];
  }
}

function related(p: Simulation['people'], a: number, b: number): boolean {
  const ua = p.uid[a];
  const ub = p.uid[b];
  if (p.father[a] === ub || p.mother[a] === ub || p.father[b] === ua || p.mother[b] === ua) return true;
  return (p.father[a] !== 0 && p.father[a] === p.father[b]) || (p.mother[a] !== 0 && p.mother[a] === p.mother[b]);
}

function befriend(p: Simulation['people'], a: number, b: number): void {
  const ua = p.uid[a];
  const ub = p.uid[b];
  const add = (x: number, u: number): void => {
    for (let k = 0; k < 3; k++) if (p.friends[x * 3 + k] === u) return;
    for (let k = 0; k < 3; k++) {
      if (p.friends[x * 3 + k] === 0 || p.slotOf(p.friends[x * 3 + k]) < 0) {
        p.friends[x * 3 + k] = u;
        return;
      }
    }
  };
  add(a, ub);
  add(b, ua);
  if (p.rival[a] === ub) p.rival[a] = 0;
  if (p.rival[b] === ua) p.rival[b] = 0;
}

// ───────────────────────────── stories ─────────────────────────────

function report(sim: Simulation, tally: Tally): void {
  for (const [sid, t] of tally.fled) {
    if (t.n < 8) continue;
    const s = sim.settlements[sid];
    const to = sim.settlements[t.to];
    if (!s) continue;
    sim.events.news(sim.day, 'move', `${t.n} moradores de ${s.name} fogem de ${t.why}${to ? ` e seguem para ${to.name}` : ''}.`, s.x, s.y, t.n >= 40 ? 1 : 0, { settlement: s.id, country: s.polity, headline: `Moradores fogem de ${s.name}`, category: 'sociedade' });
  }
  for (const [sid, n] of tally.back) {
    const s = sim.settlements[sid];
    if (!s || n < 10) continue;
    sim.events.news(sim.day, 'move', `${n} refugiados voltam para casa em ${s.name}, agora fora de perigo.`, s.x, s.y, 0, { settlement: s.id, country: s.polity, headline: `Refugiados voltam para ${s.name}`, category: 'sociedade' });
  }
  for (const [sid, n] of tally.protest) {
    const s = sim.settlements[sid];
    if (!s || n < 15) continue;
    const pol = sim.polities[s.polity];
    const key = `protest:${sid}`;
    const last = protestDay.get(sim)?.get(key) ?? -999;
    if (sim.day - last < 30) continue;
    let m = protestDay.get(sim);
    if (!m) protestDay.set(sim, (m = new Map()));
    m.set(key, sim.day);
    sim.events.news(sim.day, 'revolt', `Cerca de ${n} pessoas protestam nas ruas de ${s.name}${pol ? ` contra o governo de ${pol.name}` : ''}.`, s.x, s.y, n >= 60 ? 1 : 0, { settlement: s.id, country: s.polity, headline: `Protesto em ${s.name}`, category: 'politica' });
  }
}

const protestDay = new WeakMap<Simulation, Map<string, number>>();

// ───────────────────────────── positions (renderer, tools, hazards) ─────────────────────────────

/** Local hour (0…24) at a longitude for the world's time of day (fraction of the day at x = 0). */
export function localHour(sim: Simulation, x: number, dayFraction: number): number {
  return mod(dayFraction + x / sim.world.w, 1) * 24;
}

/**
 * Where a person is and what they are doing at a moment of the day (`dayFraction` = time of day at
 * longitude 0). Walking between activities takes the first part of each one.
 */
export function agentAt(sim: Simulation, i: number, dayFraction: number): { x: number; y: number; act: number; moving: boolean } {
  const p = sim.people;
  const n = p.planN[i];
  if (p.travelTo[i] > 0) {
    const [x, y] = journeyPoint(sim, i, sim.day + dayFraction);
    return { x, y, act: p.travelKind[i] === Trip.FLEE ? Act.FLEE : Act.TRAVEL, moving: true };
  }
  if (n === 0) return { x: p.homeXY[i * 2], y: p.homeXY[i * 2 + 1], act: Act.HOME, moving: false };
  const hx = p.homeXY[i * 2];
  const q = localHour(sim, hx || p.planX[i * 8], dayFraction) * 4;
  let k = 0;
  while (k + 1 < n && p.planH[i * 8 + k + 1] <= q) k++;
  const act = p.planA[i * 8 + k];
  const x1 = p.planX[i * 8 + k];
  const y1 = p.planY[i * 8 + k];
  if (k > 0) {
    const t0 = p.planH[i * 8 + k];
    const x0 = p.planX[i * 8 + k - 1];
    const y0 = p.planY[i * 8 + k - 1];
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const walkQ = Math.min(4, dist * 6 + 0.2);
    if (q - t0 < walkQ) {
      const f = (q - t0) / walkQ;
      return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, act, moving: true };
    }
  }
  return { x: x1, y: y1, act, moving: act === Act.TRAVEL || act === Act.FLEE };
}

/** Counts of what everybody is doing now, and average needs (for the population window). */
export function livingStats(sim: Simulation, dayFraction: number): { acts: number[]; needs: number[]; people: number; travelling: number } {
  const p = sim.people;
  const acts = new Array(ACT_NAMES.length).fill(0);
  const needs = new Array(NEED_COUNT).fill(0);
  let people = 0;
  let travelling = 0;
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    people++;
    const a = agentAt(sim, i, dayFraction);
    acts[a.act]++;
    if (p.travelTo[i] > 0) travelling++;
    for (let k = 0; k < NEED_COUNT; k++) needs[k] += p.needs[i * 5 + k];
  }
  for (let k = 0; k < NEED_COUNT; k++) needs[k] /= Math.max(1, people);
  return { acts, needs, people, travelling };
}

// ───────────────────────────── starting a living world ─────────────────────────────

/**
 * Converts a world created by the era bootstrap into a living one: every country keeps about the
 * chosen number of inhabitants (the capital the largest share), all of them individuals; the
 * statistical crowd is dropped. Called by bootstrap.ts before markets, clubs and plants are set up.
 */
export function livingPopulationTargets(sim: Simulation, cities: { s: Settlement; pop: number }[], countries = 1): void {
  // Many countries share the world-wide limit.
  const cap = Math.min(capOf(sim), (totalCapOf(sim) * 0.97) / Math.max(1, countries));
  if (cities.length === 0) return;
  const total = cities.reduce((a, c) => a + c.pop, 0);
  const capital = cities[0];
  const capShare = cities.length > 1 ? 0.42 : 1;
  const rest = Math.max(1, total - capital.pop);
  const want = cap * (0.9 + 0.1 * sim.rng.float());
  capital.pop = want * capShare;
  for (let k = 1; k < cities.length; k++) cities[k].pop = Math.max(25, (want * (1 - capShare) * cities[k].pop) / rest);
}

/** How many towns a living country starts with (enough people for each to be a real town). */
export function livingTownCount(sim: Simulation, available: number): number {
  return Math.min(available, Math.max(2, Math.round(capOf(sim) / 320)));
}

/** True if the person is a child following the household (for drawing families together). */
export function isChild(sim: Simulation, i: number): boolean {
  return (sim.day - sim.people.birthDay[i]) / DAYS_PER_YEAR < 16;
}

/** Hooks for other systems (weather, war) to tell people what is around them. */
export interface Hazards {
  /** Extra danger at a point today (radiation zones, tornado paths…), 0 … 1. */
  at(x: number, y: number): number;
  /** Storm expected today at a point, 0 … 1. */
  storm(x: number, y: number): number;
}

export const NO_HAZARDS: Hazards = { at: () => 0, storm: () => 0 };

export { Sex, Tech };

// The player's move orders (sandbox.ts) start journeys here.
setOrderJourney(orderJourney);
