import { bootstrapFootball } from './football';
import { livingPopulationTargets, livingTownCount } from './living';
import { clamp, clamp01, mod } from '../core/math';
import { Biome } from '../world/biomes';
import { FoodGroup } from '../world/resources';
import { seedWildlife, syncDomestic } from './animals';
import { DAYS_PER_YEAR } from './Clock';
import { setCalendarYear } from './timeline';
import { companiesMonthly, companiesYearly } from './companies';
import { Gov, createCurrency, polityDisplayName, type Polity } from './country';
import { computeCountryNeighbors, getRelation } from './diplomacy';
import { countryEconomyMonthly, medicineIndex, worldMarketsMonthly } from './econ';
import { bestDwelling, foodCapacity } from './economy';
import { ensureParties, holdElection } from './elections';
import { NAME_STYLES, pickStyle } from './names';
import { findLeaderCandidate, setRuler, targetPolicy } from './politics';
import { updateProvinces } from './provinces';
import { adoptSpecies } from './research';
import { buildNextRoad, planRoads } from './roads';
import { Landmark, type Settlement } from './Settlement';
import { applyLanduse, type Simulation } from './Simulation';
import { yearlyMarriages } from './social';
import { ERA_NAMES, Era, TECHS, TECH_COUNT, Tech, eraOf } from './tech';
import { computeCatchment, reachOf, recomputeAllTerritory, routeOpen, territoryRadius } from './territory';
import { BUILDINGS, Building, COHORTS, COHORT_YEARS, Good, Sex } from './types';
import { layoutCity, updateLandmarks, urbanMode } from './urban';
import { nationalPower, plantKind } from './power';
import { ensurePlants } from './energy';
import { equipAll } from './equipment';

/**
 * Worlds that begin in a later age.
 *
 * Instead of watching humanity spread from a few bands of foragers, the player can start in
 * Antiquity, the Middle Ages, the Age of Discovery, the Industrial era, the Contemporary era or
 * the Modern world. The planet is then populated with countries — each with its capital, cities
 * and villages, population, technology of its time, government, currency, provinces, parties,
 * roads and companies — and the ordinary simulation takes over from there.
 */

export interface StartEra {
  id: number;
  name: string;
  hint: string;
}

export const START_ERAS: StartEra[] = [
  { id: -1, name: 'Origem da humanidade', hint: 'Poucos bandos de caçadores-coletores. Toda a história ainda está por acontecer.' },
  { id: Era.ANTIQUITY, name: 'Antiguidade', hint: 'Reinos, cidades muradas, escrita, ferro e moedas.' },
  { id: Era.MEDIEVAL, name: 'Idade Média', hint: 'Reinos feudais, castelos, universidades e províncias.' },
  { id: Era.DISCOVERY, name: 'Era dos Descobrimentos', hint: 'Imprensa, navegação oceânica, pólvora e bancos.' },
  { id: Era.INDUSTRIAL, name: 'Era Industrial', hint: 'Fábricas, ferrovias, vapor e as primeiras democracias.' },
  { id: Era.CONTEMPORARY, name: 'Era Contemporânea', hint: 'Eletricidade, carros, aviões, rádio e grandes empresas.' },
  { id: Era.MODERN, name: 'Mundo Moderno', hint: 'Metrópoles, internet, aeroportos, multinacionais e eleições.' },
];

/** Typical size of a capital city in each era (people). */
function capitalSize(era: number, rng: Simulation['rng']): number {
  const base = era >= 11 ? 4e6 : era >= 10 ? 1.6e6 : era >= 9 ? 4e5 : era >= 8 ? 1.4e5 : era >= 7 ? 6e4 : 4e4;
  return base * Math.exp(rng.gauss() * 0.6);
}

/** Smallest place worth placing on the map in each era. */
function townFloor(era: number): number {
  return era >= 10 ? 1500 : era >= 9 ? 900 : 350;
}

interface Site {
  x: number;
  y: number;
  q: number;
}

/** How good a tile is for a city: fertile, watered, temperate, flat, by the coast or a river. */
function siteScore(sim: Simulation, x: number, y: number): number {
  const world = sim.world;
  const i = y * world.w + x;
  if (world.isWater(i) || world.elevation[i] > 2600) return 0;
  const b = world.biome(i);
  if (b === Biome.ICE) return 0;
  const t = world.tempMean(i);
  const p = world.precip(i);
  let q = 0.25 + world.fertility[i] / 255;
  if (world.hasRiver(i)) q += 0.6;
  if (world.coastal(i)) q += 0.45;
  q *= clamp01((t + 8) / 14) * clamp01((p + 100) / 500);
  if (b === Biome.HOT_DESERT) q *= 0.25;
  if (b === Biome.TUNDRA || b === Biome.ALPINE) q *= 0.25;
  q *= 1 - clamp01((world.elevation[i] - 1200) / 1800) * 0.7;
  return q;
}

/** Knows every technology up to the era, plus some of the era itself (the richer, the more). */
function techFor(era: number, dev: number, rng: Simulation['rng']): Uint8Array {
  const k = new Uint8Array(TECH_COUNT);
  for (let pass = 0; pass < 4; pass++) {
    for (const def of TECHS) {
      if (k[def.id]) continue;
      if (!def.requires.every((r) => k[r])) continue;
      if (def.era < era || (def.era === era && rng.chance(pass === 0 ? 0.25 + 0.7 * dev : 0))) k[def.id] = 1;
    }
  }
  // The era's defining technology always comes with it.
  const key = era >= 11 ? Tech.COMPUTERS : era >= 10 ? Tech.ELECTRICITY : era >= 9 ? Tech.STEAM : era >= 8 ? Tech.PRINTING : era >= 7 ? Tech.FEUDALISM : Tech.WRITING;
  const add = (t: number): void => {
    if (k[t]) return;
    for (const r of TECHS[t].requires) add(r);
    k[t] = 1;
  };
  add(key);
  if (era >= 7) add(Tech.COINAGE);
  if (era >= 6) add(Tech.LAW);
  return k;
}

/** Form of government typical of the era and the country's development. */
function governmentFor(era: number, dev: number, rng: Simulation['rng']): number {
  if (era <= 8) return Gov.MONARCHY;
  const r = rng.float();
  if (era === 9) return r < 0.45 ? Gov.MONARCHY : r < 0.7 ? Gov.CONST_MONARCHY : r < 0.9 ? Gov.PRES_REPUBLIC : Gov.PARL_REPUBLIC;
  const free = clamp01(0.25 + dev * 0.85);
  if (r < free) {
    const d = rng.float();
    return d < 0.45 ? Gov.PRES_REPUBLIC : d < 0.8 ? Gov.PARL_REPUBLIC : Gov.CONST_MONARCHY;
  }
  const a = rng.float();
  return a < 0.55 ? Gov.DICTATORSHIP : a < 0.8 ? Gov.JUNTA : Gov.MONARCHY;
}

/** Age structure: young, growing populations before the demographic transition; older after it. */
function fillCohorts(s: Settlement, pop: number, era: number, dev: number): void {
  const modern = era >= 10 ? dev : era >= 9 ? dev * 0.3 : 0;
  const growth = 0.035 * (1 - modern) + 0.004;
  const w = new Float32Array(COHORTS);
  let tot = 0;
  for (let b = 0; b < COHORTS; b++) {
    const age = b * COHORT_YEARS + 2.5;
    let v = Math.exp(-growth * age);
    const old = 55 - 15 * modern;
    if (age > old) v *= Math.exp(-(0.09 - 0.04 * modern) * (age - old));
    w[b] = v;
    tot += v;
  }
  for (let b = 0; b < COHORTS; b++) s.agg[b] = (pop * w[b]) / tot;
}

/** Houses, granaries, workshops… for villages drawn house by house. */
function furnish(s: Settlement, pop: number): void {
  const d = bestDwelling(s);
  s.buildings[d] = Math.ceil((pop * 1.05) / BUILDINGS[d].housing);
  s.buildings[Building.GRANARY] = Math.ceil(pop / 260);
  s.buildings[Building.WORKSHOP] = Math.ceil(pop / 320);
  s.buildings[Building.KILN] = Math.ceil(pop / 500);
  s.buildings[Building.SHRINE] = 1 + Math.floor(pop / 900);
  if (pop >= 160) s.buildings[Building.HALL] = 1;
  s.buildings[Building.WELL] = Math.ceil(pop / 600);
  s.buildings[Building.SMITHY] = 1 + Math.floor(pop / 1800);
  if (pop >= 320) s.buildings[Building.PALISADE] = 1;
}

/**
 * Populates an empty planet with the countries of a given era. `countries` and `cities` are
 * targets; the land available decides the final numbers. Returns the countries created.
 */
export function bootstrapEra(sim: Simulation, era: number, countries = 0, onProgress: (stage: string, f: number) => void = () => {}, calendarYear?: number): Polity[] {
  const it = bootstrapSteps(sim, era, countries, calendarYear);
  for (let r = it.next(); ; r = it.next()) {
    if (r.done) return r.value;
    onProgress(r.value[0], r.value[1]);
  }
}

/** The same, giving the page a chance to repaint its progress bar between steps. */
export async function bootstrapEraAsync(sim: Simulation, era: number, countries = 0, onProgress: (stage: string, f: number) => void = () => {}, calendarYear?: number): Promise<Polity[]> {
  const it = bootstrapSteps(sim, era, countries, calendarYear);
  for (let r = it.next(); ; r = it.next()) {
    if (r.done) return r.value;
    onProgress(r.value[0], r.value[1]);
    await new Promise((res) => setTimeout(res, 0));
  }
}

type Step = [string, number];

function* bootstrapSteps(sim: Simulation, era: number, countries: number, calendarYear?: number): Generator<Step, Polity[], void> {
  const world = sim.world;
  // The calendar, when the world begins in a given year: set before anything is written (news of
  // the first year of life mention years), so that this year of life ends in `calendarYear`.
  if (calendarYear !== undefined) setCalendarYear(sim, calendarYear - 1);
  // Historical and modern worlds come with their real metropolises: no city size limit.
  sim.config.rules.maxCityPop = 0;
  const rng = sim.rng;
  const area = (world.w * world.h) / (1024 * 512);
  // Living Population: fewer, fuller countries (each one is a few thousand individuals).
  const living = sim.config.living.enabled;
  const autoCountries = living ? Math.round(clamp(6 * Math.sqrt(area), 4, Math.max(4, Math.floor(sim.config.living.maxTotal / Math.max(500, sim.config.living.perCountry))))) : Math.round(clamp(22 * area, 6, 40));
  const nCountries = countries > 0 ? countries : autoCountries;

  // ── candidate sites (best first, spaced out) ──
  yield ['Escolhendo onde nascem as cidades…', 0.05];
  const cands: Site[] = [];
  const tries = Math.round(60000 * area);
  for (let k = 0; k < tries; k++) {
    const x = rng.int(world.w);
    const y = 3 + rng.int(world.h - 6);
    const q = siteScore(sim, x, y);
    if (q > 0.12) cands.push({ x, y, q: q * (0.75 + 0.5 * rng.float()) });
  }
  cands.sort((a, b) => b.q - a.q);
  const spacing = era >= 9 ? 13 : 11;
  const sites: Site[] = [];
  const grid = new Map<number, Site[]>();
  const cell = (x: number, y: number): number => Math.floor(y / spacing) * 10000 + Math.floor(mod(x, world.w) / spacing);
  const maxSites = Math.round(clamp(430 * area, 60, 900));
  for (const c of cands) {
    if (sites.length >= maxSites) break;
    let ok = true;
    const cx = Math.floor(c.x / spacing);
    const cy = Math.floor(c.y / spacing);
    for (let dy = -1; dy <= 1 && ok; dy++) {
      for (let dx = -1; dx <= 1 && ok; dx++) {
        const l = grid.get((cy + dy) * 10000 + mod(cx + dx, Math.ceil(world.w / spacing)));
        if (l) for (const o of l) if (world.dist(o.x, o.y, c.x, c.y) < spacing) ok = false;
      }
    }
    if (!ok) continue;
    sites.push(c);
    const key = cell(c.x, c.y);
    const l = grid.get(key);
    if (l) l.push(c);
    else grid.set(key, [c]);
  }
  if (sites.length === 0) return [];

  // ── capitals: the best sites, far apart ──
  const capMin = Math.max(45, Math.sqrt((world.w * world.h * 0.3) / nCountries) * 0.75);
  const capitals: Site[] = [];
  for (const s of sites) {
    if (capitals.length >= nCountries) break;
    if (capitals.every((c) => world.dist(c.x, c.y, s.x, s.y) >= capMin)) capitals.push(s);
  }

  // ── every site joins the nearest capital it can reach overland (or across a strait) ──
  const reachMax = era >= 10 ? 260 : era >= 8 ? 200 : 150;
  const members: Site[][] = capitals.map(() => []);
  for (const s of sites) {
    let best = -1;
    let bd = Infinity;
    for (let k = 0; k < capitals.length; k++) {
      const d = world.dist(capitals[k].x, capitals[k].y, s.x, s.y);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    if (best < 0 || bd > reachMax) continue;
    if (s !== capitals[best] && !routeOpen(sim, capitals[best].x, capitals[best].y, s.x, s.y, era >= 8 ? 30 : 10)) continue;
    members[best].push(s);
  }

  // ── countries ──
  yield ['Fundando países e cidades…', 0.15];
  const out: Polity[] = [];
  const usedStyles = new Set<number>();
  const devOf = new Map<number, number>();
  for (let k = 0; k < capitals.length; k++) {
    const capSite = capitals[k];
    const list = members[k].filter((s) => s !== capSite).sort((a, b) => b.q - a.q);
    const dev = clamp(0.2 + 0.75 * rng.float() * rng.float() + (era >= 10 ? 0.1 : 0), 0.12, 0.97);
    const ci = capSite.y * world.w + capSite.x;
    // Neighbouring countries sometimes share a heritage.
    let culture = -1;
    if (out.length > 0 && rng.chance(0.25)) {
      let nearest: Polity | null = null;
      let nd = Infinity;
      for (const o of out) {
        const oc = sim.settlements[o.capital];
        if (!oc) continue;
        const d = world.dist(oc.x, oc.y, capSite.x, capSite.y);
        if (d < nd) {
          nd = d;
          nearest = o;
        }
      }
      if (nearest && nd < capMin * 2.2) culture = nearest.culture;
    }
    if (culture < 0) {
      const style = pickStyle(rng, world.tempMean(ci), world.precip(ci), usedStyles);
      usedStyles.add(style);
      culture = sim.createCulture(style, 0).id;
    }
    const tech = techFor(era, dev, rng);
    const cap = sim.createSettlement(capSite.x, capSite.y, culture, -1, false);
    const p = sim.polities[cap.polity];
    const capPop = capitalSize(era, rng) * (0.6 + 0.8 * dev) * (0.6 + Math.min(1, list.length / 20));
    const cities: { s: Settlement; pop: number }[] = [{ s: cap, pop: capPop }];
    const nCities = living ? livingTownCount(sim, list.length) : Math.min(list.length, Math.round(4 + rng.float() * 30 * Math.min(1, list.length / 12)));
    for (let r = 0; r < nCities; r++) {
      const site = list[r];
      const pop = Math.max(townFloor(era) * (0.6 + rng.float()), (capPop / Math.pow(r + 2, 1.08)) * Math.exp(rng.gauss() * 0.45));
      const s = sim.createSettlement(site.x, site.y, culture, p.id, false, cap.id);
      cities.push({ s, pop });
    }
    // Living Population: a country of a few thousand individuals, most of them in the capital.
    if (living) livingPopulationTargets(sim, cities, capitals.length);
    for (const { s, pop } of cities) {
      s.tech.set(tech);
      s.nomadic = false;
      s.founded = sim.day - Math.round(DAYS_PER_YEAR * (50 + rng.int(400)));
      fillCohorts(s, pop, era, dev);
      devOf.set(s.id, dev);
      s.radius = territoryRadius(pop, false);
      s.reach = reachOf(s, pop);
      s.metalAccess.fill(1);
      s.ration = 1;
      s.diet = 0.8;
      s.peakPop = pop;
      // A town of its time: schooling, health and prosperity follow the country's development.
      const lit = era >= 10 ? 0.45 + 0.55 * dev : era >= 9 ? 0.15 + 0.45 * dev : era >= 8 ? 0.05 + 0.15 * dev : 0.03;
      s.econ.education = lit;
      s.econ.wealth = clamp01(dev * (era >= 10 ? 1 : 0.7) + (s === cap ? 0.08 : 0));
      s.econ.medicine = era >= 9 ? medicineIndex(s, 0.15 + 0.8 * dev) : 0;
      s.econ.happiness = 0.5;
    }
    // ── the state ──
    p.stage = 3;
    p.nationDay = 1;
    p.gov = governmentFor(era, dev, rng);
    p.founded = cap.founded;
    p.independence = cap.founded;
    p.eco.literacy = cap.econ.education;
    p.eco.humanCapital = cap.econ.education * 0.9;
    p.eco.infrastructure = era >= 9 ? 0.15 + 0.75 * dev : 0.08 + 0.2 * dev;
    p.eco.healthcare = era >= 9 ? 0.12 + 0.8 * dev : 0.05;
    p.army.soldiers = cities.reduce((a, c) => a + c.pop, 0) * (era >= 10 ? 0.005 : 0.01);
    if (cap.tech[Tech.COINAGE]) p.currency = createCurrency(rng, NAME_STYLES[sim.cultures[culture].style].key, p.name, sim.day);
    out.push(p);
  }
  sim.flags.firstVillage = true;
  sim.flags.firstChiefdom = true;
  sim.flags.firstKingdom = true;

  // ── land: territories, catchments, fields and towns ──
  yield ['Traçando fronteiras…', 0.3];
  recomputeAllTerritory(sim);
  const all = sim.settlements.filter((s): s is Settlement => !!s && s.alive);
  for (const s of all) {
    computeCatchment(sim, s);
    adoptSpecies(sim, s, true);
    computeCatchment(sim, s);
  }
  // Each country holds as many people as its land can feed (towns buy food from the countryside).
  for (const p of out) {
    let cap = 0;
    let pop = 0;
    for (const id of p.settlements) {
      const s = sim.settlements[id];
      if (!s) continue;
      cap += foodCapacity(s);
      pop += s.population();
    }
    // (Living Population: the country keeps the size the player chose, unless its land cannot feed it.)
    const k = clamp((0.82 * cap) / Math.max(1, pop), 0.01, sim.config.living.enabled ? 1 : 4);
    for (const id of p.settlements) {
      const s = sim.settlements[id];
      if (!s) continue;
      const np = sim.config.living.enabled ? Math.max(20, s.population() * k) : Math.max(townFloor(era) * 0.5, s.population() * k);
      fillCohorts(s, np, era, devOf.get(s.id) ?? 0.5);
      s.radius = territoryRadius(np, false);
      s.reach = reachOf(s, np);
      s.peakPop = np;
    }
  }
  recomputeAllTerritory(sim);
  for (const s of all) {
    computeCatchment(sim, s);
    const pop = s.population();
    s.econ.need = pop * 0.93;
    s.econ.foodOut = pop * 0.93;
    for (let a = 0; a < s.animals.length; a++) if (s.animals[a]) s.livestock[a] = Math.min(pop * 0.08, 400 + pop * 0.02);
    const need = pop;
    s.food[FoodGroup.GRAIN] = need * 2.4;
    s.food[FoodGroup.TUBER] = need * 0.6;
    s.food[FoodGroup.MEAT] = need * 0.4;
    s.food[FoodGroup.DAIRY] = need * 0.3;
    s.food[FoodGroup.VEGETABLE] = need * 0.3;
    s.goods[Good.TOOLS] = pop * 0.7;
    s.goods[Good.POTTERY] = pop * 0.5;
    s.goods[Good.CLOTH] = pop * 0.6;
    s.goods[Good.WOOD] = 60 + pop * 0.01;
    s.goods[Good.STONE] = 40 + pop * 0.01;
    s.goods[Good.CLAY] = 20;
    if (!urbanMode(s)) furnish(s, pop);
    s.farmArea = Math.min(s.catchment ? s.catchment.arableTiles * 0.7 : 0, pop / 900);
    applyLanduse(sim, s);
  }

  // ── people ──
  yield ['Criando os habitantes…', 0.45];
  const livingWorld = sim.config.living.enabled;
  for (const s of all) {
    // In a living world everybody is an individual; otherwise a sample of each town.
    const want = livingWorld ? Math.floor(s.population()) : Math.min(36, Math.floor(s.population()));
    let guard = 0;
    while (s.members.length < want && s.aggPop() >= 1 && sim.canAddIndividual(s) && guard++ < (livingWorld ? 100000 : 60)) {
      const r = rng.float() * s.aggPop();
      let acc = 0;
      let band = 0;
      for (let b = 0; b < COHORTS; b++) {
        acc += s.agg[b];
        if (r <= acc) {
          band = b;
          break;
        }
      }
      if (sim.materialize(s, band * COHORT_YEARS + 2, rng.chance(0.5) ? Sex.MALE : Sex.FEMALE) < 0) break;
    }
    if (livingWorld) s.agg.fill(0);
    yearlyMarriages(sim, s);
  }

  // ── institutions: rulers, parties, provinces ──
  yield ['Instalando governos…', 0.55];
  for (const p of out) {
    const lead = findLeaderCandidate(sim, p);
    if (lead >= 0) setRuler(sim, p, lead, p.gov === Gov.MONARCHY || p.gov === Gov.CONST_MONARCHY ? 'herdeiro do trono' : 'chefe de governo', 0);
    p.rulerSince = sim.day - rng.int(DAYS_PER_YEAR * 8);
    updateProvinces(sim, p);
    if (p.gov === Gov.CONST_MONARCHY || p.gov === Gov.PRES_REPUBLIC || p.gov === Gov.PARL_REPUBLIC) {
      ensureParties(sim, p);
    }
    p.policy = targetPolicy(sim, p, sim.parties[p.ruling] ?? null, lead);
    for (const sid of p.settlements) {
      const s = sim.settlements[sid];
      if (s && (urbanMode(s) || s.population() > 900)) {
        layoutCity(sim, s);
        updateLandmarks(sim, s);
        startPower(s, era);
      }
    }
  }

  // ── relations ──
  computeCountryNeighbors(sim);
  for (let a = 0; a < out.length; a++) {
    for (let b = a + 1; b < out.length; b++) {
      const pa = out[a];
      const pb = out[b];
      const near = sim.countryNeighbors.get(pa.id)?.has(pb.id) ?? false;
      const ca = sim.settlements[pa.capital];
      const cb = sim.settlements[pb.capital];
      if (!ca || !cb) continue;
      const far = world.dist(ca.x, ca.y, cb.x, cb.y);
      if (!near && far > 320) continue;
      const r = getRelation(sim, pa.id, pb.id);
      r.opinion = Math.round(clamp(rng.gauss() * 30 + (pa.culture === pb.culture ? 25 : 0) + (near ? -5 : 10), -80, 85));
      r.trade = r.opinion > 15 && era >= 7 && rng.chance(0.7);
      r.alliance = r.opinion > 55 && rng.chance(0.5);
    }
  }

  // ── roads and railways ──
  yield ['Construindo estradas e ferrovias…', 0.65];
  for (const p of out) planRoads(sim, p.id);
  let guard = 0;
  while (sim.roadQueue.length > 0 && guard++ < 4000) buildNextRoad(sim);

  // ── first months of the economy, companies and elections ──
  yield ['Abrindo mercados e empresas…', 0.8];
  for (let m = 0; m < 3; m++) {
    const corp = companiesMonthly(sim);
    worldMarketsMonthly(sim);
    for (const p of out) countryEconomyMonthly(sim, p, corp.get(p.id));
    if (m < 2) companiesYearly(sim);
  }
  for (const p of out) {
    if (p.gov === Gov.CONST_MONARCHY || p.gov === Gov.PRES_REPUBLIC || p.gov === Gov.PARL_REPUBLIC) {
      holdElection(sim, p, false);
      p.lastElection = sim.day - rng.int(DAYS_PER_YEAR * 3);
      p.nextElection = p.lastElection + sim.config.rules.electionYears * DAYS_PER_YEAR;
    }
  }
  for (const s of all) syncDomestic(sim, s);
  seedWildlife(sim);
  // A first year of life lets markets, jobs, schools and politics settle before the player arrives.
  yield ['Primeiro ano de história…', 0.9];
  for (let d = 0; d < DAYS_PER_YEAR; d++) {
    sim.stepDay();
    if (d % 30 === 29) yield ['Primeiro ano de história…', 0.9 + (0.09 * d) / DAYS_PER_YEAR];
  }
  if (calendarYear !== undefined) setCalendarYear(sim, calendarYear);

  // ── the record of the world so far ──
  for (let t = 0; t < TECH_COUNT; t++) {
    if (out.some((p) => sim.settlements[p.capital]?.tech[t])) sim.firstTech[t] = 1;
  }
  sim.worldEra = Math.max(...out.map((p) => eraOf(sim.settlements[p.capital]?.tech ?? new Uint8Array(TECH_COUNT))));
  const total = sim.totalPopulation();
  const first = sim.settlements[out[0]?.capital ?? -1];
  sim.events.news(
    sim.day,
    'god',
    `O mundo desperta na ${ERA_NAMES[era]}: ${out.length} países, ${all.length} cidades e ${Math.round(total).toLocaleString('pt-BR')} habitantes. ${out
      .slice()
      .sort((a, b) => b.eco.gdp - a.eco.gdp)
      .slice(0, 3)
      .map((p) => polityDisplayName(p))
      .join(', ')} são as maiores potências.`,
    first ? first.x : 0,
    first ? first.y : 0,
    3,
    { headline: `Começa a história na ${ERA_NAMES[era]}`, category: 'mundo' },
  );
  sim.paletteVersion++;
  equipAll(sim);
  // In an industrial or later start football already exists: clubs, leagues, the first World Cup bid.
  bootstrapFootball(sim, era);
  // The plants the towns already have become real plants (energy.ts).
  ensurePlants(sim, (s) => plantKind(sim, s));
  // Milestones the world reached before the story starts are not news.
  if (sim.settlements.some((s) => s && s.alive && s.landmarks[Landmark.POWER_PLANT] > 0)) sim.milestones.add('firstPowerPlant');
  for (const p of out) if (nationalPower(sim, p.id) >= 0.85) sim.milestones.add(`electrified:${p.id}`);
  yield ['Pronto.', 1];
  return out;
}

/** Cities of an industrial or later start already have power plants and part (or all) of a grid. */
function startPower(s: Settlement, era: number): void {
  if (!s.tech[Tech.ELECTRICITY]) return;
  const pop = s.population();
  const done = era >= 11 ? 0.97 : era >= 10 ? 0.85 : 0.25;
  s.power = Math.min(1, done * (pop > 50000 ? 1 : pop > 5000 ? 0.85 : 0.6));
  const cap = s.tech[Tech.NUCLEAR] ? 1500000 : s.tech[Tech.COMBUSTION] ? 600000 : 220000;
  if (pop >= 6000) s.landmarks[Landmark.POWER_PLANT] = Math.min(12, Math.max(1, Math.ceil((pop * s.power) / cap)));
}
