import { describe, expect, it } from 'vitest';
import { hash32 } from '../src/core/rng';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { earthquake, meteor } from '../src/sim/disasters';
import { applyBrush, createVillage, rehydrate } from '../src/sim/powers';
import { personInfo, settlementInfo, tileInfo, worldSummary } from '../src/sim/queries';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

function makeSim(seed = 5): Simulation {
  const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 }));
  const sim = new Simulation(world, { ...DEFAULT_SIM_CONFIG });
  sim.seedHumanity(4);
  return sim;
}

/** Order-sensitive digest of the simulation state. */
function digest(sim: Simulation): number {
  let h = hash32(sim.day);
  const p = sim.people;
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    h = hash32(h ^ p.uid[i] ^ (p.birthDay[i] << 3) ^ (p.settlement[i] << 9) ^ (p.health[i] << 17) ^ (p.job[i] << 25));
  }
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    h = hash32(h ^ s.id ^ Math.round(s.x * 16) ^ (Math.round(s.y * 16) << 12) ^ Math.round(s.totalFood() * 100));
  }
  return h >>> 0;
}

function run(sim: Simulation, years: number): void {
  for (let d = 0; d < years * DAYS_PER_YEAR; d++) sim.stepDay();
}

describe('simulação', () => {
  it('coloca os primeiros bandos com famílias de verdade', () => {
    const sim = makeSim();
    expect(sim.aliveSettlements()).toBe(4);
    const p = sim.people;
    let couples = 0;
    let children = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i]) continue;
      if (p.spouse[i] !== 0) {
        const sp = p.slotOf(p.spouse[i]);
        expect(sp).toBeGreaterThanOrEqual(0);
        expect(p.spouse[sp]).toBe(p.uid[i]);
        couples++;
      }
      if (p.mother[i] !== 0) {
        children++;
        expect(p.slotOf(p.mother[i])).toBeGreaterThanOrEqual(0);
      }
      expect(sim.personName(i).split(' ').length).toBeGreaterThanOrEqual(2);
    }
    expect(couples).toBeGreaterThan(20);
    expect(children).toBeGreaterThan(10);
  });

  it('é determinística: mesma semente, mesma história', () => {
    const a = makeSim(11);
    const b = makeSim(11);
    run(a, 40);
    run(b, 40);
    expect(digest(a)).toBe(digest(b));
    expect(a.totalPopulation()).toBe(b.totalPopulation());
  });

  it('a humanidade sobrevive, cresce e aprende ao longo dos séculos', () => {
    const sim = makeSim(5);
    const start = sim.totalPopulation();
    run(sim, 400);
    const w = worldSummary(sim);
    expect(w.population).toBeGreaterThan(start);
    expect(sim.firstTech.filter((d) => d > 0).length).toBeGreaterThanOrEqual(2);
    expect(sim.stats.births).toBeGreaterThan(200);
    expect(sim.stats.marriages).toBeGreaterThan(30);
    // Membership bookkeeping stays consistent.
    const p = sim.people;
    let listed = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      for (const i of s.members) {
        expect(p.alive[i]).toBe(1);
        expect(p.settlement[i]).toBe(s.id);
        listed++;
      }
    }
    expect(listed).toBe(p.count);
  });

  it('salvar e carregar preserva o mundo e o futuro', () => {
    const sim = makeSim(21);
    run(sim, 30);
    const bytes = saveGame(sim, 'teste');
    const { sim: loaded, meta } = loadGame(bytes);
    expect(meta.name).toBe('teste');
    expect(loaded.day).toBe(sim.day);
    expect(loaded.people.count).toBe(sim.people.count);
    expect(loaded.world.elevation).toEqual(sim.world.elevation);
    expect(digest(loaded)).toBe(digest(sim));
    // Both timelines must stay identical after the load.
    run(sim, 10);
    run(loaded, 10);
    expect(digest(loaded)).toBe(digest(sim));
  });

  it('as consultas devolvem dados coerentes', () => {
    const sim = makeSim(8);
    run(sim, 5);
    const s = sim.settlements.find((x) => x && x.alive)!;
    const info = settlementInfo(sim, s.id)!;
    expect(info.population).toBeGreaterThan(5);
    expect(info.leader).not.toBeNull();
    const person = personInfo(sim, info.leader!.uid)!;
    expect(person.alive).toBe(true);
    expect(person.settlementId).toBe(s.id);
    expect(person.traitAxes.length).toBe(10);
    const tile = tileInfo(sim, s.x, s.y)!;
    expect(tile.water).toBe(false);
    expect(tile.settlementId).toBe(s.id);
  });

  it('os poderes divinos alteram o mundo de verdade', () => {
    const sim = makeSim(13);
    const s = sim.settlements.find((x) => x && x.alive)!;
    const i = Math.round(s.y) * sim.world.w + Math.round(s.x);
    const before = sim.world.elevation[i];
    applyBrush(sim, 'raise', s.x, s.y, 6, 1);
    expect(sim.world.elevation[i]).toBeGreaterThan(before + 50);
    expect(sim.world.hydrologyStale).toBe(true);
    expect(rehydrate(sim)).not.toBeNull();

    const village = createVillage(sim, s.x + 20, s.y, 300);
    if (village) {
      expect(Math.round(village.population())).toBe(300);
      expect(village.nomadic).toBe(false);
    }

    const popBefore = sim.totalPopulation();
    earthquake(sim, s.x, s.y, 8.5, true);
    meteor(sim, s.x, s.y, 2);
    expect(sim.totalPopulation()).toBeLessThan(popBefore);
    expect(sim.events.list.some((e) => e.kind === 'disaster')).toBe(true);
    // The world keeps running after a catastrophe.
    run(sim, 2);
  });
});
