import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { earthquake } from '../src/sim/disasters';
import { PK, PS, countryEnergy, nuclearAccident, nuclearPaused, outputOf, radiationAt } from '../src/sim/energy';
import { nationalPower } from '../src/sim/power';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Power plants as places: kinds, capacity and output, the grid they feed, wear and repairs,
 * earthquakes, and the rare nuclear accident with its exclusion zone and its long aftermath.
 */

function makeWorld(seed: number, era = Era.MODERN): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, era);
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

describe('usinas e energia', () => {
  it('as cidades têm usinas reais que alimentam a rede elétrica', () => {
    const sim = makeWorld(601);
    expect(sim.plants.length).toBeGreaterThan(10);
    expect(sim.plants.some((p) => p.kind === PK.NUCLEAR)).toBe(true);
    for (const p of sim.plants) {
      expect(p.capacity).toBeGreaterThan(0);
      expect(p.staff).toBeGreaterThan(0);
      expect(sim.settlements[p.town]).toBeTruthy();
    }
    const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
    for (const p of states) {
      const e = countryEnergy(sim, p.id);
      if (e.plants === 0) continue;
      expect(e.total).toBeGreaterThan(0);
      expect(nationalPower(sim, p.id)).toBeGreaterThan(0.3);
    }
    run(sim, 365);
    // Reactors stop to refuel, then come back; the grid keeps the lights on.
    expect(sim.plants.some((p) => p.kind === PK.NUCLEAR && p.fuel > 0)).toBe(true);
    for (const p of states) if (countryEnergy(sim, p.id).plants > 0) expect(nationalPower(sim, p.id)).toBeGreaterThan(0.3);
  });

  it('um terremoto forte danifica as usinas próximas', () => {
    const sim = makeWorld(602);
    const p = sim.plants.find((x) => x.status === PS.RUNNING)!;
    const before = p.condition;
    earthquake(sim, p.x, p.y, 8.4, true);
    expect(p.condition).toBeLessThan(before);
  });

  it('acidente nuclear: zona de exclusão, evacuação, mortos, solo contaminado, crise e pausa nuclear', () => {
    const sim = makeWorld(603);
    const p = sim.plants.find((x) => x.kind === PK.NUCLEAR)!;
    const town = sim.settlements[p.town]!;
    const pop = town.population();
    p.safety = 0.2;
    const i = sim.world.idx(Math.floor(p.x), Math.floor(p.y));
    const fertility = sim.world.fertility[i];
    const zone = nuclearAccident(sim, p, 'teste');
    expect(zone.level).toBe(7);
    expect(p.status).toBe(PS.DESTROYED);
    expect(outputOf(p)).toBe(0);
    expect(radiationAt(sim, town.x, town.y)).toBeGreaterThan(0.5);
    // People flee danger they feel (Living Population) and the crowd is evacuated.
    expect(sim.hazards.at(town.x, town.y)).toBeGreaterThan(0.5);
    expect(town.population()).toBeLessThan(pop * 0.5);
    expect(zone.evacuated).toBeGreaterThan(0);
    expect(zone.dead).toBeGreaterThan(0);
    expect(sim.world.fertility[i]).toBeLessThan(fertility);
    expect(sim.polities[p.country].eco.crisis).toBeGreaterThan(0);
    expect(nuclearPaused(sim, p.country)).toBe(true);
    expect(sim.events.list.some((e) => /Acidente nuclear de nível 7/.test(e.text))).toBe(true);
    // Decades later the zone is still there, weaker.
    const now = radiationAt(sim, zone.x, zone.y);
    run(sim, 2 * 365);
    expect(sim.radiation.length).toBeGreaterThan(0);
    expect(radiationAt(sim, zone.x, zone.y)).toBeLessThan(now);
    // No new reactors in that country for a generation.
    expect(sim.plants.filter((x) => x.country === p.country && x.kind === PK.NUCLEAR && x.built > zone.day).length).toBe(0);
  });

  it('salvar e carregar mantém usinas e zonas de radiação', () => {
    const sim = makeWorld(604);
    const p = sim.plants.find((x) => x.kind === PK.NUCLEAR)!;
    p.safety = 0.3;
    nuclearAccident(sim, p, 'teste');
    run(sim, 20);
    const { sim: loaded } = loadGame(saveGame(sim, 'energia'));
    const digest = (x: Simulation): string => x.plants.map((q) => `${q.id}:${q.kind}:${q.status}:${q.condition.toFixed(4)}:${q.capacity}`).join('|') + `#${x.radiation.length}`;
    expect(digest(loaded)).toBe(digest(sim));
    run(sim, 60);
    run(loaded, 60);
    expect(digest(loaded)).toBe(digest(sim));
  });
});
