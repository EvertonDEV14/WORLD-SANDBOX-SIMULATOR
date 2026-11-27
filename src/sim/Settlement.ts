import { ANIMAL_COUNT, CROP_COUNT, DEPOSIT_COUNT, FOOD_GROUP_COUNT } from '../world/resources';
import { TECH_COUNT } from './tech';
import { BUILDING_COUNT, BUILDINGS, COHORTS, GOOD_COUNT, JOB_COUNT } from './types';
export { POLITY_STAGES, type Polity } from './country';

/**
 * What a settlement can draw from the land it works. Recomputed once a year (or when it moves).
 */
export interface Catchment {
  /** Land tiles owned. */
  tiles: number;
  /** Wild-stock cells touched by the territory and the sustainable yield (rations/year) they hold for us. */
  cells: Int32Array;
  cellPlants: Float32Array;
  cellGame: Float32Array;
  plantsMSY: number;
  gameMSY: number;
  fishMSY: number;
  /** Farmable tiles, best first, with their yield (rations per fully cultivated tile per year). */
  arable: Int32Array;
  arableYield: Float32Array;
  /** Tiles each arable entry stands for (large territories are surveyed on a coarser grid). */
  arableWeight: Float32Array;
  /** Sum of arable tiles (weighted). */
  arableTiles: number;
  /** Share of farm output by food group. */
  cropMix: Float32Array;
  /** Fibre crops available (cotton). */
  fibre: boolean;
  /** Grazing capacity in livestock units. */
  pasture: number;
  /** Forest tiles available for logging, nearest first. */
  woodTiles: Int32Array;
  /** Each wood tile stands for a stride×stride block (large territories are sampled). */
  woodStride: number;
  wood: number;
  /** 0..1 availability of workable stone and clay. */
  stone: number;
  clay: number;
  /** Summed richness per mineral inside the territory. */
  deposits: Float32Array;
  freshWater: boolean;
  coastal: boolean;
  /** Largest river size byte in the territory. */
  river: number;
  /** Normal plant growth factor per calendar month (0..1). */
  grow: Float32Array;
  growSum: number;
  tMean: number;
  tCold: number;
  tWarm: number;
  precip: number;
}

export function emptyCatchment(): Catchment {
  return {
    tiles: 0,
    cells: new Int32Array(0),
    cellPlants: new Float32Array(0),
    cellGame: new Float32Array(0),
    plantsMSY: 0,
    gameMSY: 0,
    fishMSY: 0,
    arable: new Int32Array(0),
    arableYield: new Float32Array(0),
    arableWeight: new Float32Array(0),
    arableTiles: 0,
    cropMix: new Float32Array(FOOD_GROUP_COUNT),
    fibre: false,
    pasture: 0,
    woodTiles: new Int32Array(0),
    woodStride: 1,
    wood: 0,
    stone: 0,
    clay: 0,
    deposits: new Float32Array(DEPOSIT_COUNT),
    freshWater: false,
    coastal: false,
    river: 0,
    grow: new Float32Array(12),
    growSum: 0,
    tMean: 10,
    tCold: 0,
    tWarm: 20,
    precip: 600,
  };
}

/** Tallies gathered from individuals as each one takes their monthly turn. */
export interface Tally {
  /** Effective labour offered per job (skill- and health-weighted worker equivalents). */
  labor: Float32Array;
  /** Head count per job. */
  heads: Float32Array;
  people: number;
  adults: number;
  children: number;
  elders: number;
  /** Food demand in rations per month. */
  need: number;
  moodSum: number;
  healthSum: number;
  openSum: number;
  /** Individuals who would like to leave. */
  restless: number;
}

export function emptyTally(): Tally {
  return {
    labor: new Float32Array(JOB_COUNT),
    heads: new Float32Array(JOB_COUNT),
    people: 0,
    adults: 0,
    children: 0,
    elders: 0,
    need: 0,
    moodSum: 0,
    healthSum: 0,
    openSum: 0,
    restless: 0,
  };
}

export interface Travel {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  start: number;
  end: number;
}

export interface Epidemic {
  name: string;
  /** Fraction of the population currently ill. */
  infected: number;
  /** Fraction already immune. */
  immune: number;
  /** Extra yearly mortality among the ill. */
  lethality: number;
  spread: number;
  start: number;
}

/** An extraction point: a pit, shaft or well on a deposit tile. */
export interface Mine {
  /** Tile index. */
  t: number;
  /** Mineral (Deposit id). */
  dep: number;
  /** Fraction of a richness unit already taken this cycle. */
  wear: number;
  /** Day it opened. */
  since: number;
}

export class Settlement {
  id = 0;
  /** Index into the simulation's append-only list of place names (survives the settlement). */
  placeId = 0;
  name = '';
  x = 0;
  y = 0;
  founded = 0;
  founderUid = 0;
  culture = 0;
  polity = 0;
  /** Settlement this one split from (0 = none). */
  parent = 0;
  nomadic = true;
  alive = true;
  leaderUid = 0;
  leaderSince = 0;

  /** Slots of the individually simulated residents. */
  members: number[] = [];
  /** Statistically simulated residents by 5-year age band. */
  agg = new Float32Array(COHORTS);

  food = new Float32Array(FOOD_GROUP_COUNT);
  goods = new Float32Array(GOOD_COUNT);
  livestock = new Float32Array(ANIMAL_COUNT);
  tech = new Uint8Array(TECH_COUNT);
  techProgress = new Float32Array(TECH_COUNT);
  crops = new Uint8Array(CROP_COUNT);
  animals = new Uint8Array(ANIMAL_COUNT);
  /** Metals reachable through own deposits or neighbours (copper, tin, iron). */
  metalAccess = new Uint8Array(3);

  radius = 6;
  catchment: Catchment | null = null;
  /** Cultivated area in tile-equivalents. */
  farmArea = 0;
  fishStock = 1;

  buildings = new Uint32Array(BUILDING_COUNT);
  /** Extraction points the town works (deposit tiles), organised by its mining centre. */
  mines: Mine[] = [];
  /** Share of the place connected to the electric grid (0…1). */
  power = 0;
  /** Shares of the grain eaten as bread, of the milk kept as cheese and of the meat cured (0…1). */
  processed = new Float32Array(3);
  /** Rations of bread, cheese and cured meat made last month. */
  madeFood = new Float32Array(3);
  buildProgress = 0;
  buildTarget = -1;
  woodDebt = 0;

  /** Desired share of workers per job, set by the monthly plan. */
  plan = new Float32Array(JOB_COUNT);
  /** Vacancies per job (positive = wanted) seen by individuals choosing an occupation. */
  gap = new Float32Array(JOB_COUNT);
  tally = emptyTally();
  /** Last completed month, for display and for individuals to read. */
  last = emptyTally();
  lastProduction = new Float32Array(JOB_COUNT);

  /** Fraction of the food demand met last month (0..1). */
  ration = 1;
  /** Diet quality 0..1 (variety, protein, fresh plants). */
  diet = 0.7;
  foodMonths = 0;
  /** Fraction of residents with a roof. */
  housed = 0;
  /** 0..1: winter cold not offset by fire, clothes and shelter. */
  coldStress = 0;
  /** 0..1: disease pressure from crowding. */
  crowding = 0;
  hungerMonths = 0;
  dryMonths = 0;
  epidemic: Epidemic | null = null;
  /** Survivors of an epidemic resist the next ones until this day. */
  immuneUntil = 0;
  travel: Travel | null = null;
  lastMoveDay = -100000;
  /** Mortality multiplier shared by all residents this month (diet, fire, healers). */
  riskCommon = 1;
  /** Technologies known by at least one neighbour (refreshed yearly). */
  neighborTech = new Uint8Array(TECH_COUNT);
  /** Earliest day for the next attempt to split or relocate after a failed search. */
  nextSplitTry = 0;
  nextMoveTry = 0;
  /** Sustainable population estimate from the current territory and technology. */
  capacity = 0;
  popHistory: number[] = [];
  /** Peak population ever reached (kept for ruins). */
  peakPop = 0;
  /** Recent chronicle entries of this place. */
  chronicle: { day: number; text: string }[] = [];

  // ── complex societies ──
  /** Province (state) this settlement belongs to (0 = none). */
  province = 0;
  /** Country occupying the settlement in a war (−1 = none). */
  occupiedBy = -1;
  /** 0..1 damage to buildings and infrastructure (war, disasters); repaired over time. */
  damage = 0;
  /** Mineral resources available: own deposits (2), through trade or the national market (1). */
  resAccess = new Uint8Array(DEPOSIT_COUNT);
  /** Urban economy, refreshed monthly by the national economy. */
  econ: CityEconomy = emptyCityEconomy();
  /** Notable buildings (see Landmark). */
  landmarks = new Uint16Array(LANDMARK_COUNT);
  /** Built-up tiles of the city fabric. */
  urbanTiles = 0;
  /** Travel distance (tiles) over which this place controls land. */
  reach = 7;
  /** Day the urban layout was last rebuilt. */
  urbanDay = -100000;
  /** Food bought (+) or sold (−) on the national market last month, in rations. */
  foodTrade = 0;
  /** Soldiers stationed here (garrison and front-line troops). */
  garrison = 0;
  /** Day the land survey (catchment) was last made. */
  catchmentDay = -100000;

  aggPop(): number {
    let s = 0;
    for (let i = 0; i < COHORTS; i++) s += this.agg[i];
    return s;
  }

  population(): number {
    return this.members.length + this.aggPop();
  }

  /** People each inhabitant stands for in the size rules of cities (60 in Living Population mode). */
  urbanScale = 1;

  /** Population as seen by the size rules of cities (layout, landmarks, plants, clubs). */
  urbanPop(): number {
    return this.population() * this.urbanScale;
  }

  totalFood(): number {
    let s = 0;
    for (let i = 0; i < FOOD_GROUP_COUNT; i++) s += this.food[i];
    return s;
  }

  housingCapacity(): number {
    let c = 0;
    for (let b = 0; b < BUILDING_COUNT; b++) c += this.buildings[b] * BUILDINGS[b].housing;
    return c;
  }

  buildingCount(): number {
    let c = 0;
    for (let b = 0; b < BUILDING_COUNT; b++) c += this.buildings[b];
    return c;
  }

  note(day: number, text: string): void {
    this.chronicle.push({ day, text });
    if (this.chronicle.length > 40) this.chronicle.shift();
  }

  /** Current position, including the walk between two camp sites. */
  position(day: number): { x: number; y: number; moving: boolean } {
    const t = this.travel;
    if (!t || day >= t.end) return { x: this.x, y: this.y, moving: false };
    const k = Math.max(0, Math.min(1, (day - t.start) / Math.max(1, t.end - t.start)));
    return { x: t.fromX + (t.toX - t.fromX) * k, y: t.fromY + (t.toY - t.fromY) * k, moving: true };
  }
}


export const LEADER_TITLES: [string, string][] = [
  ['Ancião', 'Anciã'],
  ['Chefe tribal', 'Chefe tribal'],
  ['Grande chefe', 'Grande chefe'],
  ['Rei', 'Rainha'],
];

// ───────────────────────────── cities ─────────────────────────────

export const Landmark = {
  PALACE: 0,
  TEMPLE: 1,
  CASTLE: 2,
  WALLS: 3,
  MARKET: 4,
  SCHOOL: 5,
  UNIVERSITY: 6,
  HOSPITAL: 7,
  FACTORY: 8,
  POWER_PLANT: 9,
  TRAIN_STATION: 10,
  PORT: 11,
  AIRPORT: 12,
  STADIUM: 13,
  MALL: 14,
  SKYSCRAPER: 15,
  WINDMILL: 16,
  LIGHTHOUSE: 17,
  PARKING: 18,
  PARLIAMENT: 19,
  SPACEPORT: 20,
  BRIDGE: 21,
  MINING_CENTER: 22,
  STEEL_MILL: 23,
  FOOD_INDUSTRY: 24,
  DISTRIBUTION: 25,
} as const;
export const LANDMARK_COUNT = 26;

/** [pre-modern name, modern name] */
export const LANDMARK_NAMES: [string, string][] = [
  ['Palácio', 'Prefeitura'],
  ['Templo', 'Catedral'],
  ['Castelo', 'Castelo histórico'],
  ['Muralhas', 'Muralhas históricas'],
  ['Mercado', 'Supermercados'],
  ['Escolas', 'Escolas'],
  ['Universidade', 'Universidades'],
  ['Casa de cura', 'Hospitais'],
  ['Manufaturas', 'Fábricas'],
  ['Usina', 'Usinas de energia'],
  ['Estação de trem', 'Estações de trem'],
  ['Porto', 'Porto comercial'],
  ['Aeródromo', 'Aeroporto internacional'],
  ['Arena', 'Estádios'],
  ['Galeria comercial', 'Shopping centers'],
  ['Torre', 'Arranha-céus'],
  ['Moinhos', 'Moinhos'],
  ['Farol', 'Farol'],
  ['Pátio', 'Estacionamentos'],
  ['Paço real', 'Sede do governo'],
  ['Centro de lançamento', 'Centro de lançamento espacial'],
  ['Pontes', 'Pontes'],
  ['Centro de mineração', 'Centro de mineração'],
  ['Fundição', 'Siderúrgicas'],
  ['Moinhos e padarias', 'Indústrias alimentícias'],
  ['Armazéns', 'Centros de distribuição'],
];

export interface CityEconomy {
  /** People of working age available for non-farm work. */
  labor: number;
  /** Non-farm jobs located here. */
  jobs: number;
  unemployment: number;
  /** International dollars per person per year. */
  income: number;
  /** Output produced here, international dollars per year. */
  gdp: number;
  /** 0..1 relative prosperity (drives the look of the city). */
  wealth: number;
  /** 0..1 public services and infrastructure. */
  quality: number;
  safety: number;
  health: number;
  education: number;
  happiness: number;
  /** Pull on migrants (higher = more attractive). */
  attract: number;
  /** Annual population growth, smoothed. */
  growth: number;
  /** Share of each modern job among non-farm workers. */
  jobMix: Float32Array;
  companyJobs: number;
  govJobs: number;
  /** Share of residents living in informal settlements. */
  slum: number;
  /** Share of residents in informal work. */
  informal: number;
  /** Food eaten per month (rations). */
  need: number;
  /** Food produced last month (rations). */
  foodOut: number;
  /** Workers in agriculture, fishing and herding. */
  farmers: number;
  /** Workers available for everything else. */
  workers: number;
  /** Value of minerals mined here (international dollars per year). */
  mining: number;
  /** Crime rate 0..1. */
  crime: number;
  /** 0..1: how much medicine has tamed death here (vaccines, antibiotics, hospitals). */
  medicine: number;
}

export function emptyCityEconomy(): CityEconomy {
  return {
    labor: 0, jobs: 0, unemployment: 0, income: 300, gdp: 0, wealth: 0.2, quality: 0.1, safety: 0.6, health: 0.2, education: 0,
    happiness: 0.5, attract: 1, growth: 0, jobMix: new Float32Array(JOB_COUNT), companyJobs: 0, govJobs: 0, slum: 0, informal: 0,
    need: 0, foodOut: 0, farmers: 0, workers: 0, mining: 0, crime: 0.1, medicine: 0,
  };
}

/** Brings a settlement loaded from an older save up to the current shape. */
export function migrateSettlement(s: Settlement): void {
  const grow = <T extends Float32Array | Uint8Array | Uint16Array | Uint32Array>(arr: T | undefined, n: number, Ctor: { new (n: number): T }): T => {
    if (arr && arr.length >= n) return arr;
    const out = new Ctor(n);
    if (arr) out.set(arr as never);
    return out;
  };
  s.tech = grow(s.tech, TECH_COUNT, Uint8Array);
  s.techProgress = grow(s.techProgress, TECH_COUNT, Float32Array);
  s.neighborTech = grow(s.neighborTech, TECH_COUNT, Uint8Array);
  s.plan = grow(s.plan, JOB_COUNT, Float32Array);
  s.gap = grow(s.gap, JOB_COUNT, Float32Array);
  s.lastProduction = grow(s.lastProduction, JOB_COUNT, Float32Array);
  for (const t of [s.tally, s.last]) {
    if (!t) continue;
    t.labor = grow(t.labor, JOB_COUNT, Float32Array);
    t.heads = grow(t.heads, JOB_COUNT, Float32Array);
  }
  s.resAccess = grow(s.resAccess, DEPOSIT_COUNT, Uint8Array);
  s.buildings = grow(s.buildings, BUILDING_COUNT, Uint32Array);
  if (!Array.isArray(s.mines)) s.mines = [];
  if (typeof s.power !== 'number') s.power = 0;
  s.processed = grow(s.processed, 3, Float32Array);
  s.madeFood = grow(s.madeFood, 3, Float32Array);
  s.landmarks = grow(s.landmarks, LANDMARK_COUNT, Uint16Array);
  if (!s.econ) s.econ = emptyCityEconomy();
  s.econ = { ...emptyCityEconomy(), ...s.econ };
  s.econ.jobMix = grow(s.econ.jobMix, JOB_COUNT, Float32Array);
  if (s.province === undefined) s.province = 0;
  if (s.occupiedBy === undefined) s.occupiedBy = -1;
}

export interface Culture {
  id: number;
  name: string;
  style: number;
  founded: number;
  origin: number;
}
