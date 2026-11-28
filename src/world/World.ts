import { clamp, mod } from '../core/math';
import { Biome } from './biomes';

/**
 * Planet data model: a cylindrical tile grid (wraps east–west, bounded at the poles).
 *
 * Every per-tile layer is a flat typed array so that (a) the generator can run in a worker and hand
 * the buffers over without copies, (b) the renderer can upload layers straight to GPU textures and
 * (c) saving is a matter of dumping buffers. Interleaved RGBA layers are stored exactly in the
 * layout the GPU expects.
 */

export interface WorldParams {
  seed: number;
  /** Tiles east–west. Height is always width / 2. */
  width: number;
  /** Fraction of the surface covered by ocean (0.3–0.9). */
  oceanFraction: number;
  /** Number of continental plates (major land masses). */
  continents: number;
  /** Mountain building intensity, 0.5 (gentle) – 1.6 (rugged). */
  relief: number;
  /** Global temperature offset in °C. */
  temperatureBias: number;
  /** Global precipitation multiplier (0.5–1.6). */
  humidity: number;
  /** Volcanic island chains: 0 none, 1 as usual, 2 many, 3 archipelagos (optional: older saves lack it). */
  islands?: number;
}

export const DEFAULT_WORLD_PARAMS: WorldParams = {
  seed: 20260115,
  width: 2048,
  oceanFraction: 0.68,
  continents: 6,
  relief: 1,
  temperatureBias: 0,
  humidity: 1,
};

/** 8-neighbourhood, index = flow direction code. 0=E, 1=SE, 2=S, 3=SW, 4=W, 5=NW, 6=N, 7=NE. */
export const DX8 = [1, 1, 0, -1, -1, -1, 0, 1];
export const DY8 = [0, 1, 1, 1, 0, -1, -1, -1];
export const DIST8 = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2];
export const NO_FLOW = 255;

/** The coarse climate grid always has this many cells, whatever the world size. */
export const CLIMATE_W = 256;
export const CLIMATE_H = 128;

export interface Volcano {
  x: number;
  y: number;
  /** 0..1 — likelihood scale for natural eruptions. */
  activity: number;
  /** Simulation day of the last eruption, or -1. */
  lastEruption: number;
  name: string;
}

export interface DirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type TileLayer = 'elevation' | 'climate' | 'cover' | 'landuse' | 'river' | 'owner' | 'deposit' | 'urban' | 'roads';
const LAYERS: TileLayer[] = ['elevation', 'climate', 'cover', 'landuse', 'river', 'owner', 'deposit', 'urban', 'roads'];

/** Bits of the per-tile flag layer. */
export const TileFlag = {
  /** Nature reserve: no logging, no farming, no building. */
  PROTECTED: 1,
  /** The deposit on this tile has been found by some people. */
  DISCOVERED: 2,
  /** The deposit on this tile is being mined. */
  MINE: 4,
} as const;

/** Urban district codes (red channel of the urban layer). */
export const District = {
  NONE: 0,
  OLD_TOWN: 1,
  RES_LOW: 2,
  RES_MID: 3,
  RES_HIGH: 4,
  COMMERCIAL: 5,
  CBD: 6,
  INDUSTRIAL: 7,
  PORT: 8,
  AIRPORT: 9,
  PARK: 10,
  SLUM: 11,
  CIVIC: 12,
  DEGRADED: 13,
} as const;

export const DISTRICT_NAMES = ['', 'Centro histórico', 'Bairro residencial', 'Bairro de sobrados', 'Bairro de prédios', 'Bairro comercial', 'Centro financeiro', 'Distrito industrial', 'Porto', 'Aeroporto', 'Parque', 'Favela', 'Campus e serviços públicos', 'Área degradada'];

/** Raw buffers as produced by the generator / stored in a save file. */
export interface WorldBuffers {
  params: WorldParams;
  elevation: Float32Array;
  discharge: Float32Array;
  climate: Uint8Array;
  cover: Uint8Array;
  landuse: Uint8Array;
  river: Uint8Array;
  deposit: Uint8Array;
  fertility: Uint8Array;
  owner: Uint16Array;
  seaTemp: Float32Array;
  seaAmp: Float32Array;
  precipC: Float32Array;
  seasonC: Float32Array;
  hazard: Uint8Array;
  volcanoes: Volcano[];
  /** RGBA: district, density, wealth, architectural era. */
  urban?: Uint8Array;
  /** RGBA: road links (8-bit mask), road class, rail links, rail class. */
  roads?: Uint8Array;
  /** Bit flags per tile (see TileFlag). */
  tileFlags?: Uint8Array;
  /** Natural tree cover each tile returns to when left alone (0..255). */
  potential?: Uint8Array;
}

// ───────────── climate encodings (shared with the shaders) ─────────────

export const TEMP_MIN = -40;
export const TEMP_RANGE = 80;
export const PRECIP_MAX = 5000;
export const AMP_MAX = 32;

export function encTemp(t: number): number {
  return clamp(Math.round(((t - TEMP_MIN) / TEMP_RANGE) * 255), 0, 255);
}
export function decTemp(v: number): number {
  return (v / 255) * TEMP_RANGE + TEMP_MIN;
}
export function encPrecip(p: number): number {
  return clamp(Math.round(Math.sqrt(Math.max(0, p) / PRECIP_MAX) * 255), 0, 255);
}
export function decPrecip(v: number): number {
  const s = v / 255;
  return s * s * PRECIP_MAX;
}
export function encAmp(a: number): number {
  return clamp(Math.round((a / AMP_MAX) * 255), 0, 255);
}
export function decAmp(v: number): number {
  return (v / 255) * AMP_MAX;
}
export function encSeason(s: number): number {
  return clamp(Math.round((s * 0.5 + 0.5) * 255), 0, 255);
}
export function decSeason(v: number): number {
  return (v / 255) * 2 - 1;
}

export class World {
  readonly params: WorldParams;
  readonly w: number;
  readonly h: number;
  readonly n: number;
  /** Bumped whenever the relief changes (derived maps such as landmasses must be rebuilt). */
  terrainVersion = 0;

  /** Metres above sea level; negative is below sea level (water). */
  elevation: Float32Array;
  /** Accumulated runoff (in tile-equivalents of mean runoff). */
  discharge: Float32Array;
  /** RGBA: temperature mean, precipitation, seasonal temperature amplitude, precipitation seasonality. */
  climate: Uint8Array;
  /** RGBA: tree cover, biome id, lake mask, marsh wetness. */
  cover: Uint8Array;
  /** RGBA: farmland fraction, built-up intensity, burnt ground, lava/heat. */
  landuse: Uint8Array;
  /** RG: flow direction code, river size (0 = no visible river). */
  river: Uint8Array;
  /** RG: deposit type, richness. */
  deposit: Uint8Array;
  fertility: Uint8Array;
  /** Settlement id that works/claims the tile (0 = unclaimed). */
  owner: Uint16Array;
  /** RGBA: district, density, wealth, architectural era of built-up tiles. */
  urban: Uint8Array;
  /** RGBA: road links (bit d = connected towards DX8[d]), road class, rail links, rail class. */
  roads: Uint8Array;
  /** Bit flags per tile (see TileFlag). */
  tileFlags: Uint8Array;
  /** Natural tree cover each tile returns to when left alone (0..255). */
  potential: Uint8Array;

  // Coarse climate grid (sea-level normals).
  readonly cw = CLIMATE_W;
  readonly ch = CLIMATE_H;
  /** Size in tiles of one coarse climate cell. */
  readonly cell: number;
  seaTemp: Float32Array;
  seaAmp: Float32Array;
  precipC: Float32Array;
  seasonC: Float32Array;
  /** Seismic hazard per coarse cell (0..255). */
  hazard: Uint8Array;
  volcanoes: Volcano[];

  /** Layers changed since the renderer last synchronised (null = clean). */
  private dirty = new Map<TileLayer, DirtyRect | null>();
  /** Bumped whenever hydrology must be recomputed after terrain edits. */
  hydrologyStale = false;

  constructor(b: WorldBuffers) {
    this.params = b.params;
    this.w = b.params.width;
    this.h = b.params.width >> 1;
    this.n = this.w * this.h;
    this.elevation = b.elevation;
    this.discharge = b.discharge;
    this.climate = b.climate;
    this.cover = b.cover;
    this.landuse = b.landuse;
    this.river = b.river;
    this.deposit = b.deposit;
    this.fertility = b.fertility;
    this.owner = b.owner;
    // Saves from older versions have no urban, road or flag layers.
    this.urban = b.urban ?? new Uint8Array(this.n * 4);
    this.roads = b.roads ?? new Uint8Array(this.n * 4);
    this.tileFlags = b.tileFlags ?? new Uint8Array(this.n);
    if (b.potential) this.potential = b.potential;
    else {
      // A freshly generated planet: its forests are at their natural extent.
      this.potential = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) this.potential[i] = b.cover[i * 4];
    }
    this.cell = this.w / CLIMATE_W;
    this.seaTemp = b.seaTemp;
    this.seaAmp = b.seaAmp;
    this.precipC = b.precipC;
    this.seasonC = b.seasonC;
    this.hazard = b.hazard;
    this.volcanoes = b.volcanoes;
    for (const l of LAYERS) this.dirty.set(l, null);
  }

  buffers(): WorldBuffers {
    return {
      params: this.params,
      elevation: this.elevation,
      discharge: this.discharge,
      climate: this.climate,
      cover: this.cover,
      landuse: this.landuse,
      river: this.river,
      deposit: this.deposit,
      fertility: this.fertility,
      owner: this.owner,
      seaTemp: this.seaTemp,
      seaAmp: this.seaAmp,
      precipC: this.precipC,
      seasonC: this.seasonC,
      hazard: this.hazard,
      volcanoes: this.volcanoes,
      urban: this.urban,
      roads: this.roads,
      tileFlags: this.tileFlags,
      potential: this.potential,
    };
  }

  isProtected(i: number): boolean {
    return (this.tileFlags[i] & TileFlag.PROTECTED) !== 0;
  }

  district(i: number): number {
    return this.urban[i * 4];
  }

  // ───────────── indexing ─────────────

  wrapX(x: number): number {
    return x >= 0 && x < this.w ? x : mod(x, this.w);
  }

  idx(x: number, y: number): number {
    return y * this.w + this.wrapX(x);
  }

  inY(y: number): boolean {
    return y >= 0 && y < this.h;
  }

  /** Index of the neighbour in direction d, or -1 beyond the poles. */
  neighbor(i: number, d: number): number {
    const w = this.w;
    const y = ((i / w) | 0) + DY8[d];
    if (y < 0 || y >= this.h) return -1;
    let x = (i % w) + DX8[d];
    if (x < 0) x += w;
    else if (x >= w) x -= w;
    return y * w + x;
  }

  /** Shortest wrapped distance between two points (tiles). */
  dist(x0: number, y0: number, x1: number, y1: number): number {
    let dx = Math.abs(x1 - x0);
    if (dx > this.w * 0.5) dx = this.w - dx;
    const dy = y1 - y0;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Latitude in degrees (+90 north pole … −90 south pole) for a row. */
  latitude(y: number): number {
    return 90 - ((y + 0.5) / this.h) * 180;
  }

  // ───────────── tile queries ─────────────

  isWater(i: number): boolean {
    return this.elevation[i] < 0 || this.cover[i * 4 + 2] > 127;
  }

  /**
   * Ground height (m) at a point exactly as the map draws it: the cubic B-spline the terrain shader
   * uses, with lakes as basins (so shores match the picture at any zoom).
   */
  heightAt(x: number, y: number): number {
    const qx = x - 0.5;
    const qy = y - 0.5;
    const bx = Math.floor(qx);
    const by = Math.floor(qy);
    const fx = qx - bx;
    const fy = qy - by;
    const w = (f: number, k: number): number =>
      k === 0 ? ((1 - f) * (1 - f) * (1 - f)) / 6 : k === 1 ? (3 * f * f * f - 6 * f * f + 4) / 6 : k === 2 ? (-3 * f * f * f + 3 * f * f + 3 * f + 1) / 6 : (f * f * f) / 6;
    let h = 0;
    for (let j = 0; j < 4; j++) {
      const yy = clamp(by + j - 1, 0, this.h - 1);
      const wy = w(fy, j);
      for (let i = 0; i < 4; i++) {
        const t = yy * this.w + mod(bx + i - 1, this.w);
        h += (this.cover[t * 4 + 2] > 127 ? -50 : this.elevation[t]) * w(fx, i) * wy;
      }
    }
    return h;
  }

  /** Dry ground at a point as the map draws it (lakes and wide rivers count as water). */
  landAt(x: number, y: number): boolean {
    if (this.heightAt(x, y) < 1.5) return false;
    const i = clamp(Math.round(y - 0.5), 0, this.h - 1) * this.w + mod(Math.round(x - 0.5), this.w);
    return this.river[i * 2 + 1] < 110;
  }

  isLand(i: number): boolean {
    return !this.isWater(i);
  }

  biome(i: number): number {
    return this.cover[i * 4 + 1];
  }

  forest(i: number): number {
    return this.cover[i * 4] / 255;
  }

  tempMean(i: number): number {
    return decTemp(this.climate[i * 4]);
  }

  precip(i: number): number {
    return decPrecip(this.climate[i * 4 + 1]);
  }

  tempAmp(i: number): number {
    return decAmp(this.climate[i * 4 + 2]);
  }

  precipSeason(i: number): number {
    return decSeason(this.climate[i * 4 + 3]);
  }

  /**
   * Phase of the warm season: +1 at the peak of local summer, −1 in mid-winter.
   * @param yearFrac fraction of the year elapsed (0 = 1 January).
   */
  warmPhase(y: number, yearFrac: number): number {
    const north = Math.cos((yearFrac - 0.538) * Math.PI * 2); // peaks mid-July
    return y < this.h * 0.5 ? north : -north;
  }

  /** Temperature of a tile at a given time of year (first harmonic of the seasonal cycle). */
  tempAt(i: number, yearFrac: number): number {
    const y = (i / this.w) | 0;
    return this.tempMean(i) + this.tempAmp(i) * this.warmPhase(y, yearFrac);
  }

  /** Monthly precipitation (mm) at a given time of year. */
  precipAt(i: number, yearFrac: number): number {
    const y = (i / this.w) | 0;
    const f = 1 + 0.95 * this.precipSeason(i) * this.warmPhase(y, yearFrac);
    return (this.precip(i) / 12) * Math.max(0.03, f);
  }

  /** True when any of the 8 neighbours is water. */
  coastal(i: number): boolean {
    for (let d = 0; d < 8; d++) {
      const j = this.neighbor(i, d);
      if (j >= 0 && this.isWater(j)) return true;
    }
    return false;
  }

  hasRiver(i: number): boolean {
    return this.river[i * 2 + 1] > 0;
  }

  /** Coarse climate cell index containing tile (x, y). */
  cellOf(x: number, y: number): number {
    return ((y / this.cell) | 0) * this.cw + ((this.wrapX(x) / this.cell) | 0);
  }

  /** Bilinear sample of a coarse-grid field at tile coordinates. */
  sampleCoarse(field: Float32Array, x: number, y: number): number {
    const cw = this.cw;
    const ch = this.ch;
    const fx = (x + 0.5) / this.cell - 0.5;
    const fy = clamp((y + 0.5) / this.cell - 0.5, 0, ch - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const xa = mod(x0, cw);
    const xb = mod(x0 + 1, cw);
    const ya = y0;
    const yb = Math.min(ch - 1, y0 + 1);
    const a = field[ya * cw + xa] * (1 - tx) + field[ya * cw + xb] * tx;
    const b = field[yb * cw + xa] * (1 - tx) + field[yb * cw + xb] * tx;
    return a * (1 - ty) + b * ty;
  }

  // ───────────── dirty tracking ─────────────

  markDirty(layer: TileLayer, x0: number, y0: number, x1: number, y1: number): void {
    if (layer === 'elevation') this.terrainVersion++;
    y0 = clamp(y0, 0, this.h - 1);
    y1 = clamp(y1, 0, this.h - 1);
    if (x0 < 0 || x1 >= this.w || x1 - x0 >= this.w - 1) {
      // Crosses the seam: just refresh full rows.
      x0 = 0;
      x1 = this.w - 1;
    }
    const d = this.dirty.get(layer);
    if (!d) this.dirty.set(layer, { x0, y0, x1, y1 });
    else {
      if (x0 < d.x0) d.x0 = x0;
      if (y0 < d.y0) d.y0 = y0;
      if (x1 > d.x1) d.x1 = x1;
      if (y1 > d.y1) d.y1 = y1;
    }
  }

  markAllDirty(layer?: TileLayer): void {
    if (layer) this.dirty.set(layer, { x0: 0, y0: 0, x1: this.w - 1, y1: this.h - 1 });
    else for (const l of LAYERS) this.dirty.set(l, { x0: 0, y0: 0, x1: this.w - 1, y1: this.h - 1 });
  }

  /** Returns and clears the dirty rectangle of a layer. */
  takeDirty(layer: TileLayer): DirtyRect | null {
    const d = this.dirty.get(layer) ?? null;
    if (d) this.dirty.set(layer, null);
    return d;
  }

  /** Counts land tiles (used by statistics and tests). */
  landCount(): number {
    let c = 0;
    for (let i = 0; i < this.n; i++) if (this.elevation[i] >= 0 && this.cover[i * 4 + 1] !== Biome.LAKE) c++;
    return c;
  }
}

/** Allocates empty buffers for a world of the given parameters. */
export function allocWorldBuffers(params: WorldParams): WorldBuffers {
  const w = params.width;
  const h = w >> 1;
  const n = w * h;
  const cc = CLIMATE_W * CLIMATE_H;
  return {
    params,
    elevation: new Float32Array(n),
    discharge: new Float32Array(n),
    climate: new Uint8Array(n * 4),
    cover: new Uint8Array(n * 4),
    landuse: new Uint8Array(n * 4),
    river: new Uint8Array(n * 2),
    deposit: new Uint8Array(n * 2),
    fertility: new Uint8Array(n),
    owner: new Uint16Array(n),
    seaTemp: new Float32Array(cc),
    seaAmp: new Float32Array(cc),
    precipC: new Float32Array(cc),
    seasonC: new Float32Array(cc),
    hazard: new Uint8Array(cc),
    volcanoes: [],
    urban: new Uint8Array(n * 4),
    roads: new Uint8Array(n * 4),
    tileFlags: new Uint8Array(n),
  };
}

/** Transferable buffers of a WorldBuffers (for postMessage). */
export function worldTransferables(b: WorldBuffers): ArrayBuffer[] {
  return [
    b.elevation.buffer,
    b.discharge.buffer,
    b.climate.buffer,
    b.cover.buffer,
    b.landuse.buffer,
    b.river.buffer,
    b.deposit.buffer,
    b.fertility.buffer,
    b.owner.buffer,
    b.seaTemp.buffer,
    b.seaAmp.buffer,
    b.precipC.buffer,
    b.seasonC.buffer,
    b.hazard.buffer,
    ...(b.urban ? [b.urban.buffer] : []),
    ...(b.roads ? [b.roads.buffer] : []),
    ...(b.tileFlags ? [b.tileFlags.buffer] : []),
  ] as ArrayBuffer[];
}
