import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { RANKINGS, ranking } from '../src/sim/rankings';
import { cityCap } from '../src/sim/rules';
import { batchPoints, spawnHuman } from '../src/sim/sandbox';
import { Landmark } from '../src/sim/Settlement';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era, Tech } from '../src/sim/tech';
import { urbanTilesFor } from '../src/sim/urban';
import { DEFAULT_WORLD_PARAMS, District, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Integration checks of the expansion (cities, minerals, electricity, crowds of new people,
 * bridges, voyages and rankings), each through the real simulation.
 */

const worlds = new Map<number, ReturnType<typeof generateWorld>>();
function makeWorld(seed: number, era: number, empty = false): Simulation {
  let b = worlds.get(seed);
  if (!b) {
    b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
    worlds.set(seed, b);
  }
  const copy = { ...b, elevation: b.elevation.slice(), climate: b.climate.slice(), cover: b.cover.slice(), landuse: b.landuse.slice(), owner: b.owner.slice(), deposit: b.deposit.slice(), fertility: b.fertility.slice(), river: b.river.slice() };
  const sim = new Simulation(new World(copy as typeof b), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  if (!empty) bootstrapEra(sim, era);
  return sim;
}

function run(sim: Simulation, years: number): void {
  for (let d = 0; d < years * DAYS_PER_YEAR; d++) sim.stepDay();
}

describe('cidades', () => {
  it('crescem de forma orgânica de 1 mil a 100 mil habitantes, sem passar do limite', () => {
    // The built-up area grows with the population (and never jumps to a square block).
    let prev = 0;
    for (const pop of [1000, 5000, 10000, 30000, 100000]) {
      const tiles = urbanTilesFor(pop, 10, 0.5);
      expect(tiles).toBeGreaterThanOrEqual(prev);
      prev = tiles;
    }
    expect(urbanTilesFor(100000, 10, 0.5)).toBeGreaterThan(urbanTilesFor(10000, 10, 0.5) * 3);
    const sim = makeWorld(81, Era.CONTEMPORARY);
    // Historical starts have no limit (their metropolises already exist); the sandbox default is 100 mil.
    sim.config.rules.maxCityPop = 100000;
    const cap = cityCap(sim.config.rules);
    expect(cap).toBe(100000);
    const start = new Map<number, number>();
    for (const s of sim.settlements) if (s && s.alive) start.set(s.id, s.population());
    run(sim, 3);
    const world = sim.world;
    let checked = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      // Cities under the limit stay under it; those already above it do not keep growing.
      expect(s.population()).toBeLessThanOrEqual(Math.max(cap, start.get(s.id) ?? 0) * 1.05);
      if (s.urbanTiles < 12) continue;
      // Organic shape: the tiles of the city do not fill their bounding box like a square block.
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      let n = 0;
      const r = Math.ceil(Math.sqrt(s.urbanTiles) + 4);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = Math.round(s.x) + dx;
          const y = Math.round(s.y) + dy;
          if (y < 0 || y >= world.h) continue;
          const i = y * world.w + ((x % world.w) + world.w) % world.w;
          if (world.owner[i] !== s.id || world.urban[i * 4] === District.NONE) continue;
          n++;
          x0 = Math.min(x0, dx);
          x1 = Math.max(x1, dx);
          y0 = Math.min(y0, dy);
          y1 = Math.max(y1, dy);
        }
      }
      if (n < 12) continue;
      const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1));
      expect(fill).toBeLessThan(0.97);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('100 humanos criados de uma vez ficam espalhados em terra firme, sem sobreposição', () => {
    const sim = makeWorld(83, Era.PALEOLITHIC, true);
    const w = sim.world;
    // A point on dry land away from the coast.
    let at: [number, number] | null = null;
    for (let y = Math.floor(w.h * 0.3); y < w.h * 0.7 && !at; y++) {
      for (let x = 0; x < w.w && !at; x++) {
        let ok = true;
        for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -2; dx <= 2; dx++) if (!w.landAt(x + 0.5 + dx, y + 0.5 + dy)) ok = false;
        if (ok) at = [x + 0.5, y + 0.5];
      }
    }
    expect(at).toBeTruthy();
    const [x, y] = at as [number, number];
    const pts = batchPoints(w, x, y, 100);
    expect(pts.length).toBe(100);
    for (let a = 0; a < pts.length; a++) {
      expect(Math.hypot(pts[a][0] - x, pts[a][1] - y)).toBeLessThan(1.2);
      for (let b = a + 1; b < pts.length; b++) expect(Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1])).toBeGreaterThan(0.02);
    }
    let made = 0;
    for (const [px, py] of pts) if (spawnHuman(sim, px, py) !== -1) made++;
    expect(made).toBe(100);
    expect(sim.people.count + sim.totalPopulation() * 0).toBeGreaterThanOrEqual(1);
    expect(Math.round(sim.totalPopulation())).toBeGreaterThanOrEqual(100);
  });
});

describe('minerais, eletricidade, pontes e viagens', () => {
  it('as cidades mineram depósitos do solo, com no máximo um centro de mineração', () => {
    const sim = makeWorld(85, Era.INDUSTRIAL);
    run(sim, 2);
    let mines = 0;
    let onDeposit = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      expect(s.landmarks[Landmark.MINING_CENTER]).toBeLessThanOrEqual(1);
      for (const m of s.mines) {
        mines++;
        if (sim.world.deposit[m.t * 2] === m.dep) onDeposit++;
      }
    }
    expect(mines).toBeGreaterThan(0);
    expect(onDeposit).toBe(mines);
    expect(sim.polities.some((p) => p.alive && p.eco.mining > 0)).toBe(true);
  });

  it('a eletricidade chega aos poucos às cidades e as usinas aparecem', () => {
    const sim = makeWorld(87, Era.INDUSTRIAL);
    // A country discovers electricity: the grid spreads over years, not at once.
    const pol = sim.polities.filter((p) => p.alive && p.stage >= 3).sort((a, b) => b.eco.gdp - a.eco.gdp)[0];
    for (const id of pol.settlements) {
      const s = sim.settlements[id];
      if (s) s.tech[Tech.ELECTRICITY] = 1;
    }
    const avg = (): number => {
      let s = 0;
      let n = 0;
      for (const x of sim.settlements) if (x && x.alive && x.polity === pol.id && x.population() > 5000) {
        s += x.power;
        n++;
      }
      return n > 0 ? s / n : 0;
    };
    const before = avg();
    run(sim, 1);
    const oneYear = avg();
    run(sim, 9);
    const after = avg();
    expect(oneYear).toBeLessThan(0.6);
    expect(after).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(oneYear);
    expect(after).toBeLessThan(1.0001);
    expect(sim.settlements.some((s) => s && s.alive && s.landmarks[Landmark.POWER_PLANT] > 0)).toBe(true);
  });

  it('estradas atravessam rios e lagos por pontes e os povos navegam até outras ilhas', () => {
    const sim = makeWorld(85, Era.CONTEMPORARY);
    run(sim, 3);
    expect(sim.roadEdges.some((e) => e.bridges > 0)).toBe(true);
    // Voyages are rare events (a few per decade where free coasts remain): wait for the first.
    for (let y = 0; y < 8 && !sim.voyages.some((v) => v.ok); y++) run(sim, 1);
    expect(sim.voyages.length).toBeGreaterThan(0);
    expect(sim.voyages.some((v) => v.ok)).toBe(true);
    expect(sim.polities.some((p) => p.alive && p.knownLands.length > 1)).toBe(true);
  });
});

describe('rankings de humanos', () => {
  it('ordenam pessoas reais por riqueza, força, poder e mais, e mudam com o tempo', () => {
    const sim = makeWorld(89, Era.CONTEMPORARY);
    run(sim, 1);
    const firstRich = ranking(sim, 'ricos', 5).map((r) => r.uid);
    for (const def of RANKINGS) {
      const rows = ranking(sim, def.id, 20);
      if (def.id === 'exploradores' || def.id === 'guerreiros') continue;
      expect(rows.length).toBeGreaterThan(0);
      for (let k = 1; k < rows.length; k++) expect(rows[k - 1].score).toBeGreaterThanOrEqual(rows[k].score);
      for (const r of rows) {
        expect(sim.people.slotOf(r.uid)).toBe(r.slot);
        expect(r.text.length).toBeGreaterThan(0);
      }
    }
    const leaders = ranking(sim, 'lideres', 50);
    for (const r of leaders) expect(sim.polities.some((p) => p.alive && p.ruler === r.uid)).toBe(true);
    const ages = ranking(sim, 'velhos', 3);
    expect((sim.day - sim.people.birthDay[ages[0].slot]) / DAYS_PER_YEAR).toBeGreaterThan(60);
    run(sim, 3);
    const later = ranking(sim, 'ricos', 5).map((r) => r.uid);
    expect(later.join(',')).not.toBe(firstRich.join(','));
  });
});
