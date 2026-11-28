import { clamp, clamp01 } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { relKey, type Polity } from './country';
import { NAME_STYLES, familyNameFor, makePlaceName } from './names';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import { chosenName } from './naming';
import type { Settlement } from './Settlement';
import { Tech, eraOf } from './tech';
import { countryProductivity } from './econ';
import { T, hasTrait } from './traits';
import { Job, Mem, Sex, TRAIT_COUNT, Trait } from './types';
import { IDEOLOGIES, privateEnterprise } from './ideology';
import { moneyScale } from './living';
import { currencyStability } from './currency';
import { jobSites, openForeignUnit, plantKindOf } from './business';

/**
 * Companies: independent firms that are founded by real people, hire workers, sell in their home
 * market and abroad, invest, compete for market share, buy rivals and go bankrupt.
 *
 * Every month each country's consumers spend a share of national income on each sector (more on
 * food when poor, more on technology and services when rich). Firms present in that market split
 * the formal part of it by competitiveness — quality, cost, scale, tariffs and home advantage.
 * Their sales become jobs and output in the cities where they operate, exports for their home
 * country and imports for the others. Losses accumulate into debt; too much debt is bankruptcy,
 * and the people who worked there lose their jobs.
 */

export const Sector = {
  FOOD: 0,
  CLOTHING: 1,
  CONSTRUCTION: 2,
  TRANSPORT: 3,
  MINING: 4,
  FINANCE: 5,
  ENERGY: 6,
  AUTO: 7,
  TELECOM: 8,
  HEALTH: 9,
  ENTERTAINMENT: 10,
  TECH: 11,
} as const;
export const SECTOR_COUNT = 12;

export interface SectorDef {
  id: number;
  name: string;
  unlock: number;
  /** Share of consumption at income 600 / 6 000 / 50 000 Int$ per person per year. */
  weights: [number, number, number];
  /** Labour productivity relative to the economy's average. */
  productivity: number;
  /** True when high-wage, high-skill countries have the cost edge (else low wages help). */
  skillIntensive: boolean;
  /** How much the market concentrates on the best firm (exponent of competitiveness). */
  concentration: number;
  /** Research intensity (quality gains per month invested). */
  rd: number;
  /** Jobs created per unit of sales, by profession. */
  jobs: [number, number][];
  /** Name patterns: {F} family name, {P} place name, {N} coined word. */
  names: string[];
}

export const SECTORS: SectorDef[] = [
  { id: 0, name: 'Alimentação', unlock: Tech.BANKING, weights: [0.3, 0.14, 0.06], productivity: 0.9, skillIntensive: false, concentration: 1.3, rd: 0.4, jobs: [[Job.WORKER, 0.55], [Job.DRIVER, 0.12], [Job.MERCHANT, 0.15], [Job.CLERK, 0.12], [Job.ENGINEER, 0.04], [Job.BUSINESS, 0.02]], names: ['{F} Alimentos', 'Fazendas {P}', '{N} Foods', 'Laticínios {P}', 'Moinhos {F}'] },
  { id: 1, name: 'Vestuário', unlock: Tech.BANKING, weights: [0.08, 0.06, 0.035], productivity: 0.7, skillIntensive: false, concentration: 1.4, rd: 0.4, jobs: [[Job.WORKER, 0.68], [Job.MERCHANT, 0.15], [Job.CLERK, 0.1], [Job.ARTIST, 0.05], [Job.BUSINESS, 0.02]], names: ['Têxtil {F}', '{N} Moda', 'Tecelagem {P}', '{F} & Filhos'] },
  { id: 2, name: 'Construção', unlock: Tech.BANKING, weights: [0.06, 0.08, 0.06], productivity: 0.8, skillIntensive: false, concentration: 1.2, rd: 0.3, jobs: [[Job.BUILDER, 0.7], [Job.ENGINEER, 0.1], [Job.DRIVER, 0.08], [Job.CLERK, 0.1], [Job.BUSINESS, 0.02]], names: ['Construtora {F}', '{P} Engenharia', 'Cimentos {P}', '{N} Obras'] },
  { id: 3, name: 'Transporte', unlock: Tech.BANKING, weights: [0.03, 0.06, 0.06], productivity: 1.1, skillIntensive: true, concentration: 1.6, rd: 0.4, jobs: [[Job.DRIVER, 0.6], [Job.WORKER, 0.15], [Job.CLERK, 0.15], [Job.ENGINEER, 0.08], [Job.BUSINESS, 0.02]], names: ['Companhia de Navegação {P}', '{P} Logística', 'Linhas {N}', 'Expresso {F}'] },
  { id: 4, name: 'Mineração', unlock: Tech.BANKING, weights: [0.02, 0.03, 0.02], productivity: 1.6, skillIntensive: true, concentration: 1.5, rd: 0.3, jobs: [[Job.MINER, 0.7], [Job.ENGINEER, 0.1], [Job.DRIVER, 0.1], [Job.CLERK, 0.08], [Job.BUSINESS, 0.02]], names: ['Mineradora {P}', '{N} Metais', 'Siderúrgica {P}', 'Minas {F}'] },
  { id: 5, name: 'Finanças', unlock: Tech.BANKING, weights: [0.01, 0.04, 0.07], productivity: 1.8, skillIntensive: true, concentration: 1.7, rd: 0.5, jobs: [[Job.CLERK, 0.7], [Job.BUSINESS, 0.15], [Job.PROGRAMMER, 0.05], [Job.MERCHANT, 0.1]], names: ['Banco {P}', 'Banco {F}', '{N} Seguros', 'Casa Bancária {F}'] },
  { id: 6, name: 'Energia', unlock: Tech.STEAM, weights: [0.02, 0.05, 0.04], productivity: 2.2, skillIntensive: true, concentration: 1.8, rd: 0.6, jobs: [[Job.WORKER, 0.4], [Job.ENGINEER, 0.25], [Job.MINER, 0.15], [Job.CLERK, 0.15], [Job.BUSINESS, 0.05]], names: ['Petro{P}', '{P} Energia', '{N} Elétrica', 'Companhia de Gás {P}'] },
  { id: 7, name: 'Automóveis', unlock: Tech.COMBUSTION, weights: [0.0, 0.045, 0.05], productivity: 1.4, skillIntensive: true, concentration: 1.9, rd: 1.2, jobs: [[Job.WORKER, 0.6], [Job.ENGINEER, 0.15], [Job.MERCHANT, 0.1], [Job.CLERK, 0.1], [Job.BUSINESS, 0.05]], names: ['{F} Motores', '{N} Automóveis', 'Veículos {P}', '{N} Motors'] },
  { id: 8, name: 'Comunicação', unlock: Tech.TELEGRAPH, weights: [0.0, 0.03, 0.05], productivity: 1.6, skillIntensive: true, concentration: 2.0, rd: 0.8, jobs: [[Job.ENGINEER, 0.25], [Job.CLERK, 0.3], [Job.ARTIST, 0.15], [Job.PROGRAMMER, 0.15], [Job.MERCHANT, 0.15]], names: ['{N} Telecom', 'Rede {N}', 'Rádio {P}', 'Telégrafos {P}'] },
  { id: 9, name: 'Saúde', unlock: Tech.VACCINES, weights: [0.015, 0.05, 0.1], productivity: 1.3, skillIntensive: true, concentration: 1.6, rd: 1.1, jobs: [[Job.DOCTOR, 0.35], [Job.SCIENTIST, 0.15], [Job.WORKER, 0.2], [Job.CLERK, 0.25], [Job.BUSINESS, 0.05]], names: ['Laboratórios {F}', '{N} Farmacêutica', 'Hospitais {P}', '{N} Saúde'] },
  { id: 10, name: 'Entretenimento', unlock: Tech.RADIO, weights: [0.0, 0.03, 0.06], productivity: 1.2, skillIntensive: true, concentration: 1.9, rd: 0.7, jobs: [[Job.ARTIST, 0.5], [Job.CLERK, 0.2], [Job.PROGRAMMER, 0.1], [Job.MERCHANT, 0.15], [Job.BUSINESS, 0.05]], names: ['Estúdios {N}', '{N} Entretenimento', '{P} Filmes', 'Rede {N} de Televisão'] },
  { id: 11, name: 'Tecnologia', unlock: Tech.COMPUTERS, weights: [0.0, 0.02, 0.09], productivity: 2.6, skillIntensive: true, concentration: 2.4, rd: 1.6, jobs: [[Job.PROGRAMMER, 0.45], [Job.ENGINEER, 0.2], [Job.SCIENTIST, 0.08], [Job.CLERK, 0.15], [Job.MERCHANT, 0.07], [Job.BUSINESS, 0.05]], names: ['{N}soft', '{N} Sistemas', '{N}tec', '{N} Digital', '{N} Computação'] },
];

export interface Company {
  id: number;
  name: string;
  sector: number;
  country: number;
  hq: number;
  founder: number;
  ceo: number;
  founded: number;
  alive: boolean;
  closed: number;
  /** Annual production capacity (Int$). */
  capacity: number;
  /** Competitiveness of products (≈0.5 … 4). */
  quality: number;
  cash: number;
  debt: number;
  /** Annualised figures from the last month. */
  revenue: number;
  profit: number;
  employees: number;
  marketValue: number;
  peakValue: number;
  /** Global share of its sector's formal market. */
  share: number;
  /** Countries where it sells through a local branch (home excluded). */
  branches: number[];
  /** Annual sales by country id (last month, annualised). */
  sales: Record<string, number>;
  /** Months in a row with unpayable debt. */
  distress: number;
  history: { day: number; text: string }[];
  /** Milestones already announced (bit mask). */
  milestones: number;
  renamed: boolean;
  // ── added by later versions (optional: older saves lack them) ──
  /** Owned by the state (nationalised, or founded by the government). */
  state?: boolean;
  /** Factories, offices, mines and labs in other cities and countries (drawn on the map). */
  plants?: Plant[];
  /** Capacity when the last facility opened. */
  plantCap?: number;
  /** Grade of the headquarters building: 0 offices, 1 head office, 2 tower or campus. */
  hqLevel?: number;
  /** Products launched (latest last). */
  products?: string[];
  /** Figures of a year and of a month ago, and records (for the business news). */
  prevEmployees?: number;
  prevValue?: number;
  lastValue?: number;
  recordRevenue?: number;
  /** In a financial crisis (announced), and the day of its last story. */
  crisis?: boolean;
  lastNews?: number;
  /** Leads its sector worldwide by revenue. */
  leader?: boolean;
}

/** A facility of a company outside its headquarters. */
export interface Plant {
  city: number;
  /** See PlantKind in business.ts. */
  kind: number;
  opened: number;
  /** Country where it stands. */
  country: number;
}

// ───────────────────────────── demand ─────────────────────────────

/** Share of consumption spent on a sector at a given income (log-linear interpolation). */
export function sectorWeight(def: SectorDef, income: number): number {
  const l = Math.log(Math.max(100, income));
  const a = Math.log(600);
  const b = Math.log(6000);
  const c = Math.log(50000);
  if (l <= a) return def.weights[0];
  if (l <= b) return def.weights[0] + ((def.weights[1] - def.weights[0]) * (l - a)) / (b - a);
  if (l <= c) return def.weights[1] + ((def.weights[2] - def.weights[1]) * (l - b)) / (c - b);
  return def.weights[2];
}

/** Share of a sector's market that formal companies serve (the rest is small local business). */
export function penetration(era: number, sector: number): number {
  const base = era >= 11 ? 0.82 : era >= 10 ? 0.66 : era >= 9 ? 0.42 : era >= 8 ? 0.16 : 0;
  return Math.min(0.95, base + (sector === Sector.TECH || sector === Sector.AUTO || sector === Sector.TELECOM ? 0.1 : 0));
}

function countryKnows(sim: Simulation, p: Polity, tech: number): boolean {
  const cap = sim.settlements[p.capital];
  return !!cap && cap.tech[tech] === 1;
}

// ───────────────────────────── names ─────────────────────────────

const COINED_A = ['Nova', 'Astra', 'Vero', 'Lumen', 'Orbi', 'Mega', 'Prima', 'Ultra', 'Vita', 'Terra', 'Aqua', 'Zeni', 'Cora', 'Nexa', 'Sola', 'Vexa', 'Kora', 'Omni', 'Alta', 'Brava'];
const COINED_B = ['tron', 'via', 'lux', 'com', 'gen', 'max', 'net', 'sys', 'dyn', 'flex', 'line', 'nova', 'tek', 'corp', 'cell', 'ia'];

function coined(sim: Simulation): string {
  return sim.rng.pick(COINED_A) + sim.rng.pick(COINED_B);
}

function companyName(sim: Simulation, def: SectorDef, p: Polity, hq: Settlement, founder: number): string {
  const style = NAME_STYLES[sim.cultures[p.culture].style];
  const chosen = chosenName(sim, 'companies', style.key);
  if (chosen) return chosen;
  const fam = founder >= 0 ? familyNameFor(style, sim.people.family[founder], false) : familyNameFor(style, sim.rng.int(style.family.length), false);
  for (let tries = 0; tries < 6; tries++) {
    const pattern = sim.rng.pick(def.names);
    const name = pattern
      .replace('{F}', fam)
      .replace('{P}', sim.rng.chance(0.5) ? hq.name : makePlaceName(style, sim.rng))
      .replace('{N}', coined(sim));
    if (!sim.companies.some((c) => c.alive && c.name === name)) return name;
  }
  return `${coined(sim)} ${def.name}`;
}

// ───────────────────────────── lifecycle ─────────────────────────────

function note(c: Company, day: number, text: string): void {
  c.history.push({ day, text });
  if (c.history.length > 30) c.history.shift();
}

function pickFounder(sim: Simulation, s: Settlement): number {
  const people = sim.people;
  let best = -1;
  let bestScore = -Infinity;
  for (const i of s.members) {
    const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
    if (age < 22 || age > 62 || (people.flags[i] & PFlag.RULER) !== 0) continue;
    const tb = i * TRAIT_COUNT;
    const sc = people.traits[tb + Trait.AMBITION] + people.traits[tb + Trait.INTELLECT] * 0.6 + people.traits[tb + Trait.COURAGE] * 0.3 + people.wealth[i] * 3 + sim.rng.float() * 40 + (hasTrait(people, i, T.AMBITIOUS) ? 40 : 0) + (hasTrait(people, i, T.CLEVER) ? 15 : 0);
    if (sc > bestScore) {
      bestScore = sc;
      best = i;
    }
  }
  if (best < 0 && s.aggPop() >= 2) {
    best = sim.materialize(s, sim.rng.range(26, 48), sim.rng.chance(0.62) ? Sex.MALE : Sex.FEMALE);
    if (best >= 0) people.traits[best * TRAIT_COUNT + Trait.AMBITION] = 50 + sim.rng.int(50);
  }
  return best;
}

function foundCompany(sim: Simulation, p: Polity, sector: number, demand: number, state = false): Company | null {
  // Most firms are born in the big cities.
  const cities = p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive && !s.nomadic && s.occupiedBy < 0);
  if (cities.length === 0) return null;
  const weights = cities.map((s) => Math.pow(s.population(), 1.15) * (s.id === p.capital ? 1.5 : 1));
  const k = sim.rng.weighted(weights);
  if (k < 0) return null;
  const hq = cities[k];
  const def = SECTORS[sector];
  // State companies are founded by the government, not by a person.
  const founder = state ? -1 : pickFounder(sim, hq);
  const people = sim.people;
  const hc = p.eco.humanCapital;
  const c: Company = {
    id: sim.companies.length,
    name: companyName(sim, def, p, hq, founder),
    sector,
    country: p.id,
    hq: hq.id,
    founder: founder >= 0 ? people.uid[founder] : 0,
    ceo: founder >= 0 ? people.uid[founder] : 0,
    founded: sim.day,
    alive: true,
    closed: 0,
    capacity: Math.max(2e5 * moneyScale(sim), demand * sim.rng.range(0.03, 0.09)),
    quality: clamp(0.8 + 0.25 * sim.rng.float() + 0.3 * hc, 0.6, 1.6),
    cash: demand * 0.01,
    debt: 0,
    revenue: 0,
    profit: 0,
    employees: 0,
    marketValue: 0,
    peakValue: 0,
    share: 0,
    branches: [],
    sales: {},
    distress: 0,
    history: [],
    milestones: 0,
    renamed: false,
    state,
    plants: [],
    hqLevel: 0,
    products: [],
  };
  sim.companies.push(c);
  if (founder >= 0) {
    if (people.job[founder] !== Job.BUSINESS) {
      if (people.job[founder] !== Job.NONE) hq.gap[people.job[founder]] += 1;
      people.job[founder] = Job.BUSINESS;
      people.jobSince[founder] = sim.day;
    }
    people.employer[founder] = c.id + 1;
    people.flags[founder] |= PFlag.NOTABLE;
    people.wealth[founder] += 20;
    people.remember(founder, Mem.FOUNDED_COMPANY, sim.day, c.id);
  }
  const who = state ? `o governo de ${p.name}` : founder >= 0 ? sim.personName(founder) : 'investidores locais';
  note(c, sim.day, `Fundada em ${hq.name} por ${who}.`);
  const intro = state ? `O governo de ${p.name} cria a estatal ${c.name}` : `${who} funda a ${c.name}`;
  sim.events.news(sim.day, 'company', `${intro}, empresa de ${def.name.toLowerCase()}, em ${hq.name} (${p.name}).`, hq.x, hq.y, 0, {
    company: c.id,
    country: p.id,
    person: c.founder,
    settlement: hq.id,
  });
  return c;
}

/** A new company of a sector in a country (the film and game studios of media.ts use it). */
export function foundCompanyOf(sim: Simulation, p: Polity, sector: number, demand: number): Company | null {
  return foundCompany(sim, p, sector, demand);
}

/** Closes a company: its workers lose their jobs. */
function closeCompany(sim: Simulation, c: Company, reason: string, buyer: Company | null): void {
  c.alive = false;
  c.closed = sim.day;
  const people = sim.people;
  let laidOff = 0;
  for (let i = 0; i < people.hi; i++) {
    if (!people.alive[i] || people.employer[i] !== c.id + 1) continue;
    if (buyer) {
      people.employer[i] = buyer.id + 1;
      continue;
    }
    people.employer[i] = 0;
    const s = sim.settlements[people.settlement[i]];
    if (s && people.job[i] !== Job.UNEMPLOYED && people.job[i] !== Job.RETIRED) {
      s.gap[people.job[i]] += 1;
      people.job[i] = Job.UNEMPLOYED;
      people.jobSince[i] = sim.day;
      people.remember(i, Mem.LOST_JOB, sim.day, c.id);
      people.grief[i] = Math.min(100, people.grief[i] + 20);
      laidOff++;
    }
  }
  const hq = sim.settlements[c.hq];
  const p = sim.polities[c.country];
  note(c, sim.day, reason);
  if (buyer) return;
  const jobs = Math.round(c.employees);
  sim.events.news(sim.day, 'company', `A ${c.name} (${SECTORS[c.sector].name.toLowerCase()}) vai à falência ${p ? `em ${p.name}` : ''}: ${jobs.toLocaleString('pt-BR')} empregos perdidos.${laidOff > 0 ? '' : ''}`, hq ? hq.x : 0, hq ? hq.y : 0, c.employees > 20000 ? 2 : 1, {
    company: c.id,
    country: c.country,
    headline: `${c.name} declara falência`,
  });
}

// ───────────────────────────── the monthly market ─────────────────────────────

interface CountryMarket {
  p: Polity;
  era: number;
  income: number;
  prod: number;
  demand: Float32Array;
  formal: Float32Array;
}

/** Per-country results written for the national accounts. */
export interface CompanyTotals {
  /** Output produced in the country by companies (Int$/yr). */
  production: number;
  exports: number;
  imports: number;
  jobs: number;
  /** Jobs by settlement id. */
  cityJobs: Map<number, number>;
  /** Jobs by profession in each settlement: settlement id → array (JOB_COUNT). */
  cityMix: Map<number, Float32Array>;
}

const SCORE = new Float32Array(1024);

/** One month of the world's corporate economy. */
export function companiesMonthly(sim: Simulation): Map<number, CompanyTotals> {
  const totals = new Map<number, CompanyTotals>();
  const markets: CountryMarket[] = [];
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3) continue;
    const cap = sim.settlements[p.capital];
    if (!cap) continue;
    const era = eraOf(cap.tech);
    const pop = Math.max(1, sim.countryPopulation(p));
    const income = p.eco.gdp / pop;
    const consumption = p.eco.gdp * 0.62 * (p.eco.crisis > 0 ? 0.86 : 1);
    const demand = new Float32Array(SECTOR_COUNT);
    const formal = new Float32Array(SECTOR_COUNT);
    for (const def of SECTORS) {
      if (!countryKnows(sim, p, def.unlock)) continue;
      demand[def.id] = consumption * sectorWeight(def, income);
      formal[def.id] = demand[def.id] * penetration(era, def.id);
    }
    markets.push({ p, era, income, prod: countryProductivity(p, era), demand, formal });
    totals.set(p.id, { production: 0, exports: 0, imports: 0, jobs: 0, cityJobs: new Map(), cityMix: new Map() });
  }
  const byId = new Map<number, CountryMarket>();
  for (const m of markets) byId.set(m.p.id, m);

  const alive = sim.companies.filter((c) => c.alive);
  const ms = moneyScale(sim);
  for (const c of alive) {
    c.sales = {};
    // Firms whose home country vanished move their seat to their largest market or close.
    if (!byId.has(c.country)) {
      const nc = c.branches.find((b) => byId.has(b));
      if (nc === undefined) {
        closeCompany(sim, c, 'O país-sede deixou de existir.', null);
        continue;
      }
      c.country = nc;
      c.branches = c.branches.filter((b) => b !== nc);
      const np = sim.polities[nc];
      c.hq = np.capital;
    }
  }
  const sectorTotal = new Float64Array(SECTOR_COUNT);

  // ── split each market among the firms present ──
  for (const m of markets) {
    const cid = m.p.id;
    for (let s = 0; s < SECTOR_COUNT; s++) {
      const formal = m.formal[s];
      if (formal <= 0) continue;
      const def = SECTORS[s];
      const present: Company[] = [];
      for (const c of alive) {
        if (!c.alive || c.sector !== s) continue;
        if (c.country !== cid && !c.branches.includes(cid)) continue;
        present.push(c);
      }
      if (present.length === 0) continue;
      let sum = 0;
      for (let k = 0; k < present.length && k < SCORE.length; k++) {
        const c = present[k];
        const home = byId.get(c.country);
        let score = c.quality;
        if (home && c.country !== cid) {
          const ratio = home.prod / Math.max(1, m.prod);
          score *= def.skillIntensive ? Math.pow(ratio, 0.3) : Math.pow(1 / ratio, 0.15);
          const rel = sim.relations.get(relKey(cid, c.country));
          if (rel && (rel.war || rel.embargo)) score = 0;
          else {
            score *= 1 - 0.35 * (1 - m.p.policy.tradeOpen);
            if (rel && rel.trade) score *= 1.15;
            if (sim.sameBloc(cid, c.country)) score *= 1.1;
          }
        } else score *= 1.35;
        score *= Math.pow(Math.max(1e5 * ms, c.capacity) / (1e6 * ms), 0.12);
        const v = Math.pow(Math.max(0, score), def.concentration);
        SCORE[k] = v;
        sum += v;
      }
      if (sum <= 0) continue;
      for (let k = 0; k < present.length && k < SCORE.length; k++) {
        const c = present[k];
        const sales = (formal * SCORE[k]) / sum;
        c.sales[cid] = (c.sales[cid] ?? 0) + sales;
      }
    }
  }

  // ── finances, jobs and growth of each firm ──
  for (const c of alive) {
    if (!c.alive) continue;
    const home = byId.get(c.country);
    if (!home) continue;
    const def = SECTORS[c.sector];
    let total = 0;
    for (const v of Object.values(c.sales)) total += v;
    // Capacity limits what can be sold.
    const fill = total > c.capacity ? c.capacity / total : 1;
    if (fill < 1) for (const k of Object.keys(c.sales)) c.sales[k] *= fill;
    const revenue = total * fill;
    const utilisation = revenue / Math.max(1, c.capacity);
    c.revenue = revenue;
    sectorTotal[c.sector] += revenue;
    const margin = 0.2 + 0.08 * (c.quality - 1) - (home.p.eco.crisis > 0 ? 0.05 : 0) - (c.state ? 0.03 : 0);
    const profitM = (revenue * margin) / 12 - (0.035 * c.capacity) / 12 - (c.debt * 0.06) / 12;
    c.profit = c.profit + (profitM * 12 - c.profit) * 0.3;
    c.cash += profitM * 0.7;
    if (c.cash < 0) {
      c.debt += -c.cash;
      c.cash = 0;
    } else if (c.debt > 0 && c.cash > 0) {
      const pay = Math.min(c.debt, c.cash * 0.3);
      c.debt -= pay;
      c.cash -= pay;
    }
    // Investment when the factories are busy.
    if (utilisation > 0.82 && c.cash > c.capacity * 0.02) {
      const invest = c.cash * 0.45;
      c.capacity += invest / 0.6;
      c.cash -= invest;
    } else if (utilisation < 0.45) {
      // Idle capacity is shut down to cut costs.
      c.capacity *= 0.985;
    }
    // Research keeps products competitive; rivals catch up with those who stop.
    const rd = (def.rd * (0.4 + home.p.eco.humanCapital) * clamp01(c.cash / Math.max(1, c.capacity * 0.05) + 0.2) * (c.state ? 0.75 : 1)) / 600;
    c.quality = clamp(c.quality * 0.9993 + rd, 0.4, 4.5);
    c.distress = c.debt > Math.max(revenue, c.capacity * 0.3) * 1.6 ? c.distress + 1 : Math.max(0, c.distress - 1);
    const growth = clamp(c.profit / Math.max(1, c.capacity), -0.3, 0.4);
    const pe = 10 + 30 * Math.max(0, growth) + (c.sector === Sector.TECH ? 12 : 0);
    c.marketValue = Math.max(0, c.profit * pe + c.cash - c.debt);
    c.peakValue = Math.max(c.peakValue, c.marketValue);
    // ── jobs where they produce and sell ──
    const homeTotals = totals.get(c.country) as CompanyTotals;
    const workersHome = home.prod * def.productivity;
    let employees = 0;
    for (const [k, v] of Object.entries(c.sales)) {
      const cid = Number(k);
      const local = cid === c.country ? v : v * 0.4;
      const exported = cid === c.country ? 0 : v * 0.6;
      const m = byId.get(cid);
      if (!m) continue;
      const tLocal = totals.get(cid) as CompanyTotals;
      // Local part: produced (and staffed) in the market country — at the headquarters and the
      // factories at home, at the local units abroad (or the capital when there are none).
      const localJobs = local / Math.max(1, m.prod * def.productivity);
      tLocal.production += local;
      tLocal.jobs += localJobs;
      const sites = jobSites(sim, c, cid);
      if (sites.length === 0) addJobs(tLocal, m.p.capital, localJobs, def);
      else for (const [city, share] of sites) addJobs(tLocal, city, localJobs * share, def);
      employees += localJobs;
      if (exported > 0) {
        const expJobs = exported / Math.max(1, workersHome);
        homeTotals.production += exported;
        homeTotals.exports += exported;
        homeTotals.jobs += expJobs;
        for (const [city, share] of jobSites(sim, c, c.country)) addJobs(homeTotals, city, expJobs * share, def);
        tLocal.imports += exported;
        employees += expJobs;
      }
    }
    c.employees = employees;
  }
  // Global market shares.
  for (const c of alive) if (c.alive) c.share = sectorTotal[c.sector] > 0 ? c.revenue / sectorTotal[c.sector] : 0;
  return totals;
}

function addJobs(t: CompanyTotals, city: number, jobs: number, def: SectorDef): void {
  t.cityJobs.set(city, (t.cityJobs.get(city) ?? 0) + jobs);
  let mix = t.cityMix.get(city);
  if (!mix) {
    mix = new Float32Array(31);
    t.cityMix.set(city, mix);
  }
  for (const [job, share] of def.jobs) mix[job] += jobs * share;
}

/** Yearly decisions: founding, expansion abroad, mergers, bankruptcies, records. */
export function companiesYearly(sim: Simulation): void {
  const rules = sim.config.rules;
  const markets = sim.polities.filter((p) => p.alive && p.stage >= 3 && p.eco.gdp > 0);
  // ── new firms ──
  let aliveCount = 0;
  for (const c of sim.companies) if (c.alive) aliveCount++;
  for (const p of markets) {
    if (aliveCount >= 420) break;
    const cap = sim.settlements[p.capital];
    if (!cap) continue;
    const era = eraOf(cap.tech);
    const pop = Math.max(1, sim.countryPopulation(p));
    const income = p.eco.gdp / pop;
    const consumption = p.eco.gdp * 0.62;
    for (const def of SECTORS) {
      if (!cap.tech[def.unlock]) continue;
      const demand = consumption * sectorWeight(def, income);
      const formal = demand * penetration(era, def.id);
      if (formal < 2e6 * moneyScale(sim)) continue;
      let present = 0;
      let served = 0;
      let homeFirms = 0;
      for (const c of sim.companies) {
        if (!c.alive || c.sector !== def.id) continue;
        if (c.country === p.id) homeFirms++;
        if (c.country === p.id || c.branches.includes(p.id)) {
          present++;
          served += c.sales[p.id] ?? 0;
        }
      }
      const gap = 1 - served / formal;
      const freedom = 0.6 + 0.6 * p.policy.tradeOpen;
      // Private founders need a market economy; planned economies found state companies instead.
      const enterprise = privateEnterprise(p);
      const planned = enterprise <= 0.05;
      const chance = (present === 0 ? 0.5 : 0.08 + 0.4 * clamp01(gap)) * freedom * (homeFirms >= 6 ? 0.1 : 1) * (planned ? 0.6 : enterprise);
      if (sim.rng.chance(chance)) {
        foundCompany(sim, p, def.id, demand, planned || (IDEOLOGIES[p.ideology]?.stateOwned ?? 0) >= 0.25 && (def.id === Sector.ENERGY || def.id === Sector.MINING) && sim.rng.chance(0.5));
        aliveCount++;
      }
    }
  }
  // ── strategy of existing firms ──
  const alive = sim.companies.filter((c) => c.alive);
  alive.sort((a, b) => b.revenue - a.revenue);
  for (const c of alive) {
    if (!c.alive) continue;
    const home = sim.polities[c.country];
    if (!home || !home.alive) continue;
    // Bankruptcy.
    if (c.distress >= 6 && (rules.economicCrises || c.revenue < 1e5 * moneyScale(sim))) {
      const buyer = alive.find((o) => o.alive && o !== c && o.sector === c.sector && o.cash > c.capacity * 0.15 && (o.country === c.country || o.branches.includes(c.country)));
      if (buyer && sim.rng.chance(0.5)) acquire(sim, buyer, c, true);
      else closeCompany(sim, c, 'Falência.', null);
      continue;
    }
    // Expansion abroad.
    const homeSales = c.sales[c.country] ?? 0;
    const plannedHome = privateEnterprise(home) <= 0.05;
    if (c.cash > c.revenue * 0.04 && (c.quality > 1.15 || c.share > 0.05) && homeSales > 0 && !plannedHome) {
      let best: Polity | null = null;
      let bestV = 0;
      for (const p of markets) {
        if (p.id === c.country || c.branches.includes(p.id)) continue;
        const rel = sim.relations.get(relKey(p.id, c.country));
        if (rel && (rel.war || rel.embargo || rel.opinion < -30)) continue;
        if (!countryKnowsPublic(sim, p, SECTORS[c.sector].unlock)) continue;
        // Planned economies do not let foreign firms in; investors prefer stable currencies.
        if (privateEnterprise(p) <= 0.05) continue;
        const v = p.eco.gdp * (rel && rel.trade ? 1.5 : 1) * (0.4 + p.policy.tradeOpen) * (0.6 + 0.8 * currencyStability(sim, p)) * (sim.sameBloc(p.id, c.country) ? 1.3 : 1) / (1 + sim.world.dist(sim.settlements[p.capital]?.x ?? 0, sim.settlements[p.capital]?.y ?? 0, sim.settlements[c.hq]?.x ?? 0, sim.settlements[c.hq]?.y ?? 0) / 400);
        if (v > bestV) {
          bestV = v;
          best = p;
        }
      }
      if (best && sim.rng.chance(0.35)) {
        c.branches.push(best.id);
        c.cash *= 0.85;
        openForeignUnit(sim, c, best.id);
        note(c, sim.day, `Abre filial em ${best.name}.`);
        const cap = sim.settlements[best.capital];
        if (c.revenue > 5e8 * moneyScale(sim) || c.branches.length === 1) {
          sim.events.news(sim.day, 'company', `A ${c.name}, de ${home.name}, chega a ${best.name} e abre sua ${c.branches.length}ª filial no exterior.`, cap ? cap.x : 0, cap ? cap.y : 0, c.revenue > 5e9 ? 1 : 0, { company: c.id, country: best.id });
        }
      }
    }
    // Mergers: the leader of a sector buys a smaller rival.
    if (c.cash > 0 && sim.rng.chance(0.12)) {
      const target = alive.find((o) => o.alive && o !== c && o.sector === c.sector && o.marketValue > 0 && o.marketValue < c.cash * 1.5 && o.revenue < c.revenue * 0.5 && (o.country === c.country || c.branches.includes(o.country)));
      if (target) acquire(sim, c, target, false);
    }
    // Founder retires or dies: a new chief executive.
    if (sim.people.slotOf(c.ceo) < 0 || (sim.day - c.founded) % (DAYS_PER_YEAR * 18) < DAYS_PER_YEAR && sim.rng.chance(0.1)) {
      const hq = sim.settlements[c.hq];
      if (hq) {
        const next = pickFounder(sim, hq);
        if (next >= 0) {
          c.ceo = sim.people.uid[next];
          sim.people.employer[next] = c.id + 1;
          if (sim.people.job[next] !== Job.BUSINESS) {
            hq.gap[sim.people.job[next]] += 1;
            sim.people.job[next] = Job.BUSINESS;
          }
          sim.people.flags[next] |= PFlag.NOTABLE;
        }
      }
    }
    milestones(sim, c);
  }
  // The world's largest company.
  if (alive.length > 0) {
    const top = alive.reduce((a, b) => (b.alive && b.marketValue > a.marketValue ? b : a), alive[0]);
    if (top.alive && sim.topCompany !== top.id && top.marketValue > 1e9 * moneyScale(sim)) {
      const prev = sim.companies[sim.topCompany];
      sim.topCompany = top.id;
      const hq = sim.settlements[top.hq];
      sim.events.news(sim.day, 'record', `A ${top.name} (${sim.polities[top.country]?.name ?? ''}) torna-se a empresa mais valiosa do mundo, avaliada em ${moneyShort(top.marketValue)}${prev && prev.alive ? `, superando a ${prev.name}` : ''}.`, hq ? hq.x : 0, hq ? hq.y : 0, 2, {
        company: top.id,
        country: top.country,
        headline: `${top.name} é a empresa mais valiosa do mundo`,
      });
    }
  }
}

function countryKnowsPublic(sim: Simulation, p: Polity, tech: number): boolean {
  return countryKnows(sim, p, tech);
}

function acquire(sim: Simulation, buyer: Company, target: Company, rescue: boolean): void {
  buyer.capacity += target.capacity * 0.8;
  buyer.cash -= Math.max(0, target.marketValue);
  if (buyer.cash < 0) {
    buyer.debt += -buyer.cash;
    buyer.cash = 0;
  }
  buyer.debt += target.debt * 0.5;
  for (const b of [target.country, ...target.branches]) if (b !== buyer.country && !buyer.branches.includes(b)) buyer.branches.push(b);
  // The buyer keeps the factories and offices of the firm it bought (its old head office too).
  buyer.plants = buyer.plants ?? [];
  const keep = [...(target.plants ?? []), { city: target.hq, kind: plantKindOf(target.sector), opened: sim.day, country: target.country }];
  for (const pl of keep) if (pl.city !== buyer.hq && !buyer.plants.some((q) => q.city === pl.city)) buyer.plants.push(pl);
  note(buyer, sim.day, `Compra a ${target.name}.`);
  closeCompany(sim, target, `Comprada pela ${buyer.name}.`, buyer);
  const hq = sim.settlements[buyer.hq];
  sim.events.news(
    sim.day,
    'company',
    rescue
      ? `À beira da falência, a ${target.name} é comprada pela concorrente ${buyer.name}; os empregos são mantidos.`
      : `A ${buyer.name} compra a concorrente ${target.name} e amplia seu domínio no setor de ${SECTORS[buyer.sector].name.toLowerCase()}.`,
    hq ? hq.x : 0,
    hq ? hq.y : 0,
    buyer.revenue > 2e9 ? 2 : 1,
    { company: buyer.id, country: buyer.country, headline: `${buyer.name} compra ${target.name}` },
  );
}

const MILESTONES = [1e9, 1e10, 1e11, 1e12];

function milestones(sim: Simulation, c: Company): void {
  for (let k = 0; k < MILESTONES.length; k++) {
    if ((c.milestones & (1 << k)) !== 0 || c.marketValue < MILESTONES[k]) continue;
    c.milestones |= 1 << k;
    const hq = sim.settlements[c.hq];
    note(c, sim.day, `Valor de mercado ultrapassa ${moneyShort(MILESTONES[k])}.`);
    if (k >= 1) {
      sim.events.news(sim.day, 'company', `A ${c.name} ultrapassa ${moneyShort(MILESTONES[k])} em valor de mercado e registra crescimento histórico.`, hq ? hq.x : 0, hq ? hq.y : 0, k >= 2 ? 2 : 1, {
        company: c.id,
        country: c.country,
        headline: `${c.name} supera ${moneyShort(MILESTONES[k])} em valor`,
      });
    }
  }
}

export function moneyShort(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e12) return `${sign}Int$ ${(a / 1e12).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} tri`;
  if (a >= 1e9) return `${sign}Int$ ${(a / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi`;
  if (a >= 1e6) return `${sign}Int$ ${(a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e3) return `${sign}Int$ ${(a / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  return `${sign}Int$ ${Math.round(a)}`;
}

/** Chooses an employer for a person who works in a company job in a given city. */
export function pickEmployer(sim: Simulation, s: Settlement, job: number): number {
  const candidates: Company[] = [];
  const weights: number[] = [];
  for (const c of sim.companies) {
    if (!c.alive) continue;
    const inCity = c.hq === s.id || (c.plants ?? []).some((pl) => pl.city === s.id) || (c.branches.includes(s.polity) && sim.polities[s.polity]?.capital === s.id);
    if (!inCity) continue;
    if (!SECTORS[c.sector].jobs.some(([j]) => j === job)) continue;
    candidates.push(c);
    weights.push(Math.max(1, c.employees));
  }
  if (candidates.length === 0) return -1;
  const k = sim.rng.weighted(weights);
  return k >= 0 ? candidates[k].id : -1;
}

/** Hires a person into a company (memory and employer). */
export function hire(sim: Simulation, slot: number, companyId: number): void {
  const people = sim.people;
  people.employer[slot] = companyId + 1;
  people.remember(slot, Mem.HIRED, sim.day, companyId);
}
