import { clamp, clamp01 } from '../core/math';
import { ANIMALS, CROPS, Deposit, FoodGroup } from '../world/resources';
import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { aggGroups } from './economy';
import { ERA_NAMES, TECHS, TECH_COUNT, Tech, eraOf, researchFactor } from './tech';
import { innovationFactor } from './ideology';
import { animalViable, cropViable } from './territory';
import { T } from './traits';
import { Job, Mem, Skill, TRAIT_COUNT, Trait } from './types';

/**
 * Knowledge: invention, adoption from neighbours, and domestication.
 */

/** 0..~1.5: how strongly present circumstances push a community towards a technology. 0 = impossible here. */
export function techCondition(sim: Simulation, s: Settlement, tech: number, taught: boolean): number {
  const c = s.catchment;
  if (!c) return 0;
  const pop = s.population();
  const pressure = clamp01((pop / Math.max(1, s.capacity) - 0.5) * 2);
  switch (tech) {
    case Tech.STONE_TOOLS:
      return 0.7 + 0.3 * c.stone;
    case Tech.FIRE:
      return c.wood > 2 ? 1 : 0.5;
    case Tech.LANGUAGE:
      return 1;
    case Tech.CLOTHING:
      return 0.5 + clamp01((16 - c.tCold) / 14);
    case Tech.SHELTER:
      return 0.6 + 0.6 * clamp01((14 - c.tCold) / 14);
    case Tech.BOW:
      return 0.5 + 0.5 * Math.min(1, c.gameMSY / 60);
    case Tech.FISHING:
      return c.fishMSY > 10 ? 0.6 + Math.min(1, c.fishMSY / 80) : 0.05;
    case Tech.RAFTS:
      return c.coastal || c.river > 110 ? 1 : 0.1;
    case Tech.POLISHED_STONE:
      return 0.7 + 0.3 * c.stone;
    case Tech.POTTERY:
      return (0.2 + c.clay) * (s.nomadic ? 0.35 : 1.2);
    case Tech.AGRICULTURE: {
      let candidates = false;
      for (const cr of sim.nativeCrops(s)) {
        const g = CROPS[cr].group;
        if (!CROPS[cr].fibre && (g === FoodGroup.GRAIN || g === FoodGroup.TUBER) && cropViable(s, cr)) candidates = true;
      }
      if (!candidates && taught) {
        // Seeds can be brought by neighbours if anything they grow thrives here.
        for (const nid of sim.neighbors(s)) {
          const o = sim.settlements[nid];
          if (!o || !o.tech[Tech.AGRICULTURE]) continue;
          for (let cr = 0; cr < CROPS.length; cr++) if (o.crops[cr] && !CROPS[cr].fibre && cropViable(s, cr)) candidates = true;
        }
      }
      if (!candidates) return 0;
      return (0.35 + 0.9 * pressure) * (s.nomadic ? 0.8 : 1.2);
    }
    case Tech.HERDING: {
      let candidates = false;
      for (const a of sim.nativeAnimals(s)) if (animalViable(s, a)) candidates = true;
      if (!candidates && taught) {
        for (const nid of sim.neighbors(s)) {
          const o = sim.settlements[nid];
          if (!o || !o.tech[Tech.HERDING]) continue;
          for (let a = 0; a < ANIMALS.length; a++) if (o.animals[a] && animalViable(s, a)) candidates = true;
        }
      }
      if (!candidates) return 0;
      return 0.5 + 0.6 * pressure;
    }
    case Tech.WEAVING:
      return c.fibre || s.animals[1] || s.animals[2] ? 1 : 0.4;
    case Tech.IRRIGATION:
      return c.river > 0 ? 0.5 + clamp01((700 - c.precip) / 500) : 0.05;
    case Tech.WHEEL:
      return s.nomadic ? 0.1 : 0.8 + (s.animals[0] || s.animals[5] ? 0.4 : 0);
    case Tech.PLOUGH:
      return s.animals[0] || s.animals[5] ? 1 : 0;
    case Tech.COPPER:
      // Smelting is invented where copper ore is at hand — or traded in from nearby villages.
      return c.deposits[Deposit.COPPER] > 0 ? 1.2 : s.metalAccess[0] ? (taught ? 0.6 : 0.35) : 0;
    case Tech.BRONZE:
      return s.metalAccess[0] && s.metalAccess[1] ? 1 : 0.04;
    case Tech.MASONRY:
      return c.stone > 0.3 && pop >= 300 ? 1 : 0.2;
    case Tech.WRITING:
      return (pop >= 1500 ? 1 : pop >= 600 ? 0.3 : 0.02) * (s.foodMonths > 2 ? 1 : 0.5);
    case Tech.SAILING:
      return c.coastal ? 1 : 0.05;
    case Tech.CALENDAR:
      return s.nomadic ? 0.2 : 1;
    case Tech.IRON:
      return s.metalAccess[2] ? 1 : 0.03;
    default:
      return 1;
  }
}

/** Jobs whose holders advance knowledge (craft, lore, science). */
const THINKERS = [Job.HEALER, Job.SCHOLAR, Job.ARTISAN, Job.SCIENTIST, Job.TEACHER, Job.DOCTOR, Job.ENGINEER, Job.PROGRAMMER];

/** Monthly research of a settlement. The capital of a state researches for the whole nation. */
export function researchMonth(sim: Simulation, s: Settlement): void {
  const g = aggGroups(s);
  let adults = s.last.adults + s.last.elders * 0.5 + g.adults + g.elders * 0.5;
  if (adults < 1) return;
  const pol = sim.polities[s.polity];
  // The seat of a chiefdom gathers the craftsmen of all its villages; the capital of a state
  // works with the universities, academies and companies of the whole country.
  const national = !!pol && pol.alive && pol.stage >= 2 && pol.capital === s.id;
  if (national) {
    let nation = 0;
    for (const id of pol.settlements) {
      const o = sim.settlements[id];
      if (o && o.alive && o.occupiedBy < 0) nation += o.population() * 0.55;
    }
    adults = Math.max(adults, pol.stage >= 3 ? nation : nation * 0.6);
  }
  let power = Math.pow(adults, 0.75) * researchFactor(s.tech);
  let workers = 0;
  for (let j = 1; j < s.last.heads.length; j++) workers += s.last.heads[j];
  workers += g.adults * 0.92;
  let specialists = 0;
  for (const j of THINKERS) specialists += s.last.heads[j] + s.plan[j] * g.adults * 0.92;
  // Wise and clever minds among the people we follow add to the effort.
  const pp = sim.people;
  for (const i of s.members) {
    const b = pp.tbits[i];
    if (b === 0) continue;
    if (b & (1 << T.WISE)) specialists += 2;
    if (b & (1 << T.CLEVER)) specialists += 1;
  }
  power *= 1 + 3 * clamp01(specialists / Math.max(1, workers));
  if (national && pol.stage >= 3) power *= (0.6 + 0.8 * pol.eco.humanCapital + 0.4 * pol.eco.literacy) * innovationFactor(pol);
  // A community's average openness to novelty speeds or slows change.
  const openness = s.last.people > 0 && s.members.length > 0 ? s.last.openSum / Math.max(1, s.members.length) : 0;
  power *= clamp(1 + openness / 250, 0.6, 1.4);
  power *= clamp(0.6 + 0.5 * Math.min(1, s.foodMonths / 4), 0.6, 1.1);
  const speed = sim.config.pace * sim.config.rules.techSpeed;
  power *= speed;

  for (let t = 0; t < TECH_COUNT; t++) {
    if (s.tech[t]) continue;
    const def = TECHS[t];
    let ready = true;
    for (const r of def.requires) if (!s.tech[r]) ready = false;
    if (!ready) continue;
    const known = s.neighborTech[t];
    const taught = known > 0;
    const cond = techCondition(sim, s, t, taught);
    if (cond <= 0) continue;
    let gain = power * cond * (taught ? 10 : 1);
    // Once there are states, knowledge spreads through schools, trade and the press: within a
    // country in a few years, from foreign neighbours and trading partners in a few decades.
    if (taught && def.era >= 6) gain = Math.max(gain, def.cost * cond * speed * (known === 2 ? 1 / 30 : 1 / 240));
    s.techProgress[t] += gain;
    if (s.techProgress[t] >= def.cost) discover(sim, s, t, taught);
  }
}

/** A community masters a technology. */
export function discover(sim: Simulation, s: Settlement, tech: number, taught: boolean): void {
  if (s.tech[tech]) return;
  const before = eraOf(s.tech);
  s.tech[tech] = 1;
  s.techProgress[tech] = TECHS[tech].cost;
  const def = TECHS[tech];
  const p = sim.people;
  // Credit the brightest suitable mind among the people we follow.
  let who = -1;
  let best = -Infinity;
  for (const i of s.members) {
    const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (age < 16) continue;
    const sc = p.traits[i * TRAIT_COUNT + Trait.INTELLECT] + p.traits[i * TRAIT_COUNT + Trait.OPENNESS] * 0.5 + p.skill(i, Skill.CRAFT) * 0.4 + sim.rng.float() * 40;
    if (sc > best) {
      best = sc;
      who = i;
    }
  }
  const first = sim.firstTech[tech] === 0;
  if (first) sim.firstTech[tech] = sim.day + 1;
  if (who >= 0 && !taught) {
    p.remember(who, Mem.DISCOVERY, sim.day, tech);
    p.flags[who] |= PFlag.NOTABLE;
    p.addSkill(who, Skill.LORE, 10);
  }
  const whoName = who >= 0 && !taught ? sim.personName(who) : '';
  if (first) {
    const by = whoName ? ` — atribuída a ${whoName}` : '';
    sim.events.add(sim.day, 'tech', `Pela primeira vez no mundo: ${def.name}, em ${s.name}${by}.`, s.x, s.y, 3, s.id, who >= 0 ? p.uid[who] : 0);
  } else if (!taught) {
    // Independent re-invention is local news unless the place is a town.
    sim.events.add(sim.day, 'tech', `${s.name} desenvolveu por conta própria: ${def.name}.`, s.x, s.y, s.population() >= 400 ? 1 : 0, s.id, who >= 0 ? p.uid[who] : 0);
  }
  s.note(sim.day, taught ? `Aprendeu com vizinhos: ${def.name}.` : `Descoberta: ${def.name}${whoName ? ` (${whoName})` : ''}.`);

  if (tech === Tech.AGRICULTURE) adoptSpecies(sim, s, true);
  if (tech === Tech.HERDING) adoptSpecies(sim, s, true);
  if (tech === Tech.AGRICULTURE || tech === Tech.IRRIGATION || tech === Tech.HERDING) sim.refreshCatchment(s);
  // Wheels and sails widen the circle of peoples in contact.
  if (tech === Tech.WHEEL || tech === Tech.SAILING) sim.invalidateNeighbors();

  const after = eraOf(s.tech);
  if (after > before) {
    s.note(sim.day, `Entrou na era: ${ERA_NAMES[after]}.`);
    if (after > sim.worldEra) {
      sim.worldEra = after;
      sim.events.add(sim.day, 'tech', `Uma nova era começa no mundo: ${ERA_NAMES[after]} (${s.name}).`, s.x, s.y, 3, s.id);
    }
  }
}

/**
 * Domestication and exchange: a farming community takes into cultivation the wild candidates of
 * its territory and whatever its neighbours grow that thrives locally; likewise for livestock.
 */
export function adoptSpecies(sim: Simulation, s: Settlement, force: boolean): boolean {
  let changed = false;
  const rng = sim.rng;
  if (s.tech[Tech.AGRICULTURE]) {
    for (const cr of sim.nativeCrops(s)) {
      if (!s.crops[cr] && cropViable(s, cr) && (force || rng.chance(0.08))) {
        s.crops[cr] = 1;
        changed = true;
        announceSpecies(sim, s, CROPS[cr].name, true, false);
      }
    }
    for (const nid of sim.neighbors(s)) {
      const o = sim.settlements[nid];
      if (!o || !o.alive) continue;
      for (let cr = 0; cr < CROPS.length; cr++) {
        if (o.crops[cr] && !s.crops[cr] && cropViable(s, cr) && (force || rng.chance(0.25))) {
          s.crops[cr] = 1;
          changed = true;
          announceSpecies(sim, s, CROPS[cr].name, true, true);
        }
      }
    }
  }
  if (s.tech[Tech.HERDING]) {
    for (const a of sim.nativeAnimals(s)) {
      if (!s.animals[a] && animalViable(s, a) && (force || rng.chance(0.06))) {
        s.animals[a] = 1;
        s.livestock[a] = Math.max(s.livestock[a], 4);
        changed = true;
        announceSpecies(sim, s, ANIMALS[a].name, false, false);
      }
    }
    for (const nid of sim.neighbors(s)) {
      const o = sim.settlements[nid];
      if (!o || !o.alive) continue;
      for (let a = 0; a < ANIMALS.length; a++) {
        if (o.animals[a] && !s.animals[a] && animalViable(s, a) && (force || rng.chance(0.25))) {
          s.animals[a] = 1;
          s.livestock[a] = Math.max(s.livestock[a], 4);
          changed = true;
          announceSpecies(sim, s, ANIMALS[a].name, false, true);
        }
      }
    }
  }
  return changed;
}

function announceSpecies(sim: Simulation, s: Settlement, name: string, crop: boolean, traded: boolean): void {
  const key = (crop ? 'c:' : 'a:') + name;
  if (!traded && !sim.firstSpecies.has(key)) {
    sim.firstSpecies.add(key);
    sim.events.add(sim.day, 'tech', `${crop ? 'Primeiro cultivo' : 'Primeira domesticação'} de ${name.toLowerCase()} no mundo, em ${s.name}.`, s.x, s.y, 2, s.id);
  }
  s.note(sim.day, traded ? `Recebeu de vizinhos: ${name.toLowerCase()}.` : `${crop ? 'Passou a cultivar' : 'Domesticou'}: ${name.toLowerCase()}.`);
}
