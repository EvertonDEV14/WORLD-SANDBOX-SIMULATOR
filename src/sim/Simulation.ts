import { clamp, clamp01, mod } from '../core/math';
import { CylNoise } from '../core/noise';
import { Rng } from '../core/rng';
import { Biome } from '../world/biomes';
import { Deposit, DEPOSITS } from '../world/resources';
import { Species } from '../world/species';
import { COVER_NOISE_SEED } from '../world/gen/generate';
import type { World } from '../world/World';
import { Animals, animalsDaily, seedWildlife, syncDomestic } from './animals';
import { CALENDAR, DAYS_PER_YEAR, yearOf } from './Clock';
import { companiesMonthly, companiesYearly, type Company, type CompanyTotals } from './companies';
import { type Bloc, type Party, type Polity, type Province, type Relation, type War } from './country';
import { crisesMonthly, obituary, worldEventsYearly } from './crises';
import { computeCountryNeighbors, diplomacyMonthly, endWarsOf, warStatus, warsMonthly } from './diplomacy';
import { armiesDaily, armyPosition, type ArmyGroup } from './armies';
import { emptyMedia, mediaMonthly, mediaYearly, type MediaState } from './media';
import { emptySpace, spaceMonthly, spaceYearly, type SpaceState } from './space';
import { DEFAULT_NAMING, chosenName, type NamingConfig } from './naming';
import { plantsMonthly, radiationAt, radiationYearly, type PowerPlant, type RadiationZone } from './energy';
import { DEFAULT_WEATHER, emptyMeteo, meteoDaily, meteoNews, stormAtPoint, tornadoDanger, type MeteoState, type WeatherConfig } from './meteo';
import { countryEconomyMonthly, economyYearEnd, worldMarketsMonthly } from './econ';
import { runSettlementMonth } from './economy';
import { ensureParties, holdElection } from './elections';
import { EventLog } from './events';
import { ageCrowd, updateCrowd, updatePerson } from './life';
import { abandon, arrive, maybeSettleDown, maybeSplit, nomadCheck } from './migration';
import { NAME_STYLES, composeName, makePlaceName, pickStyle } from './names';
import { climateYearly, natureYearly, vegetationSweep } from './nature';
import { People, PFlag } from './People';
import { countryPoliticsMonthly, countryPopulation, createPolity, setRuler, succession, updatePolity } from './politics';
import { provinceJoin, updateProvinces } from './provinces';
import { adoptSpecies, researchMonth } from './research';
import { buildNextRoad, hasRail, planRoads, pruneRoads, type RoadEdge, type RoadJob } from './roads';
import { DEFAULT_RULES, type WorldRules } from './rules';
import { Settlement, type Culture } from './Settlement';
import { chooseLeader, yearlyFriendships, yearlyMarriages } from './social';
import { TECH_COUNT, Tech } from './tech';
import { WildStock, claimTerritory, computeCatchment, nativeSpecies, territoryRadius } from './territory';
import { Building, COHORTS, COHORT_YEARS, DEATH_NAMES, Death, Good, Job, Mem, Sex, Skill, TRAIT_COUNT } from './types';
import { layoutCity, updateLandmarks, urbanMode } from './urban';
import { closeAllMines } from './mining';
import { powerMonthly, powerYearly } from './power';
import { equipmentMonthly } from './equipment';
import { expeditionsDaily, expeditionsYearly, overseasMigration, type Expedition } from './expeditions';
import { currenciesDaily, currenciesYearly, unionMonthly, updateWorldMacro, type WorldMacro } from './currency';
import { orgsYearly } from './orgs';
import { businessMonthly, businessYearly } from './business';
import { emptyFootball, footballDaily, footballYearly, type FootballState } from './football';
import type { Voyage } from './rankings';
import { LIVING_URBAN_SCALE, NO_HAZARDS, livingCanAdd, livingDaily, type Hazards } from './living';
import { ideologyYearly } from './ideology';
import { drawTraits } from './traits';
import { isNation } from './sandbox';
import { polityDisplayName } from './country';
import { Weather } from './Weather';

export interface SimConfig {
  /** Upper bound on people simulated one by one; beyond it, newborns join the statistical crowd. */
  maxIndividuals: number;
  /** Multiplier on the speed of technological change (1 = default). */
  pace: number;
  /** Whether nature produces its own disasters. */
  naturalDisasters: boolean;
  /** What the player allows the world to do (see rules.ts). */
  rules: WorldRules;
  /** Living Population mode (living.ts): every human an individual, a limit per country. */
  living: LivingConfig;
  /** Dynamic weather (meteo.ts): what may form, how often and how strong. */
  weather: WeatherConfig;
  /** How new countries, cities, leaders, companies and clubs are named (naming.ts). */
  names: NamingConfig;
}

export interface LivingConfig {
  /** Every human is simulated one by one (no statistical crowd). */
  enabled: boolean;
  /** Inhabitants a country can reach (individuals). */
  perCountry: number;
  /** Decision rhythm: 0 economy (every 3 days), 1 balanced (every 2 days), 2 high (daily). */
  quality: number;
  /** Safety limit for the whole world (individuals), whatever the number of countries. */
  maxTotal: number;
}

export const DEFAULT_LIVING: LivingConfig = { enabled: false, perCountry: 2000, quality: 1, maxTotal: 60000 };

export const DEFAULT_SIM_CONFIG: SimConfig = {
  maxIndividuals: 30000,
  pace: 1,
  naturalDisasters: true,
  rules: { ...DEFAULT_RULES },
  living: { ...DEFAULT_LIVING },
  weather: { ...DEFAULT_WEATHER },
  names: { mode: 'auto', lists: { countries: [], cities: [], leaders: [], companies: [], clubs: [] } },
};

/** Fills in settings missing from configurations saved by older versions. */
export function normalizeConfig(c: Partial<SimConfig>): SimConfig {
  return {
    maxIndividuals: c.maxIndividuals ?? DEFAULT_SIM_CONFIG.maxIndividuals,
    pace: c.pace ?? 1,
    naturalDisasters: c.naturalDisasters ?? true,
    rules: { ...DEFAULT_RULES, ...(c.rules ?? {}) },
    living: { ...DEFAULT_LIVING, ...(c.living ?? {}) },
    weather: { ...DEFAULT_WEATHER, ...(c.weather ?? {}) },
    names: { ...DEFAULT_NAMING, ...(c.names ?? {}), lists: { ...DEFAULT_NAMING.lists, ...(c.names?.lists ?? {}) } },
  };
}

/** A world sporting event (World Cup, Olympics). */
export interface SportEvent {
  year: number;
  kind: string;
  host: number;
  winner: number;
  second: number;
}

export interface Ruin {
  x: number;
  y: number;
  name: string;
  day: number;
  peak: number;
  buildings: number;
}

/** Short-lived visual effect emitted by the simulation (earthquake rings, eruptions…). */
export interface Effect {
  kind: 'quake' | 'eruption' | 'meteor' | 'storm' | 'flood' | 'bless' | 'battle' | 'fire' | 'launch';
  x: number;
  y: number;
  radius: number;
  /** Real-time stamps are assigned by the view; the simulation only provides the sim day. */
  day: number;
  id: number;
}

export interface HistorySample {
  year: number;
  population: number;
  settlements: number;
  polities: number;
}

/**
 * The simulation: owns every system and advances the world one day at a time.
 *
 * It has no dependency on rendering or the DOM — it runs identically in a browser, in a worker or
 * headless under Node (see tools/headless.ts and the tests). The user interface talks to it through
 * commands (src/sim/powers.ts) and read-only queries (src/sim/queries.ts).
 */
export class Simulation {
  readonly species: Species;
  readonly wild: WildStock;
  readonly weather: Weather;
  readonly coverNoise: CylNoise;
  rng: Rng;
  /** Separate stream for wildlife and vegetation, so nature does not perturb human history. */
  natureRng: Rng;
  day = 0;

  people = new People();
  /** Indexed by settlement id; slot 0 is unused, dead settlements become null. */
  settlements: (Settlement | null)[] = [null];
  private freeIds: number[] = [];
  /** Append-only names of every place that ever existed (birthplaces keep resolving). */
  placeNames: string[] = [''];
  polities: Polity[] = [];
  cultures: Culture[] = [];
  events = new EventLog();
  travelling = new Set<number>();
  ruins: Ruin[] = [];
  effects: Effect[] = [];
  private nextEffect = 1;

  /** Day+1 on which each technology first appeared anywhere (0 = never). */
  firstTech = new Int32Array(TECH_COUNT);
  firstSpecies = new Set<string>();
  worldEra = 0;
  flags = { firstVillage: false, firstChiefdom: false, firstKingdom: false };
  /** One-off world milestones already announced (first power plant, a country electrified…). */
  milestones = new Set<string>();
  /** Ships at sea: explorers and settlers (see expeditions.ts). */
  expeditions: Expedition[] = [];
  /** Terrain version the ships last checked their courses against. */
  shipTerrain = 0;
  /** Dangers other systems report to people deciding their day (weather, radiation…). */
  hazards: Hazards = NO_HAZARDS;
  /** Weather systems, tornadoes and lightning (meteo.ts). */
  meteo: MeteoState = emptyMeteo();
  /** Names already given by the player's naming mode (naming.ts), so none repeats. */
  namesUsed: string[] = [];
  /** Years added to the simulation's own count to make the calendar the player chose (timeline.ts). */
  yearOffset = 0;
  /** Space agencies, their missions and the world firsts (space.ts). */
  space: SpaceState = emptySpace();
  /** Film and game studios, their works and the awards (media.ts). */
  media: MediaState = emptyMedia();
  /** Power plants of every town (energy.ts) and the zones poisoned by nuclear accidents. */
  plants: PowerPlant[] = [];
  nextPlantId = 1;
  radiation: RadiationZone[] = [];
  /** Army groups of the countries at war (armies.ts). */
  armies: ArmyGroup[] = [];
  nextArmyId = 1;
  /** Position of an army group (war AI), or null. */
  armyPos(id: number): [number, number] | null {
    return armyPosition(this, id);
  }
  /** Voyages led by captains (for the explorers' ranking). */
  voyages: Voyage[] = [];
  /** Football: clubs, players, leagues, transfers and World Cups. */
  football: FootballState = emptyFootball();
  /** World inflation and growth of last month (recomputed monthly; the yardstick of currencies). */
  worldMacro: WorldMacro = { inflation: 0.03, growth: 0.02 };
  nextExpeditionId = 1;
  /** Island or continent of each tile (derived from the terrain; not saved). */
  landmass: Int32Array | null = null;
  landmassStamp = -1;
  /** Coastal land tiles (derived with the landmasses). */
  coastTiles: Int32Array | null = null;
  stats = { births: 0, deaths: 0, marriages: 0, settlementsFounded: 0 };
  /** Deaths of individually simulated people by cause (index = Death code). */
  deathsByCause = new Float64Array(DEATH_NAMES.length);
  history: HistorySample[] = [];
  /** Bumped when polity colours/borders change so the view rebuilds its palette. */
  paletteVersion = 0;

  /** Tiles whose tree cover is away from equilibrium → the cover (0..255) they are heading to. */
  disturbed = new Map<number, number>();
  /** Burning tiles → days left. */
  fires = new Map<number, number>();
  /** Springs created by the player: tile → added runoff. */
  springs = new Map<number, number>();

  /** Per-month cache of fuel dryness by climate cell (see disasters.ts). */
  drynessCache = new Map<number, number>();
  drynessMonth = -1;

  // ── nations and the modern world ──
  provinces: Province[] = [];
  parties: Party[] = [];
  /** Party membership of politicians: person uid → party id. */
  memberships = new Map<number, number>();
  /** Relations between countries, keyed by relKey(a, b). */
  relations = new Map<number, Relation>();
  wars: War[] = [];
  blocs: Bloc[] = [];
  /** Countries whose territories touch (recomputed yearly). */
  countryNeighbors = new Map<number, Set<number>>();
  companies: Company[] = [];
  /** Company with the highest market value (−1 none). */
  topCompany = -1;
  /** Company results of the last month by country (read by the interface). */
  corpTotals = new Map<number, CompanyTotals>();
  roadEdges: RoadEdge[] = [];
  roadIndex = new Map<string, number>();
  roadQueue: RoadJob[] = [];
  animals = new Animals();
  sports: SportEvent[] = [];
  /** Months left of a world oil shock. */
  oilShock = 0;
  /** Global warming since industrialisation (°C) and the part already applied to the climate. */
  warming = 0;
  warmingApplied = 0;
  /** Next stripe of the vegetation sweep. */
  sweepPart = 0;
  /** Former rulers: person uid → country id. */
  rulersPast = new Map<number, number>();
  /** World price of each mineral relative to its base value. */
  commodityPrice = new Float32Array(DEPOSITS.length).fill(1);
  /** Names given by the player to people: uid → name. */
  customNames = new Map<number, string>();

  private neighborCache = new Map<number, number[]>();
  /**
   * Native species of each settlement's land, cached for the day only: territories change all the
   * time, and a cache that outlived them would make a loaded game (which starts with an empty
   * cache) diverge from the one that was saved.
   */
  private nativeCache = new Map<number, { day: number; crops: number[]; animals: number[] }>();
  private usedStyles = new Set<number>();

  constructor(
    readonly world: World,
    readonly config: SimConfig = { ...DEFAULT_SIM_CONFIG },
    seed = world.params.seed,
  ) {
    this.rng = new Rng(seed ^ 0x5eed1234);
    this.natureRng = new Rng(seed ^ 0x0a417a15);
    this.species = new Species(world);
    this.wild = new WildStock(world);
    this.weather = new Weather(world);
    this.coverNoise = new CylNoise(world.params.seed + COVER_NOISE_SEED, world.w);
    if (!this.config.rules) this.config.rules = { ...DEFAULT_RULES };
    // Each world owns its settings (never the shared defaults).
    (this.config as { living: LivingConfig }).living = { ...DEFAULT_LIVING, ...(this.config.living ?? {}) };
    (this.config as { weather: WeatherConfig }).weather = { ...DEFAULT_WEATHER, ...(this.config.weather ?? {}) };
    (this.config as { names: NamingConfig }).names = { ...DEFAULT_NAMING, ...(this.config.names ?? {}), lists: { ...DEFAULT_NAMING.lists, ...(this.config.names?.lists ?? {}) } };
    // A new world starts with the plain calendar (loading a save restores its own).
    CALENDAR.offset = 0;
    // What people feel around them: storms to shelter from, tornadoes to flee.
    this.hazards = { at: (x, y) => Math.max(tornadoDanger(this, x, y), radiationAt(this, x, y)), storm: (x, y) => stormAtPoint(this, x, y) };
  }

  // ───────────────────────────── time ─────────────────────────────

  get year(): number {
    return yearOf(this.day);
  }

  /** Advances the world by one day. */
  stepDay(): void {
    const d = ++this.day;
    expeditionsDaily(this);
    currenciesDaily(this);
    footballDaily(this);

    // Groups on the move reach their destination.
    if (this.travelling.size > 0) {
      for (const id of Array.from(this.travelling)) {
        const s = this.settlements[id];
        if (!s || !s.alive) this.travelling.delete(id);
        else if (s.travel && d >= s.travel.end) arrive(this, s);
      }
    }

    // Each person takes a turn once every 30 days (staggered by slot).
    const p = this.people;
    for (let i = d % 30; i < p.hi; i += 30) if (p.alive[i]) updatePerson(this, i);
    // Living Population: the day of every individual (needs, plans, journeys).
    meteoDaily(this);
    if (d % 2 === 0) meteoNews(this);
    armiesDaily(this);
    livingDaily(this);

    // Each settlement runs its economy once every 30 days and its yearly affairs once a year.
    const n = this.settlements.length;
    // Monthly turn: ids congruent to −d (mod 30).
    for (let id = (30 - (d % 30)) % 30 || 30; id < n; id += 30) {
      const s = this.settlements[id];
      if (s && s.alive) this.monthly(s);
    }
    // Yearly turn: id·37 ≡ −d (mod 365)  ⇔  id ≡ −d·37⁻¹ (mod 365); 37⁻¹ ≡ 148.
    for (let id = (((DAYS_PER_YEAR - (d % DAYS_PER_YEAR)) * 148) % DAYS_PER_YEAR) || DAYS_PER_YEAR; id < n; id += DAYS_PER_YEAR) {
      const s = this.settlements[id];
      if (s && s.alive) this.yearly(s);
    }
    for (let k = 0; k < this.polities.length; k++) {
      if ((k * 13 + d) % DAYS_PER_YEAR === 0) {
        const pol = this.polities[k];
        updatePolity(this, pol);
        if (pol.alive) {
          updateProvinces(this, pol);
          planRoads(this, pol.id);
          this.checkNationhood(pol);
        }
      }
    }

    // Nations: the economy, then politics, once a month; diplomacy and wars a few days later.
    if (d % 30 === 15) this.nationalMonth();
    if (d % 30 === 3) plantsMonthly(this);
    if (d % 30 === 16) mediaMonthly(this);
    if (d % 30 === 19) spaceMonthly(this);
    if (d % 30 === 22) {
      diplomacyMonthly(this);
      warsMonthly(this);
      crisesMonthly(this);
    }

    if (this.fires.size > 0) stepFires(this);
    if (d % 30 === 7) {
      this.weather.update(d);
      if (this.config.naturalDisasters && this.config.rules.disasters > 0) naturalHazards(this);
    }
    if (d % 90 === 45) this.vegetationSuccession();
    if (d % 5 === 2) vegetationSweep(this);
    if (d % 2 === 1 && this.roadQueue.length > 0) buildNextRoad(this);
    animalsDaily(this);
    if (d % DAYS_PER_YEAR === 0) this.endOfYear();
  }

  /** A settled people that grew enough becomes a nation: its own colour, frontier and banner. */
  private checkNationhood(pol: Polity): void {
    if (pol.nationDay > 0 || !isNation(this, pol)) return;
    pol.nationDay = Math.max(1, this.day);
    this.paletteVersion++;
    const cap = this.settlements[pol.capital];
    if (!cap) return;
    const name = polityDisplayName(pol);
    pol.chronicle.push({ day: this.day, text: `O povo de ${cap.name} funda ${name}.` });
    const n = this.polities.filter((o) => o.alive && o.nationDay > 0).length;
    this.events.news(this.day, 'polity', `O povo de ${cap.name} funda uma nação: ${name}.${n === 1 ? ' É a primeira nação do mundo.' : ''}`, cap.x, cap.y, n === 1 ? 3 : 2, {
      country: pol.id,
      settlement: cap.id,
      headline: n === 1 ? `Nasce a primeira nação do mundo: ${pol.name}` : `Nasce a nação ${pol.name}`,
    });
  }

  /** One month of every country's economy and politics. */
  private nationalMonth(): void {
    const corp = companiesMonthly(this);
    this.corpTotals = corp;
    businessMonthly(this);
    worldMarketsMonthly(this);
    equipmentMonthly(this);
    updateWorldMacro(this);
    for (const p of this.polities) {
      if (!p.alive || p.stage < 2) continue;
      countryEconomyMonthly(this, p, corp.get(p.id));
      countryPoliticsMonthly(this, p);
    }
    unionMonthly(this);
  }

  private monthly(s: Settlement): void {
    updateCrowd(this, s);
    runSettlementMonth(this, s);
    powerMonthly(this, s);
    if (!s.travel) {
      researchMonth(this, s);
      nomadCheck(this, s);
    }
    this.stepEpidemic(s);
    syncDomestic(this, s);
    // Small communities pair up month by month (a year is long for a group of a few families).
    if (s.members.length >= 2 && s.population() < 200) yearlyMarriages(this, s);
    // War and disaster damage is repaired over a few years (faster in rich places).
    if (s.damage > 0) s.damage = Math.max(0, s.damage - 0.015 - 0.02 * s.econ.wealth);
    if (s.population() < 2) {
      abandon(this, s, s.hungerMonths > 3 ? 'fome' : s.epidemic ? 'epidemia' : 'despovoamento');
    }
  }

  private yearly(s: Settlement): void {
    const pop = s.population();
    ageCrowd(s);
    if (!s.travel) {
      const r = territoryRadius(pop, s.nomadic);
      if (r > s.radius + 0.3) {
        s.radius = r;
        claimTerritory(this, s);
        this.nativeCache.delete(s.id);
      }
      // A camp pitched in the last months already has an up-to-date survey of its land.
      // Big territories change slowly: their survey is renewed every few years.
      const stale = this.day - s.catchmentDay > (s.reach > 24 ? 3 : 1) * DAYS_PER_YEAR - 5;
      if (!s.catchment || (!s.nomadic && stale) || (s.nomadic && this.day - s.lastMoveDay > 200)) computeCatchment(this, s);
      applyLanduse(this, s);
      if (urbanMode(s) || s.urbanTiles > 0) {
        layoutCity(this, s);
        updateLandmarks(this, s);
      }
    }
    this.updateNeighborTech(s);
    this.keepSample(s);
    yearlyMarriages(this, s);
    yearlyFriendships(this, s);
    const leader = this.people.slotOf(s.leaderUid);
    if (leader < 0 || this.people.settlement[leader] !== s.id) chooseLeader(this, s, s.leaderUid);
    if (!s.travel) {
      if (adoptSpecies(this, s, false)) computeCatchment(this, s);
      this.updateMetalAccess(s);
      maybeSettleDown(this, s);
      maybeSplit(this, s);
      this.maybeEpidemic(s);
    }
    // Chronicle of hardship.
    if (s.hungerMonths >= 4) {
      const big = pop >= 300;
      s.note(this.day, 'Ano de fome.');
      if (big) this.events.add(this.day, 'famine', `Fome em ${s.name}: as reservas acabaram.`, s.x, s.y, pop >= 2000 ? 2 : 1, s.id);
      s.hungerMonths = 0;
    }
    if (s.dryMonths >= 4) {
      s.note(this.day, 'Seca prolongada prejudicou as colheitas e a coleta.');
      if (pop >= 300) this.events.add(this.day, 'weather', `Seca prolongada castiga ${s.name}.`, s.x, s.y, 1, s.id);
      s.dryMonths = 0;
    }
    s.popHistory.push(Math.round(pop));
    if (s.popHistory.length > 240) s.popHistory.shift();
  }

  private endOfYear(): void {
    radiationYearly(this);
    mediaYearly(this);
    spaceYearly(this);
    let settlements = 0;
    for (const s of this.settlements) if (s && s.alive) settlements++;
    let polities = 0;
    for (const p of this.polities) if (p.alive) polities++;
    const y = this.year;
    // Dense for the first centuries, then sparser, so the chart stays light over millennia.
    if (y <= 400 || y % 5 === 0) this.history.push({ year: y, population: Math.round(this.totalPopulation()), settlements, polities });
    if (this.history.length > 2600) this.history = this.history.filter((_, i) => i % 2 === 0);
    if (y % 10 === 0) this.people.pruneArchive();
    if (this.effects.length > 0) this.effects = this.effects.filter((e) => this.day - e.day < 400);
    computeCountryNeighbors(this);
    companiesYearly(this);
    businessYearly(this);
    ideologyYearly(this);
    orgsYearly(this);
    currenciesYearly(this);
    footballYearly(this);
    worldEventsYearly(this);
    economyYearEnd(this);
    natureYearly(this);
    climateYearly(this);
    powerYearly(this);
    expeditionsYearly(this);
    for (const p of this.polities) if (p.alive && p.stage >= 2) overseasMigration(this, p);
    pruneRoads(this);
  }

  // ───────────────────────────── nations (used by the country modules) ─────────────────────────────

  provinceJoin(s: Settlement): void {
    provinceJoin(this, s);
  }

  endWarsOf(country: number): void {
    endWarsOf(this, country);
  }

  /** +1 winning a war, −1 losing, 0 at peace. */
  warStatus(country: number): number {
    return warStatus(this, country);
  }

  isLosingWar(country: number): boolean {
    return warStatus(this, country) < 0;
  }

  ensureParties(p: Polity): void {
    ensureParties(this, p);
  }

  holdElection(p: Polity, early: boolean): void {
    holdElection(this, p, early);
  }

  installRuler(p: Polity, slot: number, reason: string): void {
    setRuler(this, p, slot, reason);
  }

  sameBloc(a: number, b: number): boolean {
    for (const bl of this.blocs) if (bl.alive && bl.members.includes(a) && bl.members.includes(b)) return true;
    return false;
  }

  countryPopulation(p: Polity): number {
    return countryPopulation(this, p);
  }

  hasRail(sid: number): boolean {
    return hasRail(this, sid);
  }

  // ───────────────────────────── entities ─────────────────────────────

  totalPopulation(): number {
    let t = 0;
    for (const s of this.settlements) if (s && s.alive) t += s.population();
    return t;
  }

  aliveSettlements(): number {
    let n = 0;
    for (const s of this.settlements) if (s && s.alive) n++;
    return n;
  }

  createCulture(style: number, origin: number): Culture {
    const c: Culture = { id: this.cultures.length, name: makePlaceName(NAME_STYLES[style], this.rng), style, founded: this.day, origin };
    this.cultures.push(c);
    this.usedStyles.add(style);
    return c;
  }

  createSettlement(x: number, y: number, culture: number, polity: number, nomadic: boolean, parent = 0): Settlement {
    const s = new Settlement();
    s.id = this.freeIds.length > 0 ? (this.freeIds.pop() as number) : this.settlements.length;
    s.x = mod(x, this.world.w);
    s.y = y;
    s.culture = culture;
    s.nomadic = nomadic;
    s.parent = parent;
    s.founded = this.day;
    s.lastMoveDay = this.day;
    s.urbanScale = this.config.living.enabled ? LIVING_URBAN_SCALE : 1;
    const style = NAME_STYLES[this.cultures[culture].style];
    // Avoid duplicate names among living settlements.
    let name = chosenName(this, 'cities', style.key) ?? makePlaceName(style, this.rng);
    for (let tries = 0; tries < 6 && this.settlements.some((o) => o && o.alive && o.name === name); tries++) name = makePlaceName(style, this.rng);
    s.name = name;
    s.placeId = this.placeNames.length;
    this.placeNames.push(name);
    s.radius = territoryRadius(30, nomadic);
    this.settlements[s.id] = s;
    if (polity >= 0 && this.polities[polity] && this.polities[polity].alive) {
      s.polity = polity;
      this.polities[polity].settlements.push(s.id);
    } else createPolity(this, s);
    this.invalidateNeighbors();
    this.paletteVersion++;
    return s;
  }

  removeSettlement(s: Settlement): void {
    closeAllMines(this, s);
    const pol = this.polities[s.polity];
    if (pol) pol.settlements = pol.settlements.filter((id) => id !== s.id);
    this.settlements[s.id] = null;
    this.freeIds.push(s.id);
    this.neighborCache.clear();
    this.nativeCache.delete(s.id);
    this.paletteVersion++;
  }

  /** True while the detailed-population budget allows one more individual in this settlement. */
  canAddIndividual(s: Settlement): boolean {
    // Living Population: everybody is an individual, up to the country's limit.
    if (this.config.living.enabled) return livingCanAdd(this, s);
    if (this.people.count >= this.config.maxIndividuals) return false;
    const per = clamp((this.config.maxIndividuals / Math.max(1, this.aliveSettlementsCached())) * 1.4, 40, 400);
    return s.members.length < per;
  }

  private aliveCount = 0;
  private aliveStamp = -1;
  private aliveSettlementsCached(): number {
    if (this.aliveStamp !== this.day) {
      this.aliveStamp = this.day;
      this.aliveCount = this.aliveSettlements();
    }
    return this.aliveCount;
  }

  private addMember(s: Settlement, i: number): void {
    this.people.settlement[i] = s.id;
    this.people.memberIdx[i] = s.members.length;
    s.members.push(i);
  }

  private dropMember(s: Settlement, i: number): void {
    const p = this.people;
    const idx = p.memberIdx[i];
    const last = s.members.length - 1;
    if (idx < 0 || idx > last || s.members[idx] !== i) return;
    const moved = s.members[last];
    s.members[idx] = moved;
    p.memberIdx[moved] = idx;
    s.members.pop();
    p.memberIdx[i] = -1;
  }

  /** Creates a person with the given basics; personality and health are drawn here. */
  createPerson(s: Settlement, sex: number, ageYears: number, family: number, culture: number, father = 0, mother = 0): number {
    const p = this.people;
    const rng = this.rng;
    const i = p.alloc();
    const style = NAME_STYLES[this.cultures[culture].style];
    p.sex[i] = sex;
    p.birthDay[i] = Math.round(this.day - ageYears * DAYS_PER_YEAR - rng.int(300));
    p.given[i] = rng.int(sex === Sex.FEMALE ? style.female.length : style.male.length);
    p.family[i] = family;
    p.culture[i] = culture;
    p.father[i] = father;
    p.mother[i] = mother;
    p.birthPlace[i] = s.placeId;
    p.household[i] = 0;
    p.health[i] = 80;
    p.nutrition[i] = Math.round(clamp(s.ration, 0.5, 1) * 100);
    p.mood[i] = 55;
    const tb = i * TRAIT_COUNT;
    const fs = p.slotOf(father);
    const ms = p.slotOf(mother);
    for (let k = 0; k < TRAIT_COUNT; k++) {
      // Temperament is partly inherited, partly one's own.
      let base = 0;
      let nPar = 0;
      if (fs >= 0) {
        base += p.traits[fs * TRAIT_COUNT + k];
        nPar++;
      }
      if (ms >= 0) {
        base += p.traits[ms * TRAIT_COUNT + k];
        nPar++;
      }
      const v = nPar > 0 ? (base / nPar) * 0.55 + rng.gauss() * 34 : rng.gauss() * 42;
      p.traits[tb + k] = clamp(Math.round(v), -100, 100);
    }
    this.drawLook(s, i, fs, ms);
    drawTraits(this, i, fs, ms);
    this.addMember(s, i);
    return i;
  }

  /**
   * Appearance: skin tone and hair follow the parents, or — for people without known parents —
   * the sunlight of their homeland and their people's heritage.
   */
  private drawLook(s: Settlement, i: number, fs: number, ms: number): void {
    const p = this.people;
    const rng = this.rng;
    const L = i * 4;
    const female = p.sex[i] === Sex.FEMALE;
    if (fs >= 0 || ms >= 0) {
      const a = fs >= 0 ? fs : ms;
      const b = ms >= 0 ? ms : fs;
      p.look[L] = clamp(Math.round((p.look[a * 4] + p.look[b * 4]) / 2 + rng.gauss() * 0.6), 0, 7);
      p.look[L + 1] = rng.chance(0.5) ? p.look[a * 4 + 1] : p.look[b * 4 + 1];
    } else {
      const lat = Math.abs(90 - ((s.y + 0.5) / this.world.h) * 180);
      const heritage = ((this.cultures[p.culture[i]]?.style ?? 0) * 37) % 5 - 2;
      const skin = clamp(Math.round(6.2 - lat / 11 + heritage * 0.5 + rng.gauss() * 0.8), 0, 7);
      p.look[L] = skin;
      // Darker skin goes with dark hair; fair skin allows blond and red.
      let hair = skin >= 4 ? (rng.chance(0.8) ? 0 : 1) : skin >= 2 ? rng.pick([0, 1, 1, 2, 2, 3]) : rng.pick([1, 2, 2, 3, 4, 4, 5]);
      if (hair > 5) hair = 5;
      p.look[L + 1] = hair;
    }
    p.look[L + 2] = female ? 4 + rng.int(4) : rng.int(4);
    p.look[L + 3] = rng.int(4);
  }

  /** Schooling of someone joining the detailed population as an adult, as common as in their town. */
  private drawEducation(s: Settlement, i: number, age: number): void {
    const e = s.econ.education;
    if (!(e > 0.05)) return;
    const p = this.people;
    const rng = this.rng;
    if (age >= 11 && rng.chance(Math.min(1, e * 1.05))) p.edu[i] = 1;
    if (age >= 18 && p.edu[i] >= 1 && rng.chance(e * 0.85)) p.edu[i] = 2;
    if (age >= 23 && p.edu[i] >= 2 && s.tech[Tech.UNIVERSITY] && rng.chance(e * e * 0.55)) p.edu[i] = 3;
  }

  /** A newborn of an individually simulated mother. */
  createChild(s: Settlement, mother: number, father: number, fatherUid: number): number {
    const p = this.people;
    const sex = this.rng.chance(0.512) ? Sex.MALE : Sex.FEMALE;
    const family = father >= 0 ? p.family[father] : p.family[mother];
    const culture = father >= 0 ? p.culture[father] : p.culture[mother];
    const i = this.createPerson(s, sex, 0, family, culture, fatherUid, p.uid[mother]);
    p.birthDay[i] = this.day;
    p.household[i] = p.household[mother];
    p.health[i] = 70;
    return i;
  }

  /**
   * Turns one member of the statistical crowd into a fully simulated individual of roughly the
   * requested age (used for marriages and to keep a representative sample in every settlement).
   */
  materialize(s: Settlement, ageYears: number, sex: number): number {
    let band = Math.min(COHORTS - 1, Math.floor(ageYears / COHORT_YEARS));
    // Take from the nearest non-empty band.
    let found = -1;
    for (let d = 0; d < COHORTS; d++) {
      if (band - d >= 0 && s.agg[band - d] >= 1) {
        found = band - d;
        break;
      }
      if (band + d < COHORTS && s.agg[band + d] >= 1) {
        found = band + d;
        break;
      }
    }
    if (found < 0) return -1;
    band = found;
    s.agg[band] -= 1;
    const age = band * COHORT_YEARS + this.rng.float() * COHORT_YEARS;
    const culture = s.culture;
    const style = NAME_STYLES[this.cultures[culture].style];
    const i = this.createPerson(s, sex, age, this.rng.int(style.family.length), culture);
    const p = this.people;
    p.flags[i] |= PFlag.FROM_CROWD;
    p.household[i] = p.nextHousehold++;
    if (age >= 14) {
      p.skills[i * 10 + Skill.FORAGE] = 20 + this.rng.int(40);
      p.skills[i * 10 + Skill.HUNT] = 15 + this.rng.int(40);
      p.skills[i * 10 + Skill.LABOR] = 20 + this.rng.int(40);
      if (s.tech[Tech.AGRICULTURE]) p.skills[i * 10 + Skill.FARM] = 25 + this.rng.int(45);
      if (s.tech[Tech.WRITING]) {
        p.skills[i * 10 + Skill.CRAFT] = 15 + this.rng.int(45);
        p.skills[i * 10 + Skill.LORE] = 5 + this.rng.int(40);
        p.skills[i * 10 + Skill.BUILD] = 10 + this.rng.int(40);
      }
    }
    this.drawEducation(s, i, age);
    return i;
  }

  /** Keeps a representative sample of named individuals in a settlement that has a crowd. */
  private keepSample(s: Settlement): void {
    const want = Math.min(36, Math.floor(s.population()));
    let guard = 0;
    while (s.members.length < want && s.aggPop() >= 1 && this.canAddIndividual(s) && guard++ < 12) {
      // Draw an age in proportion to the crowd's age structure.
      const r = this.rng.float() * s.aggPop();
      let acc = 0;
      let band = 0;
      for (let b = 0; b < COHORTS; b++) {
        acc += s.agg[b];
        if (r <= acc) {
          band = b;
          break;
        }
      }
      if (this.materialize(s, band * COHORT_YEARS + 2, this.rng.chance(0.5) ? Sex.MALE : Sex.FEMALE) < 0) break;
    }
  }

  /** Moves a person to another settlement. */
  movePerson(i: number, dest: Settlement, remember: boolean): void {
    const p = this.people;
    const from = this.settlements[p.settlement[i]];
    if (from === dest) return;
    if (from) {
      this.dropMember(from, i);
      if (from.leaderUid === p.uid[i]) {
        from.leaderUid = 0;
        p.flags[i] &= ~PFlag.LEADER;
        if (p.job[i] === Job.LEADER) p.job[i] = Job.NONE;
      }
    }
    this.addMember(dest, i);
    if (remember) p.remember(i, Mem.MOVED, this.day, dest.placeId);
  }

  /** Death of an individual: relatives remember, goods are inherited, the record is archived. */
  killPerson(i: number, cause: number): void {
    const p = this.people;
    if (!p.alive[i]) return;
    const uid = p.uid[i];
    const s = this.settlements[p.settlement[i]];
    const day = this.day;
    const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
    this.deathsByCause[cause]++;
    const sp = p.slotOf(p.spouse[i]);
    if (sp >= 0) {
      p.spouse[sp] = 0;
      p.remember(sp, Mem.SPOUSE_DIED, day, uid);
      p.grief[sp] = Math.min(100, p.grief[sp] + 45);
      p.wealth[sp] += p.wealth[i];
      p.wealth[i] = 0;
    }
    const fa = p.slotOf(p.father[i]);
    if (fa >= 0) {
      p.remember(fa, Mem.CHILD_DIED, day, uid);
      p.grief[fa] = Math.min(100, p.grief[fa] + 40);
    }
    const mo = p.slotOf(p.mother[i]);
    if (mo >= 0) {
      p.remember(mo, Mem.CHILD_DIED, day, uid);
      p.grief[mo] = Math.min(100, p.grief[mo] + 45);
    }
    if (s) {
      // Children and siblings living in the same place.
      const heirs: number[] = [];
      for (const j of s.members) {
        if (j === i) continue;
        if (p.father[j] === uid || p.mother[j] === uid) {
          p.remember(j, Mem.PARENT_DIED, day, uid);
          p.grief[j] = Math.min(100, p.grief[j] + 28);
          heirs.push(j);
        } else if (age < 40 && p.mother[i] !== 0 && p.mother[j] === p.mother[i]) {
          p.remember(j, Mem.SIBLING_DIED, day, uid);
          p.grief[j] = Math.min(100, p.grief[j] + 15);
        }
      }
      if (heirs.length > 0 && p.wealth[i] > 0) for (const j of heirs) p.wealth[j] += p.wealth[i] / heirs.length;
    }
    for (let k = 0; k < 3; k++) {
      const f = p.slotOf(p.friends[i * 3 + k]);
      if (f >= 0) {
        p.removeFriend(f, uid);
        p.remember(f, Mem.FRIEND_DIED, day, uid);
        p.grief[f] = Math.min(100, p.grief[f] + 10);
      }
    }
    const wasLeader = s !== null && s !== undefined && s.leaderUid === uid;
    const ruledCountry = (p.flags[i] & PFlag.RULER) !== 0 && s ? this.rulerCountryOf(uid) : -1;
    if ((p.flags[i] & PFlag.NOTABLE) !== 0) obituary(this, i, cause, DEATH_NAMES[cause]);
    const party = this.memberships.get(uid);
    if (party !== undefined) {
      const pt = this.parties[party];
      if (pt && pt.leader === uid) pt.leader = 0;
      this.memberships.delete(uid);
    }
    if (ruledCountry >= 0) {
      const pol = this.polities[ruledCountry];
      this.rulersPast.set(uid, ruledCountry);
      p.archive(i, day, cause);
      if (s) this.dropMember(s, i);
      if (wasLeader && s) {
        s.leaderUid = 0;
        p.release(i);
        chooseLeader(this, s, uid);
      } else p.release(i);
      this.stats.deaths++;
      if (pol && pol.alive) {
        const cap = this.settlements[pol.capital];
        const name = this.nameOfUid(uid);
        if (cap && pol.stage >= 3) {
          this.events.news(day, 'death', `Morre ${name}, governante de ${pol.name}, aos ${Math.floor(age)} anos (${DEATH_NAMES[cause]}).`, cap.x, cap.y, 2, {
            country: pol.id,
            person: uid,
            headline: `Morre ${name}`,
          });
        }
        succession(this, pol, uid, DEATH_NAMES[cause]);
      }
      return;
    }
    if (s) {
      const name = wasLeader || (p.flags[i] & PFlag.NOTABLE) !== 0 ? this.personName(i) : '';
      this.dropMember(s, i);
      if (wasLeader) {
        s.note(day, `Morreu ${name}, que liderava o lugar (${DEATH_NAMES[cause]}).`);
        if (s.population() >= 150) this.events.add(day, 'death', `Morre ${name}, líder de ${s.name}, aos ${Math.floor(age)} anos (${DEATH_NAMES[cause]}).`, s.x, s.y, 1, s.id, uid);
        p.archive(i, day, cause);
        p.release(i);
        chooseLeader(this, s, uid);
        this.stats.deaths++;
        return;
      }
    }
    p.archive(i, day, cause);
    p.release(i);
    this.stats.deaths++;
  }

  /** Country ruled by a person (−1 none). */
  rulerCountryOf(uid: number): number {
    for (const pol of this.polities) if (pol.alive && pol.ruler === uid) return pol.id;
    return -1;
  }

  // ───────────────────────────── names ─────────────────────────────

  personName(i: number): string {
    const p = this.people;
    const custom = this.customNames.get(p.uid[i]);
    if (custom) return custom;
    const style = NAME_STYLES[this.cultures[p.culture[i]].style];
    return composeName(style, p.given[i], p.family[i], p.sex[i] === Sex.FEMALE);
  }

  /** Name of anyone, living or dead (empty string if the record no longer exists). */
  nameOfUid(uid: number): string {
    if (uid === 0) return '';
    const custom = this.customNames.get(uid);
    if (custom) return custom;
    const s = this.people.slotOf(uid);
    if (s >= 0) return this.personName(s);
    const d = this.people.dead.get(uid);
    if (!d) return '';
    const style = NAME_STYLES[this.cultures[d.culture].style];
    return composeName(style, d.given, d.family, d.sex === Sex.FEMALE);
  }

  // ───────────────────────────── neighbours & species ─────────────────────────────

  /** Ids of living settlements within contact distance (cached until the map of settlements changes). */
  neighbors(s: Settlement): number[] {
    let list = this.neighborCache.get(s.id);
    if (list) return list;
    list = [];
    const reach = s.tech[Tech.SAILING] ? 90 : s.tech[Tech.WHEEL] ? 60 : 45;
    for (const o of this.settlements) {
      if (!o || !o.alive || o === s) continue;
      const dy = Math.abs(o.y - s.y);
      if (dy > reach) continue;
      if (this.world.dist(s.x, s.y, o.x, o.y) <= reach) list.push(o.id);
    }
    this.neighborCache.set(s.id, list);
    return list;
  }

  invalidateNeighbors(): void {
    this.neighborCache.clear();
  }

  private natives(s: Settlement): { crops: number[]; animals: number[] } {
    let n = this.nativeCache.get(s.id);
    if (!n || n.day !== this.day) {
      n = { day: this.day, ...nativeSpecies(this, s) };
      this.nativeCache.set(s.id, n);
    }
    return n;
  }

  nativeCrops(s: Settlement): number[] {
    return this.natives(s).crops;
  }

  nativeAnimals(s: Settlement): number[] {
    return this.natives(s).animals;
  }

  refreshCatchment(s: Settlement): void {
    if (s.travel) return;
    this.nativeCache.delete(s.id);
    computeCatchment(this, s);
  }

  /**
   * What others already know, so research can tell invention from learning:
   * 1 = neighbours or trading partners, 2 = the institutions of one's own country.
   */
  private updateNeighborTech(s: Settlement): void {
    const nt = s.neighborTech;
    nt.fill(0);
    for (const nid of this.neighbors(s)) {
      const o = this.settlements[nid];
      if (!o || !o.alive) continue;
      const ot = o.tech;
      for (let t = 0; t < TECH_COUNT; t++) if (ot[t]) nt[t] = 1;
    }
    const pol = this.polities[s.polity];
    if (!pol || !pol.alive || pol.stage < 2) return;
    // Trade carries ideas between distant countries.
    for (const [key, r] of this.relations) {
      if (!r.trade) continue;
      const a = Math.floor(key / 65536);
      const b = key % 65536;
      const other = a === pol.id ? b : b === pol.id ? a : -1;
      if (other < 0) continue;
      const oc = this.settlements[this.polities[other]?.capital ?? -1];
      if (!oc || !oc.alive) continue;
      for (let t = 0; t < TECH_COUNT; t++) if (oc.tech[t]) nt[t] = 1;
    }
    const cap = this.settlements[pol.capital];
    if (cap && cap.alive && cap !== s) for (let t = 0; t < TECH_COUNT; t++) if (cap.tech[t]) nt[t] = 2;
  }

  /** Metals a settlement can obtain: its own ore, or ore traded from a neighbour that has it. */
  private updateMetalAccess(s: Settlement): void {
    const c = s.catchment;
    if (!c) return;
    const own = [c.deposits[Deposit.COPPER] > 0, c.deposits[Deposit.TIN] > 0, c.deposits[Deposit.IRON] > 0];
    for (let m = 0; m < 3; m++) {
      let has = own[m];
      if (!has) {
        const dep = m === 0 ? Deposit.COPPER : m === 1 ? Deposit.TIN : Deposit.IRON;
        for (const nid of this.neighbors(s)) {
          const o = this.settlements[nid];
          if (o && o.alive && o.catchment && o.catchment.deposits[dep] > 0) {
            has = true;
            break;
          }
        }
      }
      s.metalAccess[m] = has ? 1 : 0;
    }
  }

  // ───────────────────────────── disease ─────────────────────────────

  /** Crowded, sedentary communities living with their animals breed new diseases. */
  private maybeEpidemic(s: Settlement): void {
    if (s.epidemic || s.nomadic || this.day < s.immuneUntil || !this.config.rules.epidemics) return;
    const pop = s.population();
    if (pop < 200) return;
    const risk = (0.003 + 0.03 * s.crowding + (s.tech[Tech.HERDING] ? 0.005 : 0)) * (1 - 0.7 * s.econ.medicine);
    if (!this.rng.chance(risk)) return;
    // Most outbreaks are mild; a few are plagues that empty towns.
    const r = this.rng.float();
    this.startEpidemic(s, (0.12 + r * r * r * 2.4) * (1 - 0.8 * s.econ.medicine), false);
  }

  startEpidemic(s: Settlement, lethality: number, divine: boolean): void {
    const names = ['febre', 'peste', 'tosse', 'praga', 'moléstia'];
    const name = `${this.rng.pick(names)} de ${s.name}`;
    s.epidemic = { name, infected: 0.02, immune: 0, lethality, spread: 1.5 + this.rng.float() * 1.2, start: this.day };
    s.note(this.day, `Começou uma epidemia: ${name}.`);
    const pop = s.population();
    const severe = lethality > 1;
    if (pop >= 200 || divine) {
      this.events.add(this.day, 'epidemic', `${severe ? 'Uma peste mortal' : 'Uma epidemia'} irrompe em ${s.name}: a ${name}.`, s.x, s.y, severe || pop >= 2000 ? 2 : 1, s.id);
    }
  }

  private stepEpidemic(s: Settlement): void {
    const e = s.epidemic;
    if (!e) return;
    const susceptible = Math.max(0, 1 - e.infected - e.immune);
    const newly = Math.min(susceptible, e.spread * e.infected * susceptible);
    const recovered = e.infected * 0.55;
    e.infected = clamp01(e.infected + newly - recovered);
    e.immune = clamp01(e.immune + recovered);
    // Travellers carry it to neighbours.
    if (e.infected > 0.06) {
      for (const nid of this.neighbors(s)) {
        const o = this.settlements[nid];
        if (!o || !o.alive || o.epidemic || this.day < o.immuneUntil) continue;
        const d = this.world.dist(s.x, s.y, o.x, o.y);
        if (d < 30 && this.rng.chance(0.1)) {
          o.epidemic = { name: e.name, infected: 0.02, immune: 0, lethality: e.lethality, spread: e.spread, start: this.day };
          o.note(this.day, `A ${e.name} chegou.`);
        }
      }
    }
    if (e.infected < 0.003) {
      s.note(this.day, `A epidemia (${e.name}) terminou.`);
      s.epidemic = null;
      s.immuneUntil = this.day + DAYS_PER_YEAR * (12 + this.rng.int(18));
    }
  }

  // ───────────────────────────── vegetation ─────────────────────────────

  /** Registers a tile whose tree cover should drift towards `target` (0..255). */
  noteDisturbed(i: number, target?: number): void {
    if (target !== undefined) this.disturbed.set(i, target);
    else if (!this.disturbed.has(i)) this.disturbed.set(i, this.world.cover[i * 4]);
  }

  /** Every quarter: forests regrow (or die back) towards equilibrium, ash and lava fade. */
  private vegetationSuccession(): void {
    const world = this.world;
    if (this.disturbed.size === 0) return;
    let minX = world.w;
    let maxX = 0;
    let minY = world.h;
    let maxY = 0;
    for (const [i, target] of this.disturbed) {
      const c4 = i * 4;
      const farm = world.landuse[c4];
      const urban = world.landuse[c4 + 1];
      let burnt = world.landuse[c4 + 2];
      let lava = world.landuse[c4 + 3];
      let cover = world.cover[c4];
      let changed = false;
      if (lava > 0) {
        lava = Math.max(0, lava - 40);
        world.landuse[c4 + 3] = lava;
        changed = true;
      }
      if (burnt > 0 && lava === 0) {
        burnt = Math.max(0, burnt - 14);
        world.landuse[c4 + 2] = burnt;
        changed = true;
      }
      if (farm < 40 && urban < 60 && lava === 0 && !this.fires.has(i)) {
        if (cover < target) {
          cover = Math.min(target, cover + (burnt > 100 ? 1 : 3));
          world.cover[c4] = cover;
          changed = true;
        } else if (cover > target) {
          cover = Math.max(target, cover - 5);
          world.cover[c4] = cover;
          changed = true;
        }
      }
      if (changed) {
        const x = i % world.w;
        const y = (i / world.w) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (cover === target && burnt === 0 && lava === 0) this.disturbed.delete(i);
    }
    if (maxX >= minX) {
      world.markDirty('cover', minX, minY, maxX, maxY);
      world.markDirty('landuse', minX, minY, maxX, maxY);
    }
  }

  addEffect(kind: Effect['kind'], x: number, y: number, radius: number): void {
    this.effects.push({ kind, x, y, radius, day: this.day, id: this.nextEffect++ });
    if (this.effects.length > 128) this.effects.shift();
  }

  // ───────────────────────────── seeding humanity ─────────────────────────────

  /**
   * Places a band of people with real family structure: couples, their children, a few elders and
   * young singles. Returns the camp.
   */
  spawnBand(x: number, y: number, count: number, styleIndex = -1, polity = -1, culture = -1): Settlement | null {
    const world = this.world;
    x = mod(Math.round(x), world.w);
    y = clamp(Math.round(y), 1, world.h - 2);
    const i0 = y * world.w + x;
    if (world.isWater(i0)) return null;
    const rng = this.rng;
    if (culture < 0) {
      const style = styleIndex >= 0 ? styleIndex : pickStyle(rng, world.tempMean(i0), world.precip(i0), this.usedStyles);
      culture = this.createCulture(style, 0).id;
    }
    const s = this.createSettlement(x, y, culture, polity, true);
    this.cultures[culture].origin = this.cultures[culture].origin || s.placeId;
    const style = NAME_STYLES[this.cultures[culture].style];
    const p = this.people;
    const adultSkills = (i: number): void => {
      p.skills[i * 10 + Skill.FORAGE] = 30 + rng.int(35);
      p.skills[i * 10 + Skill.HUNT] = 25 + rng.int(35);
      p.skills[i * 10 + Skill.FISH] = 10 + rng.int(25);
      p.skills[i * 10 + Skill.LABOR] = 25 + rng.int(30);
    };
    let made = 0;
    // A few lineages, so the band is kin but not all siblings.
    const lineages: number[] = [];
    const nLin = Math.max(2, Math.min(style.family.length, Math.round(count / 7)));
    while (lineages.length < nLin) {
      const f = rng.int(style.family.length);
      if (!lineages.includes(f)) lineages.push(f);
    }
    let guard = 0;
    while (made < count && guard++ < 200) {
      const remaining = count - made;
      if (remaining >= 2) {
        // A couple and their children.
        const ageM = rng.range(19, 44);
        const ageW = clamp(ageM - rng.range(0, 7), 16, 42);
        const fam = rng.pick(lineages);
        let famW = rng.pick(lineages);
        if (famW === fam && lineages.length > 1) famW = lineages[(lineages.indexOf(fam) + 1) % lineages.length];
        const man = this.createPerson(s, Sex.MALE, ageM, fam, culture);
        const woman = this.createPerson(s, Sex.FEMALE, ageW, famW, culture);
        adultSkills(man);
        adultSkills(woman);
        const hh = p.nextHousehold++;
        p.household[man] = hh;
        p.household[woman] = hh;
        p.spouse[man] = p.uid[woman];
        p.spouse[woman] = p.uid[man];
        made += 2;
        const maxKids = Math.min(remaining - 2, Math.floor((ageW - 16) / 3.2), 5);
        const kids = maxKids > 0 ? rng.int(maxKids + 1) : 0;
        let kidAge = ageW - 16.5;
        for (let k = 0; k < kids && kidAge > 0.3; k++) {
          const a = Math.max(0.2, kidAge - rng.range(0, 2));
          const child = this.createPerson(s, rng.chance(0.5) ? Sex.MALE : Sex.FEMALE, a, fam, culture, p.uid[man], p.uid[woman]);
          p.household[child] = hh;
          if (a >= 13) adultSkills(child);
          p.childCount[man]++;
          p.childCount[woman]++;
          if (k === 0) p.lastBirth[woman] = Math.round(this.day - a * DAYS_PER_YEAR);
          kidAge = a - rng.range(2.4, 4.5);
          made++;
        }
        // The youngest child sets the last birth date.
        if (kids > 0) p.lastBirth[woman] = Math.round(this.day - Math.max(0.2, kidAge + 2.4) * DAYS_PER_YEAR);
      } else {
        const elder = this.createPerson(s, rng.chance(0.5) ? Sex.MALE : Sex.FEMALE, rng.range(48, 62), rng.pick(lineages), culture);
        adultSkills(elder);
        p.household[elder] = p.nextHousehold++;
        made++;
      }
    }
    s.food[2] = made * 0.8;
    s.food[4] = made * 0.5;
    s.food[3] = made * 0.5;
    s.goods[Good.HIDES] = made * 0.2;
    s.buildings[Building.SHELTER] = Math.ceil(made / 5.5);
    s.plan[Job.FORAGER] = 0.55;
    s.plan[Job.HUNTER] = 0.45;
    s.gap[Job.FORAGER] = made * 0.3;
    s.gap[Job.HUNTER] = made * 0.25;
    claimTerritory(this, s);
    computeCatchment(this, s);
    chooseLeader(this, s, 0);
    s.note(this.day, `Um grupo de ${made} pessoas surge nestas terras.`);
    return s;
  }

  /**
   * Chooses good cradles for humanity (warm, well-watered, far apart) and places the first bands.
   */
  seedHumanity(bands: number, size = 30): Settlement[] {
    const world = this.world;
    const rng = this.rng;
    const out: Settlement[] = [];
    interface Cand {
      x: number;
      y: number;
      score: number;
    }
    const cands: Cand[] = [];
    for (let k = 0; k < 6000; k++) {
      const x = rng.int(world.w);
      const y = 2 + rng.int(world.h - 4);
      const i = y * world.w + x;
      if (world.isWater(i)) continue;
      const tCold = world.tempMean(i) - world.tempAmp(i);
      // Without fire or clothing only mild climates are survivable.
      if (tCold < 13) continue;
      const b = world.biome(i);
      if (b === Biome.HOT_DESERT || b === Biome.ICE || b === Biome.ALPINE || b === Biome.MANGROVE) continue;
      let score = world.fertility[i] / 255 + (world.hasRiver(i) ? 0.6 : 0) + (world.coastal(i) ? 0.3 : 0);
      if (b === Biome.SAVANNA || b === Biome.TROPICAL_SEASONAL || b === Biome.MEDITERRANEAN || b === Biome.SUBTROPICAL_FOREST) score += 0.5;
      score += rng.float() * 0.4;
      cands.push({ x, y, score });
    }
    cands.sort((a, b) => b.score - a.score);
    const minDist = Math.max(40, world.w / (bands + 2) / 1.6);
    for (const c of cands) {
      if (out.length >= bands) break;
      let ok = true;
      for (const o of out) if (world.dist(c.x, c.y, o.x, o.y) < minDist) ok = false;
      if (!ok) continue;
      const s = this.spawnBand(c.x, c.y, size + rng.int(9) - 4);
      if (s) out.push(s);
    }
    if (out.length > 0) {
      this.events.add(this.day, 'god', `Os primeiros grupos humanos surgem no mundo: ${out.length} bandos, ${Math.round(this.totalPopulation())} pessoas.`, out[0].x, out[0].y, 3, out[0].id);
    }
    return out;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Land use footprint on the map
// ─────────────────────────────────────────────────────────────────────────────

/** Writes a settlement's fields and built-up ground into the land-use layer (once a year). */
export function applyLanduse(sim: Simulation, s: Settlement): void {
  const world = sim.world;
  const c = s.catchment;
  if (!c) return;
  const { w, h } = world;
  const ri = Math.ceil(s.radius) + 1;
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  if (s.nomadic) {
    // A camp only tramples the ground where it stands.
    const i = cy * w + mod(cx, w);
    if (world.owner[i] === s.id && world.landuse[i * 4 + 1] !== 100) {
      world.landuse[i * 4 + 1] = 100;
      world.markDirty('landuse', cx, cy, cx, cy);
    }
    return;
  }
  const nBuild = s.buildingCount();
  const urbanR = 0.35 + Math.sqrt(nBuild) * 0.11;
  const urbanPeak = 1;
  for (let dy = -ri; dy <= ri; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -ri; dx <= ri; dx++) {
      const i = y * w + mod(cx + dx, w);
      if (world.owner[i] !== s.id) continue;
      world.landuse[i * 4] = 0;
      const d = Math.hypot(dx + cx - s.x, dy + cy - s.y);
      const u = clamp01(urbanR - d + 0.5) * urbanPeak;
      world.landuse[i * 4 + 1] = Math.round(u * 255);
      if (u > 0.5 && world.cover[i * 4] > 40) {
        sim.noteDisturbed(i);
        world.cover[i * 4] = 40;
      }
    }
  }
  // Fields occupy the best arable tiles, nearest first.
  const full = s.farmArea / 0.7;
  const nFull = Math.floor(full);
  for (let j = 0; j < c.arable.length && j <= nFull; j++) {
    const frac = j < nFull ? 1 : full - nFull;
    if (frac <= 0.02) continue;
    const i = c.arable[j];
    world.landuse[i * 4] = Math.round(255 * 0.8 * frac);
    const maxCover = Math.round(255 * (1 - 0.85 * frac) * 0.6);
    if (world.cover[i * 4] > maxCover) {
      sim.noteDisturbed(i);
      world.cover[i * 4] = maxCover;
    }
  }
  world.markDirty('landuse', cx - ri, cy - ri, cx + ri, cy + ri);
  world.markDirty('cover', cx - ri, cy - ri, cx + ri, cy + ri);
}

// ─────────────────────────────────────────────────────────────────────────────
// Fire and natural hazards (kept here so stepDay can call them without import cycles)
// ─────────────────────────────────────────────────────────────────────────────

import { naturalHazards, stepFires } from './disasters';
export { Death };
