import { clamp, mod } from '../core/math';
import { BIOMES, Biome } from '../world/biomes';
import { District } from '../world/World';
import { DAYS_PER_YEAR } from './Clock';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech } from './tech';
import { Building, Job } from './types';

/**
 * Animals as individuals. Wild animals live where climate and vegetation suit them, breed up to
 * what the land supports, are eaten by predators and hunted by people. Domestic animals belong to
 * a settlement: the herds you see grazing around a village are the livestock its herders keep,
 * and dogs and cats live among the houses. Any animal can be named and followed.
 */

export interface SpeciesDef {
  id: number;
  name: string;
  domestic: boolean;
  predator: boolean;
  /** Mean annual temperature window (°C). */
  temp: [number, number];
  /** Annual rainfall window (mm). */
  rain: [number, number];
  /** −1 open land … +1 deep forest. */
  forest: number;
  /** Tiles per day when roaming. */
  speed: number;
  lifespan: number;
  /** Young per year per adult female. */
  litter: number;
  /** Sprite height in tiles. */
  size: number;
  /** Coat colours (sRGB). */
  coats: [number, number, number][];
  /** Wild density weight. */
  abundance: number;
}

export const SPECIES: SpeciesDef[] = [
  { id: 0, name: 'Vaca', domestic: true, predator: false, temp: [-5, 30], rain: [250, 3500], forest: -0.5, speed: 0.6, lifespan: 20, litter: 0.8, size: 0.05, coats: [[60, 44, 34], [236, 232, 224], [140, 84, 46], [30, 28, 28]], abundance: 0 },
  { id: 1, name: 'Porco', domestic: true, predator: false, temp: [0, 32], rain: [400, 4000], forest: 0, speed: 0.5, lifespan: 15, litter: 6, size: 0.035, coats: [[232, 170, 160], [210, 140, 130], [70, 60, 60]], abundance: 0 },
  { id: 2, name: 'Galinha', domestic: true, predator: false, temp: [4, 34], rain: [400, 5000], forest: -0.2, speed: 0.4, lifespan: 8, litter: 10, size: 0.022, coats: [[240, 236, 226], [176, 102, 48], [60, 50, 44]], abundance: 0 },
  { id: 3, name: 'Ovelha', domestic: true, predator: false, temp: [-8, 26], rain: [150, 2000], forest: -0.7, speed: 0.5, lifespan: 12, litter: 1.3, size: 0.036, coats: [[236, 232, 220], [222, 214, 196], [50, 46, 44]], abundance: 0 },
  { id: 4, name: 'Cavalo', domestic: true, predator: false, temp: [-12, 26], rain: [150, 1600], forest: -0.6, speed: 1.6, lifespan: 28, litter: 0.6, size: 0.055, coats: [[120, 74, 40], [60, 40, 30], [210, 200, 190], [170, 120, 70]], abundance: 0 },
  { id: 5, name: 'Cabra', domestic: true, predator: false, temp: [-4, 33], rain: [80, 2200], forest: -0.3, speed: 0.7, lifespan: 15, litter: 1.6, size: 0.032, coats: [[240, 236, 228], [130, 90, 60], [40, 36, 32]], abundance: 0 },
  { id: 6, name: 'Cão', domestic: true, predator: false, temp: [-30, 40], rain: [0, 9000], forest: 0, speed: 1.2, lifespan: 13, litter: 3, size: 0.03, coats: [[120, 80, 40], [30, 28, 26], [220, 200, 160], [180, 120, 60], [240, 240, 236]], abundance: 0 },
  { id: 7, name: 'Gato', domestic: true, predator: false, temp: [-10, 40], rain: [0, 9000], forest: 0, speed: 0.8, lifespan: 15, litter: 3, size: 0.022, coats: [[210, 130, 60], [40, 38, 38], [150, 150, 150], [236, 232, 226]], abundance: 0 },
  { id: 8, name: 'Cervo', domestic: false, predator: false, temp: [-6, 22], rain: [400, 2500], forest: 0.6, speed: 1.5, lifespan: 15, litter: 0.9, size: 0.05, coats: [[150, 100, 60], [120, 80, 50]], abundance: 1.2 },
  { id: 9, name: 'Javali', domestic: false, predator: false, temp: [0, 28], rain: [400, 3000], forest: 0.5, speed: 1.1, lifespan: 12, litter: 4, size: 0.036, coats: [[80, 64, 50], [60, 50, 42]], abundance: 0.9 },
  { id: 10, name: 'Coelho', domestic: false, predator: false, temp: [-4, 30], rain: [200, 2000], forest: -0.3, speed: 1.2, lifespan: 6, litter: 12, size: 0.018, coats: [[150, 130, 110], [200, 190, 175]], abundance: 1.4 },
  { id: 11, name: 'Bisão', domestic: false, predator: false, temp: [-8, 18], rain: [250, 900], forest: -0.8, speed: 1.2, lifespan: 20, litter: 0.6, size: 0.06, coats: [[80, 56, 38]], abundance: 0.8 },
  { id: 12, name: 'Antílope', domestic: false, predator: false, temp: [18, 32], rain: [250, 1400], forest: -0.7, speed: 2.4, lifespan: 14, litter: 0.9, size: 0.045, coats: [[200, 150, 90], [180, 130, 80]], abundance: 1.3 },
  { id: 13, name: 'Rena', domestic: false, predator: false, temp: [-25, 4], rain: [150, 1200], forest: -0.2, speed: 1.6, lifespan: 15, litter: 0.8, size: 0.048, coats: [[150, 130, 110], [190, 180, 168]], abundance: 1 },
  { id: 14, name: 'Elefante', domestic: false, predator: false, temp: [20, 32], rain: [400, 3000], forest: 0, speed: 1, lifespan: 60, litter: 0.2, size: 0.085, coats: [[130, 126, 122]], abundance: 0.35 },
  { id: 15, name: 'Camelo', domestic: false, predator: false, temp: [12, 34], rain: [0, 450], forest: -1, speed: 1.3, lifespan: 40, litter: 0.4, size: 0.06, coats: [[200, 160, 100]], abundance: 0.6 },
  { id: 16, name: 'Lobo', domestic: false, predator: true, temp: [-25, 22], rain: [150, 2500], forest: 0.2, speed: 2, lifespan: 12, litter: 2, size: 0.038, coats: [[130, 128, 124], [90, 88, 86], [220, 218, 214]], abundance: 0.3 },
  { id: 17, name: 'Urso', domestic: false, predator: true, temp: [-15, 18], rain: [300, 3000], forest: 0.7, speed: 1, lifespan: 25, litter: 0.6, size: 0.055, coats: [[90, 60, 40], [40, 32, 28]], abundance: 0.2 },
  { id: 18, name: 'Raposa', domestic: false, predator: true, temp: [-15, 28], rain: [100, 2500], forest: 0.1, speed: 1.6, lifespan: 8, litter: 3, size: 0.026, coats: [[200, 100, 40]], abundance: 0.4 },
  { id: 19, name: 'Leão', domestic: false, predator: true, temp: [18, 32], rain: [200, 1500], forest: -0.6, speed: 1.6, lifespan: 15, litter: 1, size: 0.055, coats: [[200, 160, 90]], abundance: 0.12 },
];
export const SPECIES_COUNT = SPECIES.length;

/** Livestock kind (resources.ANIMALS) → visible species. */
export const LIVESTOCK_SPECIES = [0, 3, 5, 1, 2, 4];

export const AFlag = { FAVORITE: 1, NAMED: 2 } as const;

export interface DeadAnimal {
  species: number;
  name: string;
  birthDay: number;
  deathDay: number;
  cause: string;
  home: number;
}

/** Struct-of-arrays store of animals. */
export class Animals {
  cap = 0;
  hi = 0;
  count = 0;
  nextUid = 1;
  uid = new Uint32Array(0);
  alive = new Uint8Array(0);
  species = new Uint8Array(0);
  sex = new Uint8Array(0);
  birthDay = new Int32Array(0);
  x = new Float32Array(0);
  y = new Float32Array(0);
  home = new Int32Array(0);
  coat = new Uint8Array(0);
  flags = new Uint8Array(0);
  names = new Map<number, string>();
  dead = new Map<number, DeadAnimal>();
  private free: number[] = [];
  private bySlot = new Map<number, number>();

  constructor(capacity = 2048) {
    this.grow(capacity);
  }

  private grow(cap: number): void {
    const g = <T extends Uint32Array | Uint8Array | Int32Array | Float32Array>(a: T, C: { new (n: number): T }): T => {
      const n = new C(cap);
      n.set(a as never);
      return n;
    };
    this.uid = g(this.uid, Uint32Array);
    this.alive = g(this.alive, Uint8Array);
    this.species = g(this.species, Uint8Array);
    this.sex = g(this.sex, Uint8Array);
    this.birthDay = g(this.birthDay, Int32Array);
    this.x = g(this.x, Float32Array);
    this.y = g(this.y, Float32Array);
    this.home = g(this.home, Int32Array);
    this.coat = g(this.coat, Uint8Array);
    this.flags = g(this.flags, Uint8Array);
    this.cap = cap;
  }

  add(species: number, x: number, y: number, home: number, birthDay: number, coat: number, sex: number): number {
    let i: number;
    if (this.free.length > 0) i = this.free.pop() as number;
    else {
      if (this.hi >= this.cap) this.grow(this.cap * 2);
      i = this.hi++;
    }
    this.uid[i] = this.nextUid++;
    this.alive[i] = 1;
    this.species[i] = species;
    this.sex[i] = sex;
    this.birthDay[i] = birthDay;
    this.x[i] = x;
    this.y[i] = y;
    this.home[i] = home;
    this.coat[i] = coat;
    this.flags[i] = 0;
    this.bySlot.set(this.uid[i], i);
    this.count++;
    return i;
  }

  remove(i: number, day: number, cause: string): void {
    if (!this.alive[i]) return;
    const uid = this.uid[i];
    if ((this.flags[i] & (AFlag.FAVORITE | AFlag.NAMED)) !== 0) {
      this.dead.set(uid, { species: this.species[i], name: this.names.get(uid) ?? '', birthDay: this.birthDay[i], deathDay: day, cause, home: this.home[i] });
    }
    this.alive[i] = 0;
    this.bySlot.delete(uid);
    this.free.push(i);
    this.count--;
  }

  slotOf(uid: number): number {
    const s = this.bySlot.get(uid);
    return s === undefined ? -1 : s;
  }

  displayName(i: number): string {
    const n = this.names.get(this.uid[i]);
    return n ? `${n} (${SPECIES[this.species[i]].name.toLowerCase()})` : SPECIES[this.species[i]].name;
  }

  serialize(): Record<string, unknown> {
    const n = this.hi;
    return {
      meta: { hi: this.hi, count: this.count, nextUid: this.nextUid },
      uid: this.uid.slice(0, n), alive: this.alive.slice(0, n), species: this.species.slice(0, n), sex: this.sex.slice(0, n),
      birthDay: this.birthDay.slice(0, n), x: this.x.slice(0, n), y: this.y.slice(0, n), home: this.home.slice(0, n), coat: this.coat.slice(0, n),
      flags: this.flags.slice(0, n), names: this.names, dead: this.dead, free: this.free.slice(),
    };
  }

  static deserialize(d: Record<string, unknown>): Animals {
    const meta = d.meta as { hi: number; count: number; nextUid: number };
    const a = new Animals(Math.max(2048, meta.hi + 512));
    for (const k of ['uid', 'alive', 'species', 'sex', 'birthDay', 'x', 'y', 'home', 'coat', 'flags']) {
      (a as unknown as Record<string, { set(v: unknown): void }>)[k].set(d[k]);
    }
    a.hi = meta.hi;
    a.count = meta.count;
    a.nextUid = meta.nextUid;
    a.names = (d.names as Map<number, string>) ?? new Map();
    a.dead = (d.dead as Map<number, DeadAnimal>) ?? new Map();
    a.free = (d.free as number[]) ?? [];
    for (let i = 0; i < a.hi; i++) if (a.alive[i]) a.bySlot.set(a.uid[i], i);
    return a;
  }
}

// ───────────────────────────── habitat ─────────────────────────────

export function habitat(sim: Simulation, sp: SpeciesDef, x: number, y: number): number {
  const world = sim.world;
  const xi = mod(Math.round(x), world.w);
  const yi = Math.round(y);
  if (yi < 0 || yi >= world.h) return 0;
  const i = yi * world.w + xi;
  if (world.isWater(i)) return 0;
  const b = world.biome(i);
  if (b === Biome.ICE) return 0;
  if (!sp.domestic && world.urban[i * 4] !== District.NONE && world.urban[i * 4] !== District.PARK) return 0;
  const t = world.tempMean(i);
  const p = world.precip(i);
  if (t < sp.temp[0] || t > sp.temp[1] || p < sp.rain[0] || p > sp.rain[1]) return 0;
  const forest = world.forest(i);
  const fit = 1 - Math.abs(sp.forest - (forest * 2 - 1)) / 2;
  return fit * (0.4 + BIOMES[b].game / 3);
}

/** Most wild animals a world holds (scaled by its size). */
function wildCap(sim: Simulation): number {
  return Math.round(5000 * ((sim.world.w * sim.world.h) / (1024 * 512)));
}

/** Places the first wild animals of a world. */
export function seedWildlife(sim: Simulation): void {
  const world = sim.world;
  const target = Math.round(1400 * (world.w / 1024) * (world.h / 512) * 0.5);
  const wild = SPECIES.filter((s) => !s.domestic);
  let placed = 0;
  for (let tries = 0; tries < target * 30 && placed < Math.min(target, wildCap(sim)); tries++) {
    const x = sim.natureRng.float() * world.w;
    const y = sim.natureRng.float() * world.h;
    const sp = wild[sim.natureRng.weighted(wild.map((s) => s.abundance))];
    if (habitat(sim, sp, x, y) < 0.45) continue;
    // Herds and packs: a few together.
    const group = sp.predator ? 1 + sim.natureRng.int(3) : 2 + sim.natureRng.int(5);
    for (let k = 0; k < group; k++) {
      const age = sim.natureRng.float() * sp.lifespan * 0.7;
      sim.animals.add(sp.id, x + sim.natureRng.range(-1.5, 1.5), y + sim.natureRng.range(-1.5, 1.5), 0, Math.round(sim.day - age * DAYS_PER_YEAR), sim.natureRng.int(sp.coats.length), sim.natureRng.int(2));
      placed++;
    }
  }
}

// ───────────────────────────── yearly-paced life ─────────────────────────────

/** Every day a tenth of the animals take their turn (so each acts every ten days). */
const GRID = 8;
/** Spatial index rebuilt every ten days: animals sorted by grid cell (counting sort). */
let cellStart = new Int32Array(1);
let cellItems = new Int32Array(0);
let cellOfBuf = new Int32Array(0);
let fillBuf = new Int32Array(0);
/** Animals per grid cell and species (for density-limited breeding). */
let cellSpecies = new Uint16Array(0);
let gridCw = 1;
let gridCh = 1;
let gridOwner: Simulation | null = null;

function cellOf(sim: Simulation, x: number, y: number): number {
  const cx = Math.floor(mod(x, sim.world.w) / GRID);
  const cy = clamp(Math.floor(y / GRID), 0, gridCh - 1);
  return cy * gridCw + cx;
}

function buildGrid(sim: Simulation): void {
  const a = sim.animals;
  gridOwner = sim;
  gridCw = Math.ceil(sim.world.w / GRID);
  gridCh = Math.ceil(sim.world.h / GRID);
  const cells = gridCw * gridCh;
  if (cellStart.length !== cells + 1) {
    cellStart = new Int32Array(cells + 1);
    cellSpecies = new Uint16Array(cells * SPECIES_COUNT);
  } else {
    cellStart.fill(0);
    cellSpecies.fill(0);
  }
  if (cellItems.length < a.hi) {
    cellItems = new Int32Array(Math.max(1024, a.hi * 2));
    cellOfBuf = new Int32Array(cellItems.length);
  }
  const cellOfAnimal = cellOfBuf;
  for (let i = 0; i < a.hi; i++) {
    if (!a.alive[i]) {
      cellOfAnimal[i] = -1;
      continue;
    }
    const c = cellOf(sim, a.x[i], a.y[i]);
    cellOfAnimal[i] = c;
    cellStart[c + 1]++;
    const k = c * SPECIES_COUNT + a.species[i];
    if (cellSpecies[k] < 65535) cellSpecies[k]++;
  }
  for (let c = 0; c < cells; c++) cellStart[c + 1] += cellStart[c];
  if (fillBuf.length !== cells) fillBuf = new Int32Array(cells);
  const fill = fillBuf;
  fill.set(cellStart.subarray(0, cells));
  for (let i = 0; i < a.hi; i++) {
    const c = cellOfAnimal[i];
    if (c >= 0) cellItems[fill[c]++] = i;
  }
}

/** Animals of a species in the 3×3 block of grid cells around a point (as of the last rebuild). */
function speciesAround(sim: Simulation, x: number, y: number, species: number): number {
  const cx = Math.floor(mod(x, sim.world.w) / GRID);
  const cy = Math.floor(y / GRID);
  let n = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = cy + dy;
    if (yy < 0 || yy >= gridCh) continue;
    for (let dx = -1; dx <= 1; dx++) n += cellSpecies[(yy * gridCw + mod(cx + dx, gridCw)) * SPECIES_COUNT + species];
  }
  return n;
}

export function animalsDaily(sim: Simulation): void {
  const a = sim.animals;
  const world = sim.world;
  const d = sim.day;
  const rng = sim.natureRng;
  let wildCount = 0;
  // Rebuilt every day from the current positions only, so the result never depends on history
  // that is not part of the saved state (a loaded game continues exactly like the original).
  buildGrid(sim);
  for (let i = d % 10; i < a.hi; i += 10) {
    if (!a.alive[i]) continue;
    const sp = SPECIES[a.species[i]];
    const age = (d - a.birthDay[i]) / DAYS_PER_YEAR;
    if (age > sp.lifespan * (0.8 + 0.4 * ((a.uid[i] * 2654435761) % 1000) / 1000)) {
      a.remove(i, d, 'velhice');
      continue;
    }
    if (sp.domestic) {
      const home = sim.settlements[a.home[i]];
      if (!home || !home.alive) {
        // Without people, livestock goes feral or dies out.
        a.remove(i, d, 'abandono');
        continue;
      }
      const pos = home.position(d);
      // Livestock grazes on the farms around a town; dogs and cats live among the houses.
      const town = Math.sqrt(home.urbanTiles) * 0.62;
      const inner = sp.id >= 6 ? 0.1 : 0.8 + town;
      const r = sp.id >= 6 ? 0.6 + town * 0.8 : Math.min(8, 1.5 + home.reach * 0.25);
      const dNow = world.dist(a.x[i], a.y[i], pos.x, pos.y);
      if (dNow > inner + r * 1.3 || (sp.id < 6 && dNow < inner * 0.9) || rng.chance(0.15)) {
        for (let k = 0; k < 5; k++) {
          const ang = rng.float() * Math.PI * 2;
          const dist = inner + rng.float() * r;
          const nx = pos.x + Math.cos(ang) * dist;
          const ny = pos.y + Math.sin(ang) * dist;
          const ti = clamp(Math.round(ny), 0, world.h - 1) * world.w + mod(Math.round(nx), world.w);
          if (world.isWater(ti) || world.river[ti * 2 + 1] > 30) continue;
          a.x[i] = mod(nx, world.w);
          a.y[i] = ny;
          break;
        }
      }
      continue;
    }
    wildCount++;
    // Roam within the home range, avoiding water, towns and bad habitat.
    const step = sp.speed * 3;
    const nx = a.x[i] + rng.range(-step, step);
    const ny = a.y[i] + rng.range(-step, step);
    if (habitat(sim, sp, nx, ny) > 0.2) {
      a.x[i] = mod(nx, world.w);
      a.y[i] = clamp(ny, 1, world.h - 2);
    } else if (habitat(sim, sp, a.x[i], a.y[i]) <= 0) {
      a.remove(i, d, 'perda de habitat');
      continue;
    }
    // Hunting by people.
    const ti = Math.round(a.y[i]) * world.w + mod(Math.round(a.x[i]), world.w);
    const owner = world.owner[ti];
    if (owner !== 0) {
      const s = sim.settlements[owner];
      if (s && s.alive) {
        const hunters = s.plan[Job.HUNTER] + (s.tech[Tech.INDUSTRY] ? 0.02 : 0);
        if (rng.chance(hunters * 0.08 + (world.urban[ti * 4] !== 0 ? 0.2 : 0))) {
          a.remove(i, d, `caçado por moradores de ${s.name}`);
          continue;
        }
      }
    }
    // Breeding, limited by how crowded the area is.
    if (a.sex[i] === 0 && age > 1 && rng.chance(sp.litter / 36)) {
      const near = speciesAround(sim, a.x[i], a.y[i], sp.id);
      if (near < (sp.predator ? 8 : 30) && a.count < wildCap(sim) * 1.3) {
        a.add(sp.id, a.x[i] + rng.range(-0.5, 0.5), a.y[i] + rng.range(-0.5, 0.5), 0, d, a.coat[i], rng.int(2));
      }
    }
    // Predators take prey.
    if (sp.predator && rng.chance(0.3)) {
      const prey = findPrey(sim, a.x[i], a.y[i], 3);
      if (prey >= 0 && ((a.flags[prey] & AFlag.FAVORITE) === 0 || rng.chance(0.3))) a.remove(prey, d, `predado por ${sp.name.toLowerCase()}`);
    }
  }
  void wildCount;
}

function findPrey(sim: Simulation, x: number, y: number, r: number): number {
  const a = sim.animals;
  const c = cellOf(sim, x, y);
  for (let k = cellStart[c]; k < cellStart[c + 1]; k++) {
    const i = cellItems[k];
    if (!a.alive[i]) continue;
    const sp = SPECIES[a.species[i]];
    if (sp.predator || sp.id === 14 || sp.domestic) continue;
    if (Math.abs(a.y[i] - y) <= r && sim.world.dist(a.x[i], a.y[i], x, y) <= r) return i;
  }
  return -1;
}

/** Domestic animals by home settlement, rebuilt at most once a day. */
let homeIndex = new Map<number, number[]>();
let homeIndexDay = -1;
let homeIndexOwner: Simulation | null = null;

function animalsOf(sim: Simulation, sid: number): number[] {
  const a = sim.animals;
  if (homeIndexDay !== sim.day || homeIndexOwner !== sim) {
    homeIndexDay = sim.day;
    homeIndexOwner = sim;
    homeIndex = new Map();
    for (let i = 0; i < a.hi; i++) {
      if (!a.alive[i] || a.home[i] === 0) continue;
      let l = homeIndex.get(a.home[i]);
      if (!l) homeIndex.set(a.home[i], (l = []));
      l.push(i);
    }
  }
  return homeIndex.get(sid) ?? [];
}

/** Monthly: the visible herds, dogs and cats of a settlement follow its real livestock. */
export function syncDomestic(sim: Simulation, s: Settlement): void {
  const a = sim.animals;
  const want = new Int32Array(SPECIES_COUNT);
  if (!s.nomadic || s.tech[Tech.HERDING]) {
    for (let k = 0; k < LIVESTOCK_SPECIES.length; k++) {
      const n = s.livestock[k];
      if (n >= 1) want[LIVESTOCK_SPECIES[k]] = Math.min(10, Math.ceil(Math.sqrt(n) * 0.8));
    }
  }
  const pop = s.population();
  if (s.tech[Tech.BOW] || s.tech[Tech.HERDING]) want[6] = Math.min(6, Math.ceil(pop / 60));
  if (s.tech[Tech.AGRICULTURE] && s.buildings[Building.GRANARY] + (pop > 1000 ? 1 : 0) > 0) want[7] = Math.min(5, Math.ceil(pop / 300));
  const have = new Int32Array(SPECIES_COUNT);
  const mine: number[] = [];
  for (const i of animalsOf(sim, s.id)) {
    if (!a.alive[i] || a.home[i] !== s.id) continue;
    have[a.species[i]]++;
    mine.push(i);
  }
  const pos = s.position(sim.day);
  for (let sp = 0; sp < SPECIES_COUNT; sp++) {
    if (!SPECIES[sp].domestic) continue;
    let diff = want[sp] - have[sp];
    while (diff > 0) {
      const ang = sim.natureRng.float() * Math.PI * 2;
      const d = 0.5 + sim.natureRng.float() * 2;
      a.add(sp, mod(pos.x + Math.cos(ang) * d, sim.world.w), pos.y + Math.sin(ang) * d, s.id, sim.day - sim.natureRng.int(DAYS_PER_YEAR * 3), sim.natureRng.int(SPECIES[sp].coats.length), sim.natureRng.int(2));
      diff--;
    }
    if (diff < 0) {
      for (const i of mine) {
        if (diff >= 0) break;
        if (a.species[i] !== sp || (a.flags[i] & AFlag.FAVORITE) !== 0) continue;
        a.remove(i, sim.day, sp <= 5 ? 'abatido para consumo' : 'desaparecido');
        diff++;
      }
    }
  }
}

/** Kills the animals caught in a catastrophe. */
export function animalsDisaster(sim: Simulation, x: number, y: number, radius: number, share: number, cause: string): void {
  const a = sim.animals;
  for (let i = 0; i < a.hi; i++) {
    if (!a.alive[i]) continue;
    if (Math.abs(a.y[i] - y) > radius) continue;
    if (sim.world.dist(a.x[i], a.y[i], x, y) <= radius && sim.natureRng.chance(share)) a.remove(i, sim.day, cause);
  }
}
