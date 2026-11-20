import { clamp, clamp01 } from '../core/math';
import { Deposit, DEPOSITS, FOOD_GROUP_COUNT } from '../world/resources';
import { TileFlag } from '../world/World';
import { DAYS_PER_YEAR, yearOf } from './Clock';
import type { CompanyTotals } from './companies';
import { Spend, isDemocracy, polityDisplayName, relKey, type Polity } from './country';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { ERA_PRODUCTIVITY, Tech, eraOf } from './tech';
import { COHORTS, JOB_COUNT, Job } from './types';
import { cityCap } from './rules';

/**
 * National economies.
 *
 * Output (GDP, in constant international dollars) is built bottom-up from what really happens in
 * each country: the food its farmers harvest, the minerals its mines extract, what its companies
 * sell at home and abroad, what the government spends, and the services all of that income buys.
 * Jobs follow output; people without one are unemployed or survive in the informal economy.
 * Taxes fund schools, hospitals, police, roads and the army — whose quality then feeds back into
 * productivity, health, crime and migration. Printing money to cover deficits brings inflation,
 * inflation weakens the currency, and too much debt ends in crisis.
 */

/** Farm-gate value of one ration of food (Int$). */
export const FOOD_PRICE = 25;

/** Value (Int$ per year) of fully exploiting one tile of a deposit at modern productivity. */
const MINE_VALUE: Record<number, number> = {
  [Deposit.IRON]: 30000,
  [Deposit.COPPER]: 40000,
  [Deposit.TIN]: 25000,
  [Deposit.GOLD]: 90000,
  [Deposit.SILVER]: 45000,
  [Deposit.COAL]: 45000,
  [Deposit.OIL]: 260000,
  [Deposit.GAS]: 140000,
  [Deposit.BAUXITE]: 45000,
  [Deposit.URANIUM]: 110000,
  [Deposit.LITHIUM]: 90000,
  [Deposit.NICKEL]: 40000,
  [Deposit.DIAMOND]: 120000,
  [Deposit.GEMS]: 50000,
  [Deposit.LIMESTONE]: 6000,
  [Deposit.SALT]: 9000,
  [Deposit.CLAY]: 3000,
};

/** Technology needed before a mineral is worth extracting. */
export function depositTech(dep: number): number {
  switch (dep) {
    case Deposit.COAL:
      return Tech.STEAM;
    case Deposit.OIL:
    case Deposit.GAS:
      return Tech.COMBUSTION;
    case Deposit.BAUXITE:
      return Tech.ELECTRICITY;
    case Deposit.URANIUM:
      return Tech.NUCLEAR;
    case Deposit.LITHIUM:
      return Tech.COMPUTERS;
    case Deposit.NICKEL:
      return Tech.STEEL;
    case Deposit.IRON:
      return Tech.IRON;
    case Deposit.TIN:
      return Tech.BRONZE;
    case Deposit.COPPER:
    case Deposit.GOLD:
    case Deposit.SILVER:
      return Tech.COPPER;
    default:
      return Tech.STONE_TOOLS;
  }
}

/** Minerals whose discovery is national news. */
const STRATEGIC = new Set<number>([Deposit.OIL, Deposit.GAS, Deposit.GOLD, Deposit.COAL, Deposit.URANIUM, Deposit.LITHIUM, Deposit.DIAMOND, Deposit.IRON, Deposit.BAUXITE]);

function eraScale(era: number): number {
  return ERA_PRODUCTIVITY[era] / ERA_PRODUCTIVITY[11];
}

/**
 * Output per worker-year (Int$) of a country: the frontier of its era, reached only by countries
 * with educated workers and good infrastructure — the main reason some nations are rich.
 */
export function countryProductivity(p: Polity, era: number): number {
  const e = p.eco;
  const capital = 0.55 * e.humanCapital + 0.45 * e.infrastructure;
  return ERA_PRODUCTIVITY[era] * (0.1 + 0.9 * Math.pow(clamp01(capital), 1.6)) * (e.crisis > 0 ? 0.93 : 1);
}

/** Value of minerals a settlement extracts per year; marks mines and announces discoveries. */
function settlementMining(sim: Simulation, p: Polity, s: Settlement, era: number): number {
  const c = s.catchment;
  if (!c) return 0;
  let value = 0;
  const scale = eraScale(era) * 2 + 0.002;
  for (let dep = 1; dep < DEPOSITS.length; dep++) {
    const rich = c.deposits[dep];
    if (rich <= 0 || !s.tech[depositTech(dep)]) continue;
    const tiles = rich / 255;
    value += tiles * MINE_VALUE[dep] * scale * sim.commodityPrice[dep] * (s.tech[Tech.STEAM] ? 1.5 : 1) * (s.tech[Tech.MECHANIZATION] ? 1.6 : 1);
    if ((p.knownDeposits & (1 << dep)) === 0) {
      p.knownDeposits |= 1 << dep;
      markMines(sim, s, dep);
      if (STRATEGIC.has(dep) && p.stage >= 3) {
        const def = DEPOSITS[dep];
        sim.events.news(sim.day, 'discovery', `Descoberta de ${def.name.toLowerCase()} em ${s.name} anima a economia de ${polityDisplayName(p)}.`, s.x, s.y, dep === Deposit.OIL || dep === Deposit.GOLD || dep === Deposit.URANIUM ? 2 : 1, {
          country: p.id,
          settlement: s.id,
          headline: `${p.name} descobre ${def.name.toLowerCase()}`,
        });
      }
    } else if (sim.rng.chance(0.02)) markMines(sim, s, dep);
  }
  return value;
}

/** Flags the deposit tiles of a mineral in a settlement's land as discovered and mined. */
function markMines(sim: Simulation, s: Settlement, dep: number): void {
  const world = sim.world;
  const r = Math.ceil(s.reach) + 1;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const i = y * world.w + (((cx + dx) % world.w) + world.w) % world.w;
      if (world.owner[i] !== s.id || world.deposit[i * 2] !== dep) continue;
      world.tileFlags[i] |= TileFlag.DISCOVERED | TileFlag.MINE;
    }
  }
  world.markDirty('deposit', cx - r, cy - r, cx + r, cy + r);
}

// ───────────────────────────── the national accounts ─────────────────────────────

const MIX = new Float32Array(JOB_COUNT);

/** One month of a country's economy. `corp` holds this month's company totals for the country. */
export function countryEconomyMonthly(sim: Simulation, p: Polity, corp: CompanyTotals | undefined): void {
  if (!p.alive || p.stage < 2) return;
  const cap = sim.settlements[p.capital];
  if (!cap) return;
  const era = eraOf(cap.tech);
  const e = p.eco;
  const pol = p.policy;
  const P = countryProductivity(p, era);

  // ── gather the cities ──
  const cities: Settlement[] = [];
  let pop = 0;
  let labor = 0;
  let agri = 0;
  let mining = 0;
  let urbanPop = 0;
  let damage = 0;
  let hungry = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive || s.occupiedBy >= 0) continue;
    cities.push(s);
    const n = s.population();
    pop += n;
    labor += s.econ.workers;
    agri += s.econ.foodOut * 12 * FOOD_PRICE * eraScaleFood(era);
    const m = settlementMining(sim, p, s, era);
    s.econ.mining = m;
    mining += m;
    if (n >= 5000) urbanPop += n;
    damage += s.damage * n;
    hungry += n * clamp01(0.9 - s.ration);
  }
  if (pop < 1 || cities.length === 0) return;
  damage /= pop;
  const urbanShare = urbanPop / pop;

  // ── government ──
  const collect = era >= 10 ? 0.92 : era >= 9 ? 0.8 : era >= 7 ? 0.6 : 0.45;
  const prevGdp = e.gdp > 0 ? e.gdp : pop * P * 0.5;
  let revenue = prevGdp * pol.tax * collect * (e.crisis > 0 ? 0.9 : 1);
  let debtRatio = e.debt / Math.max(1, prevGdp);
  // Before bankers and bond markets, rulers spend what they collect: chiefs and ancient kings have
  // no public debt to pile up. Medieval crowns borrow a little (mostly for wars); modern states
  // borrow freely — and those that over-borrow end up defaulting.
  const credit = era >= 8 ? 1 : era >= 7 ? 0.4 : 0;
  if (credit === 0 && e.debt > 0) e.debt *= 0.95;
  const rate = 0.03 + Math.min(0.12, Math.max(0, debtRatio - 0.6) * 0.08) + (e.crisis > 0 ? 0.03 : 0);
  const interest = e.debt * rate;
  const bias = credit * ((isDemocracy(p.gov) ? 0.07 : 0.03) + (sim.warStatus(p.id) !== 0 ? 0.15 : 0));
  const spending = revenue * (1 + bias) + interest;
  const deficit = spending - revenue;
  e.debt = Math.max(0, e.debt + (credit > 0 ? deficit / 12 : 0));
  if (debtRatio > 2.4) {
    // Sovereign default: creditors take a large loss and the country goes through a hard crisis.
    e.debt *= 0.35;
    debtRatio *= 0.35;
    if (p.currency) p.currency.value *= 0.6;
    sim.events.news(sim.day, 'economy', `${polityDisplayName(p)} não consegue pagar seus credores e declara moratória da dívida pública.`, cap.x, cap.y, 2, {
      country: p.id,
      headline: `${p.name} declara moratória`,
    });
    startCrisis(sim, p, 'moratória da dívida pública', 14);
  }
  e.revenue = revenue;
  e.spending = spending;
  e.deficit = deficit;
  const productive = Math.max(0, spending - interest);
  const govWage = P * 0.9;
  const govJobs = (productive * 0.6) / Math.max(1, govWage);
  const govVA = productive * 0.6;
  // Army: a peacetime force paid by the defence budget, plus conscripts and wartime mobilisation.
  const defense = productive * pol.spend[Spend.DEFENSE];
  let soldiersWanted = defense / Math.max(1, govWage * 1.7);
  if (era < 8) soldiersWanted = Math.max(soldiersWanted, pop * 0.01);
  if (pol.conscription) soldiersWanted += pop * 0.004;
  const atWar = sim.warStatus(p.id) !== 0;
  if (atWar) soldiersWanted = Math.max(soldiersWanted * 1.8, pop * 0.02);
  p.army.soldiers += (soldiersWanted - p.army.soldiers) * (atWar ? 0.25 : 0.08);
  p.army.soldiers = Math.max(0, Math.min(p.army.soldiers, pop * 0.12));

  // ── companies, public sector, local services and jobs ──
  // Formal jobs come from companies, the state and the mines; most of the remaining workforce
  // makes a living in local services and small businesses — fewer where the economy is weak.
  const comp = corp ? corp.production : 0;
  const compJobs = corp ? corp.jobs : 0;
  const miningJobs = mining / Math.max(1, P * 1.6);
  const atWarNow = sim.warStatus(p.id) !== 0;
  // Before mass industry nearly everyone works for themselves (crafts, trade, odd jobs).
  const selfEmployed = era < 10 ? 0.14 : 0;
  const absorb = clamp((0.62 + 0.36 * e.dev + 0.08 * urbanShare + selfEmployed - (e.crisis > 0 ? 0.14 : 0) - (atWarNow ? 0.05 : 0)) * (era >= 7 ? 1 : 0.75), 0.3, 0.985);
  const svcProductivity = P * (0.35 + 0.45 * e.dev);
  const formalJobs = compJobs + govJobs + miningJobs;
  let scale = 1;
  let servicesJobs = 0;
  let informal = 0;
  let unemployed = 0;
  if (formalJobs >= labor) scale = labor / Math.max(1, formalJobs);
  else {
    const rest = labor - formalJobs;
    servicesJobs = rest * absorb;
    const open = rest - servicesJobs;
    const informality = clamp(0.8 - e.dev, 0.05, 0.8);
    informal = open * informality;
    unemployed = open - informal;
  }
  const frictional = 0.025 + 0.03 * (1 - e.dev);
  const unemployment = clamp(unemployed / Math.max(1, labor) + frictional, 0.015, 0.9);
  const services = servicesJobs * svcProductivity;
  const informalOut = informal * P * 0.25;
  let gdp = agri + (mining + comp + govVA) * scale + services + informalOut;
  gdp *= 1 - 0.4 * damage;
  e.agri = agri;
  e.mining = mining * scale;
  e.industry = comp * scale;
  e.government = govVA * scale;
  e.services = services + informalOut;
  e.labor = labor;
  e.employed = Math.min(labor, formalJobs) + servicesJobs + informal;
  e.unemployment += (unemployment - e.unemployment) * 0.5;
  if (e.gdp > 0) {
    const monthly = gdp / e.gdp;
    const annual = clamp(Math.pow(monthly, 12) - 1, -0.6, 0.8);
    e.growth += (annual - e.growth) * 0.08;
  }
  e.gdp = e.gdp > 0 ? e.gdp + (gdp - e.gdp) * 0.5 : gdp;
  e.gdpPc = e.gdp / pop;
  const dev = e.dev;

  // ── trade ──
  e.exports = (corp ? corp.exports : 0) + e.mining * 0.35 + Math.max(0, e.foodBalance) * FOOD_PRICE;
  e.imports = (corp ? corp.imports : 0) + Math.max(0, -e.foodBalance) * FOOD_PRICE + (era >= 10 && (p.knownDeposits & (1 << Deposit.OIL)) === 0 ? e.gdp * 0.03 : 0);

  // ── prices, money and debt ──
  const shock = sim.oilShock > 0 && (p.knownDeposits & (1 << Deposit.OIL)) === 0 ? 0.06 : 0;
  const printing = pol.printing * Math.max(0, deficit) / Math.max(1, e.gdp);
  let target = 0.02 + printing * 6 + (atWar ? 0.05 : 0) + (e.crisis > 0 ? 0.04 : 0) + Math.max(0, 0.04 - e.unemployment) * 1.5 - Math.max(0, -e.growth) * 0.3 + shock;
  if (era < 7) target = 0.01 + printing * 2;
  e.inflation = clamp(e.inflation + (target - e.inflation) * 0.12, -0.05, 4);
  e.priceLevel *= 1 + e.inflation / 12;
  if (e.priceLevel > 1e6) {
    // Monetary reform: a new currency replaces the one inflation destroyed.
    e.priceLevel = 1;
    if (p.currency) p.currency.value = 1;
    sim.events.news(sim.day, 'economy', `${polityDisplayName(p)} corta zeros da moeda e lança um novo dinheiro após anos de hiperinflação.`, cap.x, cap.y, 1, { country: p.id, headline: `Reforma monetária em ${p.name}` });
  }
  if (p.currency) {
    const tradeBal = (e.exports - e.imports) / Math.max(1, e.gdp);
    const drift = (0.025 - e.inflation + 0.15 * tradeBal + (e.crisis > 0 ? -0.12 : 0)) / 12;
    p.currency.value = clamp(p.currency.value * Math.exp(drift), 1e-6, 1e4);
  }
  if (e.inflation > 0.5 && sim.rng.chance(0.08)) {
    sim.events.news(sim.day, 'economy', `A inflação dispara em ${p.name} e chega a ${Math.round(e.inflation * 100)}% ao ano; a ${p.currency?.name ?? 'moeda'} derrete.`, cap.x, cap.y, 2, {
      country: p.id,
      headline: `Hiperinflação em ${p.name}`,
    });
  }
  economicCycle(sim, p, debtRatio);

  // ── long-run capital: schools, hospitals, infrastructure ──
  // What the state spends on schools, hospitals and roads, as a share of national income:
  // about 4% of GDP pays for universal schooling, 6% for a full health system.
  const gdpNow = Math.max(1, e.gdp);
  const eduTarget = clamp01(((productive * pol.spend[Spend.EDUCATION]) / gdpNow / 0.04) * schoolingCeiling(cap));
  const healthTarget = clamp01(((productive * pol.spend[Spend.HEALTH]) / gdpNow / 0.06) * (era >= 9 ? 1 : 0.5));
  const infraTarget = clamp01((productive * pol.spend[Spend.INFRA]) / gdpNow / 0.035);
  e.humanCapital += (eduTarget - e.humanCapital) * 0.004;
  e.healthcare += (healthTarget - e.healthcare) * 0.01;
  e.infrastructure += (infraTarget * (1 - damage) - e.infrastructure) * 0.006;
  e.literacy += (eduTarget * 0.95 + (cap.tech[Tech.WRITING] ? 0.03 : 0) - e.literacy) * 0.01;
  e.literacy = clamp01(e.literacy);

  // ── development and life expectancy ──
  const incomeIdx = clamp01((Math.log(Math.max(100, e.gdpPc)) - Math.log(300)) / (Math.log(80000) - Math.log(300)));
  const med = medicineIndex(cap, e.healthcare);
  e.lifeExp = (27 + 57 * med) * (1 - 0.3 * hungry / pop);
  const lifeIdx = clamp01((e.lifeExp - 20) / 65);
  e.dev = Math.cbrt(Math.max(0.001, incomeIdx) * Math.max(0.001, lifeIdx) * Math.max(0.001, e.literacy));

  // ── the cities ──
  const capitalBonus = 1.6;
  let weightGov = 0;
  let weightSvc = 0;
  for (const s of cities) {
    const n = s.population();
    weightGov += n * (s.id === p.capital ? capitalBonus : 1);
    weightSvc += n * (n >= 5000 ? 1.5 : n >= 1000 ? 1 : 0.5);
  }
  const security = pol.spend[Spend.SECURITY];
  const welfarePc = (productive * pol.spend[Spend.WELFARE]) / pop;
  void weightSvc;
  for (const s of cities) {
    const n = s.population();
    const ce = s.econ;
    const cj = corp ? (corp.cityJobs.get(s.id) ?? 0) : 0;
    const gj = (govJobs * n * (s.id === p.capital ? capitalBonus : 1)) / Math.max(1, weightGov);
    const mj = ce.mining / Math.max(1, P * 1.6);
    const formalHere = (cj + gj + mj) * scale;
    // Big cities offer more chances than small towns.
    const localAbsorb = clamp(absorb + (n >= 100000 ? 0.03 : n < 5000 ? -0.05 : 0), 0.2, 0.99);
    const sj = Math.max(0, ce.workers - formalHere) * localAbsorb;
    const jobsHere = formalHere + sj;
    ce.jobs = jobsHere;
    ce.companyJobs = cj * scale;
    ce.govJobs = gj * scale;
    ce.labor = ce.workers;
    let u = frictional;
    let inf = 0;
    if (ce.workers > jobsHere) {
      const open = ce.workers - jobsHere;
      const informality = clamp(0.8 - dev, 0.05, 0.8);
      inf = open * informality;
      u = Math.max(frictional, (open - inf) / Math.max(1, ce.workers) + frictional);
    }
    ce.unemployment += (u - ce.unemployment) * 0.5;
    ce.informal = ce.workers > 0 ? inf / ce.workers : 0;
    const farmIncome = ce.foodOut * 12 * FOOD_PRICE * eraScaleFood(era);
    const wages = formalHere * P * 0.62 + sj * svcProductivity * 0.7 + inf * P * 0.2;
    ce.income = (farmIncome + wages + welfarePc * n * 0.6) / Math.max(1, n);
    ce.gdp = farmIncome + formalHere * P + sj * svcProductivity + inf * P * 0.25;
    const wealthRaw = clamp01((Math.log(Math.max(100, ce.income)) - Math.log(300)) / (Math.log(60000) - Math.log(300)));
    ce.wealth += (wealthRaw - ce.wealth) * 0.2;
    ce.slum = clamp01((0.45 - ce.wealth) * 1.6 * clamp01((n - 20000) / 200000) + ce.unemployment * 0.5) * (era >= 9 ? 1 : 0.3);
    ce.crime = clamp01(0.08 + ce.unemployment * 1.2 + (1 - ce.wealth) * 0.15 + ce.slum * 0.3 - security * 0.6 - e.infrastructure * 0.1);
    ce.safety = 1 - ce.crime;
    ce.health = clamp01(e.healthcare * 0.7 + med * 0.3 - s.crowding * 0.2);
    ce.medicine = med * (1 - 0.5 * s.damage);
    ce.education = clamp01(e.literacy * 0.6 + e.humanCapital * 0.4);
    ce.quality = clamp01((e.infrastructure * 0.4 + ce.health * 0.3 + ce.education * 0.3) * (1 - s.damage * 0.6));
    ce.happiness = clamp01(0.3 + 0.25 * ce.wealth + 0.15 * ce.safety + 0.15 * ce.quality - 0.6 * Math.max(0, 0.9 - s.ration) - ce.unemployment * 0.8 - s.damage * 0.3 + (s.epidemic ? -0.1 : 0));
    ce.attract = (0.2 + ce.income / Math.max(100, e.gdpPc)) * Math.pow(1 - ce.unemployment, 2) * (0.5 + ce.quality) * (0.6 + 0.4 * ce.safety) * (1 - s.damage * 0.7);
    buildJobMix(sim, p, s, era, cj * scale, corp, gj * scale, sj, mj * scale, inf, ce.workers);
  }
  migrate(sim, p, cities, era);
  e.foodBalance = 0;
  void hungry;
}

/** Food is worth more where it is scarce (pre-industrial cities pay dearly). */
function eraScaleFood(era: number): number {
  return era >= 9 ? 1.4 : era >= 7 ? 0.7 : 0.45;
}

/** Share of children that can attend school given the technology of the time. */
function schoolingCeiling(cap: Settlement): number {
  const k = cap.tech;
  if (k[Tech.COMPUTERS]) return 1;
  if (k[Tech.ELECTRICITY]) return 0.95;
  if (k[Tech.INDUSTRY]) return 0.8;
  if (k[Tech.PRINTING]) return 0.45;
  if (k[Tech.UNIVERSITY]) return 0.2;
  if (k[Tech.WRITING]) return 0.08;
  return 0;
}

/** 0..1: how much medicine (technology × health system) has tamed death. */
export function medicineIndex(cap: Settlement, healthcare: number): number {
  const k = cap.tech;
  let m = 0.05;
  if (k[Tech.WRITING]) m += 0.03;
  if (k[Tech.UNIVERSITY]) m += 0.04;
  if (k[Tech.SCIENCE]) m += 0.05;
  if (k[Tech.VACCINES]) m += 0.3;
  if (k[Tech.ANTIBIOTICS]) m += 0.3;
  if (k[Tech.GREEN_REVOLUTION]) m += 0.05;
  if (k[Tech.COMPUTERS]) m += 0.05;
  return clamp01(m * (0.6 + 0.4 * healthcare) + 0.12 * healthcare);
}

/** What the non-farm workers of a city do (the plan individuals follow when choosing a job). */
function buildJobMix(
  sim: Simulation,
  p: Polity,
  s: Settlement,
  era: number,
  compJobs: number,
  corp: CompanyTotals | undefined,
  govJobs: number,
  svcJobs: number,
  mineJobs: number,
  informal: number,
  workers: number,
): void {
  const mix = MIX;
  mix.fill(0);
  const pol = p.policy;
  // Companies.
  const cm = corp ? corp.cityMix.get(s.id) : undefined;
  if (cm && compJobs > 0) {
    let tot = 0;
    for (let j = 0; j < JOB_COUNT; j++) tot += cm[j];
    if (tot > 0) for (let j = 0; j < JOB_COUNT; j++) mix[j] += (cm[j] / tot) * compJobs;
  }
  // Public sector: teachers, doctors, police, soldiers, builders, civil servants.
  if (govJobs > 0) {
    const sp = pol.spend;
    const soldiersHere = Math.min(govJobs * 0.8, p.army.soldiers * (s.population() / Math.max(1, sim.countryPopulation(p))));
    const rest = Math.max(0, govJobs - soldiersHere);
    const nonDef = 1 - sp[Spend.DEFENSE] + 1e-6;
    mix[Job.SOLDIER] += soldiersHere;
    mix[era >= 7 ? Job.TEACHER : Job.SCHOLAR] += (rest * sp[Spend.EDUCATION]) / nonDef;
    mix[era >= 9 ? Job.DOCTOR : Job.HEALER] += (rest * sp[Spend.HEALTH]) / nonDef;
    mix[Job.POLICE] += (rest * sp[Spend.SECURITY]) / nonDef;
    mix[Job.BUILDER] += (rest * sp[Spend.INFRA]) / nonDef;
    mix[Job.CLERK] += (rest * sp[Spend.WELFARE]) / nonDef;
    mix[Job.POLITICIAN] += rest * 0.004;
  }
  // Local services: shops, transport, crafts, housing.
  if (svcJobs > 0) {
    if (era >= 9) {
      mix[Job.MERCHANT] += svcJobs * 0.38;
      mix[Job.DRIVER] += svcJobs * (era >= 10 ? 0.14 : 0.08);
      mix[Job.WORKER] += svcJobs * 0.18;
      mix[Job.CLERK] += svcJobs * 0.16;
      mix[Job.ARTIST] += svcJobs * 0.04;
      mix[Job.BUILDER] += svcJobs * 0.1;
    } else {
      mix[Job.ARTISAN] += svcJobs * 0.42;
      mix[Job.MERCHANT] += svcJobs * (s.tech[Tech.COINAGE] ? 0.28 : 0.08);
      mix[Job.SMITH] += svcJobs * (s.tech[Tech.IRON] ? 0.08 : 0.02);
      mix[Job.BUILDER] += svcJobs * 0.12;
      mix[Job.DRIVER] += svcJobs * (s.tech[Tech.WHEEL] ? 0.05 : 0);
      mix[Job.WORKER] += svcJobs * 0.05;
    }
  }
  mix[Job.MINER] += mineJobs;
  mix[era >= 9 ? Job.MERCHANT : Job.ARTISAN] += informal * 0.5;
  mix[Job.WORKER] += informal * 0.5;
  let used = 0;
  for (let j = 0; j < JOB_COUNT; j++) used += mix[j];
  if (era >= 8 && workers > used) mix[Job.UNEMPLOYED] += workers - used;
  let tot = 0;
  for (let j = 0; j < JOB_COUNT; j++) tot += mix[j];
  const out = s.econ.jobMix;
  if (tot <= 0) {
    out.fill(0);
    return;
  }
  for (let j = 0; j < JOB_COUNT; j++) out[j] = mix[j] / tot;
}

/** Recessions and debt crises (with contagion through trade). */
function economicCycle(sim: Simulation, p: Polity, debtRatio: number): void {
  const e = p.eco;
  const cap = sim.settlements[p.capital];
  if (!cap) return;
  if (e.crisis > 0) {
    e.crisis--;
    if (e.crisis === 0) {
      sim.events.news(sim.day, 'economy', `${p.name} sai da recessão; a economia volta a crescer.`, cap.x, cap.y, 1, { country: p.id, headline: `${p.name} sai da crise` });
    }
    return;
  }
  if (!sim.config.rules.economicCrises || eraOf(cap.tech) < 8) return;
  const risk = 0.0012 * (1 + 4 * Math.max(0, debtRatio - 0.9) + (e.inflation > 0.2 ? 3 : 0) + (e.growth > 0.07 ? 2 : 0));
  if (!sim.rng.chance(risk)) return;
  startCrisis(sim, p, debtRatio > 1 ? 'dívida pública' : e.inflation > 0.2 ? 'inflação descontrolada' : e.growth > 0.07 ? 'estouro de uma bolha especulativa' : 'queda da confiança dos investidores');
}

export function startCrisis(sim: Simulation, p: Polity, cause: string, months = 0): void {
  const e = p.eco;
  const cap = sim.settlements[p.capital];
  if (!cap || e.crisis > 0) return;
  e.crisis = months > 0 ? months : 8 + sim.rng.int(14);
  e.gdp *= 0.95;
  if (p.currency) p.currency.value *= 0.8;
  p.approval = Math.max(0.05, p.approval - 0.1);
  sim.events.news(sim.day, 'economy', `Crise econômica atinge ${polityDisplayName(p)}, provocada por ${cause}. Empresas cortam vagas e o desemprego sobe.`, cap.x, cap.y, e.gdp > 1e10 ? 2 : 1, {
    country: p.id,
    headline: `Crise econômica em ${p.name}`,
  });
  // Contagion to close trading partners.
  if (e.power > 8) {
    for (const o of sim.polities) {
      if (!o.alive || o === p || o.eco.crisis > 0) continue;
      const rel = sim.relations.get(relKey(o.id, p.id));
      if (rel && rel.trade && sim.rng.chance(0.25)) {
        o.eco.crisis = 4 + sim.rng.int(8);
        o.eco.gdp *= 0.97;
      }
    }
  }
}

// ───────────────────────────── migration ─────────────────────────────

/** Moves `n` people of the statistical population (mostly young adults with children). */
export function moveCrowd(from: Settlement, to: Settlement, n: number): number {
  const w = [0.6, 0.5, 0.4, 1.4, 1.6, 1.4, 1, 0.7, 0.5, 0.3, 0.2, 0.15, 0.1, 0.05, 0.03, 0.02];
  let tot = 0;
  for (let b = 0; b < COHORTS; b++) tot += from.agg[b] * w[b];
  if (tot <= 0) return 0;
  const k = Math.min(1, n / tot);
  let moved = 0;
  for (let b = 0; b < COHORTS; b++) {
    const m = Math.min(from.agg[b], from.agg[b] * w[b] * k);
    from.agg[b] -= m;
    to.agg[b] += m;
    moved += m;
  }
  return moved;
}

/** People leave poor, jobless places for cities with work: urbanisation and its reverse. */
function migrate(sim: Simulation, p: Polity, cities: Settlement[], era: number): void {
  if (cities.length < 2) return;
  const rate = era >= 10 ? 0.004 : era >= 9 ? 0.003 : era >= 7 ? 0.0012 : 0.0004;
  let avg = 0;
  let pop = 0;
  for (const s of cities) {
    const n = s.population();
    avg += s.econ.attract * n;
    pop += n;
  }
  avg /= Math.max(1, pop);
  if (avg <= 0) return;
  const dests: Settlement[] = [];
  const weights: number[] = [];
  const cap = cityCap(sim.config.rules);
  for (const s of cities) {
    if (s.econ.attract > avg * 1.05 && !s.nomadic && s.population() < cap * 0.97) {
      dests.push(s);
      weights.push((s.econ.attract - avg) * Math.pow(s.population(), 0.6));
    }
  }
  if (dests.length === 0) return;
  let wsum = 0;
  for (const v of weights) wsum += v;
  for (const s of cities) {
    if (s.nomadic || s.econ.attract >= avg * 0.92) continue;
    const n = s.population();
    const out = n * rate * clamp((avg - s.econ.attract) / avg, 0, 1);
    if (out < 0.5 || s.aggPop() < out * 2) continue;
    for (let k = 0; k < dests.length; k++) {
      const d = dests[k];
      if (d === s) continue;
      moveCrowd(s, d, (out * weights[k]) / wsum);
    }
  }
}

// ───────────────────────────── world markets ─────────────────────────────

/**
 * Monthly: food moves inside each country from cities with surpluses to those short of it, and
 * across borders between trading nations; mineral prices follow world supply and demand.
 */
export function worldMarketsMonthly(sim: Simulation): void {
  const exporters: { p: Polity; amount: number }[] = [];
  const importers: { p: Polity; amount: number }[] = [];
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 2) continue;
    const cap = sim.settlements[p.capital];
    if (!cap || !(cap.tech[Tech.COINAGE] || p.stage >= 3)) continue;
    const bal = nationalFoodMarket(sim, p, cap);
    if (bal > 0) exporters.push({ p, amount: bal });
    else if (bal < 0) importers.push({ p, amount: -bal });
  }
  // International trade in food.
  for (const imp of importers) {
    for (const ex of exporters) {
      if (imp.amount <= 0) break;
      if (ex.amount <= 0) continue;
      const rel = sim.relations.get(relKey(imp.p.id, ex.p.id));
      if (rel && (rel.war || rel.embargo)) continue;
      const capI = sim.settlements[imp.p.capital];
      const capE = sim.settlements[ex.p.capital];
      if (!capI || !capE) continue;
      const canShip = capI.tech[Tech.NAVIGATION] || capE.tech[Tech.NAVIGATION] || sim.world.dist(capI.x, capI.y, capE.x, capE.y) < 150;
      if (!canShip) continue;
      const open = Math.min(imp.p.policy.tradeOpen, ex.p.policy.tradeOpen) + (rel && rel.trade ? 0.3 : 0);
      const q = Math.min(imp.amount, ex.amount) * clamp01(open);
      if (q <= 0) continue;
      takeFood(sim, ex.p, q);
      giveFood(sim, imp.p, q * 0.9);
      imp.amount -= q;
      ex.amount -= q;
      ex.p.eco.foodBalance += q * 12;
      imp.p.eco.foodBalance -= q * 12;
    }
  }
  // Mineral prices: demand grows with industry, supply with mines.
  let industry = 0;
  for (const p of sim.polities) if (p.alive) industry += p.eco.industry;
  const supply = new Float64Array(DEPOSITS.length);
  for (const p of sim.polities) {
    if (!p.alive) continue;
    for (let dep = 1; dep < DEPOSITS.length; dep++) if (p.knownDeposits & (1 << dep)) supply[dep] += 1;
  }
  for (let dep = 1; dep < DEPOSITS.length; dep++) {
    const demand = 1 + industry / 1e12;
    const target = clamp(Math.pow(demand / Math.max(1, supply[dep]), 0.25), 0.4, 3);
    sim.commodityPrice[dep] += (target * (dep === Deposit.OIL && sim.oilShock > 0 ? 2.2 : 1) - sim.commodityPrice[dep]) * 0.05;
  }
  if (sim.oilShock > 0) sim.oilShock--;
}

/** Redistributes food inside a country; returns the national surplus (+) or shortfall (−) per month. */
function nationalFoodMarket(sim: Simulation, p: Polity, cap: Settlement): number {
  const sellers: { s: Settlement; amount: number }[] = [];
  const buyers: { s: Settlement; amount: number }[] = [];
  let surplus = 0;
  let deficit = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive || s.occupiedBy >= 0 || s.travel) continue;
    s.foodTrade = 0;
    const need = Math.max(1, s.econ.need);
    const stock = s.totalFood();
    const keep = need * (s.econ.foodOut > need * 1.2 ? 2.5 : 4);
    if (stock > keep) {
      sellers.push({ s, amount: stock - keep });
      surplus += stock - keep;
    } else if (stock < need * 2) {
      buyers.push({ s, amount: need * 2 - stock });
      deficit += need * 2 - stock;
    }
  }
  const k = cap.tech;
  const efficiency = 0.72 + (k[Tech.WHEEL] ? 0.05 : 0) + (k[Tech.RAILWAY] ? 0.08 : 0) + (k[Tech.COMBUSTION] ? 0.06 : 0) + (k[Tech.NAVIGATION] ? 0.03 : 0);
  const moved = Math.min(surplus, deficit / efficiency);
  // Scarcity signal: farmers plant more when the cities go hungry.
  const index = clamp((deficit + 1) / (surplus + 1), 0.5, 8);
  p.eco.foodIndex += (index - p.eco.foodIndex) * 0.25;
  if (moved > 0) {
    for (const sl of sellers) {
      const take = (moved * sl.amount) / surplus;
      takeFromStock(sl.s, take);
      sl.s.foodTrade -= take;
    }
    for (const b of buyers) {
      const give = (moved * efficiency * b.amount) / deficit;
      addToStock(b.s, give, sellers.length > 0 ? sellers[0].s : b.s);
      b.s.foodTrade += give;
    }
  }
  return surplus - moved - Math.max(0, deficit - moved * efficiency);
}

function takeFromStock(s: Settlement, amount: number): void {
  const tot = s.totalFood();
  if (tot <= 0) return;
  const k = Math.min(1, amount / tot);
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) s.food[fg] *= 1 - k;
}

function addToStock(s: Settlement, amount: number, model: Settlement): void {
  const tot = model.totalFood();
  if (tot <= 0) {
    s.food[0] += amount;
    return;
  }
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) s.food[fg] += (amount * model.food[fg]) / tot;
}

function takeFood(sim: Simulation, p: Polity, amount: number): void {
  let tot = 0;
  for (const id of p.settlements) tot += sim.settlements[id]?.totalFood() ?? 0;
  if (tot <= 0) return;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s) takeFromStock(s, (amount * s.totalFood()) / tot);
  }
}

function giveFood(sim: Simulation, p: Polity, amount: number): void {
  const list = p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive);
  let need = 0;
  for (const s of list) need += Math.max(0, s.econ.need * 2 - s.totalFood());
  if (need <= 0) return;
  for (const s of list) {
    const want = Math.max(0, s.econ.need * 2 - s.totalFood());
    if (want > 0) addToStock(s, (amount * want) / need, s);
  }
}

// ───────────────────────────── yearly accounts ─────────────────────────────

/** End-of-year: history for charts, world rankings and "new world power" news. */
export function economyYearEnd(sim: Simulation): void {
  const alive = sim.polities.filter((p) => p.alive && p.stage >= 3);
  let world = 0;
  for (const p of alive) world += p.eco.gdp;
  alive.sort((a, b) => b.eco.gdp - a.eco.gdp);
  const year = yearOf(sim.day);
  alive.forEach((p, rank) => {
    p.eco.power = world > 0 ? clamp((p.eco.gdp / world) * 100 * 3 + p.army.strength / 1e6, 0, 100) : 0;
    p.eco.history.push({ year, gdp: p.eco.gdp, gdpPc: p.eco.gdpPc, unemployment: p.eco.unemployment, inflation: p.eco.inflation, pop: sim.countryPopulation(p) });
    if (p.eco.history.length > 120) p.eco.history.shift();
    if (rank === 0 && p.rankGdp !== 0 && world > 0 && alive.length >= 3 && p.eco.gdp > 1e9) {
      const cap = sim.settlements[p.capital];
      sim.events.news(sim.day, 'economy', `${polityDisplayName(p)} torna-se a maior economia do mundo, com PIB de ${Math.round(p.eco.gdp / 1e9).toLocaleString('pt-BR')} bilhões de dólares internacionais.`, cap ? cap.x : 0, cap ? cap.y : 0, 3, {
        country: p.id,
        headline: `${p.name} é a nova potência econômica mundial`,
      });
    }
    p.rankGdp = rank;
  });
  void DAYS_PER_YEAR;
}
