import { ANIMAL_COUNT, CROP_COUNT, DEPOSIT_COUNT, FOOD_GROUP_COUNT } from '../world/resources';
import { TECH_COUNT } from './tech';
import { BUILDING_COUNT, BUILDINGS, COHORTS, GOOD_COUNT, JOB_COUNT } from './types';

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
  /** Share of farm output by food group. */
  cropMix: Float32Array;
  /** Fibre crops available (cotton). */
  fibre: boolean;
  /** Grazing capacity in livestock units. */
  pasture: number;
  /** Forest tiles available for logging, nearest first. */
  woodTiles: Int32Array;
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
    cropMix: new Float32Array(FOOD_GROUP_COUNT),
    fibre: false,
    pasture: 0,
    woodTiles: new Int32Array(0),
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

  aggPop(): number {
    let s = 0;
    for (let i = 0; i < COHORTS; i++) s += this.agg[i];
    return s;
  }

  population(): number {
    return this.members.length + this.aggPop();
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

export interface Polity {
  id: number;
  name: string;
  color: [number, number, number];
  capital: number;
  culture: number;
  founded: number;
  /** 0 band, 1 tribe, 2 chiefdom, 3 kingdom. */
  stage: number;
  settlements: number[];
  alive: boolean;
  chronicle: { day: number; text: string }[];
}

export const POLITY_STAGES = ['Bando', 'Tribo', 'Chefatura', 'Reino'];
export const LEADER_TITLES: [string, string][] = [
  ['Ancião', 'Anciã'],
  ['Chefe tribal', 'Chefe tribal'],
  ['Grande chefe', 'Grande chefe'],
  ['Rei', 'Rainha'],
];

export interface Culture {
  id: number;
  name: string;
  style: number;
  founded: number;
  origin: number;
}
