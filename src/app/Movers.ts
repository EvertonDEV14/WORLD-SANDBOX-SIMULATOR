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
import { hasMiningCenter } from '../sim/mining';
import { MATERIAL_COLORS, Weapon, weaponOf } from '../sim/equipment';
import { ArmyMode, armyMembers } from '../sim/armies';
import { shipPosition } from '../sim/expeditions';
import { PK, PS } from '../sim/energy';
import type { Company, Plant } from '../sim/companies';
import { PlantKind } from '../sim/business';
import { stadiumsIn } from '../sim/football';
import { Act, INDOORS, agentAt } from '../sim/living';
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
export function outfitColors(outfit: number, h: number, h2: number): [C3, C3] {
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
  /** Colour of the metal of the tool or weapon (its material), helmet and shield (null: none). */
  tint?: C3;
  helmet?: C3 | null;
  shield?: C3 | null;
  /** Clothing colours replacing the outfit's (soldiers in their country's uniform). */
  uniform?: [C3, C3];
}

/** Colour of an equipment material (equipment.ts tiers). */
export function materialTint(tier: number): C3 {
  const c = MATERIAL_COLORS[Math.max(0, Math.min(MATERIAL_COLORS.length - 1, tier))];
  return rgb(c[0], c[1], c[2]);
}

const WHITE3: C3 = [1, 1, 1];

interface CityCache {
  stamp: number;
  tiles: number[];
  /** Built-up tiles by use: where people live, work, shop, study or rest. */
  homes: number[];
  work: number[];
  shops: number[];
  civic: number[];
  parks: number[];
  /** Port tiles (cranes and containers). */
  ports: number[];
}

/** Notable buildings of towns drawn on the map: [landmark, sprite (by era), most shown, where]. */
/** Sectors whose headquarters are office buildings downtown (the others are plants). */
const OFFICE_SECTORS = new Set([5, 8, 9, 10, 11]);
/** Art of each kind of facility (see PlantKind). */
const PLANT_ART = ['lm:factory', 'co:office', 'mine:shaft', 'co:refinery', 'co:lab', 'lm:distribution'];

const LANDMARK_ART: [number, (era: number) => string, number, 'shops' | 'work' | 'civic' | 'homes' | 'ports'][] = [
  [Landmark.MARKET, (era) => (era >= 10 ? 'lm:supermarket' : 'b:market'), 3, 'shops'],
  [Landmark.FACTORY, () => 'lm:factory', 4, 'work'],
  [Landmark.STEEL_MILL, () => 'lm:steel', 2, 'work'],
  [Landmark.FOOD_INDUSTRY, () => 'lm:foodplant', 2, 'work'],
  [Landmark.DISTRIBUTION, () => 'lm:distribution', 2, 'work'],
  [Landmark.SCHOOL, () => 'lm:school', 4, 'homes'],
  [Landmark.HOSPITAL, () => 'lm:hospital', 2, 'civic'],
  [Landmark.UNIVERSITY, () => 'lm:university', 1, 'civic'],
  [Landmark.TEMPLE, () => 'lm:temple', 2, 'shops'],
  [Landmark.PALACE, () => 'lm:palace', 1, 'civic'],
  [Landmark.TRAIN_STATION, () => 'lm:station', 1, 'shops'],
  [Landmark.MALL, () => 'lm:mall', 2, 'shops'],
  [Landmark.WINDMILL, () => 'b:mill', 2, 'homes'],
  [Landmark.PORT, () => 'lm:crane', 3, 'ports'],
];

/** Where each trade spends the working day (0 industry, 1 commerce, 2 public services, 3 outskirts, 4 leisure). */
function workKind(job: number): number {
  switch (job) {
    case Job.WORKER: case Job.MINER: case Job.BUILDER: case Job.SMITH: case Job.ENGINEER: case Job.DRIVER: case Job.WOODCUTTER:
      return 0;
    case Job.MERCHANT: case Job.BUSINESS: case Job.CLERK: case Job.PROGRAMMER: case Job.ARTIST: case Job.ARTISAN:
      return 1;
    case Job.TEACHER: case Job.DOCTOR: case Job.HEALER: case Job.SCIENTIST: case Job.POLITICIAN: case Job.POLICE: case Job.SCHOLAR: case Job.LEADER: case Job.STUDENT: case Job.SOLDIER:
      return 2;
    case Job.FARMER: case Job.HERDER: case Job.FORAGER: case Job.HUNTER: case Job.FISHER:
      return 3;
    default:
      return 4;
  }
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
  /** Night lights of street lamps drawn this frame (x, y, size): the scene adds their glow. */
  lamps: number[] = [];
  /** Company buildings drawn this frame (headquarters and facilities), clickable. */
  companySpots: { id: number; x: number; y: number; size: number; club?: boolean }[] = [];
  private coStamp = -1;
  private coByCity = new Map<number, { hqs: Company[]; plants: [Company, Plant][] }>();

  private atlas = buildPixelAtlas();
  private cities = new Map<number, CityCache>();
  private edgeBox = new WeakMap<RoadEdge, [number, number, number, number]>();
  private hubsStamp = -1;
  private airports: Settlement[] = [];
  private ports: Port[] = [];
  private seaPaths = new Map<string, number[] | null>();
  private seaGrid: Uint8Array | null = null;
  /** Terrain version the sea grid was built for: new land redraws the routes. */
  private seaVersion = -1;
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
    this.coStamp = -1;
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

  /** How built-up the ground looks at a point: the terrain shader's urban mask (without its noise). */
  private urbanMaskAt(x: number, y: number): number {
    const world = this.sim.world;
    const qx = x - 0.5;
    const qy = y - 0.5;
    const bx = Math.floor(qx);
    const by = Math.floor(qy);
    const fx = qx - bx;
    const fy = qy - by;
    const at = (tx: number, ty: number): number => (ty < 0 || ty >= world.h ? 0 : world.urban[(ty * world.w + mod(tx, world.w)) * 4] !== District.NONE ? 1 : 0);
    const a = at(bx, by) * (1 - fx) + at(bx + 1, by) * fx;
    const b = at(bx, by + 1) * (1 - fx) + at(bx + 1, by + 1) * fx;
    return a * (1 - fy) + b * fy;
  }

  /** Companies by city (headquarters and facilities), rebuilt once a day. */
  private indexCompanies(): void {
    const sim = this.sim;
    this.coStamp = sim.day;
    this.coByCity.clear();
    const at = (city: number): { hqs: Company[]; plants: [Company, Plant][] } => {
      let e = this.coByCity.get(city);
      if (!e) this.coByCity.set(city, (e = { hqs: [], plants: [] }));
      return e;
    };
    for (const c of sim.companies) {
      if (!c.alive) continue;
      at(c.hq).hqs.push(c);
      for (const pl of c.plants ?? []) at(pl.city).plants.push([c, pl]);
    }
    for (const e of this.coByCity.values()) {
      e.hqs.sort((a, b) => b.marketValue - a.marketValue);
      if (e.hqs.length > 6) e.hqs.length = 6;
      e.plants.sort((a, b) => b[0].revenue - a[0].revenue);
      if (e.plants.length > 6) e.plants.length = 6;
    }
  }

  private companyBuildings(cam: Camera, s: Settlement, plan: CityCache, size: number): void {
    const sim = this.sim;
    if (this.coStamp !== sim.day) this.indexCompanies();
    const co = this.coByCity.get(s.id);
    if (!co) return;
    const world = sim.world;
    const downtown = plan.shops.length > 0 ? plan.shops : plan.civic.length > 0 ? plan.civic : plan.tiles;
    const industrial = plan.work.length > 0 ? plan.work : plan.tiles;
    const put = (list: number[], key: number, salt: number, name: string, sz: number, id: number): void => {
      if (list.length === 0) return;
      const tile = list[Math.floor(hashFloat(key, salt, 91) * list.length) % list.length];
      const x = (tile % world.w) + 0.2 + 0.6 * hashFloat(tile, key, 92);
      const y = Math.floor(tile / world.w) + 0.3 + 0.6 * hashFloat(tile, key, 93);
      if (!cam.isVisible(x, y, 0.4) || this.waterAt(x, y) !== 0 || this.urbanMaskAt(x, y) < 0.75) return;
      const r = this.rect(name);
      if (!r) return;
      this.uprightList.push({ y, draw: () => this.upright.push(x, y, sz, 0, r, null, PixFlag.UPRIGHT, 1, WHITE3, WHITE3, WHITE3, WHITE3) });
      this.companySpots.push({ id, x, y, size: sz });
    };
    for (const c of co.hqs) {
      const office = OFFICE_SECTORS.has(c.sector);
      const lvl = c.hqLevel ?? 0;
      const name = lvl === 0 && office ? 'co:office' : `hq:${c.sector}`;
      put(office ? downtown : industrial, c.id, 1, name, size * (lvl >= 2 ? 1.55 : lvl === 1 ? 1.2 : 0.85), c.id);
    }
    for (const [c, pl] of co.plants) {
      const office = pl.kind === PlantKind.OFFICE || pl.kind === PlantKind.LAB;
      put(office ? downtown : industrial, c.id * 31 + pl.kind, 2, PLANT_ART[pl.kind] ?? 'co:office', size * 0.9, c.id);
    }
  }

  private stadiums(cam: Camera, s: Settlement, plan: CityCache, size: number): void {
    const fs = this.sim.football;
    if (fs.invented < 0) return;
    const list = stadiumsIn(fs, s.id).slice(0, 4);
    if (list.length === 0) return;
    const world = this.sim.world;
    // Stadiums stand in the neighbourhoods and the outskirts (not downtown), spread over the city.
    const sites = plan.homes.length + plan.work.length > 0 ? [...plan.homes, ...plan.work] : plan.tiles;
    if (sites.length === 0) return;
    const r = this.rect('stadium');
    if (!r) return;
    list.forEach((st, k) => {
      const key = st.club >= 0 ? st.club : 90000 + s.id;
      const tile = sites[Math.floor(hashFloat(key, k, 94) * sites.length) % sites.length];
      const x = (tile % world.w) + 0.25 + 0.5 * hashFloat(tile, key, 95);
      const y = Math.floor(tile / world.w) + 0.35 + 0.5 * hashFloat(tile, key, 96);
      if (!cam.isVisible(x, y, 0.5) || this.waterAt(x, y) !== 0 || this.waterAt(x, y - 0.15) !== 0 || this.urbanMaskAt(x, y) < 0.6) return;
      const club = st.club >= 0 ? fs.clubs[st.club] : null;
      const c1: C3 = club ? [club.colors[0][0] / 255, club.colors[0][1] / 255, club.colors[0][2] / 255] : [0.75, 0.75, 0.78];
      const c2: C3 = club ? [club.colors[1][0] / 255, club.colors[1][1] / 255, club.colors[1][2] / 255] : [0.55, 0.55, 0.6];
      const sz = size * (0.9 + 0.9 * Math.min(1, st.capacity / 70000));
      this.uprightList.push({ y, draw: () => this.upright.push(x, y, sz, 0, r, null, PixFlag.UPRIGHT, 1, c1, c2, WHITE3, WHITE3) });
      if (club) this.companySpots.push({ id: club.id, x, y, size: sz, club: true });
    });
  }

  /** The golden ring under a person picked by the player. */
  pushMarker(x: number, y: number, fig: number): void {
    const r = this.rect('sel');
    if (!r) return;
    this.ground.push(x, y + fig * 0.02, fig * 0.42, 0, r, null, 0, 0.95, WHITE3, WHITE3, WHITE3, WHITE3);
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

  /** Time of day at longitude 0 (0 = midnight), for the plans of the living population. */
  dayFraction = 0.5;

  build(cam: Camera, animTime: number, zoom: number, night: number, dayFraction = 0.5): void {
    this.dayFraction = dayFraction;
    this.ground.clear();
    this.upright.clear();
    this.air.clear();
    this.people = [];
    this.animalsDrawn = [];
    this.lamps = [];
    this.companySpots = [];
    this.uprightList = [];
    const sim = this.sim;
    if (sim.day - this.hubsStamp > 30 || this.hubsStamp < 0) this.refreshHubs();
    if (zoom >= 3) this.planes(cam, animTime, zoom);
    if (zoom >= 2.5) this.ships(cam, animTime, zoom);
    if (zoom >= 1.5) this.expeditionShips(cam, animTime, zoom);
    if (zoom >= 18) this.armies(cam, animTime, zoom);
    if (zoom >= 30) this.roadTraffic(cam, animTime, zoom);
    if (zoom >= 12) this.minerals(cam, animTime, zoom);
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
    // The coasts moved (new islands, continents, lowered land): routes are planned again.
    if (this.seaVersion !== this.sim.world.terrainVersion) {
      this.seaVersion = this.sim.world.terrainVersion;
      this.seaPaths.clear();
      this.seaGrid = null;
    }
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
    return this.cityPlan(s).tiles;
  }

  /** The built-up tiles of a town, sorted by use (cached until the town is laid out again). */
  private cityPlan(s: Settlement): CityCache {
    const c = this.cities.get(s.id);
    if (c && c.stamp === s.urbanDay) return c;
    const world = this.sim.world;
    const out: CityCache = { stamp: s.urbanDay, tiles: [], homes: [], work: [], shops: [], civic: [], parks: [], ports: [] };
    const r = Math.ceil(Math.sqrt(s.urbanTiles) + 3);
    const cx = Math.round(s.x);
    const cy = Math.round(s.y);
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= world.h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const i = y * world.w + mod(cx + dx, world.w);
        const d = world.urban[i * 4];
        if (world.owner[i] !== s.id || d === District.NONE || d === District.AIRPORT) continue;
        if (d === District.PORT) {
          out.ports.push(i);
          continue;
        }
        out.tiles.push(i);
        if (d === District.OLD_TOWN || d === District.RES_LOW || d === District.RES_MID || d === District.RES_HIGH || d === District.SLUM || d === District.DEGRADED) out.homes.push(i);
        if (d === District.INDUSTRIAL) out.work.push(i);
        if (d === District.COMMERCIAL || d === District.CBD || d === District.OLD_TOWN) out.shops.push(i);
        if (d === District.CIVIC || d === District.CBD || d === District.COMMERCIAL) out.civic.push(i);
        if (d === District.PARK) out.parks.push(i);
      }
    }
    // Towns without a district of some kind use what they have.
    if (out.homes.length === 0) out.homes = out.tiles;
    if (out.shops.length === 0) out.shops = out.tiles;
    if (out.work.length === 0) out.work = out.shops;
    if (out.civic.length === 0) out.civic = out.shops;
    if (out.parks.length === 0) out.parks = out.homes;
    this.cities.set(s.id, out);
    return out;
  }

  /** Moves a point onto the nearest street of the tile under it (streets differ by district). */
  private snapStreet(x: number, y: number, horizontal: boolean): [number, number] {
    const world = this.sim.world;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (ty < 0 || ty >= world.h) return [x, y];
    const d = world.urban[(ty * world.w + mod(tx, world.w)) * 4];
    if (d === District.NONE) return [x, y];
    const B = BLOCK[d] ?? 0.12;
    const sw = d === District.SLUM ? 0.1 : d === District.OLD_TOWN ? 0.14 : 0.17;
    if (horizontal) {
      const k = Math.round(y / B - sw * 0.5);
      return [x, clamp((k + sw * 0.5) * B, ty + 0.002, ty + 0.998)];
    }
    const k = Math.round(x / B - sw * 0.5);
    return [clamp((k + sw * 0.5) * B, tx + 0.002, tx + 0.998), y];
  }

  /** A point inside a tile (on one of its streets), fixed by two hashes. */
  private spotIn(tile: number, h1: number, h2: number, horizontal: boolean): [number, number] {
    const w = this.sim.world.w;
    return this.snapStreet((tile % w) + 0.12 + 0.76 * h1, Math.floor(tile / w) + 0.12 + 0.76 * h2, horizontal);
  }

  /** The nearest of a few candidate tiles (people work and shop close to home). */
  private nearTile(list: number[], from: number, seed: number, salt: number): number {
    const w = this.sim.world.w;
    let best = list[0];
    let bd = Infinity;
    const fx = from % w;
    const fy = Math.floor(from / w);
    for (let k = 0; k < 4; k++) {
      const t = list[Math.floor(hashFloat(seed, salt + k, 57) * list.length) % list.length];
      let dx = Math.abs((t % w) - fx);
      if (dx > w / 2) dx = w - dx;
      const d = dx + Math.abs(Math.floor(t / w) - fy);
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    return best;
  }

  /**
   * Walking from a to b along the streets: first along a street of a's row, then along a street of
   * b's column (k: 0…1 of the way). Returns the point and whether it moves left.
   */
  private walk(ax: number, ay: number, bx: number, by: number, k: number): [number, number, boolean] {
    const w = this.sim.world.w;
    let dx = bx - ax;
    if (dx > w / 2) dx -= w;
    else if (dx < -w / 2) dx += w;
    const dy = by - ay;
    const l1 = Math.abs(dx);
    const l2 = Math.abs(dy);
    const s = k * (l1 + l2);
    if (s <= l1) {
      const [x, y] = this.snapStreet(ax + Math.sign(dx) * s, ay, true);
      return [x, y, dx < 0];
    }
    const [x, y] = this.snapStreet(ax + dx, ay + Math.sign(dy) * (s - l1), false);
    return [x, y, dx < 0];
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
    let crowdDrawn = 0;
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
      const plan = this.cityPlan(s);
      const world = sim.world;
      // ── Living Population: everybody where their plan for the day puts them ──
      if (sim.config.living.enabled) {
        for (const i of s.members) {
          // Soldiers of an army group are drawn with their unit, travellers on their way (scene).
          if (sim.people.squad[i] > 0 && sim.armyPos(sim.people.squad[i] - 1)) continue;
          if (sim.people.travelTo[i] > 0) continue;
          const a = agentAt(sim, i, this.dayFraction);
          if (INDOORS.has(a.act)) continue;
          let x = a.x;
          let y = a.y;
          if (!cam.isVisible(x, y, 0.2)) continue;
          const uid = p.uid[i];
          let left = hashFloat(uid, 1, 33) < 0.5;
          if (a.moving) {
            [x, y] = this.snapStreet(x, y, hashFloat(uid, 5, 52) < 0.5);
            left = hashFloat(uid, Math.floor(t / 3), 39) < 0.5;
          } else {
            const ax = Math.sin(t * 0.5 + uid) * 0.05;
            [x, y] = this.snapStreet(x + ax, y, true);
            left = Math.cos(t * 0.5 + uid) < 0;
          }
          if (!this.onLand(x, y)) continue;
          const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
          const d: Doing = { moving: a.moving, run: a.act === Act.FLEE || (panic && a.moving), flip: left, tool: '', swing: 0, carry: '', swim: false, bubble: !a.moving && (a.act === Act.SOCIAL || a.act === Act.MARKET || a.act === Act.PROTEST) && hashFloat(uid, Math.floor(t / 2.5), 34) < 0.3, chips: false, scale: 1 };
          if (a.act === Act.PROTEST) {
            d.tool = 'tool:staff';
            d.swing = (left ? -1 : 1) * (0.3 + 0.25 * Math.sin(t * 3 + uid));
          }
          void age;
          this.pushVillager(x, y, fig, t * rush, i, era, d);
          this.people.push({ uid, x, y });
        }
      }
      // ── the people we follow: a home, a place of work or study, errands; families together ──
      for (const i of (sim.config.living.enabled ? [] : s.members)) {
        const uid = p.uid[i];
        const hh = p.household[i];
        const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
        const child = age < 16;
        const home = plan.homes[Math.floor(hashFloat(hh, 1, 52) * plan.homes.length) % plan.homes.length];
        const hx = (home % world.w) + 0.5;
        const hy = Math.floor(home / world.w) + 0.5;
        // Nobody walks more than a few tiles from home: skip households far off screen.
        if (!cam.isVisible(hx, hy, 3.5)) continue;
        // Children keep their household's rhythm (and walk with their parents and siblings).
        const who = child ? hh : uid;
        const period = 48 + 30 * hashFloat(who, 3, 51);
        const tt = (t * rush) / period + hashFloat(who, 4, 51);
        const cycle = Math.floor(tt);
        const ph = tt - cycle;
        const outdoors = panic || hashFloat(uid, cycle, 53) < sleeping;
        if (!outdoors) continue;
        if (!panic && (ph < 0.06 || ph >= 0.92)) continue; // at home, indoors
        const kind = child ? (age < 6 ? 4 : 2) : workKind(p.job[i]);
        const list = kind === 0 ? plan.work : kind === 1 ? plan.shops : kind === 2 ? plan.civic : kind === 3 ? plan.homes : plan.parks;
        const dest = kind === 3 ? plan.homes[Math.floor(hashFloat(uid, 6, 52) * plan.homes.length) % plan.homes.length] : this.nearTile(list, home, who, 10);
        const errandList = cycle % 3 === 0 ? plan.parks : plan.shops;
        const errand = this.nearTile(errandList, dest, who, 20 + (cycle % 5) * 4);
        const hz = hashFloat(who, 5, 52) < 0.5;
        const [ax, ay] = this.spotIn(home, hashFloat(hh, 7, 52), hashFloat(hh, 8, 52), hz);
        const [bx, by] = this.spotIn(dest, hashFloat(who, 9, 52), hashFloat(who, 10, 52), !hz);
        const [ex, ey] = this.spotIn(errand, hashFloat(who, cycle, 54), hashFloat(who, cycle + 1, 54), hz);
        let x: number;
        let y: number;
        let left: boolean;
        if (ph < 0.26) [x, y, left] = this.walk(ax, ay, bx, by, (ph - 0.06) / 0.2);
        else if (ph < 0.5) {
          // At work or school: errands along the nearby streets.
          const a = Math.sin((ph - 0.26) * 26 + uid);
          [x, y] = this.snapStreet(bx + a * 0.14, by, true);
          left = Math.cos((ph - 0.26) * 26 + uid) < 0;
        } else if (ph < 0.62) [x, y, left] = this.walk(bx, by, ex, ey, (ph - 0.5) / 0.12);
        else if (ph < 0.72) {
          const a = Math.sin((ph - 0.62) * 40 + uid * 1.7);
          [x, y] = this.snapStreet(ex + a * 0.06, ey, true);
          left = a < 0;
        } else [x, y, left] = this.walk(ex, ey, ax, ay, (ph - 0.72) / 0.2);
        // Family members walk side by side.
        const side = (hashFloat(uid, 9, 51) - 0.5) * 0.016;
        x += side * 0.4;
        y += side;
        if (!cam.isVisible(x, y, 0.2) || !this.onLand(x, y)) continue;
        this.pushHuman(x, y, fig, t * rush, uid, age, p.sex[i] === Sex.FEMALE, p.job[i], era, (p.flags[i] & PFlag.RULER) !== 0, p.look[i * 4], p.look[i * 4 + 1], p.look[i * 4 + 2], left);
        this.people.push({ uid, x, y });
      }
      // ── street lamps, as far as the grid has reached, and the power plants ──
      if (s.power > 0.03) {
        const lampSize = fig * 1.25;
        for (const tile of plan.tiles) {
          const tx = (tile % world.w) + 0.5;
          const ty = Math.floor(tile / world.w) + 0.5;
          if (!cam.isVisible(tx, ty, 0.7)) continue;
          for (let k = 0; k < 6; k++) {
            if (hashFloat(tile, k, 81) > s.power) continue;
            const [lx, ly] = this.streetPoint(tile, hashFloat(tile, k, 82), hashFloat(tile, k, 83), 0, k % 2 === 0);
            // Only on streets the map shows as built up (not on the beach or the fields at the edge).
            if (!cam.isVisible(lx, ly, 0.1) || this.urbanMaskAt(lx, ly) < 0.75) continue;
            const r = this.rect('lamp');
            this.uprightList.push({ y: ly, draw: () => this.upright.push(lx, ly, lampSize, 0, r, null, PixFlag.UPRIGHT, 1, WHITE3, WHITE3, WHITE3, WHITE3) });
            this.lamps.push(lx + lampSize * 0.18, ly - lampSize * 0.72, lampSize * 0.9);
          }
        }
      }
      // ── its power plants, each where it was built (dams on the river) ──
      let drawnPlants = 0;
      for (const pl of sim.plants) {
        if (pl.town !== s.id || pl.status === PS.RETIRED || drawnPlants >= 6) continue;
        drawnPlants++;
        if (!cam.isVisible(pl.x, pl.y, 0.4)) continue;
        const k = pl.id;
        const name = pl.status === PS.DESTROYED ? 'plant:thermal' : pl.kind === PK.NUCLEAR ? 'plant:nuclear' : pl.kind === PK.HYDRO ? 'plant:hydro' : pl.kind === PK.RENEWABLE ? `plant:wind:${Math.floor(t * 3 + k) % 2}` : 'plant:thermal';
        const r = this.rect(name);
        const sz = clamp(52 / zoom, 0.09, 0.3) * (name === 'plant:hydro' ? 0.6 : 1);
        // A wrecked reactor stands blackened.
        const tint = pl.status === PS.DESTROYED ? rgb(70, 64, 58) : pl.status === PS.DAMAGED ? rgb(170, 150, 130) : WHITE3;
        this.uprightList.push({ y: pl.y, draw: () => this.upright.push(pl.x, pl.y, sz, 0, r, null, PixFlag.UPRIGHT, 1, tint, tint, tint, tint) });
      }
      // ── the town's notable buildings: markets, factories, schools, hospitals, temples… ──
      const lmSize = clamp(56 / zoom, 0.1, 0.32);
      for (const [lm, art, most, where] of LANDMARK_ART) {
        const n = Math.min(most, s.landmarks[lm]);
        if (n <= 0) continue;
        const list = plan[where];
        if (list.length === 0) continue;
        for (let k = 0; k < n; k++) {
          const tile = list[Math.floor(hashFloat(s.id, lm * 31 + k, 87) * list.length) % list.length];
          const px = (tile % world.w) + 0.2 + 0.6 * hashFloat(tile, lm * 7 + k, 88);
          const py = Math.floor(tile / world.w) + 0.3 + 0.6 * hashFloat(tile, lm * 7 + k, 89);
          if (!cam.isVisible(px, py, 0.4) || !this.onLand(px, py)) continue;
          let name = art(era);
          if (name === 'b:mill') name = `b:mill:${Math.floor(t * 2 + k) & 1}`;
          const r = this.rect(name);
          this.uprightList.push({ y: py, draw: () => this.upright.push(px, py, lmSize, 0, r, null, PixFlag.UPRIGHT, 1, WHITE3, WHITE3, WHITE3, WHITE3) });
        }
      }
      // ── companies: headquarters (by sector and size) and their factories, offices and labs ──
      this.companyBuildings(cam, s, plan, lmSize);
      // ── football stadiums (in the colours of their clubs) ──
      this.stadiums(cam, s, plan, lmSize);
      // ── the crowd: groups of passers-by on every visible street, busier downtown ──
      // (Living Population: there is no statistical crowd — only the people above.)
      const tilePop = sim.config.living.enabled ? 0 : s.population() / Math.max(1, plan.tiles.length);
      const mix = s.econ.jobMix;
      let mixSum = 0;
      for (let j = 0; j < JOB_COUNT; j++) mixSum += mix[j];
      for (const tile of plan.tiles) {
        if (crowdDrawn > 1400 || sim.config.living.enabled) break;
        const tx = (tile % world.w) + 0.5;
        const ty = Math.floor(tile / world.w) + 0.5;
        if (!cam.isVisible(tx, ty, 0.8)) continue;
        const d = world.urban[tile * 4];
        const busy = d === District.CBD || d === District.COMMERCIAL ? 1.7 : d === District.OLD_TOWN ? 1.3 : d === District.INDUSTRIAL ? 0.7 : d === District.PARK ? 0.9 : 1;
        const groups = Math.min(12, Math.round((1 + Math.sqrt(tilePop) * 0.11) * busy * sleeping));
        for (let g = 0; g < groups; g++) {
          const h = tile * 131 + g;
          const size = 1 + Math.floor(Math.pow(hashFloat(h, 9, 61), 2.2) * 4);
          const horizontal = hashFloat(h, 2, 61) < 0.5;
          const speed = 0.011 * (0.6 + 0.8 * hashFloat(h, 3, 61)) * rush;
          const dir = hashFloat(h, 4, 61) < 0.5 ? -1 : 1;
          const [x0, y0] = this.streetPoint(tile, hashFloat(h, 5, 61), hashFloat(h, 6, 61), t * speed * dir, horizontal);
          for (let m = 0; m < size; m++) {
            const hm = h * 7 + m;
            const off = (m - (size - 1) / 2) * 0.008;
            const x = horizontal ? x0 - dir * Math.abs(off) * 0.6 : x0 + off;
            const y = horizontal ? y0 + off : y0 - dir * Math.abs(off) * 0.6;
            if (!cam.isVisible(x, y, 0.2) || !this.onLand(x, y)) continue;
            const ageR = hashFloat(hm, 7, 61);
            const age = ageR < 0.2 ? 6 + ageR * 40 : ageR < 0.85 ? 18 + (ageR - 0.2) * 70 : 64 + (ageR - 0.85) * 120;
            let job: number = Job.NONE;
            if (mixSum > 0 && age >= 18 && age < 65) {
              let r = hashFloat(hm, 8, 61) * mixSum;
              for (let j = 0; j < JOB_COUNT; j++) {
                r -= mix[j];
                if (r <= 0) {
                  job = j;
                  break;
                }
              }
            } else if (age < 18) job = Job.STUDENT;
            else if (age >= 65) job = Job.RETIRED;
            const female = hashFloat(hm, 9, 61) < 0.5;
            const skin = clamp(baseSkin + Math.round((hashFloat(hm, 10, 61) - 0.5) * 3), 0, 7);
            const hair = skin >= 4 ? (hashFloat(hm, 11, 61) < 0.8 ? 0 : 1) : Math.floor(hashFloat(hm, 11, 61) * 6);
            const hairStyle = female ? 4 + Math.floor(hashFloat(hm, 12, 61) * 4) : Math.floor(hashFloat(hm, 12, 61) * 4);
            this.pushHuman(x, y, fig, t * rush, hm, age, female, job, era, false, skin, hair, hairStyle, dir < 0 && horizontal);
            crowdDrawn++;
          }
        }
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

  /** A small boat carrying travellers across the water (Living Population journeys, move orders). */
  pushBoat(x: number, y: number, fig: number, ang: number, era: number): void {
    const size = Math.max(fig * 3.2, 0.12);
    const kind = era >= 9 ? 'ferry' : era >= 5 ? 'sailboat' : 'canoe';
    const paint = rgb(150, 110, 72);
    this.ground.push(x, y, size, ang, this.rect(kind), null, 0, 1, paint, paint, paint, paint);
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
    const [c1, c2] = d.uniform ?? outfitColors(outfit, hashFloat(uid, 1, 81), hashFloat(uid, 2, 81));
    const side = d.flip ? -1 : 1;
    const flags = PixFlag.UPRIGHT | (d.flip ? PixFlag.FLIP : 0);
    const tool = d.tool ? this.rect(d.tool) : null;
    const carry = d.carry ? this.rect(d.carry) : null;
    const chips = d.chips ? this.rect(`chips:${Math.floor(t * 6) % 2}`) : null;
    const bubble = d.bubble ? this.rect('bubble') : null;
    const tint = d.tint ?? WHITE3;
    const helmet = d.helmet ? this.rect('gear:helmet') : null;
    const shield = d.shield ? this.rect('gear:shield') : null;
    this.uprightList.push({
      y,
      draw: () => {
        const up = this.upright;
        up.shadow(x, y, size * 0.45, size * 0.14, 1);
        if (shield && d.shield) up.push(x - side * size * 0.2, y - size * 0.12, size * 0.6, 0, shield, null, flags, 1, d.shield, d.shield, WHITE3, WHITE3);
        up.push(x, y, size, 0, body, hairRect, flags, 1, c1, c2, hc, skin);
        if (helmet && d.helmet) up.push(x, y, size, 0, helmet, null, flags, 1, d.helmet, d.helmet, WHITE3, WHITE3);
        if (tool) {
          const small = d.tool === 'tool:basket';
          up.push(x + side * size * (small ? 0.24 : 0.19), y - size * (small ? 0.1 : 0.3), size * (small ? 0.55 : 0.85), d.swing, tool, null, flags, 1, tint, tint, WHITE3, WHITE3);
        }
        if (carry) up.push(x, y - size * 0.56, size * 0.72, 0, carry, null, flags, 1, WHITE3, WHITE3, WHITE3, WHITE3);
        if (chips) up.push(x + side * size * 0.55, y - size * 0.12, size * 0.6, 0, chips, null, flags, 1, WHITE3, WHITE3, WHITE3, WHITE3);
        if (bubble) up.push(x + side * size * 0.3, y - size * 0.92, size * 0.6, 0, bubble, null, flags, 0.95, WHITE3, WHITE3, WHITE3, WHITE3);
      },
    });
  }

  // ───────────────────────────── armies ─────────────────────────────

  /**
   * Army groups at war: soldiers in ranks facing where they march, in the uniform of their country
   * and with the weapons of their era; lunging and striking in battle and at sieges; on ships when
   * crossing the sea. In a living world the soldiers are the real people of the group.
   */
  private armies(cam: Camera, t: number, zoom: number): void {
    const sim = this.sim;
    if (sim.armies.length === 0) return;
    // Soldiers stay readable from afar (at least ~11 pixels tall), as units in a god game.
    const fig = Math.min(0.3, Math.max(this.figure(zoom) * 1.4, 11 / zoom));
    const crews = sim.config.living.enabled ? armyMembers(sim) : null;
    for (const g of sim.armies) {
      if (!cam.isVisible(g.x, g.y, 2.5)) continue;
      const pol = sim.polities[g.country];
      if (!pol) continue;
      const cap = sim.settlements[pol.capital];
      const era = cap ? eraOf(cap.tech) : 0;
      const uniform = rgb(pol.color[0] * 0.75, pol.color[1] * 0.75, pol.color[2] * 0.75);
      const trim = rgb(pol.color[0] * 0.45, pol.color[1] * 0.45, pol.color[2] * 0.45);
      const flipAll = Math.cos(g.mode === ArmyMode.BATTLE ? Math.atan2((sim.armies.find((o) => o.id === g.foe)?.y ?? g.y) - g.y, (sim.armies.find((o) => o.id === g.foe)?.x ?? g.x + 1) - g.x) : g.heading) < 0;
      if (g.sea) {
        // Embarked: transports in the country's colours.
        const ships = clamp(Math.round(Math.sqrt(g.men) / 6), 1, 5);
        const kind = era >= 9 ? 'ferry' : 'sailboat';
        const size = clamp(26 / zoom, 0.1, 2) * 1.1;
        for (let k = 0; k < ships; k++) {
          const x = g.x - Math.cos(g.heading) * k * size * 0.9 + Math.sin(g.heading) * (k % 2 ? 1 : -1) * size * 0.4;
          const y = g.y - Math.sin(g.heading) * k * size * 0.9 + Math.sin(t * 1.3 + k) * size * 0.04;
          this.ground.push(x, y, size, g.heading, this.rect(kind), null, 0, 1, uniform, uniform, uniform, uniform);
        }
        continue;
      }
      const slots = crews ? crews.get(g.id) ?? [] : null;
      const n = slots ? Math.min(slots.length, 80) : clamp(Math.round(Math.sqrt(g.men) * 0.55), 4, 48);
      const fighting = g.mode === ArmyMode.BATTLE || g.mode === ArmyMode.SIEGE;
      const moving = g.mode === ArmyMode.MARCH || g.mode === ArmyMode.RETREAT || g.mode === ArmyMode.HOME;
      let heading = g.heading;
      let ax = g.x;
      let ay = g.y;
      const cols = Math.max(2, Math.ceil(Math.sqrt(n * 2.2)));
      const gap = fig * 0.85;
      if (g.mode === ArmyMode.BATTLE) {
        // Two lines facing each other: each army stands on its side of the field.
        const foe = sim.armies.find((o) => o.id === g.foe);
        if (foe) {
          let dx = foe.x - g.x;
          if (dx > sim.world.w / 2) dx -= sim.world.w;
          if (dx < -sim.world.w / 2) dx += sim.world.w;
          const dy = foe.y - g.y;
          heading = Math.atan2(dy, dx);
          const mx = g.x + dx / 2;
          const my = g.y + dy / 2;
          const off = gap * 1.1;
          ax = mx - Math.cos(heading) * off;
          ay = my - Math.sin(heading) * off;
        }
      } else if (g.mode === ArmyMode.SIEGE) {
        const t = sim.settlements[g.target];
        if (t) heading = Math.atan2(t.y - g.y, t.x - g.x);
      }
      const hx = Math.cos(heading);
      const hy = Math.sin(heading);
      for (let k = 0; k < n; k++) {
        const row = Math.floor(k / cols);
        const col = k % cols;
        const lateral = (col - (cols - 1) / 2) * gap;
        const back = row * gap * 0.8;
        const seed = g.id * 977 + k * 131;
        let x = ax - hy * lateral - hx * back + (hashFloat(seed, 1, 61) - 0.5) * gap * 0.35;
        let y = ay + hx * lateral * 0.7 - hy * back * 0.7 + (hashFloat(seed, 2, 61) - 0.5) * gap * 0.3;
        let swing = 0.08;
        if (fighting) {
          // The front ranks lunge and strike; the others press forward.
          const v = Math.sin(t * (5 + hashFloat(seed, 3, 61) * 3) + k);
          x += hx * v * gap * 0.25;
          y += hy * v * gap * 0.12;
          swing = v * 0.8;
        } else if (!moving) {
          x += Math.sin(t * 0.5 + k) * gap * 0.06;
        }
        if (!this.onLand(x, y)) continue;
        const flip = fighting ? (k % 7 === 0 ? !flipAll : flipAll) : flipAll;
        if (slots) {
          const i = slots[k];
          const w = weaponOf(sim.people, i);
          const d: Doing = {
            moving: moving || fighting,
            run: g.mode === ArmyMode.RETREAT || fighting,
            flip,
            tool: w.kind === Weapon.RIFLE || (w.kind === Weapon.NONE && era >= 9) ? 'tool:rifle' : w.kind === Weapon.SWORD ? 'tool:sword' : w.kind === Weapon.BOW ? 'tool:bow' : 'tool:spear',
            swing: (flip ? -1 : 1) * swing,
            carry: '',
            swim: false,
            bubble: false,
            chips: false,
            scale: 1,
            tint: materialTint(w.tier || (era >= 9 ? 6 : 2)),
            helmet: era >= 4 ? materialTint(era >= 9 ? 6 : era >= 7 ? 4 : 3) : null,
            shield: era >= 4 && era <= 8 ? uniform : null,
            uniform: [uniform, trim],
          };
          this.pushVillager(x, y, fig, t, i, era, d);
          this.people.push({ uid: sim.people.uid[i], x, y });
        } else {
          this.pushTrooper(x, y, fig, t, seed, era, flip, moving || fighting, fighting || g.mode === ArmyMode.RETREAT, (flip ? -1 : 1) * swing, uniform, trim, pol.army.gear ?? 0);
        }
      }
    }
  }

  /** An anonymous soldier (classic population): uniform, helmet, shield and weapon of the era. */
  private pushTrooper(x: number, y: number, size: number, t: number, seed: number, era: number, flip: boolean, moving: boolean, run: boolean, swing: number, uniform: C3, trim: C3, gear: number): void {
    const outfit = era >= 9 ? Outfit.SOLDIER : era >= 4 ? Outfit.ARMOR : era >= 2 ? Outfit.TUNIC : Outfit.PRIMITIVE;
    const frame = moving ? Math.floor(t * (run ? 11 : 4) + seed * 0.37) % 3 : 0;
    const body = this.rect(`body:${AgeClass.MAN}:${outfit}:${frame}`);
    const hairRect = this.rect(`hair:1:${Math.floor(hashFloat(seed, 4, 61) * 8) & 7}`);
    const skin = SKIN[Math.floor(hashFloat(seed, 5, 61) * 8) & 7];
    const hc = HAIR[Math.floor(hashFloat(seed, 6, 61) * 8) & 7];
    const weapon = era >= 9 ? 'tool:rifle' : era >= 7 ? (hashFloat(seed, 7, 61) < 0.3 ? 'tool:bow' : 'tool:sword') : era >= 4 ? (hashFloat(seed, 7, 61) < 0.5 ? 'tool:sword' : 'tool:spear') : 'tool:spear';
    const tool = this.rect(weapon);
    const metal = materialTint(Math.max(1, Math.min(7, gear || (era >= 9 ? 6 : era >= 5 ? 3 : 2))));
    const helmet = era >= 4 ? this.rect('gear:helmet') : null;
    const shield = era >= 4 && era <= 8 ? this.rect('gear:shield') : null;
    const flags = PixFlag.UPRIGHT | (flip ? PixFlag.FLIP : 0);
    const side = flip ? -1 : 1;
    this.uprightList.push({
      y,
      draw: () => {
        const up = this.upright;
        up.shadow(x, y, size * 0.45, size * 0.14, 1);
        if (shield) up.push(x - side * size * 0.2, y - size * 0.12, size * 0.6, 0, shield, null, flags, 1, uniform, trim, WHITE3, WHITE3);
        up.push(x, y, size, 0, body, hairRect, flags, 1, uniform, trim, hc, skin);
        if (helmet) up.push(x, y, size, 0, helmet, null, flags, 1, metal, metal, WHITE3, WHITE3);
        up.push(x + side * size * 0.19, y - size * 0.3, size * 0.85, swing, tool, null, flags, 1, metal, metal, WHITE3, WHITE3);
      },
    });
  }

  // ───────────────────────────── expeditions ─────────────────────────────

  /** Explorers and settlers crossing the sea to new lands. */
  private expeditionShips(cam: Camera, t: number, zoom: number): void {
    const sim = this.sim;
    const world = sim.world;
    const size = clamp(26 / zoom, 0.1, 2);
    for (const e of sim.expeditions) {
      let dx = e.x1 - e.x0;
      if (dx > world.w / 2) dx -= world.w;
      else if (dx < -world.w / 2) dx += world.w;
      const [px, py] = shipPosition(sim, e);
      const x = px;
      const y = py + Math.sin(t * 1.3 + e.id) * size * 0.04;
      if (!cam.isVisible(x, y, 1)) continue;
      const kind = e.ship === 0 ? 'canoe' : e.ship === 3 ? 'ferry' : 'sailboat';
      const ang = Math.atan2(e.y1 - e.y0, dx);
      const paint = e.kind === 'colonia' ? rgb(160, 110, 70) : rgb(236, 232, 220);
      this.ground.push(x, y, size * (e.ship === 0 ? 0.7 : e.ship === 3 ? 1.2 : 1), ang, this.rect(kind), null, 0, 1, paint, paint, paint, paint);
    }
  }

  // ───────────────────────────── minerals and mines ─────────────────────────────

  /** Ore lying in its small deposits, the mines that work them and the carts hauling ore to town. */
  private minerals(cam: Camera, t: number, zoom: number): void {
    const sim = this.sim;
    const world = sim.world;
    const hw = cam.halfW() + 1;
    const hh = cam.halfH() + 1;
    const x0 = Math.floor(cam.x - hw);
    const x1 = Math.ceil(cam.x + hw);
    const y0 = Math.max(0, Math.floor(cam.y - hh));
    const y1 = Math.min(world.h - 1, Math.ceil(cam.y + hh));
    const size = clamp(20 / zoom, 0.03, 0.1);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 30000) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * world.w + mod(x, world.w);
          const dep = world.deposit[i * 2];
          if (dep === 0 || world.urban[i * 4] !== 0 || world.elevation[i] < 0) continue;
          // A few lumps of ore per deposit tile, fewer as it is worked out.
          const n = 1 + Math.min(3, Math.floor(world.deposit[i * 2 + 1] / 70));
          for (let k = 0; k < n; k++) {
            const px = x + 0.12 + 0.76 * hashFloat(i, k, 91);
            const py = y + 0.16 + 0.76 * hashFloat(i, k, 92);
            if (!cam.isVisible(px, py, 0.1) || !this.onLand(px, py)) continue;
            const r = this.rect(`ore:${dep}:${(i + k) & 1}`);
            const sz = size * (0.8 + 0.4 * hashFloat(i, k, 93));
            this.uprightList.push({
              y: py,
              draw: () => {
                this.upright.shadow(px, py, sz * 0.45, sz * 0.1, 0.7);
                this.upright.push(px, py, sz, 0, r, null, PixFlag.UPRIGHT | ((i + k) & 2 ? PixFlag.FLIP : 0), 1, WHITE3, WHITE3, WHITE3, WHITE3);
              },
            });
          }
        }
      }
    }
    // The mines, their mining centre and the ore going to town.
    const msize = clamp(30 / zoom, 0.05, 0.16);
    for (const s of sim.settlements) {
      if (!s || !s.alive || s.mines.length === 0) continue;
      if (!cam.isVisible(s.x, s.y, Math.max(s.reach, s.radius) + 3)) continue;
      const modern = s.tech[Tech.MECHANIZATION] === 1;
      const truck = eraOf(s.tech) >= 10;
      for (const m of s.mines) {
        const mx = (m.t % world.w) + 0.3 + 0.4 * hashFloat(m.t, 1, 94);
        const my = Math.floor(m.t / world.w) + 0.35 + 0.4 * hashFloat(m.t, 2, 94);
        const oil = m.dep === 7 || m.dep === 8;
        if (cam.isVisible(mx, my, 0.3)) {
          const name = oil ? 'mine:well' : modern ? 'mine:pit' : 'mine:shaft';
          const r = this.rect(name);
          const sz = name === 'mine:pit' ? msize * 0.8 : msize;
          this.uprightList.push({ y: my, draw: () => this.upright.push(mx, my, sz, 0, r, null, PixFlag.UPRIGHT, 1, WHITE3, WHITE3, WHITE3, WHITE3) });
        }
        // Ore carts (lorries in modern times) shuttle between the mine and the town.
        if (zoom >= 25 && !oil) {
          const ph = (t * 0.035 + hashFloat(m.t, 3, 94)) % 2;
          const k = ph < 1 ? ph : 2 - ph;
          let dx = s.x - mx;
          if (dx > world.w / 2) dx -= world.w;
          else if (dx < -world.w / 2) dx += world.w;
          const cx = mx + dx * k;
          const cy = my + (s.y - my) * k;
          if (cam.isVisible(cx, cy, 0.2) && this.onLand(cx, cy)) {
            const ang = Math.atan2(s.y - my, dx) + (ph < 1 ? 0 : Math.PI);
            const vsize = clamp(9 / zoom, 0.014, 0.2);
            const paint = truck ? rgb(196, 150, 40) : rgb(120, 84, 50);
            this.ground.push(cx, cy, vsize * (truck ? 1 : 0.9), ang, this.rect(truck ? 'truck' : 'cart'), null, 0, 1, paint, paint, paint, paint);
          }
        }
      }
      if (hasMiningCenter(s)) {
        // The mining centre stands at the edge of town on the side of the mines.
        const m = s.mines[0];
        const tx = (m.t % world.w) + 0.5;
        const ty = Math.floor(m.t / world.w) + 0.5;
        let dx = tx - s.x;
        if (dx > world.w / 2) dx -= world.w;
        else if (dx < -world.w / 2) dx += world.w;
        const dy = ty - s.y;
        const len = Math.hypot(dx, dy) || 1;
        const reach = s.urbanTiles > 0 ? Math.sqrt(s.urbanTiles) * 0.55 + 0.2 : 0.3 + Math.sqrt(s.buildingCount()) * 0.045;
        const px = s.x + (dx / len) * Math.min(reach, len * 0.6);
        const py = s.y + (dy / len) * Math.min(reach, len * 0.6);
        if (cam.isVisible(px, py, 0.3) && this.onLand(px, py)) {
          const r = this.rect('mine:center');
          const sz = clamp(48 / zoom, 0.08, 0.28);
          this.uprightList.push({ y: py, draw: () => this.upright.push(px, py, sz, 0, r, null, PixFlag.UPRIGHT, 1, WHITE3, WHITE3, WHITE3, WHITE3) });
        }
      }
    }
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
