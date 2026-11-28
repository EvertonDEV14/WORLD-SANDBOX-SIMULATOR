import { describe, expect, it } from 'vitest';
import { drownWorld, meltIce, rehydrate, restoreIce, stampTerrain } from '../src/sim/powers';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Biome } from '../src/world/biomes';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Shaping the planet: ocean worlds, continents, islands, mountains, plains, lakes, peninsulas, ice. */

function landTiles(w: World): number {
  let n = 0;
  for (let i = 0; i < w.w * w.h; i++) if (w.elevation[i] >= 0) n++;
  return n;
}

function oceanSim(seed: number): Simulation {
  const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 }));
  drownWorld(world, seed);
  return new Simulation(world, { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
}

describe('terreno', () => {
  it('um planeta só de oceano, onde o jogador ergue continentes, ilhas, montanhas e penínsulas', () => {
    const sim = oceanSim(1001);
    const w = sim.world;
    expect(landTiles(w)).toBe(0);
    expect(stampTerrain(sim, 'continent', 200, 120, 20, 0.6)).toBe(true);
    const afterContinent = landTiles(w);
    expect(afterContinent).toBeGreaterThan(2000);
    // New land gets a climate and biomes like any other.
    const c = w.idx(200, 120);
    expect(w.cover[c * 4 + 1]).toBeGreaterThan(Biome.LAKE);
    expect(stampTerrain(sim, 'island', 400, 60, 8, 0.5)).toBe(true);
    expect(landTiles(w)).toBeGreaterThan(afterContinent);
    const before = w.elevation[c];
    expect(stampTerrain(sim, 'mountain', 200, 120, 10, 0.8)).toBe(true);
    expect(w.elevation[c]).toBeGreaterThan(before + 500);
    // A plain flattens the land.
    expect(stampTerrain(sim, 'plain', 200, 120, 6, 1)).toBe(true);
    expect(w.elevation[c]).toBeLessThan(before + 500);
    // A peninsula grows from the nearest coast to the click (in the sea).
    let sea = -1;
    for (let x = 200; x < 360; x++) if (w.elevation[w.idx(x, 120)] < 0) { sea = x + 8; break; }
    expect(sea).toBeGreaterThan(0);
    const land0 = landTiles(w);
    expect(stampTerrain(sim, 'peninsula', sea, 120, 4, 0.5)).toBe(true);
    expect(landTiles(w)).toBeGreaterThan(land0);
    expect(w.elevation[w.idx(sea, 120)]).toBeGreaterThanOrEqual(0);
    // A lake: a basin and the spring that fills it.
    expect(stampTerrain(sim, 'lake', 190, 125, 4, 0.8)).toBe(true);
    expect(sim.springs.size).toBeGreaterThan(0);
    rehydrate(sim);
    // Clicking a peninsula far from any coast does nothing.
    expect(stampTerrain(sim, 'peninsula', 450, 200, 3, 0.5)).toBe(false);
  });

  it('a geração aceita mais ou menos ilhas', () => {
    const few = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed: 1002, width: 512, islands: 0 }));
    const many = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed: 1002, width: 512, islands: 3 }));
    expect(landTiles(many)).not.toBe(landTiles(few));
  });

  it('geleiras podem ser reduzidas, removidas e restauradas', () => {
    const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed: 1003, width: 512, temperatureBias: -6 }));
    const sim = new Simulation(world, { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
    const ice = (): number => {
      let n = 0;
      for (let i = 0; i < world.w * world.h; i++) if (world.cover[i * 4 + 1] === Biome.ICE) n++;
      return n;
    };
    const start = ice();
    expect(start).toBeGreaterThan(0);
    meltIce(sim, 1);
    const reduced = ice();
    expect(reduced).toBeLessThan(start);
    meltIce(sim, 2);
    expect(ice()).toBe(0);
    restoreIce(sim);
    expect(ice()).toBeGreaterThan(0);
  });
});
