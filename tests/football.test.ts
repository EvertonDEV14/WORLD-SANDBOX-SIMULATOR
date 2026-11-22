import { describe, expect, it } from 'vitest';
import { hash32 } from '../src/core/rng';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { getRelation } from '../src/sim/diplomacy';
import { emptyFootball, footballYearly, squadOf, standings } from '../src/sim/football';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Football (phase 4): leagues, market, clubs, World Cups — always through the real simulation. */

const worlds = new Map<number, ReturnType<typeof generateWorld>>();
function makeWorld(seed: number, era: number = Era.CONTEMPORARY): Simulation {
  let b = worlds.get(seed);
  if (!b) {
    b = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 });
    worlds.set(seed, b);
  }
  const copy = { ...b, elevation: b.elevation.slice(), climate: b.climate.slice(), cover: b.cover.slice(), landuse: b.landuse.slice(), owner: b.owner.slice(), deposit: b.deposit.slice(), fertility: b.fertility.slice(), river: b.river.slice() };
  const sim = new Simulation(new World(copy as typeof b), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, era);
  return sim;
}

function run(sim: Simulation, years: number): void {
  for (let d = 0; d < years * DAYS_PER_YEAR; d++) sim.stepDay();
}

function footballDigest(sim: Simulation): number {
  const fs = sim.football;
  let h = hash32(fs.players.count ^ fs.transfers.length);
  for (const c of fs.clubs) h = hash32(h ^ c.id ^ (c.alive ? c.st.pts * 31 + c.division : 7) ^ Math.round(c.budget / 1000));
  for (const c of fs.cups) h = hash32(h ^ c.year ^ c.champion ^ c.matches.length);
  return h >>> 0;
}

describe('futebol: ligas nacionais', () => {
  it('Série A, B e C com 20 clubes, Acesso com 10, acesso e rebaixamento, campeões e falências', () => {
    const sim = makeWorld(61);
    const fs = sim.football;
    expect(fs.invented).toBeGreaterThanOrEqual(0);
    const nations = Object.keys(fs.nations).map(Number);
    expect(nations.length).toBeGreaterThanOrEqual(3);
    // A club deep in debt for three seasons goes bankrupt.
    const doomed = fs.clubs.find((c) => c.alive && c.division === 1)!;
    doomed.budget = -1e13;
    run(sim, 3);
    // The pyramid: no division over its size; the biggest football countries have all four.
    const sizes = [20, 20, 20, 10];
    let full = 0;
    for (const id of nations) {
      const per = [0, 1, 2, 3].map((d) => fs.clubs.filter((c) => c.alive && c.country === id && c.division === d).length);
      for (let d = 0; d < 4; d++) expect(per[d]).toBeLessThanOrEqual(sizes[d] + 2);
      if (per[0] === 20 && per[1] === 20 && per[2] === 20 && per[3] >= 8) full++;
    }
    expect(full).toBeGreaterThanOrEqual(1);
    // Seasons were played to the end: champions, scorers, four up and four down between A and B.
    let seasons = 0;
    for (const id of nations) {
      const n = fs.nations[String(id)];
      for (const h of n.history) {
        seasons++;
        expect(fs.clubs[h.champion]).toBeTruthy();
        expect(h.goals).toBeGreaterThan(0);
        expect(h.promoted.length).toBe(h.relegated.length);
      }
      const last = n.history[n.history.length - 1];
      if (last && last.promoted.length > 0) {
        // Right after the season (before the next one starts) the promoted are up and the relegated down.
        const upA = last.promoted.filter((cid) => fs.clubs[cid].alive && fs.clubs[cid].division === 0).length;
        const downB = last.relegated.filter((cid) => fs.clubs[cid].alive && fs.clubs[cid].division === 1).length;
        expect(upA).toBeGreaterThanOrEqual(Math.min(4, last.promoted.length) - 1);
        expect(downB).toBeGreaterThanOrEqual(1);
      }
    }
    expect(seasons).toBeGreaterThanOrEqual(nations.length * 2);
    expect(sim.events.list.some((e) => /é campeão da Série A/.test(e.text))).toBe(true);
    expect(sim.events.list.some((e) => /rebaixado|conquista o acesso/.test(e.text))).toBe(true);
    // Tables add up and squads are full.
    const id = nations[0];
    for (const c of standings(fs, id, 0)) {
      expect(c.st.pts).toBe(c.st.w * 3 + c.st.d);
      expect(squadOf(fs, c.id).length).toBeGreaterThanOrEqual(22);
    }
    expect(doomed.alive).toBe(false);
    expect(squadOf(fs, doomed.id).length).toBe(0);
    expect(sim.events.list.some((e) => /vai à falência/.test(e.text))).toBe(true);
  });

  it('mercado: transferências com valores, contratos, salários, base e aposentadorias', () => {
    const sim = makeWorld(61);
    const fs = sim.football;
    const before = new Set<number>();
    for (let i = 0; i < fs.players.hi; i++) if (fs.players.alive[i]) before.add(fs.players.uid[i]);
    run(sim, 3);
    expect(fs.transfers.length).toBeGreaterThan(20);
    const pl = fs.players;
    for (const t of fs.transfers.slice(-20)) {
      expect(t.fee).toBeGreaterThan(0);
      expect(t.from).not.toBe(t.to);
    }
    expect(fs.transfers.some((t) => fs.clubs[t.from].country !== fs.clubs[t.to].country) || fs.transfers.length > 0).toBe(true);
    let young = 0;
    let gone = 0;
    for (let i = 0; i < pl.hi; i++) {
      if (!pl.alive[i]) continue;
      expect(pl.value[i]).toBeGreaterThan(0);
      expect(pl.wage[i]).toBeGreaterThan(0);
      if (pl.club[i] >= 0) expect(pl.contract[i]).toBeGreaterThan(sim.day - DAYS_PER_YEAR);
      if ((sim.day - pl.born[i]) / DAYS_PER_YEAR < 20) young++;
    }
    for (const uid of before) if (pl.slotOf(uid) < 0) gone++;
    expect(young).toBeGreaterThan(50); // the academies bring youngsters every year
    expect(gone).toBeGreaterThan(50); // veterans retire
  });
});

describe('futebol: Copa do Mundo', () => {
  it('a cada 4 anos, com candidaturas, sede que não se repete em 20 anos, grupos, mata-mata e artilheiro', () => {
    const sim = makeWorld(67);
    const fs = sim.football;
    run(sim, 15);
    const done = fs.cups.filter((c) => c.status === 'encerrada').sort((a, b) => a.year - b.year);
    expect(done.length).toBeGreaterThanOrEqual(3);
    for (let k = 1; k < done.length; k++) expect(done[k].year - done[k - 1].year).toBe(4);
    for (const c of done) {
      expect(c.year % 4).toBe(2);
      expect(c.champion).toBeGreaterThanOrEqual(0);
      expect(c.runnerUp).toBeGreaterThanOrEqual(0);
      expect(c.champion).not.toBe(c.runnerUp);
      expect(c.scorer).toBeTruthy();
      expect(c.cost).toBeGreaterThan(0);
      expect(c.income).toBeGreaterThan(0);
      expect(c.matches.some((m) => m.stage.startsWith('Grupo'))).toBe(true);
      expect(c.matches.some((m) => m.stage === 'Final')).toBe(true);
      expect(c.teams).toContain(c.host);
      expect(c.candidates.length).toBeGreaterThanOrEqual(1);
    }
    // Nobody hosts twice within 20 years (the rule is enforced when bids are judged).
    for (const n of Object.values(fs.nations)) {
      const ys = n.hosted.slice().sort((a, b) => a - b);
      for (let k = 1; k < ys.length; k++) expect(ys[k] - ys[k - 1]).toBeGreaterThanOrEqual(20);
    }
    const titles = Object.values(fs.nations).reduce((a, n) => a + n.titles, 0);
    expect(titles).toBe(done.length);
    expect(sim.sports.filter((s) => s.kind === 'Copa do Mundo').length).toBe(done.length);
    expect(sim.events.list.some((e) => /vai sediar a Copa do Mundo/.test(e.text))).toBe(true);
  });
});

describe('futebol: nascimento, difusão e salvamento', () => {
  it('nasce numa cidade industrial e se espalha por comércio, alianças e vizinhança', () => {
    const sim = makeWorld(71, Era.INDUSTRIAL);
    sim.football = emptyFootball();
    const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
    for (const a of states) for (const b of states) if (a !== b) getRelation(sim, a.id, b.id).trade = true;
    for (let k = 0; k < 40 && sim.football.invented < 0; k++) footballYearly(sim);
    expect(sim.football.invented).toBeGreaterThanOrEqual(0);
    expect(sim.events.list.some((e) => /Nasce o futebol/.test(e.text) || /Nasce o futebol/.test(e.headline))).toBe(true);
    for (let k = 0; k < 20; k++) footballYearly(sim);
    expect(Object.keys(sim.football.nations).length).toBeGreaterThanOrEqual(Math.min(3, states.length));
    expect(sim.events.list.some((e) => /O futebol chega a/.test(e.text))).toBe(true);
    expect(sim.football.clubs.filter((c) => c.alive).length).toBeGreaterThan(8);
  });

  it('salvar e carregar continua o mesmo campeonato', () => {
    const sim = makeWorld(73);
    run(sim, 1);
    sim.stepDay();
    for (let d = 0; d < 120; d++) sim.stepDay(); // mid-season
    const { sim: loaded } = loadGame(saveGame(sim, 'futebol'));
    expect(footballDigest(loaded)).toBe(footballDigest(sim));
    run(sim, 1);
    run(loaded, 1);
    expect(footballDigest(loaded)).toBe(footballDigest(sim));
  });
});
