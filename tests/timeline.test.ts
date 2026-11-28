import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { CALENDAR, formatDate, shownYear, yearOf } from '../src/sim/Clock';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era, Tech, eraOf } from '../src/sim/tech';
import { TIME_PRESETS, applyTime, setCalendarYear } from '../src/sim/timeline';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Time controls: any year, any era, three ways to apply them, without destroying the world. */

function makeWorld(seed: number, era: number): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
  bootstrapEra(sim, era);
  return sim;
}

function towns(sim: Simulation): number {
  return sim.settlements.filter((s) => s && s.alive).length;
}

describe('história e calendário', () => {
  it('um mundo que começa numa era já mostra um ano dela, também nas notícias do primeiro ano', () => {
    const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed: 904, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
    bootstrapEra(sim, Era.MODERN, 0, () => {}, 2000);
    expect(shownYear(sim.day)).toBe(2000);
    expect(formatDate(sim.day)).toContain('de 2000');
    // Years written in the news of the first year of life are calendar years, never the
    // simulation's own count (“sediará a Copa de 6”).
    const cups = sim.events.list.map((e) => /Copa (?:do Mundo )?de (\d+)/.exec(`${e.headline ?? ''} ${e.text}`)).filter((m) => m !== null);
    expect(cups.length).toBeGreaterThan(0);
    for (const m of cups) expect(Number(m![1])).toBeGreaterThanOrEqual(2000);
    CALENDAR.offset = 0;
  });

  it('somente calendário: o ano mostrado muda, o mundo não', () => {
    const sim = makeWorld(901, Era.MEDIEVAL);
    const before = towns(sim);
    const pop = sim.people.count;
    const techs = sim.settlements.find((s) => s && s.alive)!.tech.slice();
    setCalendarYear(sim, 1500);
    expect(shownYear(sim.day)).toBe(1500);
    expect(formatDate(sim.day)).toContain('de 1500');
    expect(towns(sim)).toBe(before);
    expect(sim.people.count).toBe(pop);
    expect(Array.from(sim.settlements.find((s) => s && s.alive)!.tech)).toEqual(Array.from(techs));
    // Years before Christ.
    setCalendarYear(sim, -499);
    expect(formatDate(sim.day)).toContain('500 a.C.');
    // The simulation keeps its own count for its schedules.
    expect(yearOf(sim.day)).toBe(Math.floor(sim.day / 365) + 1);
    // It is saved with the world.
    setCalendarYear(sim, 1888);
    const { sim: loaded } = loadGame(saveGame(sim, 'calendario'));
    expect(loaded.yearOffset).toBe(sim.yearOffset);
    expect(shownYear(loaded.day)).toBe(1888);
    CALENDAR.offset = 0;
  });

  it('transição histórica: os povos aprendem a era escolhida sem perder cidades nem pessoas', () => {
    const sim = makeWorld(902, Era.MEDIEVAL);
    const before = towns(sim);
    const pop = sim.people.count;
    const k = TIME_PRESETS.findIndex((p) => p.label === 'Era Industrial');
    applyTime(sim, 'transition', TIME_PRESETS[k].year, TIME_PRESETS[k].era);
    expect(towns(sim)).toBe(before);
    expect(sim.people.count).toBe(pop);
    for (const s of sim.settlements) if (s && s.alive) expect(eraOf(s.tech)).toBeGreaterThanOrEqual(Era.INDUSTRIAL);
    expect(sim.settlements.find((s) => s && s.alive)!.tech[Tech.STEAM]).toBe(1);
    expect(shownYear(sim.day)).toBe(1850);
    // The world goes on with its new knowledge.
    for (let d = 0; d < 365; d++) sim.stepDay();
    expect(towns(sim)).toBeGreaterThan(before * 0.8);
    CALENDAR.offset = 0;
  });

  it('reinício controlado: a era pode voltar atrás, mantendo cidades e pessoas', () => {
    const sim = makeWorld(903, Era.CONTEMPORARY);
    const before = towns(sim);
    const k = TIME_PRESETS.findIndex((p) => p.label === 'Idade Média');
    applyTime(sim, 'reset', TIME_PRESETS[k].year, TIME_PRESETS[k].era);
    expect(towns(sim)).toBe(before);
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      expect(s.tech[Tech.ELECTRICITY]).toBe(0);
      expect(eraOf(s.tech)).toBeLessThanOrEqual(Era.MEDIEVAL);
    }
    expect(sim.worldEra).toBeLessThanOrEqual(Era.MEDIEVAL);
    // The lights go out with the months (no electricity to keep the grid).
    const lit = (): number => sim.settlements.reduce((a, s) => a + (s && s.alive ? s.power : 0), 0);
    const p0 = lit();
    for (let d = 0; d < 120; d++) sim.stepDay();
    expect(lit()).toBeLessThan(p0);
    CALENDAR.offset = 0;
  });
});
