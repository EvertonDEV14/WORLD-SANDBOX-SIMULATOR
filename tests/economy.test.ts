import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { Gov, relKey, type Bloc, type Polity } from '../src/sim/country';
import { currenciesDaily, currencyMonthly, currencyOf, liveCurrencies, unionMonthly } from '../src/sim/currency';
import { getRelation } from '../src/sim/diplomacy';
import { IDEOLOGY_COUNT, Ideo, revolutions, rulingIdeology, supportTarget } from '../src/sim/ideology';
import { deepen, leave, orgsYearly, tradeBonus } from '../src/sim/orgs';
import { changeGovernment, targetPolicy } from '../src/sim/politics';
import { loadGame, saveGame } from '../src/sim/save';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/**
 * Money, organisations, ideologies and companies (phase 3 of the expansion): every check runs the
 * real simulation code, forcing only the conditions a test needs.
 */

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

function states(sim: Simulation): Polity[] {
  return sim.polities.filter((p) => p.alive && p.stage >= 3).sort((a, b) => b.eco.gdp - a.eco.gdp);
}

describe('moedas, câmbio e bancos centrais', () => {
  it('cada moeda tem cotação diária vinda da economia, com histórico e conversões coerentes', () => {
    const sim = makeWorld(41);
    run(sim, 3);
    const list = liveCurrencies(sim);
    expect(list.length).toBeGreaterThanOrEqual(3);
    for (const { cur } of list) {
      expect(Number.isFinite(cur.value) && cur.value > 0).toBe(true);
      expect(cur.daily!.length).toBeGreaterThanOrEqual(365);
      expect(cur.monthly!.length).toBeGreaterThanOrEqual(30);
      expect(cur.history.length).toBeGreaterThanOrEqual(2);
      // The rate moves every day.
      expect(new Set(cur.daily!.slice(-30).map((v) => v.toPrecision(9))).size).toBeGreaterThan(20);
    }
    // Converting there and back gives the same amount; cross rates multiply.
    const [a, b, c] = list.map((x) => x.cur);
    const ab = a.value / b.value;
    const bc = b.value / c.value;
    expect((100 * ab) / ab).toBeCloseTo(100, 9);
    expect(ab * bc).toBeCloseTo(a.value / c.value, 9);
    // Central banks set their rates.
    for (const p of states(sim)) expect(p.eco.rate).toBeGreaterThanOrEqual(0);
  });

  it('com inflação alta o banco central sobe os juros e a moeda se desvaloriza', () => {
    const sim = makeWorld(41);
    run(sim, 1);
    const p = states(sim).find((x) => x.currencyUnion < 0 && x.currency)!;
    const cur = p.currency!;
    const rate0 = p.eco.rate;
    p.eco.inflation = 0.35;
    for (let k = 0; k < 12; k++) currencyMonthly(sim, p, 0, 0.5, false);
    expect(p.eco.rate).toBeGreaterThan(rate0 + 0.15);
    expect(cur.drift!).toBeLessThan(0);
    const v0 = cur.value;
    for (let d = 0; d < 90; d++) currenciesDaily(sim);
    expect(cur.value).toBeLessThan(v0 * 0.97);
    expect(sim.events.list.some((e) => /banco central de .* eleva os juros/.test(e.text))).toBe(true);
  });
});

describe('organizações internacionais', () => {
  it('nascem entre parceiros, aprofundam tratados até a moeda comum e perdem membros', () => {
    const sim = makeWorld(43);
    run(sim, 1);
    const top = states(sim).slice(0, 4);
    expect(top.length).toBeGreaterThanOrEqual(3);
    for (const a of top) {
      a.ideology = Ideo.DEMOCRACY;
      for (const b of top) {
        if (a === b) continue;
        const r = getRelation(sim, a.id, b.id);
        r.trade = true;
        r.opinion = 80;
        r.war = 0;
      }
    }
    let org: Bloc | undefined;
    for (let k = 0; k < 60 && !org; k++) {
      orgsYearly(sim);
      org = sim.blocs.find((b) => b.alive && b.kind === 'economico');
    }
    expect(org).toBeTruthy();
    const b = org as Bloc;
    expect(b.members.length).toBeGreaterThanOrEqual(3);
    expect(b.treaties.freeTrade).toBe(true);
    expect(b.acronym.length).toBeGreaterThanOrEqual(2);
    expect(sim.events.list.some((e) => /^Nasce (a|o) /.test(e.text))).toBe(true);
    // Members trade freely (and export more).
    const m0 = sim.polities[b.members[0]];
    expect(sim.relations.get(relKey(b.members[0], b.members[1]))!.trade).toBe(true);
    expect(tradeBonus(sim, m0)).toBeGreaterThan(1);
    // Mature, converged economies adopt a common currency with one central bank.
    b.founded = sim.day - 20 * DAYS_PER_YEAR;
    const mem = b.members.map((id) => sim.polities[id]);
    for (const m of mem) {
      m.eco.inflation = 0.02;
      m.eco.debt = m.eco.gdp * 0.4;
      m.eco.crisis = 0;
      m.eco.dev = 0.8;
    }
    for (let k = 0; k < 400 && !b.treaties.commonCurrency; k++) deepen(sim, b, mem, 0, 0);
    expect(b.treaties.customsUnion).toBe(true);
    expect(b.treaties.commonCurrency).toBe(true);
    expect(b.currency).toBeTruthy();
    for (const m of mem) expect(currencyOf(sim, m)).toBe(b.currency);
    unionMonthly(sim);
    for (const m of mem) expect(m.eco.rate).toBeCloseTo(b.rate, 9);
    const u0 = b.currency!.value;
    for (let d = 0; d < 40; d++) currenciesDaily(sim);
    expect(b.currency!.value).not.toBe(u0);
    // A member leaves: it gets a national currency back.
    const out = mem[mem.length - 1];
    leave(sim, b, out, 'divergências políticas', 0, 0);
    expect(b.members.includes(out.id)).toBe(false);
    expect(out.currencyUnion).toBe(-1);
    expect(currencyOf(sim, out)).not.toBe(b.currency);
    expect(currencyOf(sim, out)!.value).toBeGreaterThan(0);
    expect(sim.events.list.some((e) => /volta a ter moeda própria/.test(e.text))).toBe(true);
  });
});

describe('ideologias', () => {
  it('o apoio nasce das condições do país e o governo segue a sua ideologia', () => {
    const sim = makeWorld(47);
    run(sim, 2);
    for (const p of states(sim)) {
      const sum = p.ideoSupport.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 5);
      expect(p.ideology).toBe(rulingIdeology(sim, p));
      expect(p.ideology).toBeGreaterThanOrEqual(0);
      expect(p.ideology).toBeLessThan(IDEOLOGY_COUNT);
    }
    const p = states(sim)[0];
    const calm = supportTarget(sim, p, 0.3, null);
    p.eco.crisis = 12;
    p.eco.unemployment = 0.3;
    p.unrest = 0.8;
    const hard = supportTarget(sim, p, 0.6, null);
    expect(hard[Ideo.COMMUNISM]).toBeGreaterThan(calm[Ideo.COMMUNISM]);
    expect(hard[Ideo.FASCISM]).toBeGreaterThan(calm[Ideo.FASCISM]);
    expect(hard[Ideo.SOCIALISM]).toBeGreaterThan(calm[Ideo.SOCIALISM] * 0.9);
    // Policy follows the ideology in power.
    p.ideology = Ideo.CAPITALISM;
    const cap = targetPolicy(sim, p, null, -1);
    p.ideology = Ideo.COMMUNISM;
    const com = targetPolicy(sim, p, null, -1);
    expect(com.tax).toBeGreaterThan(cap.tax);
    expect(com.tradeOpen).toBeLessThan(cap.tradeOpen);
  });

  it('uma revolução comunista em crise estatiza as empresas', () => {
    const sim = makeWorld(47);
    run(sim, 3);
    const p = states(sim).find((x) => sim.companies.some((c) => c.alive && c.country === x.id))!;
    expect(p).toBeTruthy();
    changeGovernment(sim, p, Gov.DICTATORSHIP, 'teste');
    p.ideology = Ideo.AUTHORITARIANISM;
    for (let k = 0; k < 60 && p.ideology !== Ideo.COMMUNISM; k++) {
      p.ideoSupport.fill(0.02);
      p.ideoSupport[Ideo.COMMUNISM] = 0.8;
      p.unrest = 0.9;
      p.eco.crisis = 10;
      revolutions(sim, p);
    }
    expect(p.ideology).toBe(Ideo.COMMUNISM);
    const firms = sim.companies.filter((c) => c.alive && c.country === p.id);
    expect(firms.length).toBeGreaterThan(0);
    for (const c of firms) expect(c.state).toBe(true);
    expect(sim.events.list.some((e) => /Revolução comunista/.test(e.text))).toBe(true);
    expect(sim.events.list.some((e) => /estatiza/.test(e.text))).toBe(true);
  });
});

describe('empresas, sedes e notícias empresariais', () => {
  it('as empresas abrem unidades em outras cidades, que recebem os empregos, e ganham sedes maiores', () => {
    const sim = makeWorld(53);
    run(sim, 10);
    const alive = sim.companies.filter((c) => c.alive);
    const withPlants = alive.filter((c) => (c.plants?.length ?? 0) > 0);
    expect(withPlants.length).toBeGreaterThan(0);
    let staffed = 0;
    for (const c of withPlants) {
      for (const pl of c.plants!) {
        const t = sim.corpTotals.get(pl.country);
        if (t && (t.cityJobs.get(pl.city) ?? 0) > 0) staffed++;
      }
    }
    expect(staffed).toBeGreaterThan(0);
    expect(alive.some((c) => (c.hqLevel ?? 0) >= 1)).toBe(true);
    // The business pages tell different kinds of stories.
    const kinds = [/ lança /, /inaugura (um|uma) (fábrica|escritório|mina|refinaria|centro)/, /inaugura (um novo edifício-sede|um campus|um arranha|um grande|uma torre|um complexo)/, /contrata/, /demite/, /passa a liderar/, /compra a concorrente|é comprada/, /filial/, /funda a |cria a estatal/, /Cientistas da/];
    const texts = sim.events.list.filter((e) => e.kind === 'company').map((e) => e.text);
    const seen = kinds.filter((re) => texts.some((t) => re.test(t))).length;
    expect(seen).toBeGreaterThanOrEqual(5);
  });
});

describe('compatibilidade de salvamentos', () => {
  it('um mundo salvo antes das moedas, ideologias e organizações novas abre e continua', () => {
    const sim = makeWorld(59);
    run(sim, 2);
    // Strip everything the expansion added, as in a save of the previous version.
    for (const p of sim.polities) {
      const o = p as unknown as Record<string, unknown>;
      for (const k of ['ideology', 'ideoSince', 'ideoSupport', 'gini', 'currencyUnion']) delete o[k];
      const e = p.eco as unknown as Record<string, unknown>;
      for (const k of ['rate', 'rateNews', 'rateNewsDay', 'strike']) delete e[k];
      if (p.currency) {
        const c = p.currency as unknown as Record<string, unknown>;
        for (const k of ['daily', 'monthly', 'drift', 'vol', 'peak', 'peakNews', 'peakDay', 'crisisDay']) delete c[k];
      }
    }
    const [a, b] = states(sim);
    sim.blocs = [{ id: 0, name: 'Mercado Comum Antigo', kind: 'economico', members: [a.id, b.id], founded: 0, alive: true } as unknown as Bloc];
    for (const c of sim.companies) {
      const o = c as unknown as Record<string, unknown>;
      for (const k of ['state', 'plants', 'plantCap', 'hqLevel', 'products', 'prevEmployees', 'prevValue', 'lastValue', 'recordRevenue', 'crisis', 'lastNews', 'leader']) delete o[k];
    }
    const { sim: loaded } = loadGame(saveGame(sim, 'antigo'));
    expect(loaded.blocs[0].treaties.freeTrade).toBe(true);
    run(loaded, 2);
    for (const p of states(loaded)) {
      expect(p.currencyUnion).toBe(-1);
      expect(p.ideoSupport.length).toBe(IDEOLOGY_COUNT);
      expect(Number.isFinite(p.eco.rate)).toBe(true);
    }
    for (const { cur } of liveCurrencies(loaded)) expect(Number.isFinite(cur.value) && cur.value > 0).toBe(true);
  });
});
