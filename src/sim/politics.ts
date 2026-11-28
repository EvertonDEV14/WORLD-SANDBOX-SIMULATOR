import { clamp, clamp01 } from '../core/math';
import { Rng } from '../core/rng';
import { DAYS_PER_YEAR } from './Clock';
import {
  Gov, GOV_NAMES, POLITY_STAGES, Spend, createCurrency, defaultPolicy, emptyEconomy, generateFlag, headTitle, ideologyName, isAutocracy,
  isDemocracy, polityDisplayName, type Party, type Policy, type Polity,
} from './country';
import { NAME_STYLES, makePlaceName } from './names';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import { chosenName, leaderName } from './naming';
import type { Settlement } from './Settlement';
import { Tech, eraOf } from './tech';
import { T, hasTrait, leadBonus, rulerApproval } from './traits';
import { Building, Job, Mem, Sex, Skill, TRAIT_COUNT, Trait } from './types';
import { IDEOLOGY_COUNT, ideologyPolicy, ideologyUnrest, migrateIdeology } from './ideology';

export { polityDisplayName };

/**
 * Countries as political bodies: how a band becomes a tribe, a chiefdom and a state; who rules and
 * how rulers succeed one another; how forms of government change (reforms, revolutions, coups);
 * how popular approval and unrest follow living conditions; and which laws governments pass.
 */

/** Distinct, earthy colours: evenly spaced hues with varying lightness. */
export function polityColor(index: number): [number, number, number] {
  const hue = (index * 0.61803398875) % 1;
  const sat = 0.55 + (0.25 * ((index * 7) % 3)) / 2;
  const light = 0.5 + 0.12 * (((index * 5) % 3) - 1);
  const f = (n: number): number => {
    const k = (n + hue * 12) % 12;
    const a = sat * Math.min(light, 1 - light);
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function createPolity(sim: Simulation, s: Settlement, name?: string): Polity {
  const id = sim.polities.length;
  const style = NAME_STYLES[sim.cultures[s.culture].style];
  const color = polityColor(id);
  const polity: Polity = {
    id,
    name: name ?? chosenName(sim, 'countries', style.key) ?? makePlaceName(style, sim.rng),
    color,
    capital: s.id,
    culture: s.culture,
    founded: sim.day,
    stage: 0,
    settlements: [s.id],
    alive: true,
    chronicle: [],
    gov: Gov.BAND,
    customTitle: '',
    flag: generateFlag(sim.rng, color),
    ruler: 0,
    rulerSince: sim.day,
    dynasty: -1,
    provinces: [],
    currency: null,
    eco: emptyEconomy(),
    policy: defaultPolicy(),
    parties: [],
    ruling: -1,
    nextElection: 0,
    lastElection: 0,
    approval: 0.6,
    unrest: 0,
    army: { soldiers: 0, strength: 0, exhaustion: 0, casualties: 0, gear: 0 },
    claims: [],
    lastPolicyDay: 0,
    lastWarDay: -100000,
    rankGdp: 999,
    terms: 0,
    independence: sim.day,
    parentCountry: -1,
    knownDeposits: 0,
    knownLands: [],
    currencyUnion: -1,
    ideology: -1,
    ideoSince: sim.day,
    ideoSupport: new Array(IDEOLOGY_COUNT).fill(0),
    gini: 0.35,
    grievances: {},
    nationDay: 0,
  };
  sim.polities.push(polity);
  s.polity = id;
  sim.paletteVersion++;
  return polity;
}

/** Brings a country saved by an older version up to the current shape. */
export function migratePolity(sim: Simulation, p: Polity): void {
  const d = createPolityDefaults(sim, p);
  for (const [k, v] of Object.entries(d)) {
    if ((p as unknown as Record<string, unknown>)[k] === undefined) (p as unknown as Record<string, unknown>)[k] = v;
  }
  if (p.army && p.army.gear === undefined) p.army.gear = 0;
  migrateIdeology(p);
  // Economic indicators added in later versions start at their defaults.
  p.eco = { ...emptyEconomy(), ...p.eco };
}

function createPolityDefaults(sim: Simulation, p: Polity): Partial<Polity> {
  // A private generator: loading a save must not consume the simulation's random stream.
  const rng = new Rng((p.id + 1) * 7919 + sim.world.params.seed);
  return {
    gov: Math.min(p.stage ?? 0, 3),
    customTitle: '',
    flag: p.flag ?? generateFlag(rng, p.color),
    ruler: 0,
    rulerSince: sim.day,
    dynasty: -1,
    provinces: [],
    currency: null,
    eco: emptyEconomy(),
    policy: defaultPolicy(),
    parties: [],
    ruling: -1,
    nextElection: 0,
    lastElection: 0,
    approval: 0.6,
    unrest: 0,
    army: { soldiers: 0, strength: 0, exhaustion: 0, casualties: 0, gear: 0 },
    claims: [],
    lastPolicyDay: 0,
    lastWarDay: -100000,
    rankGdp: 999,
    terms: 0,
    independence: p.founded ?? 0,
    parentCountry: -1,
    knownDeposits: 0,
    knownLands: [],
    currencyUnion: -1,
    ideology: -1,
    ideoSince: p.founded ?? 0,
    ideoSupport: new Array(IDEOLOGY_COUNT).fill(0),
    gini: 0.35,
    grievances: {},
    nationDay: (p.stage ?? 0) >= 2 ? 1 : 0,
  };
}

export function capitalOf(sim: Simulation, p: Polity): Settlement | null {
  const c = sim.settlements[p.capital];
  return c && c.alive ? c : null;
}

/** Most advanced era among a country's cities (its capital usually leads). */
export function countryEra(sim: Simulation, p: Polity): number {
  const cap = capitalOf(sim, p);
  return cap ? eraOf(cap.tech) : 0;
}

export function countryPopulation(sim: Simulation, p: Polity): number {
  let t = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s && s.alive) t += s.population();
  }
  return t;
}

/** How far (tiles) a centre can hold its settlements together. */
function controlRange(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  let r = [30, 48, 75, 125][Math.min(3, p.stage)];
  if (cap) {
    const k = cap.tech;
    if (k[Tech.WRITING]) r *= 1.4;
    if (k[Tech.WHEEL]) r *= 1.2;
    if (k[Tech.SAILING]) r *= 1.25;
    if (k[Tech.FEUDALISM]) r *= 1.5;
    if (k[Tech.NAVIGATION]) r *= 1.6;
    if (k[Tech.RAILWAY]) r *= 1.5;
    if (k[Tech.TELEGRAPH]) r *= 1.4;
    if (k[Tech.AVIATION]) r *= 1.6;
  }
  return r;
}

/** Moves a settlement from its country to another (conquest, secession, unification, divine will). */
export function transferSettlement(sim: Simulation, s: Settlement, to: Polity, why: string): void {
  const from = sim.polities[s.polity];
  if (from === to) return;
  if (from) {
    from.settlements = from.settlements.filter((id) => id !== s.id);
    if (!from.claims.includes(s.id) && why !== 'secession') from.claims.push(s.id);
  }
  to.settlements.push(s.id);
  to.claims = to.claims.filter((id) => id !== s.id);
  s.polity = to.id;
  s.occupiedBy = -1;
  sim.provinceJoin(s);
  sim.paletteVersion++;
  sim.invalidateNeighbors();
  if (from && from.capital === s.id) from.capital = -1;
}

// ───────────────────────────── rulers ─────────────────────────────

/** The person who leads the country (head of state or government), or −1. */
export function rulerSlot(sim: Simulation, p: Polity): number {
  if (p.stage < 3) {
    const cap = capitalOf(sim, p);
    return cap ? sim.people.slotOf(cap.leaderUid) : -1;
  }
  return sim.people.slotOf(p.ruler);
}

export function rulerTitleOf(sim: Simulation, p: Polity): string {
  const slot = rulerSlot(sim, p);
  return headTitle(p, slot >= 0 && sim.people.sex[slot] === Sex.FEMALE);
}

/** Installs a ruler: moves them to the capital and marks them. */
export function setRuler(sim: Simulation, p: Polity, slot: number, reason: string, importance = 2): void {
  const people = sim.people;
  const prev = people.slotOf(p.ruler);
  if (prev >= 0) people.flags[prev] &= ~PFlag.RULER;
  if (slot < 0) {
    p.ruler = 0;
    return;
  }
  const cap = capitalOf(sim, p);
  if (cap && people.settlement[slot] !== cap.id) sim.movePerson(slot, cap, true);
  p.ruler = people.uid[slot];
  p.rulerSince = sim.day;
  // Leaders named from the player's list.
  if (!sim.customNames.has(p.ruler)) {
    const custom = leaderName(sim);
    if (custom) sim.customNames.set(p.ruler, custom);
  }
  p.terms = 1;
  people.flags[slot] |= PFlag.RULER | PFlag.NOTABLE;
  if (p.gov === Gov.MONARCHY) {
    p.dynasty = people.family[slot];
    if (people.job[slot] !== Job.LEADER) setJobDirect(sim, slot, Job.LEADER);
  } else if (people.job[slot] !== Job.POLITICIAN && p.stage >= 3) setJobDirect(sim, slot, Job.POLITICIAN);
  people.remember(slot, Mem.APPOINTED, sim.day, cap ? cap.placeId : 0);
  const name = sim.personName(slot);
  const title = headTitle(p, people.sex[slot] === Sex.FEMALE);
  p.chronicle.push({ day: sim.day, text: `${name} torna-se ${title.toLowerCase()} (${reason}).` });
  if (cap && p.stage >= 3) {
    sim.events.news(sim.day, 'leader', `${name} assume como ${title.toLowerCase()} de ${polityDisplayName(p)} — ${reason}.`, cap.x, cap.y, importance, {
      headline: `${name} é ${people.sex[slot] === Sex.FEMALE ? 'a nova' : 'o novo'} ${title.toLowerCase()} de ${p.name}`,
      country: p.id,
      person: p.ruler,
      settlement: cap.id,
    });
  }
}

function setJobDirect(sim: Simulation, slot: number, job: number): void {
  const people = sim.people;
  const s = sim.settlements[people.settlement[slot]];
  if (s && people.job[slot] !== 0) s.gap[people.job[slot]] += 1;
  people.job[slot] = job;
  people.jobSince[slot] = sim.day;
}

/** Score of a person as a candidate to lead (politics, war, intrigue). */
export function leadScore(sim: Simulation, i: number): number {
  const p = sim.people;
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  if (age < 28 || age > 78) return -1;
  const tb = i * TRAIT_COUNT;
  return (
    p.skill(i, Skill.LEAD) * 0.7 +
    Math.min(age, 60) * 0.4 +
    p.traits[tb + Trait.AMBITION] * 0.35 +
    p.traits[tb + Trait.SOCIABILITY] * 0.2 +
    p.traits[tb + Trait.INTELLECT] * 0.15 +
    Math.min(25, p.wealth[i] * 2) +
    ((p.flags[i] & PFlag.NOTABLE) !== 0 ? 10 : 0) +
    leadBonus(p, i)
  );
}

/** Finds a capable adult in a country (capital and largest cities first); may materialise one. */
export function findLeaderCandidate(sim: Simulation, p: Polity, filter?: (slot: number) => boolean): number {
  const people = sim.people;
  let best = -1;
  let bestScore = -Infinity;
  const ids = p.settlements.slice().sort((a, b) => (sim.settlements[b]?.population() ?? 0) - (sim.settlements[a]?.population() ?? 0)).slice(0, 6);
  for (const id of ids) {
    const s = sim.settlements[id];
    if (!s) continue;
    for (const i of s.members) {
      if ((people.flags[i] & PFlag.RULER) !== 0) continue;
      if (filter && !filter(i)) continue;
      const sc = leadScore(sim, i);
      if (sc < 0) continue;
      const v = sc + sim.rng.float() * 15;
      if (v > bestScore) {
        bestScore = v;
        best = i;
      }
    }
  }
  if (best < 0) {
    const cap = capitalOf(sim, p);
    if (cap && cap.aggPop() >= 3) best = sim.materialize(cap, sim.rng.range(40, 60), sim.rng.chance(0.7) ? Sex.MALE : Sex.FEMALE);
    if (best >= 0) {
      sim.people.skills[best * 10 + Skill.LEAD] = 40 + sim.rng.int(40);
      sim.people.traits[best * TRAIT_COUNT + Trait.AMBITION] = 40 + sim.rng.int(50);
    }
  }
  return best;
}

/** The heir of a monarch: eldest living child, then a sibling. */
function findHeir(sim: Simulation, p: Polity, oldUid: number): number {
  const people = sim.people;
  const dead = people.dead.get(oldUid);
  let best = -1;
  let bestAge = -1;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    for (const i of s.members) {
      const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
      if (age < 16) continue;
      if (people.father[i] === oldUid || people.mother[i] === oldUid) {
        if (age > bestAge) {
          bestAge = age;
          best = i;
        }
      }
    }
  }
  if (best >= 0 || !dead) return best;
  // Brothers and sisters of the late monarch.
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    for (const i of s.members) {
      if ((dead.mother !== 0 && people.mother[i] === dead.mother) || (dead.father !== 0 && people.father[i] === dead.father)) {
        const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
        if (age >= 16 && age < 80) return i;
      }
    }
  }
  return -1;
}

/** Called when a ruler dies or is removed: who takes over depends on the form of government. */
export function succession(sim: Simulation, p: Polity, oldUid: number, cause: string): void {
  if (!p.alive || p.stage < 3) return;
  const oldName = sim.nameOfUid(oldUid);
  let next = -1;
  let reason = 'sucessão';
  if (p.gov === Gov.MONARCHY || p.gov === Gov.CONST_MONARCHY) {
    if (p.gov === Gov.MONARCHY) {
      next = findHeir(sim, p, oldUid);
      if (next >= 0) reason = `herdeiro de ${oldName}`;
      else {
        next = findLeaderCandidate(sim, p);
        reason = 'fim da antiga dinastia';
        if (next >= 0) {
          const cap = capitalOf(sim, p);
          if (cap) sim.events.news(sim.day, 'polity', `Sem herdeiros, termina a dinastia de ${oldName} em ${polityDisplayName(p)}. Uma nova casa assume o trono.`, cap.x, cap.y, 2, { country: p.id, headline: `Fim de uma dinastia em ${p.name}` });
        }
      }
    } else {
      next = partyLeaderOrCandidate(sim, p);
      reason = 'escolhido pelo partido no governo';
    }
  } else if (isDemocracy(p.gov)) {
    next = partyLeaderOrCandidate(sim, p);
    reason = 'substituto legal no cargo';
  } else {
    // Autocracies: a strongman (often from the army) takes power.
    next = findLeaderCandidate(sim, p, (i) => sim.people.job[i] === Job.SOLDIER || sim.people.skill(i, Skill.LEAD) > 40);
    reason = 'disputa pelo poder';
  }
  if (next >= 0) setRuler(sim, p, next, `${reason}; antes: ${oldName}, ${cause}`);
}

function partyLeaderOrCandidate(sim: Simulation, p: Polity): number {
  const party = sim.parties[p.ruling];
  if (party) {
    const l = sim.people.slotOf(party.leader);
    if (l >= 0 && l !== sim.people.slotOf(p.ruler)) return l;
  }
  return findLeaderCandidate(sim, p);
}

/** Makes sure a state has a living ruler. */
function ensureRuler(sim: Simulation, p: Polity): void {
  if (p.stage < 3) return;
  if (sim.people.slotOf(p.ruler) >= 0) return;
  const old = p.ruler;
  if (old !== 0 && sim.people.dead.has(old)) succession(sim, p, old, 'falecido');
  if (sim.people.slotOf(p.ruler) < 0) {
    const c = findLeaderCandidate(sim, p);
    if (c >= 0) setRuler(sim, p, c, p.gov === Gov.MONARCHY ? 'coroação' : 'nomeação', 1);
  }
}

// ───────────────────────────── yearly upkeep ─────────────────────────────

/** Yearly upkeep of one polity. */
export function updatePolity(sim: Simulation, p: Polity): void {
  if (!p.alive) return;
  p.settlements = p.settlements.filter((id) => {
    const s = sim.settlements[id];
    return s && s.alive && s.polity === p.id;
  });
  if (p.settlements.length === 0) {
    dissolve(sim, p, 'perdeu todos os seus povoados');
    return;
  }
  let capital = sim.settlements[p.capital];
  let total = 0;
  let biggest: Settlement | null = null;
  let anySedentary = false;
  for (const id of p.settlements) {
    const s = sim.settlements[id] as Settlement;
    const pop = s.population();
    total += pop;
    if (!s.nomadic) anySedentary = true;
    if (s.occupiedBy >= 0) continue;
    if (!biggest || pop > biggest.population()) biggest = s;
  }
  if (!biggest) biggest = sim.settlements[p.settlements[0]] as Settlement;
  // The capital moves only when the old one is lost or dwarfed (states keep their capitals longer).
  const dwarf = p.stage >= 3 ? 3 : 1.5;
  if (!capital || !capital.alive || capital.polity !== p.id || capital.occupiedBy >= 0 || biggest.population() > capital.population() * dwarf) {
    capital = biggest;
    if (p.capital !== capital.id) {
      p.capital = capital.id;
      if (p.stage >= 2) sim.events.news(sim.day, 'polity', `${capital.name} passa a ser a capital de ${polityDisplayName(p)}.`, capital.x, capital.y, 1, { country: p.id, settlement: capital.id });
    }
  }

  // Form of government follows scale and institutions.
  let stage = 0;
  if (p.settlements.length >= 3 || anySedentary) stage = 1;
  if (capital.buildings[Building.HALL] > 0 && total >= 1500) stage = 2;
  if (total >= 4000 && capital.tech[Tech.LAW]) stage = 2;
  if (stage === 2 && total >= 12000 && (capital.tech[Tech.WRITING] || capital.tech[Tech.BRONZE])) stage = 3;
  if (p.stage >= 3) stage = 3; // states do not fall back into tribes
  if (stage > p.stage) {
    const before = polityDisplayName(p);
    p.stage = stage;
    if (stage === 3 && p.gov < Gov.MONARCHY) p.gov = Gov.MONARCHY;
    else if (stage < 3) p.gov = stage;
    const now = polityDisplayName(p);
    p.chronicle.push({ day: sim.day, text: `${before} torna-se ${now}.` });
    const imp = stage >= 3 ? 3 : stage === 2 ? 2 : 0;
    if (stage === 2 && !sim.flags.firstChiefdom) {
      sim.flags.firstChiefdom = true;
      sim.events.news(sim.day, 'polity', `Nasce a primeira chefatura do mundo: ${now}, com sede em ${capital.name}.`, capital.x, capital.y, 3, { country: p.id, headline: 'Nasce a primeira chefatura do mundo' });
    } else if (stage === 3 && !sim.flags.firstKingdom) {
      sim.flags.firstKingdom = true;
      sim.events.news(sim.day, 'polity', `Surge o primeiro reino do mundo: ${now}, governado a partir de ${capital.name}.`, capital.x, capital.y, 3, { country: p.id, headline: 'Surge o primeiro reino do mundo' });
    } else if (imp > 0) {
      sim.events.news(sim.day, 'polity', `${before} torna-se ${now}.`, capital.x, capital.y, imp, { country: p.id });
    }
    sim.paletteVersion++;
  }

  if (p.stage >= 3) {
    ensureRuler(sim, p);
    // A currency once coinage is known.
    if (!p.currency && capital.tech[Tech.COINAGE]) {
      p.currency = createCurrency(sim.rng, NAME_STYLES[sim.cultures[p.culture].style].key, p.name, sim.day);
      p.chronicle.push({ day: sim.day, text: `Passa a cunhar sua moeda: ${p.currency.name}.` });
    }
    governmentEvolution(sim, p, capital);
  }

  // Before states can administer distant provinces, faraway settlements go their own way.
  if (p.stage < 3 || !capital.tech[Tech.FEUDALISM]) {
    const range = controlRange(sim, p);
    for (const id of p.settlements.slice()) {
      if (id === p.capital) continue;
      const s = sim.settlements[id] as Settlement;
      if (s.travel || s.occupiedBy >= 0) continue;
      const d = sim.world.dist(s.x, s.y, capital.x, capital.y);
      if (d > range && sim.rng.chance(0.25)) secede(sim, p, s, capital, range);
    }
  }
}

function secede(sim: Simulation, p: Polity, s: Settlement, capital: Settlement, range: number): void {
  const np = createPolity(sim, s);
  p.settlements = p.settlements.filter((x) => x !== s.id);
  np.parentCountry = p.id;
  np.stage = Math.min(p.stage, 2);
  np.gov = np.stage;
  // Neighbours that were closer to the seceding settlement than to the old centre follow it.
  for (const oid of p.settlements.slice()) {
    if (oid === p.capital) continue;
    const o = sim.settlements[oid] as Settlement;
    const dOld = sim.world.dist(o.x, o.y, capital.x, capital.y);
    const dNew = sim.world.dist(o.x, o.y, s.x, s.y);
    if (dOld > range * 0.8 && dNew < dOld * 0.6) transferSettlement(sim, o, np, 'secession');
  }
  s.note(sim.day, `Distante de ${capital.name}, passou a governar-se: ${polityDisplayName(np)}.`);
  if (p.stage >= 2) {
    sim.events.news(sim.day, 'polity', `${s.name} separa-se de ${polityDisplayName(p)} e forma ${polityDisplayName(np)}.`, s.x, s.y, 2, { country: np.id, settlement: s.id });
  }
  sim.paletteVersion++;
}

/** Removes a country from the map. */
export function dissolve(sim: Simulation, p: Polity, why: string): void {
  if (!p.alive) return;
  p.alive = false;
  for (const prov of p.provinces) {
    const pr = sim.provinces[prov];
    if (pr) pr.alive = false;
  }
  for (const pid of p.parties) {
    const party = sim.parties[pid];
    if (party) party.alive = false;
  }
  sim.endWarsOf(p.id);
  if (p.stage >= 2) {
    const cap = sim.settlements[p.capital];
    sim.events.news(sim.day, 'polity', `${polityDisplayName(p)} deixa de existir: ${why}.`, cap ? cap.x : 0, cap ? cap.y : 0, p.stage >= 3 ? 2 : 1, { country: p.id, headline: `${p.name} deixa de existir` });
  }
  sim.paletteVersion++;
}

/** Reforms, revolutions and coups. */
function governmentEvolution(sim: Simulation, p: Polity, capital: Settlement): void {
  const rng = sim.rng;
  const rules = sim.config.rules;
  const knowsDemocracy = capital.tech[Tech.DEMOCRACY] === 1;
  const literacy = p.eco.literacy;
  if (p.gov === Gov.MONARCHY && knowsDemocracy) {
    const chance = 0.02 + 0.12 * p.unrest + 0.05 * literacy;
    if (rng.chance(chance)) {
      if (p.approval > 0.5 || !rules.revolts) changeGovernment(sim, p, Gov.CONST_MONARCHY, 'reforma constitucional');
      else changeGovernment(sim, p, rng.chance(0.6) ? Gov.PRES_REPUBLIC : Gov.PARL_REPUBLIC, 'revolução popular');
    }
  } else if (isDemocracy(p.gov) && rules.revolts) {
    const losing = sim.isLosingWar(p.id);
    if (p.approval < 0.22 && (p.eco.crisis > 0 || losing) && rng.chance(0.04 + 0.2 * (0.22 - p.approval))) {
      changeGovernment(sim, p, Gov.JUNTA, 'golpe militar');
    }
  } else if ((p.gov === Gov.DICTATORSHIP || p.gov === Gov.JUNTA) && knowsDemocracy) {
    const years = (sim.day - p.rulerSince) / DAYS_PER_YEAR;
    const chance = (rules.revolts ? 0.015 + 0.12 * p.unrest : 0.01) + 0.04 * literacy + (p.gov === Gov.JUNTA && years > 8 ? 0.1 : 0);
    if (rng.chance(chance)) changeGovernment(sim, p, rng.chance(0.7) ? Gov.PRES_REPUBLIC : Gov.PARL_REPUBLIC, p.gov === Gov.JUNTA ? 'transição negociada' : 'redemocratização');
    else if (p.gov === Gov.JUNTA && years > 6 && rng.chance(0.08)) changeGovernment(sim, p, Gov.DICTATORSHIP, 'o general se perpetua no poder');
  }
}

/** Changes the form of government, with its consequences (parties, elections, new ruler). */
export function changeGovernment(sim: Simulation, p: Polity, gov: number, reason: string): void {
  if (p.gov === gov) return;
  const before = polityDisplayName(p);
  const oldGov = p.gov;
  p.gov = gov;
  const cap = capitalOf(sim, p);
  const oldRuler = p.ruler;
  const oldName = sim.nameOfUid(oldRuler);
  if (isDemocracy(gov)) {
    sim.ensureParties(p);
    // Elections within a few months; a provisional government meanwhile.
    p.nextElection = sim.day + 120 + sim.rng.int(120);
    if (gov !== Gov.CONST_MONARCHY || oldGov !== Gov.MONARCHY) {
      const interim = findLeaderCandidate(sim, p, (i) => i !== sim.people.slotOf(oldRuler));
      if (interim >= 0) setRuler(sim, p, interim, 'governo provisório', 1);
    }
  } else if (gov === Gov.JUNTA || gov === Gov.DICTATORSHIP) {
    if (gov === Gov.JUNTA) {
      const general = findLeaderCandidate(sim, p, (i) => sim.people.job[i] === Job.SOLDIER);
      const g = general >= 0 ? general : findLeaderCandidate(sim, p);
      if (g >= 0) {
        if (sim.people.job[g] !== Job.SOLDIER) setJobDirect(sim, g, Job.SOLDIER);
        setRuler(sim, p, g, 'golpe militar', 2);
      }
    }
    p.ruling = -1;
    p.nextElection = 0;
  }
  p.approval = clamp(p.approval + 0.15, 0.3, 0.75);
  p.unrest *= 0.5;
  const now = polityDisplayName(p);
  p.chronicle.push({ day: sim.day, text: `${GOV_NAMES[oldGov]} → ${GOV_NAMES[gov]} (${reason}).` });
  if (cap) {
    const headline =
      reason === 'golpe militar' ? `Golpe militar em ${p.name}` : reason === 'revolução popular' ? `Revolução derruba a monarquia em ${p.name}` : `${p.name} adota ${GOV_NAMES[gov].toLowerCase()}`;
    const change = before === now ? `${before} adota a ${GOV_NAMES[gov].toLowerCase()}` : `${before} torna-se ${now}`;
    sim.events.news(sim.day, 'polity', `${change} (${reason})${oldName ? `; ${oldName} deixa o poder` : ''}.`, cap.x, cap.y, 3, { country: p.id, headline });
  }
  sim.paletteVersion++;
}

// ───────────────────────────── monthly politics ─────────────────────────────

/** Popular approval, unrest and laws. Runs monthly, after the economy. */
export function countryPoliticsMonthly(sim: Simulation, p: Polity): void {
  if (!p.alive || p.stage < 2) return;
  const e = p.eco;
  const ruler = rulerSlot(sim, p);
  let charisma = 0;
  if (ruler >= 0) {
    const tb = ruler * TRAIT_COUNT;
    charisma = (sim.people.traits[tb + Trait.SOCIABILITY] + sim.people.traits[tb + Trait.INTELLECT] * 0.5) / 1500;
  }
  const war = sim.warStatus(p.id);
  const hunger = averageHunger(sim, p);
  let target = 0.55 + 1.6 * (e.growth - 0.015) - 1.4 * (e.unemployment - 0.06) - 0.9 * Math.max(0, e.inflation - 0.05) - 0.5 * hunger + charisma;
  target += war < 0 ? -0.18 : war > 0 ? 0.06 : 0;
  if (e.crisis > 0) target -= 0.12;
  target += 0.08 * (p.policy.spend[Spend.WELFARE] - 0.1) * 4;
  target -= Math.max(0, p.policy.tax - 0.35) * 0.6;
  const honeymoon = clamp01(1 - (sim.day - p.rulerSince) / 365);
  target += 0.08 * honeymoon;
  // The ruler's character: charisma and generosity win hearts, cruelty and greed lose them.
  if (ruler >= 0) target += rulerApproval(sim.people, ruler);
  target = clamp(target, 0.05, 0.92);
  p.approval = clamp(p.approval + (target - p.approval) * 0.07, 0.02, 0.98);

  const autocratic = isAutocracy(p.gov) || p.stage < 3;
  let unrest = 0.55 * (0.5 - p.approval) + 0.35 * hunger + (e.crisis > 0 ? 0.12 : 0) + Math.max(0, e.unemployment - 0.1) * 0.8;
  if (autocratic && p.eco.literacy > 0.5) unrest += 0.1 * (p.eco.literacy - 0.5);
  unrest -= 0.25 * p.policy.spend[Spend.SECURITY];
  unrest += ideologyUnrest(p);
  if (ruler >= 0 && hasTrait(sim.people, ruler, T.CRUEL)) unrest += 0.06;
  p.unrest = clamp(p.unrest + (clamp01(unrest) - p.unrest) * 0.1, 0, 1);

  if (p.stage >= 3) {
    if (sim.day - p.lastPolicyDay >= 180) {
      p.lastPolicyDay = sim.day;
      adjustPolicy(sim, p, ruler);
    }
    if (isDemocracy(p.gov) && p.nextElection > 0 && sim.day >= p.nextElection) sim.holdElection(p, false);
    else if (isDemocracy(p.gov) && p.nextElection === 0) p.nextElection = sim.day + 365;
    // Collapsing parliamentary governments call early elections.
    if ((p.gov === Gov.PARL_REPUBLIC || p.gov === Gov.CONST_MONARCHY) && p.approval < 0.16 && sim.day - p.lastElection > 365 && p.nextElection - sim.day > 120) {
      p.nextElection = sim.day + 60;
      const cap = capitalOf(sim, p);
      if (cap) sim.events.news(sim.day, 'election', `Com aprovação de apenas ${Math.round(p.approval * 100)}%, o governo de ${p.name} perde a maioria e convoca eleições antecipadas.`, cap.x, cap.y, 2, { country: p.id, headline: `Eleições antecipadas em ${p.name}` });
    }
  }
}

function averageHunger(sim: Simulation, p: Polity): number {
  let pop = 0;
  let hungry = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    const n = s.population();
    pop += n;
    hungry += n * clamp01((0.92 - s.ration) * 2);
  }
  return pop > 0 ? hungry / pop : 0;
}

/** Policy a government wants, from its ideology and the temperament of its leader. */
export function targetPolicy(sim: Simulation, p: Polity, party: Party | null, ruler: number): Policy {
  const era = countryEra(sim, p);
  const econ = party ? party.econ : isAutocracy(p.gov) ? 0.2 : 0;
  const social = party ? party.social : 0.5;
  const nationalist = party ? party.nationalist : p.gov === Gov.DICTATORSHIP || p.gov === Gov.JUNTA;
  const green = party ? party.green : false;
  let aggression = 0;
  let altruism = 0;
  let intellect = 0;
  let ambition = 0;
  if (ruler >= 0) {
    const tb = ruler * TRAIT_COUNT;
    const t = sim.people.traits;
    aggression = t[tb + Trait.AGGRESSION] / 100;
    altruism = t[tb + Trait.ALTRUISM] / 100;
    intellect = t[tb + Trait.INTELLECT] / 100;
    ambition = t[tb + Trait.AMBITION] / 100;
  }
  const modern = era >= 9;
  const baseTax = era >= 10 ? 0.3 : era >= 9 ? 0.18 : era >= 7 ? 0.12 : 0.08;
  const tax = clamp(baseTax - 0.12 * econ * (modern ? 1 : 0.4), 0.05, 0.55);
  const spend = [
    Math.max(0.02, (modern ? 0.16 : 0.05) - 0.05 * econ + 0.05 * altruism),
    Math.max(0.02, (modern ? 0.16 : 0.06) + 0.05 * intellect - 0.02 * social),
    Math.max(0.05, 0.2 + 0.05 * econ + 0.06 * ambition),
    Math.max(0.04, 0.12 + 0.06 * social),
    Math.max(0.04, 0.16 + (nationalist ? 0.1 : 0) + 0.1 * aggression - (modern ? 0.04 : -0.1)),
    Math.max(0.0, (modern ? 0.16 : 0.03) - 0.12 * econ + 0.05 * altruism),
  ];
  const sum = spend.reduce((a, b) => a + b, 0);
  for (let k = 0; k < spend.length; k++) spend[k] /= sum;
  const policy: Policy = {
    tax,
    spend,
    tradeOpen: clamp(0.5 + 0.3 * econ - (nationalist ? 0.35 : 0), 0.05, 1),
    environment: clamp((modern ? 0.2 : 0.05) + (green ? 0.6 : 0) - 0.15 * econ + 0.1 * intellect, 0, 1),
    immigration: clamp(0.5 - 0.3 * social - (nationalist ? 0.35 : 0), 0, 1),
    conscription: nationalist || sim.warStatus(p.id) !== 0,
    printing: clamp((isAutocracy(p.gov) ? 0.3 : 0.05) + (econ < -0.5 ? 0.2 : 0), 0, 0.8),
  };
  // The ruling ideology bends every choice (see ideology.ts).
  ideologyPolicy(p, policy, era);
  return policy;
}

/** Moves policy towards what the government wants; big changes are laws that make the news. */
function adjustPolicy(sim: Simulation, p: Polity, ruler: number): void {
  const party = sim.parties[p.ruling] ?? null;
  const t = targetPolicy(sim, p, party, ruler);
  const cur = p.policy;
  const cap = capitalOf(sim, p);
  // Laws need a majority in parliament in democracies.
  let majority = 1;
  if (isDemocracy(p.gov) && party) {
    majority = party.seats;
    for (const id of p.parties) {
      const o = sim.parties[id];
      if (!o || o === party || !o.alive) continue;
      const dist = Math.hypot(o.econ - party.econ, o.social - party.social);
      if (dist < 0.55) majority += o.seats;
    }
  }
  const passes = majority >= 0.5 || sim.rng.chance(0.35);
  const k = 0.35;
  const announce = (headline: string, text: string, importance = 1): void => {
    if (!cap) return;
    if (!passes) {
      sim.events.news(sim.day, 'law', `O parlamento de ${p.name} rejeita proposta do governo: ${text.charAt(0).toLowerCase() + text.slice(1)}`, cap.x, cap.y, 1, { country: p.id, headline: `Parlamento de ${p.name} barra projeto do governo` });
      return;
    }
    sim.events.news(sim.day, 'law', text, cap.x, cap.y, importance, { country: p.id, headline });
  };
  const era = countryEra(sim, p);
  if (Math.abs(t.tax - cur.tax) > 0.04 && era >= 7) {
    const up = t.tax > cur.tax;
    const next = cur.tax + (t.tax - cur.tax) * (passes ? 0.6 : 0);
    announce(`${p.name} ${up ? 'aumenta' : 'reduz'} impostos`, `${p.name} aprova ${up ? 'aumento' : 'redução'} da carga tributária para ${Math.round((passes ? next : t.tax) * 100)}% do PIB.`);
    if (passes) cur.tax = next;
  } else cur.tax += (t.tax - cur.tax) * 0.2;
  for (let s = 0; s < cur.spend.length; s++) cur.spend[s] += (t.spend[s] - cur.spend[s]) * k;
  const sum = cur.spend.reduce((a, b) => a + b, 0);
  for (let s = 0; s < cur.spend.length; s++) cur.spend[s] /= sum;
  if (era >= 9 && Math.abs(t.environment - cur.environment) > 0.25) {
    const up = t.environment > cur.environment;
    announce(up ? `${p.name} cria áreas de preservação` : `${p.name} flexibiliza leis ambientais`, up ? `${p.name} aprova lei de proteção ambiental e amplia suas reservas florestais.` : `${p.name} flexibiliza a proteção ambiental para ampliar a produção.`);
    if (passes) cur.environment = t.environment;
  } else cur.environment += (t.environment - cur.environment) * 0.2;
  if (era >= 8 && Math.abs(t.tradeOpen - cur.tradeOpen) > 0.25) {
    const up = t.tradeOpen > cur.tradeOpen;
    announce(up ? `${p.name} abre sua economia` : `${p.name} adota protecionismo`, up ? `${p.name} reduz tarifas de importação e abre sua economia ao comércio exterior.` : `${p.name} eleva tarifas de importação para proteger a indústria nacional.`);
    if (passes) cur.tradeOpen = t.tradeOpen;
  } else cur.tradeOpen += (t.tradeOpen - cur.tradeOpen) * 0.2;
  if (t.conscription !== cur.conscription && era >= 8) {
    announce(t.conscription ? `${p.name} institui serviço militar obrigatório` : `${p.name} acaba com o alistamento obrigatório`, t.conscription ? `${p.name} institui o serviço militar obrigatório.` : `${p.name} extingue o serviço militar obrigatório.`);
    if (passes) cur.conscription = t.conscription;
  }
  cur.immigration += (t.immigration - cur.immigration) * 0.3;
  cur.printing += (t.printing - cur.printing) * 0.3;
}

/** Text describing a party's ideology. */
export function partyIdeology(party: Party): string {
  return ideologyName(party.econ, party.social, party.green, party.nationalist);
}

export { GOV_NAMES, POLITY_STAGES };
