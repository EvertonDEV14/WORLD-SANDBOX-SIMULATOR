import { clamp01 } from '../core/math';
import { FoodGroup } from '../world/resources';
import { Landmark, type Settlement } from './Settlement';
import { Tech, eraOf } from './tech';
import { Building } from './types';

/**
 * From the field to the table.
 *
 * Grain, milk and meat can be eaten as they come — or processed: a mill grinds grain into flour and
 * a bakery bakes it into bread, a dairy turns milk into cheese and butter, a butcher cuts, salts and
 * smokes meat. Processed food keeps much longer (less is lost), makes a better diet and wastes less
 * of each animal. Markets bring the variety of the whole town's food to every family; warehouses
 * keep stores dry and safe. In villages these are buildings put up one by one (economy.ts); in towns
 * they are the bakeries, butchers and markets of every quarter and, in industrial times, food
 * factories, supermarkets and distribution centres (urban.ts landmarks).
 *
 * `s.processed` holds the share of the grain eaten as bread, of the milk kept as cheese and of the
 * meat cured; `s.madeFood` the rations of each made last month (for the panels).
 */

/** Rations a month one village building can process. */
const MILL_RATIONS = 450;
const BAKERY_RATIONS = 350;
const DAIRY_RATIONS = 260;
const BUTCHER_RATIONS = 320;

export interface FoodWorks {
  /** Rations a month of grain that can be milled and baked, milk turned into cheese, meat cured. */
  bread: number;
  cheese: number;
  cured: number;
  /** 0…1: how well food reaches every family (markets, shops, supermarkets). */
  market: number;
  /** 0…1: share of food losses saved by storage (warehouses, distribution centres). */
  storage: number;
}

/** What a place can do with its food this month. */
export function foodWorks(s: Settlement): FoodWorks {
  const b = s.buildings;
  const pop = s.population();
  if (s.urbanTiles > 0) {
    // A town: shops in every quarter once the trades exist; factories and supermarkets later.
    const L = s.landmarks;
    const era = eraOf(s.tech);
    const crafts = s.tech[Tech.POTTERY] ? 1 : 0.3;
    const industry = Math.min(1, L[Landmark.FOOD_INDUSTRY] * 0.25);
    const shops = (era >= 9 ? 0.75 : 0.5) * crafts + 0.25 * industry;
    return {
      bread: pop * (s.tech[Tech.AGRICULTURE] ? shops + (L[Landmark.WINDMILL] > 0 || s.tech[Tech.WATERMILL] ? 0.15 : 0) : 0),
      cheese: pop * shops * 0.8,
      cured: pop * shops * (s.tech[Tech.INDUSTRY] ? 1 : 0.7),
      market: clamp01(0.45 + 0.1 * Math.min(3, L[Landmark.MARKET]) + 0.2 * Math.min(1, L[Landmark.DISTRIBUTION] / 2)),
      storage: clamp01(0.25 + 0.2 * Math.min(2, L[Landmark.DISTRIBUTION]) + (s.tech[Tech.ELECTRICITY] ? 0.25 * s.power : 0)),
    };
  }
  const milled = b[Building.MILL] * MILL_RATIONS;
  const baked = b[Building.BAKERY] * BAKERY_RATIONS;
  const granaryKeeps = Math.min(1, (b[Building.WAREHOUSE] * 2500) / Math.max(1, pop * 3));
  return {
    bread: Math.min(milled, baked + milled * 0.3),
    cheese: b[Building.DAIRY] * DAIRY_RATIONS,
    cured: b[Building.BUTCHER] * BUTCHER_RATIONS,
    market: Math.min(1, b[Building.MARKET] * (900 / Math.max(300, pop))),
    storage: 0.35 * granaryKeeps,
  };
}

/**
 * Monthly, after the harvest and before people eat: how much of the town's grain, milk and meat
 * goes through its mills, bakeries, dairies and butchers.
 */
export function processFood(s: Settlement, food: Float32Array): void {
  const w = foodWorks(s);
  const grain = food[FoodGroup.GRAIN];
  const milk = food[FoodGroup.DAIRY];
  const meat = food[FoodGroup.MEAT];
  // A month's worth of each food passes through the works (as far as their capacity goes).
  const pop = Math.max(1, s.population());
  const monthly = pop * 0.5;
  const share = (capacity: number, stock: number): number => (stock > 0 ? clamp01(capacity / Math.max(monthly, stock * 0.5)) : 0);
  const target = [share(w.bread, grain), share(w.cheese, milk), share(w.cured, meat)];
  for (let k = 0; k < 3; k++) s.processed[k] += (target[k] - s.processed[k]) * 0.35;
  s.madeFood[0] = Math.min(w.bread, grain * 0.5);
  s.madeFood[1] = Math.min(w.cheese, milk * 0.5);
  s.madeFood[2] = Math.min(w.cured, meat * 0.5);
}

/** Spoilage multiplier for a food group (processed and well-stored food keeps). */
export function spoilageFactor(s: Settlement, fg: number): number {
  const w = s.processed;
  let k = 1;
  if (fg === FoodGroup.GRAIN) k *= 1 - 0.45 * w[0];
  else if (fg === FoodGroup.DAIRY) k *= 1 - 0.6 * w[1];
  else if (fg === FoodGroup.MEAT) k *= 1 - 0.45 * w[2];
  return k * (1 - foodWorks(s).storage);
}

/** Extra diet quality from bread, cheese, cured meat and markets (0 … ~0.2). */
export function dietBonus(s: Settlement): number {
  const w = s.processed;
  return 0.05 * w[0] + 0.05 * w[1] + 0.03 * w[2] + 0.06 * foodWorks(s).market;
}

/** Meat got from each animal: a butcher wastes little of it. */
export function meatYield(s: Settlement): number {
  return 1 + 0.1 * s.processed[2];
}
