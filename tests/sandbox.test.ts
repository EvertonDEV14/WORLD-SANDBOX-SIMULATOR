import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { meteor } from '../src/sim/disasters';
import { erasePerson, eraseSettlement, isNation, makeRuler, removeFromOffice, spawnHuman } from '../src/sim/sandbox';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { T, deathFactor, fertilityFactor, hasTrait, rulerApproval, rulerWarFactor, setTrait, workFactor } from '../src/sim/traits';
import { Building } from '../src/sim/types';
import { DEFAULT_WORLD_PARAMS, District, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

const planets = new Map<number, ReturnType<typeof generateWorld>>();
function planet(seed: number): World {
  let b = planets.get(seed);
  if (!b) {
    b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
    planets.set(seed, b);
  }
  const copy = { ...b, elevation: b.elevation.slice(), climate: b.climate.slice(), cover: b.cover.slice(), landuse: b.landuse.slice(), owner: b.owner.slice(), deposit: b.deposit.slice(), fertility: b.fertility.slice(), river: b.river.slice() };
  return new World(copy as typeof b);
}

function emptyWorld(seed = 777): Simulation {
  return new Simulation(planet(seed), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, pace: 12 });
}

function modernWorld(seed = 4242): Simulation {
  const sim = new Simulation(planet(seed), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, Era.MODERN);
  return sim;
}

function run(sim: Simulation, years: number): void {
  for (let d = 0; d < years * DAYS_PER_YEAR; d++) sim.stepDay();
}

/** Fertile, temperate land by a river (tile centre), away from `avoid`. */
function goodSpot(sim: Simulation, avoid?: { x: number; y: number }): { x: number; y: number } {
  const w = sim.world;
  let best = { x: 0, y: 0, q: -Infinity };
  for (let y = Math.floor(w.h * 0.15); y < w.h * 0.85; y++) {
    for (let x = 0; x < w.w; x++) {
      const i = y * w.w + x;
      if (w.isWater(i) || !w.landAt(x + 0.5, y + 0.5)) continue;
      if (avoid && w.dist(x, y, avoid.x, avoid.y) < 80) continue;
      const q = w.fertility[i] / 255 + (w.hasRiver(i) ? 0.6 : 0) - Math.abs(w.tempMean(i) - 17) / 20;
      if (q > best.q) best = { x, y, q };
    }
  }
  return { x: best.x + 0.5, y: best.y + 0.5 };
}

function deepSea(sim: Simulation): { x: number; y: number } {
  const w = sim.world;
  for (let i = 0; i < w.n; i++) if (w.elevation[i] < -2000) return { x: (i % w.w) + 0.5, y: Math.floor(i / w.w) + 0.5 };
  throw new Error('no ocean');
}

describe('sandbox: do primeiro humano às nações', () => {
  it('o mundo começa vazio, sem países', () => {
    const sim = emptyWorld();
    expect(sim.aliveSettlements()).toBe(0);
    expect(sim.people.count).toBe(0);
    expect(sim.polities.filter((p) => p.alive).length).toBe(0);
  });

  it('cria um humano por clique: perto se juntam, longe fundam outro povo, na água ninguém nasce', () => {
    const sim = emptyWorld();
    const c = goodSpot(sim);
    const a = spawnHuman(sim, c.x, c.y);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(sim.people.count).toBe(1);
    const b = spawnHuman(sim, c.x + 0.3, c.y + 0.2);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(sim.people.count).toBe(2);
    expect(sim.aliveSettlements()).toBe(1);
    expect(sim.people.settlement[a]).toBe(sim.people.settlement[b]);
    // Families can form: the second person balances the sexes.
    expect(sim.people.sex[a]).not.toBe(sim.people.sex[b]);
    // The community stands where the player clicked, on dry ground as drawn.
    const home = sim.settlements[sim.people.settlement[a]]!;
    expect(sim.world.landAt(home.x, home.y)).toBe(true);
    // Nobody is born in the open sea.
    const sea = deepSea(sim);
    expect(spawnHuman(sim, sea.x, sea.y)).toBe(-1);
    expect(sim.people.count).toBe(2);
    // Far away, a person founds a new people.
    const far = goodSpot(sim, c);
    expect(spawnHuman(sim, far.x, far.y)).toBeGreaterThanOrEqual(0);
    expect(sim.aliveSettlements()).toBe(2);
    // A few people are a camp, not a country.
    for (const p of sim.polities) if (p.alive) expect(isNation(sim, p)).toBe(false);
    // The first shelters are tents.
    for (let k = 0; k < 4; k++) spawnHuman(sim, c.x + 0.1 * k, c.y - 0.2);
    run(sim, 1);
    expect(home.buildings[Building.SHELTER] + home.buildings[Building.HUT]).toBeGreaterThan(0);
  });

  it('as barracas viram aldeias, as aldeias se multiplicam e nasce uma nação', () => {
    const sim = emptyWorld();
    const c = goodSpot(sim);
    for (let k = 0; k < 10; k++) spawnHuman(sim, c.x + (k % 3) * 0.1, c.y + Math.floor(k / 3) * 0.1);
    run(sim, 190);
    const alive = sim.settlements.filter((s): s is NonNullable<typeof s> => !!s && s.alive);
    expect(sim.totalPopulation()).toBeGreaterThan(150);
    expect(alive.length).toBeGreaterThanOrEqual(2);
    const nations = sim.polities.filter((p) => isNation(sim, p));
    expect(nations.length).toBeGreaterThanOrEqual(1);
    expect(nations[0].nationDay).toBeGreaterThan(0);
    // The daughter villages belong to the same nation.
    expect(nations.some((p) => p.settlements.length >= 2)).toBe(true);
    // Homes grew from tents to huts and houses.
    let homes = 0;
    for (const s of alive) homes += s.buildings[Building.HUT] + s.buildings[Building.HOUSE] + s.buildings[Building.STONE_HOUSE];
    expect(homes).toBeGreaterThan(8);
    // Nothing in the economy runs away to infinity.
    for (const s of alive) {
      expect(Number.isFinite(s.population())).toBe(true);
      for (const g of s.goods) expect(Number.isFinite(g)).toBe(true);
    }
    for (const p of sim.polities) if (p.alive) expect(Number.isFinite(p.eco.debt) && Number.isFinite(p.eco.priceLevel)).toBe(true);
  }, 120000);
});

describe('sandbox: destruição, borrachas e poder', () => {
  it('um meteoro destrói a cidade, suas ruas, estradas e veículos', () => {
    const sim = modernWorld();
    const world = sim.world;
    const cities = sim.settlements.filter((s): s is NonNullable<typeof s> => !!s && s.alive && s.urbanTiles >= 4 && sim.roadEdges.some((e) => e.a === s.id || e.b === s.id));
    expect(cities.length).toBeGreaterThan(0);
    const s = cities[Math.floor(cities.length / 2)];
    const x = Math.round(s.x);
    const y = Math.round(s.y);
    meteor(sim, s.x, s.y, 1.2);
    const craterR = 2 + 1.2 * 2.2;
    // The city at ground zero is gone.
    expect(s.alive).toBe(false);
    for (let dy = -Math.floor(craterR); dy <= craterR; dy++) {
      for (let dx = -Math.floor(craterR); dx <= craterR; dx++) {
        if (Math.hypot(dx, dy) > craterR) continue;
        const i = (y + dy) * world.w + ((x + dx + world.w) % world.w);
        expect(world.urban[i * 4]).toBe(District.NONE);
        expect(world.roads[i * 4] | world.roads[i * 4 + 1] | world.roads[i * 4 + 2] | world.roads[i * 4 + 3]).toBe(0);
      }
    }
    // No road link (and so no car, lorry or train, which only run along them) crosses the crater.
    for (const e of sim.roadEdges) {
      expect(e.a === s.id || e.b === s.id).toBe(false);
      for (const t of e.path) expect(world.dist(t % world.w, Math.floor(t / world.w), x, y) > craterR - 0.5).toBe(true);
    }
  });

  it('nenhum bairro fica órfão no mapa depois que uma cidade some', () => {
    const sim = modernWorld();
    const world = sim.world;
    const s = sim.settlements.find((o) => o && o.alive && o.urbanTiles >= 6)!;
    eraseSettlement(sim, s);
    run(sim, 1);
    for (let i = 0; i < world.n; i++) {
      if (world.urban[i * 4] === District.NONE) continue;
      const owner = world.owner[i];
      expect(owner).not.toBe(0);
      expect(sim.settlements[owner]?.alive).toBe(true);
    }
  });

  it('as borrachas apagam pessoas e cidades, e o país registra a perda', () => {
    const sim = modernWorld();
    const p = sim.people;
    let slot = -1;
    for (let i = 0; i < p.hi; i++) if (p.alive[i]) { slot = i; break; }
    const uid = p.uid[slot];
    const before = p.count;
    expect(erasePerson(sim, uid)).toBe(true);
    expect(p.slotOf(uid)).toBe(-1);
    expect(p.count).toBe(before - 1);

    const s = sim.settlements.find((o) => o && o.alive && sim.polities[o.polity]?.settlements.length > 2)!;
    const pol = sim.polities[s.polity];
    const popBefore = sim.totalPopulation();
    eraseSettlement(sim, s);
    expect(s.alive).toBe(false);
    expect(pol.settlements.includes(s.id)).toBe(false);
    expect(sim.totalPopulation()).toBeLessThan(popBefore);
    for (let i = 0; i < sim.world.n; i++) expect(sim.world.owner[i]).not.toBe(s.id);
  });

  it('qualquer pessoa pode governar qualquer país, e ser removida do cargo', () => {
    const sim = modernWorld();
    const pol = sim.polities.find((o) => o.alive && o.stage >= 3 && o.settlements.length > 2)!;
    const other = sim.polities.find((o) => o.alive && o.id !== pol.id && o.settlements.length > 0)!;
    // Someone from another country, whatever their traits.
    const s = sim.settlements[other.settlements[0]]!;
    const slot = s.members.find((i) => (sim.day - sim.people.birthDay[i]) / DAYS_PER_YEAR > 25)!;
    const uid = sim.people.uid[slot];
    makeRuler(sim, slot, pol.id);
    expect(pol.ruler).toBe(uid);
    expect(sim.rulerCountryOf(uid)).toBe(pol.id);
    removeFromOffice(sim, uid);
    expect(pol.ruler).not.toBe(uid);
    expect(sim.rulerCountryOf(uid)).toBe(-1);
    // The traits of a ruler change how the country is run.
    setTrait(sim, slot, T.AGGRESSIVE, true);
    const hawk = rulerWarFactor(sim.people, slot);
    setTrait(sim, slot, T.PEACEFUL, true);
    expect(hasTrait(sim.people, slot, T.AGGRESSIVE)).toBe(false);
    expect(rulerWarFactor(sim.people, slot)).toBeLessThan(hawk);
    setTrait(sim, slot, T.CRUEL, true);
    const cruel = rulerApproval(sim.people, slot);
    setTrait(sim, slot, T.CHARISMATIC, true);
    setTrait(sim, slot, T.KIND, true);
    expect(rulerApproval(sim.people, slot)).toBeGreaterThan(cruel);
  });

  it('os traços têm efeitos reais e os opostos se substituem', () => {
    const sim = emptyWorld();
    const c = goodSpot(sim);
    const i = spawnHuman(sim, c.x, c.y);
    const p = sim.people;
    for (let t = 0; t < 32; t++) setTrait(sim, i, t, false);
    const work = workFactor(p, i);
    setTrait(sim, i, T.STRONG, true);
    expect(workFactor(p, i)).toBeGreaterThan(work);
    setTrait(sim, i, T.WEAK, true);
    expect(hasTrait(p, i, T.STRONG)).toBe(false);
    expect(workFactor(p, i)).toBeLessThan(work);
    setTrait(sim, i, T.STERILE, true);
    expect(fertilityFactor(p, i)).toBe(0);
    setTrait(sim, i, T.FERTILE, true);
    expect(fertilityFactor(p, i)).toBeGreaterThan(1);
    setTrait(sim, i, T.FRAGILE, true);
    const fragile = deathFactor(p, i, 40);
    setTrait(sim, i, T.HEALTHY, true);
    expect(deathFactor(p, i, 40)).toBeLessThan(fragile);
  });
});
