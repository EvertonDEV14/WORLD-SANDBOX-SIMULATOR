import { clamp, clamp01 } from '../core/math';
import { Deposit, DEPOSITS } from '../world/resources';
import { DAYS_PER_YEAR } from './Clock';
import { gearStrength } from './equipment';
import { breakBridges } from './roads';
import { Spend, isAutocracy, isDemocracy, polityDisplayName, relKey, type Bloc, type Polity, type Relation, type War } from './country';
import { moveCrowd } from './econ';
import { PFlag } from './People';
import { countryPopulation, dissolve, rulerSlot, transferSettlement } from './politics';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { eraOf, fortFactor, militaryTech } from './tech';
import { T, hasTrait, rulerWarFactor } from './traits';
import { Building, COHORTS, Death, Job, Mem, TRAIT_COUNT, Trait } from './types';
import { ideologyAffinity, ideologyName, warLust } from './ideology';
import { currencyOf } from './currency';

/**
 * Relations between countries and the wars between them.
 *
 * Opinions drift with shared borders, ideology, culture, trade, alliances and old grievances.
 * Out of them come trade agreements, alliances, economic blocs, embargoes — and wars, declared
 * for a reason (a lost city, oil fields, ideology, rivalry). Wars are fought city by city along
 * the frontier by the armies each country can pay for; cities fall and are occupied, soldiers and
 * civilians die, refugees flee, economies suffer, and exhaustion eventually brings a peace treaty
 * that redraws the map.
 */

export function getRelation(sim: Simulation, a: number, b: number): Relation {
  const k = relKey(a, b);
  let r = sim.relations.get(k);
  if (!r) {
    r = { opinion: 0, trade: false, alliance: false, war: 0, embargo: false, truceUntil: 0, since: sim.day };
    sim.relations.set(k, r);
  }
  return r;
}

/** Countries whose territories touch (recomputed yearly). */
export function computeCountryNeighbors(sim: Simulation): void {
  const map = new Map<number, Set<number>>();
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.nomadic) continue;
    const a = s.polity;
    for (const nid of sim.neighbors(s)) {
      const o = sim.settlements[nid];
      if (!o || !o.alive || o.polity === a) continue;
      if (sim.world.dist(s.x, s.y, o.x, o.y) > (s.reach + o.reach) * 1.15 + 6) continue;
      let set = map.get(a);
      if (!set) map.set(a, (set = new Set()));
      set.add(o.polity);
      let set2 = map.get(o.polity);
      if (!set2) map.set(o.polity, (set2 = new Set()));
      set2.add(a);
    }
  }
  sim.countryNeighbors = map;
}

function strength(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  if (!cap) return 0;
  const tech = militaryTech(cap.tech);
  const budget = p.eco.spending * p.policy.spend[Spend.DEFENSE];
  const perSoldier = budget / Math.max(1, p.army.soldiers);
  const training = clamp01(perSoldier / Math.max(100, p.eco.gdpPc * 1.5));
  return p.army.soldiers * tech * (0.5 + 0.5 * training) * (1 - 0.5 * p.army.exhaustion) * gearStrength(p.army.gear ?? 0);
}

function aggressionOf(sim: Simulation, p: Polity): number {
  const r = rulerSlot(sim, p);
  if (r < 0) return 0;
  return sim.people.traits[r * TRAIT_COUNT + Trait.AGGRESSION] / 100;
}

// ───────────────────────────── monthly diplomacy ─────────────────────────────

export function diplomacyMonthly(sim: Simulation): void {
  const rules = sim.config.rules;
  const countries = sim.polities.filter((p) => p.alive && p.stage >= 2);
  if (countries.length < 2) return;
  for (const p of countries) p.army.strength = strength(sim, p);
  const pairs = new Set<number>();
  for (const p of countries) {
    const nb = sim.countryNeighbors.get(p.id);
    if (nb) for (const o of nb) if (o !== p.id && sim.polities[o]?.alive) pairs.add(relKey(p.id, o));
  }
  for (const [k, r] of sim.relations) if (r.trade || r.alliance || r.war || r.embargo) pairs.add(k);
  for (const k of pairs) {
    const a = sim.polities[Math.floor(k / 65536)];
    const b = sim.polities[k % 65536];
    if (!a || !b || !a.alive || !b.alive || a.stage < 2 || b.stage < 2) continue;
    const r = getRelation(sim, a.id, b.id);
    const neighbors = sim.countryNeighbors.get(a.id)?.has(b.id) ?? false;
    let target = 0;
    if (isDemocracy(a.gov) && isDemocracy(b.gov)) target += 18;
    else if (isDemocracy(a.gov) !== isDemocracy(b.gov) && a.stage >= 3 && b.stage >= 3) target -= 12;
    // Kindred regimes get along; communists, fascists and liberals distrust each other.
    if (a.stage >= 3 && b.stage >= 3) target += 14 * ideologyAffinity(a.ideology, b.ideology);
    if (a.culture === b.culture) target += 12;
    if (r.trade) target += 15;
    if (r.alliance) target += 25;
    if (sim.sameBloc(a.id, b.id)) target += 10;
    if (neighbors) target -= 8;
    const claimsAB = a.claims.some((id) => sim.settlements[id]?.polity === b.id);
    const claimsBA = b.claims.some((id) => sim.settlements[id]?.polity === a.id);
    if (claimsAB || claimsBA) target -= 30;
    target -= (a.grievances[String(b.id)] ?? 0) + (b.grievances[String(a.id)] ?? 0);
    target -= 10 * (aggressionOf(sim, a) + aggressionOf(sim, b));
    if (r.war) target = -90;
    r.opinion = clamp(r.opinion + (target - r.opinion) * 0.04 + sim.rng.gauss() * 1.5, -100, 100);
    // Grievances fade with generations.
    for (const g of [a, b]) {
      const key = String(g === a ? b.id : a.id);
      if (g.grievances[key]) g.grievances[key] = Math.max(0, g.grievances[key] - 0.08);
    }
    if (r.war) continue;
    const capA = sim.settlements[a.capital];
    const capB = sim.settlements[b.capital];
    if (!capA || !capB) continue;
    const eraA = eraOf(capA.tech);
    const eraB = eraOf(capB.tech);
    // Trade agreements.
    if (!r.trade && !r.embargo && r.opinion > 10 && a.stage >= 3 && b.stage >= 3 && currencyOf(sim, a) && currencyOf(sim, b) && sim.rng.chance(0.015)) {
      r.trade = true;
      const big = a.eco.gdp + b.eco.gdp > 5e10;
      sim.events.news(sim.day, 'diplomacy', `${polityDisplayName(a)} e ${polityDisplayName(b)} assinam acordo comercial e reduzem tarifas.`, (capA.x + capB.x) / 2, (capA.y + capB.y) / 2, big ? 1 : 0, {
        country: a.id,
        headline: `${a.name} e ${b.name} assinam acordo comercial`,
      });
    }
    // Alliances.
    if (!r.alliance && r.opinion > 45 && a.stage >= 3 && b.stage >= 3 && sim.rng.chance(commonThreat(sim, a, b) ? 0.03 : 0.004)) {
      r.alliance = true;
      sim.events.news(sim.day, 'diplomacy', `${polityDisplayName(a)} e ${polityDisplayName(b)} formam uma aliança militar de defesa mútua.`, (capA.x + capB.x) / 2, (capA.y + capB.y) / 2, 2, {
        country: a.id,
        headline: `Aliança entre ${a.name} e ${b.name}`,
      });
    } else if (r.alliance && r.opinion < 10 && sim.rng.chance(0.05)) {
      r.alliance = false;
      sim.events.news(sim.day, 'diplomacy', `Termina a aliança entre ${a.name} e ${b.name}.`, capA.x, capA.y, 1, { country: a.id });
    }
    // Embargoes and their end.
    if (!r.embargo && r.opinion < -55 && a.stage >= 3 && b.stage >= 3 && sim.rng.chance(0.02)) {
      r.embargo = true;
      r.trade = false;
      sim.events.news(sim.day, 'diplomacy', `${a.name} e ${b.name} rompem relações diplomáticas e impõem embargo comercial mútuo.`, capA.x, capA.y, 2, {
        country: a.id,
        headline: `${a.name} e ${b.name} rompem relações`,
      });
    } else if (r.embargo && r.opinion > -15 && sim.rng.chance(0.05)) {
      r.embargo = false;
      sim.events.news(sim.day, 'diplomacy', `${a.name} e ${b.name} reatam relações diplomáticas.`, capA.x, capA.y, 1, { country: a.id });
    }
    // War.
    if (!rules.wars || !neighbors || r.alliance || sim.day < r.truceUntil) continue;
    if (Math.min(eraA, eraB) < 2) continue;
    for (const [att, def] of [
      [a, b],
      [b, a],
    ] as [Polity, Polity][]) {
      if (sim.day - att.lastWarDay < DAYS_PER_YEAR * 6) continue;
      if (att.army.strength < def.army.strength * 1.15 && !alliesHelp(sim, att, def)) continue;
      const aggr = 1 + aggressionOf(sim, att) * 1.5 + (isAutocracy(att.gov) ? 0.4 : 0) - (isDemocracy(att.gov) && isDemocracy(def.gov) ? 0.8 : 0) + warLust(att) - (sim.sameBloc(att.id, def.id) ? 0.5 : 0);
      const hostility = r.opinion < -40 ? 1 : r.opinion < -15 ? 0.15 : 0;
      const claim = att.claims.some((id) => sim.settlements[id]?.polity === def.id);
      // The ruler's character weighs heavily: pacifists rarely start wars, the mad start them for nothing.
      const rs = rulerSlot(sim, att);
      const character = rs >= 0 ? rulerWarFactor(sim.people, rs) : 1;
      const madness = rs >= 0 && hasTrait(sim.people, rs, T.MAD) && r.opinion < 20 ? 0.25 : 0;
      const chance = 0.004 * rules.aggression * Math.max(0, aggr) * (hostility + madness) * (claim ? 2 : 1) * character;
      if (chance > 0 && sim.rng.chance(chance)) {
        declareWar(sim, att, def, warCause(sim, att, def, claim));
        break;
      }
    }
  }
}

function commonThreat(sim: Simulation, a: Polity, b: Polity): boolean {
  for (const o of sim.polities) {
    if (!o.alive || o === a || o === b) continue;
    const ra = sim.relations.get(relKey(a.id, o.id));
    const rb = sim.relations.get(relKey(b.id, o.id));
    if (ra && rb && ra.opinion < -30 && rb.opinion < -30) return true;
  }
  return false;
}

function alliesHelp(sim: Simulation, att: Polity, def: Polity): boolean {
  let allied = 0;
  for (const o of sim.polities) {
    if (!o.alive || o === att || o === def) continue;
    const r = sim.relations.get(relKey(att.id, o.id));
    if (r && r.alliance) allied += o.army.strength;
  }
  return att.army.strength + allied * 0.5 > def.army.strength * 1.3;
}

function warCause(sim: Simulation, att: Polity, def: Polity, claim: boolean): string {
  if (claim) {
    const id = att.claims.find((x) => sim.settlements[x]?.polity === def.id);
    const s = id !== undefined ? sim.settlements[id] : null;
    if (s) return `disputa territorial pela cidade de ${s.name}`;
  }
  const wants = [Deposit.OIL, Deposit.IRON, Deposit.COAL, Deposit.GOLD, Deposit.URANIUM];
  for (const dep of wants) {
    if ((def.knownDeposits & (1 << dep)) !== 0 && (att.knownDeposits & (1 << dep)) === 0) return `controle das reservas de ${DEPOSITS[dep].name.toLowerCase()}`;
  }
  if (att.stage >= 3 && def.stage >= 3 && ideologyAffinity(att.ideology, def.ideology) <= -1) return `conflito ideológico (${ideologyName(att.ideology).toLowerCase()} contra ${ideologyName(def.ideology).toLowerCase()})`;
  if (isDemocracy(att.gov) !== isDemocracy(def.gov) && att.stage >= 3 && def.stage >= 3) return 'conflito ideológico entre os dois regimes';
  if ((att.grievances[String(def.id)] ?? 0) > 5) return 'rivalidade histórica';
  return 'expansão territorial';
}

// ───────────────────────────── war ─────────────────────────────

export function declareWar(sim: Simulation, att: Polity, def: Polity, cause: string, name?: string): War | null {
  const r = getRelation(sim, att.id, def.id);
  if (r.war) return null;
  const id = sim.wars.length + 1;
  const capA = sim.settlements[att.capital];
  const capD = sim.settlements[def.capital];
  const war: War = {
    id,
    name: name ?? warName(att, def, cause),
    attackers: [att.id],
    defenders: [def.id],
    start: sim.day,
    end: 0,
    cause,
    occupied: {},
    casualties: {},
    score: 0,
    status: 'ativa',
    result: '',
    battles: 0,
  };
  sim.wars.push(war);
  setWar(sim, att.id, def.id, id);
  att.lastWarDay = sim.day;
  r.trade = false;
  // Defensive allies join the defender; close friends of the attacker may join it.
  for (const o of sim.polities) {
    if (!o.alive || o === att || o === def || o.stage < 3) continue;
    const rd = sim.relations.get(relKey(o.id, def.id));
    const ra = sim.relations.get(relKey(o.id, att.id));
    if (rd && rd.alliance && !(ra && ra.alliance)) {
      war.defenders.push(o.id);
      for (const x of war.attackers) setWar(sim, o.id, x, id);
    } else if (ra && ra.alliance && ra.opinion > 60 && sim.rng.chance(0.4)) {
      war.attackers.push(o.id);
      for (const x of war.defenders) setWar(sim, o.id, x, id);
    }
  }
  const allies = war.defenders.length + war.attackers.length > 2 ? ` Aliados entram no conflito: ${[...war.attackers, ...war.defenders].filter((x) => x !== att.id && x !== def.id).map((x) => sim.polities[x].name).join(', ')}.` : '';
  sim.events.news(sim.day, 'war', `${polityDisplayName(att)} declara guerra a ${polityDisplayName(def)}. Motivo: ${cause}.${allies}`, capD ? capD.x : capA ? capA.x : 0, capD ? capD.y : 0, 3, {
    country: att.id,
    headline: `${att.name} declara guerra a ${def.name}`,
  });
  att.chronicle.push({ day: sim.day, text: `Declara guerra a ${def.name} (${cause}).` });
  def.chronicle.push({ day: sim.day, text: `Atacado por ${att.name} (${cause}).` });
  return war;
}

function setWar(sim: Simulation, a: number, b: number, id: number): void {
  const r = getRelation(sim, a, b);
  r.war = id;
  r.alliance = false;
  r.trade = false;
  r.opinion = Math.min(r.opinion, -60);
}

function warName(att: Polity, def: Polity, cause: string): string {
  if (cause.startsWith('controle das reservas de ')) return `Guerra do ${cause.replace('controle das reservas de ', '').replace(/^(.)/, (c) => c.toUpperCase())}`.replace('Guerra do Petróleo', 'Guerra do Petróleo');
  if (cause.startsWith('disputa territorial pela cidade de ')) return `Guerra por ${cause.replace('disputa territorial pela cidade de ', '')}`;
  if (cause.startsWith('independência')) return `Guerra de Independência de ${def.name === att.name ? att.name : def.name}`;
  return `Guerra ${att.name}–${def.name}`;
}

export function sideOf(war: War, country: number): number {
  if (war.attackers.includes(country)) return 1;
  if (war.defenders.includes(country)) return -1;
  return 0;
}

/** +1 winning a war, −1 losing, 0 at peace. */
export function warStatus(sim: Simulation, country: number): number {
  for (const w of sim.wars) {
    if (w.status !== 'ativa') continue;
    const side = sideOf(w, country);
    if (side === 0) continue;
    return Math.sign(w.score * side) || 1;
  }
  return 0;
}

export function endWarsOf(sim: Simulation, country: number): void {
  for (const w of sim.wars) {
    if (w.status !== 'ativa' || sideOf(w, country) === 0) continue;
    w.attackers = w.attackers.filter((x) => x !== country);
    w.defenders = w.defenders.filter((x) => x !== country);
    if (w.attackers.length === 0 || w.defenders.length === 0) finishWar(sim, w, w.attackers.length === 0 ? -1 : 1, 'um dos lados deixou de existir');
  }
}

/** Kills soldiers (and some civilians) of a country: from the crowd and, sometimes, named people. */
export function inflictLosses(sim: Simulation, p: Polity, soldiers: number, civilians: number, at: Settlement | null, war: War): void {
  p.army.soldiers = Math.max(0, p.army.soldiers - soldiers);
  p.army.casualties += soldiers + civilians;
  war.casualties[String(p.id)] = (war.casualties[String(p.id)] ?? 0) + soldiers + civilians;
  const pop = Math.max(1, countryPopulation(sim, p));
  // Soldiers come from the young adults of every city.
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    const share = (soldiers * s.population()) / pop;
    let adults = 0;
    for (let b = 3; b <= 8; b++) adults += s.agg[b];
    if (adults <= 0) continue;
    const k = Math.min(0.5, share / adults);
    for (let b = 3; b <= 8; b++) s.agg[b] *= 1 - k;
    sim.stats.deaths += share;
  }
  if (at) {
    let total = 0;
    for (let b = 0; b < COHORTS; b++) total += at.agg[b];
    if (total > 0) {
      const k = Math.min(0.3, civilians / total);
      for (let b = 0; b < COHORTS; b++) at.agg[b] *= 1 - k;
      sim.stats.deaths += civilians;
    }
    // Named soldiers at the front may fall.
    const people = sim.people;
    for (const i of at.members.slice()) {
      if (!people.alive[i]) continue;
      if (people.job[i] === Job.SOLDIER && sim.rng.chance(0.08)) sim.killPerson(i, Death.WAR);
      else if (sim.rng.chance(0.004)) sim.killPerson(i, Death.WAR);
      else people.remember(i, Mem.WAR, sim.day, war.id);
    }
  }
}

/**
 * One month of every active war. The fighting itself is done day by day by the army groups
 * (armies.ts): they march to the front, meet in battle, besiege and take cities. Here the month is
 * weighed — who holds what, who bled more, how tired each side is — and peace may come.
 */
export function warsMonthly(sim: Simulation): void {
  for (const war of sim.wars) {
    if (war.status !== 'ativa') continue;
    const lossesA = war.lossA ?? 0;
    const lossesD = war.lossD ?? 0;
    war.lossA = 0;
    war.lossD = 0;
    // Score: territory held plus who bleeds more.
    let popA = 0;
    let popD = 0;
    for (const id of war.attackers) popA += countryPopulation(sim, sim.polities[id]);
    for (const id of war.defenders) popD += countryPopulation(sim, sim.polities[id]);
    let occA = 0;
    let occD = 0;
    for (const [sid, occ] of Object.entries(war.occupied)) {
      const s = sim.settlements[Number(sid)];
      if (!s || !s.alive || s.occupiedBy !== occ) {
        delete war.occupied[sid];
        continue;
      }
      if (war.attackers.includes(occ)) occA += s.population();
      else occD += s.population();
    }
    const territory = occA / Math.max(1, popD) - occD / Math.max(1, popA);
    const blood = (lossesD - lossesA) / Math.max(1, lossesA + lossesD);
    war.score = clamp(war.score * 0.85 + 0.15 * (territory * 3 + blood * 0.3), -1, 1);
    // Exhaustion and the will to make peace.
    const months = (sim.day - war.start) / 30;
    for (const id of [...war.attackers, ...war.defenders]) {
      const p = sim.polities[id];
      if (!p) continue;
      const pop = Math.max(1, countryPopulation(sim, p));
      const lost = war.attackers.includes(id) ? lossesA : lossesD;
      p.army.exhaustion = clamp01(p.army.exhaustion + (lost / pop) * 25 + 0.006 + (p.eco.crisis > 0 ? 0.005 : 0));
    }
    const exA = Math.max(...war.attackers.map((id) => sim.polities[id]?.army.exhaustion ?? 1));
    const exD = Math.max(...war.defenders.map((id) => sim.polities[id]?.army.exhaustion ?? 1));
    const decisive = Math.abs(war.score) > 0.45 && months > 8;
    // A side that has lost half its people to occupation capitulates.
    const fallD = occA / Math.max(1, popD + occA);
    const fallA = occD / Math.max(1, popA + occD);
    const capitulation = months > 2 && (fallD > 0.5 || fallA > 0.5);
    if (capitulation) {
      finishWar(sim, war, fallD > fallA ? 1 : -1, 'capitulação');
      continue;
    }
    if (decisive || exA > 0.75 || exD > 0.75 || months > 15 * 12 || !sim.config.rules.wars) {
      finishWar(sim, war, decisive ? Math.sign(war.score) : exA > exD ? -1 : 1, decisive ? 'vitória militar' : 'esgotamento');
    }
  }
}

/** Enemy cities this country can reach from its own (or occupied) territory, nearest first. */
export function frontTargets(sim: Simulation, p: Polity, enemies: number[], war: War): Settlement[] {
  const out: { s: Settlement; d: number }[] = [];
  const seen = new Set<number>();
  const ours: Settlement[] = [];
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s && s.alive && s.occupiedBy < 0) ours.push(s);
  }
  for (const [sid, occ] of Object.entries(war.occupied)) {
    if (occ !== p.id) continue;
    const s = sim.settlements[Number(sid)];
    if (s) ours.push(s);
  }
  for (const s of ours) {
    for (const nid of sim.neighbors(s)) {
      if (seen.has(nid)) continue;
      const o = sim.settlements[nid];
      if (!o || !o.alive) continue;
      const enemyOwned = enemies.includes(o.polity) && o.occupiedBy < 0;
      const ourOccupied = o.polity === p.id && o.occupiedBy >= 0 && enemies.includes(o.occupiedBy);
      if (!enemyOwned && !ourOccupied) continue;
      seen.add(nid);
      out.push({ s: o, d: sim.world.dist(s.x, s.y, o.x, o.y) - Math.log10(o.population() + 10) * 3 });
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.map((o) => o.s);
}

/**
 * A city falls to (or is liberated by) an army: occupation, news, and the end of resistance when a
 * capital is lost. `victims` are the dead of the fighting for it.
 */
export function captureTown(sim: Simulation, war: War, att: Polity, target: Settlement, victims: number): void {
  const holder = target.occupiedBy >= 0 ? sim.polities[target.occupiedBy] : sim.polities[target.polity];
  if (!holder) return;
  const liberation = target.polity === att.id;
  if (liberation) {
    target.occupiedBy = -1;
    delete war.occupied[String(target.id)];
  } else {
    target.occupiedBy = att.id;
    war.occupied[String(target.id)] = att.id;
  }
  sim.paletteVersion++;
  sim.events.news(
    sim.day,
    'war',
    liberation ? `Tropas de ${att.name} libertam ${target.name}.` : `${target.name} cai: tropas de ${att.name} ocupam a cidade de ${holder.name}.${victims >= 1 ? ` ${Math.round(victims).toLocaleString('pt-BR')} mortos na luta pela cidade.` : ''}`,
    target.x,
    target.y,
    target.population() > 100000 || target.id === holder.capital ? 3 : 2,
    { country: att.id, settlement: target.id, headline: liberation ? `${target.name} é libertada` : `${att.name} toma ${target.name}` },
  );
  // Losing the capital ends resistance.
  if (!liberation && target.id === holder.capital && war.defenders.includes(holder.id) && war.defenders.length === 1) war.score = Math.max(war.score, 0.6);
  if (!liberation && target.id === holder.capital && war.attackers.includes(holder.id) && war.attackers.length === 1) war.score = Math.min(war.score, -0.6);
}

/** Refugees of a besieged town flee to a safer city of the same country (statistical crowd). */
export function siegeRefugees(sim: Simulation, target: Settlement, share: number): void {
  const holder = target.occupiedBy >= 0 ? sim.polities[target.occupiedBy] : sim.polities[target.polity];
  if (!holder) return;
  const refugees = target.aggPop() * share;
  if (refugees <= 1) return;
  const safe = holder.settlements.map((id) => sim.settlements[id]).find((s) => s && s.alive && s !== target && s.occupiedBy < 0 && sim.world.dist(s.x, s.y, target.x, target.y) > 30);
  if (safe) moveCrowd(target, safe, refugees);
}

/** Strength of a town's defenders when no field army protects it: garrison, militia, walls. */
export function garrisonOf(sim: Simulation, target: Settlement): { men: number; power: number } {
  const holder = target.occupiedBy >= 0 ? sim.polities[target.occupiedBy] : sim.polities[target.polity];
  const cap = holder ? sim.settlements[holder.capital] : null;
  if (!holder || !cap) return { men: 0, power: 0 };
  const men = holder.army.soldiers * 0.12 + target.population() * 0.01;
  const fort = fortFactor(target.tech, target.buildings[Building.PALISADE] > 0);
  return { men, power: men * militaryTech(cap.tech) * fort * (1 - 0.5 * holder.army.exhaustion) };
}

/** Peace treaty: occupied cities change hands according to the outcome. */
function finishWar(sim: Simulation, war: War, winner: number, why: string): void {
  war.status = 'encerrada';
  war.end = sim.day;
  const winners = winner > 0 ? war.attackers : war.defenders;
  const losers = winner > 0 ? war.defenders : war.attackers;
  const ceded: string[] = [];
  // A beaten country is seldom wiped off the map: unless the victory is total, it keeps its capital
  // and the towns around it (a rump state); the rest of what was occupied is annexed.
  const keep = new Set<number>();
  for (const id of losers) {
    const p = sim.polities[id];
    if (!p || !p.alive || Math.abs(war.score) >= 0.97) continue;
    const towns = p.settlements.map((sid) => sim.settlements[sid]).filter((x): x is Settlement => !!x && x.alive);
    if (towns.length === 0 || !towns.every((t) => war.occupied[String(t.id)] !== undefined)) continue;
    const cap = sim.settlements[p.capital] ?? towns[0];
    towns.sort((a, b) => sim.world.dist(a.x, a.y, cap.x, cap.y) - sim.world.dist(b.x, b.y, cap.x, cap.y));
    for (const t of towns.slice(0, Math.max(1, Math.ceil(towns.length * 0.25)))) keep.add(t.id);
  }
  for (const [sid, occ] of Object.entries(war.occupied)) {
    const s = sim.settlements[Number(sid)];
    if (!s || !s.alive) continue;
    const occupier = sim.polities[occ];
    s.occupiedBy = -1;
    if (keep.has(s.id)) continue;
    if (occupier && occupier.alive && winners.includes(occ) && Math.abs(war.score) > 0.1) {
      transferSettlement(sim, s, occupier, 'conquest');
      ceded.push(s.name);
    }
  }
  for (const a of war.attackers) {
    for (const d of war.defenders) {
      const r = getRelation(sim, a, d);
      r.war = 0;
      r.truceUntil = sim.day + DAYS_PER_YEAR * 10;
    }
  }
  for (const id of [...war.attackers, ...war.defenders]) {
    const p = sim.polities[id];
    if (!p) continue;
    p.army.exhaustion *= 0.5;
    for (const o of winners.includes(id) ? losers : winners) {
      const key = String(o);
      p.grievances[key] = (p.grievances[key] ?? 0) + (losers.includes(id) ? 20 : 5);
    }
  }
  const capW = sim.settlements[sim.polities[winners[0]]?.capital ?? -1];
  const placeName = capW ? capW.name : 'paz';
  const deaths = Object.values(war.casualties).reduce((a, b) => a + b, 0);
  war.result = `${winners.map((id) => sim.polities[id]?.name).join(', ')} ${ceded.length > 0 ? `anexa ${ceded.slice(0, 4).join(', ')}${ceded.length > 4 ? ` e mais ${ceded.length - 4}` : ''}` : 'prevalece sem ganhos territoriais'} (${why}).`;
  sim.events.news(sim.day, 'peace', `Tratado de ${placeName} encerra a ${war.name} após ${Math.max(1, Math.round((sim.day - war.start) / DAYS_PER_YEAR))} ano(s) e cerca de ${Math.round(deaths).toLocaleString('pt-BR')} mortos: ${war.result}`, capW ? capW.x : 0, capW ? capW.y : 0, 3, {
    country: winners[0],
    headline: `Fim da ${war.name}`,
  });
  // A country that lost every city disappears.
  for (const id of losers) {
    const p = sim.polities[id];
    if (p && p.alive && p.settlements.filter((sid) => sim.settlements[sid]?.alive).length === 0) dissolve(sim, p, 'conquistado na guerra');
  }
  sim.paletteVersion++;
}

/** Starts a war of independence when a province secedes from its country. */
export function independenceWar(sim: Simulation, mother: Polity, rebel: Polity): void {
  if (!sim.config.rules.wars) return;
  if (mother.army.strength < rebel.army.strength * 0.8 || sim.rng.chance(0.4)) return;
  declareWar(sim, mother, rebel, `independência de ${rebel.name}`, `Guerra de Independência de ${rebel.name}`);
}
