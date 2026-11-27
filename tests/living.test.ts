import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { Act, NEED_COUNT, Trip, agentAt, capOf, countryCount, livingStats, orderJourney } from '../src/sim/living';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_LIVING, DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Living Population mode: every inhabitant an individual with needs and a plan for the day,
 * countries kept near the chosen size, consequences of danger, player orders, save and load.
 */

const worlds = new Map<number, ReturnType<typeof generateWorld>>();
function makeLiving(seed: number, perCountry = 1500, extra: Partial<typeof DEFAULT_LIVING> = {}, countries = 0): Simulation {
  let b = worlds.get(seed);
  if (!b) {
    b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
    worlds.set(seed, b);
  }
  const copy = { ...b, elevation: b.elevation.slice(), climate: b.climate.slice(), cover: b.cover.slice(), landuse: b.landuse.slice(), owner: b.owner.slice(), deposit: b.deposit.slice(), fertility: b.fertility.slice(), river: b.river.slice() };
  const sim = new Simulation(new World(copy as typeof b), {
    ...DEFAULT_SIM_CONFIG,
    rules: { ...DEFAULT_SIM_CONFIG.rules },
    living: { ...DEFAULT_LIVING, enabled: true, perCountry, ...extra },
  });
  bootstrapEra(sim, Era.CONTEMPORARY, countries);
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

function states(sim: Simulation): number[] {
  return sim.polities.filter((p) => p.alive && p.stage >= 3).map((p) => p.id);
}

/** Fingerprint of everybody's life: where they live, their plan, needs and journeys. */
function livingDigest(sim: Simulation): string {
  const p = sim.people;
  let h = 0;
  const mix = (v: number): void => {
    h = (Math.imul(h ^ (v | 0), 0x9e3779b1) + 0x7f4a7c15) | 0;
  };
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    mix(p.uid[i]);
    mix(p.settlement[i]);
    mix(p.planN[i]);
    for (let k = 0; k < p.planN[i]; k++) {
      mix(p.planA[i * 8 + k]);
      mix(p.planH[i * 8 + k]);
      mix(Math.round(p.planX[i * 8 + k] * 100));
    }
    for (let k = 0; k < NEED_COUNT; k++) mix(p.needs[i * 5 + k]);
    mix(p.travelTo[i]);
    mix(p.rival[i]);
  }
  return `${p.count}:${h}`;
}

describe('População Viva', () => {
  it('cada país começa perto do limite escolhido, todos indivíduos e a capital maior', () => {
    const sim = makeLiving(301, 1500);
    const ids = states(sim);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    let capitalLargest = 0;
    for (const id of ids) {
      const pol = sim.polities[id];
      const n = countryCount(sim, id);
      expect(n).toBeGreaterThan(1500 * 0.75);
      expect(n).toBeLessThanOrEqual(1500 * 1.03);
      const cap = sim.settlements[pol.capital]!;
      let largest = true;
      for (const sid of pol.settlements) {
        const s = sim.settlements[sid]!;
        // No statistical crowd: the population is the people.
        expect(s.aggPop()).toBe(0);
        expect(s.population()).toBe(s.members.length);
        if (s !== cap && s.members.length >= cap.members.length) largest = false;
      }
      if (largest) capitalLargest++;
    }
    // The capital holds the largest share (a disaster in the first year may still empty one for a while).
    expect(capitalLargest).toBeGreaterThanOrEqual(Math.ceil(ids.length * 0.75));
  });

  it('cada pessoa planeja o dia pelas necessidades, e o mapa mostra a agenda', () => {
    const sim = makeLiving(302, 1200);
    run(sim, 20);
    const p = sim.people;
    let planned = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i]) continue;
      for (let k = 0; k < NEED_COUNT; k++) expect(p.needs[i * 5 + k]).toBeLessThanOrEqual(100);
      if (p.travelTo[i] > 0) continue;
      const n = p.planN[i];
      if (n === 0) continue;
      planned++;
      expect(n).toBeLessThanOrEqual(8);
      for (let k = 1; k < n; k++) expect(p.planH[i * 8 + k]).toBeGreaterThanOrEqual(p.planH[i * 8 + k - 1]);
      for (const f of [0.1, 0.4, 0.75]) {
        const a = agentAt(sim, i, f);
        expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeLessThan(sim.world.h);
      }
    }
    expect(planned).toBeGreaterThan(p.count * 0.9);
    // Night and day look different: most sleep at night, many work by day (local time follows longitude).
    let night = 0;
    let work = 0;
    let total = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i] || p.travelTo[i] > 0) continue;
      const x = p.homeXY[i * 2];
      // dayFraction such that the local hour is 03:00 and 10:30 for this person.
      const at = (hour: number): number => (((hour / 24 - x / sim.world.w) % 1) + 1) % 1;
      if (agentAt(sim, i, at(3)).act === Act.SLEEP) night++;
      if (agentAt(sim, i, at(10.5)).act === Act.WORK) work++;
      total++;
    }
    expect(night / total).toBeGreaterThan(0.7);
    expect(work / total).toBeGreaterThan(0.2);
    const st = livingStats(sim, 0.5);
    expect(st.people).toBe(p.count);
  });

  it('a população fica perto do limite com o tempo e o limite mundial é respeitado', () => {
    const sim = makeLiving(303, 900, { maxTotal: 3000 }, 5);
    // Five countries share 3 000 people: about 580 each, below the 900 per country.
    expect(sim.people.count).toBeLessThanOrEqual(3000);
    run(sim, DAYS_PER_YEAR);
    expect(sim.people.count).toBeLessThanOrEqual(3000);
    for (const id of states(sim)) expect(countryCount(sim, id)).toBeLessThanOrEqual(capOf(sim) * 1.03 + 1);
    for (const s of sim.settlements) if (s && s.alive) expect(s.aggPop()).toBe(0);
    expect(sim.stats.births).toBeGreaterThan(0);
  });

  it('o perigo faz famílias fugirem para cidades seguras', () => {
    const sim = makeLiving(304, 1200);
    run(sim, 6);
    const pol = sim.polities[states(sim)[0]];
    const town = pol.settlements.map((id) => sim.settlements[id]!).filter((s) => s.id !== pol.capital).sort((a, b) => b.members.length - a.members.length)[0];
    expect(town).toBeTruthy();
    const before = town.members.length;
    // A deadly hazard over that town (as a nuclear accident or a war front would be).
    sim.hazards = { at: (x, y) => (sim.world.dist(x, y, town.x, town.y) < 2 ? 1 : 0), storm: () => 0 };
    run(sim, 20);
    const p = sim.people;
    let fleeing = 0;
    for (let i = 0; i < p.hi; i++) if (p.alive[i] && p.travelKind[i] === Trip.FLEE) fleeing++;
    const left = before - town.members.length;
    expect(fleeing + left).toBeGreaterThan(before * 0.2);
    expect(sim.events.list.some((e) => /fogem|fugiram|deixam/.test(e.text + e.headline))).toBe(true);
  });

  it('tempestades mantêm as pessoas abrigadas em casa', () => {
    const sim = makeLiving(305, 1000);
    run(sim, 4);
    sim.hazards = { at: () => 0, storm: () => 1 };
    run(sim, 4);
    const p = sim.people;
    let shelter = 0;
    let outside = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i] || p.travelTo[i] > 0) continue;
      const x = p.homeXY[i * 2];
      const f = (((14 / 24 - x / sim.world.w) % 1) + 1) % 1;
      const a = agentAt(sim, i, f).act;
      if (a === Act.SHELTER || a === Act.HOME || a === Act.SLEEP) shelter++;
      else outside++;
    }
    // Only essential workers (soldiers, doctors, rescuers…) stay out in a storm.
    expect(shelter).toBeGreaterThan(outside * 2);
  });

  it('ordens do jogador levam a pessoa a outra cidade, onde ela passa a viver', () => {
    const sim = makeLiving(306, 1000);
    run(sim, 3);
    const pol = sim.polities[states(sim)[0]];
    const towns = pol.settlements.map((id) => sim.settlements[id]!);
    const from = towns[0];
    const to = towns[towns.length - 1];
    expect(from.id).not.toBe(to.id);
    const p = sim.people;
    const i = from.members.find((j) => (sim.day - p.birthDay[j]) / DAYS_PER_YEAR > 20)!;
    const uid = p.uid[i];
    orderJourney(sim, i, to, to.x + 0.3, to.y);
    expect(p.travelKind[i]).toBe(Trip.ORDER);
    run(sim, 120);
    const j = p.slotOf(uid);
    if (j >= 0) {
      expect(p.travelTo[j]).toBe(0);
      expect(p.settlement[j]).toBe(to.id);
    }
  });

  it('salvar e carregar continua a mesma vida de cada habitante', () => {
    const sim = makeLiving(307, 1000);
    run(sim, 15);
    const { sim: loaded } = loadGame(saveGame(sim, 'viva'));
    expect(loaded.config.living.enabled).toBe(true);
    expect(livingDigest(loaded)).toBe(livingDigest(sim));
    run(sim, 20);
    run(loaded, 20);
    expect(livingDigest(loaded)).toBe(livingDigest(sim));
  });
});
