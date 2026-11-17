import { clamp, mod } from '../core/math';
import { hashFloat } from '../core/rng';
import type { Camera } from '../render/Camera';
import { PixFlag, PixelBuffer } from '../render/PixelPass';
import { AgeClass, HAIR_COLORS, Outfit, SKIN_TONES, buildPixelAtlas, outfitFor, type Rect } from '../render/pixelart';
import { SPECIES } from '../sim/animals';
import { DAYS_PER_YEAR } from '../sim/Clock';
import { PFlag } from '../sim/People';
import type { RoadEdge } from '../sim/roads';
import { traffic } from '../sim/roads';
import type { Simulation } from '../sim/Simulation';
import { Landmark, type Settlement } from '../sim/Settlement';
import { Tech, eraOf } from '../sim/tech';
import { JOB_COUNT, Job, Sex } from '../sim/types';
import { District } from '../world/World';

/**
 * Everything that moves on the map, as pixel art: the people of towns walking their streets,
 * cars, lorries, buses and carts on the roads, trains on the railways, planes between airports,
 * ships between ports and fishing boats off the coast, and the animals of the world.
 *
 * All of it is a visual reading of the simulation (how many people live where, what they do,
 * how much traffic a road carries, which cities have airports and ports) computed only for the
 * part of the world the camera sees.
 */

type C3 = readonly [number, number, number];

const rgb = (r: number, g: number, b: number): C3 => [r / 255, g / 255, b / 255];

const SKIN = SKIN_TONES.map((c) => rgb(c[0], c[1], c[2]));
const HAIR = HAIR_COLORS.map((c) => rgb(c[0], c[1], c[2]));

const CAR_PAINT: C3[] = [rgb(200, 40, 36), rgb(236, 236, 232), rgb(30, 30, 34), rgb(46, 86, 160), rgb(150, 152, 156), rgb(230, 190, 50), rgb(60, 130, 70), rgb(120, 30, 40), rgb(90, 110, 130)];
const TEXTILE: C3[] = [rgb(160, 60, 50), rgb(70, 90, 150), rgb(80, 120, 70), rgb(200, 170, 80), rgb(120, 80, 140), rgb(220, 120, 60), rgb(60, 140, 160), rgb(230, 230, 220), rgb(40, 40, 46), rgb(190, 80, 120)];
const EARTH: C3[] = [rgb(130, 100, 70), rgb(160, 140, 100), rgb(110, 80, 60), rgb(150, 70, 50), rgb(100, 110, 70), rgb(180, 160, 120)];

/** Clothing colours for an outfit (primary, secondary). */
function outfitColors(outfit: number, h: number, h2: number): [C3, C3] {
  const pick = (list: C3[], v: number): C3 => list[Math.floor(v * list.length) % list.length];
  switch (outfit) {
    case Outfit.PRIMITIVE:
      return [pick(EARTH, h), pick(EARTH, h2)];
    case Outfit.TUNIC:
      return [pick(EARTH, h), rgb(90, 70, 52)];
    case Outfit.FARMER:
      return [pick([rgb(170, 60, 50), rgb(70, 100, 150), rgb(200, 190, 160)], h), rgb(60, 80, 120)];
    case Outfit.WORKER:
      return [rgb(70, 96, 140), rgb(50, 66, 100)];
    case Outfit.BUILDER:
      return [rgb(230, 120, 40), rgb(70, 80, 100)];
    case Outfit.DOCTOR:
      return [rgb(110, 170, 190), rgb(110, 170, 190)];
    case Outfit.SCIENTIST:
      return [pick(TEXTILE, h), rgb(60, 60, 70)];
    case Outfit.TEACHER:
      return [pick(TEXTILE, h), pick([rgb(60, 60, 80), rgb(120, 90, 70), rgb(40, 40, 46)], h2)];
    case Outfit.POLICE:
      return [rgb(40, 56, 100), rgb(30, 40, 70)];
    case Outfit.SOLDIER:
      return [rgb(96, 110, 70), rgb(84, 96, 62)];
    case Outfit.ARMOR:
      return [rgb(120, 40, 36), rgb(90, 70, 52)];
    case Outfit.SUIT:
      return [pick([rgb(36, 40, 56), rgb(60, 60, 64), rgb(28, 28, 30), rgb(80, 70, 60)], h), pick([rgb(36, 40, 56), rgb(50, 50, 54)], h2)];
    case Outfit.STUDENT:
    case Outfit.CASUAL:
      return [pick(TEXTILE, h), pick([rgb(60, 80, 130), rgb(40, 50, 80), rgb(110, 100, 90), rgb(30, 30, 34)], h2)];
    case Outfit.DRIVER:
      return [rgb(60, 60, 70), rgb(40, 40, 50)];
    case Outfit.MERCHANT:
      return [pick(TEXTILE, h), rgb(80, 70, 60)];
    case Outfit.ELDER:
      return [pick([rgb(120, 110, 100), rgb(90, 90, 110), rgb(140, 120, 100)], h), rgb(80, 76, 72)];
    case Outfit.NOBLE:
      return [pick([rgb(140, 30, 40), rgb(80, 40, 120), rgb(30, 60, 120)], h), rgb(60, 30, 40)];
    default:
      return [pick(TEXTILE, h), rgb(60, 70, 100)];
  }
}

/** What a villager is doing this frame (computed by the scene, drawn here). */
export interface Doing {
  /** Walking or running (legs move) rather than standing at work. */
  moving: boolean;
  run: boolean;
  /** Facing left. */
  flip: boolean;
  /** Sprite of the tool in hand ('' for none) and its angle (radians, already mirrored). */
  tool: string;
  swing: number;
  /** Something carried on the shoulder ('' or 'log'). */
  carry: string;
  swim: boolean;
  bubble: boolean;
  /** Wood chips flying (a tree being felled). */
  chips: boolean;
  /** Body scale (tall people). */
  scale: number;
}

const WHITE3: C3 = [1, 1, 1];

interface CityCache {
  stamp: number;
  tiles: number[];
}

interface Port {
  s: Settlement;
  x: number;
  y: number;
}

const BLOCK: Record<number, number> = {
  [District.OLD_TOWN]: 0.07, [District.RES_LOW]: 0.11, [District.RES_MID]: 0.09, [District.RES_HIGH]: 0.12, [District.COMMERCIAL]: 0.12,
  [District.CBD]: 0.13, [District.INDUSTRIAL]: 0.2, [District.PORT]: 0.18, [District.SLUM]: 0.05, [District.CIVIC]: 0.17, [District.DEGRADED]: 0.1,
};

export class Movers {
  readonly ground = new PixelBuffer();
  readonly upright = new PixelBuffer();
  readonly air = new PixelBuffer();
  /** Clickable people drawn this frame. */
  people: { uid: number; x: number; y: number }[] = [];
  /** Clickable animals drawn this frame. */
  animalsDrawn: { uid: number; x: number; y: number }[] = [];

  private atlas = buildPixelAtlas();
  private cities = new Map<number, CityCache>();
  private edgeBox = new WeakMap<RoadEdge, [number, number, number, number]>();
  private hubsStamp = -1;
  private airports: Settlement[] = [];
  private ports: Port[] = [];
  private seaPaths = new Map<string, number[] | null>();
  private seaGrid: Uint8Array | null = null;
  private seaW = 0;
  private seaH = 0;
  private uprightList: { y: number; draw: () => void }[] = [];

  constructor(private sim: Simulation) {}

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    this.cities.clear();
    this.edgeBox = new WeakMap();
    this.hubsStamp = -1;
    this.seaPaths.clear();
    this.seaGrid = null;
  }

  private rect(name: string): Rect {
    return this.atlas.rects.get(name) as Rect;
  }

  /** Whether a point is on dry ground as drawn (elevation interpolated like the terrain shader). */
  onLand(x: number, y: number): boolean {
    return this.sim.world.landAt(x, y);
  }

  /** 0 dry land, 1 water a person can swim in (wide rivers, shores, shallows), 2 deep water. */
  waterAt(x: number, y: number): number {
    const world = this.sim.world;
    const h = world.heightAt(x, y);
    if (h >= 1.5) {
      const i = clamp(Math.round(y - 0.5), 0, world.h - 1) * world.w + mod(Math.round(x - 0.5), world.w);
      return world.river[i * 2 + 1] < 110 ? 0 : 1;
    }
    return h > -35 ? 1 : 2;
  }

  /** A prop standing on the ground (wood piles, stumps, scaffolds). */
  pushProp(x: number, y: number, size: number, name: string, alpha = 1): void {
    const r = this.rect(name);
    if (!r) return;
    this.uprightList.push({ y, draw: () => this.upright.push(x, y, size, 0, r, null, PixFlag.UPRIGHT, alpha, WHITE3, WHITE3, WHITE3, WHITE3) });
  }

  /** Screen-readable sprite height in tiles (people and animals). */
  private figure(zoom: number): number {
    return clamp(26 / zoom, 0.028, 0.075);
  }

  build(cam: Camera, animTime: number, zoom: number, night: number): void {
    this.ground.clear();
    this.upright.clear();
    this.air.clear();
    this.people = [];
    this.animalsDrawn = [];
    this.uprightList = [];
    const sim = this.sim;
    if (sim.day - this.hubsStamp > 30 || this.hubsStamp < 0) this.refreshHubs();
    if (zoom >= 3) this.planes(cam, animTime, zoom);
    if (zoom >= 2.5) this.ships(cam, animTime, zoom);
    if (zoom >= 30) this.roadTraffic(cam, animTime, zoom);
    if (zoom >= 45) {
      this.cityLife(cam, animTime, zoom, night);
      this.animals(cam, animTime, zoom);
    }
  }

  /** Emits the queued people and animals back to front (after villagers have been added). */
  finish(): void {
    this.uprightList.sort((a, b) => a.y - b.y);
    for (const u of this.uprightList) u.draw();
    this.uprightList = [];
  }

  // ───────────────────────────── hubs ─────────────────────────────

  private refreshHubs(): void {
    const sim = this.sim;
    this.hubsStamp = sim.day;
    this.airports = [];
    this.ports = [];
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      if (s.landmarks[Landmark.AIRPORT] > 0) this.airports.push(s);
      if (s.landmarks[Landmark.PORT] > 0 || (s.catchment?.coastal && s.tech[Tech.SAILING] && s.population() > 3000)) {
        const w = this.waterNear(s);
        if (w) this.ports.push({ s, x: w[0], y: w[1] });
      }
    }
    this.airports.sort((a, b) => b.population() - a.population());
    this.airports = this.airports.slice(0, 40);
    this.ports.sort((a, b) => b.s.population() - a.s.population());
    this.ports = this.ports.slice(0, 40);
  }

  private waterNear(s: Settlement): [number, number] | null {
    const world = this.sim.world;
    for (let r = 1; r <= 8; r++) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = Math.round(s.x + Math.cos(a) * r);
        const y = Math.round(s.y + Math.sin(a) * r);
        if (y < 1 || y >= world.h - 1) continue;
        if (world.elevation[y * world.w + mod(x, world.w)] < -5) return [x + 0.5, y + 0.5];
      }
    }
    return null;
  }

  // ───────────────────────────── air ─────────────────────────────

  private planes(cam: Camera, t: number, zoom: number): void {
    const ap = this.airports;
    if (ap.length < 2) return;
    const world = this.sim.world;
    const jet = this.rect('jet');
    const prop = this.rect('prop');
    const size = clamp(30 / zoom, 0.12, 3);
    for (let a = 0; a < ap.length; a++) {
      for (let b = a + 1; b < ap.length; b++) {
        const A = ap[a];
        const B = ap[b];
        const key = A.id * 977 + B.id;
        // Busier routes between big, rich cities; not every pair is connected.
        const demand = Math.sqrt(A.population() * B.population()) / 1e6 * (0.3 + A.econ.wealth + B.econ.wealth);
        if (hashFloat(key, 1, 3) > Math.min(0.6, demand * 0.3 + 0.05)) continue;
        let dx = B.x - A.x;
        if (dx > world.w / 2) dx -= world.w;
        else if (dx < -world.w / 2) dx += world.w;
        const dy = B.y - A.y;
        const len = Math.hypot(dx, dy);
        if (len < 20) continue;
        const flights = Math.min(2, 1 + Math.floor(demand / 2));
        const modern = A.tech[Tech.COMPUTERS] === 1 || A.tech[Tech.AVIATION] === 1 && A.tech[Tech.ELECTRICITY] === 1;
        const speed = modern ? 6 : 3; // tiles per real second
        for (let f = 0; f < flights; f++) {
          const period = len / speed + 10;
          const ph = mod(t / period + hashFloat(key, f, 5), 1);
          const back = hashFloat(key, f, 9) < 0.5;
          const u = back ? 1 - ph : ph;
          const x = A.x + dx * u;
          const y = A.y + dy * u;
          if (!cam.isVisible(x, y, size * 2)) continue;
          // Climb, cruise, descend: the shadow drifts away with altitude.
          const alt = Math.min(1, Math.min(u, 1 - u) * len / 6);
          const ang = Math.atan2(back ? -dy : dy, back ? -dx : dx);
          const r = modern ? jet : prop;
          const paint = hashFloat(key, f, 11) < 0.5 ? rgb(236, 236, 236) : rgb(220, 226, 236);
          const stripe = CAR_PAINT[Math.floor(hashFloat(key, 2, 13) * CAR_PAINT.length)];
          const sz = size * (0.6 + 0.4 * alt);
          this.ground.push(x + alt * 0.6 * sz, y + alt * 0.9 * sz, sz, ang, r, null, PixFlag.SILHOUETTE, 0.16 * alt + 0.12, [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
          this.air.push(x, y, sz, ang, r, null, PixFlag.LIGHTS, 1, paint, stripe, paint, paint);
        }
      }
    }
  }

  // ───────────────────────────── sea ─────────────────────────────

  private buildSeaGrid(): void {
    const world = this.sim.world;
    const S = 4;
    this.seaW = Math.ceil(world.w / S);
    this.seaH = Math.ceil(world.h / S);
    const g = new Uint8Array(this.seaW * this.seaH);
    for (let y = 0; y < this.seaH; y++) {
      for (let x = 0; x < this.seaW; x++) {
        const i = Math.min(world.h - 1, y * S + 2) * world.w + Math.min(world.w - 1, x * S + 2);
        g[y * this.seaW + x] = world.elevation[i] < -3 ? 1 : 0;
      }
    }
    this.seaGrid = g;
  }

  /** Coarse sea route between two ports (breadth-first search on a 4-tile grid). */
  private seaPath(a: Port, b: Port): number[] | null {
    const key = `${a.s.id}-${b.s.id}`;
    if (this.seaPaths.has(key)) return this.seaPaths.get(key) ?? null;
    if (!this.seaGrid) this.buildSeaGrid();
    const g = this.seaGrid as Uint8Array;
    const W = this.seaW;
    const H = this.seaH;
    const cell = (x: number, y: number): number => clamp(Math.floor(y / 4), 0, H - 1) * W + mod(Math.floor(x / 4), W);
    const start = cell(a.x, a.y);
    const goal = cell(b.x, b.y);
    const prev = new Int32Array(W * H).fill(-1);
    const q = [start];
    prev[start] = start;
    let found = false;
    for (let k = 0; k < q.length && k < 60000; k++) {
      const c = q[k];
      if (c === goal) {
        found = true;
        break;
      }
      const cx = c % W;
      const cy = (c / W) | 0;
      for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const ny = cy + ddy;
        if (ny < 0 || ny >= H) continue;
        const n = ny * W + mod(cx + ddx, W);
        if (prev[n] >= 0 || (!g[n] && n !== goal)) continue;
        prev[n] = c;
        q.push(n);
      }
    }
    let path: number[] | null = null;
    if (found) {
      path = [];
      let c = goal;
      let guard = 0;
      while (c !== start && guard++ < 5000) {
        path.push(c);
        c = prev[c];
      }
      path.push(start);
      path.reverse();
      if (path.length < 4 || path.length > 400) path = null;
    }
    this.seaPaths.set(key, path);
    return path;
  }

  private ships(cam: Camera, t: number, zoom: number): void {
    const sim = this.sim;
    const world = sim.world;
    const ports = this.ports;
    const size = clamp(22 / zoom, 0.08, 1.6);
    // Long-distance shipping between ports.
    let routes = 0;
    for (let a = 0; a < ports.length && routes < 50; a++) {
      for (let b = a + 1; b < ports.length && routes < 50; b++) {
        const A = ports[a];
        const B = ports[b];
        if (world.dist(A.x, A.y, B.x, B.y) > 420) continue;
        const key = A.s.id * 991 + B.s.id;
        if (hashFloat(key, 3, 1) > 0.55) continue;
        const path = this.seaPath(A, B);
        if (!path) continue;
        routes++;
        const era = eraOf(A.s.tech);
        const kind = era >= 9 ? (hashFloat(key, 4, 1) < 0.75 ? 'cargo' : 'ferry') : 'sailboat';
        const r = this.rect(kind);
        const n = path.length;
        const speed = era >= 9 ? 1.2 : 0.6; // cells per second
        for (let k = 0; k < 2; k++) {
          const ph = mod(t * speed / n + hashFloat(key, k, 7), 1);
          const back = k === 1;
          const u = (back ? 1 - ph : ph) * (n - 1);
          const i0 = Math.floor(u);
          const i1 = Math.min(n - 1, i0 + 1);
          const fx = u - i0;
          const W = this.seaW;
          const p0x = (path[i0] % W) * 4 + 2;
          const p0y = Math.floor(path[i0] / W) * 4 + 2;
          let p1x = (path[i1] % W) * 4 + 2;
          const p1y = Math.floor(path[i1] / W) * 4 + 2;
          if (p1x - p0x > world.w / 2) p1x -= world.w;
          else if (p0x - p1x > world.w / 2) p1x += world.w;
          const x = p0x + (p1x - p0x) * fx;
          const y = p0y + (p1y - p0y) * fx;
          if (!cam.isVisible(x, y, 2)) continue;
          const ang = Math.atan2((p1y - p0y) * (back ? -1 : 1), (p1x - p0x) * (back ? -1 : 1));
          const hull = CAR_PAINT[Math.floor(hashFloat(key, k, 17) * CAR_PAINT.length)];
          this.ground.push(x, y, size * (kind === 'sailboat' ? 0.6 : 1), ang, r, null, PixFlag.LIGHTS, 1, hull, hull, hull, hull);
        }
      }
    }
    // Fishing boats and canoes off coastal towns and villages.
    if (zoom < 8) return;
    const bsz = clamp(14 / zoom, 0.04, 0.4);
    for (const s of sim.settlements) {
      if (!s || !s.alive || !s.catchment || (!s.catchment.coastal && s.catchment.river < 120)) continue;
      if (!s.tech[Tech.RAFTS] && !s.tech[Tech.FISHING]) continue;
      if (!cam.isVisible(s.x, s.y, 6)) continue;
      const fishers = Math.min(8, 1 + Math.floor((s.plan[Job.FISHER] * s.population()) / 40));
      const kind = s.tech[Tech.INDUSTRY] ? 'fishing' : s.tech[Tech.SAILING] ? 'sailboat' : 'canoe';
      const r = this.rect(kind);
      for (let k = 0; k < fishers; k++) {
        const a0 = hashFloat(s.id, k, 21) * Math.PI * 2;
        const rr = 1.5 + hashFloat(s.id, k, 22) * 3.5;
        const a = a0 + t * 0.05 * (k % 2 === 0 ? 1 : -1);
        const x = s.x + Math.cos(a) * rr;
        const y = s.y + Math.sin(a) * rr;
        const yi = Math.round(y);
        if (yi < 0 || yi >= world.h) continue;
        const ti = yi * world.w + mod(Math.round(x), world.w);
        if (!world.isWater(ti)) continue;
        this.ground.push(x, y, bsz, a + (k % 2 === 0 ? Math.PI / 2 : -Math.PI / 2), r, null, 0, 1, rgb(220, 220, 214), rgb(160, 60, 40), HAIR[1], SKIN[3]);
      }
    }
  }

  // ───────────────────────────── roads ─────────────────────────────

  private edgeBounds(e: RoadEdge): [number, number, number, number] {
    let b = this.edgeBox.get(e);
    if (b) return b;
    const w = this.sim.world.w;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of e.path) {
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    b = [x0, y0, x1, y1];
    this.edgeBox.set(e, b);
    return b;
  }

  private roadTraffic(cam: Camera, t: number, zoom: number): void {
    const sim = this.sim;
    const world = sim.world;

    const vsize = clamp(9 / zoom, 0.014, 0.2);
    const halfW = cam.halfW();
    const halfH = cam.halfH();
    for (const e of sim.roadEdges) {
      const [x0, y0, x1, y1] = this.edgeBounds(e);
      // Rough visibility test (ignores the seam: edges near it simply show a little less).
      if (y1 < cam.y - halfH - 1 || y0 > cam.y + halfH + 1) continue;
      if (x1 - x0 < world.w / 2 && (x1 < cam.x - halfW - 1 || x0 > cam.x + halfW + 1)) continue;
      const a = sim.settlements[e.a];
      if (!a) continue;
      const era = eraOf(a.tech);
      const n = e.path.length;
      if (n < 2) continue;
      const point = (u: number): [number, number, number] => {
        const f = clamp(u, 0, 0.9999) * (n - 1);
        const i0 = Math.floor(f);
        const k = f - i0;
        const pa = e.path[i0];
        const pb = e.path[i0 + 1];
        const ax = (pa % world.w) + 0.5;
        const ay = Math.floor(pa / world.w) + 0.5;
        let bx = (pb % world.w) + 0.5;
        const by = Math.floor(pb / world.w) + 0.5;
        if (bx - ax > 1.5) bx -= world.w;
        else if (ax - bx > 1.5) bx += world.w;
        return [ax + (bx - ax) * k, ay + (by - ay) * k, Math.atan2(by - ay, bx - ax)];
      };
      // ── road vehicles ──
      if (e.cls > 0) {
        const per10 = traffic(sim, e);
        const count = Math.min(24, Math.round((per10 * n) / 18));
        const motor = a.tech[Tech.COMBUSTION] === 1;
        for (let k = 0; k < count; k++) {
          const h = hashFloat(e.id, k, 31);
          const back = k % 2 === 1;
          const speed = motor ? (e.cls >= 4 ? 1.4 : 0.9) : 0.25; // tiles per second
          const u0 = mod(h + (t * speed) / n, 1);
          const [x, y, ang0] = point(back ? 1 - u0 : u0);
          if (!cam.isVisible(x, y, 0.5)) continue;
          const ang = back ? ang0 + Math.PI : ang0;
          // Keep to the right-hand lane.
          const off = 0.008 * (e.cls >= 4 ? 1.6 : 1);
          const ox = Math.cos(ang + Math.PI / 2) * off;
          const oy = Math.sin(ang + Math.PI / 2) * off;
          let kind = 'cart';
          if (motor) {
            const r = hashFloat(e.id, k, 33);
            kind = r < 0.58 ? 'car' : r < 0.83 ? 'truck' : r < 0.94 ? 'bus' : 'moto';
          } else if (era < 3) continue;
          const paint = CAR_PAINT[Math.floor(hashFloat(e.id, k, 35) * CAR_PAINT.length)];
          const cargo = kind === 'truck' ? CAR_PAINT[Math.floor(hashFloat(e.id, k, 37) * CAR_PAINT.length)] : paint;
          const horse = rgb(120, 80, 50);
          const sz = vsize * (kind === 'bus' || kind === 'truck' ? 1.25 : kind === 'moto' ? 0.7 : 1);
          this.ground.push(x + ox, y + oy, sz, ang, this.rect(kind), null, PixFlag.LIGHTS, 1, kind === 'cart' ? horse : paint, cargo, paint, paint);
        }
      }
      // ── trains ──
      if (e.rail > 0) {
        const hsr = e.rail >= 2;
        const steam = !a.tech[Tech.ELECTRICITY] && !a.tech[Tech.COMBUSTION];
        const trains = hsr ? 2 : 1;
        for (let k = 0; k < trains; k++) {
          const speed = hsr ? 2.6 : 1.1;
          const back = k === 1;
          const u0 = mod(hashFloat(e.id, k, 41) + (t * speed) / n, 1);
          const cars = hsr ? 6 : 5;
          const spacing = (vsize * 1.05) / Math.max(1, n);
          for (let c = 0; c < cars; c++) {
            const uu = back ? 1 - u0 + c * spacing : u0 - c * spacing;
            if (uu < 0 || uu > 1) continue;
            const [x, y, ang0] = point(uu);
            if (!cam.isVisible(x, y, 0.5)) continue;
            const ang = back ? ang0 + Math.PI : ang0;
            const off = e.cls > 0 ? 0.04 : 0;
            const ox = Math.cos(ang0 + Math.PI / 2) * off;
            const oy = Math.sin(ang0 + Math.PI / 2) * off;
            const name = hsr ? (c === 0 ? 'hsr_head' : 'hsr_car') : c === 0 ? (steam ? 'loco_steam' : 'loco') : 'wagon';
            const body = steam ? rgb(40, 40, 44) : hsr ? rgb(200, 40, 40) : rgb(30, 90, 160);
            const wagon = CAR_PAINT[(e.id + c) % CAR_PAINT.length];
            this.ground.push(x + ox, y + oy, vsize, ang, this.rect(name), null, PixFlag.LIGHTS, 1, body, wagon, body, body);
          }
        }
      }
    }
  }

  // ───────────────────────────── towns ─────────────────────────────

  private cityTiles(s: Settlement): number[] {
    const c = this.cities.get(s.id);
    if (c && c.stamp === s.urbanDay) return c.tiles;
    const world = this.sim.world;
    const tiles: number[] = [];
    const r = Math.ceil(Math.sqrt(s.urbanTiles) + 3);
    const cx = Math.round(s.x);
    const cy = Math.round(s.y);
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= world.h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const i = y * world.w + mod(cx + dx, world.w);
        const d = world.urban[i * 4];
        if (world.owner[i] === s.id && d !== District.NONE && d !== District.AIRPORT && d !== District.PORT) tiles.push(i);
      }
    }
    this.cities.set(s.id, { stamp: s.urbanDay, tiles });
    return tiles;
  }

  /** Whether a town is burning or was just hit by a disaster (its people run in the streets). */
  private cityInDanger(s: Settlement): boolean {
    const sim = this.sim;
    const ev = sim.events.list;
    for (let k = ev.length - 1; k >= 0 && k >= ev.length - 80; k--) {
      const e = ev[k];
      if (sim.day - e.day > 20) break;
      if (e.kind === 'disaster' && sim.world.dist(s.x, s.y, e.x, e.y) < Math.sqrt(s.urbanTiles) + 4) return true;
    }
    if (sim.fires.size === 0) return false;
    const world = sim.world;
    const r = Math.ceil(Math.sqrt(s.urbanTiles)) + 1;
    const cx = Math.round(s.x - 0.5);
    const cy = Math.round(s.y - 0.5);
    for (let dy = -r; dy <= r; dy += 1) {
      const y = cy + dy;
      if (y < 0 || y >= world.h) continue;
      for (let dx = -r; dx <= r; dx += 1) if (sim.fires.has(y * world.w + mod(cx + dx, world.w))) return true;
    }
    return false;
  }

  /** A point on a street of a city tile (pedestrians and cars walk the street grid). */
  private streetPoint(tile: number, h1: number, h2: number, along: number, horizontal: boolean): [number, number] {
    const world = this.sim.world;
    const tx = tile % world.w;
    const ty = (tile / world.w) | 0;
    const d = world.urban[tile * 4];
    const B = BLOCK[d] ?? 0.12;
    const sw = d === District.SLUM ? 0.1 : d === District.OLD_TOWN ? 0.14 : 0.17;
    const lines = Math.max(1, Math.floor(1 / B));
    const line = Math.floor(h1 * lines);
    const base = (horizontal ? ty : tx) / B;
    const k = Math.ceil(base) + line;
    const pos = (k + sw * 0.5) * B;
    const a = mod(along + h2, 1);
    return horizontal ? [tx + a, Math.min(ty + 0.999, pos)] : [Math.min(tx + 0.999, pos), ty + a];
  }

  private cityLife(cam: Camera, t: number, zoom: number, night: number): void {
    const sim = this.sim;
    const p = sim.people;
    const day = sim.day;
    const fig = this.figure(zoom);
    const vsize = clamp(9 / zoom, 0.014, 0.2);
    for (const s of sim.settlements) {
      if (!s || !s.alive || s.nomadic || s.urbanTiles === 0) continue;
      if (!cam.isVisible(s.x, s.y, Math.sqrt(s.urbanTiles) + 3)) continue;
      const tiles = this.cityTiles(s);
      if (tiles.length === 0) continue;
      const era = eraOf(s.tech);
      const style = s.culture * 13 + s.id;
      const lat = Math.abs(90 - ((s.y + 0.5) / sim.world.h) * 180);
      const baseSkin = clamp(Math.round(6.2 - lat / 11), 0, 7);
      // A fire or a disaster in town: everybody is out and running.
      const panic = this.cityInDanger(s);
      const sleeping = panic ? 1 : night > 0.65 ? 0.25 : 1;
      const rush = panic ? 4 : 1;
      // ── the people we follow, on the streets near their homes ──
      for (const i of s.members) {
        const uid = p.uid[i];
        const tile = tiles[Math.floor(hashFloat(uid, 1, 51) * tiles.length)];
        const horizontal = hashFloat(uid, 2, 51) < 0.5;
        const speed = 0.012 * (0.7 + 0.6 * hashFloat(uid, 3, 51)) * rush;
        const dir = hashFloat(uid, 4, 51) < 0.5 ? -1 : 1;
        const [x, y] = this.streetPoint(tile, hashFloat(uid, 5, 51), hashFloat(uid, 6, 51), t * speed * dir, horizontal);
        if (!cam.isVisible(x, y, 0.2) || !this.onLand(x, y)) continue;
        if (sleeping < 1 && hashFloat(uid, 7, 51) > sleeping) continue;
        const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
        this.pushHuman(x, y, fig, t * rush, uid, age, p.sex[i] === Sex.FEMALE, p.job[i], era, (p.flags[i] & PFlag.RULER) !== 0, p.look[i * 4], p.look[i * 4 + 1], p.look[i * 4 + 2], dir < 0 && horizontal);
        this.people.push({ uid, x, y });
      }
      // ── the crowd: anonymous passers-by in proportion to the town's size and its trades ──
      const crowd = Math.min(260, Math.round(Math.sqrt(s.population()) * 0.6 * sleeping));
      const mix = s.econ.jobMix;
      let mixSum = 0;
      for (let j = 0; j < JOB_COUNT; j++) mixSum += mix[j];
      for (let k = 0; k < crowd; k++) {
        const h = style * 7919 + k;
        const tile = tiles[Math.floor(hashFloat(h, 1, 61) * tiles.length)];
        const horizontal = hashFloat(h, 2, 61) < 0.5;
        const speed = 0.012 * (0.7 + 0.6 * hashFloat(h, 3, 61)) * rush;
        const dir = hashFloat(h, 4, 61) < 0.5 ? -1 : 1;
        const [x, y] = this.streetPoint(tile, hashFloat(h, 5, 61), hashFloat(h, 6, 61), t * speed * dir, horizontal);
        if (!cam.isVisible(x, y, 0.2) || !this.onLand(x, y)) continue;
        const ageR = hashFloat(h, 7, 61);
        const age = ageR < 0.2 ? 6 + ageR * 40 : ageR < 0.85 ? 18 + (ageR - 0.2) * 70 : 64 + (ageR - 0.85) * 120;
        let job: number = Job.NONE;
        if (mixSum > 0 && age >= 18 && age < 65) {
          let r = hashFloat(h, 8, 61) * mixSum;
          for (let j = 0; j < JOB_COUNT; j++) {
            r -= mix[j];
            if (r <= 0) {
              job = j;
              break;
            }
          }
        } else if (age < 18) job = Job.STUDENT;
        else if (age >= 65) job = Job.RETIRED;
        const female = hashFloat(h, 9, 61) < 0.5;
        const skin = clamp(baseSkin + Math.round((hashFloat(h, 10, 61) - 0.5) * 3), 0, 7);
        const hair = skin >= 4 ? (hashFloat(h, 11, 61) < 0.8 ? 0 : 1) : Math.floor(hashFloat(h, 11, 61) * 6);
        const hairStyle = female ? 4 + Math.floor(hashFloat(h, 12, 61) * 4) : Math.floor(hashFloat(h, 12, 61) * 4);
        this.pushHuman(x, y, fig, t * rush, h, age, female, job, era, false, skin, hair, hairStyle, dir < 0 && horizontal);
      }
      // ── cars in the streets of motorised towns ──
      if (s.tech[Tech.COMBUSTION]) {
        const cars = Math.min(160, Math.round(tiles.length * (0.6 + 2 * s.econ.wealth)));
        for (let k = 0; k < cars; k++) {
          const h = style * 104729 + k;
          const tile = tiles[Math.floor(hashFloat(h, 1, 71) * tiles.length)];
          const horizontal = hashFloat(h, 2, 71) < 0.5;
          const speed = 0.08 * (0.6 + 0.8 * hashFloat(h, 3, 71));
          const dir = hashFloat(h, 4, 71) < 0.5 ? -1 : 1;
          const [x, y] = this.streetPoint(tile, hashFloat(h, 5, 71), hashFloat(h, 6, 71), t * speed * dir, horizontal);
          if (!cam.isVisible(x, y, 0.2) || !this.onLand(x, y)) continue;
          const ang = horizontal ? (dir > 0 ? 0 : Math.PI) : dir > 0 ? Math.PI / 2 : -Math.PI / 2;
          const r = hashFloat(h, 7, 71);
          const kind = r < 0.78 ? 'car' : r < 0.88 ? 'bus' : r < 0.95 ? 'truck' : 'moto';
          const paint = kind === 'bus' ? CAR_PAINT[Math.floor(hashFloat(style, 1, 73) * CAR_PAINT.length)] : CAR_PAINT[Math.floor(hashFloat(h, 8, 71) * CAR_PAINT.length)];
          const off = 0.006;
          const ox = Math.cos(ang + Math.PI / 2) * off;
          const oy = Math.sin(ang + Math.PI / 2) * off;
          this.ground.push(x + ox, y + oy, vsize * (kind === 'bus' ? 1.2 : kind === 'moto' ? 0.7 : 1), ang, this.rect(kind), null, PixFlag.LIGHTS, 1, paint, paint, paint, paint);
        }
      }
    }
  }

  /** Queues one person (body, hair and a shadow). */
  pushHuman(x: number, y: number, fig: number, t: number, seed: number, age: number, female: boolean, job: number, era: number, ruler: boolean, skin: number, hair: number, hairStyle: number, flip: boolean): void {
    const ageClass = age < 13 ? AgeClass.CHILD : age >= 64 ? AgeClass.ELDER : female ? AgeClass.WOMAN : AgeClass.MAN;
    const outfit = age < 6 ? (era <= 2 ? Outfit.PRIMITIVE : era >= 10 ? Outfit.CASUAL : Outfit.TUNIC) : outfitFor(job, era, ruler, female);
    const frame = Math.floor(t * 4 + seed * 0.37) % 3;
    const body = this.rect(`body:${ageClass}:${outfit}:${frame}`);
    const hs = ageClass === AgeClass.ELDER && !female && hashFloat(seed, 3, 81) < 0.4 ? 2 : hairStyle;
    const hairRect = this.rect(`hair:${ageClass === AgeClass.CHILD ? 0 : 1}:${hs & 7}`);
    const [c1, c2] = outfitColors(outfit, hashFloat(seed, 1, 81), hashFloat(seed, 2, 81));
    const hc = age >= 72 ? HAIR[7] : age >= 58 ? HAIR[6] : HAIR[hair & 7];
    const sk = SKIN[skin & 7];
    const size = ageClass === AgeClass.CHILD ? fig * 0.8 : fig;
    this.uprightList.push({
      y,
      draw: () => {
        this.upright.shadow(x, y, size * 0.45, size * 0.14, 1);
        this.upright.push(x, y, size, 0, body, hairRect, PixFlag.UPRIGHT | (flip ? PixFlag.FLIP : 0), 1, c1, c2, hc, sk);
      },
    });
  }

  /** Village people (positions and activities computed by the scene). */
  pushVillager(x: number, y: number, fig: number, t: number, i: number, era: number, d?: Doing): void {
    const p = this.sim.people;
    const age = (this.sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
    const uid = p.uid[i];
    if (!d) {
      if (!this.onLand(x, y)) return;
      this.pushHuman(x, y, fig, t, uid, age, p.sex[i] === Sex.FEMALE, p.job[i], era, (p.flags[i] & PFlag.RULER) !== 0, p.look[i * 4], p.look[i * 4 + 1], p.look[i * 4 + 2], (uid & 1) === 1);
      return;
    }
    const female = p.sex[i] === Sex.FEMALE;
    const size = fig * d.scale * (age < 13 ? 0.8 : 1);
    const skin = SKIN[p.look[i * 4] & 7];
    const hc = age >= 72 ? HAIR[7] : age >= 58 ? HAIR[6] : HAIR[p.look[i * 4 + 1] & 7];
    if (d.swim) {
      // Only the head and the arms show above the water.
      const r = this.rect(`swim:${Math.floor(t * 3 + uid * 0.37) % 2}`);
      this.uprightList.push({ y, draw: () => this.upright.push(x, y + size * 0.12, size, 0, r, null, PixFlag.UPRIGHT | (d.flip ? PixFlag.FLIP : 0), 1, WHITE3, WHITE3, hc, skin) });
      return;
    }
    const ageClass = age < 13 ? AgeClass.CHILD : age >= 64 ? AgeClass.ELDER : female ? AgeClass.WOMAN : AgeClass.MAN;
    const job = p.job[i];
    const outfit = age < 6 ? (era <= 2 ? Outfit.PRIMITIVE : era >= 10 ? Outfit.CASUAL : Outfit.TUNIC) : outfitFor(job, era, (p.flags[i] & PFlag.RULER) !== 0, female);
    // Legs move only while walking — quickly when running.
    const frame = d.moving ? Math.floor(t * (d.run ? 11 : 4) + uid * 0.37) % 3 : 0;
    const body = this.rect(`body:${ageClass}:${outfit}:${frame}`);
    const hs = p.look[i * 4 + 2];
    const hairRect = this.rect(`hair:${ageClass === AgeClass.CHILD ? 0 : 1}:${(ageClass === AgeClass.ELDER && !female && hashFloat(uid, 3, 81) < 0.4 ? 2 : hs) & 7}`);
    const [c1, c2] = outfitColors(outfit, hashFloat(uid, 1, 81), hashFloat(uid, 2, 81));
    const side = d.flip ? -1 : 1;
    const flags = PixFlag.UPRIGHT | (d.flip ? PixFlag.FLIP : 0);
    const tool = d.tool ? this.rect(d.tool) : null;
    const carry = d.carry ? this.rect(d.carry) : null;
    const chips = d.chips ? this.rect(`chips:${Math.floor(t * 6) % 2}`) : null;
    const bubble = d.bubble ? this.rect('bubble') : null;
    this.uprightList.push({
      y,
      draw: () => {
        const up = this.upright;
        up.shadow(x, y, size * 0.45, size * 0.14, 1);
        up.push(x, y, size, 0, body, hairRect, flags, 1, c1, c2, hc, skin);
        if (tool) {
          const small = d.tool === 'tool:basket';
          up.push(x + side * size * (small ? 0.24 : 0.19), y - size * (small ? 0.1 : 0.3), size * (small ? 0.55 : 0.85), d.swing, tool, null, flags, 1, WHITE3, WHITE3, WHITE3, WHITE3);
        }
        if (carry) up.push(x, y - size * 0.56, size * 0.72, 0, carry, null, flags, 1, WHITE3, WHITE3, WHITE3, WHITE3);
        if (chips) up.push(x + side * size * 0.55, y - size * 0.12, size * 0.6, 0, chips, null, flags, 1, WHITE3, WHITE3, WHITE3, WHITE3);
        if (bubble) up.push(x + side * size * 0.3, y - size * 0.92, size * 0.6, 0, bubble, null, flags, 0.95, WHITE3, WHITE3, WHITE3, WHITE3);
      },
    });
  }

  // ───────────────────────────── animals ─────────────────────────────

  private animals(cam: Camera, t: number, zoom: number): void {
    const a = this.sim.animals;
    const fig = this.figure(zoom);
    for (let i = 0; i < a.hi; i++) {
      if (!a.alive[i]) continue;
      const sp = SPECIES[a.species[i]];
      const uid = a.uid[i];
      // Grazing and wandering between the simulation's moves.
      const wx = Math.sin(t * 0.21 + uid * 1.7) * 0.05;
      const wy = Math.cos(t * 0.17 + uid * 2.3) * 0.035;
      const x = a.x[i] + wx;
      const y = a.y[i] + wy;
      if (!cam.isVisible(x, y, 0.3) || !this.onLand(x, y)) continue;
      const moving = Math.cos(t * 0.21 + uid * 1.7) > 0.3;
      const frame = moving ? 1 : 0;
      const r = this.rect(`animal:${sp.id}:${frame}`);
      const coat = sp.coats[a.coat[i] % sp.coats.length];
      const c1 = rgb(coat[0], coat[1], coat[2]);
      const c2 = rgb(coat[0] * 0.6 + 40, coat[1] * 0.6 + 36, coat[2] * 0.6 + 30);
      const scale = clamp(sp.size / 0.05, 0.45, 1.6) * fig;
      const flip = Math.sin(t * 0.21 + uid * 1.7) < 0;
      this.animalsDrawn.push({ uid, x, y });
      this.uprightList.push({
        y,
        draw: () => {
          this.upright.shadow(x, y, scale * 0.6, scale * 0.14, 1);
          this.upright.push(x, y, scale, 0, r, null, PixFlag.UPRIGHT | (flip ? PixFlag.FLIP : 0), 1, c1, c2, c1, c1);
        },
      });
    }
  }
}
