import { clamp } from '../core/math';
import type { Rng } from '../core/rng';

/**
 * Countries and the institutions around them.
 *
 * A polity starts as a band of foragers and, as its settlements grow and its knowledge
 * accumulates, becomes a tribe, a chiefdom, a kingdom — and eventually a nation-state with
 * provinces, a currency, a budget, an army, political parties and diplomatic relations.
 * All of that lives here as plain data (serialisable with the rest of the save); the behaviour
 * is in politics.ts, econ.ts, diplomacy.ts and war.ts.
 */

export const Gov = {
  BAND: 0,
  TRIBE: 1,
  CHIEFDOM: 2,
  MONARCHY: 3,
  CONST_MONARCHY: 4,
  PRES_REPUBLIC: 5,
  PARL_REPUBLIC: 6,
  DICTATORSHIP: 7,
  JUNTA: 8,
} as const;

export const GOV_NAMES = [
  'Conselho de anciãos',
  'Conselho tribal',
  'Chefatura',
  'Monarquia absoluta',
  'Monarquia constitucional',
  'República presidencialista',
  'República parlamentarista',
  'Ditadura',
  'Junta militar',
];

export function isDemocracy(gov: number): boolean {
  return gov === Gov.CONST_MONARCHY || gov === Gov.PRES_REPUBLIC || gov === Gov.PARL_REPUBLIC;
}

export function isAutocracy(gov: number): boolean {
  return gov === Gov.MONARCHY || gov === Gov.DICTATORSHIP || gov === Gov.JUNTA;
}

export const POLITY_STAGES = ['Bando', 'Tribo', 'Chefatura', 'Reino'];

/** Policy spending areas (shares of the budget). */
export const SPENDING = ['Saúde', 'Educação', 'Infraestrutura', 'Segurança', 'Defesa', 'Assistência social'];
export const Spend = { HEALTH: 0, EDUCATION: 1, INFRA: 2, SECURITY: 3, DEFENSE: 4, WELFARE: 5 } as const;

export interface FlagDesign {
  /** See FLAG_PATTERNS. */
  pattern: number;
  colors: [number, number, number][];
  /** See FLAG_EMBLEMS (0 = none). */
  emblem: number;
  emblemColor: [number, number, number];
}

export const FLAG_PATTERNS = ['Três faixas horizontais', 'Três faixas verticais', 'Duas faixas horizontais', 'Duas faixas verticais', 'Cruz nórdica', 'Cantão', 'Diagonal', 'Disco central', 'Borda', 'Triângulo na haste', 'Quartos', 'Listras'];
export const FLAG_EMBLEMS = ['Nenhum', 'Estrela', 'Círculo', 'Sol', 'Losango', 'Cruz', 'Lua crescente', 'Torre', 'Folha'];

export interface Currency {
  name: string;
  plural: string;
  symbol: string;
  code: string;
  /** Value of one unit in international dollars. */
  value: number;
  /** Value at the end of each of the last years (for charts). */
  history: number[];
  founded: number;
  /** Value on each of the last ~400 days and at the end of every month (for the charts). */
  daily?: number[];
  monthly?: number[];
  /** Expected monthly change (log) from the economy, and the day-to-day volatility. */
  drift?: number;
  vol?: number;
  /** All-time high and the day it was announced; day of the last currency crisis. */
  peak?: number;
  peakNews?: number;
  peakDay?: number;
  crisisDay?: number;
}

export interface CountryEconomy {
  /** Gross domestic product, international dollars per year. */
  gdp: number;
  gdpPc: number;
  /** Annual real growth (smoothed). */
  growth: number;
  /** Annual inflation. */
  inflation: number;
  priceLevel: number;
  unemployment: number;
  labor: number;
  employed: number;
  exports: number;
  imports: number;
  agri: number;
  mining: number;
  industry: number;
  services: number;
  government: number;
  revenue: number;
  spending: number;
  debt: number;
  deficit: number;
  /** 0..100: share of world output, scaled. */
  power: number;
  /** Development index 0..1 (income, health, education). */
  dev: number;
  lifeExp: number;
  /** Share of adults with at least basic schooling. */
  literacy: number;
  /** Months left of an ongoing economic crisis. */
  crisis: number;
  /** Food produced minus food needed (rations per year). */
  foodBalance: number;
  /** Long-run human capital built by education spending (0..1). */
  humanCapital: number;
  /** Long-run infrastructure stock (0..1). */
  infrastructure: number;
  /** Health system quality (0..1). */
  healthcare: number;
  /** Year-end history for charts. */
  history: { year: number; gdp: number; gdpPc: number; unemployment: number; inflation: number; pop: number }[];
  /** National food scarcity: >1 means cities are short of food (farmers respond by planting more). */
  foodIndex: number;
  /** Central bank interest rate (annual), and the rate last announced in the news (and when). */
  rate: number;
  rateNews: number;
  rateNewsDay: number;
  /** Months left of a general strike. */
  strike: number;
  /** Months left of the boost of a great event hosted (World Cup: tourism, tickets). */
  event: number;
}

export function emptyEconomy(): CountryEconomy {
  return {
    gdp: 0, gdpPc: 0, growth: 0, inflation: 0.02, priceLevel: 1, unemployment: 0.05, labor: 0, employed: 0, exports: 0, imports: 0,
    agri: 0, mining: 0, industry: 0, services: 0, government: 0, revenue: 0, spending: 0, debt: 0, deficit: 0, power: 0, dev: 0,
    lifeExp: 30, literacy: 0, crisis: 0, foodBalance: 0, humanCapital: 0, infrastructure: 0.05, healthcare: 0.05, history: [], foodIndex: 1,
    rate: 0.04, rateNews: 0.04, rateNewsDay: -100000, strike: 0, event: 0,
  };
}

export interface Policy {
  /** Tax revenue as a share of GDP the government aims for. */
  tax: number;
  /** Budget shares (see SPENDING), summing to 1. */
  spend: number[];
  /** 0 closed / protectionist … 1 free trade. */
  tradeOpen: number;
  /** 0 none … 1 strong environmental protection. */
  environment: number;
  /** 0 closed borders … 1 open borders. */
  immigration: number;
  /** Compulsory military service. */
  conscription: boolean;
  /** Share of the deficit paid by printing money (0..1). */
  printing: number;
}

export function defaultPolicy(): Policy {
  return { tax: 0.12, spend: [0.12, 0.1, 0.2, 0.2, 0.3, 0.08], tradeOpen: 0.5, environment: 0.1, immigration: 0.4, conscription: false, printing: 0.1 };
}

export interface Army {
  soldiers: number;
  /** Combat strength = soldiers × technology × training × morale. */
  strength: number;
  /** 0..1 war weariness. */
  exhaustion: number;
  casualties: number;
  /** Quality of weapons and armour (material tier 0…7, see equipment.ts). */
  gear: number;
}

export interface Polity {
  id: number;
  name: string;
  color: [number, number, number];
  capital: number;
  culture: number;
  founded: number;
  /** 0 band, 1 tribe, 2 chiefdom, 3 state (form given by `gov`). */
  stage: number;
  settlements: number[];
  alive: boolean;
  chronicle: { day: number; text: string }[];
  // ── nation-state ──
  gov: number;
  /** Full name chosen by the player (overrides the automatic "Reino de …"). */
  customTitle: string;
  flag: FlagDesign;
  /** uid of the head of state or government (0 = the capital's leader). */
  ruler: number;
  rulerSince: number;
  /** Family (lineage) index of the ruling house in monarchies, or -1. */
  dynasty: number;
  provinces: number[];
  currency: Currency | null;
  eco: CountryEconomy;
  policy: Policy;
  parties: number[];
  /** Party in government (-1 none). */
  ruling: number;
  nextElection: number;
  lastElection: number;
  /** Popular approval of the government 0..1. */
  approval: number;
  /** 0..1 — risk of revolts, coups and secession. */
  unrest: number;
  army: Army;
  /** Army groups raised so far (for their names: 1st, 2nd army…). */
  armiesRaised?: number;
  /** Settlements this country considers its own (lost in wars). */
  claims: number[];
  /** Days of the last major decisions, to pace them. */
  lastPolicyDay: number;
  lastWarDay: number;
  /** Index into world rankings of the previous year (for "becomes a world power" news). */
  rankGdp: number;
  /** Number of terms served by the current ruler. */
  terms: number;
  /** Founding "independence" day for countries born from secession. */
  independence: number;
  /** Country that this one became independent from (-1 none). */
  parentCountry: number;
  /** Bit mask of mineral types (Deposit ids) this country has found and exploits. */
  knownDeposits: number;
  /** Islands and continents (landmass ids) this people knows, reached by its explorers. */
  knownLands: number[];
  /** International organisation whose common currency it uses (−1: its own currency). */
  currencyUnion: number;
  /** Ideology of the government (index into IDEOLOGIES in ideology.ts, −1 none) and since when. */
  ideology: number;
  ideoSince: number;
  /** Support of the population for each ideology (shares summing to 1). */
  ideoSupport: number[];
  /** Wealth inequality (Gini 0…1) measured yearly. */
  gini: number;
  /** Soldiers lost, civilians killed, cities taken: memory of wars against each country (id → grievance). */
  grievances: Record<string, number>;
  /** Day the people became a nation on the map (0 = not yet). */
  nationDay: number;
}

export interface Province {
  id: number;
  country: number;
  name: string;
  capital: number;
  settlements: number[];
  governor: number;
  founded: number;
  alive: boolean;
  unrest: number;
}

export interface Party {
  id: number;
  country: number;
  name: string;
  short: string;
  color: [number, number, number];
  /** Economic axis −1 (left) … +1 (right). */
  econ: number;
  /** Social axis −1 (progressive) … +1 (conservative). */
  social: number;
  green: boolean;
  nationalist: boolean;
  founded: number;
  leader: number;
  /** Share of parliament seats after the last election. */
  seats: number;
  /** Vote share at the last election. */
  lastVote: number;
  alive: boolean;
}

export interface Relation {
  /** −100 … +100. */
  opinion: number;
  trade: boolean;
  alliance: boolean;
  /** War id the two are fighting (0 = at peace). */
  war: number;
  embargo: boolean;
  /** No new war before this day (after a peace treaty). */
  truceUntil: number;
  since: number;
}

export interface War {
  id: number;
  name: string;
  attackers: number[];
  defenders: number[];
  start: number;
  end: number;
  cause: string;
  /** Settlement id → occupying country id. */
  occupied: Record<string, number>;
  /** Soldiers and civilians killed, by country id. */
  casualties: Record<string, number>;
  /** −1 … +1 (positive: attackers winning). */
  score: number;
  status: 'ativa' | 'encerrada';
  result: string;
  battles: number;
  /** Losses of each side since the last monthly reckoning (army groups, sieges). */
  lossA?: number;
  lossD?: number;
}

/**
 * An international organisation (born from the economic and military blocs of earlier versions):
 * members, treaties that deepen with time, a seat, a history — and possibly a common currency.
 */
export interface Bloc {
  id: number;
  name: string;
  kind: 'economico' | 'militar';
  members: number[];
  founded: number;
  alive: boolean;
  /** Short name (letters of the name). */
  acronym: string;
  /** City hosting its headquarters (settlement id). */
  hq: number;
  goals: string[];
  treaties: OrgTreaties;
  /** Common currency (a currency union), if the members adopted one. */
  currency: Currency | null;
  /** Interest rate of the common central bank (and the rate last announced, and when). */
  rate: number;
  rateNews?: number;
  rateNewsDay?: number;
  /** Countries that asked to join and wait for a decision. */
  applicants: number[];
  history: { day: number; text: string }[];
  /** Ideology most members share (index into IDEOLOGIES, −1 none). */
  ideology: number;
}

export interface OrgTreaties {
  freeTrade: boolean;
  customsUnion: boolean;
  freeMovement: boolean;
  jointFund: boolean;
  commonCurrency: boolean;
  mutualDefense: boolean;
}

// ───────────────────────────── naming ─────────────────────────────

export function isEmpire(p: Polity): boolean {
  return p.gov === Gov.MONARCHY && p.settlements.length >= 25;
}

export function isFederal(p: Polity): boolean {
  return p.provinces.length >= 8 && (p.gov === Gov.PRES_REPUBLIC || p.gov === Gov.PARL_REPUBLIC);
}

/** Full name of a country ("Reino de Kasha", "República de Kasha", "Tribo Kasha"). */
export function polityDisplayName(p: Polity): string {
  if (p.customTitle) return p.customTitle;
  if (p.stage < 3) {
    const stage = POLITY_STAGES[p.stage];
    return p.stage >= 2 ? `${stage} de ${p.name}` : `${stage} ${p.name}`;
  }
  switch (p.gov) {
    case Gov.MONARCHY:
      return isEmpire(p) ? `Império de ${p.name}` : `Reino de ${p.name}`;
    case Gov.CONST_MONARCHY:
      return `Reino de ${p.name}`;
    case Gov.PRES_REPUBLIC:
      return isFederal(p) ? `República Federativa de ${p.name}` : `República de ${p.name}`;
    case Gov.PARL_REPUBLIC:
      return isFederal(p) ? `Federação de ${p.name}` : `República de ${p.name}`;
    case Gov.DICTATORSHIP:
      return `Estado de ${p.name}`;
    case Gov.JUNTA:
      return `República de ${p.name}`;
    default:
      return p.name;
  }
}

/** Title of the head of state or government. */
export function headTitle(p: Polity, female: boolean): string {
  const g = female ? 1 : 0;
  const titles: [string, string][] = [
    ['Ancião', 'Anciã'],
    ['Chefe tribal', 'Chefe tribal'],
    ['Grande chefe', 'Grande chefe'],
    isEmpire(p) ? ['Imperador', 'Imperatriz'] : ['Rei', 'Rainha'],
    ['Primeiro-ministro', 'Primeira-ministra'],
    ['Presidente', 'Presidenta'],
    ['Primeiro-ministro', 'Primeira-ministra'],
    ['Ditador', 'Ditadora'],
    ['General presidente', 'General presidenta'],
  ];
  const gov = p.stage < 3 ? p.stage : p.gov;
  return titles[clamp(gov, 0, titles.length - 1)][g];
}

/** Title of a city's leader in the country's era and form of government. */
export function mayorTitle(p: Polity | undefined, female: boolean, era: number): string {
  if (era >= 9 || (p && p.stage >= 3 && !isAutocracy(p.gov) && era >= 7)) return female ? 'Prefeita' : 'Prefeito';
  if (era >= 7) return female ? 'Senhora local' : 'Senhor local';
  if (p && p.stage >= 2) return female ? 'Chefe local' : 'Chefe local';
  return female ? 'Anciã' : 'Ancião';
}

// ───────────────────────────── flags ─────────────────────────────

const FLAG_COLORS: [number, number, number][] = [
  [200, 16, 46], [0, 56, 168], [0, 122, 61], [255, 205, 0], [255, 255, 255], [20, 20, 20], [0, 150, 214], [242, 124, 0],
  [120, 18, 50], [0, 84, 64], [98, 38, 140], [214, 170, 48], [174, 28, 40], [40, 82, 148], [12, 140, 90],
];

function nearestFlagColor(c: [number, number, number]): number {
  let best = 0;
  let bd = Infinity;
  for (let k = 0; k < FLAG_COLORS.length; k++) {
    const f = FLAG_COLORS[k];
    const d = (f[0] - c[0]) ** 2 + (f[1] - c[1]) ** 2 + (f[2] - c[2]) ** 2;
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

/** A flag built from the country's map colour and a classic layout. */
export function generateFlag(rng: Rng, mapColor: [number, number, number]): FlagDesign {
  const main = nearestFlagColor(mapColor);
  const picks = [main];
  while (picks.length < 3) {
    const k = rng.int(FLAG_COLORS.length);
    if (!picks.includes(k)) picks.push(k);
  }
  // White or gold often separates two strong colours.
  if (rng.chance(0.45)) picks[1] = rng.chance(0.7) ? 4 : 3;
  const colors = picks.map((k) => FLAG_COLORS[k].slice() as [number, number, number]);
  const pattern = rng.int(12);
  const emblem = rng.chance(0.55) ? 1 + rng.int(8) : 0;
  const emblemColor = (rng.chance(0.5) ? [255, 255, 255] : rng.chance(0.5) ? [255, 205, 0] : colors[2].slice()) as [number, number, number];
  return { pattern, colors, emblem, emblemColor };
}

// ───────────────────────────── currencies ─────────────────────────────

/** Currency nouns by naming style (see names.ts NAME_STYLES keys). */
const CURRENCY_NOUNS: Record<string, [string, string, string][]> = {
  lusitano: [['real', 'reais', 'R'], ['cruzado', 'cruzados', 'Cz'], ['escudo', 'escudos', 'Es']],
  castelhano: [['peso', 'pesos', '₱'], ['real', 'reales', 'R'], ['dobrão', 'dobrões', 'D']],
  anglo: [['libra', 'libras', '£'], ['coroa', 'coroas', 'C'], ['xelim', 'xelins', 'S']],
  germanico: [['marco', 'marcos', 'M'], ['táler', 'táleres', 'T'], ['florim', 'florins', 'ƒ']],
  eslavo: [['rublo', 'rublos', '₽'], ['grívnia', 'grívnias', '₴'], ['zlóti', 'zlótis', 'zł']],
  nordico: [['coroa', 'coroas', 'kr'], ['marco', 'marcos', 'mk']],
  arabe: [['dinar', 'dinares', 'DN'], ['dirham', 'dirhams', 'DH']],
  persa: [['rial', 'riais', 'Rl'], ['toman', 'tomans', 'T']],
  indiano: [['rupia', 'rupias', '₹'], ['taka', 'takas', '৳']],
  chines: [['yuan', 'yuans', '¥'], ['tael', 'taéis', 'T']],
  japones: [['iene', 'ienes', '円'], ['ryo', 'ryos', 'R']],
  coreano: [['won', 'wons', '₩'], ['hwan', 'hwans', 'H']],
  ioruba: [['naira', 'nairas', '₦'], ['cedi', 'cedis', '₵']],
  banto: [['xelim', 'xelins', 'Sh'], ['kwacha', 'kwachas', 'K'], ['rand', 'rands', 'R']],
  andino: [['sol', 'soles', 'S/'], ['peso', 'pesos', '$']],
  polinesio: [['tala', 'talas', 'T'], ['paanga', 'paangas', 'T$']],
  helenico: [['dracma', 'dracmas', '₯'], ['óbolo', 'óbolos', 'O']],
  turquico: [['lira', 'liras', '₺'], ['akçe', 'akçes', 'A']],
};

export function createCurrency(rng: Rng, styleKey: string, countryName: string, day: number): Currency {
  const list = CURRENCY_NOUNS[styleKey] ?? [['moeda', 'moedas', 'M']];
  const [name, plural, symbol] = rng.pick(list);
  const letters = countryName.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase();
  const code = (letters.slice(0, 2) + name.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().charAt(0)).padEnd(3, 'X');
  return { name: `${name} de ${countryName}`, plural, symbol, code, value: 0.5 + rng.float() * 2, history: [], founded: day };
}

// ───────────────────────────── parties ─────────────────────────────

interface PartyTemplate {
  names: string[];
  econ: number;
  social: number;
  green?: boolean;
  nationalist?: boolean;
  color: [number, number, number];
}

const PARTY_TEMPLATES: PartyTemplate[] = [
  { names: ['Partido Socialista', 'Frente Popular', 'Partido Comunista', 'Esquerda Unida'], econ: -0.85, social: -0.5, color: [196, 32, 40] },
  { names: ['Partido Social-Democrata', 'Partido Trabalhista', 'Aliança Progressista'], econ: -0.45, social: -0.35, color: [226, 80, 80] },
  { names: ['Partido do Centro', 'Movimento Democrático', 'União Democrática'], econ: 0, social: 0, color: [240, 170, 40] },
  { names: ['Partido Liberal', 'Partido Republicano', 'Renovação Liberal'], econ: 0.55, social: -0.3, color: [40, 140, 220] },
  { names: ['Partido Conservador', 'União Conservadora', 'Partido Popular'], econ: 0.5, social: 0.6, color: [30, 70, 160] },
  { names: ['Frente Nacional', 'Partido Nacionalista', 'Movimento Patriótico'], econ: 0.2, social: 0.85, nationalist: true, color: [90, 60, 40] },
  { names: ['Partido Verde', 'Movimento Ecologista', 'Aliança Verde'], econ: -0.3, social: -0.55, green: true, color: [40, 160, 70] },
];

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^(de|do|da|dos|das)$/i.test(w))
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

/** A spread of parties covering the ideological spectrum of a new democracy. */
export function makeParties(rng: Rng, country: Polity, firstId: number, day: number, count: number): Party[] {
  const order = [1, 3, 4, 2, 0, 5, 6];
  const out: Party[] = [];
  for (let k = 0; k < count && k < order.length; k++) {
    const tpl = PARTY_TEMPLATES[order[k]];
    const base = rng.pick(tpl.names);
    const name = `${base} de ${country.name}`;
    out.push({
      id: firstId + k,
      country: country.id,
      name,
      short: initials(base) + country.name.charAt(0).toUpperCase(),
      color: tpl.color,
      econ: clamp(tpl.econ + (rng.float() - 0.5) * 0.2, -1, 1),
      social: clamp(tpl.social + (rng.float() - 0.5) * 0.2, -1, 1),
      green: !!tpl.green,
      nationalist: !!tpl.nationalist,
      founded: day,
      leader: 0,
      seats: 0,
      lastVote: 0,
      alive: true,
    });
  }
  return out;
}

/** Name of an ideology from its position. */
export function ideologyName(econ: number, social: number, green = false, nationalist = false): string {
  if (green) return 'Ambientalismo';
  if (nationalist) return 'Nacionalismo';
  if (econ < -0.65) return 'Socialismo';
  if (econ < -0.25) return social > 0.3 ? 'Trabalhismo conservador' : 'Social-democracia';
  if (econ <= 0.25) return social > 0.4 ? 'Democracia cristã' : 'Centrismo';
  if (social > 0.35) return 'Conservadorismo';
  return 'Liberalismo';
}

export function relKey(a: number, b: number): number {
  return a < b ? a * 65536 + b : b * 65536 + a;
}
