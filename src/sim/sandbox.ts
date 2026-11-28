import { clamp, mod } from '../core/math';
import { Biome } from '../world/biomes';
import { DAYS_PER_YEAR } from './Clock';
import { headTitle, polityDisplayName, type Polity } from './country';
import { NAME_STYLES, pickStyle } from './names';
import { PFlag } from './People';
import { capitalOf, setRuler, succession, updatePolity } from './politics';
import { adoptSpecies } from './research';
import { pruneRoads } from './roads';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { chooseLeader, yearlyMarriages } from './social';
import { Tech, eraOf } from './tech';
import { claimTerritory, computeCatchment, releaseTerritory, territoryRadius } from './territory';
import { Death, Good, Sex, Skill } from './types';
import { clearCity } from './urban';

/**
 * The player's hand in the human world: placing people one at a time (as in a sandbox god game),
 * erasing people and whole towns, and choosing who governs a country.
 *
 * People placed by the player are the first of their kind: they know how to make tools, fire,
 * clothes, simple shelters and — where the land has wild cereals and animals to tame — how to
 * farm and herd. Their community starts with tents and grows, with the ordinary simulation, into
 * a village, a town, a city and a nation.
 */

/** What the first people placed on an empty world know: the early Neolithic. */
export const FIRST_KNOWLEDGE = [
  Tech.STONE_TOOLS, Tech.FIRE, Tech.LANGUAGE, Tech.CLOTHING, Tech.BOW, Tech.FISHING, Tech.POLISHED_STONE, Tech.POTTERY, Tech.AGRICULTURE, Tech.HERDING, Tech.WEAVING,
];

/** Distance (tiles) within which a new person joins an existing community instead of founding one. */
const JOIN_RANGE = 5;
/** Distance within which a new community is founded by colonists of a nearby people (same culture and country). */
const KIN_RANGE = 26;

function nearest(sim: Simulation, x: number, y: number, range: number): Settlement | null {
  let best: Settlement | null = null;
  let bd = range;
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.travel) continue;
    const d = sim.world.dist(x, y, s.x, s.y);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** Founds a tiny community (a camp of tents) around a first inhabitant (or settlers from `from`). */
function foundCommunity(sim: Simulation, x: number, y: number, from: Settlement | null = null): Settlement {
  const world = sim.world;
  const kin = from ?? nearest(sim, x, y, KIN_RANGE);
  let culture: number;
  if (kin) culture = kin.culture;
  else {
    const i = Math.round(y) * world.w + mod(Math.round(x), world.w);
    const used = new Set(sim.cultures.map((c) => c.style));
    culture = sim.createCulture(pickStyle(sim.rng, world.tempMean(i), world.precip(i), used), 0).id;
  }
  const s = sim.createSettlement(x, y, culture, kin ? kin.polity : -1, false, kin ? kin.id : 0);
  if (kin && from) s.metalAccess.set(kin.metalAccess);
  if (kin) {
    s.tech.set(kin.tech);
    s.crops.set(kin.crops);
    s.animals.set(kin.animals);
  } else {
    for (const t of FIRST_KNOWLEDGE) s.tech[t] = 1;
  }
  sim.worldEra = Math.max(sim.worldEra, eraOf(s.tech));
  if (!sim.cultures[culture].origin) sim.cultures[culture].origin = s.placeId;
  s.nomadic = false;
  s.radius = territoryRadius(10, false);
  s.goods[Good.WOOD] = 6;
  s.goods[Good.HIDES] = 3;
  s.goods[Good.TOOLS] = 2;
  s.food[0] = 3;
  s.food[2] = 2;
  if (!from) s.metalAccess.fill(0);
  claimTerritory(sim, s);
  computeCatchment(sim, s);
  if (adoptSpecies(sim, s, true)) computeCatchment(sim, s);
  for (let a = 0; a < s.animals.length; a++) if (s.animals[a]) s.livestock[a] = Math.max(s.livestock[a], 2);
  s.note(sim.day, kin ? `Fundado por gente vinda de ${kin.name}.` : 'Os primeiros humanos chegam a estas terras e erguem suas barracas.');
  const first = sim.aliveSettlements() <= 1;
  sim.events.add(sim.day, 'found', first ? `Os primeiros humanos do mundo erguem suas barracas: nasce ${s.name}.` : kin ? `Um novo acampamento surge perto de ${kin.name}: ${s.name}.` : `Um novo povo surge no mundo: ${s.name}.`, s.x, s.y, first ? 3 : kin ? 0 : 1, s.id);
  return s;
}

/**
 * Points for a crowd of `n` new people around (x, y): a sunflower spiral (nobody stands on anybody,
 * evenly spread, densest at the centre), on dry land only.
 */
export function batchPoints(world: Simulation['world'], x: number, y: number, n = 100): [number, number][] {
  const points: [number, number][] = [];
  const spacing = 0.05;
  for (let k = 0; points.length < n && k < n * 4; k++) {
    const r = spacing * Math.sqrt(k + 0.5);
    const a = k * 2.39996;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (world.landAt(px, py)) points.push([px, py]);
  }
  return points;
}

/**
 * Places one person at a point of the map. Near an existing community they join it; otherwise they
 * found a new one. Returns the person's slot, or −1 if nobody can be placed there (water).
 */
/** Dry ground at or near a point (a click right at the shore moves inland), or null. */
function landNear(world: Simulation['world'], x: number, y: number): { x: number; y: number } | null {
  if (world.landAt(x, y)) return { x, y };
  for (const r of [0.15, 0.3, 0.5]) {
    for (let a = 0; a < 8; a++) {
      const qx = x + Math.cos((a * Math.PI) / 4) * r;
      const qy = y + Math.sin((a * Math.PI) / 4) * r;
      if (world.landAt(qx, qy)) return { x: qx, y: qy };
    }
  }
  return null;
}

/**
 * Places one person at a point of the map. Near an existing community they join it; otherwise they
 * found a new one. Returns the person's slot, −2 when the person joined the town's crowd (beyond
 * the people the simulation follows one by one), or −1 if nobody can be placed there (water).
 */
export function spawnHuman(sim: Simulation, x: number, y: number): number {
  const world = sim.world;
  const at = landNear(world, x, y);
  if (!at) return -1;
  x = at.x;
  y = at.y;
  const xi = mod(Math.round(x), world.w);
  const yi = clamp(Math.round(y), 1, world.h - 2);
  if (world.isWater(yi * world.w + xi) && world.isWater(clamp(Math.floor(y), 1, world.h - 2) * world.w + mod(Math.floor(x), world.w))) return -1;
  let s = nearest(sim, x, y, JOIN_RANGE);
  if (!s) s = foundCommunity(sim, x, y);
  const p = sim.people;
  const rng = sim.rng;
  // Past the number of people simulated one by one, newcomers join the town's crowd (they are
  // still born, work, eat and age — as part of the statistical population).
  if (!sim.canAddIndividual(s)) {
    s.agg[3 + rng.int(3)] += 1;
    s.food[0] += 1.5;
    return -2;
  }
  // Keep the sexes balanced so that families can form.
  let men = 0;
  let women = 0;
  for (const i of s.members) {
    if ((sim.day - p.birthDay[i]) / DAYS_PER_YEAR < 14) continue;
    if (p.sex[i] === Sex.MALE) men++;
    else women++;
  }
  const sex = men === women ? (rng.chance(0.5) ? Sex.MALE : Sex.FEMALE) : men < women ? Sex.MALE : Sex.FEMALE;
  const style = NAME_STYLES[sim.cultures[s.culture].style];
  const i = sim.createPerson(s, sex, rng.range(16, 32), rng.int(style.family.length), s.culture);
  p.household[i] = p.nextHousehold++;
  p.skills[i * 10 + Skill.FORAGE] = 25 + rng.int(35);
  p.skills[i * 10 + Skill.HUNT] = 20 + rng.int(35);
  p.skills[i * 10 + Skill.FISH] = 10 + rng.int(30);
  p.skills[i * 10 + Skill.LABOR] = 25 + rng.int(35);
  p.skills[i * 10 + Skill.BUILD] = 15 + rng.int(30);
  if (s.tech[Tech.AGRICULTURE]) p.skills[i * 10 + Skill.FARM] = 20 + rng.int(40);
  if (s.tech[Tech.HERDING]) p.skills[i * 10 + Skill.HERD] = 15 + rng.int(35);
  // The very first people of a world are remembered.
  if (sim.people.count <= 12) p.flags[i] |= PFlag.NOTABLE;
  s.food[0] += 1.5;
  if (s.leaderUid === 0 || p.slotOf(s.leaderUid) < 0) chooseLeader(sim, s, 0);
  // Singles pair up quickly in a small group.
  if (s.members.length >= 2) yearlyMarriages(sim, s);
  return i;
}

/**
 * Places a few small groups of first humans on good land far from each other (the "initial humans"
 * option of a new world). Each group founds its own people.
 */
export function seedSandbox(sim: Simulation, groups: number, perGroup = 6): Settlement[] {
  const world = sim.world;
  const rng = sim.rng;
  const cands: { x: number; y: number; score: number }[] = [];
  for (let k = 0; k < 8000; k++) {
    const x = rng.int(world.w);
    const y = 2 + rng.int(world.h - 4);
    const i = y * world.w + x;
    if (world.isWater(i)) continue;
    const t = world.tempMean(i);
    if (t - world.tempAmp(i) < -2 || t > 29) continue;
    const b = world.biome(i);
    if (b === Biome.HOT_DESERT || b === Biome.COLD_DESERT || b === Biome.ICE || b === Biome.ALPINE || b === Biome.MANGROVE || b === Biome.TUNDRA) continue;
    const score = world.fertility[i] / 255 + (world.hasRiver(i) ? 0.6 : 0) + (world.coastal(i) ? 0.25 : 0) - Math.abs(t - 17) / 25 + rng.float() * 0.4;
    cands.push({ x, y, score });
  }
  cands.sort((a, b) => b.score - a.score);
  const out: Settlement[] = [];
  const minDist = Math.max(KIN_RANGE * 2, world.w / (groups + 2) / 1.6);
  for (const c of cands) {
    if (out.length >= groups) break;
    if (out.some((o) => world.dist(c.x, c.y, o.x, o.y) < minDist)) continue;
    let s: Settlement | null = null;
    for (let k = 0; k < perGroup; k++) {
      const slot = spawnHuman(sim, c.x + 0.5 + (k % 3) * 0.1, c.y + 0.5 + Math.floor(k / 3) * 0.1);
      if (slot >= 0 && !s) s = sim.settlements[sim.people.settlement[slot]];
    }
    if (s) out.push(s);
  }
  return out;
}

/**
 * Moves people to another place (the player's selection): they join the community there, or found
 * a new one — a colony of their own people, with what their town knows.
 */
export function relocatePeople(sim: Simulation, slots: number[], x: number, y: number): { moved: number; to: Settlement | null } {
  const world = sim.world;
  const p = sim.people;
  const live = slots.filter((i) => p.alive[i]);
  if (live.length === 0) return { moved: 0, to: null };
  const at = landNear(world, x, y);
  if (!at) return { moved: 0, to: null };
  let dest = nearest(sim, at.x, at.y, JOIN_RANGE);
  if (!dest) {
    const origin = sim.settlements[p.settlement[live[0]]] ?? null;
    dest = foundCommunity(sim, at.x, at.y, origin);
  }
  let moved = 0;
  for (const i of live) {
    if (p.settlement[i] === dest.id) continue;
    sim.movePerson(i, dest, true);
    moved++;
  }
  if (moved > 0) {
    dest.note(sim.day, `${moved} ${moved === 1 ? 'pessoa chegou' : 'pessoas chegaram'} por vontade divina.`);
    sim.events.add(sim.day, 'god', `${moved} ${moved === 1 ? 'pessoa se muda' : 'pessoas se mudam'} para ${dest.name} por vontade divina.`, dest.x, dest.y, moved >= 20 ? 1 : 0, dest.id);
    if (dest.leaderUid === 0 || p.slotOf(dest.leaderUid) < 0) chooseLeader(sim, dest, 0);
  }
  return { moved, to: dest };
}

/** The community at a point: the one within reach, or a new camp founded there. */
export function settleAt(sim: Simulation, x: number, y: number, from: Settlement | null): Settlement {
  return nearest(sim, x, y, JOIN_RANGE) ?? foundCommunity(sim, x, y, from);
}

/** Whether the straight way between two points crosses open water (needs boats). */
function crossesWater(sim: Simulation, x0: number, y0: number, x1: number, y1: number): boolean {
  const world = sim.world;
  let dx = x1 - x0;
  if (dx > world.w / 2) dx -= world.w;
  if (dx < -world.w / 2) dx += world.w;
  const steps = Math.max(4, Math.ceil(Math.hypot(dx, y1 - y0)));
  let wet = 0;
  for (let k = 1; k < steps; k++) {
    const f = k / steps;
    const i = world.idx(Math.floor(mod(x0 + dx * f, world.w)), clamp(Math.floor(y0 + (y1 - y0) * f), 0, world.h - 1));
    if (world.isWater(i) && ++wet > 2) return true;
  }
  return false;
}

export interface MoveOrder {
  moved: number;
  to: Settlement | null;
  /** True when they walk there (Living Population); false when they move at once. */
  walking: boolean;
  /** Days until the last one arrives. */
  days: number;
  /** Left behind: soldiers on campaign, or no boats to cross the water. */
  blocked: number;
  reason: '' | 'none' | 'water';
}

/**
 * An order from the player to the selected people: go to that point and live there. In the Living
 * Population mode they walk (and sail, if their people has boats) and settle where they were sent
 * — joining the community there or founding one; otherwise they move at once.
 */
export function orderMove(sim: Simulation, slots: number[], x: number, y: number): MoveOrder {
  const p = sim.people;
  if (!sim.config.living.enabled) {
    const r = relocatePeople(sim, slots, x, y);
    return { moved: r.moved, to: r.to, walking: false, days: 0, blocked: 0, reason: r.moved > 0 ? '' : slots.length === 0 ? 'none' : 'water' };
  }
  const live = slots.filter((i) => p.alive[i]);
  if (live.length === 0) return { moved: 0, to: null, walking: true, days: 0, blocked: 0, reason: 'none' };
  const at = landNear(sim.world, x, y);
  if (!at) return { moved: 0, to: null, walking: true, days: 0, blocked: 0, reason: 'water' };
  // They head for the community there — or, if there is none, for the nearest town on the way,
  // and found the new one when they arrive (living.ts).
  const target = nearest(sim, at.x, at.y, JOIN_RANGE);
  let moved = 0;
  let blocked = 0;
  let days = 0;
  for (const i of live) {
    const home = sim.settlements[p.settlement[i]];
    if (p.squad[i] > 0) {
      blocked++;
      continue;
    }
    if (home && crossesWater(sim, p.homeXY[i * 2] || home.x, p.homeXY[i * 2 + 1] || home.y, at.x, at.y) && !home.tech[Tech.RAFTS]) {
      blocked++;
      continue;
    }
    const dest = target ?? home ?? null;
    if (!dest) continue;
    const jx = at.x + (((p.uid[i] * 37) % 9) - 4) * 0.05;
    const jy = at.y + (((p.uid[i] * 53) % 9) - 4) * 0.05;
    orderJourneyHook(sim, i, dest, jx, jy);
    moved++;
    days = Math.max(days, p.travelEnd[i] - sim.day);
  }
  return { moved, to: target, walking: true, days, blocked, reason: moved > 0 ? '' : 'water' };
}

/** Set by living.ts (it owns journeys); avoids a cycle between the two modules. */
let orderJourneyHook: (sim: Simulation, i: number, dest: Settlement, x: number, y: number) => void = () => {};
export function setOrderJourney(fn: typeof orderJourneyHook): void {
  orderJourneyHook = fn;
}

/** Removes a person from the world (the eraser). Family and community react as to a death. */
export function erasePerson(sim: Simulation, uid: number): boolean {
  const i = sim.people.slotOf(uid);
  if (i < 0) return false;
  sim.killPerson(i, Death.DIVINE);
  return true;
}

/**
 * Wipes a town off the map (the city eraser): its people, buildings, neighbourhoods, livestock and
 * land. Its country loses it at once (and may move its capital or vanish).
 */
export function eraseSettlement(sim: Simulation, s: Settlement): void {
  if (!s.alive) return;
  const pol = sim.polities[s.polity];
  const name = s.name;
  const pop = Math.round(s.population());
  for (const i of s.members.slice()) sim.killPerson(i, Death.DIVINE);
  for (let b = 0; b < s.agg.length; b++) sim.stats.deaths += s.agg[b];
  s.agg.fill(0);
  if (s.urbanTiles > 0) clearCity(sim, s);
  releaseTerritory(sim, s, false);
  s.alive = false;
  sim.travelling.delete(s.id);
  // Livestock that belonged to the town disappears with it.
  const a = sim.animals;
  for (let k = 0; k < a.hi; k++) if (a.alive[k] && a.home[k] === s.id) a.remove(k, sim.day, 'apagado com a cidade');
  sim.removeSettlement(s);
  pruneRoads(sim);
  sim.events.add(sim.day, 'god', `${name} foi apagada do mundo por vontade divina (${pop.toLocaleString('pt-BR')} habitantes).`, s.x, s.y, 2);
  if (pol && pol.alive) updatePolity(sim, pol);
}

/** Puts a person at the head of a country (any person, of any trait). */
export function makeRuler(sim: Simulation, slot: number, countryId: number): string {
  const p = sim.polities[countryId];
  if (!p || !p.alive || slot < 0) return 'País inexistente.';
  const people = sim.people;
  if (p.stage >= 3) {
    setRuler(sim, p, slot, 'escolhido pelos deuses', 2);
  } else {
    // Before the state, power is the leadership of the main settlement.
    const cap = capitalOf(sim, p);
    if (!cap) return 'O país não tem sede.';
    if (people.settlement[slot] !== cap.id) sim.movePerson(slot, cap, true);
    const prev = people.slotOf(cap.leaderUid);
    if (prev >= 0) people.flags[prev] &= ~PFlag.LEADER;
    cap.leaderUid = people.uid[slot];
    cap.leaderSince = sim.day;
    people.flags[slot] |= PFlag.LEADER | PFlag.NOTABLE;
    sim.events.add(sim.day, 'leader', `${sim.personName(slot)} passa a liderar ${polityDisplayName(p)} por vontade divina.`, cap.x, cap.y, 1, cap.id, people.uid[slot]);
  }
  return `${sim.personName(slot)} agora governa ${polityDisplayName(p)}.`;
}

/** Removes a country's ruler; the country's own rules choose a successor. */
export function removeRuler(sim: Simulation, countryId: number): string {
  const p = sim.polities[countryId];
  if (!p || !p.alive) return '';
  const people = sim.people;
  if (p.stage >= 3) {
    const old = p.ruler;
    const slot = people.slotOf(old);
    if (slot >= 0) people.flags[slot] &= ~PFlag.RULER;
    p.ruler = 0;
    sim.rulersPast.set(old, p.id);
    succession(sim, p, old, 'deposto pelos deuses');
    return `${sim.nameOfUid(old)} foi afastado do poder.`;
  }
  const cap = capitalOf(sim, p);
  if (!cap) return '';
  const old = cap.leaderUid;
  const slot = people.slotOf(old);
  if (slot >= 0) people.flags[slot] &= ~PFlag.LEADER;
  cap.leaderUid = 0;
  chooseLeader(sim, cap, old);
  return `${sim.nameOfUid(old)} deixou a liderança.`;
}

/** Removes a person from whatever office they hold (head of a country or leader of a town). */
export function removeFromOffice(sim: Simulation, uid: number): string {
  const ruled = sim.rulerCountryOf(uid);
  if (ruled >= 0) return removeRuler(sim, ruled);
  const people = sim.people;
  const i = people.slotOf(uid);
  if (i < 0) return '';
  const s = sim.settlements[people.settlement[i]];
  if (!s || s.leaderUid !== uid) return `${sim.personName(i)} não ocupa nenhum cargo.`;
  const pol = sim.polities[s.polity];
  if (pol && pol.alive && pol.stage < 3 && pol.capital === s.id) return removeRuler(sim, pol.id);
  people.flags[i] &= ~PFlag.LEADER;
  s.leaderUid = 0;
  chooseLeader(sim, s, uid);
  return `${sim.personName(i)} deixou a liderança de ${s.name}.`;
}

/** The office a person holds, in words ('' if none). */
export function officeOf(sim: Simulation, uid: number): string {
  const ruled = sim.rulerCountryOf(uid);
  const people = sim.people;
  const i = people.slotOf(uid);
  if (ruled >= 0) {
    const pol = sim.polities[ruled];
    const female = i >= 0 && people.sex[i] === Sex.FEMALE;
    return `${headTitle(pol, female)} de ${polityDisplayName(pol)}`;
  }
  if (i < 0) return '';
  const s = sim.settlements[people.settlement[i]];
  if (s && s.leaderUid === uid) {
    const pol = sim.polities[s.polity];
    if (pol && pol.alive && pol.capital === s.id && isNation(sim, pol)) return `Líder de ${polityDisplayName(pol)}`;
    return `Líder de ${s.name}`;
  }
  const party = sim.memberships.get(uid);
  if (party !== undefined && sim.parties[party]?.leader === uid) return `Líder do ${sim.parties[party].name}`;
  return '';
}

/**
 * Whether a polity is shown as a nation (own colour, frontier and banner on the map): a settled
 * people with a real village of its own, or several villages under one chief. Camps of a few
 * families are just camps.
 */
export function isNation(sim: Simulation, p: Polity): boolean {
  if (!p.alive) return false;
  if (p.stage >= 2) return true;
  if (p.stage < 1) return false;
  let pop = 0;
  let villages = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive || s.nomadic) continue;
    pop += s.population();
    villages++;
  }
  return villages > 0 && (pop >= 150 || (villages >= 2 && pop >= 100));
}
