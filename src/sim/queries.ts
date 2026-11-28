import { mod } from '../core/math';
import { BIOMES } from '../world/biomes';
import { ANIMALS, CROPS, DEPOSITS, FOOD_GROUP_NAMES } from '../world/resources';
import { riverDischarge } from '../world/gen/hydrology';
import { DAYS_PER_YEAR, formatDate, shownYear, yearOf, yearShown } from './Clock';
import { aggGroups } from './economy';
import { PFlag } from './People';
import { polityDisplayName } from './politics';
import type { Simulation } from './Simulation';
import { LEADER_TITLES, POLITY_STAGES, type Settlement } from './Settlement';
import { ERA_NAMES, TECHS, eraOf, toolTier, toolTierName } from './tech';
import {
  BUILDINGS, DEATH_NAMES, GOAL_NAMES, GOOD_NAMES, JOB_COUNT, JOB_NAMES, Job, MEM_SLOTS, Mem, SKILL_COUNT, SKILL_NAMES, Sex, jobName,
  TRAIT_COUNT, TRAIT_LABELS, settlementClass,
} from './types';

/**
 * Read-only views of the simulation for the user interface.
 * Everything returned is plain, serialisable data (the UI never reaches into simulation internals),
 * so the simulation can later move to a worker without touching the interface.
 */

export interface Ref {
  uid: number;
  name: string;
  alive: boolean;
  note?: string;
}

export interface TileInfo {
  x: number;
  y: number;
  latitude: number;
  water: boolean;
  biome: string;
  biomeDescription: string;
  elevation: number;
  tempMean: number;
  tempWinter: number;
  tempSummer: number;
  precip: number;
  fertility: number;
  forest: number;
  river: number;
  lake: boolean;
  deposit: string;
  depositRichness: number;
  settlementId: number;
  settlementName: string;
  polityName: string;
  wildCrops: string[];
  wildAnimals: string[];
  volcano: string;
  seismic: number;
  burning: boolean;
}

export function tileInfo(sim: Simulation, x: number, y: number): TileInfo | null {
  const world = sim.world;
  const xi = mod(Math.floor(x), world.w);
  const yi = Math.floor(y);
  if (yi < 0 || yi >= world.h) return null;
  const i = yi * world.w + xi;
  const biome = BIOMES[world.biome(i)];
  const amp = world.tempAmp(i);
  const water = world.isWater(i);
  const owner = world.owner[i];
  const s = owner ? sim.settlements[owner] : null;
  const polity = s ? sim.polities[s.polity] : null;
  const wildCrops: string[] = [];
  const wildAnimals: string[] = [];
  if (!water) {
    for (const c of CROPS) if (sim.species.cropNative(c.id, xi, yi)) wildCrops.push(c.name);
    for (const a of ANIMALS) if (sim.species.animalNative(a.id, xi, yi)) wildAnimals.push(a.name);
  }
  const volcano = world.volcanoes.find((v) => Math.abs(v.x - xi) <= 2 && Math.abs(v.y - yi) <= 2);
  const dep = world.deposit[i * 2];
  return {
    x: xi,
    y: yi,
    latitude: world.latitude(yi),
    water,
    biome: biome.name,
    biomeDescription: biome.description,
    elevation: world.elevation[i],
    tempMean: world.tempMean(i),
    tempWinter: world.tempMean(i) - amp,
    tempSummer: world.tempMean(i) + amp,
    precip: world.precip(i),
    fertility: world.fertility[i] / 255,
    forest: world.forest(i),
    river: riverDischarge(world.river[i * 2 + 1]),
    lake: world.cover[i * 4 + 2] > 127,
    deposit: dep ? DEPOSITS[dep].name : '',
    depositRichness: world.deposit[i * 2 + 1] / 255,
    settlementId: s && s.alive ? s.id : 0,
    settlementName: s && s.alive ? s.name : '',
    polityName: polity && s && s.alive ? polityDisplayName(polity) : '',
    wildCrops,
    wildAnimals,
    volcano: volcano ? volcano.name : '',
    seismic: world.hazard[world.cellOf(xi, yi)] / 255,
    burning: sim.fires.has(i),
  };
}

// ───────────────────────────── people ─────────────────────────────

export interface PersonInfo {
  uid: number;
  name: string;
  alive: boolean;
  female: boolean;
  age: number;
  birthDate: string;
  birthPlace: string;
  settlementId: number;
  settlementName: string;
  nationality: string;
  culture: string;
  job: string;
  title: string;
  goal: string;
  wealth: string;
  nutrition: number;
  health: number;
  mood: number;
  traits: string[];
  traitAxes: { axis: string; value: number }[];
  skills: { name: string; value: number }[];
  spouse: Ref | null;
  father: Ref | null;
  mother: Ref | null;
  children: Ref[];
  childrenBorn: number;
  siblings: Ref[];
  friends: Ref[];
  memories: { date: string; text: string }[];
  pregnant: boolean;
  notable: boolean;
  /** For the dead. */
  deathDate: string;
  deathCause: string;
  x: number;
  y: number;
}

function ref(sim: Simulation, uid: number, note?: string): Ref | null {
  if (uid === 0) return null;
  const name = sim.nameOfUid(uid);
  if (!name) return null;
  return { uid, name, alive: sim.people.slotOf(uid) >= 0, note };
}

function memoryText(sim: Simulation, type: number, refId: number): string {
  const who = (): string => sim.nameOfUid(refId) || 'alguém querido';
  const place = (): string => sim.placeNames[refId] ?? 'outras terras';
  switch (type) {
    case Mem.CHILD_BORN:
      return refId ? `Nascimento de ${who()}` : 'Nascimento de um filho';
    case Mem.PARENT_DIED:
      return `Perdeu ${who()} (pai ou mãe)`;
    case Mem.SPOUSE_DIED:
      return `Ficou viúvo(a) de ${who()}`;
    case Mem.CHILD_DIED:
      return `Morte de ${who()}, seu filho(a)`;
    case Mem.SIBLING_DIED:
      return `Perdeu ${who()}, irmão(ã)`;
    case Mem.MARRIED:
      return `União com ${who()}`;
    case Mem.MOVED:
      return `Mudou-se para ${place()}`;
    case Mem.FOUNDED:
      return `Fundou ${place()}`;
    case Mem.JOB_CHANGED:
      return `Mudou de ofício: ${(JOB_NAMES[refId] ?? JOB_NAMES[0])[0].toLowerCase()}`;
    case Mem.BECAME_LEADER:
      return `Tornou-se líder de ${place()}`;
    case Mem.FAMINE:
      return 'Sobreviveu a uma grande fome';
    case Mem.DISASTER:
      return `Sobreviveu a uma catástrofe (${DEATH_NAMES[refId] ?? 'desastre'})`;
    case Mem.DISCOVERY:
      return `Descobriu: ${TECHS[refId]?.name ?? 'algo novo'}`;
    case Mem.FRIEND_MADE:
      return `Amizade com ${who()}`;
    case Mem.FRIEND_DIED:
      return `Perdeu o amigo(a) ${who()}`;
    case Mem.EPIDEMIC:
      return 'Sobreviveu a uma epidemia';
    case Mem.LOST_JOB:
      return 'Perdeu o emprego';
    case Mem.HIRED:
      return `Contratado(a) pela ${sim.companies[refId]?.name ?? 'empresa'}`;
    case Mem.GRADUATED:
      return 'Formou-se na universidade';
    case Mem.ELECTED:
      return 'Venceu uma eleição';
    case Mem.WAR:
      return `Viveu a ${sim.wars[refId - 1]?.name ?? 'guerra'}`;
    case Mem.REFUGEE:
      return 'Fugiu da guerra como refugiado(a)';
    case Mem.FOUNDED_COMPANY:
      return `Fundou a ${sim.companies[refId]?.name ?? 'sua empresa'}`;
    case Mem.RETIRED:
      return 'Aposentou-se';
    case Mem.APPOINTED:
      return `Assumiu um cargo público em ${place()}`;
    default:
      return 'Um acontecimento marcante';
  }
}

function wealthLabel(sim: Simulation, i: number, s: Settlement | null): string {
  const p = sim.people;
  let avg = 0;
  let n = 0;
  if (s) {
    for (const j of s.members) {
      if ((sim.day - p.birthDay[j]) / DAYS_PER_YEAR < 16) continue;
      avg += p.wealth[j];
      n++;
    }
  }
  avg = n > 0 ? avg / n : 1;
  const r = p.wealth[i] / Math.max(0.01, avg);
  if (r < 0.5) return 'Pobre';
  if (r < 0.9) return 'Modesta';
  if (r < 1.4) return 'Remediada';
  if (r < 2.2) return 'Confortável';
  return 'Abastada';
}

export function personInfo(sim: Simulation, uid: number): PersonInfo | null {
  const p = sim.people;
  const i = p.slotOf(uid);
  if (i < 0) {
    const d = p.dead.get(uid);
    if (!d) return null;
    return {
      uid, name: sim.nameOfUid(uid), alive: false, female: d.sex === Sex.FEMALE,
      age: Math.floor((d.deathDay - d.birthDay) / DAYS_PER_YEAR), birthDate: formatDate(d.birthDay), birthPlace: '',
      settlementId: 0, settlementName: '', nationality: '', culture: sim.cultures[d.culture]?.name ?? '', job: '', title: '', goal: '',
      wealth: '', nutrition: 0, health: 0, mood: 0, traits: [], traitAxes: [], skills: [], spouse: null,
      father: ref(sim, d.father), mother: ref(sim, d.mother), children: [], childrenBorn: 0, siblings: [], friends: [], memories: [],
      pregnant: false, notable: (d.flags & PFlag.NOTABLE) !== 0, deathDate: formatDate(d.deathDay), deathCause: DEATH_NAMES[d.cause], x: 0, y: 0,
    };
  }
  const s = sim.settlements[p.settlement[i]];
  const female = p.sex[i] === Sex.FEMALE;
  const g = female ? 1 : 0;
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  const polity = s ? sim.polities[s.polity] : null;
  const traits: string[] = [];
  const traitAxes: { axis: string; value: number }[] = [];
  for (let k = 0; k < TRAIT_COUNT; k++) {
    const v = p.traits[i * TRAIT_COUNT + k];
    traitAxes.push({ axis: TRAIT_LABELS[k].axis, value: v });
    if (v >= 38) traits.push(TRAIT_LABELS[k].pos[g]);
    else if (v <= -38) traits.push(TRAIT_LABELS[k].neg[g]);
  }
  const skills: { name: string; value: number }[] = [];
  for (let k = 0; k < SKILL_COUNT; k++) {
    const v = p.skills[i * SKILL_COUNT + k];
    if (v >= 12) skills.push({ name: SKILL_NAMES[k], value: v });
  }
  skills.sort((a, b) => b.value - a.value);
  // Children and siblings anywhere in the world (a scan, done only when a panel is open).
  const children: Ref[] = [];
  const siblings: Ref[] = [];
  for (let j = 0; j < p.hi; j++) {
    if (!p.alive[j] || j === i) continue;
    if (p.father[j] === uid || p.mother[j] === uid) {
      children.push({ uid: p.uid[j], name: sim.personName(j), alive: true, note: `${Math.floor((sim.day - p.birthDay[j]) / DAYS_PER_YEAR)} anos` });
    } else if ((p.mother[i] !== 0 && p.mother[j] === p.mother[i]) || (p.father[i] !== 0 && p.father[j] === p.father[i])) {
      siblings.push({ uid: p.uid[j], name: sim.personName(j), alive: true });
    }
  }
  for (const [duid, d] of p.dead) {
    if (d.father === uid || d.mother === uid) children.push({ uid: duid, name: sim.nameOfUid(duid), alive: false, note: `† ${yearShown(d.deathDay)}` });
  }
  const friends: Ref[] = [];
  for (let k = 0; k < 3; k++) {
    const r = ref(sim, p.friends[i * 3 + k]);
    if (r) friends.push(r);
  }
  const memories = p.memories(i).map(([type, day, r]) => ({ date: `Ano ${yearShown(day)}`, text: memoryText(sim, type, r) }));
  let title = '';
  if (s && s.leaderUid === uid) title = LEADER_TITLES[polity ? (polity.capital === s.id ? polity.stage : Math.min(polity.stage, 1)) : 0][g];
  const pos = s ? s.position(sim.day) : { x: 0, y: 0 };
  return {
    uid, name: sim.personName(i), alive: true, female, age: Math.floor(age), birthDate: formatDate(p.birthDay[i]),
    birthPlace: sim.placeNames[p.birthPlace[i]] ?? '', settlementId: s ? s.id : 0, settlementName: s ? s.name : '',
    nationality: polity ? polityDisplayName(polity) : '', culture: sim.cultures[p.culture[i]]?.name ?? '',
    job: age < 3 ? 'Bebê' : age < 13 && p.job[i] !== Job.STUDENT ? 'Criança' : jobName(p.job[i], female, s ? eraOf(s.tech) : 0), title, goal: GOAL_NAMES[p.goal[i]],
    wealth: age < 16 ? '—' : wealthLabel(sim, i, s ?? null), nutrition: p.nutrition[i], health: p.health[i], mood: p.mood[i],
    traits, traitAxes, skills: skills.slice(0, 5), spouse: ref(sim, p.spouse[i]), father: ref(sim, p.father[i]), mother: ref(sim, p.mother[i]),
    children, childrenBorn: p.childCount[i], siblings: siblings.slice(0, 8), friends, memories, pregnant: p.pregnantUntil[i] > 0,
    notable: (p.flags[i] & PFlag.NOTABLE) !== 0, deathDate: '', deathCause: '', x: pos.x, y: pos.y,
  };
}

/** People of a settlement for lists: leaders and notables first, then by age. */
export function settlementPeople(sim: Simulation, id: number, limit: number): { uid: number; name: string; age: number; job: string; leader: boolean }[] {
  const s = sim.settlements[id];
  if (!s) return [];
  const p = sim.people;
  const rows = s.members.map((i) => {
    const age = Math.floor((sim.day - p.birthDay[i]) / DAYS_PER_YEAR);
    const g = p.sex[i] === Sex.FEMALE ? 1 : 0;
    return {
      uid: p.uid[i],
      name: sim.personName(i),
      age,
      job: age < 13 && p.job[i] !== Job.STUDENT ? 'Criança' : jobName(p.job[i], g === 1, eraOf(s.tech)),
      leader: s.leaderUid === p.uid[i],
      rank: (s.leaderUid === p.uid[i] ? 1000 : 0) + ((p.flags[i] & PFlag.NOTABLE) !== 0 ? 200 : 0) + age,
    };
  });
  rows.sort((a, b) => b.rank - a.rank);
  return rows.slice(0, limit);
}

// ───────────────────────────── settlements ─────────────────────────────

export interface SettlementInfo {
  id: number;
  name: string;
  kind: string;
  x: number;
  y: number;
  nomadic: boolean;
  travelling: boolean;
  founded: string;
  founder: Ref | null;
  polityId: number;
  polityName: string;
  culture: string;
  leader: Ref | null;
  leaderTitle: string;
  population: number;
  individuals: number;
  children: number;
  adults: number;
  elders: number;
  capacity: number;
  popHistory: number[];
  era: string;
  tools: string;
  ration: number;
  diet: number;
  foodMonths: number;
  housed: number;
  coldStress: number;
  crowding: number;
  mood: number;
  food: { name: string; amount: number }[];
  goods: { name: string; amount: number }[];
  livestock: { name: string; amount: number }[];
  crops: string[];
  jobs: { name: string; count: number; output: number }[];
  buildings: { name: string; count: number }[];
  building: string;
  techs: string[];
  research: { name: string; progress: number; taught: boolean }[];
  territory: number;
  farmArea: number;
  epidemic: string;
  chronicle: { date: string; text: string }[];
  biome: string;
}

export function settlementInfo(sim: Simulation, id: number): SettlementInfo | null {
  const s = sim.settlements[id];
  if (!s || !s.alive) return null;
  const polity = sim.polities[s.polity];
  const g = aggGroups(s);
  const p = sim.people;
  let kids = 0;
  let adults = 0;
  let elders = 0;
  let mood = 0;
  for (const i of s.members) {
    const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (age < 13) kids++;
    else if (age < 58) adults++;
    else elders++;
    mood += p.mood[i];
  }
  const aggWorkers = g.adults * 0.92 + g.elders * 0.35 + g.teens * 0.3;
  const jobs: { name: string; count: number; output: number }[] = [];
  for (let j = 1; j < JOB_COUNT; j++) {
    const count = s.last.heads[j] + aggWorkers * s.plan[j];
    if (count >= 0.5) jobs.push({ name: jobName(j, false, eraOf(s.tech)), count: Math.round(count), output: s.lastProduction[j] });
  }
  jobs.sort((a, b) => b.count - a.count);
  const leaderSlot = p.slotOf(s.leaderUid);
  const stage = polity ? (polity.capital === s.id ? polity.stage : Math.min(polity.stage, 1)) : 0;
  const research: { name: string; progress: number; taught: boolean }[] = [];
  for (const t of TECHS) {
    if (s.tech[t.id] || s.techProgress[t.id] <= 0) continue;
    if (!t.requires.every((r) => s.tech[r] === 1)) continue;
    research.push({ name: t.name, progress: Math.min(0.999, s.techProgress[t.id] / t.cost), taught: s.neighborTech[t.id] === 1 });
  }
  research.sort((a, b) => b.progress - a.progress);
  const pos = s.position(sim.day);
  const ci = Math.round(s.y) * sim.world.w + mod(Math.round(s.x), sim.world.w);
  const tier = toolTier(s.tech, s.metalAccess[0] === 1, s.metalAccess[1] === 1, s.metalAccess[2] === 1);
  return {
    id: s.id, name: s.name, kind: settlementClass(s.population(), s.nomadic), x: pos.x, y: pos.y, nomadic: s.nomadic, travelling: pos.moving,
    founded: formatDate(s.founded), founder: ref(sim, s.founderUid), polityId: s.polity, polityName: polity ? polityDisplayName(polity) : '',
    culture: sim.cultures[s.culture]?.name ?? '', leader: ref(sim, s.leaderUid),
    leaderTitle: LEADER_TITLES[stage][leaderSlot >= 0 && p.sex[leaderSlot] === Sex.FEMALE ? 1 : 0],
    population: s.population(), individuals: s.members.length, children: kids + g.children, adults: adults + g.adults, elders: elders + g.elders,
    capacity: s.capacity, popHistory: s.popHistory.slice(-120), era: ERA_NAMES[eraOf(s.tech)], tools: toolTierName(tier),
    ration: s.ration, diet: s.diet, foodMonths: s.foodMonths, housed: s.housed, coldStress: s.coldStress, crowding: s.crowding,
    mood: s.members.length > 0 ? mood / s.members.length : 50,
    food: FOOD_GROUP_NAMES.map((name, k) => ({ name, amount: s.food[k] })).filter((f) => f.amount >= 0.5),
    goods: GOOD_NAMES.map((name, k) => ({ name, amount: s.goods[k] })).filter((f) => f.amount >= 0.5),
    livestock: ANIMALS.map((a) => ({ name: a.name, amount: s.livestock[a.id] })).filter((f) => f.amount >= 1),
    crops: CROPS.filter((c) => s.crops[c.id]).map((c) => c.name),
    jobs,
    buildings: BUILDINGS.map((b) => ({ name: b.name, count: s.buildings[b.id] })).filter((b) => b.count > 0),
    building: s.buildTarget >= 0 ? BUILDINGS[s.buildTarget].name : '',
    techs: TECHS.filter((t) => s.tech[t.id]).map((t) => t.name),
    research: research.slice(0, 4),
    territory: s.catchment ? s.catchment.tiles : 0, farmArea: s.farmArea,
    epidemic: s.epidemic ? s.epidemic.name : '',
    chronicle: s.chronicle.slice(-14).reverse().map((c) => ({ date: `Ano ${yearShown(c.day)}`, text: c.text })),
    biome: BIOMES[sim.world.biome(ci)].name,
  };
}

// ───────────────────────────── polities ─────────────────────────────

export interface PolityInfo {
  id: number;
  name: string;
  stage: string;
  color: [number, number, number];
  capitalId: number;
  capitalName: string;
  leader: Ref | null;
  leaderTitle: string;
  population: number;
  culture: string;
  founded: string;
  era: string;
  settlements: { id: number; name: string; population: number; kind: string }[];
  territory: number;
  chronicle: { date: string; text: string }[];
}

export function polityInfo(sim: Simulation, id: number): PolityInfo | null {
  const pol = sim.polities[id];
  if (!pol || !pol.alive) return null;
  const cap = sim.settlements[pol.capital];
  let population = 0;
  let territory = 0;
  let era = 0;
  const list: { id: number; name: string; population: number; kind: string }[] = [];
  for (const sid of pol.settlements) {
    const s = sim.settlements[sid];
    if (!s || !s.alive) continue;
    const pop = s.population();
    population += pop;
    territory += s.catchment ? s.catchment.tiles : 0;
    era = Math.max(era, eraOf(s.tech));
    list.push({ id: s.id, name: s.name, population: pop, kind: settlementClass(pop, s.nomadic) });
  }
  list.sort((a, b) => b.population - a.population);
  const leaderSlot = cap ? sim.people.slotOf(cap.leaderUid) : -1;
  return {
    id, name: polityDisplayName(pol), stage: POLITY_STAGES[pol.stage], color: pol.color, capitalId: cap ? cap.id : 0, capitalName: cap ? cap.name : '',
    leader: cap ? ref(sim, cap.leaderUid) : null, leaderTitle: LEADER_TITLES[pol.stage][leaderSlot >= 0 && sim.people.sex[leaderSlot] === Sex.FEMALE ? 1 : 0],
    population, culture: sim.cultures[pol.culture]?.name ?? '', founded: formatDate(pol.founded), era: ERA_NAMES[era], settlements: list, territory,
    chronicle: pol.chronicle.slice(-12).reverse().map((c) => ({ date: `Ano ${yearShown(c.day)}`, text: c.text })),
  };
}

// ───────────────────────────── world ─────────────────────────────

export interface WorldSummary {
  day: number;
  date: string;
  year: number;
  population: number;
  individuals: number;
  settlements: number;
  camps: number;
  polities: number;
  era: string;
  biggestName: string;
  biggestPop: number;
  biggestId: number;
  births: number;
  deaths: number;
}

export function worldSummary(sim: Simulation): WorldSummary {
  let population = 0;
  let settlements = 0;
  let camps = 0;
  let biggest: Settlement | null = null;
  let bigPop = 0;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const pop = s.population();
    population += pop;
    if (s.nomadic) camps++;
    else settlements++;
    if (pop > bigPop) {
      bigPop = pop;
      biggest = s;
    }
  }
  let polities = 0;
  for (const p of sim.polities) if (p.alive) polities++;
  return {
    day: sim.day, date: formatDate(sim.day), year: shownYear(sim.day), population, individuals: sim.people.count, settlements, camps, polities,
    era: ERA_NAMES[sim.worldEra], biggestName: biggest ? biggest.name : '', biggestPop: bigPop, biggestId: biggest ? biggest.id : 0,
    births: sim.stats.births, deaths: sim.stats.deaths,
  };
}

/** Ranking of the largest settlements. */
export function topSettlements(sim: Simulation, limit: number): { id: number; name: string; population: number; kind: string; polity: string }[] {
  const rows: { id: number; name: string; population: number; kind: string; polity: string }[] = [];
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const pop = s.population();
    const pol = sim.polities[s.polity];
    rows.push({ id: s.id, name: s.name, population: pop, kind: settlementClass(pop, s.nomadic), polity: pol ? polityDisplayName(pol) : '' });
  }
  rows.sort((a, b) => b.population - a.population);
  return rows.slice(0, limit);
}

export function topPolities(sim: Simulation, limit: number): { id: number; name: string; population: number; settlements: number; color: [number, number, number] }[] {
  const rows: { id: number; name: string; population: number; settlements: number; color: [number, number, number] }[] = [];
  for (const pol of sim.polities) {
    if (!pol.alive) continue;
    let pop = 0;
    let n = 0;
    for (const sid of pol.settlements) {
      const s = sim.settlements[sid];
      if (s && s.alive) {
        pop += s.population();
        n++;
      }
    }
    rows.push({ id: pol.id, name: polityDisplayName(pol), population: pop, settlements: n, color: pol.color });
  }
  rows.sort((a, b) => b.population - a.population);
  return rows.slice(0, limit);
}

/** Technologies with the year they first appeared anywhere. */
export function techTimeline(sim: Simulation): { name: string; area: string; known: boolean; year: number; effect: string; era: string }[] {
  return TECHS.map((t) => ({ name: t.name, area: t.area, known: sim.firstTech[t.id] > 0, year: sim.firstTech[t.id] > 0 ? shownYear(sim.firstTech[t.id] - 1) : 0, effect: t.effect, era: ERA_NAMES[t.era] }));
}

export { MEM_SLOTS, Job };
