import { clamp, clamp01, mod } from '../core/math';
import { hashFloat } from '../core/rng';
import { DAYS_PER_YEAR, yearFrac } from './Clock';
import { flood as floodPower, ignite, storm as stormStrike, strike as strikeShare, wreckBuildings } from './disasters';
import { moveCrowd } from './econ';
import type { Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Death, Mem } from './types';

/**
 * Dynamic weather: systems you can watch cross the map.
 *
 * Weather cells are born where the climate makes them (warm and wet air breeds thunderstorms, cold
 * air snow, warm tropical seas cyclones) and drift with the prevailing winds of their latitude —
 * easterlies in the tropics, westerlies in the middle latitudes. They grow, peak and die. Under
 * them it rains or snows; storms throw lightning (that starts forest fires and sometimes kills),
 * their winds break trees and flimsy buildings, and the strongest spawn tornadoes that cut a path
 * of destruction through towns and fields, leaving the dead, the injured, the homeless and the
 * losses on record. Blizzards freeze the unsheltered. Cyclones hit coasts with the force of the
 * old tropical storms.
 *
 * The weather service forecasts each country from the same data: where the cells are, where they
 * are heading and how strong they will be — a real projection, with uncertainty growing with the
 * horizon. People of the Living Population mode take shelter where storms are expected and flee
 * the path of tornadoes.
 */

export const Sky = { RAIN: 0, STORM: 1, SNOW: 2, BLIZZARD: 3, WIND: 4, CYCLONE: 5 } as const;
export const SKY_NAMES = ['Frente de chuva', 'Tempestade', 'Nevada', 'Nevasca', 'Ventania', 'Ciclone tropical'];

export interface WeatherCell {
  id: number;
  kind: number;
  x: number;
  y: number;
  /** Drift (tiles per day). */
  vx: number;
  vy: number;
  radius: number;
  /** Current strength 0 … 1. */
  intensity: number;
  /** Strength at its peak. */
  peak: number;
  born: number;
  dies: number;
  /** Days spent over each river town (for floods). */
  soak: number;
  name: string;
}

export interface Tornado {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  dies: number;
  /** Enhanced Fujita scale 0 … 5. */
  ef: number;
  /** The path so far (x, y pairs). */
  track: number[];
  dead: number;
  injured: number;
  homeless: number;
  losses: number;
  towns: number[];
  /** Still touching the ground. */
  alive: boolean;
}

export interface MeteoState {
  cells: WeatherCell[];
  tornadoes: Tornado[];
  nextId: number;
  /** Lightning of the current day: x, y, minute of the day. */
  strikes: number[];
  strikeDay: number;
}

export interface WeatherConfig {
  rain: boolean;
  storms: boolean;
  tornadoes: boolean;
  snow: boolean;
  lightning: boolean;
  /** Tornadoes, cyclones, blizzards and violent winds may destroy and kill. */
  extremes: boolean;
  /** Multiplier of how often systems form (0.25 … 3). */
  frequency: number;
  /** Multiplier of their strength (0.5 … 2). */
  intensity: number;
  /** Snow and glaciers: 0 as the climate makes them, 1 reduced, 2 removed, 3 not drawn. */
  glaciers: number;
}

export const DEFAULT_WEATHER: WeatherConfig = { rain: true, storms: true, tornadoes: true, snow: true, lightning: true, extremes: true, frequency: 1, intensity: 1, glaciers: 0 };

/** Snow drawn on the map for the glacier option. */
export function snowVisibility(cfg: WeatherConfig): number {
  return cfg.glaciers === 0 ? 1 : cfg.glaciers === 1 ? 0.5 : 0;
}

export function emptyMeteo(): MeteoState {
  return { cells: [], tornadoes: [], nextId: 1, strikes: [], strikeDay: -1 };
}

// ───────────────────────────── climate helpers ─────────────────────────────

/** Day-to-day swing of the weather (−1 … 1), smooth across a region and from one day to the next. */
function dayNoise(sim: Simulation, x: number, y: number, day: number): number {
  const cx = Math.floor(mod(x, sim.world.w) / 48);
  const cy = Math.floor(y / 48);
  const a = hashFloat(cx * 131 + cy, day, 517) * 2 - 1;
  const b = hashFloat(cx * 131 + cy, day + 1, 517) * 2 - 1;
  const f = 0.5;
  return a * (1 - f) + b * f;
}

/** Temperature at a point on a day (°C): seasonal normal, the weather of the season and of the day. */
export function tempNow(sim: Simulation, x: number, y: number, day: number): number {
  const w = sim.world;
  const i = w.idx(Math.floor(mod(x, w.w)), clamp(Math.floor(y), 0, w.h - 1));
  return w.tempAt(i, yearFrac(day)) + sim.weather.tempAnomaly(x, y, day) + sim.warming + 2.6 * dayNoise(sim, x, y, day);
}

/** Prevailing wind (tiles/day) at a latitude: trade winds, westerlies, polar easterlies. */
function prevailing(lat: number): [number, number] {
  const a = Math.abs(lat);
  const toPole = lat >= 0 ? -1 : 1; // north is up (smaller y)
  if (a < 28) return [-2.2, toPole * 0.35];
  if (a < 62) return [3.2, toPole * 0.25];
  return [-1.4, -toPole * 0.2];
}

/** Strength of a cell at a point (0 outside). */
function cover(c: WeatherCell, sim: Simulation, x: number, y: number): number {
  const d = sim.world.dist(c.x, c.y, x, y);
  if (d >= c.radius) return 0;
  const k = 1 - d / c.radius;
  return c.intensity * Math.sqrt(k);
}

function nearTown(sim: Simulation, x: number, y: number, max: number): Settlement | null {
  let best: Settlement | null = null;
  let bd = max;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const d = sim.world.dist(s.x, s.y, x, y);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

const STORM_NAMES = ['Ana', 'Bruno', 'Clara', 'Davi', 'Elisa', 'Fábio', 'Gina', 'Heitor', 'Iara', 'João', 'Kátia', 'Lucas', 'Marta', 'Nuno', 'Olga', 'Paulo', 'Rita', 'Sílvio', 'Teresa', 'Vítor', 'Wanda'];

// ───────────────────────────── the day ─────────────────────────────

export function meteoDaily(sim: Simulation): void {
  const cfg = sim.config.weather;
  const m = sim.meteo;
  const rng = sim.natureRng;
  const world = sim.world;
  const day = sim.day;
  if (m.strikeDay !== day) {
    m.strikes.length = 0;
    m.strikeDay = day;
  }
  // ── births ──
  const area = (world.w * world.h) / (2048 * 1024);
  const births = 8 * area * clamp(cfg.frequency, 0, 3);
  let n = Math.floor(births) + (rng.chance(births - Math.floor(births)) ? 1 : 0);
  while (n-- > 0) spawnCell(sim);
  // ── each system ──
  const yf = yearFrac(day);
  for (const c of m.cells) {
    const life = (day - c.born) / Math.max(1, c.dies - c.born);
    const lat = world.latitude(c.y);
    const [wx, wy] = prevailing(lat);
    // Steering: the cell follows the wind, with its own wobble.
    c.vx += (wx - c.vx) * 0.15 + (rng.float() - 0.5) * 0.4;
    c.vy += (wy - c.vy) * 0.15 + (rng.float() - 0.5) * 0.3;
    if (c.kind === Sky.CYCLONE) {
      // Westward in the tropics, then recurving poleward and east.
      const a = Math.abs(lat);
      c.vx = a < 24 ? -2.6 : 1.5 + (a - 24) * 0.12;
      c.vy = (lat >= 0 ? -1 : 1) * (0.8 + Math.max(0, a - 18) * 0.05);
    }
    c.x = mod(c.x + c.vx, world.w);
    c.y = clamp(c.y + c.vy, 2, world.h - 3);
    const i = world.idx(Math.floor(c.x), Math.floor(c.y));
    const overLand = !world.isWater(i);
    // Growth, peak at mid-life, decay; cyclones weaken over land, snow melts away in warm air.
    let k = Math.sin(Math.PI * clamp01(life));
    if (c.kind === Sky.CYCLONE && overLand) c.peak *= 0.8;
    const t = world.tempAt(i, yf);
    if ((c.kind === Sky.SNOW || c.kind === Sky.BLIZZARD) && t > 3) k *= 0.5;
    c.intensity = clamp01(c.peak * (0.25 + 0.75 * k) * clamp(cfg.intensity, 0.5, 2));
    act(sim, c, overLand);
  }
  // ── tornadoes ──
  for (const t of m.tornadoes) if (t.alive) stepTornado(sim, t);
  // ── deaths of systems; old tornado scars fade after a month ──
  m.cells = m.cells.filter((c) => day < c.dies && c.intensity > 0.03);
  if (m.tornadoes.length > 0) m.tornadoes = m.tornadoes.filter((t) => t.alive || day - t.dies < 30);
}

function spawnCell(sim: Simulation): void {
  const world = sim.world;
  const rng = sim.natureRng;
  const cfg = sim.config.weather;
  const day = sim.day;
  const yf = yearFrac(day);
  for (let tries = 0; tries < 12; tries++) {
    const x = rng.float() * world.w;
    const y = world.h * (0.06 + rng.float() * 0.88);
    const i = world.idx(Math.floor(x), Math.floor(y));
    const water = world.isWater(i);
    const t = world.tempAt(i, yf) + sim.weather.tempAnomaly(x, y, day);
    const wet = water ? 1 : clamp01(world.precipAt(i, yf) / 120);
    if (!rng.chance(0.25 + 0.75 * wet)) continue;
    const lat = Math.abs(world.latitude(y));
    let kind: number;
    if (t < -1) kind = rng.chance(0.25) ? Sky.BLIZZARD : Sky.SNOW;
    else if (water && t > 25 && lat > 7 && lat < 24 && rng.chance(0.07)) kind = Sky.CYCLONE;
    else if (t > 14 && rng.chance(clamp01((t - 12) / 22) * 0.75)) kind = Sky.STORM;
    else if (!water && wet < 0.25 && rng.chance(0.3)) kind = Sky.WIND;
    else kind = Sky.RAIN;
    if (kind === Sky.RAIN && !cfg.rain) continue;
    if ((kind === Sky.STORM || kind === Sky.WIND) && !cfg.storms) continue;
    if ((kind === Sky.SNOW || kind === Sky.BLIZZARD) && !cfg.snow) continue;
    if (kind === Sky.CYCLONE && (!cfg.storms || !cfg.extremes)) continue;
    const [wx, wy] = prevailing(world.latitude(y));
    const m = sim.meteo;
    const life = kind === Sky.CYCLONE ? 9 + rng.int(6) : kind === Sky.STORM ? 2 + rng.int(4) : 3 + rng.int(6);
    const radius = kind === Sky.CYCLONE ? 10 + rng.float() * 8 : kind === Sky.STORM ? 4 + rng.float() * 6 : kind === Sky.WIND ? 8 + rng.float() * 10 : 8 + rng.float() * 14;
    const peak = kind === Sky.CYCLONE ? 0.75 + rng.float() * 0.25 : 0.35 + rng.float() * 0.65;
    m.cells.push({
      id: m.nextId++,
      kind,
      x,
      y,
      vx: wx,
      vy: wy,
      radius,
      intensity: peak * 0.25,
      peak,
      born: day,
      dies: day + life,
      soak: 0,
      name: kind === Sky.CYCLONE ? STORM_NAMES[m.nextId % STORM_NAMES.length] : '',
    });
    return;
  }
}

/** What a system does today to the land and the people under it. */
function act(sim: Simulation, c: WeatherCell, overLand: boolean): void {
  const cfg = sim.config.weather;
  const rng = sim.natureRng;
  const world = sim.world;
  const day = sim.day;
  // Lightning: strikes scattered under thunderstorms and cyclones.
  if (cfg.lightning && (c.kind === Sky.STORM || c.kind === Sky.CYCLONE) && c.intensity > 0.3) {
    const strikes = Math.round(c.intensity * (c.kind === Sky.CYCLONE ? 6 : 4) * (0.5 + rng.float()));
    for (let k = 0; k < strikes; k++) {
      const a = rng.float() * Math.PI * 2;
      const r = Math.sqrt(rng.float()) * c.radius * 0.8;
      const x = mod(c.x + Math.cos(a) * r, world.w);
      const y = clamp(c.y + Math.sin(a) * r, 1, world.h - 2);
      sim.meteo.strikes.push(x, y, Math.floor(rng.float() * 1440));
      lightning(sim, x, y);
    }
  }
  if (!overLand && c.kind !== Sky.CYCLONE) return;
  // Tornadoes touch down from strong thunderstorms over warm land in the middle latitudes.
  if (c.kind === Sky.STORM && cfg.tornadoes && cfg.extremes && c.intensity > 0.5) {
    const lat = Math.abs(world.latitude(c.y));
    if (lat > 18 && lat < 56 && tempNow(sim, c.x, c.y, day) > 12 && rng.chance(0.05 * clamp(cfg.frequency, 0.25, 3) * c.intensity)) {
      const a = rng.float() * Math.PI * 2;
      const r = rng.float() * c.radius * 0.6;
      const tx = mod(c.x + Math.cos(a) * r, world.w);
      const ty = clamp(c.y + Math.sin(a) * r, 1, world.h - 2);
      if (!world.isWater(world.idx(Math.floor(tx), Math.floor(ty)))) spawnTornado(sim, c, tx, ty);
    }
  }
  // Under the system: towns.
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const f = cover(c, sim, s.x, s.y);
    if (f <= 0.05) continue;
    switch (c.kind) {
      case Sky.RAIN:
        // Days of heavy rain over a river town flood it.
        if (f > 0.55 && s.catchment && s.catchment.river >= 60) {
          c.soak += f;
          if (c.soak > 2.2 && cfg.extremes && rng.chance(0.25)) {
            floodTown(sim, s);
            c.soak = 0;
          }
        }
        break;
      case Sky.STORM:
      case Sky.WIND:
        if (cfg.extremes && f > 0.5) {
          wreckBuildings(s, (f - 0.5) * 0.04, 0.15);
          s.damage = clamp01(s.damage + (f - 0.5) * 0.03);
        }
        break;
      case Sky.SNOW:
      case Sky.BLIZZARD:
        s.coldStress = Math.max(s.coldStress, f * (c.kind === Sky.BLIZZARD ? 0.8 : 0.3));
        if (c.kind === Sky.BLIZZARD && cfg.extremes && f > 0.5) {
          // The unsheltered freeze; livestock and stores suffer.
          const share = 0.0015 * f * (s.nomadic ? 3 : 1) * (1 - s.econ.medicine * 0.6);
          if (rng.chance(0.5)) strikeShare(sim, s, share, Death.EXPOSURE);
          s.damage = clamp01(s.damage + 0.01 * f);
        }
        break;
      case Sky.CYCLONE:
        // The landfall: the old tropical storm, once per town and cyclone.
        if (cfg.extremes && f > 0.45 && hashFloat(c.id, s.id, 91) < 0.35 && s.catchment?.coastal) {
          stormStrike(sim, s.x, s.y, c.radius * 0.6 * f, false);
          c.soak = -1;
        }
        break;
    }
  }
}

/** A lightning strike: fire in dry forests, now and then a death in a town. */
function lightning(sim: Simulation, x: number, y: number): void {
  const world = sim.world;
  const rng = sim.natureRng;
  const i = world.idx(Math.floor(x), Math.floor(y));
  if (world.isWater(i)) return;
  // Dry forest catches fire.
  if (world.cover[i * 4] > 110 && rng.chance(0.25)) {
    const T = world.tempAt(i, yearFrac(sim.day));
    if (T > 10 && world.precipAt(i, yearFrac(sim.day)) < 90) ignite(sim, Math.floor(x), Math.floor(y));
  }
  const s = nearTown(sim, x, y, 1.5);
  if (!s || !rng.chance(0.04)) return;
  const p = sim.people;
  const m = s.members;
  if (m.length > 0) {
    const k = m[rng.int(m.length)];
    if (p.alive[k]) {
      const name = sim.nameOfUid(p.uid[k]);
      sim.killPerson(k, Death.STORM);
      sim.events.news(sim.day, 'weather', `Raio atinge e mata ${name} durante tempestade em ${s.name}.`, s.x, s.y, 0, { settlement: s.id, country: s.polity, category: 'meteorologia', headline: `Raio mata morador de ${s.name}` });
    }
  }
}

function floodTown(sim: Simulation, s: Settlement): void {
  // The river overflows (the flood of disasters.ts, at the town).
  sim.events.news(sim.day, 'weather', `Dias de chuva forte fazem o rio transbordar em ${s.name}.`, s.x, s.y, 1, { settlement: s.id, country: s.polity, category: 'meteorologia', headline: `Chuvas fazem rio transbordar em ${s.name}` });
  floodPower(sim, s.x, s.y, 7, false);
}

// ───────────────────────────── tornadoes ─────────────────────────────

export function spawnTornado(sim: Simulation, c: WeatherCell | null, x: number, y: number, ef = -1): Tornado {
  const rng = sim.natureRng;
  const m = sim.meteo;
  // Most tornadoes are weak; a few are monsters.
  const strength = ef >= 0 ? ef : Math.min(5, Math.floor(-Math.log(1 - rng.float() * 0.995) * 1.1 * clamp(sim.config.weather.intensity, 0.5, 2)));
  const ang = c ? Math.atan2(c.vy, c.vx) + rng.range(-0.6, 0.6) : rng.float() * Math.PI * 2;
  const speed = 6 + rng.float() * 8;
  const t: Tornado = {
    id: m.nextId++,
    x,
    y,
    vx: Math.cos(ang) * speed,
    vy: Math.sin(ang) * speed * 0.6,
    born: sim.day,
    dies: sim.day + 1 + (strength >= 3 ? 1 : 0),
    ef: strength,
    track: [x, y],
    dead: 0,
    injured: 0,
    homeless: 0,
    losses: 0,
    towns: [],
    alive: true,
  };
  m.tornadoes.push(t);
  return t;
}

/** A day of a tornado on the ground: along its path, buildings, fields and lives. */
function stepTornado(sim: Simulation, t: Tornado): void {
  const world = sim.world;
  const rng = sim.natureRng;
  const width = 0.5 + t.ef * 0.25;
  const steps = Math.ceil(Math.hypot(t.vx, t.vy) / 0.5);
  const hit = new Set<number>();
  for (let k = 0; k < steps; k++) {
    t.x = mod(t.x + t.vx / steps, world.w);
    t.y = clamp(t.y + t.vy / steps + (rng.float() - 0.5) * 0.15, 1, world.h - 2);
    const i = world.idx(Math.floor(t.x), Math.floor(t.y));
    if (world.isWater(i)) {
      // Over water it becomes a waterspout and weakens.
      t.ef = Math.max(0, t.ef - 0.2);
      continue;
    }
    if (k % 2 === 0) t.track.push(t.x, t.y);
    // Trees snapped along the path.
    if (world.cover[i * 4] > 40) {
      sim.noteDisturbed(i);
      world.cover[i * 4] = Math.round(world.cover[i * 4] * (0.75 - t.ef * 0.08));
      world.markDirty('cover', Math.floor(t.x) - 1, Math.floor(t.y) - 1, Math.floor(t.x) + 1, Math.floor(t.y) + 1);
    }
    for (const s of sim.settlements) {
      if (!s || !s.alive || hit.has(s.id)) continue;
      const reach = width + Math.sqrt(Math.max(1, s.urbanTiles)) * 0.35;
      if (sim.world.dist(s.x, s.y, t.x, t.y) > reach) continue;
      hit.add(s.id);
      strikeTown(sim, t, s);
    }
  }
  if (t.track.length > 400) t.track.splice(0, t.track.length - 400);
  if (sim.day + 1 >= t.dies || t.ef < 0.5) finishTornado(sim, t);
}

function strikeTown(sim: Simulation, t: Tornado, s: Settlement): void {
  const ef = t.ef;
  // A tornado crosses a strip of town: the bigger the city, the smaller the share it ruins.
  const strip = clamp((0.6 + ef * 0.35) / Math.max(1, Math.sqrt(Math.max(1, s.urbanTiles))), 0.02, 0.6);
  const lost = wreckBuildings(s, strip * (0.25 + ef * 0.15), 0.1 + ef * 0.12);
  const share = strip * 0.002 * (ef + 1) * (ef + 1) * (1 - 0.6 * s.econ.medicine);
  const dead = strikeShare(sim, s, share, Death.STORM);
  t.dead += dead;
  t.injured += Math.round(dead * (3 + ef) + s.population() * strip * 0.01);
  const homeless = Math.round(s.population() * strip * (0.05 + ef * 0.05));
  t.homeless += homeless;
  // Losses: homes, businesses and lives, valued by the country's income per head.
  const gdpPc = Math.max(300, sim.polities[s.polity]?.eco.gdpPc ?? 0);
  t.losses += homeless * gdpPc * 0.9 + lost * gdpPc * 2.5 + dead * gdpPc * 3 + s.econ.income * strip * 0.1;
  s.damage = clamp01(s.damage + strip * (0.3 + ef * 0.2));
  // Stores and crops in the path are lost.
  for (let g = 0; g < s.food.length; g++) s.food[g] *= 1 - strip * 0.5;
  if (!t.towns.includes(s.id)) t.towns.push(s.id);
  // The homeless go to the nearest town while theirs is rebuilt (the statistical crowd).
  if (homeless > 20 && s.aggPop() > homeless) {
    const refuge = nearTown(sim, s.x + 8, s.y, 40);
    if (refuge && refuge !== s) moveCrowd(s, refuge, homeless * 0.3);
  }
  for (const i of s.members) sim.people.remember(i, Mem.DISASTER, sim.day, Death.STORM);
  s.note(sim.day, `Um tornado F${Math.round(ef)} cruzou a cidade.`);
}

function finishTornado(sim: Simulation, t: Tornado): void {
  t.alive = false;
  t.dies = sim.day;
  if (t.towns.length === 0) {
    if (t.ef >= 3) sim.events.news(sim.day, 'weather', `Tornado F${Math.round(t.ef)} percorre áreas desabitadas e derruba florestas.`, t.x, t.y, 0, { category: 'meteorologia', headline: `Tornado F${Math.round(t.ef)} em área rural` });
    return;
  }
  const towns = t.towns.map((id) => sim.settlements[id]?.name).filter(Boolean) as string[];
  const first = sim.settlements[t.towns[0]];
  const money = t.losses >= 1e9 ? `${(t.losses / 1e9).toFixed(1).replace('.', ',')} bilhões` : t.losses >= 1e6 ? `${(t.losses / 1e6).toFixed(1).replace('.', ',')} milhões` : `${Math.round(t.losses / 1000)} mil`;
  const dead = Math.round(t.dead);
  sim.events.news(
    sim.day,
    'disaster',
    `Tornado F${Math.round(t.ef)} atinge ${towns.slice(0, 3).join(', ')}${towns.length > 3 ? ' e outras cidades' : ''}: ${dead} ${dead === 1 ? 'morto' : 'mortos'}, ${t.injured.toLocaleString('pt-BR')} feridos e ${t.homeless.toLocaleString('pt-BR')} desabrigados; prejuízo estimado em ${money}.`,
    first ? first.x : t.x,
    first ? first.y : t.y,
    dead >= 50 || t.ef >= 4 ? 2 : 1,
    { settlement: first?.id, country: first?.polity, category: 'desastres', headline: `Tornado devasta ${towns[0]}` },
  );
}

// ───────────────────────────── the god powers ─────────────────────────────

/** A storm system unleashed by the player (moves with the winds). */
export function spawnSystem(sim: Simulation, kind: number, x: number, y: number, strength: number): WeatherCell {
  const m = sim.meteo;
  const [wx, wy] = prevailing(sim.world.latitude(y));
  const c: WeatherCell = {
    id: m.nextId++,
    kind,
    x,
    y,
    vx: wx,
    vy: wy,
    radius: kind === Sky.CYCLONE ? 14 : kind === Sky.STORM ? 7 : 12,
    intensity: clamp01(strength),
    peak: clamp01(strength),
    born: sim.day - 1,
    dies: sim.day + 5,
    soak: 0,
    name: kind === Sky.CYCLONE ? STORM_NAMES[m.nextId % STORM_NAMES.length] : '',
  };
  m.cells.push(c);
  return c;
}

/** A single bolt from the sky (god power). */
export function strikeLightning(sim: Simulation, x: number, y: number): void {
  if (sim.meteo.strikeDay !== sim.day) {
    sim.meteo.strikes.length = 0;
    sim.meteo.strikeDay = sim.day;
  }
  sim.meteo.strikes.push(x, y, -1);
  const i = sim.world.idx(Math.floor(mod(x, sim.world.w)), clamp(Math.floor(y), 0, sim.world.h - 1));
  if (sim.world.cover[i * 4] > 60) ignite(sim, Math.floor(x), Math.floor(y), true);
  lightning(sim, x, y);
}

// ───────────────────────────── what people feel ─────────────────────────────

/** Storm expected today at a point (shelter), 0 … 1. */
export function stormAtPoint(sim: Simulation, x: number, y: number): number {
  let v = 0;
  for (const c of sim.meteo.cells) {
    if (c.kind === Sky.RAIN || c.kind === Sky.SNOW) continue;
    v = Math.max(v, cover(c, sim, x, y) * (c.kind === Sky.WIND ? 0.7 : 1.1));
  }
  return clamp01(v);
}

/** Danger of a tornado around a point (flee its path), 0 … 1. */
export function tornadoDanger(sim: Simulation, x: number, y: number): number {
  let v = 0;
  for (const t of sim.meteo.tornadoes) {
    if (!t.alive) continue;
    const d = sim.world.dist(t.x, t.y, x, y);
    if (d < 6) v = Math.max(v, 0.95 - d * 0.08);
    // Ahead on its path.
    const ax = t.x + t.vx;
    const ay = t.y + t.vy;
    const d2 = sim.world.dist(ax, ay, x, y);
    if (d2 < 5) v = Math.max(v, 0.85 - d2 * 0.08);
  }
  return clamp01(v);
}

// ───────────────────────────── the weather service ─────────────────────────────

export interface DayForecast {
  day: number;
  max: number;
  min: number;
  sky: string;
  rain: number;
  storm: number;
  tornado: 'nulo' | 'baixo' | 'moderado' | 'alto';
  snow: boolean;
}

export interface Forecast {
  now: number;
  sky: string;
  wind: number;
  days: DayForecast[];
}

/** Daily temperature swing (°C): dry places swing more. */
function swing(sim: Simulation, x: number, y: number): number {
  const w = sim.world;
  const i = w.idx(Math.floor(mod(x, w.w)), clamp(Math.floor(y), 0, w.h - 1));
  return 5 + 8 * clamp01(1 - w.precip(i) / 2000);
}

/**
 * Forecast for a place: today and the next days, from the systems on the map and where they are
 * heading. `hour` is the local time of day (0 … 24) for the current temperature.
 */
export function forecast(sim: Simulation, x: number, y: number, hour = 14, days = 4): Forecast {
  const out: DayForecast[] = [];
  const amp = swing(sim, x, y);
  let wind = 0;
  for (let k = 0; k < days; k++) {
    const day = sim.day + k;
    const mean = tempNow(sim, x, y, day);
    let rain = 0;
    let storm = 0;
    let snow = 0;
    let tornado = 0;
    let cloud = 0;
    for (const c of sim.meteo.cells) {
      // Where the system will be, and how strong (the further ahead, the less certain).
      const life = (day - c.born) / Math.max(1, c.dies - c.born);
      if (life > 1.05) continue;
      const px = c.x + c.vx * k;
      const py = c.y + c.vy * k;
      const d = sim.world.dist(px, py, x, y);
      const spread = c.radius * (1 + 0.25 * k);
      if (d > spread) continue;
      const intensity = c.peak * (0.25 + 0.75 * Math.sin(Math.PI * clamp01(life)));
      const f = intensity * (1 - d / spread) * (1 - 0.12 * k);
      cloud = Math.max(cloud, f);
      if (c.kind === Sky.RAIN) rain = Math.max(rain, f * 1.2);
      else if (c.kind === Sky.STORM || c.kind === Sky.CYCLONE) {
        rain = Math.max(rain, f * 1.3);
        storm = Math.max(storm, f * 1.25);
        if (c.kind === Sky.STORM && Math.abs(sim.world.latitude(y)) > 18 && Math.abs(sim.world.latitude(y)) < 56 && mean > 12) tornado = Math.max(tornado, f * intensity);
      } else if (c.kind === Sky.SNOW || c.kind === Sky.BLIZZARD) snow = Math.max(snow, f * 1.2);
      if (k === 0 && (c.kind === Sky.WIND || c.kind === Sky.STORM || c.kind === Sky.CYCLONE || c.kind === Sky.BLIZZARD)) wind = Math.max(wind, cover(c, sim, x, y) * (c.kind === Sky.CYCLONE ? 160 : c.kind === Sky.BLIZZARD ? 90 : 75));
    }
    // Climatology for what the systems on the map cannot tell yet.
    const w = sim.world;
    const i = w.idx(Math.floor(mod(x, w.w)), clamp(Math.floor(y), 0, w.h - 1));
    const base = clamp01(w.precipAt(i, yearFrac(day)) / 250) * 0.35;
    rain = clamp01(Math.max(rain, base * (0.6 + 0.1 * k)));
    storm = clamp01(storm);
    const cool = cloud * 3;
    const sky = snow > 0.25 && mean < 2 ? (snow > 0.6 ? 'Nevasca' : 'Neve') : storm > 0.45 ? 'Tempestade' : rain > 0.45 ? 'Chuva' : cloud > 0.2 ? 'Nublado' : rain > 0.25 ? 'Parcialmente nublado' : 'Ensolarado';
    out.push({
      day,
      max: Math.round(mean + amp / 2 - cool),
      min: Math.round(mean - amp / 2 - cool * 0.3),
      sky,
      rain,
      storm,
      tornado: tornado > 0.35 ? 'alto' : tornado > 0.18 ? 'moderado' : tornado > 0.05 ? 'baixo' : 'nulo',
      snow: snow > 0.25 && mean < 2,
    });
  }
  const t0 = out[0];
  // The hour of the day: coolest at dawn, warmest at mid-afternoon.
  const phase = Math.cos(((hour - 15) / 24) * Math.PI * 2);
  const now = Math.round((t0.max + t0.min) / 2 + ((t0.max - t0.min) / 2) * phase);
  return { now, sky: t0.sky, wind: Math.round(wind), days: out };
}

/** Severe weather warnings for the towns of the world in the next two days. */
export function warnings(sim: Simulation): { s: Settlement; text: string; level: number }[] {
  const out: { s: Settlement; text: string; level: number }[] = [];
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.population() < 50) continue;
    const f = forecast(sim, s.x, s.y, 14, 3);
    for (const d of f.days) {
      const when = d.day === sim.day ? 'hoje' : d.day === sim.day + 1 ? 'amanhã' : 'depois de amanhã';
      if (d.tornado === 'alto' || d.tornado === 'moderado') out.push({ s, text: `Risco ${d.tornado} de tornado ${when}`, level: d.tornado === 'alto' ? 3 : 2 });
      else if (d.storm > 0.6) out.push({ s, text: `Tempestade severa ${when} (${Math.round(d.storm * 100)}%)`, level: 2 });
      else if (d.sky === 'Nevasca') out.push({ s, text: `Nevasca ${when}`, level: 2 });
      else continue;
      break;
    }
  }
  out.sort((a, b) => b.level - a.level || b.s.population() - a.s.population());
  return out;
}

/** Weather news of the day: severe storms approaching big cities (once per system and city). */
export function meteoNews(sim: Simulation): void {
  const announced = (sim.meteo as MeteoState & { told?: Record<string, number> }).told ?? {};
  (sim.meteo as MeteoState & { told?: Record<string, number> }).told = announced;
  for (const c of sim.meteo.cells) {
    if (c.intensity < 0.6 || (c.kind !== Sky.STORM && c.kind !== Sky.CYCLONE && c.kind !== Sky.BLIZZARD)) continue;
    const ahead = nearTown(sim, c.x + c.vx, c.y + c.vy, c.radius);
    if (!ahead || ahead.population() < 2000) continue;
    const key = `${c.id}`;
    if (announced[key]) continue;
    announced[key] = sim.day;
    const what = c.kind === Sky.CYCLONE ? `Ciclone tropical ${c.name}` : c.kind === Sky.BLIZZARD ? 'Nevasca' : 'Tempestade severa';
    sim.events.news(sim.day, 'weather', `Serviço meteorológico alerta: ${what.toLowerCase()} deve atingir ${ahead.name} nas próximas horas, com ventos fortes${c.kind === Sky.BLIZZARD ? ' e neve' : ' e raios'}.`, ahead.x, ahead.y, c.kind === Sky.CYCLONE ? 1 : 0, { settlement: ahead.id, country: ahead.polity, category: 'meteorologia', headline: `Alerta: ${what} se aproxima de ${ahead.name}` });
  }
  // Forget old announcements.
  for (const k of Object.keys(announced)) if (sim.day - announced[k] > 30) delete announced[k];
}

export { DAYS_PER_YEAR };
