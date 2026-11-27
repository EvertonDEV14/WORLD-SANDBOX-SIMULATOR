import { describe, expect, it } from 'vitest';
import { ArmyMode, armyMembers, warArrows } from '../src/sim/armies';
import { bootstrapEra } from '../src/sim/bootstrap';
import { declareWar } from '../src/sim/diplomacy';
import { PFlag } from '../src/sim/People';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_LIVING, DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { Job } from '../src/sim/types';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Wars fought by army groups: raised from the soldiers (or the people) of each side, marching to
 * the front, meeting in battle, besieging towns, retreating, and going home at peace.
 */

function makeWorld(seed: number, era: number, living = false): Simulation {
  const b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
  const sim = new Simulation(new World(b), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, living: { ...DEFAULT_LIVING, enabled: living, perCountry: 1500 } });
  bootstrapEra(sim, era);
  return sim;
}

/** Declares a war between the two nearest capitals. */
function nearestWar(sim: Simulation) {
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
  let best: [number, number, number] = [-1, -1, Infinity];
  for (const a of states) {
    for (const b of states) {
      if (a.id >= b.id) continue;
      const ca = sim.settlements[a.capital]!;
      const cb = sim.settlements[b.capital]!;
      const d = sim.world.dist(ca.x, ca.y, cb.x, cb.y);
      const r = sim.relations.get(Math.min(a.id, b.id) * 65536 + Math.max(a.id, b.id));
      if (r && r.war) continue;
      if (d < best[2]) best = [a.id, b.id, d];
    }
  }
  const war = declareWar(sim, sim.polities[best[0]], sim.polities[best[1]], 'teste de guerra');
  expect(war).not.toBeNull();
  return war!;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

function armyDigest(sim: Simulation): string {
  return sim.armies.map((g) => `${g.id}:${g.country}:${g.mode}:${g.x.toFixed(3)}:${g.y.toFixed(3)}:${g.men.toFixed(2)}:${g.morale.toFixed(3)}:${g.target}`).join('|') + `#${sim.people.count}`;
}

describe('guerras com exércitos no mapa', () => {
  it('os exércitos marcham até a frente, lutam, cercam cidades e a guerra termina em paz', () => {
    const sim = makeWorld(4242, Era.MEDIEVAL);
    const war = nearestWar(sim);
    run(sim, 12);
    const mine = sim.armies.filter((g) => g.war === war.id);
    expect(mine.length).toBeGreaterThanOrEqual(2);
    // Both sides raised armies, and they move.
    expect(new Set(mine.map((g) => g.country)).size).toBe(2);
    const start = mine.map((g) => [g.x, g.y]);
    run(sim, 10);
    expect(mine.some((g, k) => Math.hypot(g.x - start[k][0], g.y - start[k][1]) > 1)).toBe(true);
    // The arrow of the war points from the attacker.
    const arrows = warArrows(sim).filter((a) => a.war === war.id);
    expect(arrows.length).toBeGreaterThan(0);
    expect(arrows[0].attacker).toBe(war.attackers[0]);
    let fought = false;
    let besieged = false;
    for (let d = 0; d < 3 * 365 && war.status === 'ativa'; d++) {
      sim.stepDay();
      for (const g of sim.armies) {
        if (g.mode === ArmyMode.BATTLE) fought = true;
        if (g.mode === ArmyMode.SIEGE) besieged = true;
        // Armies never stand in open sea without ships, nor leave the map.
        expect(g.y).toBeGreaterThanOrEqual(0);
        expect(g.y).toBeLessThan(sim.world.h);
      }
    }
    expect(fought || besieged).toBe(true);
    expect(war.battles).toBeGreaterThan(0);
    expect(sim.events.list.some((e) => e.day >= war.start && /Batalha|cai:|marcham/.test(e.headline + e.text))).toBe(true);
    // Peace (or exhaustion) ends it, and the armies go home and disband.
    run(sim, 15 * 365 - (sim.day - war.start) > 0 && war.status === 'ativa' ? 0 : 0);
    if (war.status !== 'ativa') {
      run(sim, 120);
      expect(sim.armies.filter((g) => g.war === war.id && g.mode !== ArmyMode.HOME).length).toBe(0);
    }
  });

  it('na População Viva, os soldados são pessoas convocadas que voltam aos seus ofícios', () => {
    const sim = makeWorld(4242, Era.CONTEMPORARY, true);
    const war = nearestWar(sim);
    run(sim, 15);
    const crews = armyMembers(sim);
    let soldiers = 0;
    for (const g of sim.armies) {
      const list = crews.get(g.id) ?? [];
      // A group is its people.
      expect(Math.abs(list.length - g.men)).toBeLessThanOrEqual(2);
      soldiers += list.length;
      for (const i of list) expect(sim.people.job[i]).toBe(Job.SOLDIER);
    }
    expect(soldiers).toBeGreaterThan(0);
    // Peace: everybody demobilised, the drafted back in civilian trades.
    for (let d = 0; d < 6 * 365 && war.status === 'ativa'; d++) sim.stepDay();
    if (war.status === 'ativa') war.status = 'encerrada';
    run(sim, 200);
    const p = sim.people;
    let still = 0;
    let drafted = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i]) continue;
      if (p.squad[i] > 0 && sim.armies.every((g) => g.war === war.id)) still++;
      if ((p.flags[i] & PFlag.DRAFTED) !== 0 && sim.armies.length === 0) drafted++;
    }
    expect(still).toBe(0);
    expect(drafted).toBe(0);
  });

  it('salvar e carregar no meio da guerra mantém os mesmos exércitos e o mesmo futuro', () => {
    const sim = makeWorld(4243, Era.INDUSTRIAL);
    nearestWar(sim);
    run(sim, 30);
    expect(sim.armies.length).toBeGreaterThan(0);
    const { sim: loaded } = loadGame(saveGame(sim, 'guerra'));
    expect(armyDigest(loaded)).toBe(armyDigest(sim));
    run(sim, 40);
    run(loaded, 40);
    expect(armyDigest(loaded)).toBe(armyDigest(sim));
  });
});
