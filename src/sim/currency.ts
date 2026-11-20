import { clamp } from '../core/math';
import { polityDisplayName, type Bloc, type Currency, type Polity } from './country';
import type { Simulation } from './Simulation';
import { eraOf } from './tech';
import { orgDe, orgDo } from './orgNames';

/**
 * Money between nations.
 *
 * Every country with coinage issues a currency (or shares one in a currency union). Its value in
 * international dollars moves every day: a trend set by the economy — inflation against the
 * world's, the central bank's interest rate, the trade balance, public debt, political stability,
 * wars and crises — plus day-to-day market noise that grows with uncertainty. Central banks set
 * their rates by a Taylor rule (fighting inflation, minding unemployment). The exchange rate feeds
 * back into the economy (econ.ts): a weak currency makes exports cheap and imports dear and pushes
 * prices up; a strong one does the opposite and attracts foreign investment.
 *
 * Histories: the value of each of the last ~400 days and of every month (for the charts of the
 * currency window).
 */

/** World averages of last month (inflation, growth): the yardstick for every currency. */
export interface WorldMacro {
  inflation: number;
  growth: number;
}

/** The currency a country actually uses (its own, or that of its currency union). */
export function currencyOf(sim: Simulation, p: Polity): Currency | null {
  if (p.currencyUnion >= 0) {
    const u = sim.blocs[p.currencyUnion];
    if (u && u.alive && u.currency) return u.currency;
  }
  return p.currency;
}

/** Every currency in circulation, with who issues it. */
export function liveCurrencies(sim: Simulation): { cur: Currency; issuer: string; countries: Polity[]; union: Bloc | null }[] {
  const out: { cur: Currency; issuer: string; countries: Polity[]; union: Bloc | null }[] = [];
  for (const b of sim.blocs) {
    if (!b.alive || !b.currency) continue;
    const countries = b.members.map((id) => sim.polities[id]).filter((p) => p && p.alive && p.currencyUnion === b.id);
    if (countries.length > 0) out.push({ cur: b.currency, issuer: b.name, countries, union: b });
  }
  for (const p of sim.polities) {
    if (!p.alive || !p.currency || p.currencyUnion >= 0) continue;
    out.push({ cur: p.currency, issuer: polityDisplayName(p), countries: [p], union: null });
  }
  return out;
}

/** Value now relative to a year ago (1 = unchanged; >1 appreciated). */
export function yearChange(cur: Currency): number {
  const m = cur.monthly;
  if (!m || m.length < 2) return 1;
  const ago = m[Math.max(0, m.length - 13)];
  return ago > 0 ? cur.value / ago : 1;
}

/** Change over the last n days (from the daily history). */
export function dayChange(cur: Currency, n = 1): number {
  const d = cur.daily;
  if (!d || d.length <= n) return 1;
  const ago = d[d.length - 1 - n];
  return ago > 0 ? cur.value / ago : 1;
}

/** Monthly: world inflation and growth (GDP-weighted), the yardstick of every currency. */
export function updateWorldMacro(sim: Simulation): void {
  let w = 0;
  let inf = 0;
  let gr = 0;
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3 || p.eco.gdp <= 0) continue;
    w += p.eco.gdp;
    inf += p.eco.gdp * p.eco.inflation;
    gr += p.eco.gdp * p.eco.growth;
  }
  sim.worldMacro = w > 0 ? { inflation: inf / w, growth: gr / w } : { inflation: 0.03, growth: 0.02 };
}

/**
 * Monthly, for each country: its central bank sets the interest rate (Taylor rule) — unless it
 * shares a currency, whose common central bank decides for all — and the fundamentals set the
 * trend and volatility of its own currency.
 */
export function currencyMonthly(sim: Simulation, p: Polity, tradeBal: number, debtRatio: number, atWar: boolean): void {
  const e = p.eco;
  const cap = sim.settlements[p.capital];
  const era = cap ? eraOf(cap.tech) : 0;
  const inUnion = p.currencyUnion >= 0 && !!sim.blocs[p.currencyUnion]?.alive && !!sim.blocs[p.currencyUnion]?.currency;
  // ── the central bank ──
  if (!inUnion) {
    if (era < 8) e.rate = 0.06; // money lenders, no central bank
    else {
      const target = clamp(0.01 + e.inflation + 0.5 * (e.inflation - 0.025) - 0.3 * (e.unemployment - 0.06) + (e.crisis > 0 ? -0.01 : 0), 0, 0.6);
      e.rate += (target - e.rate) * 0.2;
    }
    if (era >= 9 && p.stage >= 3 && Math.abs(e.rate - e.rateNews) >= 0.0125 && sim.day - e.rateNewsDay > 180) {
      const up = e.rate > e.rateNews;
      e.rateNews = e.rate;
      e.rateNewsDay = sim.day;
      if (cap) {
        sim.events.news(sim.day, 'economy', `O banco central de ${polityDisplayName(p)} ${up ? 'eleva' : 'reduz'} os juros para ${pct(e.rate)} ao ano${up ? ' para conter a inflação' : ' para estimular a economia'}.`, cap.x, cap.y, e.gdp > 5e11 ? 1 : 0, {
          country: p.id,
          headline: `${p.name} ${up ? 'sobe' : 'corta'} os juros`,
        });
      }
    }
  }
  // ── the currency's trend ──
  const cur = p.currency;
  if (!cur || inUnion) return;
  const w = sim.worldMacro;
  const realGap = e.rate - e.inflation - 0.02;
  const stability = (p.approval - 0.5) * 0.04 - p.unrest * 0.06 - (atWar ? 0.05 : 0) - (e.crisis > 0 ? 0.12 : 0);
  cur.drift = clamp((w.inflation - e.inflation + 0.35 * clamp(realGap, -0.2, 0.2) + 0.15 * tradeBal + stability + 0.3 * (e.growth - w.growth) - Math.max(0, debtRatio - 0.9) * 0.05) / 12, -0.5, 0.2);
  cur.vol = 0.0025 + 0.02 * p.unrest + (e.crisis > 0 ? 0.012 : 0) + 0.01 * Math.min(1, Math.abs(e.inflation)) + (atWar ? 0.006 : 0);
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1).replace('.', ',')}%`;
}

/** Monthly, for each currency union: its central bank and its currency, from the members together. */
export function unionMonthly(sim: Simulation): void {
  const w = sim.worldMacro;
  for (const b of sim.blocs) {
    if (!b.alive || !b.currency) continue;
    const members = b.members.map((id) => sim.polities[id]).filter((p) => p && p.alive && p.currencyUnion === b.id);
    if (members.length === 0) continue;
    let gdp = 0;
    let inf = 0;
    let unemp = 0;
    let growth = 0;
    let trade = 0;
    let unrest = 0;
    let crisis = 0;
    for (const p of members) {
      const g = Math.max(1, p.eco.gdp);
      gdp += g;
      inf += g * p.eco.inflation;
      unemp += g * p.eco.unemployment;
      growth += g * p.eco.growth;
      trade += p.eco.exports - p.eco.imports;
      unrest += g * p.unrest;
      if (p.eco.crisis > 0) crisis += g;
    }
    inf /= gdp;
    unemp /= gdp;
    growth /= gdp;
    unrest /= gdp;
    // One monetary policy for all: the members give up their own rates.
    const target = clamp(0.01 + inf + 0.5 * (inf - 0.025) - 0.3 * (unemp - 0.06), 0, 0.5);
    b.rate += (target - b.rate) * 0.2;
    for (const p of members) p.eco.rate = b.rate;
    const lastRate = b.rateNews ?? b.rate;
    if (Math.abs(b.rate - lastRate) >= 0.0125 && sim.day - (b.rateNewsDay ?? -1000) > 180) {
      const up = b.rate > lastRate;
      b.rateNews = b.rate;
      b.rateNewsDay = sim.day;
      const cap = sim.settlements[b.hq];
      if (cap) sim.events.news(sim.day, 'economy', `O banco central ${orgDo(b)} ${up ? 'eleva' : 'reduz'} os juros do ${b.currency.name} para ${pct(b.rate)} ao ano em todos os ${members.length} países membros.`, cap.x, cap.y, 1, { headline: `${b.acronym} ${up ? 'sobe' : 'corta'} os juros` });
    } else if (b.rateNews === undefined) b.rateNews = b.rate;
    const cur = b.currency;
    cur.drift = clamp((w.inflation - inf + 0.35 * clamp(b.rate - inf - 0.02, -0.2, 0.2) + 0.15 * (trade / gdp) - unrest * 0.06 - (crisis / gdp) * 0.12 + 0.3 * (growth - w.growth)) / 12, -0.5, 0.2);
    cur.vol = 0.002 + 0.015 * unrest + 0.01 * (crisis / gdp);
  }
}

/** A blow to a country's currency (default, crisis, scandal); a shared currency feels it in proportion. */
export function shockCurrency(sim: Simulation, p: Polity, factor: number): void {
  if (p.currencyUnion >= 0) {
    const b = sim.blocs[p.currencyUnion];
    if (b && b.alive && b.currency) {
      let total = 0;
      for (const id of b.members) {
        const m = sim.polities[id];
        if (m && m.alive && m.currencyUnion === b.id) total += Math.max(1, m.eco.gdp);
      }
      const share = Math.max(1, p.eco.gdp) / Math.max(1, total);
      b.currency.value *= 1 - (1 - factor) * share;
      return;
    }
  }
  if (p.currency) p.currency.value = clamp(p.currency.value * factor, 1e-6, 1e5);
}

/** Yearly: the end-of-year value of every currency (the long chart). */
export function currenciesYearly(sim: Simulation): void {
  for (const { cur } of liveCurrencies(sim)) {
    cur.history.push(cur.value);
    if (cur.history.length > 500) cur.history.shift();
  }
}

/** Daily: market moves around the trend; histories; big moves make the news. */
export function currenciesDaily(sim: Simulation): void {
  const rng = sim.rng;
  const monthEnd = sim.day % 30 === 0;
  for (const { cur, countries, union } of liveCurrencies(sim)) {
    const drift = cur.drift ?? 0;
    const vol = cur.vol ?? 0.003;
    cur.value = clamp(cur.value * Math.exp(drift / 30 + vol * rng.gauss() * 0.18), 1e-6, 1e5);
    if (!cur.daily) cur.daily = [];
    cur.daily.push(cur.value);
    if (cur.daily.length > 400) cur.daily.shift();
    if (!monthEnd) continue;
    if (!cur.monthly) cur.monthly = [];
    cur.monthly.push(cur.value);
    if (cur.monthly.length > 1200) cur.monthly.splice(0, cur.monthly.length - 1200);
    currencyNews(sim, cur, countries, union);
  }
}

function currencyNews(sim: Simulation, cur: Currency, countries: Polity[], union: Bloc | null): void {
  const main = countries.slice().sort((a, b) => b.eco.gdp - a.eco.gdp)[0];
  if (!main || main.stage < 3) return;
  const cap = sim.settlements[main.capital];
  if (!cap) return;
  const who = union ? `${orgDe(union)}` : `de ${polityDisplayName(main)}`;
  const m = cur.monthly ?? [];
  const month = m.length >= 2 ? cur.value / m[m.length - 2] : 1;
  const year = yearChange(cur);
  // All-time high: news when it beats the last record announced by a clear margin.
  if (cur.peak === undefined || cur.value > cur.peak) {
    const announced = cur.peakNews ?? cur.peak ?? cur.value;
    cur.peak = cur.value;
    if (cur.peakNews === undefined) {
      cur.peakNews = cur.value;
      cur.peakDay = sim.day;
    } else if (cur.value > announced * 1.12 && sim.day - (cur.peakDay ?? 0) > 1095) {
      cur.peakNews = cur.value;
      cur.peakDay = sim.day;
      sim.events.news(sim.day, 'economy', `${cap1(cur.name)} ${who} atinge a maior cotação de sua história: ${formatValue(cur.value)} dólares internacionais.`, cap.x, cap.y, 1, { country: main.id, headline: `${cap1(cur.name)}: recorde histórico` });
    }
  }
  if (month < 0.9) {
    sim.events.news(sim.day, 'economy', `${cap1(cur.name)} ${who} despenca ${Math.round((1 - month) * 100)}% em um mês.`, cap.x, cap.y, month < 0.8 ? 2 : 1, { country: main.id, headline: `Forte desvalorização: ${cur.name}` });
    if (month < 0.8) for (const p of countries) p.unrest = Math.min(1, p.unrest + 0.05);
  }
  if (year < 0.65 && sim.day - (cur.crisisDay ?? -10000) > 1095) {
    cur.crisisDay = sim.day;
    sim.events.news(sim.day, 'economy', `Crise cambial: ${cur.name} ${who} perdeu ${Math.round((1 - year) * 100)}% do valor em um ano. Importados disparam de preço e investidores fogem.`, cap.x, cap.y, 2, { country: main.id, headline: `Crise cambial ${who}` });
    for (const p of countries) if (p.eco.crisis === 0) p.eco.crisis = 6 + sim.rng.int(8);
  }
}

function cap1(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A value in international dollars, written short. */
export function formatValue(v: number): string {
  if (v >= 100) return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  if (v >= 1) return v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  return v.toLocaleString('pt-BR', { maximumSignificantDigits: 3 });
}

/** Stability of a currency (0 shaky … 1 rock-solid), for foreign investors. */
export function currencyStability(sim: Simulation, p: Polity): number {
  const cur = currencyOf(sim, p);
  if (!cur) return 0.5;
  const y = yearChange(cur);
  return clamp(1 - Math.abs(Math.log(y)) * 2 - (cur.vol ?? 0.003) * 15, 0, 1);
}
