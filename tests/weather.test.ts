import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { Sky, forecast, spawnSystem, spawnTornado, tornadoDanger } from '../src/sim/meteo';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Dynamic weather: systems born from the climate and carried by the winds, lightning, tornadoes
 * that cut through towns, forecasts made from the systems on the map, the player's switches.
 */

function makeWorld(seed: number): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, Era.CONTEMPORARY);
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

describe('tempo dinâmico', () => {
  it('sistemas nascem do clima e seguem os ventos de cada latitude', () => {
    const sim = makeWorld(501);
    const seen = new Set<number>();
    let eastward = 0;
    let midLat = 0;
    let strikes = 0;
    for (let d = 0; d < 200; d++) {
      sim.stepDay();
      strikes += sim.meteo.strikes.length / 3;
      for (const c of sim.meteo.cells) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const lat = Math.abs(sim.world.latitude(c.y));
        if (lat > 32 && lat < 58 && c.kind !== Sky.CYCLONE) {
          midLat++;
          if (c.vx > 0) eastward++;
        }
      }
    }
    // About one system every two days on this small planet (512 × 256 km).
    expect(seen.size).toBeGreaterThan(60);
    // The westerlies carry the systems of the middle latitudes eastward.
    expect(eastward / Math.max(1, midLat)).toBeGreaterThan(0.75);
    expect(strikes).toBeGreaterThan(20);
  });

  it('um tornado corta a cidade: destruição, mortos, desabrigados e notícia', () => {
    const sim = makeWorld(502);
    const s = sim.settlements.filter((x) => x && x.alive && x.urbanTiles > 2).sort((a, b) => b!.population() - a!.population())[0]!;
    const pop = s.population();
    const t = spawnTornado(sim, null, s.x - 3, s.y, 4);
    t.vx = 8;
    t.vy = 0;
    expect(tornadoDanger(sim, s.x - 2, s.y)).toBeGreaterThan(0.5);
    run(sim, 3);
    expect(t.towns).toContain(s.id);
    expect(t.homeless).toBeGreaterThan(0);
    expect(s.damage).toBeGreaterThan(0.05);
    expect(s.population()).toBeLessThan(pop);
    expect(sim.events.list.some((e) => /Tornado F\d atinge/.test(e.text))).toBe(true);
    // Its track stays drawn on the land for a while.
    expect(t.track.length).toBeGreaterThan(4);
  });

  it('a previsão vê a tempestade que se aproxima', () => {
    const sim = makeWorld(503);
    const s = sim.settlements.find((x) => x && x.alive && x.population() > 1000)!;
    sim.meteo.cells.length = 0;
    // A strong storm a day upwind, heading straight for the town.
    const c = spawnSystem(sim, Sky.STORM, s.x - 6, s.y, 0.95);
    c.vx = 6;
    c.vy = 0;
    c.radius = 5;
    c.born = sim.day - 2;
    c.dies = sim.day + 4;
    const f = forecast(sim, s.x, s.y, 14, 3);
    expect(f.days[1].storm).toBeGreaterThan(0.3);
    expect(f.days[1].storm).toBeGreaterThan(f.days[0].storm);
  });

  it('as chaves do jogador desligam tornados, raios e eventos extremos', () => {
    const sim = makeWorld(504);
    sim.config.weather.tornadoes = false;
    sim.config.weather.lightning = false;
    sim.config.weather.frequency = 3;
    let strikes = 0;
    for (let d = 0; d < 120; d++) {
      sim.stepDay();
      strikes += sim.meteo.strikes.length;
    }
    expect(sim.meteo.tornadoes.length).toBe(0);
    expect(strikes).toBe(0);
    sim.config.weather.storms = false;
    sim.config.weather.rain = false;
    sim.config.weather.snow = false;
    sim.meteo.cells.length = 0;
    run(sim, 30);
    expect(sim.meteo.cells.length).toBe(0);
  });

  it('salvar e carregar mantém os sistemas e o mesmo tempo depois', () => {
    const sim = makeWorld(505);
    run(sim, 40);
    expect(sim.meteo.cells.length).toBeGreaterThan(0);
    const { sim: loaded } = loadGame(saveGame(sim, 'tempo'));
    const digest = (x: Simulation): string => x.meteo.cells.map((c) => `${c.id}:${c.kind}:${c.x.toFixed(3)}:${c.y.toFixed(3)}:${c.intensity.toFixed(4)}`).join('|') + `#${x.meteo.tornadoes.length}`;
    expect(digest(loaded)).toBe(digest(sim));
    run(sim, 25);
    run(loaded, 25);
    expect(digest(loaded)).toBe(digest(sim));
  });
});
