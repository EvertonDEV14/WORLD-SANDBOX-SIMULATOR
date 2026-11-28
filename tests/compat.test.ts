import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { CALENDAR } from '../src/sim/Clock';
import { loadGame, pack, saveGame, unpack } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { Landmark } from '../src/sim/Settlement';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Worlds saved by version 1.2 open in 1.3: the new systems start safely and the world goes on. */

describe('compatibilidade com mundos salvos antes da atualização', () => {
  it('um salvamento sem os sistemas novos abre, inicia clima, usinas, mídia e espaço e continua', () => {
    const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed: 1301, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
    bootstrapEra(sim, Era.CONTEMPORARY);
    for (let d = 0; d < 60; d++) sim.stepDay();
    // Make it look like a 1.2 save: none of the new state, an old configuration.
    const state = unpack(saveGame(sim, 'antigo')) as { sim: Record<string, unknown>; meta: unknown; world: unknown };
    for (const k of ['armies', 'nextArmyId', 'meteo', 'plants', 'nextPlantId', 'radiation', 'media', 'space', 'yearOffset', 'namesUsed']) delete state.sim[k];
    const config = state.sim.config as Record<string, unknown>;
    delete config.living;
    delete config.weather;
    delete config.names;
    for (const p of state.sim.polities as Record<string, unknown>[]) delete p.armiesRaised;
    for (const w of state.sim.wars as Record<string, unknown>[]) {
      delete w.lossA;
      delete w.lossD;
    }
    const old = pack(state);
    const { sim: loaded } = loadGame(old);
    expect(loaded.config.living.enabled).toBe(false);
    expect(loaded.config.weather.storms).toBe(true);
    expect(loaded.config.names.mode).toBe('auto');
    expect(loaded.armies.length).toBe(0);
    expect(loaded.yearOffset).toBe(0);
    expect(CALENDAR.offset).toBe(0);
    // Plants counted in the towns become real plants.
    const counted = loaded.settlements.reduce((a, s) => a + (s && s.alive ? s.landmarks[Landmark.POWER_PLANT] : 0), 0);
    expect(loaded.plants.length).toBeGreaterThanOrEqual(Math.min(1, counted));
    const pop = loaded.people.count;
    for (let d = 0; d < 120; d++) loaded.stepDay();
    expect(loaded.people.count).toBeGreaterThan(pop * 0.8);
    expect(loaded.meteo.cells.length).toBeGreaterThan(0);
  });
});
