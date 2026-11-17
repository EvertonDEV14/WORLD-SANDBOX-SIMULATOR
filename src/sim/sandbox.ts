import { clamp, mod } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { polityDisplayName, type Polity } from './country';
import { NAME_STYLES, pickStyle } from './names';
import { PFlag } from './People';
import { capitalOf, setRuler, succession, updatePolity } from './politics';
import { adoptSpecies } from './research';
import { pruneRoads } from './roads';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { chooseLeader, yearlyMarriages } from './social';
import { Tech } from './tech';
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

/** Founds a tiny community (a camp of tents) around a first inhabitant. */
function foundCommunity(sim: Simulation, x: number, y: number): Settlement {
  const world = sim.world;
  const kin = nearest(sim, x, y, KIN_RANGE);
  let culture: number;
  if (kin) culture = kin.culture;
  else {
    const i = Math.round(y) * world.w + mod(Math.round(x), world.w);
    const used = new Set(sim.cultures.map((c) => c.style));
    culture = sim.createCulture(pickStyle(sim.rng, world.tempMean(i), world.precip(i), used), 0).id;
  }
  const s = sim.createSettlement(x, y, culture, kin ? kin.polity : -1, false, kin ? kin.id : 0);
  if (kin) {
    s.tech.set(kin.tech);
    s.crops.set(kin.crops);
    s.animals.set(kin.animals);
  } else {
    for (const t of FIRST_KNOWLEDGE) s.tech[t] = 1;
  }
  if (!sim.cultures[culture].origin) sim.cultures[culture].origin = s.placeId;
  s.nomadic = false;
  s.radius = territoryRadius(10, false);
  s.goods[Good.WOOD] = 6;
  s.goods[Good.HIDES] = 3;
  s.goods[Good.TOOLS] = 2;
  s.food[0] = 3;
  s.food[2] = 2;
  s.metalAccess.fill(0);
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
 * Places one person at a point of the map. Near an existing community they join it; otherwise they
 * found a new one. Returns the person's slot, or −1 if nobody can be placed there (water).
 */
export function spawnHuman(sim: Simulation, x: number, y: number): number {
  const world = sim.world;
  const xi = mod(Math.round(x), world.w);
  const yi = clamp(Math.round(y), 1, world.h - 2);
  if (world.isWater(yi * world.w + xi)) return -1;
  let s = nearest(sim, x, y, JOIN_RANGE);
  if (!s) s = foundCommunity(sim, x, y);
  const p = sim.people;
  const rng = sim.rng;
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

/**
 * Whether a polity is shown as a nation (own colour, frontier and banner on the map): a settled
 * people of some size. Camps of a few families are just camps.
 */
export function isNation(sim: Simulation, p: Polity): boolean {
  if (!p.alive) return false;
  if (p.stage >= 2) return true;
  if (p.stage < 1) return false;
  let pop = 0;
  let settled = false;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive) continue;
    pop += s.population();
    if (!s.nomadic) settled = true;
  }
  return settled && pop >= 60;
}
