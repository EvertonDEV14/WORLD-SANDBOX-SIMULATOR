import { mod } from '../core/math';
import { hash3, hashFloat } from '../core/rng';
import type { Camera } from '../render/Camera';
import { Sprite, SpriteBuffer } from '../render/SpritePass';
import { DAYS_PER_YEAR } from '../sim/Clock';
import { polityDisplayName } from '../sim/country';
import { isNation } from '../sim/sandbox';
import type { Simulation } from '../sim/Simulation';
import type { Settlement } from '../sim/Settlement';
import { Tech, eraOf } from '../sim/tech';
import { T } from '../sim/traits';
import { Building, Good, Job, Sex } from '../sim/types';
import { Movers, materialTint, type Doing } from './Movers';
import { Weapon, weaponOf } from '../sim/equipment';
import { Act, INDOORS, agentAt } from '../sim/living';

/**
 * Turns the visible part of the simulation into sprites and labels.
 *
 * Nothing here feeds back into the simulation: building plots and the paths people walk between
 * home and work are a deterministic visual reading of simulation state (how many buildings of each
 * kind, who lives there and what they do), computed only for what the camera can see.
 */

export interface Label {
  x: number;
  y: number;
  text: string;
  sub: string;
  /** Importance decides font size and who wins when labels collide. */
  rank: number;
  kind: 'settlement' | 'polity' | 'ruin' | 'volcano';
  id: number;
  color?: [number, number, number];
  /** Settlements: 1 national capital, 2 state capital. */
  badge?: number;
  /** Countries: number of towns and cities, and whether someone rules. */
  count?: number;
  ruled?: boolean;
}

export interface PickPerson {
  uid: number;
  x: number;
  y: number;
}

interface Plot {
  dx: number;
  dy: number;
  rot: number;
  kind: number;
  size: number;
  height: number;
  r: number;
  g: number;
  b: number;
  dwelling: boolean;
  /** Drawn as a pixel-art building instead of a shaded block (the food trades). */
  prop?: string;
}

interface Layout {
  key: string;
  plots: Plot[];
  dwellings: number[];
  extent: number;
}

/** Where a village's people work: real forest, fields and shores of its land. */
interface Sites {
  stamp: number;
  key: string;
  wood: [number, number][];
  farm: [number, number][];
  water: [number, number][];
  build: [number, number] | null;
  /** The town's mine entrances (where its miners go). */
  mines: [number, number][];
  /** Felled stands: tile and number of stumps to show. */
  stumps: [number, number][];
}

const ZOOM_BUILDINGS = 9;
const ZOOM_PEOPLE = 22;

/** Roof colour and sprite for a dwelling type, adapted to the local climate. */
function dwellingStyle(b: number, arid: boolean, cold: boolean, seed: number): { kind: number; size: number; height: number; rgb: [number, number, number] } {
  const v = 0.9 + 0.2 * seed;
  switch (b) {
    case Building.SHELTER:
      return { kind: Sprite.TENT, size: 0.04, height: 0.5, rgb: [150 * v, 124 * v, 92 * v] };
    case Building.HUT:
      return arid
        ? { kind: Sprite.HUT, size: 0.046, height: 0.7, rgb: [188 * v, 160 * v, 118 * v] }
        : { kind: Sprite.HUT, size: 0.046, height: 0.8, rgb: [166 * v, 142 * v, 96 * v] };
    case Building.HOUSE:
      if (arid) return { kind: Sprite.ADOBE, size: 0.052, height: 0.8, rgb: [206 * v, 178 * v, 138 * v] };
      return cold
        ? { kind: Sprite.HOUSE, size: 0.053, height: 1.1, rgb: [104 * v, 86 * v, 66 * v] }
        : { kind: Sprite.HOUSE, size: 0.053, height: 1, rgb: [150 * v, 124 * v, 84 * v] };
    default:
      return arid
        ? { kind: Sprite.ADOBE, size: 0.056, height: 1, rgb: [214 * v, 196 * v, 164 * v] }
        : { kind: Sprite.STONE_HOUSE, size: 0.056, height: 1.2, rgb: [172 * v, 110 * v, 82 * v] };
  }
}

export class Scene {
  readonly solid = new SpriteBuffer(4096);
  readonly glow = new SpriteBuffer(512, true);
  labels: Label[] = [];
  people: PickPerson[] = [];
  /** Counters for the debug overlay. */
  drawnBuildings = 0;
  drawnPeople = 0;

  private layouts = new Map<number, Layout>();
  private sites = new Map<number, Sites>();
  /** Walking targets already checked against deep water, per person and daily round. */
  private targets = new Map<number, { cycle: number; x: number; y: number }>();
  private fronts = new Map<number, { stamp: number; front: { dx: number; dy: number; levy: boolean } | null }>();
  readonly movers: Movers;

  constructor(private sim: Simulation) {
    this.movers = new Movers(sim);
  }

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    this.layouts.clear();
    this.sites.clear();
    this.fronts.clear();
    this.targets.clear();
    this.movers.setSimulation(sim);
  }

  /** Work places of a village (refreshed monthly): the stand being logged, tilled fields, the shore. */
  private sitesFor(s: Settlement, extent: number): Sites {
    const sim = this.sim;
    const world = sim.world;
    const day = sim.day;
    const building = s.buildTarget >= 0 && s.buildProgress > 0;
    const key = `${s.buildTarget}:${building ? 1 : 0}:${Math.round(s.x * 4)}:${Math.round(s.y * 4)}:${s.mines.map((m) => m.t).join(',')}`;
    const hit = this.sites.get(s.id);
    if (hit && day - hit.stamp < 30 && hit.key === key) return hit;
    const c = s.catchment;
    const wood: [number, number][] = [];
    const farm: [number, number][] = [];
    const water: [number, number][] = [];
    const stumps: [number, number][] = [];
    const center = (i: number): [number, number] => [(i % world.w) + 0.5, Math.floor(i / world.w) + 0.5];
    if (c) {
      const n = c.woodTiles.length;
      if (n > 0) {
        // The loggers work the same stands the simulation fells (they rotate through the woods).
        const k0 = s.nomadic ? 0 : (Math.floor(day / 90) * 7) % Math.max(1, Math.min(n, 40));
        for (let kk = 0; kk < Math.min(n, 8); kk++) {
          const i = c.woodTiles[(k0 + kk) % n];
          if (world.cover[i * 4] > 35) wood.push(center(i));
        }
        for (let kk = 0; kk < Math.min(n, 40); kk++) {
          const i = c.woodTiles[kk];
          const orig = sim.disturbed.get(i);
          if (orig === undefined) continue;
          const lost = orig - world.cover[i * 4];
          if (lost > 15) stumps.push([i, Math.min(9, Math.ceil(lost / 22))]);
        }
      }
      const fields: [number, number, number][] = [];
      for (let k = 0; k < c.arable.length; k++) {
        const i = c.arable[k];
        if (world.landuse[i * 4] <= 40) continue;
        const [x, y] = center(i);
        fields.push([x, y, world.dist(s.x, s.y, x, y)]);
      }
      fields.sort((a, b) => a[2] - b[2]);
      for (const f of fields.slice(0, 10)) farm.push([f[0], f[1]]);
    }
    // Fishing spots: dry ground at the water's edge, along rays from the village.
    const mv = this.movers;
    for (let a = 0; a < 16 && water.length < 6; a++) {
      const ang = (a / 16) * Math.PI * 2 + hashFloat(s.id, a, 33) * 0.3;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      for (let r = 0.3; r <= 5; r += 0.2) {
        if (mv.waterAt(s.x + dx * r, s.y + dy * r) === 0) continue;
        const rr = Math.max(0, r - 0.12);
        if (mv.waterAt(s.x + dx * rr, s.y + dy * rr) === 0) water.push([s.x + dx * rr, s.y + dy * rr]);
        break;
      }
    }
    let build: [number, number] | null = null;
    if (building) {
      let total = 0;
      for (let b = 0; b < s.buildings.length; b++) total += s.buildings[b];
      const ang = hashFloat(s.id, total, 31) * Math.PI * 2;
      const r = extent * 0.85 + 0.03;
      build = [s.x + Math.cos(ang) * r, s.y + Math.sin(ang) * r];
      if (!mv.onLand(build[0], build[1])) build = [s.x + Math.cos(ang) * r * 0.4, s.y + Math.sin(ang) * r * 0.4];
    }
    // Mine entrances, at the same spots the mines are drawn (app/Movers.ts).
    const mines: [number, number][] = s.mines.map((m) => [(m.t % world.w) + 0.3 + 0.4 * hashFloat(m.t, 1, 94), Math.floor(m.t / world.w) + 0.35 + 0.4 * hashFloat(m.t, 2, 94) + 0.03]);
    const out: Sites = { stamp: day, key, wood, farm, water, build, mines, stumps };
    this.sites.set(s.id, out);
    return out;
  }

  /** A fire or a recent disaster close to a village (people flee from it). */
  private dangerNear(s: Settlement): { x: number; y: number; r: number } | null {
    const sim = this.sim;
    const world = sim.world;
    let best: { x: number; y: number; r: number } | null = null;
    let bd = 9;
    if (sim.fires.size > 0) {
      const cx = Math.round(s.x - 0.5);
      const cy = Math.round(s.y - 0.5);
      for (let dy = -6; dy <= 6; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= world.h) continue;
        for (let dx = -6; dx <= 6; dx++) {
          if (!sim.fires.has(y * world.w + mod(cx + dx, world.w))) continue;
          const d = Math.hypot(dx, dy);
          if (d < bd) {
            bd = d;
            best = { x: cx + dx + 0.5, y: y + 0.5, r: d };
          }
        }
      }
    }
    const ev = sim.events.list;
    for (let k = ev.length - 1; k >= 0 && k >= ev.length - 80; k--) {
      const e = ev[k];
      if (sim.day - e.day > 25) break;
      if (e.kind !== 'disaster') continue;
      const d = world.dist(s.x, s.y, e.x, e.y);
      if (d < bd) {
        bd = d;
        best = { x: e.x, y: e.y, r: d };
      }
    }
    return best;
  }

  /** Direction of the nearest enemy town while the village's country is at war. */
  private warFront(s: Settlement): { dx: number; dy: number; levy: boolean } | null {
    const sim = this.sim;
    const hit = this.fronts.get(s.id);
    if (hit && sim.day - hit.stamp < 10) return hit.front;
    let front: { dx: number; dy: number; levy: boolean } | null = null;
    const pol = sim.polities[s.polity];
    if (pol && pol.alive) {
      for (const w of sim.wars) {
        if (w.status !== 'ativa') continue;
        const enemies = w.attackers.includes(pol.id) ? w.defenders : w.defenders.includes(pol.id) ? w.attackers : null;
        if (!enemies) continue;
        let best: Settlement | null = null;
        let bd = Infinity;
        for (const eid of enemies) {
          const ep = sim.polities[eid];
          if (!ep || !ep.alive) continue;
          for (const sid of ep.settlements) {
            const o = sim.settlements[sid];
            if (!o || !o.alive) continue;
            const d = sim.world.dist(s.x, s.y, o.x, o.y);
            if (d < bd) {
              bd = d;
              best = o;
            }
          }
        }
        if (!best) continue;
        let dx = best.x - s.x;
        if (dx > sim.world.w / 2) dx -= sim.world.w;
        else if (dx < -sim.world.w / 2) dx += sim.world.w;
        const dy = best.y - s.y;
        const len = Math.hypot(dx, dy) || 1;
        front = { dx: dx / len, dy: dy / len, levy: pol.stage < 3 };
        break;
      }
    }
    this.fronts.set(s.id, { stamp: sim.day, front });
    return front;
  }

  /** A walking target that does not cross deep water: another direction, or the shore. */
  private reachable(hx: number, hy: number, tx: number, ty: number): [number, number] {
    const mv = this.movers;
    const clear = (ax: number, ay: number): boolean => {
      for (let k = 1; k <= 6; k++) {
        const f = k / 6;
        if (mv.waterAt(hx + (ax - hx) * f, hy + (ay - hy) * f) === 2) return false;
      }
      return true;
    };
    if (clear(tx, ty)) return [tx, ty];
    const dx = tx - hx;
    const dy = ty - hy;
    for (const a of [0.7, -0.7, 1.4, -1.4, 2.4]) {
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const ax = hx + dx * c - dy * sn;
      const ay = hy + dx * sn + dy * c;
      if (clear(ax, ay)) return [ax, ay];
    }
    let f = 1;
    for (let k = 0; k < 6; k++) {
      f *= 0.6;
      if (clear(hx + dx * f, hy + dy * f)) return [hx + dx * f, hy + dy * f];
    }
    return [hx, hy];
  }

  /** Wood piles, the stumps of felled trees and the scaffolding of a building going up. */
  private villageProps(cam: Camera, s: Settlement, x: number, y: number, layout: Layout, sites: Sites, fig: number): void {
    const mv = this.movers;
    const world = this.sim.world;
    const piles = Math.min(4, Math.ceil(s.goods[Good.WOOD] / 25));
    for (let k = 0; k < piles; k++) {
      const a = hashFloat(s.id, k, 41) * Math.PI * 2;
      const r = layout.extent * (0.25 + 0.2 * hashFloat(s.id, k, 42)) + 0.02;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (cam.isVisible(px, py, 0.2) && mv.onLand(px, py)) mv.pushProp(px, py, fig * 0.95, 'woodpile');
    }
    for (const [i, n] of sites.stumps) {
      const tx = (i % world.w) + 0.5;
      const ty = Math.floor(i / world.w) + 0.5;
      if (!cam.isVisible(tx, ty, 0.8)) continue;
      for (let k = 0; k < n; k++) {
        const px = tx + (hashFloat(i, k, 43) - 0.5) * 0.8;
        const py = ty + (hashFloat(i, k, 44) - 0.5) * 0.8;
        if (mv.onLand(px, py)) mv.pushProp(px, py, fig * 0.6, 'stump');
      }
    }
    if (sites.build && cam.isVisible(sites.build[0], sites.build[1], 0.3)) mv.pushProp(sites.build[0], sites.build[1] + 0.02, fig * 1.6, 'scaffold');
  }

  /** Village plan: dwellings on a jittered sunflower spiral, communal buildings at the heart. */
  private layoutFor(s: Settlement): Layout {
    const b = s.buildings;
    const key = `${b.join(',')}|${s.nomadic ? 1 : 0}|${Math.round(s.x * 8)}:${Math.round(s.y * 8)}`;
    const cached = this.layouts.get(s.id);
    if (cached && cached.key === key) return cached;
    const world = this.sim.world;
    const ci = Math.round(s.y) * world.w + (((Math.round(s.x) % world.w) + world.w) % world.w);
    const arid = world.precip(ci) < 380 && world.tempMean(ci) > 12;
    const cold = world.tempMean(ci) < 5;
    const plots: Plot[] = [];
    const dwellings: number[] = [];
    const seedBase = s.placeId * 7919;
    const mv = this.movers;
    const moving = !!s.travel;
    const add = (kind: number, size: number, height: number, rgb: [number, number, number], _slot: number, dwelling: boolean, spacing: number): void => {
      // Buildings stand on dry land only: slots of the spiral that fall in the water are skipped.
      let j1 = 0;
      let j2 = 0;
      let rad = 0;
      let ang = 0;
      for (let tries = 0; tries < 12; tries++) {
        j1 = hashFloat(seedBase, slot, 1);
        j2 = hashFloat(seedBase, slot, 2);
        rad = spacing * Math.sqrt(slot + 0.6) * 0.66 * (0.9 + 0.2 * j1);
        ang = slot * 2.39996 + (j2 - 0.5) * 0.9;
        const px = s.x + Math.cos(ang) * rad;
        const py = s.y + Math.sin(ang) * rad;
        const m = size * 0.55;
        if (moving || (mv.onLand(px, py) && mv.onLand(px - m, py) && mv.onLand(px + m, py) && mv.onLand(px, py - m) && mv.onLand(px, py + m))) break;
        slot++;
      }
      plots.push({
        dx: Math.cos(ang) * rad, dy: Math.sin(ang) * rad,
        rot: kind === Sprite.HUT || kind === Sprite.GRANARY ? 0 : ang + (j1 - 0.5) * 1.2,
        kind, size, height, r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255, dwelling,
      });
      if (dwelling) dwellings.push(plots.length - 1);
    };
    const spacing = s.nomadic ? 0.115 : 0.132;
    let slot = 1;
    // The heart of the community.
    const civic: [number, number, number, number, [number, number, number]][] = [
      [Building.HALL, Sprite.HALL, 0.085, 1.5, [150, 96, 70]],
      [Building.SHRINE, Sprite.HALL, 0.068, 1.4, [196, 186, 160]],
      [Building.GRANARY, Sprite.GRANARY, 0.05, 1, [176, 150, 104]],
      [Building.WORKSHOP, Sprite.HOUSE, 0.055, 0.9, [120, 104, 86]],
      [Building.KILN, Sprite.GRANARY, 0.036, 0.6, [150, 96, 72]],
      [Building.SMITHY, Sprite.STONE_HOUSE, 0.054, 0.9, [96, 92, 90]],
      [Building.WELL, Sprite.GRANARY, 0.024, 0.3, [120, 124, 130]],
      [Building.CORRAL, Sprite.RUIN, 0.07, 0.2, [128, 100, 70]],
      [Building.DOCK, Sprite.WALL, 0.07, 0.2, [134, 110, 80]],
    ];
    for (const [id, kind, size, height, rgb] of civic) {
      const n = Math.min(b[id], 12);
      for (let k = 0; k < n; k++) add(kind, size, height, rgb, slot++, false, spacing * 1.25);
    }
    // The food trades, in pixel art: mills, bakeries, butchers, dairies, markets, warehouses.
    const trades: [number, string][] = [[Building.MARKET, 'b:market'], [Building.MILL, 'b:mill'], [Building.BAKERY, 'b:bakery'], [Building.BUTCHER, 'b:butcher'], [Building.DAIRY, 'b:dairy'], [Building.WAREHOUSE, 'b:warehouse']];
    for (const [id, prop] of trades) {
      const n = Math.min(b[id], 6);
      for (let k = 0; k < n; k++) {
        add(Sprite.GRANARY, id === Building.MILL ? 0.11 : 0.09, 1, [180, 160, 120], slot++, false, spacing * 1.25);
        plots[plots.length - 1].prop = prop;
      }
    }
    // Dwellings: every one for villages, a representative share for large towns.
    for (const id of [Building.STONE_HOUSE, Building.HOUSE, Building.HUT, Building.SHELTER]) {
      const count = b[id];
      if (count === 0) continue;
      const shown = count <= 500 ? count : Math.round(500 + Math.sqrt(count - 500) * 14);
      for (let k = 0; k < shown; k++) {
        const st = dwellingStyle(id, arid, cold, hashFloat(seedBase, slot, 3));
        add(st.kind, st.size, st.height, st.rgb, slot++, true, spacing);
      }
    }
    const extent = spacing * Math.sqrt(slot + 0.6) * 0.66 * 1.1;
    // Palisade ring.
    if (b[Building.PALISADE] > 0) {
      const R = extent + 0.06;
      const segs = Math.max(14, Math.round((2 * Math.PI * R) / 0.11));
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        if (k === 0) continue; // gate
        plots.push({ dx: Math.cos(a) * R, dy: Math.sin(a) * R, rot: a + Math.PI / 2, kind: Sprite.WALL, size: 0.06, height: 0.7, r: 0.42, g: 0.34, b: 0.25, dwelling: false });
      }
    }
    const layout: Layout = { key, plots, dwellings, extent };
    this.layouts.set(s.id, layout);
    return layout;
  }

  /**
   * Rebuilds sprites, labels and the list of clickable people for the current view.
   * @param animTime seconds of animation clock (stops while the game is paused)
   * @param nightAt  returns 0..1 darkness at a longitude/latitude (people sleep at night)
   */
  /** A person of the living population away from work: market, friends, temple, school, army… */
  private drawAgent(i: number, a: { x: number; y: number; act: number; moving: boolean }, fig: number, animTime: number, era: number, uid: number): void {
    const p = this.sim.people;
    const tb = p.tbits[i];
    const d: Doing = { moving: a.moving, run: a.act === Act.FLEE || a.act === Act.PLAY, flip: hashFloat(uid, 1, 33) < 0.5, tool: '', swing: 0, carry: '', swim: false, bubble: false, chips: false, scale: tb & (1 << T.TALL) ? 1.15 : 1 };
    let x = a.x;
    let y = a.y;
    if (!a.moving) {
      // Standing about the place: a little coming and going.
      x += Math.sin(animTime * 0.55 + uid) * 0.035;
      y += Math.cos(animTime * 0.45 + uid * 1.7) * 0.022;
      d.flip = Math.cos(animTime * 0.55 + uid) < 0;
    } else d.flip = hashFloat(uid, Math.floor(animTime), 36) < 0.5;
    const side = d.flip ? -1 : 1;
    const beat = Math.floor(animTime / 2.5);
    switch (a.act) {
      case Act.SOCIAL:
      case Act.MARKET:
      case Act.LEISURE:
      case Act.JOBSEEK:
        d.bubble = !a.moving && hashFloat(uid, beat, 34) < 0.3;
        if (a.act === Act.MARKET && hashFloat(uid, 3, 37) < 0.5) d.carry = 'basket';
        break;
      case Act.PROTEST:
        d.bubble = hashFloat(uid, beat, 35) < 0.55;
        d.tool = 'tool:staff';
        d.swing = side * (0.3 + 0.25 * Math.sin(animTime * 3 + uid));
        break;
      case Act.BUILD: {
        d.tool = 'tool:hammer';
        const v = (animTime * 2.4 + hashFloat(uid, 1, 14)) % 1;
        d.swing = side * (v < 0.5 ? 0.7 - 1.6 * (v / 0.5) : -0.9 + 1.6 * ((v - 0.5) / 0.5));
        d.tint = materialTint(p.gear[i * 3] || 1);
        break;
      }
      case Act.ARMY: {
        const w = weaponOf(p, i);
        d.tool = w.kind === Weapon.RIFLE ? 'tool:rifle' : w.kind === Weapon.SWORD ? 'tool:sword' : w.kind === Weapon.BOW ? 'tool:bow' : w.kind === Weapon.SPEAR ? 'tool:spear' : era >= 9 ? 'tool:rifle' : 'tool:spear';
        d.tint = materialTint(w.tier || 1);
        d.swing = side * 0.08;
        const armor = p.gear[i * 3 + 2];
        if (armor >= 2 && armor <= 4) d.helmet = materialTint(armor + 1);
        break;
      }
      case Act.TRAVEL:
      case Act.FLEE:
        if (hashFloat(uid, 4, 38) < 0.5) d.carry = 'log';
        break;
      default:
        break;
    }
    const water = this.movers.waterAt(x, y);
    // Travellers cross the water by boat (those who have them: the journey was allowed).
    if (water > 0 && (a.act === Act.TRAVEL || a.act === Act.FLEE)) {
      const p2 = this.sim.people;
      const dest = this.sim.settlements[p2.travelTo[i] - 1];
      const ang = dest ? Math.atan2(dest.y - y, dest.x - x) : 0;
      this.movers.pushBoat(x, y, fig, ang, era);
      this.people.push({ uid, x, y });
      return;
    }
    if (water === 2) return;
    d.swim = water === 1;
    if (d.swim) {
      d.tool = '';
      d.carry = '';
      d.bubble = false;
    }
    this.movers.pushVillager(x, y, fig, animTime, i, era, d);
    this.people.push({ uid, x, y });
  }

  /** Time of day at longitude 0 (0 = midnight), for the plans of the living population. */
  dayFraction = 0.5;

  build(cam: Camera, animTime: number, opts: { showLabels: boolean; night: (x: number, y: number) => number; picked?: Set<number>; dayFraction?: number }): void {
    this.dayFraction = opts.dayFraction ?? 0.5;
    this.movers.build(cam, animTime, cam.zoom, opts.night(cam.x, cam.y), this.dayFraction);
    const sim = this.sim;
    const world = sim.world;
    this.solid.clear();
    this.glow.clear();
    this.labels = [];
    this.people = [];
    this.drawnBuildings = 0;
    this.drawnPeople = 0;
    const zoom = cam.zoom;
    const day = sim.day;
    const p = sim.people;

    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      const pos = s.position(day);
      const pop = s.population();
      const reach = zoom >= ZOOM_PEOPLE ? 8 : 3;
      if (!cam.isVisible(pos.x, pos.y, reach)) continue;
      const era = eraOf(s.tech);
      const hasFire = s.tech[Tech.FIRE] === 1;
      const night = opts.night(pos.x, pos.y);

      // ── label ──
      if (opts.showLabels) {
        const rank = Math.log10(pop + 10) + (s.nomadic ? 0 : 0.6);
        const minZoom = s.nomadic ? 2.6 : pop < 150 ? 2.6 : pop < 1000 ? 1.8 : pop < 5000 ? 1.1 : 0;
        if (zoom >= minZoom) {
          const pol = sim.polities[s.polity];
          const capital = pol && pol.alive && pol.capital === s.id && isNation(sim, pol);
          const prov = !capital && s.province > 0 ? sim.provinces[s.province] : null;
          const badge = capital ? 1 : prov && prov.alive && prov.capital === s.id ? 2 : 0;
          this.labels.push({ x: pos.x, y: pos.y, text: s.name, sub: zoom >= 6 ? `${Math.round(pop).toLocaleString('pt-BR')} hab.` : '', rank: rank + badge * 0.5, kind: 'settlement', id: s.id, badge });
        }
      }

      // ── fire light: visible from far away at night ──
      // Fires and oil lamps light the places without electricity; the grid replaces them street by
      // street (a fully electrified town has no bonfire, only electric light).
      const elec = s.power;
      if (hasFire && !pos.moving && elec < 0.97) {
        const lights = s.nomadic ? 0.05 : 0.05 + Math.min(0.5, Math.sqrt(pop) * 0.004);
        if (zoom >= 3 || night > 0.3) {
          const size = zoom >= ZOOM_BUILDINGS ? 0.07 : lights + 0.1;
          this.glow.push(pos.x, pos.y, size, 0, Sprite.FIRE, s.id, 0, 0, 1.0, 0.55, 0.2, (0.25 + 0.75 * night) * (zoom >= ZOOM_BUILDINGS ? 1 : 0.8) * (1 - elec));
        }
      }
      if (elec > 0.02 && !pos.moving && night > 0.2 && zoom < ZOOM_BUILDINGS) {
        // Seen from afar, electrified towns shine white-gold at night.
        const size = 0.08 + Math.min(0.9, Math.sqrt(pop) * 0.005);
        this.glow.push(pos.x, pos.y, size, 0, Sprite.GLOW, s.id, 0, 0, 1.0, 0.86, 0.55, Math.min(1, elec * 1.1) * night * 0.8);
      }

      if (zoom < ZOOM_BUILDINGS) continue;
      // Towns are drawn by the terrain shader (streets and roofs) and their people by Movers.
      if (s.urbanTiles > 0) continue;

      // ── buildings ──
      const layout = this.layoutFor(s);
      if (!pos.moving) {
        const fade = Math.min(1, (zoom - ZOOM_BUILDINGS) / 6 + 0.35);
        for (const pl of layout.plots) {
          if (pl.prop) {
            // Pixel-art buildings stand upright; the windmill's sails turn.
            const name = pl.prop === 'b:mill' ? `b:mill:${Math.floor(animTime * 2 + pl.dx * 10) & 1}` : pl.prop;
            this.movers.pushProp(pos.x + pl.dx, pos.y + pl.dy + pl.size * 0.4, pl.size * 1.6, name, fade);
            continue;
          }
          this.solid.push(pos.x + pl.dx, pos.y + pl.dy, pl.size, pl.rot, pl.kind, s.id, pl.height, 0, pl.r, pl.g, pl.b, fade);
        }
        this.drawnBuildings += layout.plots.length;
        // Hearth glow inside the village at night once people master fire — or, once the grid
        // reaches it, electric light in the windows and lamps along the paths.
        if (hasFire && night > 0.2 && era >= 1) {
          const n = Math.min(layout.dwellings.length, 40);
          for (let k = 0; k < n; k++) {
            const pl = layout.plots[layout.dwellings[(k * 7) % layout.dwellings.length]];
            const lit = hashFloat(s.id, k, 71) < s.power;
            if (lit) this.glow.push(pos.x + pl.dx, pos.y + pl.dy, 0.035, 0, Sprite.GLOW, k, 0, 0, 1.0, 0.9, 0.62, 0.5 * night);
            else this.glow.push(pos.x + pl.dx, pos.y + pl.dy, 0.03, 0, Sprite.GLOW, k, 0, 0, 1.0, 0.6, 0.25, 0.35 * night);
          }
        }
      }

      if (zoom < ZOOM_PEOPLE) continue;

      // ── people ──
      const living = sim.config.living.enabled;
      const members = s.members;
      const nDw = layout.dwellings.length;
      const personSize = 0.023;
      const pixel = zoom >= 45;
      const fig = Math.max(0.028, Math.min(0.075, 26 / zoom));
      const sites = this.sitesFor(s, layout.extent);
      const danger = pos.moving ? null : this.dangerNear(s);
      const front = pos.moving ? null : this.warFront(s);
      if (pixel && !pos.moving) this.villageProps(cam, s, pos.x, pos.y, layout, sites, fig);
      let soldierRank = 0;
      for (let m = 0; m < members.length; m++) {
        const i = members[m];
        const uid = p.uid[i];
        const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
        // Home: the household's dwelling.
        let hx = pos.x;
        let hy = pos.y;
        if (nDw > 0 && !pos.moving) {
          const pl = layout.plots[layout.dwellings[p.household[i] % nDw]];
          hx += pl.dx + (hashFloat(uid, 1, 5) - 0.5) * 0.05;
          hy += pl.dy + (hashFloat(uid, 2, 5) - 0.5) * 0.05;
        } else {
          hx += (hashFloat(uid, 1, 5) - 0.5) * 0.5;
          hy += (hashFloat(uid, 2, 5) - 0.5) * 0.5;
        }
        const job = p.job[i];
        let asleep = night > 0.6;
        const tb = p.tbits[i];
        const d: Doing = { moving: false, run: false, flip: (uid & 1) === 1, tool: '', swing: 0, carry: '', swim: false, bubble: false, chips: false, scale: tb & (1 << T.TALL) ? 1.15 : 1 };
        let x = hx;
        let y = hy;
        // Living Population: the person is where their plan for the day puts them.
        if (living && !pos.moving) {
          // Soldiers of an army group are drawn with their unit, travellers on their way.
          if (p.squad[i] > 0 && sim.armyPos(p.squad[i] - 1)) continue;
          if (p.travelTo[i] > 0) continue;
          const a = agentAt(sim, i, this.dayFraction);
          if (INDOORS.has(a.act)) continue;
          if (a.act !== Act.WORK) {
            if (!pixel) continue;
            this.drawAgent(i, a, fig, animTime, era, uid);
            continue;
          }
          asleep = false; // at work: the trade's own round below
        }
        if (pos.moving) {
          // The whole people on the move: walking along with the group.
          d.moving = true;
          d.flip = (s.travel ? s.travel.toX - s.travel.fromX : 0) < 0;
          x += Math.sin(animTime * 0.8 + uid) * 0.02;
          if (age >= 16 && age < 60) d.carry = hashFloat(uid, 5, 9) < 0.4 ? 'log' : '';
        } else if (danger && !(tb & (1 << T.BRAVE)) && (danger.r < 6 || (tb & (1 << T.COWARD)) !== 0)) {
          // Fleeing a fire or a disaster: run away from it, along paths that avoid deep water.
          let ax = hx - danger.x;
          let ay = hy - danger.y;
          const len = Math.hypot(ax, ay);
          if (len < 0.05) {
            const a = hashFloat(uid, 3, 19) * Math.PI * 2;
            ax = Math.cos(a);
            ay = Math.sin(a);
          } else {
            ax /= len;
            ay /= len;
          }
          const far = 2.2 + hashFloat(uid, 6, 9) * 1.6;
          const [tx, ty] = this.reachable(hx, hy, hx + ax * far, hy + ay * far);
          const k = Math.min(1, ((animTime * 0.35 + hashFloat(uid, 7, 9)) % 1.6) / 1.0);
          x = hx + (tx - hx) * k;
          y = hy + (ty - hy) * k;
          d.moving = k < 1;
          d.run = true;
          d.flip = tx < hx;
          if (age < 6 && pixel) d.scale *= 0.95;
        } else if (!asleep) {
          // Daily round: out to the place of work, work there, back home.
          const fast = (tb & (1 << T.FAST)) !== 0;
          const period = (22 + hashFloat(uid, 3, 5) * 14) / (fast ? 1.35 : 1) / (tb & (1 << T.LAZY) ? 0.8 : 1);
          const t = animTime / period + hashFloat(uid, 4, 5);
          const cycle = Math.floor(t);
          const ph = t - cycle;
          let tx = hx;
          let ty = hy;
          let act = 'idle';
          if (age < 5) {
            const a = hashFloat(uid, cycle, 6) * Math.PI * 2;
            tx = hx + Math.cos(a) * 0.08;
            ty = hy + Math.sin(a) * 0.08;
          } else if (age < 13) {
            // Children run and play around the houses.
            const a = hashFloat(uid, cycle, 6) * Math.PI * 2;
            const r = 0.15 + 0.35 * hashFloat(uid, cycle, 7);
            tx = hx + Math.cos(a) * r;
            ty = hy + Math.sin(a) * r;
            act = 'play';
          } else if (front && (job === Job.SOLDIER || (front.levy && p.sex[i] === Sex.MALE && age < 45 && hashFloat(uid, 8, 9) < 0.35))) {
            // Soldiers march towards the front in ranks.
            const row = Math.floor(soldierRank / 6);
            const col = (soldierRank % 6) - 2.5;
            soldierRank++;
            const dist = 2.4 + row * 0.12;
            tx = pos.x + front.dx * dist - front.dy * col * 0.09;
            ty = pos.y + front.dy * dist + front.dx * col * 0.09;
            act = 'march';
          } else if (age > 62) {
            const a = hashFloat(uid, cycle, 6) * Math.PI * 2;
            const r = layout.extent * 0.6 * Math.sqrt(hashFloat(uid, cycle, 7));
            tx = pos.x + Math.cos(a) * r;
            ty = pos.y + Math.sin(a) * r;
            act = 'chat';
          } else {
            const pick = <T,>(list: T[]): T | null => (list.length > 0 ? list[Math.floor(hashFloat(uid, cycle, 8) * list.length) % list.length] : null);
            const jitter = (v: number, k: number): number => v + (hashFloat(uid, cycle, k) - 0.5) * 0.6;
            const wander = (range: number, inner: number): void => {
              const a = hashFloat(uid, cycle, 6) * Math.PI * 2;
              const r = inner + (range - inner) * Math.sqrt(hashFloat(uid, cycle, 7));
              tx = hx + Math.cos(a) * r;
              ty = hy + Math.sin(a) * r;
            };
            if (job === Job.WOODCUTTER) {
              const w = pick(sites.wood);
              if (w) { tx = jitter(w[0], 9); ty = jitter(w[1], 10); } else wander(3.6, 0.8);
              act = 'chop';
            } else if (job === Job.FARMER) {
              const f = pick(sites.farm);
              if (f) { tx = jitter(f[0], 9); ty = jitter(f[1], 10); } else wander(2.2, 0.5);
              act = 'hoe';
            } else if (job === Job.FISHER) {
              const f = pick(sites.water);
              if (f) { tx = f[0]; ty = f[1]; } else wander(3, 0.6);
              act = 'fish';
            } else if (job === Job.BUILDER || (job === Job.WORKER && sites.build && hashFloat(uid, 9, 9) < 0.3)) {
              if (sites.build) { tx = sites.build[0] + (hashFloat(uid, 1, 12) - 0.5) * 0.12; ty = sites.build[1] + (hashFloat(uid, 2, 12) - 0.5) * 0.08; }
              else wander(layout.extent + 0.1, 0);
              act = 'build';
            } else if (job === Job.HUNTER) { wander(5.5, 1.8); act = 'hunt'; }
            else if (job === Job.FORAGER) { wander(3.6, 0.8); act = 'gather'; }
            else if (job === Job.HERDER) { wander(3, 0.6); act = 'herd'; }
            else if (job === Job.MINER) {
              const mn = pick(sites.mines);
              if (mn) { tx = mn[0] + (hashFloat(uid, 1, 16) - 0.5) * 0.1; ty = mn[1] + (hashFloat(uid, 2, 16) - 0.3) * 0.06; } else wander(2.2, 0.5);
              act = 'mine';
            }
            else if (job === Job.SMITH || job === Job.ARTISAN) { wander(0.08, 0); act = 'craft'; }
            else if (job === Job.SOLDIER) { wander(0.6, 0.2); act = 'guard'; }
            else { wander(layout.extent + 0.15, 0); act = 'chat'; }
          }
          // Never walk into deep water: look for another way, or stop at the shore (once per round).
          const known = this.targets.get(uid);
          if (known && known.cycle === cycle) {
            tx = known.x;
            ty = known.y;
          } else {
            [tx, ty] = this.reachable(hx, hy, tx, ty);
            if (this.targets.size > 30000) this.targets.clear();
            this.targets.set(uid, { cycle, x: tx, y: ty });
          }
          let k: number;
          if (act === 'play') k = ph < 0.5 ? ph / 0.5 : 1 - (ph - 0.5) / 0.5;
          else if (ph < 0.3) k = ph / 0.3;
          else if (ph < 0.62) k = 1;
          else if (ph < 0.92) k = 1 - (ph - 0.62) / 0.3;
          else k = 0;
          const out = ph < 0.3;
          const back = ph >= 0.62 && ph < 0.92;
          k = k * k * (3 - 2 * k);
          x = hx + (tx - hx) * k;
          y = hy + (ty - hy) * k;
          const working = act !== 'play' && ph >= 0.3 && ph < 0.62;
          d.moving = act === 'play' || out || back;
          d.run = act === 'play' || act === 'march';
          if (d.moving) d.flip = out || act === 'play' ? (act === 'play' ? (ph < 0.5 ? tx < hx : tx > hx) : tx < hx) : tx > hx;
          else d.flip = (hashFloat(uid, cycle, 13) < 0.5);
          const side = d.flip ? -1 : 1;
          const u = (animTime * 1.3 + hashFloat(uid, 1, 14)) % 1;
          if (pixel) {
            // The metal of each tool is what the person's town can make (equipment.ts).
            d.tint = materialTint(p.gear[i * 3] || 1);
            switch (act) {
              case 'chop':
                d.tool = 'tool:axe';
                if (working) {
                  d.swing = side * (u < 0.7 ? 0.9 - 2.3 * (u / 0.7) : -1.4 + 2.3 * ((u - 0.7) / 0.3));
                  d.chips = u > 0.92 || u < 0.06;
                } else d.swing = side * 0.5;
                if (back) { d.carry = 'log'; d.tool = ''; }
                break;
              case 'hoe':
                d.tool = 'tool:hoe';
                d.swing = working ? side * (u < 0.6 ? 1.0 - 1.5 * (u / 0.6) : -0.5 + 1.5 * ((u - 0.6) / 0.4)) : side * 0.25;
                break;
              case 'mine':
                d.tool = 'tool:pick';
                d.swing = working ? side * (u < 0.65 ? 0.8 - 2.0 * (u / 0.65) : -1.2 + 2.0 * ((u - 0.65) / 0.35)) : side * 0.4;
                break;
              case 'build':
              case 'craft': {
                d.tool = 'tool:hammer';
                const v = (animTime * 2.4 + hashFloat(uid, 1, 14)) % 1;
                d.swing = working || act === 'craft' ? side * (v < 0.5 ? 0.7 - 1.6 * (v / 0.5) : -0.9 + 1.6 * ((v - 0.5) / 0.5)) : side * 0.3;
                break;
              }
              case 'fish':
                d.tool = 'tool:rod';
                d.swing = side * (working ? 0.6 + 0.06 * Math.sin(animTime * 2 + uid) : 0.15);
                if (working) {
                  // Face the water.
                  d.flip = this.movers.waterAt(x + 0.25, y) === 0;
                  d.swing = (d.flip ? -1 : 1) * Math.abs(d.swing);
                }
                break;
              case 'hunt':
                d.tool = weaponOf(p, i).kind === Weapon.BOW ? 'tool:bow' : 'tool:spear';
                d.tint = materialTint(weaponOf(p, i).tier || 1);
                d.swing = side * (working ? (u < 0.8 ? -0.25 : 0.5) : 0.12);
                break;
              case 'gather':
                d.tool = 'tool:basket';
                if (working) y += Math.abs(Math.sin(animTime * 2.2 + uid)) * fig * 0.08;
                break;
              case 'herd':
                d.tool = 'tool:staff';
                d.swing = side * -0.12;
                break;
              case 'march':
              case 'guard': {
                // Weapons and armour as issued: spear, sword or rifle; helmet and shield before guns.
                const w = weaponOf(p, i);
                d.tool = w.kind === Weapon.RIFLE ? 'tool:rifle' : w.kind === Weapon.SWORD ? 'tool:sword' : w.kind === Weapon.BOW ? 'tool:bow' : w.kind === Weapon.SPEAR ? 'tool:spear' : era >= 9 ? 'tool:rifle' : era >= 4 ? 'tool:sword' : 'tool:spear';
                d.tint = materialTint(w.tier || 1);
                d.swing = side * (act === 'march' ? 0.15 : 0.05);
                const armor = p.gear[i * 3 + 2];
                if (armor >= 2 && armor <= 4) d.helmet = materialTint(armor + 1);
                if ((w.kind === Weapon.SPEAR || w.kind === Weapon.SWORD) && armor >= 1) d.shield = materialTint(Math.max(1, w.tier));
                break;
              }
              case 'chat':
                if (age > 62 && hashFloat(uid, 3, 15) < 0.5) {
                  d.tool = 'tool:staff';
                  d.swing = side * -0.1;
                }
                if (working && hashFloat(uid, cycle, 11) < 0.45 && ph > 0.36 && ph < 0.56) d.bubble = true;
                break;
              default:
                break;
            }
          }
          if (working && !pixel) {
            x += Math.sin(animTime * 0.9 + uid) * 0.03;
            y += Math.cos(animTime * 0.7 + uid * 1.3) * 0.03;
          }
        }
        if (pixel) {
          if (asleep && !pos.moving && !danger) {
            // At night people sleep indoors; only the odd night owl stays out by the fire.
            if (hashFloat(uid, 9, 21) > 0.06) continue;
          }
          const water = this.movers.waterAt(x, y);
          if (water === 2) continue;
          d.swim = water === 1;
          if (d.swim) {
            d.tool = '';
            d.carry = '';
            d.chips = false;
            d.bubble = false;
          }
          this.movers.pushVillager(x, y, fig, animTime, i, era, d);
          this.people.push({ uid, x, y });
          continue;
        }
        const child = age < 13;
        const sz = personSize * (child ? 0.7 : 1);
        const tone = hash3(uid, 9, 9) / 4294967296;
        // Clothing in earthy tones; a hint of the occupation.
        let r = 0.42 + 0.2 * tone;
        let g = 0.33 + 0.16 * tone;
        let bl = 0.25 + 0.12 * tone;
        if (job === Job.LEADER) { r = 0.62; g = 0.2; bl = 0.18; }
        else if (job === Job.HEALER) { r = 0.78; g = 0.76; bl = 0.7; }
        else if (p.sex[i] === Sex.FEMALE) { r += 0.06; bl += 0.04; }
        this.solid.push(x, y, sz, 0, Sprite.PERSON, tone, asleep ? 0 : 0.8, 0, r, g, bl, asleep ? 0.55 : 1);
        this.people.push({ uid, x, y });
      }
      this.drawnPeople += members.length;
    }

    // ── travellers of the living population, wherever they are on their way (even far from home) ──
    if (sim.config.living.enabled && zoom >= 45) {
      const p = sim.people;
      const fig = Math.max(0.028, Math.min(0.075, 26 / zoom));
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || p.travelTo[i] === 0) continue;
        const a = agentAt(sim, i, this.dayFraction);
        if (!cam.isVisible(a.x, a.y, 0.3)) continue;
        const home = sim.settlements[p.settlement[i]];
        this.drawAgent(i, a, fig, animTime, home ? eraOf(home.tech) : 0, p.uid[i]);
      }
    }
    // City people drawn by the movers are clickable too.
    for (const q of this.movers.people) this.people.push(q);
    // People picked by the player stand on a golden ring.
    const picked = opts.picked;
    if (picked && picked.size > 0) {
      const fig = Math.max(0.028, Math.min(0.075, 26 / zoom));
      for (const q of this.people) if (picked.has(q.uid)) this.movers.pushMarker(q.x, q.y, fig);
    }
    // Street lamps shine at night.
    const lamps = this.movers.lamps;
    for (let k = 0; k < lamps.length; k += 3) {
      const night = opts.night(lamps[k], lamps[k + 1]);
      if (night > 0.15) this.glow.push(lamps[k], lamps[k + 1], lamps[k + 2], 0, Sprite.GLOW, k, 0, 0, 1.0, 0.92, 0.65, 0.75 * night);
    }
    this.movers.finish();

    // ── ruins ──
    if (zoom >= 4) {
      for (let k = 0; k < sim.ruins.length; k++) {
        const r = sim.ruins[k];
        if (!cam.isVisible(r.x, r.y, 2)) continue;
        if (zoom >= ZOOM_BUILDINGS) {
          const n = Math.min(r.buildings, 30);
          for (let j = 0; j < n; j++) {
            const rad = 0.132 * Math.sqrt(j + 1.6) * 0.66;
            const ang = j * 2.39996 + hashFloat(k, j, 11);
            this.solid.push(r.x + Math.cos(ang) * rad, r.y + Math.sin(ang) * rad, 0.045, ang, Sprite.RUIN, j, 0.3, 0, 0.5, 0.47, 0.42, 0.85);
          }
        }
        if (opts.showLabels && zoom >= 7) this.labels.push({ x: r.x, y: r.y, text: `Ruínas de ${r.name}`, sub: '', rank: 0.2, kind: 'ruin', id: k });
      }
    }

    // ── fires and lava ──
    if (sim.fires.size > 0) {
      let n = 0;
      for (const i of sim.fires.keys()) {
        const x = (i % world.w) + 0.5;
        const y = Math.floor(i / world.w) + 0.5;
        if (!cam.isVisible(x, y, 1)) continue;
        if (n++ > 1500) break;
        this.glow.push(x + (hashFloat(i, 1, 1) - 0.5) * 0.5, y + (hashFloat(i, 2, 1) - 0.5) * 0.5, zoom < 4 ? 1.2 : 0.75, 0, Sprite.FIRE, i, 0, 0, 1.0, 0.42, 0.1, 0.9);
        if (zoom >= 3) this.solid.push(x, y - 0.3, 1.1, 0, Sprite.SMOKE, i, 0, 0, 0.3, 0.29, 0.28, 0.35);
      }
    }

    // ── volcano names ──
    if (opts.showLabels && zoom >= 5) {
      for (let k = 0; k < world.volcanoes.length; k++) {
        const v = world.volcanoes[k];
        if (cam.isVisible(v.x, v.y, 1)) this.labels.push({ x: v.x + 0.5, y: v.y + 0.5, text: v.name, sub: '', rank: 0.1, kind: 'volcano', id: k });
      }
    }

    // ── polity names when seen from afar ──
    if (opts.showLabels && zoom < 14) {
      for (const pol of sim.polities) {
        if (!pol.alive || pol.stage < 1) continue;
        const cap = sim.settlements[pol.capital];
        if (!cap || !cap.alive || !cam.isVisible(cap.x, cap.y, 4)) continue;
        if (!isNation(sim, pol)) continue;
        let popSum = 0;
        let towns = 0;
        for (const sid of pol.settlements) {
          const s = sim.settlements[sid];
          if (!s || !s.alive) continue;
          popSum += s.population();
          towns++;
        }
        const ruled = pol.stage >= 3 ? pol.ruler !== 0 : cap.leaderUid !== 0;
        this.labels.push({ x: cap.x, y: cap.y - 2.2 - 6 / Math.max(1, zoom), text: polityDisplayName(pol), sub: '', rank: 3 + Math.log10(popSum + 10) + pol.stage, kind: 'polity', id: pol.id, color: pol.color, count: towns, ruled });
      }
    }
  }
}
