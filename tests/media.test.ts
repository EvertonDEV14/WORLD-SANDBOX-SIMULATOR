import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { MediaKind } from '../src/sim/media';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Cinema and video games: studios, productions, releases with real economics, awards. */

function makeWorld(seed: number): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, Era.MODERN);
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.stepDay();
}

describe('cinema e jogos', () => {
  it('estúdios produzem e lançam filmes e jogos com orçamento, bilheteria, críticas e lucro ou prejuízo', () => {
    const sim = makeWorld(701);
    run(sim, 5 * 365);
    const studios = Object.values(sim.media.studios);
    expect(studios.some((s) => s.kind === MediaKind.FILM)).toBe(true);
    // Game studios rise and fall; their games stay in the records.
    expect(studios.some((s) => s.kind === MediaKind.GAME) || sim.media.works.some((w) => w.kind === MediaKind.GAME)).toBe(true);
    const released = sim.media.works.filter((w) => w.released && !w.title.endsWith('(cancelado)'));
    const films = released.filter((w) => w.kind === MediaKind.FILM);
    const games = released.filter((w) => w.kind === MediaKind.GAME);
    expect(films.length).toBeGreaterThan(5);
    expect(games.length).toBeGreaterThan(0);
    for (const w of released) {
      expect(w.title.length).toBeGreaterThan(2);
      expect(w.budget).toBeGreaterThan(0);
      expect(w.gross).toBeGreaterThanOrEqual(0);
      expect(w.critics).toBeGreaterThanOrEqual(5);
      expect(w.critics).toBeLessThanOrEqual(99);
      expect(w.rating).toBeGreaterThanOrEqual(1);
      expect(w.rating).toBeLessThanOrEqual(10);
      expect(w.popularity).toBeGreaterThanOrEqual(1);
      expect(w.release).toBeGreaterThan(w.start);
      expect(sim.companies[w.studio]).toBeTruthy();
    }
    for (const g of games) expect(g.platform.length).toBeGreaterThan(0);
    // Hits and flops: results are not fixed in advance.
    expect(released.some((w) => w.profit > 0)).toBe(true);
    expect(released.some((w) => w.profit < 0)).toBe(true);
    // Quality and reputation matter: on average the well-reviewed earn more per dollar spent.
    const ratio = (list: typeof released): number => list.reduce((a, w) => a + w.gross / (w.budget + w.marketing), 0) / Math.max(1, list.length);
    const good = released.filter((w) => w.critics >= 60);
    const bad = released.filter((w) => w.critics < 45);
    if (good.length >= 3 && bad.length >= 3) expect(ratio(good)).toBeGreaterThan(ratio(bad));
    // Awards every year, and the works on the studios' books.
    expect(sim.media.awards.length).toBeGreaterThanOrEqual(3);
    const withWorks = sim.companies.filter((c) => c.products && c.products.some((t) => released.some((w) => w.title === t)));
    expect(withWorks.length).toBeGreaterThan(0);
  });

  it('salvar e carregar mantém a indústria e o mesmo futuro', () => {
    const sim = makeWorld(702);
    run(sim, 2 * 365);
    const { sim: loaded } = loadGame(saveGame(sim, 'cinema'));
    const digest = (x: Simulation): string => x.media.works.map((w) => `${w.id}:${w.title}:${w.released ? 1 : 0}:${Math.round(w.gross)}`).join('|') + `#${Object.keys(x.media.studios).length}`;
    expect(digest(loaded)).toBe(digest(sim));
    run(sim, 200);
    run(loaded, 200);
    expect(digest(loaded)).toBe(digest(sim));
  });
});
