import { clamp, clamp01, mod } from '../core/math';
import { hashFloat } from '../core/rng';
import { DAYS_PER_YEAR, yearOf } from './Clock';
import { isDemocracy, polityDisplayName } from './country';
import { flood } from './disasters';
import { moveCrowd, startCrisis } from './econ';
import { evacuate } from './living';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech } from './tech';
import { Death, Mem } from './types';

/**
 * Power plants as places: each one built by a town, with a name, a kind, a site (dams on the
 * river), a capacity, a staff, a maintenance bill, a condition that wears and is repaired, and —
 * for nuclear plants — a safety record and the uranium it burns.
 *
 * Hydroelectric dams depend on the rain that fills their reservoir and can fail in quakes or wars,
 * flooding the valley below. Nuclear plants are safe while they are maintained, modern and well
 * run; neglect, age, crises, wars and earthquakes raise the risk of a rare accident. An accident
 * is a disaster that lasts: deaths among the staff and the town, the evacuation of everyone around,
 * an exclusion zone where no one lives for decades, poisoned fields, the cancers of the following
 * years and an economic blow to the country — which often gives up on nuclear power for a while.
 * The design is about consequences for the game, not about the physics of reactors.
 */

export const PK = { COAL: 0, OIL: 1, GAS: 2, HYDRO: 3, NUCLEAR: 4, RENEWABLE: 5 } as const;
export const PK_NAMES = ['Termelétrica a carvão', 'Termelétrica a óleo', 'Termelétrica a gás', 'Usina hidrelétrica', 'Usina nuclear', 'Parque eólico e solar'];
const PK_SHORT = ['carvão', 'petróleo', 'gás', 'hidrelétrica', 'nuclear', 'renovável'];
export const PLANT_STATUS = ['Operando', 'Parada para manutenção', 'Danificada', 'Desativada', 'Destruída em acidente'] as const;
export const PS = { RUNNING: 0, MAINTENANCE: 1, DAMAGED: 2, RETIRED: 3, DESTROYED: 4 } as const;

export interface PowerPlant {
  id: number;
  kind: number;
  town: number;
  country: number;
  name: string;
  x: number;
  y: number;
  built: number;
  /** Megawatts it can deliver. */
  capacity: number;
  staff: number;
  /** Yearly upkeep (international dollars). */
  upkeep: number;
  /** 0 … 1: wear and damage (1 = as new). */
  condition: number;
  /** 0 … 1 (nuclear): how safely it is run. */
  safety: number;
  status: number;
  /** Day the current outage ends. */
  until: number;
  /** Hydro: reservoir level 0 … 1. */
  reservoir: number;
  /** Nuclear: tonnes of uranium burned since it opened. */
  fuel: number;
  incidents: number;
}

export interface RadiationZone {
  id: number;
  x: number;
  y: number;
  radius: number;
  /** Strength at the start (0 … 1); it halves every few decades. */
  strength: number;
  day: number;
  plant: string;
  country: number;
  level: number;
  dead: number;
  evacuated: number;
}

/** Megawatts per person a town needs (more in richer, later eras). */
function demandPerPerson(s: Settlement): number {
  if (s.tech[Tech.COMPUTERS]) return 0.0012;
  if (s.tech[Tech.COMBUSTION]) return 0.0007;
  return 0.0003;
}

/** Kind from the label of power.ts. */
export function kindFromLabel(label: string): number {
  const k = PK_SHORT.indexOf(label);
  return k >= 0 ? k : PK.COAL;
}

function baseCapacity(s: Settlement, kind: number): number {
  const era = s.tech[Tech.COMPUTERS] ? 2 : s.tech[Tech.COMBUSTION] ? 1 : 0;
  switch (kind) {
    case PK.NUCLEAR:
      return 900 + 400 * era;
    case PK.HYDRO:
      return 150 + 250 * era;
    case PK.RENEWABLE:
      return 120 + 80 * era;
    default:
      return [80, 300, 600][era];
  }
}

/** Where a plant stands: a dam on the biggest river nearby, the others at the edge of town. */
function siteFor(sim: Simulation, s: Settlement, kind: number, n: number): [number, number] {
  const w = sim.world;
  if (kind === PK.HYDRO) {
    let best = -1;
    let flow = 0;
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const yy = Math.round(s.y) + dy;
        if (yy < 1 || yy >= w.h - 1) continue;
        const i = w.idx(mod(Math.round(s.x) + dx, w.w), yy);
        const f = w.river[i * 2];
        if (f > flow && !w.isWater(i) && dx * dx + dy * dy >= 4) {
          flow = f;
          best = i;
        }
      }
    }
    if (best >= 0) return [(best % w.w) + 0.5, Math.floor(best / w.w) + 0.5];
  }
  const a = hashFloat(s.id, n, 413) * Math.PI * 2;
  const r = 1.2 + Math.sqrt(Math.max(1, s.urbanTiles)) * 0.45 + (kind === PK.NUCLEAR ? 1.2 : 0);
  for (let k = 0; k < 8; k++) {
    const x = mod(s.x + Math.cos(a + k * 0.8) * r, w.w);
    const y = clamp(s.y + Math.sin(a + k * 0.8) * r, 1, w.h - 2);
    if (!w.isWater(w.idx(Math.floor(x), Math.floor(y)))) return [x, y];
  }
  return [s.x + 0.6, s.y + 0.4];
}

function plantName(s: Settlement, kind: number, n: number): string {
  const ord = n > 1 ? ` ${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][Math.min(12, n)]}` : '';
  switch (kind) {
    case PK.NUCLEAR:
      return `Central Nuclear de ${s.name}${ord}`;
    case PK.HYDRO:
      return `Hidrelétrica de ${s.name}${ord}`;
    case PK.RENEWABLE:
      return `Parque Renovável de ${s.name}${ord}`;
    default:
      return `Termelétrica de ${s.name}${ord}`;
  }
}

/** A town builds a plant (called by power.ts when its grid needs more). */
export function buildPlant(sim: Simulation, s: Settlement, kind: number): PowerPlant {
  const n = sim.plants.filter((p) => p.town === s.id).length + 1;
  const [x, y] = siteFor(sim, s, kind, n);
  const capacity = baseCapacity(s, kind) * (0.8 + 0.4 * hashFloat(s.id, n, 417));
  const p: PowerPlant = {
    id: sim.nextPlantId++,
    kind,
    town: s.id,
    country: s.polity,
    name: plantName(s, kind, n),
    x,
    y,
    built: sim.day,
    capacity: Math.round(capacity),
    staff: Math.round(kind === PK.NUCLEAR ? 600 + capacity * 0.3 : kind === PK.HYDRO ? 80 + capacity * 0.1 : 120 + capacity * 0.25),
    upkeep: Math.round(capacity * (kind === PK.NUCLEAR ? 120000 : kind === PK.HYDRO ? 25000 : 60000)),
    condition: 1,
    safety: 0.9,
    status: PS.RUNNING,
    until: 0,
    reservoir: 0.8,
    fuel: 0,
    incidents: 0,
  };
  sim.plants.push(p);
  return p;
}

/** Megawatts the plant delivers now. */
export function outputOf(p: PowerPlant): number {
  if (p.status !== PS.RUNNING) return p.status === PS.DAMAGED ? p.capacity * 0.3 * p.condition : 0;
  const f = p.kind === PK.HYDRO ? clamp(p.reservoir * 1.15, 0.15, 1) : p.kind === PK.RENEWABLE ? 0.35 : 0.92;
  return p.capacity * f * (0.6 + 0.4 * p.condition);
}

/** People a town's own plants can supply. */
export function supplyOf(sim: Simulation, s: Settlement): number {
  let mw = 0;
  for (const p of sim.plants) if (p.town === s.id) mw += outputOf(p);
  return mw / demandPerPerson(s);
}

/** Old saves and era starts: plants counted in the landmarks become real plants. */
export function ensurePlants(sim: Simulation, label: (s: Settlement) => string): void {
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const want = s.landmarks[Landmark.POWER_PLANT];
    let have = 0;
    for (const p of sim.plants) if (p.town === s.id && p.status !== PS.DESTROYED && p.status !== PS.RETIRED) have++;
    for (let k = have; k < want; k++) {
      const p = buildPlant(sim, s, kindFromLabel(label(s)));
      // They were built over the past decades (reactors have been burning uranium since).
      p.built = sim.day - Math.round(DAYS_PER_YEAR * (5 + hashFloat(s.id, k, 419) * 30));
      p.condition = 0.75 + 0.25 * hashFloat(s.id, k, 421);
      if (p.kind === PK.NUCLEAR) p.fuel = ((sim.day - p.built) / 30) * (p.capacity / 1000) * 2.1 * 0.85;
    }
  }
}

// ───────────────────────────── the month of a plant ─────────────────────────────

function safetyOf(sim: Simulation, p: PowerPlant, s: Settlement): number {
  const pol = sim.polities[p.country];
  const age = (sim.day - p.built) / DAYS_PER_YEAR;
  let v = 0.55;
  if (s.tech[Tech.COMPUTERS]) v += 0.15;
  if (s.tech[Tech.INTERNET]) v += 0.05;
  if (pol) {
    v += 0.15 * pol.eco.infrastructure;
    if (isDemocracy(pol.gov)) v += 0.05;
    if (pol.eco.crisis > 0) v -= 0.08;
    if (sim.warStatus(pol.id) !== 0) v -= 0.1;
    // After an accident, regulators and operators are on their guard for a generation.
    if (nuclearPaused(sim, pol.id)) v += 0.12;
  }
  v -= (1 - p.condition) * 0.4;
  if (age > 40) v -= (age - 40) * 0.01;
  return clamp(v, 0.05, 0.99);
}

export function plantsMonthly(sim: Simulation): void {
  const rng = sim.natureRng;
  for (const p of sim.plants) {
    if (p.status === PS.DESTROYED || p.status === PS.RETIRED) continue;
    const s = sim.settlements[p.town];
    if (!s || !s.alive) {
      p.status = PS.RETIRED;
      continue;
    }
    p.country = s.occupiedBy >= 0 ? s.occupiedBy : s.polity;
    const age = (sim.day - p.built) / DAYS_PER_YEAR;
    const pol = sim.polities[s.polity];
    // Wear, and repairs paid by a country that can afford them.
    const funds = pol ? clamp01(0.4 + pol.eco.infrastructure * 0.5 - (pol.eco.crisis > 0 ? 0.25 : 0)) : 0.3;
    p.condition = clamp01(p.condition - 0.0025 - (age > 35 ? 0.002 : 0) + funds * 0.004);
    // War at the gates damages it.
    if (s.damage > 0.3 && rng.chance(0.15)) p.condition = clamp01(p.condition - 0.08);
    if (p.kind === PK.HYDRO) {
      // The reservoir follows the rain of the season.
      const rain = sim.weather.rainFactor(p.x, p.y, sim.day);
      p.reservoir = clamp(p.reservoir * 0.7 + 0.3 * clamp(rain * 0.75, 0.05, 1), 0.05, 1);
    }
    if (p.kind === PK.NUCLEAR) {
      p.safety = safetyOf(sim, p, s);
      if (p.status === PS.RUNNING) p.fuel += (p.capacity / 1000) * 2.1; // tonnes per month (order of magnitude)
    }
    // Outages end; damaged plants are fixed when the condition recovers.
    if (p.status === PS.MAINTENANCE && sim.day >= p.until) p.status = PS.RUNNING;
    if (p.status === PS.DAMAGED && p.condition > 0.6) p.status = PS.RUNNING;
    if (p.status === PS.RUNNING && p.condition < 0.35) p.status = PS.DAMAGED;
    // Planned stops: refuelling of reactors every ~18 months, overhauls of the others.
    if (p.status === PS.RUNNING && rng.chance(p.kind === PK.NUCLEAR ? 1 / 18 : 1 / 30)) {
      p.status = PS.MAINTENANCE;
      p.until = sim.day + 20 + rng.int(25);
      p.condition = clamp01(p.condition + 0.05);
    }
    // End of life: decommissioned (the town builds another when it needs it).
    const life = p.kind === PK.HYDRO ? 110 : p.kind === PK.NUCLEAR ? 60 : p.kind === PK.RENEWABLE ? 30 : 50;
    if (age > life && rng.chance(0.03)) {
      p.status = PS.RETIRED;
      s.landmarks[Landmark.POWER_PLANT] = Math.max(0, s.landmarks[Landmark.POWER_PLANT] - 1);
      sim.events.news(sim.day, 'tech', `${p.name} encerra a operação após ${Math.round(age)} anos e começa a ser desmontada.`, p.x, p.y, 0, { settlement: s.id, country: p.country, category: 'tecnologia', headline: `${p.name} encerra a operação` });
      continue;
    }
    // ── accidents ──
    if (p.kind === PK.NUCLEAR && p.status !== PS.MAINTENANCE) {
      const risk = 0.000004 * (1 + 40 * (1 - p.safety) * (1 - p.safety)) * (1 + 3 * (1 - p.condition)) * (s.damage > 0.5 && sim.warStatus(s.polity) !== 0 ? 3 : 1);
      if (rng.chance(risk)) nuclearAccident(sim, p, p.safety < 0.4 ? 'falhas de manutenção e operação' : 'uma sequência de falhas no reator');
    }
    if (p.kind === PK.HYDRO && rng.chance(0.00003 * (1 + 20 * (1 - p.condition) * (1 - p.condition)) * (p.reservoir > 0.95 ? 2 : 1))) damFailure(sim, p, 'rachaduras na barragem');
  }
}

/** An earthquake shakes the plants around it (Fukushima, in the game's terms). */
export function plantsQuake(sim: Simulation, x: number, y: number, magnitude: number, radius: number): void {
  const rng = sim.natureRng;
  for (const p of sim.plants) {
    if (p.status === PS.DESTROYED || p.status === PS.RETIRED) continue;
    const d = sim.world.dist(p.x, p.y, x, y);
    if (d > radius) continue;
    const force = clamp01(((magnitude - 5) / 4) * (1 - d / radius));
    p.condition = clamp01(p.condition - force * 0.6);
    if (p.condition < 0.35 && p.status === PS.RUNNING) p.status = PS.DAMAGED;
    if (p.kind === PK.NUCLEAR && rng.chance(force * force * 0.35 * (1.3 - p.safety))) nuclearAccident(sim, p, `o terremoto de magnitude ${magnitude.toFixed(1)}`);
    else if (p.kind === PK.HYDRO && rng.chance(force * force * 0.25)) damFailure(sim, p, `o terremoto de magnitude ${magnitude.toFixed(1)}`);
  }
}

// ───────────────────────────── disasters ─────────────────────────────

function damFailure(sim: Simulation, p: PowerPlant, cause: string): void {
  p.status = PS.DESTROYED;
  p.incidents++;
  const s = sim.settlements[p.town];
  if (s) s.landmarks[Landmark.POWER_PLANT] = Math.max(0, s.landmarks[Landmark.POWER_PLANT] - 1);
  sim.events.news(sim.day, 'disaster', `A barragem da ${p.name} se rompe por causa de ${cause}: a água do reservatório inunda o vale abaixo.`, p.x, p.y, 2, { settlement: s?.id, country: p.country, category: 'desastres', headline: `Barragem da ${p.name} se rompe` });
  flood(sim, p.x, p.y, 9 + p.capacity / 150, false);
}

/**
 * A nuclear accident: level 5 to 7 on the international scale, with an exclusion zone, evacuation,
 * deaths, contaminated land and an economic blow.
 */
export function nuclearAccident(sim: Simulation, p: PowerPlant, cause: string): RadiationZone {
  const rng = sim.natureRng;
  const s = sim.settlements[p.town];
  const level = p.safety < 0.3 || p.capacity > 1500 ? 7 : p.safety < 0.55 ? 6 : 5;
  p.status = PS.DESTROYED;
  p.incidents++;
  if (s) s.landmarks[Landmark.POWER_PLANT] = Math.max(0, s.landmarks[Landmark.POWER_PLANT] - 1);
  // Exclusion zones in km (a map tile is a km): about 30 km for the worst, as at Chernobyl.
  const toTown = s ? sim.world.dist(s.x, s.y, p.x, p.y) : 0;
  const radius = Math.max(level === 7 ? 22 + rng.float() * 10 : level === 6 ? 10 + rng.float() * 6 : 3 + rng.float() * 3, toTown + (level >= 6 ? 2 : 0.5));
  const strength = level === 7 ? 1 : level === 6 ? 0.75 : 0.5;
  const zone: RadiationZone = { id: sim.nextPlantId++, x: p.x, y: p.y, radius, strength, day: sim.day, plant: p.name, country: p.country, level, dead: 0, evacuated: 0 };
  sim.radiation.push(zone);
  // The staff on duty and first responders.
  let dead = Math.round(p.staff * (level === 7 ? 0.06 : 0.02) + rng.int(10));
  // Everyone within the zone leaves; the towns are hit.
  for (const t of sim.settlements) {
    if (!t || !t.alive) continue;
    const d = sim.world.dist(t.x, t.y, p.x, p.y);
    if (d > radius) continue;
    const near = 1 - d / radius;
    const pop = t.population();
    // Acute radiation deaths near the plant.
    const share = near * near * 0.004 * strength;
    let died = 0;
    for (const i of t.members.slice()) {
      if (sim.people.alive[i] && rng.chance(share)) {
        sim.killPerson(i, Death.ACCIDENT);
        died++;
      }
      if (sim.people.alive[i]) sim.people.remember(i, Mem.DISASTER, sim.day, Death.ACCIDENT);
    }
    for (let b = 0; b < t.agg.length; b++) {
      const k = t.agg[b] * share;
      t.agg[b] -= k;
      died += k;
    }
    dead += died;
    // Evacuation: the crowd to the nearest safe towns of the country, people one by one in a living world.
    const refuge = safeTown(sim, t, radius + 4);
    const before = t.population();
    if (refuge && t.aggPop() > 0) moveCrowd(t, refuge, t.aggPop() * 0.92);
    evacuate(sim, t);
    zone.evacuated += Math.max(0, before - t.population());
    t.damage = clamp01(t.damage + 0.4 * near);
    t.note(sim.day, `Evacuada após o acidente na ${p.name}.`);
    void pop;
  }
  zone.dead = Math.round(dead);
  sim.stats.deaths += Math.max(0, dead - zone.dead);
  // Poisoned fields: the land of the zone yields little for decades.
  contaminate(sim, zone);
  // The country pays: recession, cleanup, and a pause in its nuclear programme.
  const pol = sim.polities[p.country];
  if (pol) {
    startCrisis(sim, pol, `acidente nuclear na ${p.name}`, level === 7 ? 24 : 12);
    pol.eco.gdp *= level === 7 ? 0.93 : 0.97;
    sim.milestones.add(`nuclearPause:${pol.id}:${yearOf(sim.day) + 20}`);
  }
  sim.addEffect('eruption', p.x, p.y, radius * 0.5);
  const km = Math.round(radius);
  sim.events.news(
    sim.day,
    'disaster',
    `Acidente nuclear de nível ${level} na ${p.name}${pol ? `, em ${polityDisplayName(pol)}` : ''}, causado por ${cause}. ${zone.dead.toLocaleString('pt-BR')} mortos até agora; ${zone.evacuated >= 1 || sim.config.living.enabled ? `${sim.config.living.enabled ? 'moradores em fuga de' : `${Math.round(zone.evacuated).toLocaleString('pt-BR')} pessoas evacuadas de`} uma` : 'isolada uma'} zona de exclusão de ${km} km ao redor da usina. Os efeitos da radiação devem durar décadas.`,
    p.x,
    p.y,
    3,
    { settlement: s?.id, country: p.country, category: 'desastres', headline: `Acidente nuclear em ${s ? s.name : p.name}` },
  );
  return zone;
}

function safeTown(sim: Simulation, from: Settlement, minDist: number): Settlement | null {
  const pol = sim.polities[from.polity];
  let best: Settlement | null = null;
  let bd = Infinity;
  for (const id of pol ? pol.settlements : []) {
    const t = sim.settlements[id];
    if (!t || !t.alive || t === from) continue;
    const d = sim.world.dist(t.x, t.y, from.x, from.y);
    if (d < minDist || radiationAt(sim, t.x, t.y) > 0.05) continue;
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

function contaminate(sim: Simulation, z: RadiationZone): void {
  const w = sim.world;
  const r = Math.ceil(z.radius);
  const cx = Math.round(z.x);
  const cy = Math.round(z.y);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= w.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > z.radius) continue;
      const i = w.idx(mod(cx + dx, w.w), y);
      w.fertility[i] = Math.round(w.fertility[i] * (1 - 0.7 * z.strength * (1 - d / z.radius)));
    }
  }
  w.markDirty('cover', cx - r, cy - r, cx + r, cy + r);
}

// ───────────────────────────── radiation over the years ─────────────────────────────

/** Radiation at a point today (0 … 1): it halves about every 30 years. */
export function radiationAt(sim: Simulation, x: number, y: number): number {
  let v = 0;
  for (const z of sim.radiation) {
    const d = sim.world.dist(z.x, z.y, x, y);
    if (d > z.radius) continue;
    const years = (sim.day - z.day) / DAYS_PER_YEAR;
    const s = z.strength * Math.pow(0.5, years / 30) * (1 - (d / z.radius) * 0.6);
    v = Math.max(v, s);
  }
  return clamp01(v);
}

/** Yearly: the cancers of the contaminated zones, and zones that fade away. */
export function radiationYearly(sim: Simulation): void {
  if (sim.radiation.length === 0) return;
  for (const z of sim.radiation) {
    for (const t of sim.settlements) {
      if (!t || !t.alive) continue;
      const r = radiationAt(sim, t.x, t.y);
      if (r < 0.05) continue;
      const share = 0.002 * r;
      let died = 0;
      for (const i of t.members.slice()) {
        if (sim.people.alive[i] && sim.natureRng.chance(share)) {
          sim.killPerson(i, Death.ILLNESS);
          died++;
        }
      }
      for (let b = 0; b < t.agg.length; b++) {
        const k = t.agg[b] * share;
        t.agg[b] -= k;
        died += k;
      }
      z.dead += died;
    }
  }
  // Those still living on poisoned land leave it, year after year.
  for (const t of sim.settlements) {
    if (!t || !t.alive || t.aggPop() < 1) continue;
    const r = radiationAt(sim, t.x, t.y);
    if (r < 0.3) continue;
    const refuge = safeTown(sim, t, 5);
    if (refuge) moveCrowd(t, refuge, t.aggPop() * 0.5 * r);
    t.damage = Math.max(t.damage, 0.5 * r);
  }
  sim.radiation = sim.radiation.filter((z) => z.strength * Math.pow(0.5, (sim.day - z.day) / DAYS_PER_YEAR / 30) > 0.03);
}

/** Whether a country has paused new nuclear plants after an accident. */
export function nuclearPaused(sim: Simulation, country: number): boolean {
  const year = yearOf(sim.day);
  for (const k of sim.milestones) {
    if (!k.startsWith(`nuclearPause:${country}:`)) continue;
    if (Number(k.split(':')[2]) > year) return true;
  }
  return false;
}

/** Megawatts of each kind and electricity of a country (for the energy window). */
export function countryEnergy(sim: Simulation, country: number): { mw: number[]; total: number; plants: number } {
  const mw = new Array(PK_NAMES.length).fill(0);
  let plants = 0;
  for (const p of sim.plants) {
    if (p.country !== country || p.status === PS.RETIRED || p.status === PS.DESTROYED) continue;
    mw[p.kind] += outputOf(p);
    plants++;
  }
  return { mw, total: mw.reduce((a, b) => a + b, 0), plants };
}
