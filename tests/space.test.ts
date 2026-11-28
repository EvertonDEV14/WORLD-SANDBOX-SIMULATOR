import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { MISSIONS, MT, MissionStatus } from '../src/sim/space';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** The space race: agencies, the ladder of missions, failures, firsts and their rewards. */

function makeWorld(seed: number): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, Era.MODERN);
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

describe('corrida espacial', () => {
  it('agências sobem a escada de missões: satélites, Lua, voos tripulados; com falhas, marcos e prestígio', () => {
    const sim = makeWorld(801);
    run(sim, 20 * 365);
    const progs = Object.values(sim.space.programs);
    expect(progs.length).toBeGreaterThan(0);
    // The first satellite comes before everything else.
    const first = sim.space.firsts[String(MT.SAT_FIRST)];
    expect(first).toBeTruthy();
    for (const [t, f] of Object.entries(sim.space.firsts)) {
      expect(f.day).toBeGreaterThanOrEqual(first.day);
      // Every achievement had its prerequisites achieved first by that country.
      const prog = sim.space.programs[String(f.country)];
      for (const need of MISSIONS[Number(t)].needs) expect(prog.achieved).toContain(need);
    }
    // At least the first satellite and one more step (how fast depends on the world's economies).
    expect(Object.keys(sim.space.firsts).length).toBeGreaterThanOrEqual(2);
    const m = sim.space.missions;
    expect(m.some((x) => x.status === MissionStatus.SUCCESS || x.status === MissionStatus.OPERATING)).toBe(true);
    for (const x of m) {
      expect(x.name.length).toBeGreaterThan(2);
      expect(x.objective.length).toBeGreaterThan(5);
      expect(x.cost).toBeGreaterThan(0);
      if (x.status === MissionStatus.SUCCESS || x.status === MissionStatus.FAILURE) expect(x.result.length).toBeGreaterThan(3);
    }
    // Firsts bring prestige and science; news follows.
    const leader = sim.space.programs[String(first.country)];
    expect(leader.prestige).toBeGreaterThan(0);
    expect(leader.science).toBeGreaterThan(0);
    expect(sim.events.list.some((e) => e.category === 'espaco' && /faz história/.test(e.headline))).toBe(true);
    // No crewed mission goes beyond Mars.
    expect(MISSIONS.filter((d) => d.crew > 0).every((d) => !/Júpiter|Saturno|Vênus/.test(d.objective))).toBe(true);
  });

  it('salvar e carregar mantém o programa espacial e o mesmo futuro', () => {
    const sim = makeWorld(802);
    run(sim, 8 * 365);
    const { sim: loaded } = loadGame(saveGame(sim, 'espaco'));
    const digest = (x: Simulation): string => x.space.missions.map((q) => `${q.id}:${q.type}:${q.status}:${q.launch}`).join('|') + `#${Object.keys(x.space.programs).length}`;
    expect(digest(loaded)).toBe(digest(sim));
    run(sim, 400);
    run(loaded, 400);
    expect(digest(loaded)).toBe(digest(sim));
  });
});
