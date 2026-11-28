import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { shipPosition, type Expedition } from '../src/sim/expeditions';
import { Trip } from '../src/sim/living';
import { stampTerrain } from '../src/sim/powers';
import { orderMove } from '../src/sim/sandbox';
import { DEFAULT_LIVING, DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Orders to selected people, and ships that find their way when the land changes. */

function makeWorld(seed: number, living: boolean): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, living: { ...DEFAULT_LIVING, enabled: living, perCountry: 1000 } });
  bootstrapEra(sim, Era.CONTEMPORARY);
  return sim;
}

/** A land point about `dist` tiles from a town, far from any other town. */
function emptyLand(sim: Simulation, x: number, y: number, dist: number): [number, number] | null {
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2;
    const px = x + Math.cos(a) * dist;
    const py = y + Math.sin(a) * dist;
    if (!sim.world.landAt(px, py)) continue;
    if (sim.settlements.some((s) => s && s.alive && sim.world.dist(s.x, s.y, px, py) < 7)) continue;
    return [px, py];
  }
  return null;
}

describe('ordens de movimento', () => {
  it('na População Viva, os selecionados caminham até o ponto e fundam ali uma comunidade', () => {
    const sim = makeWorld(1101, true);
    const town = sim.settlements.filter((s) => s && s.alive).sort((a, b) => b!.members.length - a!.members.length)[0]!;
    const p = sim.people;
    const picked = town.members.filter((i) => (sim.day - p.birthDay[i]) / DAYS_PER_YEAR > 20 && p.squad[i] === 0).slice(0, 5);
    const uids = picked.map((i) => p.uid[i]);
    const spot = emptyLand(sim, town.x, town.y, 14)!;
    expect(spot).toBeTruthy();
    const r = orderMove(sim, picked, spot[0], spot[1]);
    expect(r.walking).toBe(true);
    expect(r.moved).toBeGreaterThan(0);
    for (const i of picked) if (p.travelTo[i] > 0) expect(p.travelKind[i]).toBe(Trip.ORDER);
    // A sea point is refused.
    let sea: [number, number] | null = null;
    for (let x = 0; x < sim.world.w && !sea; x += 3) if (!sim.world.landAt(x, 128) && sim.world.elevation[sim.world.idx(x, 128)] < -200) sea = [x, 128];
    expect(orderMove(sim, picked, sea![0], sea![1]).reason).toBe('water');
    for (let d = 0; d < 60; d++) sim.stepDay();
    let there = 0;
    for (const uid of uids) {
      const i = p.slotOf(uid);
      if (i < 0) continue;
      const s = sim.settlements[p.settlement[i]];
      if (s && sim.world.dist(s.x, s.y, spot[0], spot[1]) < 6) there++;
    }
    expect(there).toBeGreaterThan(0);
  });

  it('no modo clássico, a mudança é imediata', () => {
    const sim = makeWorld(1102, false);
    const town = sim.settlements.filter((s) => s && s.alive && s.members.length > 4)[0]!;
    const picked = town.members.slice(0, 3);
    const spot = emptyLand(sim, town.x, town.y, 12)!;
    const r = orderMove(sim, picked, spot[0], spot[1]);
    expect(r.walking).toBe(false);
    expect(r.moved).toBe(3);
    expect(r.to).toBeTruthy();
  });
});

describe('rotas de barcos após mudar o terreno', () => {
  it('um navio no mar desvia de uma ilha erguida na sua rota ou volta ao porto, sem ficar preso', () => {
    const sim = makeWorld(1103, false);
    const w = sim.world;
    // A ship crossing open sea from west to east.
    let row = -1;
    for (let y = 40; y < w.h - 40 && row < 0; y += 4) {
      let ok = true;
      for (let x = 100; x <= 160; x += 2) if (w.elevation[w.idx(x, y)] > -100) ok = false;
      if (ok) row = y;
    }
    expect(row).toBeGreaterThan(0);
    const port = sim.settlements.find((s) => s && s.alive)!;
    const e: Expedition = { id: 1, polity: port.polity, from: port.id, kind: 'exploracao', x0: 100, y0: row, x1: 160, y1: row, tx: 162, ty: row, start: sim.day, arrive: sim.day + 60, people: 8, ship: 2, land: 1 };
    sim.expeditions.push(e);
    for (let d = 0; d < 5; d++) sim.stepDay();
    // A god raises an island right in front of it.
    const [px] = shipPosition(sim, e);
    expect(stampTerrain(sim, 'island', px + 15, row, 6, 1)).toBe(true);
    for (let d = 0; d < 120 && sim.expeditions.includes(e); d++) {
      sim.stepDay();
      if (!sim.expeditions.includes(e)) break;
      const [x, y] = shipPosition(sim, e);
      // Never inside the new land.
      expect(w.elevation[w.idx(Math.floor(x), Math.floor(y))]).toBeLessThan(0);
    }
    expect(e.goal !== undefined || e.back === true || !sim.expeditions.includes(e)).toBe(true);
  });
});
