import { describe, expect, it } from 'vitest';
import { hash32 } from '../src/core/rng';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { isDemocracy } from '../src/sim/country';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { Death } from '../src/sim/types';
import { buildPixelAtlas } from '../src/render/pixelart';
import { DEFAULT_WORLD_PARAMS, District, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

const worlds = new Map<number, ReturnType<typeof generateWorld>>();
function makeModern(seed: number, era: number = Era.MODERN, rules: Partial<typeof DEFAULT_SIM_CONFIG.rules> = {}): Simulation {
  let b = worlds.get(seed);
  if (!b) {
    b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
    worlds.set(seed, b);
  }
  // Each simulation gets its own copy of the planet.
  const copy = { ...b, elevation: b.elevation.slice(), climate: b.climate.slice(), cover: b.cover.slice(), landuse: b.landuse.slice(), owner: b.owner.slice(), deposit: b.deposit.slice(), fertility: b.fertility.slice(), river: b.river.slice() };
  const sim = new Simulation(new World(copy as typeof b), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules, ...rules } });
  bootstrapEra(sim, era);
  return sim;
}

function run(sim: Simulation, years: number): void {
  for (let d = 0; d < years * DAYS_PER_YEAR; d++) sim.stepDay();
}

function digest(sim: Simulation): number {
  let h = hash32(sim.day);
  for (const s of sim.settlements) if (s && s.alive) h = hash32(h ^ s.id ^ Math.round(s.population()) ^ Math.round(s.totalFood()));
  for (const p of sim.polities) if (p.alive) h = hash32(h ^ Math.round(p.eco.gdp / 1e5) ^ p.ruler ^ p.gov);
  for (const c of sim.companies) h = hash32(h ^ Math.round(c.revenue / 1e3) ^ (c.alive ? 1 : 0));
  h = hash32(h ^ sim.animals.count ^ sim.wars.length ^ sim.roadEdges.length);
  return h >>> 0;
}

describe('mundo moderno', () => {
  it('nasce com países, cidades, governos, economia, estradas e empresas', () => {
    const sim = makeModern(31);
    const countries = sim.polities.filter((p) => p.alive && p.stage >= 3);
    expect(countries.length).toBeGreaterThanOrEqual(5);
    for (const p of countries) {
      expect(p.currency).not.toBeNull();
      expect(p.eco.gdp).toBeGreaterThan(0);
      expect(sim.people.slotOf(p.ruler)).toBeGreaterThanOrEqual(0);
    }
    expect(countries.some((p) => isDemocracy(p.gov))).toBe(true);
    expect(sim.roadEdges.length).toBeGreaterThan(10);
    expect(sim.companies.filter((c) => c.alive).length).toBeGreaterThan(10);
    expect(sim.animals.count).toBeGreaterThan(100);
    // Towns are laid out on dry land only.
    const w = sim.world;
    let urban = 0;
    for (let i = 0; i < w.n; i++) {
      if (w.urban[i * 4] === District.NONE) continue;
      urban++;
      expect(w.elevation[i]).toBeGreaterThanOrEqual(0);
      expect(w.cover[i * 4 + 2]).toBeLessThanOrEqual(127);
    }
    expect(urban).toBeGreaterThan(50);
  });

  it('a economia moderna é estável: comida suficiente, pleno emprego razoável, renda alta', () => {
    const sim = makeModern(31);
    run(sim, 4);
    let food = 0;
    let need = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      food += s.econ.foodOut;
      need += s.econ.need;
    }
    expect(food / need).toBeGreaterThan(0.9);
    const countries = sim.polities.filter((p) => p.alive && p.stage >= 3);
    const avgUnemployment = countries.reduce((a, p) => a + p.eco.unemployment, 0) / countries.length;
    expect(avgUnemployment).toBeLessThan(0.2);
    expect(Math.max(...countries.map((p) => p.eco.gdpPc))).toBeGreaterThan(8000);
    expect(Math.max(...countries.map((p) => p.eco.lifeExp))).toBeGreaterThan(62);
    // Hunger is not what kills people in a modern world.
    const total = sim.deathsByCause.reduce((a, b) => a + b, 0);
    expect(sim.deathsByCause[Death.STARVATION] / Math.max(1, total)).toBeLessThan(0.1);
    // Elections are held and reported with results.
    expect(sim.events.list.some((e) => e.kind === 'election' && e.data)).toBe(true);
  });

  it('as regras do mundo valem de verdade', () => {
    const sim = makeModern(33, Era.MODERN, { wars: false, famine: false, economicCrises: false });
    run(sim, 3);
    expect(sim.wars.length).toBe(0);
    expect(sim.deathsByCause[Death.STARVATION]).toBe(0);
    expect(sim.polities.every((p) => p.eco.crisis === 0)).toBe(true);
  });

  it('salvar e carregar um mundo moderno continua a mesma história', () => {
    const sim = makeModern(35, Era.CONTEMPORARY);
    run(sim, 1);
    const { sim: loaded } = loadGame(saveGame(sim, 'moderno'));
    expect(digest(loaded)).toBe(digest(sim));
    run(sim, 2);
    run(loaded, 2);
    expect(digest(loaded)).toBe(digest(sim));
  });

  it('começa também em eras antigas', () => {
    const sim = makeModern(37, Era.MEDIEVAL);
    run(sim, 2);
    const countries = sim.polities.filter((p) => p.alive && p.stage >= 3);
    expect(countries.length).toBeGreaterThanOrEqual(4);
    expect(sim.companies.filter((c) => c.alive).length).toBe(0); // no joint-stock companies yet
    expect(sim.totalPopulation()).toBeGreaterThan(100000);
  });

  it('a arte em pixels tem sprites para todas as pessoas, animais e veículos', () => {
    const a = buildPixelAtlas();
    for (const name of ['body:1:9:0', 'body:2:5:2', 'body:0:11:1', 'body:3:15:0', 'hair:1:4', 'animal:0:0', 'animal:19:1', 'car', 'truck', 'bus', 'jet', 'cargo', 'loco', 'hsr_head']) {
      const r = a.rects.get(name);
      expect(r, name).toBeDefined();
      let opaque = 0;
      for (let y = r!.y; y < r!.y + r!.h; y++) for (let x = r!.x; x < r!.x + r!.w; x++) if (a.material[(y * 512 + x) * 4 + 3] > 0) opaque++;
      expect(opaque, name).toBeGreaterThan(8);
    }
  });
});
