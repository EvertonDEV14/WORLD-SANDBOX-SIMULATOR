import { clamp, clamp01, mod } from '../core/math';
import { ANIMALS, ANIMAL_COUNT, Deposit, FOOD_GROUP_COUNT, FOOD_SPOILAGE, FoodGroup, animalSuitability } from '../world/resources';
import { monthOf, yearFrac } from './Clock';
import type { Simulation } from './Simulation';
import type { Catchment, Settlement } from './Settlement';
import { emptyTally } from './Settlement';
import { commonRisk } from './life';
import { Tech, eraOf, farmLaborPerTile, farmYieldFactor, toolTier } from './tech';
import { computeCatchment } from './territory';
import { BUILDINGS, Building, COHORTS, Good, Job, JOB_COUNT, isFoodJob } from './types';
import { urbanHousing, urbanMode } from './urban';
import { depositTech, hasMiningCenter, manageMines, mineYield } from './mining';
import { dietBonus, meatYield, processFood, spoilageFactor } from './food';
import { TileFlag } from '../world/World';

/**
 * The monthly economic turn of a settlement: who works at what, what the land gives back,
 * what gets eaten, stored, built and lost. Everything is derived from the territory, the season,
 * the weather, the tools at hand and the number of hands — there are no scripted outcomes.
 */

// Output per worker-month when the resource is abundant (rations).
const FORAGE_RATE = 2.4;
const HUNT_RATE = 2.6;
const FISH_RATE = 3.0;
/** Share of an arable tile actually under crops (the rest is fallow, paths, hedges). */
const CULTIVABLE = 0.7;
/** Wood units held by one fully forested tile, per byte of cover. */
const WOOD_PER_BYTE = 2.4;

// Scratch buffers reused by every call (the simulation is single-threaded).
const LABOR = new Float32Array(JOB_COUNT);
const W8 = new Float32Array(FOOD_GROUP_COUNT);
const EATEN = new Float32Array(FOOD_GROUP_COUNT);
const HERD_W = new Float32Array(ANIMAL_COUNT);
const ASSIGN = new Float32Array(JOB_COUNT);
const HERD_GROWTH = [0.25, 0.45, 0.45, 0.9, 1.5, 0.2];

/** Yearly harvest (rations) of `area` cultivated tile-equivalents, best land first. */
function cultivatedYield(c: Catchment, area: number): number {
  let left = area / CULTIVABLE;
  let annual = 0;
  for (let j = 0; j < c.arable.length && left > 0; j++) {
    const take = Math.min(c.arableWeight[j], left);
    annual += c.arableYield[j] * CULTIVABLE * take;
    left -= take;
  }
  return annual;
}

/** Harvest multiplier from agricultural knowledge, draught animals and iron tools. */
function farmTechYield(s: Settlement, draft: boolean): number {
  let f = 0.88 * farmYieldFactor(s.tech); // 0.88: seed corn and pests
  if (s.tech[Tech.PLOUGH] && draft) f *= 1.1;
  if (s.tech[Tech.IRON] && s.metalAccess[2]) f *= 1.12;
  return f;
}

/**
 * People the land of a settlement can feed with its present knowledge (rations per month):
 * fields at full cultivation, fisheries and pastures. Used to size worlds that start late.
 */
export function foodCapacity(s: Settlement): number {
  const c = s.catchment;
  if (!c) return 0;
  let farm = 0;
  if (s.tech[Tech.AGRICULTURE]) {
    for (let j = 0; j < c.arable.length; j++) farm += c.arableYield[j] * c.arableWeight[j];
    farm *= CULTIVABLE * farmTechYield(s, s.tech[Tech.PLOUGH] === 1);
  }
  const fish = c.fishMSY * (s.tech[Tech.SAILING] ? 1.7 : s.tech[Tech.FISHING] ? 1 : 0.25);
  const herd = s.tech[Tech.HERDING] ? c.pasture * 1.2 : 0;
  return (farm + fish + herd) / 12;
}

function hasDraft(s: Settlement): boolean {
  return s.tech[Tech.PLOUGH] === 1 && (s.livestock[0] + s.livestock[5] >= 2 || s.tech[Tech.MECHANIZATION] === 1);
}

function saturating(potential: number, labor: number, rate: number): number {
  if (potential <= 1e-6 || labor <= 0) return 0;
  return potential * (1 - Math.exp((-labor * rate) / potential));
}

/** Aggregate (statistical) population split into children / adults / elders. */
export function aggGroups(s: Settlement): { children: number; adults: number; elders: number; teens: number } {
  let children = 0;
  let adults = 0;
  let elders = 0;
  for (let b = 0; b < COHORTS; b++) {
    const v = s.agg[b];
    if (b < 3) children += v;
    else if (b < 11) adults += v;
    else elders += v;
  }
  return { children, adults, elders, teens: s.agg[2] };
}

export function runSettlementMonth(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const day = sim.day;
  const c = s.catchment ?? computeCatchment(sim, s);
  const t = s.tally;
  const g = aggGroups(s);
  const pop = s.members.length + g.children + g.adults + g.elders;
  if (pop < 0.5) {
    s.last = t;
    s.tally = emptyTally();
    return;
  }

  // ── people and labour ──
  // Schooling keeps teenagers (and some young adults) out of work; pensions retire the old.
  const school = s.econ.education;
  const pensions = school > 0.3 && s.tech[Tech.STEAM] ? 0.75 : 0;
  const aggWorkers = g.adults * 0.92 * (1 - 0.08 * school) + g.elders * 0.35 * (1 - pensions) + g.teens * 0.3 * (1 - school);
  let need = t.need + g.children * 0.6 + g.adults + g.elders * 0.85;
  if (s.tech[Tech.FIRE]) need *= 0.9; // cooked food yields more
  s.econ.need = need;
  let indWorkers = 0;
  for (let j = 1; j < JOB_COUNT; j++) indWorkers += t.heads[j];
  const workers = indWorkers + aggWorkers;
  const labor = LABOR;
  labor[0] = 0;
  for (let j = 1; j < JOB_COUNT; j++) labor[j] = t.labor[j] + aggWorkers * s.plan[j];

  const travelling = s.travel !== null && day < s.travel.end;

  // ── tools ──
  const tier = toolTier(s.tech, s.metalAccess[0] === 1, s.metalAccess[1] === 1, s.metalAccess[2] === 1);
  const toolsPerWorker = s.tech[Tech.STONE_TOOLS] ? s.goods[Good.TOOLS] / Math.max(1, workers) : 1;
  const toolF = (0.62 + 0.38 * Math.min(1, toolsPerWorker)) * tier;

  // ── season and weather at the settlement ──
  const m = monthOf(day);
  const yf = yearFrac(day);
  const ci = Math.round(s.y) * world.w + mod(Math.round(s.x), world.w);
  const rain = sim.weather.rainFactor(s.x, s.y, day);
  const tNow = world.tempAt(ci, yf) + sim.weather.tempAnomaly(s.x, s.y, day);
  const pNow = world.precipAt(ci, yf) * rain + (c.river > 0 ? 28 : 0);
  const growNow = clamp01((tNow - 3) / 9) * clamp01(pNow / 38);
  const share = growNow / Math.max(c.growSum, 0.6);
  // Track dry spells during the growing season (drives the "drought" chronicle and famine risk).
  if (c.grow[m] > 0.25 && growNow < c.grow[m] * 0.55) s.dryMonths++;
  else if (s.dryMonths > 0) s.dryMonths--;

  const prod = s.lastProduction;
  prod.fill(0);
  const food = s.food;

  if (!travelling) {
    // ── foraging ──
    const wild = sim.wild;
    let potPlants = 0;
    let potGame = 0;
    for (let k = 0; k < c.cells.length; k++) {
      const cell = c.cells[k];
      wild.touch(cell, day);
      potPlants += c.cellPlants[k] * 2 * wild.plants[cell];
      potGame += c.cellGame[k] * 2 * wild.game[cell];
    }
    const forageF = toolF * (s.tech[Tech.POTTERY] ? 1.08 : 1);
    const plantsMonth = potPlants * share;
    const gathered = saturating(plantsMonth, labor[Job.FORAGER], FORAGE_RATE * forageF);
    if (gathered > 0 && potPlants > 0) {
      for (let k = 0; k < c.cells.length; k++) {
        const cell = c.cells[k];
        const part = (c.cellPlants[k] * 2 * wild.plants[cell]) / potPlants;
        wild.plants[cell] = Math.max(0.03, wild.plants[cell] - (gathered * part) / (4 * Math.max(0.01, c.cellPlants[k])));
      }
      food[FoodGroup.VEGETABLE] += gathered * 0.4;
      food[FoodGroup.FRUIT] += gathered * 0.3;
      food[FoodGroup.TUBER] += gathered * 0.2;
      food[FoodGroup.GRAIN] += gathered * 0.1;
      prod[Job.FORAGER] = gathered;
    }

    // ── hunting ──
    const huntF = (s.tech[Tech.BOW] ? 1.5 : s.tech[Tech.STONE_TOOLS] ? 1 : 0.6) * toolF;
    const gameMonth = potGame / 12;
    const hunted = saturating(gameMonth, labor[Job.HUNTER], HUNT_RATE * huntF);
    if (hunted > 0 && potGame > 0) {
      for (let k = 0; k < c.cells.length; k++) {
        const cell = c.cells[k];
        const part = (c.cellGame[k] * 2 * wild.game[cell]) / potGame;
        wild.game[cell] = Math.max(0.03, wild.game[cell] - (hunted * part) / (7.27 * Math.max(0.01, c.cellGame[k])));
      }
      food[FoodGroup.MEAT] += hunted;
      s.goods[Good.HIDES] += hunted * 0.06;
      prod[Job.HUNTER] = hunted;
    }

    // ── fishing ──
    if (c.fishMSY > 0) {
      const access = s.tech[Tech.SAILING] ? 1.7 : s.tech[Tech.RAFTS] ? 1.4 : s.tech[Tech.FISHING] ? 1 : 0.25;
      const K = (4 * c.fishMSY * access) / 1.2;
      const fishMonth = (2 * s.fishStock * c.fishMSY * access) / 12;
      const caught = saturating(fishMonth, labor[Job.FISHER], FISH_RATE * toolF);
      s.fishStock = clamp(s.fishStock + (1.2 * s.fishStock * (1 - s.fishStock)) / 12 - caught / Math.max(1, K), 0.03, 1);
      food[FoodGroup.FISH] += caught;
      prod[Job.FISHER] = caught;
    }

    // ── farming ──
    let area = 0;
    if (s.tech[Tech.AGRICULTURE] && c.arable.length > 0 && labor[Job.FARMER] > 0) {
      const draft = hasDraft(s);
      const perTile = farmLaborPerTile(s.tech, draft);
      area = Math.min((labor[Job.FARMER] * toolF) / perTile, c.arableTiles * CULTIVABLE);
      const annual = cultivatedYield(c, area);
      const harvest = annual * farmTechYield(s, draft) * share;
      for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) food[fg] += harvest * c.cropMix[fg];
      prod[Job.FARMER] = harvest;
    }
    // Fields grow and shrink gradually; the map is refreshed once a year.
    s.farmArea += (area - s.farmArea) * 0.25;

    // ── herding ──
    if (s.tech[Tech.HERDING]) {
      let grazeDemand = 0;
      let wsum = 0;
      const weights = HERD_W;
      weights.fill(0);
      for (let a = 0; a < ANIMAL_COUNT; a++) {
        if (!s.animals[a]) continue;
        weights[a] = animalSuitability(ANIMALS[a], c.tMean, c.precip) + 0.05;
        wsum += weights[a];
        grazeDemand += s.livestock[a] * ANIMALS[a].graze;
      }
      if (wsum > 0) {
        const capacity = c.pasture + s.farmArea * 0.3;
        const lneed = grazeDemand / 35;
        const care = lneed > 0.01 ? Math.min(1, labor[Job.HERDER] / lneed) : 1;
        const growthRates = HERD_GROWTH;
        let herdFood = 0;
        for (let a = 0; a < ANIMAL_COUNT; a++) {
          if (!s.animals[a]) continue;
          const def = ANIMALS[a];
          const cap = (capacity * weights[a]) / wsum / def.graze;
          let n = s.livestock[a];
          if (n < 2 && labor[Job.HERDER] > 0) n = 2; // a captured breeding pair
          if (care < 1) n -= n * (1 - care) * 0.08;
          n += (growthRates[a] * n * (1 - n / Math.max(1, cap)) * care) / 12;
          n = Math.max(0, n);
          s.livestock[a] = n;
          const meat = (n * def.meat * care * meatYield(s)) / 12;
          food[FoodGroup.MEAT] += meat;
          food[FoodGroup.DAIRY] += (n * def.dairy * care) / 12;
          food[FoodGroup.EGGS] += (n * def.eggs * care) / 12;
          s.goods[Good.HIDES] += meat * 0.05;
          herdFood += meat + (n * (def.dairy + def.eggs) * care) / 12;
        }
        prod[Job.HERDER] = herdFood;
      }
    }

    // ── wood ──
    if (labor[Job.WOODCUTTER] > 0 && c.woodTiles.length > 0) {
      // Logging never exceeds what the forests regrow (about a tenth of their wood a year).
      const sustainable = (c.wood * WOOD_PER_BYTE * 255 * 0.1) / 12;
      const out = Math.min(labor[Job.WOODCUTTER] * 5 * toolF * (s.tech[Tech.WHEEL] ? 1.3 : 1), sustainable + 1);
      s.goods[Good.WOOD] += out;
      s.woodDebt += out;
      prod[Job.WOODCUTTER] = out;
      fellTrees(sim, s);
    }

    // ── stone, clay and ores ──
    // Quarries and clay pits are everywhere; ores come only from the town's mines.
    manageMines(sim, s, labor[Job.MINER]);
    if (labor[Job.MINER] > 0) {
      const L = labor[Job.MINER] * toolF * (s.tech[Tech.WHEEL] ? 1.3 : 1) * (hasMiningCenter(s) ? 1.25 : 1);
      const targets: [number, number][] = [];
      if (c.stone > 0) targets.push([Good.STONE, 2.5 * c.stone]);
      if (c.clay > 0 && (s.tech[Tech.POTTERY] || s.tech[Tech.SHELTER])) targets.push([Good.CLAY, 2.5 * c.clay]);
      const ore = (dep: number): number => {
        const y = mineYield(s, dep, sim.world);
        return y > 0 ? 1.6 * Math.min(1.5, 0.5 + y * 0.5) : 0;
      };
      const ores: [number, number, number][] = [
        [Deposit.COPPER, Good.COPPER, 1], [Deposit.TIN, Good.TIN, 1], [Deposit.IRON, Good.IRON, 1],
        [Deposit.GOLD, Good.GOLD, 0.2], [Deposit.SILVER, Good.SILVER, 0.3], [Deposit.SALT, Good.SALT, 0.9],
      ];
      for (const [dep, good, k] of ores) {
        const r = ore(dep);
        if (r > 0) targets.push([good, r * k]);
      }
      if (targets.length > 0) {
        const each = L / targets.length;
        for (const [good, rate] of targets) s.goods[good] += each * rate;
        prod[Job.MINER] = L;
      }
    }

    // ── crafts ──
    if (labor[Job.ARTISAN] > 0 && s.tech[Tech.STONE_TOOLS]) {
      const L = labor[Job.ARTISAN];
      const wantTools = Math.max(0, workers * 1.1 - s.goods[Good.TOOLS]);
      const wantPots = s.tech[Tech.POTTERY] ? Math.max(0, pop * 0.5 - s.goods[Good.POTTERY]) : 0;
      const wantCloth = s.tech[Tech.WEAVING] && (c.fibre || s.livestock[1] > 1 || s.goods[Good.HIDES] > 1) ? Math.max(0, pop * 0.6 - s.goods[Good.CLOTH]) : 0;
      const tot = wantTools + wantPots + wantCloth + 1e-6;
      s.goods[Good.TOOLS] += Math.min(wantTools + workers * 0.05, L * (wantTools / tot) * 1.6);
      if (wantPots > 0) {
        const made = Math.min(L * (wantPots / tot) * 1.5, s.goods[Good.CLAY] * 2 + 0.2);
        s.goods[Good.POTTERY] += made;
        s.goods[Good.CLAY] = Math.max(0, s.goods[Good.CLAY] - made * 0.5);
      }
      if (wantCloth > 0) s.goods[Good.CLOTH] += L * (wantCloth / tot) * 1.2;
      prod[Job.ARTISAN] = L;
    }
    if (labor[Job.SMITH] > 0) {
      const metal = s.tech[Tech.IRON] ? Good.IRON : s.tech[Tech.BRONZE] ? Good.COPPER : Good.COPPER;
      const can = Math.min(labor[Job.SMITH] * 2.4, s.goods[metal] * 4);
      s.goods[Good.TOOLS] += can;
      s.goods[metal] = Math.max(0, s.goods[metal] - can * 0.25);
      prod[Job.SMITH] = can;
    }

    // ── construction ──
    advanceConstruction(sim, s, labor[Job.BUILDER] * toolF, pop);
  }

  // Wear and tear.
  s.goods[Good.TOOLS] *= 0.96;
  s.goods[Good.POTTERY] *= 0.97;
  s.goods[Good.CLOTH] *= 0.97;
  s.goods[Good.HIDES] *= 0.95;

  // ── mills, bakeries, dairies, butchers ──
  processFood(s, food);

  // ── eating ──
  // People eat what is at hand, perishables first; the mix decides how healthy the diet is.
  let available = 0;
  const w8 = W8;
  let wsum = 0;
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) {
    available += food[fg];
    w8[fg] = food[fg] * (0.3 + 2 * FOOD_SPOILAGE[fg]);
    wsum += w8[fg];
  }
  const eatTotal = Math.min(need, available);
  const eaten = EATEN;
  eaten.fill(0);
  if (eatTotal > 0 && wsum > 0) {
    let remaining = eatTotal;
    for (let pass = 0; pass < 3 && remaining > 1e-6; pass++) {
      let ws = 0;
      for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) if (food[fg] - eaten[fg] > 1e-9) ws += w8[fg];
      if (ws <= 0) break;
      const rem0 = remaining;
      for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) {
        const left = food[fg] - eaten[fg];
        if (left <= 1e-9) continue;
        const take = Math.min(left, (rem0 * w8[fg]) / ws);
        eaten[fg] += take;
        remaining -= take;
      }
    }
  }
  let protein = 0;
  let fresh = 0;
  let simpson = 0;
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) {
    food[fg] -= eaten[fg];
    if (food[fg] < 0) food[fg] = 0;
    const sh = eatTotal > 0 ? eaten[fg] / eatTotal : 0;
    simpson += sh * sh;
    if (fg === FoodGroup.MEAT || fg === FoodGroup.FISH || fg === FoodGroup.DAIRY || fg === FoodGroup.EGGS) protein += sh;
    if (fg === FoodGroup.FRUIT || fg === FoodGroup.VEGETABLE) fresh += sh;
  }
  const ration = need > 0 ? eatTotal / need : 1;
  s.ration += (ration - s.ration) * 0.6;
  const variety = clamp01((1 - simpson) / 0.7);
  const quality = 0.35 + 0.25 * Math.min(1, protein / 0.15) + 0.2 * Math.min(1, fresh / 0.15) + 0.2 * variety + dietBonus(s);
  s.diet += ((s.tech[Tech.FIRE] ? Math.min(1, quality + 0.06) : quality) - s.diet) * 0.3;
  if (ration < 0.7) s.hungerMonths++;
  else if (s.hungerMonths > 0) s.hungerMonths = Math.max(0, s.hungerMonths - 2);

  // ── spoilage ──
  const granaries = s.buildings[Building.GRANARY];
  const granaryCover = clamp01((granaries * 4200) / Math.max(1, food[FoodGroup.GRAIN] + food[FoodGroup.TUBER]));
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) {
    let loss = FOOD_SPOILAGE[fg];
    if (fg === FoodGroup.GRAIN || fg === FoodGroup.TUBER) {
      if (s.tech[Tech.POTTERY]) loss *= 0.6;
      loss *= 1 - 0.6 * granaryCover;
    } else if (fg === FoodGroup.MEAT || fg === FoodGroup.FISH) {
      if (s.tech[Tech.FIRE]) loss *= 0.72; // smoking and drying
      if (s.goods[Good.SALT] > pop * 0.02) loss *= 0.7;
    }
    if (tNow < 2) loss *= 0.6; // winter keeps
    loss *= spoilageFactor(s, fg);
    food[fg] *= 1 - loss;
  }
  s.foodMonths = need > 0 ? s.totalFood() / need : 0;

  // ── shelter, cold and crowding ──
  s.housed = urbanMode(s) ? Math.max(urbanHousing(s), Math.min(1, s.housingCapacity() / Math.max(1, pop))) : Math.min(1, s.housingCapacity() / Math.max(1, pop));
  let protection = 0;
  if (s.tech[Tech.FIRE]) protection += 8;
  if (s.tech[Tech.INDUSTRY]) protection += 6; // coal stoves and central heating
  if (s.tech[Tech.ELECTRICITY]) protection += 8;
  if (s.tech[Tech.CLOTHING]) protection += s.tech[Tech.WEAVING] ? 13 : 10;
  protection += s.housed * (s.tech[Tech.SHELTER] ? 10 : 4);
  const comfort = 14 - protection;
  s.coldStress = clamp01((comfort - tNow) / 15);
  let crowd = s.nomadic ? 0 : clamp01(Math.log10(Math.max(1, pop / 400)) / 2.4);
  if (!s.nomadic && s.tech[Tech.HERDING]) crowd = Math.min(1, crowd + 0.05);
  crowd *= 1 - 0.25 * Math.min(1, (s.buildings[Building.WELL] * 400) / Math.max(1, pop));
  // Aqueducts, sewers and clean water tame the diseases of crowded cities.
  if (s.tech[Tech.SCIENCE]) crowd *= 0.75;
  if (s.tech[Tech.VACCINES]) crowd *= 0.6;
  if (s.tech[Tech.ANTIBIOTICS]) crowd *= 0.6;
  s.crowding = crowd;
  s.last = t;
  s.last.people = pop;
  s.riskCommon = commonRisk(s);

  // ── what this place contributes to the national economy ──
  let foodOut = 0;
  let farmers = 0;
  for (let j = 1; j < JOB_COUNT; j++) {
    if (!isFoodJob(j)) continue;
    foodOut += prod[j];
    farmers += t.heads[j] + aggWorkers * s.plan[j];
  }
  s.econ.foodOut = foodOut;
  s.econ.farmers = farmers;
  s.econ.workers = Math.max(0, workers - farmers);

  // ── plan next month's work ──
  planLabor(sim, s, pop, need, workers, indWorkers, toolF);

  if (pop > s.peakPop) s.peakPop = pop;
  s.tally = emptyTally();
}

/** Removes canopy from the nearest forest tiles to account for the wood taken. */
function fellTrees(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const c = s.catchment;
  if (!c) return;
  let bytes = Math.floor(s.woodDebt / WOOD_PER_BYTE);
  if (bytes <= 0) return;
  s.woodDebt -= bytes * WOOD_PER_BYTE;
  // Wood cut long ago is not owed forever.
  s.woodDebt = Math.min(s.woodDebt, 200);
  const n = c.woodTiles.length;
  // Loggers move on through the woods (rotation) instead of clear-cutting the nearest stand.
  const k0 = s.nomadic ? 0 : (Math.floor(sim.day / 90) * 7) % Math.max(1, Math.min(n, 40));
  for (let kk = 0; kk < n && bytes > 0; kk++) {
    const i = c.woodTiles[(k0 + kk) % n];
    if ((world.tileFlags[i] & TileFlag.PROTECTED) !== 0) continue;
    const have = world.cover[i * 4];
    // Leave a remnant so the stand can regrow; take at most a third at a time.
    const take = Math.min(bytes, Math.max(0, have - 60), Math.ceil(have / 3));
    if (take <= 0) continue;
    sim.noteDisturbed(i);
    world.cover[i * 4] = have - take;
    bytes -= take;
    const x = i % world.w;
    const y = (i / world.w) | 0;
    world.markDirty('cover', x, y, x, y);
  }
}

/** Which dwelling a community builds with what it knows. */
export function bestDwelling(s: Settlement): number {
  if (s.nomadic) return Building.SHELTER;
  // A handful of people put up tents; a growing community builds huts, then proper houses, then
  // stone houses — as far as its knowledge allows.
  const pop = s.population();
  if (pop < 10) return Building.SHELTER;
  if (pop >= 140 && s.tech[Tech.MASONRY] && s.catchment && s.catchment.stone > 0.3) return Building.STONE_HOUSE;
  if (pop >= 35 && s.tech[Tech.POLISHED_STONE]) return Building.HOUSE;
  if (s.tech[Tech.SHELTER] || s.tech[Tech.POLISHED_STONE]) return Building.HUT;
  return Building.SHELTER;
}

/** Chooses the next thing worth building, or -1. */
function chooseProject(s: Settlement, pop: number): number {
  const b = s.buildings;
  const cap = s.housingCapacity();
  const dwelling = bestDwelling(s);
  // Towns are housed by their neighbourhoods (see urban.ts); villages build house by house.
  const town = urbanMode(s);
  if (!town && cap < pop * 1.03) return dwelling;
  // The workshops, granaries and wells of a town are part of its neighbourhoods.
  if (s.nomadic || town) return -1;
  const c = s.catchment;
  if ((s.tech[Tech.AGRICULTURE] || s.tech[Tech.POTTERY]) && b[Building.GRANARY] < Math.ceil(pop / 260)) return Building.GRANARY;
  if (s.tech[Tech.STONE_TOOLS] && b[Building.WORKSHOP] < Math.ceil(pop / 320)) return Building.WORKSHOP;
  if (s.tech[Tech.POTTERY] && b[Building.KILN] < Math.ceil(pop / 500)) return Building.KILN;
  if (pop >= 70 && b[Building.SHRINE] < 1 + Math.floor(pop / 900)) return Building.SHRINE;
  if (pop >= 160 && b[Building.HALL] < 1) return Building.HALL;
  if (s.tech[Tech.HERDING] && b[Building.CORRAL] < Math.ceil((s.livestock[0] + s.livestock[1] + s.livestock[2] + s.livestock[5]) / 80)) return Building.CORRAL;
  if (s.tech[Tech.RAFTS] && c && (c.coastal || c.river > 120) && b[Building.DOCK] < 1 + Math.floor(pop / 1500)) return Building.DOCK;
  if (pop >= 220 && c && !c.freshWater && b[Building.WELL] < Math.ceil(pop / 400)) return Building.WELL;
  if (pop >= 220 && c && c.freshWater && b[Building.WELL] < Math.ceil(pop / 900)) return Building.WELL;
  if (s.tech[Tech.COPPER] && (s.metalAccess[0] || s.metalAccess[2]) && b[Building.SMITHY] < 1 + Math.floor(pop / 1800)) return Building.SMITHY;
  // One mining centre organises all the town's mines.
  if (s.mines.length > 0 && pop >= 60 && b[Building.MINE_CENTER] < 1) return Building.MINE_CENTER;
  // Food trades: mills and bakeries, butchers, dairies, a market, warehouses.
  if (s.tech[Tech.AGRICULTURE] && c && c.arable.length > 0 && pop >= 120 && b[Building.MILL] < Math.ceil(pop / 900)) return Building.MILL;
  if (b[Building.MILL] > 0 && s.tech[Tech.POTTERY] && pop >= 160 && b[Building.BAKERY] < Math.ceil(pop / 700)) return Building.BAKERY;
  const herds = s.livestock[0] + s.livestock[1] + s.livestock[2] + s.livestock[3] + s.livestock[5];
  if (s.tech[Tech.HERDING] && herds >= 25 && pop >= 140 && b[Building.BUTCHER] < Math.ceil(pop / 900)) return Building.BUTCHER;
  if (s.tech[Tech.POTTERY] && (s.animals[0] || s.animals[1] || s.animals[2]) && pop >= 180 && b[Building.DAIRY] < Math.ceil(pop / 1200)) return Building.DAIRY;
  if (pop >= 250 && b[Building.MARKET] < 1 + Math.floor(pop / 1500)) return Building.MARKET;
  if (pop >= 300 && b[Building.WAREHOUSE] < Math.ceil(pop / 1200)) return Building.WAREHOUSE;
  if (pop >= 320 && s.tech[Tech.POLISHED_STONE] && b[Building.PALISADE] < 1) return Building.PALISADE;
  // Replace old dwellings with better ones once everyone is housed.
  if (!town) {
    for (let old = Building.SHELTER; old < dwelling; old++) {
      if (b[old] > 0) return dwelling;
    }
  }
  return -1;
}

function advanceConstruction(sim: Simulation, s: Settlement, points: number, pop: number): void {
  if (s.buildTarget < 0) s.buildTarget = chooseProject(s, pop);
  let guard = 0;
  while (s.buildTarget >= 0 && guard++ < 400) {
    const def = BUILDINGS[s.buildTarget];
    // Materials must be on site before work starts.
    if (s.buildProgress === 0) {
      const g = s.goods;
      if (g[Good.WOOD] < def.wood || g[Good.STONE] < def.stone || g[Good.CLAY] < def.clay || g[Good.HIDES] < def.hides * 0.5) break;
    }
    const needPts = def.work - s.buildProgress;
    if (points < needPts) {
      s.buildProgress += points;
      points = 0;
      break;
    }
    points -= needPts;
    s.buildProgress = 0;
    s.goods[Good.WOOD] -= def.wood;
    s.goods[Good.STONE] -= def.stone;
    s.goods[Good.CLAY] -= def.clay;
    s.goods[Good.HIDES] = Math.max(0, s.goods[Good.HIDES] - def.hides * 0.5);
    s.buildings[s.buildTarget]++;
    // An upgrade retires one older dwelling.
    if (def.housing > 0 && s.housingCapacity() > pop * 1.12) {
      for (let old = Building.SHELTER; old < s.buildTarget; old++) {
        if (s.buildings[old] > 0) {
          s.buildings[old]--;
          break;
        }
      }
    }
    if (s.buildTarget === Building.SHRINE && s.buildings[Building.SHRINE] === 1) {
      sim.events.add(day0(sim), 'build', `${s.name} ergueu seu primeiro santuário.`, s.x, s.y, 1, s.id);
      s.note(sim.day, 'Primeiro santuário erguido.');
    } else if (s.buildTarget === Building.HALL && s.buildings[Building.HALL] === 1) {
      s.note(sim.day, 'Construída a casa do chefe.');
    } else if (s.buildTarget === Building.PALISADE) {
      sim.events.add(day0(sim), 'build', `${s.name} cercou-se com uma paliçada.`, s.x, s.y, 1, s.id);
      s.note(sim.day, 'Paliçada concluída.');
    }
    s.buildTarget = chooseProject(s, pop);
  }
}

function day0(sim: Simulation): number {
  return sim.day;
}

/** Sets the desired share of workers per job for the coming month. */
function planLabor(sim: Simulation, s: Settlement, pop: number, need: number, workers: number, indWorkers: number, toolF: number): void {
  const c = s.catchment;
  const plan = s.plan;
  plan.fill(0);
  if (!c || workers < 0.5) return;
  const wild = sim.wild;

  // Year-average food potentials (rations/month) and output per worker.
  let potPlants = 0;
  let potGame = 0;
  for (let k = 0; k < c.cells.length; k++) {
    const cell = c.cells[k];
    potPlants += c.cellPlants[k] * 2 * wild.plants[cell];
    potGame += c.cellGame[k] * 2 * wild.game[cell];
  }
  const sources: { job: number; pot: number; rate: number }[] = [];
  const huntF = (s.tech[Tech.BOW] ? 1.5 : s.tech[Tech.STONE_TOOLS] ? 1 : 0.6) * toolF;
  // Industrial societies no longer live from gathering and hunting.
  const wildFood = !s.tech[Tech.INDUSTRY];
  if (wildFood) {
    sources.push({ job: Job.FORAGER, pot: potPlants / 12, rate: FORAGE_RATE * toolF });
    sources.push({ job: Job.HUNTER, pot: potGame / 12, rate: HUNT_RATE * huntF });
  }
  if (c.fishMSY > 0) {
    const access = s.tech[Tech.SAILING] ? 1.7 : s.tech[Tech.RAFTS] ? 1.4 : s.tech[Tech.FISHING] ? 1 : 0.25;
    sources.push({ job: Job.FISHER, pot: (2 * s.fishStock * c.fishMSY * access) / 12, rate: FISH_RATE * toolF });
  }
  if (s.tech[Tech.AGRICULTURE] && c.arable.length > 0) {
    const draft = hasDraft(s);
    const perTile = farmLaborPerTile(s.tech, draft) / toolF;
    const ty = farmTechYield(s, draft);
    const n = Math.min(c.arable.length, 24);
    let avg = 0;
    for (let j = 0; j < n; j++) avg += c.arableYield[j];
    avg = (avg / Math.max(1, n)) * CULTIVABLE * ty;
    let total = 0;
    for (let j = 0; j < c.arable.length; j++) total += c.arableYield[j] * c.arableWeight[j];
    // A farmer's yearly crop spread over twelve months; farming is linear in labour until land runs out.
    sources.push({ job: Job.FARMER, pot: (total * CULTIVABLE * ty) / 12 / 0.8, rate: (avg / perTile / 12) * 1.25 });
  }
  let herdPot = 0;
  let herdLabor = 0;
  if (s.tech[Tech.HERDING]) {
    let any = false;
    for (let a = 0; a < ANIMAL_COUNT; a++) {
      if (!s.animals[a]) continue;
      any = true;
      const n = Math.max(2, s.livestock[a]);
      herdPot += (n * (ANIMALS[a].meat + ANIMALS[a].dairy + ANIMALS[a].eggs)) / 12;
      herdLabor += (n * ANIMALS[a].graze) / 35;
    }
    if (any) herdLabor = Math.max(1, herdLabor * 1.15);
  }

  // How much food to aim for: rebuild reserves when they are low.
  const reserveGoal = clamp(3 + (12 - c.growSum) * 0.9, 3, 11);
  // Farmers in a market economy also grow for the country's hungry cities.
  const pol = sim.polities[s.polity];
  const market = pol && pol.alive && pol.stage >= 2 && !s.nomadic ? clamp(pol.eco.foodIndex, 0.9, 8) : 1;
  const target = need * (s.foodMonths < reserveGoal ? 1.4 : 1.12) * market;
  const maxFood = workers * 0.94;

  sources.sort((a, b) => b.rate - a.rate);
  const assign = ASSIGN;
  assign.fill(0);
  let left = maxFood;
  let toGo = target;
  if (herdLabor > 0) {
    const L = Math.min(herdLabor, left * 0.35);
    assign[Job.HERDER] = L;
    left -= L;
    toGo -= herdPot * Math.min(1, L / herdLabor);
  }
  for (const src of sources) {
    if (toGo <= 0 || left <= 0) break;
    if (src.pot <= 0.01 || src.rate <= 0.01) continue;
    // Labour to gather what is still needed from this source, capped where returns collapse.
    const cap = (src.pot * 1.6) / src.rate;
    const frac = Math.min(0.8, toGo / src.pot);
    const want = (-Math.log(1 - frac) * src.pot) / src.rate;
    const L = Math.min(cap, want, left);
    assign[src.job] += L;
    left -= L;
    toGo -= saturating(src.pot, L, src.rate);
  }

  // Everyone else: builders, wood, stone, crafts, healing, lore.
  let free = workers - (maxFood - left);
  const give = (job: number, amount: number): void => {
    const a = Math.max(0, Math.min(amount, free));
    assign[job] += a;
    free -= a;
  };
  const housingDeficit = clamp01(1 - s.housingCapacity() / Math.max(1, pop * 1.03));
  const project = s.buildTarget >= 0 ? BUILDINGS[s.buildTarget] : null;
  if (project) {
    give(Job.BUILDER, workers * clamp(0.03 + housingDeficit * 0.25, 0.03, 0.22));
    const woodShort = project.wood * 3 + 4 - s.goods[Good.WOOD];
    if (c.woodTiles.length > 0 && woodShort > 0) give(Job.WOODCUTTER, Math.min(workers * 0.05 + 0.5, woodShort / (5 * toolF) + 0.5));
    if (s.goods[Good.STONE] < project.stone * 3 || s.goods[Good.CLAY] < project.clay * 3) give(Job.MINER, workers * 0.04 + 0.5);
  }
  if (s.tech[Tech.STONE_TOOLS]) {
    const shortTools = clamp01(1 - s.goods[Good.TOOLS] / Math.max(1, workers));
    give(Job.ARTISAN, workers * (0.03 + 0.07 * shortTools) + 0.3);
  }
  // Any workable deposit in the town's land draws miners (who then open the mines).
  let workable = false;
  for (let dep = 1; dep < c.deposits.length && !workable; dep++) if (c.deposits[dep] > 0 && s.tech[depositTech(dep)]) workable = true;
  if (workable) give(Job.MINER, workers * 0.03 + 0.5);
  if (s.tech[Tech.COPPER] && s.buildings[Building.SMITHY] > 0 && s.goods[Good.COPPER] + s.goods[Good.IRON] > 1) give(Job.SMITH, workers * 0.02 + 0.5);
  // In a market economy the rest of the workforce does what the national economy offers:
  // shops, offices, factories, schools, hospitals, the army — or nothing (unemployment).
  const mix = s.econ.jobMix;
  let mixSum = 0;
  for (let j = 1; j < JOB_COUNT; j++) mixSum += mix[j];
  const marketEconomy = mixSum > 0.5 && !s.nomadic;
  if (!marketEconomy) {
    if (pop >= 25) give(Job.HEALER, Math.max(1, pop / 90));
    if (s.tech[Tech.WRITING]) give(Job.SCHOLAR, workers * 0.015 + 0.5);
  } else if (free > 0) {
    if (s.tech[Tech.SCIENCE]) give(Job.SCIENTIST, workers * (eraOf(s.tech) >= 10 ? 0.006 : 0.003));
    else if (s.tech[Tech.WRITING]) give(Job.SCHOLAR, workers * 0.006 + 0.5);
    const rest = free;
    for (let j = 1; j < JOB_COUNT; j++) if (mix[j] > 0 && !isFoodJob(j)) assign[j] += rest * mix[j];
    free = 0;
  }
  // Spare hands go back to getting food (never wasted when people are hungry).
  if (free > 0) {
    let unsat = 0;
    for (const src of sources) if (src.pot > 0.01) unsat += src.pot;
    if (unsat > 0 && (s.ration < 0.98 || s.foodMonths < reserveGoal)) {
      for (const src of sources) if (src.pot > 0.01) assign[src.job] += (free * src.pot) / unsat;
      free = 0;
    } else {
      // Leisure: crafts and tinkering (counts towards research through the artisan share).
      assign[Job.ARTISAN] += free * 0.5;
      assign[Job.FORAGER] += free * 0.5;
      free = 0;
    }
  }
  let tot = 0;
  for (let j = 1; j < JOB_COUNT; j++) tot += assign[j];
  if (tot <= 0) return;
  for (let j = 1; j < JOB_COUNT; j++) {
    plan[j] = assign[j] / tot;
    s.gap[j] = plan[j] * indWorkers - s.tally.heads[j];
  }
  // Sustainable population with present skills: what the land yields in a year, with a safety margin.
  let sustain = 0;
  sustain += saturating(c.plantsMSY / 12, workers * 0.4, FORAGE_RATE * toolF);
  sustain += saturating(c.gameMSY / 12, workers * 0.3, HUNT_RATE * huntF);
  for (const src of sources) {
    if (src.job === Job.FISHER) sustain += (c.fishMSY * (s.tech[Tech.FISHING] ? 1 : 0.25)) / 12;
    if (src.job === Job.FARMER) sustain += src.pot * 0.8;
  }
  sustain += herdPot;
  s.capacity = sustain / (s.tech[Tech.FIRE] ? 0.9 : 1) / 0.82;
}
