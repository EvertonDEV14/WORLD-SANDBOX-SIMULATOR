import { hash3, hashFloat } from '../core/rng';
import type { Camera } from '../render/Camera';
import { Sprite, SpriteBuffer } from '../render/SpritePass';
import { DAYS_PER_YEAR } from '../sim/Clock';
import { polityDisplayName } from '../sim/country';
import type { Simulation } from '../sim/Simulation';
import type { Settlement } from '../sim/Settlement';
import { Tech, eraOf } from '../sim/tech';
import { Building, Job, Sex } from '../sim/types';
import { Movers } from './Movers';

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
}

interface Layout {
  key: string;
  plots: Plot[];
  dwellings: number[];
  extent: number;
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
  readonly movers: Movers;

  constructor(private sim: Simulation) {
    this.movers = new Movers(sim);
  }

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    this.layouts.clear();
    this.movers.setSimulation(sim);
  }

  /** Village plan: dwellings on a jittered sunflower spiral, communal buildings at the heart. */
  private layoutFor(s: Settlement): Layout {
    const b = s.buildings;
    const key = `${b.join(',')}|${s.nomadic ? 1 : 0}`;
    const cached = this.layouts.get(s.id);
    if (cached && cached.key === key) return cached;
    const world = this.sim.world;
    const ci = Math.round(s.y) * world.w + (((Math.round(s.x) % world.w) + world.w) % world.w);
    const arid = world.precip(ci) < 380 && world.tempMean(ci) > 12;
    const cold = world.tempMean(ci) < 5;
    const plots: Plot[] = [];
    const dwellings: number[] = [];
    const seedBase = s.placeId * 7919;
    const add = (kind: number, size: number, height: number, rgb: [number, number, number], slot: number, dwelling: boolean, spacing: number): void => {
      const j1 = hashFloat(seedBase, slot, 1);
      const j2 = hashFloat(seedBase, slot, 2);
      const rad = spacing * Math.sqrt(slot + 0.6) * 0.66 * (0.9 + 0.2 * j1);
      const ang = slot * 2.39996 + (j2 - 0.5) * 0.9;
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
  build(cam: Camera, animTime: number, opts: { showLabels: boolean; night: (x: number, y: number) => number }): void {
    this.movers.build(cam, animTime, cam.zoom, opts.night(cam.x, cam.y));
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
          this.labels.push({ x: pos.x, y: pos.y, text: s.name, sub: zoom >= 6 ? `${Math.round(pop).toLocaleString('pt-BR')} hab.` : '', rank, kind: 'settlement', id: s.id });
        }
      }

      // ── fire light: visible from far away at night ──
      if (hasFire && !pos.moving) {
        const lights = s.nomadic ? 0.05 : 0.05 + Math.min(0.5, Math.sqrt(pop) * 0.004);
        if (zoom >= 3 || night > 0.3) {
          const size = zoom >= ZOOM_BUILDINGS ? 0.07 : lights + 0.1;
          this.glow.push(pos.x, pos.y, size, 0, Sprite.FIRE, s.id, 0, 0, 1.0, 0.55, 0.2, (0.25 + 0.75 * night) * (zoom >= ZOOM_BUILDINGS ? 1 : 0.8));
        }
      }

      if (zoom < ZOOM_BUILDINGS) continue;
      // Towns are drawn by the terrain shader (streets and roofs) and their people by Movers.
      if (s.urbanTiles > 0) continue;

      // ── buildings ──
      const layout = this.layoutFor(s);
      if (!pos.moving) {
        const fade = Math.min(1, (zoom - ZOOM_BUILDINGS) / 6 + 0.35);
        for (const pl of layout.plots) {
          this.solid.push(pos.x + pl.dx, pos.y + pl.dy, pl.size, pl.rot, pl.kind, s.id, pl.height, 0, pl.r, pl.g, pl.b, fade);
        }
        this.drawnBuildings += layout.plots.length;
        // Hearth glow inside the village at night once people master fire.
        if (hasFire && night > 0.2 && era >= 1) {
          const n = Math.min(layout.dwellings.length, 40);
          for (let k = 0; k < n; k++) {
            const pl = layout.plots[layout.dwellings[(k * 7) % layout.dwellings.length]];
            this.glow.push(pos.x + pl.dx, pos.y + pl.dy, 0.03, 0, Sprite.GLOW, k, 0, 0, 1.0, 0.6, 0.25, 0.35 * night);
          }
        }
      }

      if (zoom < ZOOM_PEOPLE) continue;

      // ── people ──
      const members = s.members;
      const nDw = layout.dwellings.length;
      const personSize = 0.023;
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
        let x = hx;
        let y = hy;
        const job = p.job[i];
        const asleep = night > 0.6;
        if (!pos.moving && !asleep) {
          // Daily round: out to the work place, linger, back home.
          const period = 22 + hashFloat(uid, 3, 5) * 14;
          const t = animTime / period + hashFloat(uid, 4, 5);
          const cycle = Math.floor(t);
          const ph = t - cycle;
          let range: number;
          let inner: number;
          if (age < 5) { range = 0.12; inner = 0; }
          else if (age < 13 || age > 62) { range = 0.5; inner = 0.05; }
          else if (job === Job.HUNTER) { range = 5.5; inner = 1.8; }
          else if (job === Job.FORAGER || job === Job.WOODCUTTER) { range = 3.6; inner = 0.8; }
          else if (job === Job.FISHER || job === Job.HERDER) { range = 3; inner = 0.6; }
          else if (job === Job.FARMER || job === Job.MINER) { range = 2.2; inner = 0.5; }
          else { range = layout.extent + 0.15; inner = 0; }
          const a = hashFloat(uid, cycle, 6) * Math.PI * 2;
          const d = inner + (range - inner) * Math.sqrt(hashFloat(uid, cycle, 7));
          let tx = hx + Math.cos(a) * d;
          let ty = hy + Math.sin(a) * d;
          // Do not walk on water: shorten the trip until the target is on land.
          for (let k = 0; k < 3; k++) {
            const tyi = Math.round(ty);
            const ti = tyi * world.w + ((((Math.round(tx)) % world.w) + world.w) % world.w);
            if (tyi >= 0 && tyi < world.h && !world.isWater(ti)) break;
            tx = hx + (tx - hx) * 0.45;
            ty = hy + (ty - hy) * 0.45;
          }
          let k: number;
          if (ph < 0.3) k = ph / 0.3;
          else if (ph < 0.62) k = 1;
          else if (ph < 0.92) k = 1 - (ph - 0.62) / 0.3;
          else k = 0;
          k = k * k * (3 - 2 * k);
          x = hx + (tx - hx) * k;
          y = hy + (ty - hy) * k;
          if (ph >= 0.3 && ph < 0.62) {
            // Busy at the work place.
            x += Math.sin(animTime * 0.9 + uid) * 0.03;
            y += Math.cos(animTime * 0.7 + uid * 1.3) * 0.03;
          }
        }
        if (zoom >= 45) {
          this.movers.pushVillager(x, y, Math.max(0.028, Math.min(0.075, 26 / zoom)), animTime, i, era);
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

    // City people drawn by the movers are clickable too.
    for (const q of this.movers.people) this.people.push(q);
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
        if (pol.settlements.length < 3 && pol.stage < 2) continue;
        let popSum = 0;
        for (const sid of pol.settlements) {
          const s = sim.settlements[sid];
          if (s && s.alive) popSum += s.population();
        }
        this.labels.push({ x: cap.x, y: cap.y - 1.6 - 3 / Math.max(1, zoom), text: polityDisplayName(pol).toUpperCase(), sub: '', rank: 3 + Math.log10(popSum + 10) + pol.stage, kind: 'polity', id: pol.id, color: pol.color });
      }
    }
  }
}
