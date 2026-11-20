import { mod } from '../core/math';
import { FOOD_GROUP_COUNT } from '../world/resources';
import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { aggGroups } from './economy';
import { Tech, waterReachOf } from './tech';
import { claimTerritory, releaseTerritory, routeOpen, shrinkTerritory, siteQuality, territoryRadius } from './territory';
import { clearCity } from './urban';
import { Building, COHORTS, GOOD_COUNT, Mem, TRAIT_COUNT, Trait } from './types';
import { cityCap } from './rules';

/**
 * Movement of peoples: seasonal relocation of nomadic bands, settling down, and the splitting of
 * communities that outgrow their land — the mechanism by which humanity spreads over the planet.
 */

/** Tiles of open water a group can cross with the boats it knows how to build. */
function waterReach(s: Settlement): number {
  return waterReachOf(s.tech);
}

/** How cold a winter (°C, coldest month) the group can endure with its technology. */
export function coldLimit(s: Settlement): number {
  let limit = 6;
  if (s.tech[Tech.FIRE]) limit -= 9;
  if (s.tech[Tech.CLOTHING]) limit -= 12;
  if (s.tech[Tech.SHELTER]) limit -= 9;
  if (s.tech[Tech.WEAVING]) limit -= 4;
  return limit;
}

interface Site {
  x: number;
  y: number;
  q: number;
}

/** Looks for a place to live within [rMin, rMax] tiles of an origin. */
export function findSite(sim: Simulation, s: Settlement, ox: number, oy: number, rMin: number, rMax: number, tries: number, radius: number): Site | null {
  const world = sim.world;
  const rng = sim.rng;
  const limit = coldLimit(s);
  const water = waterReach(s);
  let best: Site | null = null;
  for (let k = 0; k < tries; k++) {
    const ang = rng.float() * Math.PI * 2;
    const dist = rMin + rng.float() * (rMax - rMin);
    const x = mod(Math.round(ox + Math.cos(ang) * dist), world.w);
    const y = Math.round(oy + Math.sin(ang) * dist);
    if (y < 2 || y >= world.h - 2) continue;
    const i = y * world.w + x;
    if (world.isWater(i) || world.owner[i] !== 0) continue;
    if (world.tempMean(i) - world.tempAmp(i) < limit) continue;
    let q = siteQuality(sim, x, y, radius, s);
    if (q <= 0) continue;
    // Nearer is better, all else equal: moving costs effort.
    q *= 1 - 0.25 * (dist / rMax);
    if (best && q <= best.q) continue;
    if (!routeOpen(sim, Math.round(ox), Math.round(oy), x, y, water)) continue;
    best = { x, y, q };
  }
  return best;
}

/** Starts the walk to a new site. Territory is given up now and claimed on arrival. */
export function startTravel(sim: Simulation, s: Settlement, tx: number, ty: number): void {
  const world = sim.world;
  releaseTerritory(sim, s);
  let dx = tx - s.x;
  if (dx > world.w / 2) dx -= world.w;
  else if (dx < -world.w / 2) dx += world.w;
  const dist = Math.hypot(dx, ty - s.y);
  s.travel = { fromX: s.x, fromY: s.y, toX: s.x + dx, toY: ty, start: sim.day, end: sim.day + Math.max(2, Math.ceil(dist / 2.2)) };
  s.catchment = null;
  s.farmArea = 0;
  sim.travelling.add(s.id);
}

/** Completes a journey: the group makes camp and takes possession of the surrounding land. */
export function arrive(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const t = s.travel;
  if (!t) return;
  s.x = mod(t.toX, world.w);
  s.y = t.toY;
  s.travel = null;
  s.lastMoveDay = sim.day;
  sim.travelling.delete(s.id);
  s.radius = territoryRadius(s.population(), s.nomadic);
  claimTerritory(sim, s);
  sim.refreshCatchment(s);
  sim.invalidateNeighbors();
  s.fishStock = 1;
  // Tents are pitched again at once.
  if (s.nomadic) s.buildings[Building.SHELTER] = Math.max(s.buildings[Building.SHELTER], Math.ceil(s.population() / 5.5));
}

/** Monthly check for nomads: is it time to move camp? */
export function nomadCheck(sim: Simulation, s: Settlement): void {
  if (!s.nomadic || s.travel || !s.catchment) return;
  const since = sim.day - s.lastMoveDay;
  if (since < 75 || sim.day < s.nextMoveTry) return;
  const c = s.catchment;
  const wild = sim.wild;
  let stock = 0;
  for (let k = 0; k < c.cells.length; k++) stock += wild.plants[c.cells[k]] + wild.game[c.cells[k]];
  stock = c.cells.length > 0 ? stock / (2 * c.cells.length) : 1;
  const hungry = s.ration < 0.86 && since > 120;
  const depleted = stock < 0.44;
  if (!hungry && !depleted) return;
  const here = siteQuality(sim, Math.round(s.x), Math.round(s.y), s.radius, s);
  const site = findSite(sim, s, s.x, s.y, 9, 24, 9, s.radius);
  if (!site || site.q < here * 1.12) {
    // Nothing better within reach: stay put for a season before looking again.
    s.nextMoveTry = sim.day + 90 + sim.rng.int(60);
    return;
  }
  startTravel(sim, s, site.x, site.y);
}

/** Yearly: a band that can live in one place all year round stops wandering. */
export function maybeSettleDown(sim: Simulation, s: Settlement): void {
  if (!s.nomadic || s.travel || !s.catchment || !s.tech[Tech.SHELTER]) return;
  const c = s.catchment;
  const pop = s.population();
  const need = pop * 12;
  const richWaters = s.tech[Tech.FISHING] && c.fishMSY >= need * 0.5;
  const farms = s.tech[Tech.AGRICULTURE] === 1 && c.arable.length >= 2;
  // Storage lets a band stay put only where the land is generous all year.
  const larder = s.tech[Tech.POTTERY] === 1 && s.capacity >= pop * 2.4 && c.growSum >= 6.5;
  if (!richWaters && !farms && !larder) return;
  s.nomadic = false;
  const r = territoryRadius(pop, false);
  if (r < s.radius) shrinkTerritory(sim, s, r);
  else {
    s.radius = r;
    claimTerritory(sim, s);
  }
  sim.refreshCatchment(s);
  const why = farms ? 'para cuidar de suas lavouras' : richWaters ? 'junto às águas ricas em peixe' : 'graças às suas reservas de alimento';
  s.note(sim.day, `O bando fixou-se ${why}.`);
  if (!sim.flags.firstVillage) {
    sim.flags.firstVillage = true;
    sim.events.add(sim.day, 'found', `Surge o primeiro povoado permanente do mundo: ${s.name}, fixado ${why}.`, s.x, s.y, 3, s.id);
  } else {
    sim.events.add(sim.day, 'found', `${s.name} tornou-se um povoado permanente.`, s.x, s.y, 1, s.id);
  }
}

/** Largest community that holds together without splitting, given its social tools. */
function socialLimit(s: Settlement): number {
  if (s.nomadic) return s.tech[Tech.LANGUAGE] ? 62 : 46;
  // Laws, money and markets hold cities of millions together.
  if (s.tech[Tech.LAW] || s.tech[Tech.COINAGE]) return Infinity;
  if (s.tech[Tech.WRITING]) return 400000;
  if (s.buildings[Building.HALL] > 0) return s.tech[Tech.MASONRY] ? 40000 : 6000;
  return 700;
}

/** Smallest farming village that sends out colonists of its own accord. */
const BUD_POP = 130;

/** Yearly chance that a farming village founds a daughter village although it is not crowded. */
function budChance(sim: Simulation, s: Settlement): number {
  // Ambitious leaders send settlers out; established towns with trade keep their young.
  const leader = sim.people.slotOf(s.leaderUid);
  const drive = leader >= 0 ? 0.7 + sim.people.traits[leader * TRAIT_COUNT + Trait.AMBITION] / 170 : 1;
  const towns = s.tech[Tech.COINAGE] ? 0.5 : 1;
  return Math.min(0.3, 0.015 * sim.config.pace * drive * towns);
}

/** Yearly: when a community is too large for its land or its bonds, part of it leaves to found a new one. */
export function maybeSplit(sim: Simulation, s: Settlement): void {
  if (s.travel || !s.catchment || sim.day < s.nextSplitTry) return;
  const pop = s.population();
  const minPop = s.nomadic ? 38 : 110;
  if (pop < minPop) return;
  // A city at the world's population limit sends people out to found towns nearby.
  const cap = cityCap(sim.config.rules);
  const full = pop > cap * 0.95;
  // Market towns are fed by trade; new villages are founded from the countryside.
  if (pop > 20000 && s.tech[Tech.COINAGE] && !full) return;
  const restless = s.members.length > 0 ? s.last.restless / s.members.length : 0;
  const crowded = pop > s.capacity * 0.95 || s.ration < 0.87 || restless > 0.3;
  const tooBig = pop > socialLimit(s) || full;
  // Young families want fields of their own: farming villages bud off daughter villages nearby —
  // the way farming spread across whole continents. The god-game pace makes it brisker.
  const budding = !crowded && !tooBig && !s.nomadic && s.tech[Tech.AGRICULTURE] === 1 && pop >= BUD_POP && pop < 60000 && sim.rng.chance(budChance(sim, s));
  if (!crowded && !tooBig && !budding) return;
  if (sim.day - s.lastMoveDay < 200 && s.nomadic) return;

  let frac = s.nomadic ? sim.rng.range(0.38, 0.5) : sim.rng.range(0.1, 0.22);
  if (full) frac = Math.max(frac, (pop - cap * 0.8) / pop);
  const groupSize = Math.max(15, pop * frac);
  const radius = territoryRadius(groupSize, s.nomadic || !s.tech[Tech.AGRICULTURE]);
  const rMax = s.tech[Tech.SAILING] ? 80 : s.nomadic ? 42 : 34;
  const site = findSite(sim, s, s.x, s.y, s.nomadic ? 13 : 9, rMax, 18, radius);
  if (!site || site.q < groupSize * (full ? 0.3 : 1.05)) {
    // Nowhere to go: the hungriest drift to kin who are better off; try again in a few years.
    s.nextSplitTry = sim.day + 365 * (full ? 1 : 2 + sim.rng.int(4));
    if (s.ration < 0.82 || full) emigrate(sim, s);
    return;
  }
  splitOff(sim, s, site.x, site.y, groupSize / pop);
}

/** Part of a community leaves under a leader and founds a new settlement at (x, y). */
export function splitOff(sim: Simulation, s: Settlement, x: number, y: number, frac: number): Settlement | null {
  const p = sim.people;
  const rng = sim.rng;
  // The founder: the boldest and most ambitious adult who is not the current leader.
  let leader = -1;
  let best = -Infinity;
  for (const i of s.members) {
    if (p.uid[i] === s.leaderUid) continue;
    const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (age < 20 || age > 55) continue;
    const tb = i * TRAIT_COUNT;
    const sc = p.traits[tb + Trait.AMBITION] + p.traits[tb + Trait.COURAGE] + p.traits[tb + Trait.OPENNESS] * 0.7 + rng.float() * 50;
    if (sc > best) {
      best = sc;
      leader = i;
    }
  }
  // Whole households leave together.
  const households = new Map<number, number[]>();
  for (const i of s.members) {
    const hh = p.household[i];
    const list = households.get(hh);
    if (list) list.push(i);
    else households.set(hh, [i]);
  }
  const want = Math.round(s.members.length * frac);
  const going: number[] = [];
  const chosen = new Set<number>();
  const takeHousehold = (hh: number): void => {
    if (chosen.has(hh)) return;
    chosen.add(hh);
    const list = households.get(hh);
    if (list) for (const i of list) going.push(i);
  };
  if (leader >= 0) takeHousehold(p.household[leader]);
  const leaderHH = s.leaderUid !== 0 && p.slotOf(s.leaderUid) >= 0 ? p.household[p.slotOf(s.leaderUid)] : -1;
  const keys = Array.from(households.keys());
  for (let k = keys.length - 1; k > 0; k--) {
    const j = rng.int(k + 1);
    const tmp = keys[k];
    keys[k] = keys[j];
    keys[j] = tmp;
  }
  for (const hh of keys) {
    if (going.length >= want) break;
    if (hh === leaderHH) continue;
    takeHousehold(hh);
  }
  const aggMove = new Float32Array(COHORTS);
  let aggTotal = 0;
  for (let b = 0; b < COHORTS; b++) {
    aggMove[b] = s.agg[b] * frac;
    aggTotal += aggMove[b];
  }
  if (going.length + aggTotal < 8) return null;

  const child = sim.createSettlement(s.x, s.y, s.culture, s.polity, s.nomadic || !s.tech[Tech.AGRICULTURE], s.id);
  child.tech.set(s.tech);
  child.techProgress.set(s.techProgress);
  child.crops.set(s.crops);
  child.animals.set(s.animals);
  child.metalAccess.set(s.metalAccess);
  child.plan.set(s.plan);
  const share = (going.length + aggTotal) / Math.max(1, s.population());
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) {
    child.food[fg] = s.food[fg] * share;
    s.food[fg] -= child.food[fg];
  }
  for (let g = 0; g < GOOD_COUNT; g++) {
    child.goods[g] = s.goods[g] * share;
    s.goods[g] -= child.goods[g];
  }
  for (let a = 0; a < s.livestock.length; a++) {
    child.livestock[a] = s.livestock[a] * share;
    s.livestock[a] -= child.livestock[a];
  }
  for (let b = 0; b < COHORTS; b++) {
    child.agg[b] = aggMove[b];
    s.agg[b] -= aggMove[b];
  }
  for (const i of going) {
    sim.movePerson(i, child, false);
    p.remember(i, Mem.MOVED, sim.day, child.placeId);
  }
  child.ration = s.ration;
  child.diet = s.diet;
  if (leader >= 0) {
    child.leaderUid = p.uid[leader];
    child.leaderSince = sim.day;
    child.founderUid = p.uid[leader];
    p.flags[leader] |= PFlag.LEADER | PFlag.NOTABLE;
    p.remember(leader, Mem.FOUNDED, sim.day, child.placeId);
  }
  child.buildings[Building.SHELTER] = Math.ceil(child.population() / 5.5);
  // Walk to the new home.
  const world = sim.world;
  let dx = x - s.x;
  if (dx > world.w / 2) dx -= world.w;
  else if (dx < -world.w / 2) dx += world.w;
  const dist = Math.hypot(dx, y - s.y);
  child.travel = { fromX: s.x, fromY: s.y, toX: s.x + dx, toY: y, start: sim.day, end: sim.day + Math.max(2, Math.ceil(dist / 2.2)) };
  sim.travelling.add(child.id);

  const who = leader >= 0 ? `, liderados por ${sim.personName(leader)},` : '';
  const n = Math.round(child.population());
  s.note(sim.day, `${n} pessoas${who} partiram para fundar ${child.name}.`);
  child.note(sim.day, `Fundado por ${n} pessoas vindas de ${s.name}.`);
  sim.events.add(sim.day, 'found', `${n} pessoas deixam ${s.name}${who} e fundam ${child.name}.`, x, y, s.nomadic ? 0 : 1, child.id, leader >= 0 ? p.uid[leader] : 0);
  sim.stats.settlementsFounded++;
  return child;
}

/** A hungry minority moves in with better-off neighbours of the same culture. */
function emigrate(sim: Simulation, s: Settlement): void {
  const p = sim.people;
  let dest: Settlement | null = null;
  for (const nid of sim.neighbors(s)) {
    const o = sim.settlements[nid];
    if (!o || !o.alive || o.travel || o.culture !== s.culture) continue;
    if (o.ration >= 0.96 && o.population() < o.capacity * 0.8 && o.population() < cityCap(sim.config.rules) * 0.8) {
      dest = o;
      break;
    }
  }
  if (!dest) return;
  const frac = 0.12;
  const moving: number[] = [];
  for (const i of s.members) if (sim.rng.chance(frac) && p.uid[i] !== s.leaderUid) moving.push(i);
  // Keep couples and small children together.
  const set = new Set(moving);
  for (const i of moving) {
    const sp = p.slotOf(p.spouse[i]);
    if (sp >= 0 && p.settlement[sp] === s.id) set.add(sp);
  }
  for (const i of s.members) {
    const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (age >= 14) continue;
    const mo = p.slotOf(p.mother[i]);
    if (mo >= 0 && set.has(mo)) set.add(i);
  }
  let count = 0;
  for (const i of set) {
    sim.movePerson(i, dest, true);
    count++;
  }
  for (let b = 0; b < COHORTS; b++) {
    const mv = s.agg[b] * frac;
    s.agg[b] -= mv;
    dest.agg[b] += mv;
    count += mv;
  }
  if (count >= 1) {
    s.note(sim.day, `${Math.round(count)} pessoas, sem ter o que comer, mudaram-se para ${dest.name}.`);
    dest.note(sim.day, `Acolheu ${Math.round(count)} pessoas vindas de ${s.name}.`);
  }
}

/** The end of a settlement: its last people leave or die; ruins may remain. */
export function abandon(sim: Simulation, s: Settlement, reason: string): void {
  if (!s.alive) return;
  const p = sim.people;
  // Survivors, if any, join the nearest living community.
  if (s.members.length > 0) {
    let dest: Settlement | null = null;
    let bestD = Infinity;
    for (const o of sim.settlements) {
      if (!o || !o.alive || o === s || o.travel) continue;
      const d = sim.world.dist(s.x, s.y, o.x, o.y);
      if (d < bestD && d < 60) {
        bestD = d;
        dest = o;
      }
    }
    for (const i of s.members.slice()) {
      if (dest) sim.movePerson(i, dest, true);
      else sim.killPerson(i, 6);
    }
    if (dest) {
      const g = aggGroups(s);
      if (g.children + g.adults + g.elders > 0) for (let b = 0; b < COHORTS; b++) dest.agg[b] += s.agg[b];
    }
  }
  s.agg.fill(0);
  const hadTown = !s.nomadic && (s.buildingCount() >= 6 || s.urbanTiles > 0);
  if (s.urbanTiles > 0) clearCity(sim, s);
  releaseTerritory(sim, s, hadTown);
  s.alive = false;
  sim.travelling.delete(s.id);
  if (hadTown) {
    sim.ruins.push({ x: s.x, y: s.y, name: s.name, day: sim.day, peak: Math.round(s.peakPop), buildings: Math.min(60, s.buildingCount()) });
    sim.events.add(sim.day, 'ruin', `${s.name} foi abandonada (${reason}). Restam apenas ruínas.`, s.x, s.y, s.peakPop > 400 ? 2 : 1, 0);
  } else if (s.peakPop > 80) {
    sim.events.add(sim.day, 'ruin', `O povo de ${s.name} desapareceu (${reason}).`, s.x, s.y, 1, 0);
  }
  sim.removeSettlement(s);
}
