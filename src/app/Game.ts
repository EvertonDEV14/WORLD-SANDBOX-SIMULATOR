import { clamp, mod } from '../core/math';
import { Camera } from '../render/Camera';
import { MapMode, Renderer } from '../render/Renderer';
import { Sprite } from '../render/SpritePass';
import { BIOMES } from '../world/biomes';
import { DEPOSITS } from '../world/resources';
import type { World } from '../world/World';
import { yearFrac } from '../sim/Clock';
import { climateSpell, earthquake, eruption, flood, ignite, meteor, storm } from '../sim/disasters';
import { addSpring, applyBrush, createVillage, nearestSettlement, scatterMinerals, protectArea, rehydrate, spawnAnimals, stampTerrain, type BrushOp } from '../sim/powers';
import { erasePerson, eraseSettlement, isNation, orderMove, relocatePeople, spawnHuman, batchPoints } from '../sim/sandbox';
import { saveGame } from '../sim/save';
import type { Simulation } from '../sim/Simulation';
import { Tech, eraOf } from '../sim/tech';
import { flagImage } from '../ui/flags';
import { ArmyMode, atWar, warArrows, type WarArrow } from '../sim/armies';
import { Sky, snowVisibility, spawnSystem, spawnTornado, stormAtPoint, strikeLightning } from '../sim/meteo';
import { SoundScape, type SoundEnv } from './Audio';
import { radiationAt } from '../sim/energy';
import { satellitesInOrbit } from '../sim/space';
import { PFlag } from '../sim/People';
import { Trip, agentAt } from '../sim/living';
import { Scene, type Label } from './Scene';

export type ToolId =
  | 'inspect' | 'selectPerson' | 'selectCountry' | 'human' | 'erasePerson' | 'eraseCity' | 'relocate'
  | BrushOp | 'spring' | 'deposit' | 'band' | 'village' | 'protect' | 'unprotect' | 'animal'
  | 'quake' | 'eruption' | 'meteor' | 'fire' | 'flood' | 'storm' | 'epidemic' | 'drought' | 'rains' | 'coldwave' | 'heatwave'
  | 'tornado' | 'blizzard' | 'lightning'
  | 'continent' | 'island' | 'mountain' | 'plain' | 'beach' | 'lake' | 'peninsula';

const BRUSH_TOOLS = new Set<string>(['raise', 'lower', 'smooth', 'forest', 'clear', 'fertile', 'barren', 'warm', 'cool', 'wet', 'dry']);
const TERRAIN_TOOLS = new Set<string>(['raise', 'lower', 'smooth']);

export type LayerId = 'natural' | 'biomes' | 'temperature' | 'precipitation' | 'altitude' | 'political' | 'fertility' | 'resources' | 'population';

export interface Selection {
  kind: 'person' | 'settlement' | 'polity' | 'tile' | 'animal' | 'company' | 'club';
  id: number;
  x: number;
  y: number;
}

/** Simulated days per real second for each speed step. */
export const SPEEDS = [0, 1 / 24, 1, 30, 365, 3650];
export const SPEED_LABELS = ['Pausa', '1 hora/s', '1 dia/s', '1 mês/s', '1 ano/s', '10 anos/s'];

/**
 * The running game: owns the world, the simulation, the renderer and the camera, advances time
 * within a per-frame budget and translates player input into god powers.
 */
export class Game {
  readonly renderer: Renderer;
  readonly camera: Camera;
  readonly scene: Scene;
  world: World;
  sim: Simulation;

  speedIndex = 2;
  private lastRunning = 2;
  tool: ToolId = 'inspect';
  brushRadius = 6;
  brushStrength = 0.5;
  /** Mineral the brush scatters (−1: whatever the terrain favours, 0: remove). */
  depositType = -1;
  villagePop = 200;
  bandSize = 30;
  animalSpecies = 0;
  animalCount = 4;
  layer: LayerId = 'natural';
  showBorders = true;
  showClouds = true;
  showLabels = true;
  dayNight = true;
  /** War symbols on the map: who attacks whom, crowns over rulers, swords on countries at war. */
  showWarArrows = true;
  /** Weather systems, rain, snow, lightning and tornadoes drawn over the map. */
  showWeather = true;
  /** Exclusion zones of nuclear accidents. */
  showRadiation = true;
  /** Map symbols and layers the player chose, kept in this browser. */
  saveDisplay(): void {
    try {
      localStorage.setItem('ws-display', JSON.stringify({ showWarArrows: this.showWarArrows, showCrowns: this.showCrowns, showWarSwords: this.showWarSwords, showWeather: this.showWeather, showRadiation: this.showRadiation, showBorders: this.showBorders, showClouds: this.showClouds, showLabels: this.showLabels, dayNight: this.dayNight }));
    } catch {
      // Storage blocked: the choice lasts this session only.
    }
  }

  private loadDisplay(): void {
    try {
      const raw = localStorage.getItem('ws-display');
      if (!raw) return;
      const d = JSON.parse(raw) as Record<string, unknown>;
      for (const k of ['showWarArrows', 'showCrowns', 'showWarSwords', 'showWeather', 'showRadiation', 'showBorders', 'showClouds', 'showLabels', 'dayNight'] as const) if (typeof d[k] === 'boolean') this[k] = d[k] as boolean;
    } catch {
      // Defaults then.
    }
  }

  /** The sound of the world (procedural, Web Audio). */
  readonly sound = new SoundScape();
  private soundTimer = 0;
  private camNight = 0;
  showCrowns = true;
  showWarSwords = true;
  selection: Selection | null = null;

  /** Measured simulation rate (days per real second). */
  daysPerSecond = 0;
  fps = 60;
  cursor = { x: 0, y: 0, inside: false };

  onSelect: (sel: Selection | null) => void = () => {};
  onToast: (msg: string) => void = () => {};
  onToolUsed: () => void = () => {};

  private acc = 0;
  /** Time of day at longitude 0 (fraction of the current day). */
  get dayFraction(): number {
    return mod(this.acc, 1);
  }
  private sunMix = 0;
  private animTime = 0;
  private lastFrame = 0;
  private running = false;
  private raf = 0;
  private lastPalette = -1;
  /** Month (or palette change) the per-settlement shader data was last uploaded for. */
  private lastCityInfo = '';
  private overlayStamp = 0;
  private overlayLayer: LayerId | null = null;
  private effectStart = new Map<number, number>();
  private rehydrateTimer = 0;
  private lastBrush = 0;
  private labelCtx: CanvasRenderingContext2D;
  private placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  private minimapImage: ImageData | null = null;
  minimapDirty = true;

  /** Continuous creation of people while SHIFT and the button are held (like an autoclicker). */
  /** Batches of humans being created with SHIFT + click: 100 people over about 1.5 s. */
  private spawnBatches: { points: [number, number][]; start: number; done: number; made: number; crowd: number }[] = [];
  /** People picked by the player (uids), many at once with the person-selection tool. */
  picked = new Set<number>();
  /** Called whenever the set of picked people changes. */
  onPicked: () => void = () => {};
  /** Box being dragged with the person-selection tool (screen pixels). */
  private boxSel: { x0: number; y0: number; x1: number; y1: number } | null = null;

  // Pointer state.
  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; t: number; button: number } | null = null;
  private dragged = false;
  private pinch: { dist: number; mx: number; my: number } | null = null;
  private keys = new Set<string>();

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly labelCanvas: HTMLCanvasElement,
    world: World,
    sim: Simulation,
  ) {
    this.world = world;
    this.sim = sim;
    this.renderer = new Renderer(canvas);
    this.renderer.setWorld(world);
    this.camera = new Camera(world.w, world.h);
    this.scene = new Scene(sim);
    const ctx = labelCanvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível.');
    this.labelCtx = ctx;
    this.resize();
    this.camera.fit();
    this.attachInput();
    this.loadDisplay();
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.rehydrateTimer);
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    this.camera.setViewport(w, h);
    this.renderer.resize(w, h, dpr);
    const lr = Math.min(dpr, 2);
    this.labelCanvas.width = Math.round(w * lr);
    this.labelCanvas.height = Math.round(h * lr);
  }

  // ───────────────────────────── time ─────────────────────────────

  setSpeed(i: number): void {
    this.speedIndex = clamp(i, 0, SPEEDS.length - 1);
    if (this.speedIndex > 0) this.lastRunning = this.speedIndex;
  }

  togglePause(): void {
    this.setSpeed(this.speedIndex === 0 ? this.lastRunning : 0);
  }

  /** Advances a fixed number of days while paused. */
  stepDays(days: number): void {
    for (let d = 0; d < days; d++) this.sim.stepDay();
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    const speed = SPEEDS[this.speedIndex];

    // ── simulate within a time budget so the picture never stalls ──
    let steps = 0;
    if (speed > 0) {
      this.acc += speed * dt;
      // At fast speeds the simulation gets a share of each frame; on machines where drawing is
      // slow (long frames) that share grows, so history still moves at a good pace.
      const budget = speed >= 30 ? clamp(dt * 1000 * 0.6, 13, 45) : 7;
      const t0 = performance.now();
      while (this.acc >= 1) {
        this.sim.stepDay();
        this.acc -= 1;
        steps++;
        if ((steps & 3) === 0 && performance.now() - t0 > budget) break;
      }
      // If the machine cannot keep up, do not build an ever-growing backlog.
      const maxBacklog = Math.max(2, speed * 0.2);
      if (this.acc > maxBacklog) this.acc = maxBacklog;
      this.animTime += dt;
    }
    this.runSpawnBatches(now);
    const rate = dt > 0 ? steps / dt : 0;
    this.daysPerSecond += (rate - this.daysPerSecond) * (speed >= 30 ? 0.08 : 0.3);

    // ── camera ──
    const pan = 620;
    let vx = 0;
    let vy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) vx -= pan;
    if (this.keys.has('d') || this.keys.has('arrowright')) vx += pan;
    if (this.keys.has('w') || this.keys.has('arrowup')) vy -= pan;
    if (this.keys.has('s') || this.keys.has('arrowdown')) vy += pan;
    this.camera.setVelocity(vx, vy);
    this.camera.update(dt);

    // ── lighting mode: real day/night only when time flows slowly enough to enjoy it ──
    const slow = this.speedIndex === 1 || (this.speedIndex === 0 && this.lastRunning === 1);
    const targetSun = this.dayNight && slow ? 1 : 0;
    this.sunMix += (targetSun - this.sunMix) * Math.min(1, dt * 2.5);
    const dayFraction = mod(this.acc, 1);
    const yf = yearFrac(this.sim.day);

    this.syncPalette();
    this.syncCityInfo();
    this.syncOverlay(now);

    // ── scene ──
    const decl = 0.4091 * Math.sin((yf - 0.2192) * Math.PI * 2);
    const sunMix = this.sunMix;
    const world = this.world;
    const night = (x: number, y: number): number => {
      if (sunMix < 0.02) return 0;
      const lon = (x / world.w) * Math.PI * 2;
      const lat = (0.5 - y / world.h) * Math.PI;
      const hourA = Math.PI * 2 * (dayFraction - 0.5) + lon;
      const up = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourA);
      const dayAmt = clamp((up + 0.1) / 0.22, 0, 1);
      return (1 - dayAmt) * sunMix;
    };
    this.scene.build(this.camera, this.animTime, { showLabels: this.showLabels, night, picked: this.picked, dayFraction });
    this.addEffects(now);
    if (this.showWeather) this.addWeather(now);

    // ── selection ring and brush cursor ──
    let select: { x: number; y: number; radius: number; alpha: number } | null = null;
    const sel = this.selection;
    if (sel) {
      if (sel.kind === 'settlement') {
        const s = this.sim.settlements[sel.id];
        if (s && s.alive) {
          const pos = s.position(this.sim.day);
          select = { x: pos.x, y: pos.y, radius: Math.max(0.5, 0.3 + Math.sqrt(s.buildingCount()) * 0.09), alpha: 1 };
          sel.x = pos.x;
          sel.y = pos.y;
        }
      } else if (sel.kind === 'person') {
        const pp = this.scene.people.find((q) => q.uid === sel.id);
        if (pp) {
          select = { x: pp.x, y: pp.y, radius: 0.06, alpha: 1 };
          sel.x = pp.x;
          sel.y = pp.y;
        } else {
          const slot = this.sim.people.slotOf(sel.id);
          const s = slot >= 0 ? this.sim.settlements[this.sim.people.settlement[slot]] : null;
          if (s) {
            const pos = s.position(this.sim.day);
            select = { x: pos.x, y: pos.y, radius: 0.5, alpha: 0.7 };
            sel.x = pos.x;
            sel.y = pos.y;
          }
        }
      } else if (sel.kind === 'tile') {
        select = { x: sel.x + 0.5, y: sel.y + 0.5, radius: 0.55, alpha: 0.8 };
      } else if (sel.kind === 'animal') {
        const a = this.sim.animals;
        const i = a.slotOf(sel.id);
        if (i >= 0) {
          sel.x = a.x[i];
          sel.y = a.y[i];
          select = { x: sel.x, y: sel.y, radius: 0.08, alpha: 1 };
        }
      }
    }
    const camNight = night(this.camera.x, this.camera.y);
    this.camNight = camNight;
    if (now - this.soundTimer > 220) {
      this.soundTimer = now;
      this.sound.update(this.soundEnv());
    }
    const pixLight: [number, number, number] = [1.0 - 0.72 * camNight, 1.0 - 0.68 * camNight, 1.0 - 0.5 * camNight];
    let cursor: { x: number; y: number; radius: number; alpha: number } | null = null;
    if (this.cursor.inside && this.tool !== 'inspect') {
      cursor = { x: this.cursor.x, y: this.cursor.y, radius: this.toolRadius(), alpha: 0.9 };
    }

    const mode =
      this.layer === 'natural' ? MapMode.NATURAL
      : this.layer === 'biomes' ? MapMode.BIOMES
      : this.layer === 'temperature' ? MapMode.TEMPERATURE
      : this.layer === 'precipitation' ? MapMode.PRECIPITATION
      : this.layer === 'altitude' ? MapMode.ALTITUDE
      : this.layer === 'political' ? MapMode.POLITICAL
      : this.layer === 'resources' ? MapMode.RESOURCES
      : MapMode.OVERLAY;

    this.renderer.render(
      this.camera,
      {
        time: now / 1000,
        dayFraction,
        yearFraction: yf,
        sunMix: this.sunMix,
        mode,
        overlayAlpha: 0.82,
        cursor,
        select,
        clouds: this.showClouds && this.layer === 'natural' ? 0.75 : 0,
        snow: snowVisibility(this.sim.config.weather),
        borders: this.showBorders ? (this.layer === 'political' ? 1 : 0.8) : 0,
        cityLight: this.sim.firstTech[Tech.FIRE] > 0 ? 0.3 + 0.12 * this.sim.worldEra : 0,
        pixLight: pixLight,
        pixNight: camNight,
      },
      [this.scene.solid, this.scene.glow],
      [this.scene.movers.ground, this.scene.movers.upright, this.scene.movers.air],
    );
    this.drawLabels();
  }

  // ───────────────────────────── view helpers ─────────────────────────────

  /** What the camera sees, for the sound of the world. */
  private soundEnv(): SoundEnv {
    const cam = this.camera;
    const world = this.world;
    const sim = this.sim;
    const r = Math.min(cam.halfW(), 40) * 0.4;
    let land = 0;
    let water = 0;
    let forest = 0;
    let river = 0;
    for (let k = 0; k < 9; k++) {
      const x = cam.x + ((k % 3) - 1) * r;
      const y = clamp(cam.y + (Math.floor(k / 3) - 1) * r, 0, world.h - 1);
      const i = world.idx(Math.floor(mod(x, world.w)), Math.floor(y));
      if (world.isWater(i)) water++;
      else {
        land++;
        forest += world.forest(i);
        if (world.river[i * 2 + 1] > 60) river++;
      }
    }
    // Weather overhead.
    let rain = 0;
    let snow = 0;
    for (const c of sim.meteo.cells) {
      const d = world.dist(c.x, c.y, cam.x, cam.y);
      if (d >= c.radius) continue;
      const f = c.intensity * (1 - d / c.radius);
      if (c.kind === Sky.SNOW || c.kind === Sky.BLIZZARD) snow = Math.max(snow, f);
      else if (c.kind !== Sky.WIND) rain = Math.max(rain, f);
    }
    // Towns, armies, fires and tornadoes in view.
    let pop = 0;
    let era = 0;
    let building = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive || !cam.isVisible(s.x, s.y, 2)) continue;
      pop += s.population() * s.urbanScale;
      const e = eraOf(s.tech);
      if (e > era) era = e;
      if (s.damage > 0.02) building++;
    }
    const close = clamp((cam.zoom - 6) / 40, 0, 1);
    const crowd = clamp((Math.log10(1 + pop) / 6) * close, 0, 1);
    let battles = 0;
    let gunpowder = false;
    for (const g of sim.armies) {
      if ((g.mode === ArmyMode.BATTLE || g.mode === ArmyMode.SIEGE) && cam.isVisible(g.x, g.y, 3)) {
        battles++;
        const pol = sim.polities[g.country];
        const capital = pol ? sim.settlements[pol.capital] : null;
        if (capital && capital.tech[Tech.GUNPOWDER]) gunpowder = true;
      }
    }
    let fires = 0;
    let n = 0;
    for (const i of sim.fires.keys()) {
      if (n++ > 400) break;
      if (cam.isVisible(i % world.w, Math.floor(i / world.w), 1)) fires++;
    }
    let tornado = 0;
    for (const t of sim.meteo.tornadoes) if (t.alive) tornado = Math.max(tornado, clamp(1 - world.dist(t.x, t.y, cam.x, cam.y) / Math.max(8, cam.halfW()), 0, 1));
    return {
      zoom: cam.zoom,
      land: land / 9,
      coast: land > 0 && water > 0 ? 1 : 0,
      forest: land > 0 ? forest / land : 0,
      river: river > 0 ? 1 : 0,
      night: this.camNight,
      rain,
      storm: stormAtPoint(sim, cam.x, cam.y),
      snow,
      crowd,
      traffic: era >= 9 ? crowd : 0,
      industry: era >= 9 ? crowd * 0.7 : 0,
      era,
      battles,
      gunpowder,
      fires: Math.min(10, fires),
      building: Math.min(5, building) * close,
      tornado,
    };
  }

  /** Sends the picked people to a point (walking in a living world). Returns true if anyone went. */
  orderPicked(x: number, y: number): boolean {
    const slots = this.pickedSlots();
    const r = orderMove(this.sim, slots, x, y);
    if (r.moved === 0) {
      this.onToast(slots.length === 0 ? 'Ninguém selecionado.' : r.reason === 'water' && r.blocked === 0 ? 'Ninguém pôde ir para lá: escolha terra firme.' : 'Ninguém pôde ir: sem barcos para atravessar a água (ou estão em campanha militar).');
      return false;
    }
    const who = `${r.moved} ${r.moved === 1 ? 'pessoa' : 'pessoas'}`;
    const extra = r.blocked > 0 ? ` (${r.blocked} não puderam ir)` : '';
    const days = Math.max(1, r.days);
    this.orderMark = { x, y, start: performance.now() };
    this.onToast(r.walking ? `${who} a caminho ${r.to ? `de ${r.to.name}` : 'do lugar escolhido, onde fundarão uma comunidade'}: chegam em até ${days} ${days === 1 ? 'dia' : 'dias'}${extra}.` : `${who} ${r.moved === 1 ? 'mudou-se' : 'mudaram-se'} para ${r.to ? r.to.name : 'o lugar escolhido'}${extra}.`);
    return true;
  }

  /** Where the last move order was given (a marker blinks there for a moment). */
  orderMark: { x: number; y: number; start: number } | null = null;

  /** Radius (tiles) of the area the current tool acts on. */
  toolRadius(): number {
    const t = this.tool;
    if (BRUSH_TOOLS.has(t)) return t === 'warm' || t === 'cool' || t === 'wet' || t === 'dry' ? Math.max(this.brushRadius, this.world.cell * 1.5) : this.brushRadius;
    if (t === 'deposit') return Math.max(1, this.brushRadius * 0.35);
    if (t === 'quake') return 6 * Math.pow(Math.max(0.2, this.quakeMagnitude() - 4.5), 1.3);
    if (t === 'meteor') return 7 + this.meteorSize() * 9;
    if (t === 'eruption') return 14 + 22 * this.brushStrength;
    if (t === 'flood' || t === 'storm') return Math.max(6, this.brushRadius * 1.6);
    if (t === 'drought' || t === 'rains' || t === 'coldwave' || t === 'heatwave') return Math.max(14, this.brushRadius * 4);
    if (t === 'band') return 7.5;
    if (t === 'village') return 7;
    if (t === 'protect' || t === 'unprotect') return this.brushRadius;
    // The shaping tools show the size of what they make.
    if (t === 'continent') return clamp(this.brushRadius * 4, 30, 160);
    if (t === 'island' || t === 'mountain') return clamp(this.brushRadius * (t === 'island' ? 1.4 : 1.2), 4, 40);
    if (t === 'plain' || t === 'beach' || t === 'lake' || t === 'peninsula') return this.brushRadius;
    if (t === 'animal') return 1.2;
    return 1;
  }

  quakeMagnitude(): number {
    return 5.5 + this.brushStrength * 3.3;
  }

  meteorSize(): number {
    return 0.5 + this.brushStrength * 2.5;
  }

  /** Per-settlement data the shaders read (electric grid), refreshed every month of game time. */
  private syncCityInfo(): void {
    const key = `${Math.floor(this.sim.day / 30)}:${this.sim.paletteVersion}`;
    if (key === this.lastCityInfo) return;
    this.lastCityInfo = key;
    const data = new Uint8Array(256 * 256 * 4);
    for (const s of this.sim.settlements) {
      if (!s || !s.alive) continue;
      data[s.id * 4] = Math.round(s.power * 255);
    }
    this.renderer.setCityInfo(data);
  }

  private syncPalette(): void {
    if (this.lastPalette === this.sim.paletteVersion) return;
    this.lastPalette = this.sim.paletteVersion;
    const data = new Uint8Array(256 * 256 * 4);
    // Only nations have a colour and frontiers: camps and lone villages are not countries yet.
    const nation = new Map<number, boolean>();
    for (const s of this.sim.settlements) {
      if (!s || !s.alive) continue;
      const pol = this.sim.polities[s.polity];
      if (!pol) continue;
      let isN = nation.get(pol.id);
      if (isN === undefined) nation.set(pol.id, (isN = isNation(this.sim, pol)));
      if (!isN) continue;
      const o = s.id * 4;
      data[o] = pol.color[0];
      data[o + 1] = pol.color[1];
      data[o + 2] = pol.color[2];
      data[o + 3] = 255;
    }
    this.renderer.setPalette(data);
    // Provinces: a distinct shade per province (used for the dashed inner frontiers).
    const prov = new Uint8Array(256 * 256 * 4);
    for (const s of this.sim.settlements) {
      if (!s || !s.alive || s.province <= 0) continue;
      const o = s.id * 4;
      const h = (s.province * 2654435761) >>> 0;
      prov[o] = h & 255;
      prov[o + 1] = (h >>> 8) & 255;
      prov[o + 2] = (h >>> 16) & 255;
      prov[o + 3] = 255;
    }
    this.renderer.setProvincePalette(prov);
  }

  /** CPU-built map layers (fertility, resources, population) uploaded as an overlay texture. */
  private syncOverlay(now: number): void {
    const layer = this.layer;
    if (layer !== 'fertility' && layer !== 'population') {
      this.overlayLayer = null;
      return;
    }
    const refresh = layer === 'population' ? 2500 : 6000;
    if (this.overlayLayer === layer && now - this.overlayStamp < refresh) return;
    this.overlayLayer = layer;
    this.overlayStamp = now;
    const world = this.world;
    if (layer === 'population') {
      const gw = 512;
      const gh = 256;
      const grid = new Float32Array(gw * gh);
      const sx = gw / world.w;
      for (const s of this.sim.settlements) {
        if (!s || !s.alive) continue;
        const pop = s.population();
        const r = Math.max(1.5, s.radius * sx);
        const ri = Math.ceil(r);
        const cx = Math.round(s.x * sx);
        const cy = Math.round(s.y * sx);
        let wsum = 0;
        for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) wsum += Math.exp(-(dx * dx + dy * dy) / (r * r * 0.5));
        for (let dy = -ri; dy <= ri; dy++) {
          const y = cy + dy;
          if (y < 0 || y >= gh) continue;
          for (let dx = -ri; dx <= ri; dx++) {
            grid[y * gw + mod(cx + dx, gw)] += (pop * Math.exp(-(dx * dx + dy * dy) / (r * r * 0.5))) / wsum;
          }
        }
      }
      const data = new Uint8Array(gw * gh * 4);
      const cell = (world.w / gw) * (world.w / gw);
      for (let i = 0; i < gw * gh; i++) {
        const density = grid[i] / cell; // people per tile
        if (density <= 0.005) continue;
        const t = clamp(Math.log10(density * 20 + 1) / 4, 0, 1);
        data[i * 4] = Math.round(255 * Math.min(1, 0.35 + t * 1.1));
        data[i * 4 + 1] = Math.round(255 * (0.85 - 0.75 * t));
        data[i * 4 + 2] = Math.round(255 * (0.25 - 0.2 * t));
        data[i * 4 + 3] = Math.round(255 * Math.min(1, 0.35 + t));
      }
      this.renderer.setOverlay(gw, gh, data, true);
      return;
    }
    // Per-tile layers at half resolution for very large worlds.
    const step = world.w > 2048 ? 2 : 1;
    const gw = world.w / step;
    const gh = world.h / step;
    const data = new Uint8Array(gw * gh * 4);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * step * world.w + x * step;
        const o = (y * gw + x) * 4;
        if (layer === 'fertility') {
          if (world.isWater(i)) continue;
          const f = world.fertility[i] / 255;
          data[o] = Math.round(190 - 150 * f);
          data[o + 1] = Math.round(120 + 100 * f);
          data[o + 2] = Math.round(70 - 20 * f);
          data[o + 3] = 235;
        } else {
          const dep = world.deposit[i * 2];
          if (dep === 0) continue;
          const c = DEPOSITS[dep].color;
          data[o] = c[0];
          data[o + 1] = c[1];
          data[o + 2] = c[2];
          data[o + 3] = 255;
        }
      }
    }
    this.renderer.setOverlay(gw, gh, data, layer === 'fertility');
  }

  private addEffects(now: number): void {
    // Smoke of gunpowder (or dust of older battles) over armies fighting.
    for (const g of this.sim.armies) {
      if (g.mode !== ArmyMode.BATTLE && g.mode !== ArmyMode.SIEGE) continue;
      if (!this.camera.isVisible(g.x, g.y, 2)) continue;
      const pol = this.sim.polities[g.country];
      const cap = pol ? this.sim.settlements[pol.capital] : null;
      const powder = !!cap && cap.tech[Tech.GUNPOWDER] > 0;
      for (let k = 0; k < 5; k++) {
        const ph = mod(now / 1000 * 0.55 + k * 0.2 + g.id * 0.13, 1);
        const ox = Math.sin(g.id * 3.1 + k * 2.3) * 0.45;
        const oy = Math.cos(g.id * 1.7 + k * 1.9) * 0.25;
        const c = powder ? 0.72 : 0.6;
        this.scene.solid.push(g.x + ox, g.y + oy - ph * 0.5, 0.2 + ph * 0.6, 0, Sprite.SMOKE, g.id * 8 + k, 0, 0, c, c * (powder ? 1 : 0.9), c * (powder ? 1 : 0.75), 0.5 * (1 - ph));
      }
    }
    const DUR = 3200;
    for (const e of this.sim.effects) {
      let start = this.effectStart.get(e.id);
      if (start === undefined) {
        // Only animate effects that have just happened (not ones loaded from the past).
        if (this.sim.day - e.day > 40) continue;
        start = now;
        this.effectStart.set(e.id, start);
        // What it sounds like, if it happens in view.
        if (this.camera.isVisible(e.x, e.y, e.radius + 4)) {
          if (e.kind === 'meteor' || e.kind === 'eruption') this.sound.boom(e.kind === 'meteor' ? 1.4 : 1);
          else if (e.kind === 'quake') this.sound.rumble();
          else if (e.kind === 'launch') this.sound.roar();
          else if (e.kind === 'battle' && this.camera.zoom < 30) this.sound.boom(0.4);
        }
        if (this.effectStart.size > 200) {
          const firstKey = this.effectStart.keys().next().value;
          if (firstKey !== undefined) this.effectStart.delete(firstKey);
        }
      }
      const t = (now - start) / DUR;
      if (t < 0 || t > 1) continue;
      // Up close, battles show their soldiers and smoke rather than a ring.
      if (e.kind === 'battle' && this.camera.zoom > 30) continue;
      if (e.kind === 'launch') {
        // A rocket climbs from the pad: flame at its tail, a column of smoke below.
        const rise = this.launchHeight() * Math.pow(t, 1.6);
        for (let k = 0; k < 12; k++) {
          const f = k / 12;
          const h = rise * f;
          const age = 1 - f;
          this.scene.solid.push(e.x + Math.sin(k * 1.7 + e.id) * 0.08 * age, e.y - h, (0.4 + 0.9 * age) * (1 + rise * 0.05), 0, Sprite.SMOKE, e.id * 16 + k, 0, 0, 0.95, 0.95, 0.93, 0.75 * (1 - t * 0.5));
        }
        this.scene.glow.push(e.x, e.y - rise + 0.15, 0.9, 0, Sprite.GLOW, e.id, 0, 0, 1, 0.7, 0.3, 1.4 * (1 - t * 0.5));
        continue;
      }
      const size = e.radius / 1.9;
      const col: [number, number, number] =
        e.kind === 'quake' ? [0.95, 0.85, 0.6] : e.kind === 'meteor' ? [1, 0.7, 0.35] : e.kind === 'eruption' ? [1, 0.45, 0.2] : e.kind === 'storm' ? [0.85, 0.92, 1] : e.kind === 'flood' ? [0.45, 0.7, 1] : [1, 0.9, 0.5];
      this.scene.solid.push(e.x, e.y, size, 0, Sprite.RING, e.id, 0, t, col[0], col[1], col[2], 0.9);
      if (e.kind === 'quake' || e.kind === 'storm') this.scene.solid.push(e.x, e.y, size, 0, Sprite.RING, e.id, 0, mod(t * 1.7, 1), col[0], col[1], col[2], 0.5);
      if (e.kind === 'meteor' || e.kind === 'eruption') {
        const flash = Math.max(0, 1 - t * 2.2);
        this.scene.glow.push(e.x, e.y, e.kind === 'meteor' ? e.radius * 0.8 : 5, 0, Sprite.GLOW, e.id, 0, 0, 1, 0.75, 0.4, flash * 1.5);
        this.scene.solid.push(e.x, e.y - 1.5 * t * 3, 4 + 6 * t, 0, Sprite.SMOKE, e.id, 0, 0, 0.25, 0.23, 0.22, 0.7 * (1 - t));
      }
    }
  }

  // ───────────────────────────── labels ─────────────────────────────

  private drawLabels(): void {
    const ctx = this.labelCtx;
    const ratio = this.labelCanvas.width / Math.max(1, this.camera.viewW);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, this.camera.viewW, this.camera.viewH);
    // The box being dragged by the person-selection tool.
    const box = this.boxSel;
    if (box && this.dragged) {
      ctx.fillStyle = 'rgba(244, 197, 66, 0.12)';
      ctx.strokeStyle = 'rgba(244, 197, 66, 0.95)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      const x = Math.min(box.x0, box.x1);
      const y = Math.min(box.y0, box.y1);
      ctx.fillRect(x, y, Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0));
      ctx.strokeRect(x, y, Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0));
      ctx.setLineDash([]);
    }
    if (this.showWeather) this.drawWeather(ctx);
    if (this.showRadiation && this.sim.radiation.length > 0) this.drawRadiation(ctx);
    this.drawSpace(ctx);
    this.drawOrders(ctx);
    this.drawWarOverlay(ctx);
    if (!this.showLabels) return;
    const labels = this.scene.labels;
    labels.sort((a, b) => b.rank - a.rank);
    this.placed.length = 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    let drawn = 0;
    for (const l of labels) {
      if (drawn > 160) break;
      const sp = this.camera.worldToScreen(l.x, l.y);
      if (sp.x < -80 || sp.x > this.camera.viewW + 80 || sp.y < -30 || sp.y > this.camera.viewH + 30) continue;
      if (l.kind === 'polity') {
        if (this.drawBanner(ctx, l, sp.x, sp.y)) drawn++;
        continue;
      }
      let size: number;
      const weight = 500;
      let offset = 0;
      if (l.kind === 'settlement') {
        size = clamp(10.5 + (l.rank - 1.6) * 2.4, 10.5, 17);
        offset = 13 + Math.min(18, this.camera.zoom * 0.22);
      } else {
        size = 10.5;
        offset = 12;
      }
      ctx.font = `${l.kind === 'ruin' || l.kind === 'volcano' ? 'italic ' : ''}${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.letterSpacing = '0px';
      const w = ctx.measureText(l.text).width;
      const cx = sp.x;
      const cy = sp.y + offset;
      const box = { x0: cx - w / 2 - 3, y0: cy - size * 0.7, x1: cx + w / 2 + 3, y1: cy + size * 0.7 + (l.sub ? 12 : 0) };
      let clash = false;
      for (const pb of this.placed) {
        if (box.x0 < pb.x1 && box.x1 > pb.x0 && box.y0 < pb.y1 && box.y1 > pb.y0) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      this.placed.push(box);
      drawn++;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(8,12,16,0.85)';
      if (l.kind === 'settlement') ctx.fillStyle = 'rgba(245,242,232,0.97)';
      else ctx.fillStyle = 'rgba(214,206,190,0.85)';
      ctx.strokeText(l.text, cx, cy);
      ctx.fillText(l.text, cx, cy);
      // National capitals carry a star, state capitals a diamond.
      if (l.badge) {
        const bx = cx - w / 2 - 9;
        ctx.beginPath();
        if (l.badge === 1) {
          for (let k = 0; k < 10; k++) {
            const r = k % 2 === 0 ? 6 : 2.6;
            const a = -Math.PI / 2 + (k * Math.PI) / 5;
            if (k === 0) ctx.moveTo(bx + Math.cos(a) * r, cy + Math.sin(a) * r);
            else ctx.lineTo(bx + Math.cos(a) * r, cy + Math.sin(a) * r);
          }
          ctx.fillStyle = '#f4c542';
        } else {
          ctx.moveTo(bx, cy - 4.5);
          ctx.lineTo(bx + 4, cy);
          ctx.lineTo(bx, cy + 4.5);
          ctx.lineTo(bx - 4, cy);
          ctx.fillStyle = '#dfe6ee';
        }
        ctx.closePath();
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fill();
        box.x0 -= 14;
      }
      if (l.sub) {
        ctx.font = `400 10px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
        ctx.letterSpacing = '0px';
        ctx.fillStyle = 'rgba(210,214,220,0.9)';
        ctx.strokeText(l.sub, cx, cy + size * 0.5 + 8);
        ctx.fillText(l.sub, cx, cy + size * 0.5 + 8);
      }
      if (l.kind === 'settlement' && this.camera.zoom < 9) {
        // A dot marks the place while buildings are too small to see.
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250,244,225,0.95)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }

  /** Clouds of the weather systems (soft sprites lit by the sun): grey rain, dark storms, white snow, spiralling cyclones. */
  private addWeather(now: number): void {
    const cells = this.sim.meteo.cells;
    if (cells.length === 0) return;
    const cam = this.camera;
    const zoom = cam.zoom;
    // From up close the ground matters more than the clouds above it.
    const fade = zoom < 8 ? 1 : zoom < 40 ? 1 - ((zoom - 8) / 32) * 0.8 : 0.2;
    const tsec = now / 1000;
    for (const c of cells) {
      if (!cam.isVisible(c.x, c.y, c.radius + 2)) continue;
      const n = Math.round(clamp(c.radius * 1.3, 6, 28));
      let r = 0.8;
      let gC = 0.8;
      let b = 0.82;
      let a = 0.35 + 0.45 * c.intensity;
      if (c.kind === Sky.STORM || c.kind === Sky.CYCLONE) {
        r = 0.42;
        gC = 0.44;
        b = 0.5;
        a += 0.1;
      } else if (c.kind === Sky.SNOW || c.kind === Sky.BLIZZARD) {
        r = 0.95;
        gC = 0.97;
        b = 1;
      } else if (c.kind === Sky.WIND) {
        r = 0.78;
        gC = 0.7;
        b = 0.55;
        a *= 0.45;
      }
      for (let k = 0; k < n; k++) {
        const h1 = Math.sin(c.id * 12.9898 + k * 78.233) * 43758.5453;
        const h2 = Math.sin(c.id * 39.3468 + k * 11.135) * 24634.6345;
        const u = h1 - Math.floor(h1);
        const v = h2 - Math.floor(h2);
        let ang = u * Math.PI * 2;
        const rr = Math.sqrt(v) * c.radius * 0.85;
        if (c.kind === Sky.CYCLONE) ang = (k % 3) * ((Math.PI * 2) / 3) + (rr / c.radius) * 4 - tsec * 0.25;
        const x = c.x + Math.cos(ang) * rr + Math.sin(tsec * 0.2 + k) * 0.3;
        const y = c.y + Math.sin(ang) * rr * 0.8;
        const size = c.radius * (0.28 + 0.3 * ((u + v) % 1));
        this.scene.solid.push(x, y, size, 0, Sprite.SMOKE, c.id * 32 + k, 0, 0, r, gC, b, a * fade);
      }
    }
  }

  /** Rain and snow falling under the systems, the day's real lightning and the tornadoes with their tracks. */
  private drawWeather(ctx: CanvasRenderingContext2D): void {
    const sim = this.sim;
    const m = sim.meteo;
    const cam = this.camera;
    const tsec = performance.now() / 1000;
    // ── rain and snow ──
    if (cam.zoom >= 3 && m.cells.length > 0) {
      let budget = 1100;
      ctx.save();
      for (const c of m.cells) {
        if (budget <= 0) break;
        if (c.kind === Sky.WIND || !cam.isVisible(c.x, c.y, c.radius)) continue;
        const sp = cam.worldToScreen(c.x, c.y);
        const R = c.radius * cam.zoom;
        const snow = c.kind === Sky.SNOW || c.kind === Sky.BLIZZARD;
        const count = Math.min(budget, Math.round(Math.min(420, (R * R * 0.0016 + 20) * c.intensity)));
        budget -= count;
        const slant = clamp(c.vx * 0.12, -0.6, 0.6) + (c.kind === Sky.BLIZZARD ? 0.8 : 0);
        ctx.strokeStyle = c.kind === Sky.STORM || c.kind === Sky.CYCLONE ? 'rgba(170,190,220,0.55)' : 'rgba(190,210,235,0.45)';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = 0; k < count; k++) {
          const h1 = Math.sin(c.id * 91.7 + k * 12.3) * 9341.13;
          const h2 = Math.sin(c.id * 17.1 + k * 7.77) * 5133.71;
          const u = h1 - Math.floor(h1);
          const v = h2 - Math.floor(h2);
          const ang = u * Math.PI * 2;
          const rr = Math.sqrt(v) * R;
          const fall = ((tsec * (snow ? 0.25 : 1.6) + u * 7) % 1) * (snow ? 40 : 60);
          const x = sp.x + Math.cos(ang) * rr + fall * slant;
          const y = sp.y + Math.sin(ang) * rr * 0.8 - 30 + fall;
          if (x < 0 || x > cam.viewW || y < 0 || y > cam.viewH) continue;
          if (snow) {
            ctx.moveTo(x + 1.2, y);
            ctx.arc(x, y, 1.2, 0, Math.PI * 2);
          } else {
            ctx.moveTo(x, y);
            ctx.lineTo(x + slant * 6, y + 7);
          }
        }
        if (snow) ctx.fill();
        else ctx.stroke();
      }
      ctx.restore();
    }
    // ── lightning: the strikes of the day, each shown once at its time ──
    if (m.strikes.length > 0) {
      const fast = this.daysPerSecond > 1.5;
      if (this.strikeDay !== m.strikeDay) {
        this.strikeDay = m.strikeDay;
        this.strikeSeen.clear();
      }
      for (let k = 0; k < m.strikes.length; k += 3) {
        const x = m.strikes[k];
        const y = m.strikes[k + 1];
        const minute = m.strikes[k + 2];
        let start = this.strikeSeen.get(k);
        if (start === undefined) {
          // At its minute of the day (local time), or right away when days fly by (or a god threw it).
          const local = ((this.dayFraction + x / this.world.w) % 1) * 1440;
          if (!(fast || minute < 0 || local >= minute)) continue;
          start = tsec + (fast ? (k / 3) * 0.05 : 0);
          this.strikeSeen.set(k, start);
          if (cam.isVisible(x, y, 30)) {
            const d = this.world.dist(x, y, cam.x, cam.y) / Math.max(10, cam.halfW() * 1.5);
            if (!fast || k % 9 === 0) this.sound.thunder(Math.min(1, d));
          }
        }
        const age = tsec - start;
        if (age < 0 || age > 0.35 || !cam.isVisible(x, y, 2)) continue;
        const sp = cam.worldToScreen(x, y);
        const alpha = 1 - age / 0.35;
        const top = sp.y - clamp(cam.zoom * 2.5, 60, 220);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = 'rgba(235,242,255,1)';
        ctx.shadowColor = 'rgba(150,180,255,0.95)';
        ctx.shadowBlur = 12;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        let px = sp.x + Math.sin(k * 3.1) * 20;
        let py = top;
        ctx.moveTo(px, py);
        const segs = 7;
        for (let j = 1; j <= segs; j++) {
          const f = j / segs;
          px = sp.x + Math.sin(k * 3.1) * 20 * (1 - f) + (j < segs ? Math.sin(k * 7.3 + j * 2.1) * 9 : 0);
          py = top + (sp.y - top) * f;
          ctx.lineTo(px, py);
        }
        ctx.stroke();
        // The flash lights the ground.
        const g = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, 60);
        g.addColorStop(0, 'rgba(220,230,255,0.55)');
        g.addColorStop(1, 'rgba(220,230,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(sp.x - 60, sp.y - 60, 120, 120);
        ctx.restore();
      }
    }
    // ── tornadoes: the scar they leave, and the funnel while on the ground ──
    for (const t of m.tornadoes) {
      const fadeScar = t.alive ? 0.55 : Math.max(0, 0.45 * (1 - (sim.day - t.dies) / 30));
      if (fadeScar > 0.02 && t.track.length >= 4) {
        ctx.save();
        ctx.strokeStyle = `rgba(105,78,52,${fadeScar})`;
        ctx.lineWidth = Math.max(2, (0.25 + t.ef * 0.07) * cam.zoom);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        let started = false;
        let lastX = 0;
        for (let k = 0; k < t.track.length; k += 2) {
          const p = cam.worldToScreen(t.track[k], t.track[k + 1]);
          // Break the line where it wraps around the planet.
          if (!started || Math.abs(p.x - lastX) > cam.viewW * 0.5) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
          started = true;
          lastX = p.x;
        }
        ctx.stroke();
        ctx.restore();
      }
      if (!t.alive || !cam.isVisible(t.x, t.y, 3)) continue;
      const sp = cam.worldToScreen(t.x + Math.sin(tsec * 0.7 + t.id) * 0.15, t.y);
      const H = clamp(cam.zoom * 1.6 * (1 + t.ef * 0.2), 34, 180);
      const W0 = H * 0.07;
      const W1 = H * 0.42;
      ctx.save();
      // The wall cloud above.
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y - H, W1 * 2.2, W1 * 0.55, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(58,60,68,0.72)';
      ctx.fill();
      for (let k = 0; k <= 16; k++) {
        const f = k / 16;
        const y = sp.y - f * H;
        const w = W0 + (W1 - W0) * f * f;
        const sway = Math.sin(tsec * 3 + f * 4 + t.id) * H * 0.05 * f;
        ctx.beginPath();
        ctx.ellipse(sp.x + sway, y, w, w * 0.3, 0, 0, Math.PI * 2);
        const shade = Math.round(52 + f * 50);
        ctx.fillStyle = `rgba(${shade},${shade + 3},${shade + 9},${0.88 - 0.25 * f})`;
        ctx.fill();
        // Bands of the vortex, turning.
        ctx.strokeStyle = `rgba(150,152,160,${0.35 * (1 - f)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(sp.x + sway, y, w, w * 0.3, 0, tsec * 5 + k, tsec * 5 + k + 1.6);
        ctx.stroke();
      }
      // Dust kicked up at the ground.
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, W1 * 0.9, W1 * 0.3, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120,96,70,0.45)';
      ctx.fill();
      // Debris whirling at the base.
      ctx.fillStyle = 'rgba(80,60,40,0.85)';
      for (let k = 0; k < 16; k++) {
        const a = tsec * 6 + k * 0.8;
        const r = W1 * (0.3 + 0.5 * ((k * 0.37) % 1));
        ctx.fillRect(sp.x + Math.cos(a) * r, sp.y - 4 - ((k * 7) % 20) * 0.6 + Math.sin(a) * r * 0.25, 2, 2);
      }
      ctx.restore();
    }
  }

  /** Exclusion zones: a hatched yellow ring with the radiation sign. */
  private drawRadiation(ctx: CanvasRenderingContext2D): void {
    const cam = this.camera;
    const sim = this.sim;
    for (const z of sim.radiation) {
      const left = radiationAt(sim, z.x, z.y);
      if (left < 0.03 || !cam.isVisible(z.x, z.y, z.radius + 2)) continue;
      const sp = cam.worldToScreen(z.x, z.y);
      const R = z.radius * cam.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, R, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(230,200,40,${0.08 + 0.12 * left})`;
      ctx.fill();
      ctx.setLineDash([10, 7]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = `rgba(250,215,40,${0.5 + 0.4 * left})`;
      ctx.stroke();
      ctx.setLineDash([]);
      // The trefoil.
      const r = clamp(R * 0.18, 9, 26);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r * 1.25, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(250,215,40,0.92)';
      ctx.fill();
      ctx.fillStyle = 'rgba(20,20,20,0.95)';
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + (k * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.moveTo(sp.x + Math.cos(a - 0.5) * r * 0.25, sp.y + Math.sin(a - 0.5) * r * 0.25);
        ctx.arc(sp.x, sp.y, r, a - 0.5, a + 0.5);
        ctx.arc(sp.x, sp.y, r * 0.3, a + 0.5, a - 0.5, true);
        ctx.closePath();
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      if (R > 40) {
        ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.fillStyle = '#ffe680';
        const text = `Zona de exclusão — ${z.plant}`;
        // Above the sign: the town's own name sits below it.
        ctx.strokeText(text, sp.x, sp.y - r * 1.25 - 9);
        ctx.fillText(text, sp.x, sp.y - r * 1.25 - 9);
      }
      ctx.restore();
    }
  }

  /** How high (tiles) a rocket climbs on screen during its launch animation. */
  private launchHeight(): number {
    return clamp(this.camera.zoom * 8, 140, 420) / this.camera.zoom;
  }

  /** Rockets being launched (the body, over its smoke) and the satellites crossing the sky from afar. */
  private drawSpace(ctx: CanvasRenderingContext2D): void {
    const cam = this.camera;
    const now = performance.now();
    for (const e of this.sim.effects) {
      if (e.kind !== 'launch') continue;
      const start = this.effectStart.get(e.id);
      if (start === undefined) continue;
      const t = (now - start) / 3200;
      if (t < 0 || t > 1 || !cam.isVisible(e.x, e.y, 3)) continue;
      const rise = this.launchHeight() * Math.pow(t, 1.6);
      const sp = cam.worldToScreen(e.x, e.y - rise);
      const L = clamp(cam.zoom * 0.9, 20, 42);
      const W = L * 0.24;
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.fillStyle = '#f2f2ee';
      ctx.strokeStyle = 'rgba(30,30,34,0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -L);
      ctx.quadraticCurveTo(W, -L * 0.6, W, 0);
      ctx.lineTo(-W, 0);
      ctx.quadraticCurveTo(-W, -L * 0.6, 0, -L);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Fins and a band.
      ctx.fillStyle = '#c0392b';
      ctx.beginPath();
      ctx.moveTo(W, -L * 0.25);
      ctx.lineTo(W * 2, 0);
      ctx.lineTo(W, 0);
      ctx.moveTo(-W, -L * 0.25);
      ctx.lineTo(-W * 2, 0);
      ctx.lineTo(-W, 0);
      ctx.fill();
      ctx.fillRect(-W, -L * 0.62, W * 2, L * 0.08);
      // Flame.
      ctx.fillStyle = `rgba(255,${170 + Math.floor(Math.random() * 60)},60,0.95)`;
      ctx.beginPath();
      ctx.moveTo(-W * 0.7, 0);
      ctx.lineTo(0, L * (0.45 + Math.random() * 0.2));
      ctx.lineTo(W * 0.7, 0);
      ctx.fill();
      ctx.restore();
    }
    // Satellites in orbit, seen from high above.
    if (cam.zoom < 6) {
      const n = Math.min(60, satellitesInOrbit(this.sim));
      const tsec = now / 1000;
      ctx.save();
      for (let k = 0; k < n; k++) {
        const speed = 18 + (k * 37) % 30;
        const span = cam.viewW + 60;
        const x = ((tsec * speed + k * 211) % span) - 30;
        const y = cam.viewH * (0.12 + 0.76 * (0.5 + 0.5 * Math.sin((x / cam.viewW) * Math.PI * (1 + (k % 3) * 0.5) + k)));
        const blink = 0.55 + 0.45 * Math.sin(tsec * 3 + k);
        ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.45 * blink})`;
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.restore();
    }
  }

  /** The way of the selected people sent somewhere (dashed line to a flag), as in strategy games. */
  private drawOrders(ctx: CanvasRenderingContext2D): void {
    const cam = this.camera;
    const sim = this.sim;
    const p = sim.people;
    if (sim.config.living.enabled && this.picked.size > 0) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(244,197,66,0.85)';
      let n = 0;
      const flags = new Map<string, [number, number]>();
      for (const uid of this.picked) {
        if (n++ > 300) break;
        const i = p.slotOf(uid);
        if (i < 0 || p.travelTo[i] === 0) continue;
        const a = agentAt(sim, i, this.dayFraction);
        const tx = p.travelKind[i] === Trip.ORDER ? p.workXY[i * 2] : sim.settlements[p.travelTo[i] - 1]?.x ?? a.x;
        const ty = p.travelKind[i] === Trip.ORDER ? p.workXY[i * 2 + 1] : sim.settlements[p.travelTo[i] - 1]?.y ?? a.y;
        const s0 = cam.worldToScreen(a.x, a.y);
        let dx = tx - a.x;
        if (dx > this.world.w / 2) dx -= this.world.w;
        if (dx < -this.world.w / 2) dx += this.world.w;
        const s1 = { x: s0.x + dx * cam.zoom, y: s0.y + (ty - a.y) * cam.zoom };
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y);
        ctx.lineTo(s1.x, s1.y);
        ctx.stroke();
        flags.set(`${Math.round(s1.x / 8)},${Math.round(s1.y / 8)}`, [s1.x, s1.y]);
      }
      ctx.setLineDash([]);
      for (const [fx, fy] of flags.values()) drawFlagMark(ctx, fx, fy);
      ctx.restore();
    }
    const m = this.orderMark;
    if (m) {
      const age = (performance.now() - m.start) / 1000;
      if (age > 1.2) this.orderMark = null;
      else {
        const sp = cam.worldToScreen(m.x, m.y);
        ctx.save();
        ctx.strokeStyle = `rgba(244,197,66,${1 - age / 1.2})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(sp.x, sp.y, 6 + age * 18, (6 + age * 18) * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private strikeSeen = new Map<number, number>();
  private strikeDay = -1;

  /** Arrows of the wars, banners of the armies and crowns over the rulers on screen. */
  private drawWarOverlay(ctx: CanvasRenderingContext2D): void {
    const sim = this.sim;
    const cam = this.camera;
    const now = performance.now() / 1000;
    if (this.showWarArrows && sim.wars.length > 0) for (const a of warArrows(sim)) this.drawWarArrow(ctx, a, now);
    // ── army banners: flag, strength, swords while fighting ──
    if (sim.armies.length > 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      for (const g of sim.armies) {
        const pol = sim.polities[g.country];
        if (!pol) continue;
        const sp = cam.worldToScreen(g.x, g.y);
        if (sp.x < -40 || sp.x > cam.viewW + 40 || sp.y < -40 || sp.y > cam.viewH + 40) continue;
        const fig = Math.min(0.3, Math.max(clamp(26 / cam.zoom, 0.028, 0.075) * 1.05, 8 / cam.zoom)) * cam.zoom;
        const close = cam.zoom >= 18;
        let bx = sp.x;
        let by = close ? sp.y - fig * 2.6 - 10 : sp.y;
        // In battle each standard stands over its own side of the field.
        if (g.mode === ArmyMode.BATTLE) {
          const foe = sim.armies.find((o) => o.id === g.foe);
          if (foe) {
            let dx = foe.x - g.x;
            if (dx > this.world.w / 2) dx -= this.world.w;
            if (dx < -this.world.w / 2) dx += this.world.w;
            const dy = foe.y - g.y;
            const l = Math.hypot(dx, dy) || 1;
            bx -= (dx / l) * 34;
            by -= (dy / l) * 22;
          }
        }
        const fighting = g.mode === ArmyMode.BATTLE || g.mode === ArmyMode.SIEGE;
        const men = sim.config.living.enabled ? String(Math.round(g.men)) : g.men >= 10000 ? `${(g.men / 1000).toFixed(0)} mil` : g.men >= 1000 ? `${(g.men / 1000).toFixed(1).replace('.', ',')} mil` : String(Math.round(g.men));
        ctx.font = `700 10px ${font}`;
        const tw = ctx.measureText(men).width;
        const fw = 16;
        const W = 4 + fw + 4 + (fighting ? 14 : 0) + tw + 5;
        const H = 15;
        const x0 = Math.round(bx - W / 2);
        const y0 = Math.round(by - H / 2);
        if (close) {
          // The pole of the standard.
          ctx.strokeStyle = 'rgba(30,24,16,0.9)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(bx, y0 + H);
          ctx.lineTo(bx, sp.y - fig * 0.4);
          ctx.stroke();
        }
        const c = pol.color;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x0, y0, W, H, 3);
        else ctx.rect(x0, y0, W, H);
        ctx.fillStyle = `rgba(${Math.round(c[0] * 0.4)},${Math.round(c[1] * 0.4)},${Math.round(c[2] * 0.4)},0.92)`;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = g.mode === ArmyMode.RETREAT ? 'rgba(200,200,200,0.7)' : `rgb(${Math.min(255, c[0] + 60)},${Math.min(255, c[1] + 60)},${Math.min(255, c[2] + 60)})`;
        ctx.stroke();
        let x = x0 + 4;
        const img = flagImage(pol.flag);
        if (img) ctx.drawImage(img, x, y0 + 3, fw, H - 6);
        x += fw + 4;
        if (fighting) {
          drawSwords(ctx, x + 6, y0 + H / 2, 12);
          x += 14;
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = g.mode === ArmyMode.RETREAT ? '#c9c9c9' : '#fff3d6';
        ctx.fillText(men, x, y0 + H / 2 + 0.5);
        ctx.textAlign = 'center';
      }
    }
    // ── crowns over the heads of rulers drawn on screen ──
    if (this.showCrowns && cam.zoom >= 9) {
      const p = sim.people;
      const fig = clamp(26 / cam.zoom, 0.028, 0.075) * cam.zoom;
      for (const q of this.scene.people) {
        const i = p.slotOf(q.uid);
        if (i < 0 || (p.flags[i] & PFlag.RULER) === 0) continue;
        const sp = cam.worldToScreen(q.x, q.y);
        if (sp.x < -20 || sp.x > cam.viewW + 20 || sp.y < -20 || sp.y > cam.viewH + 20) continue;
        const size = clamp(fig * 0.9, 9, 22);
        drawCrown(ctx, sp.x - size / 2, sp.y - fig * 1.25 - size * 0.8, size);
      }
    }
  }

  /** A bent arrow from the attacker to the front, in the attacker's colour, with swords halfway. */
  private drawWarArrow(ctx: CanvasRenderingContext2D, a: WarArrow, now: number): void {
    const cam = this.camera;
    const pol = this.sim.polities[a.attacker];
    if (!pol) return;
    const p0 = cam.worldToScreen(a.x0, a.y0);
    // The end is placed relative to the start (shortest way around the planet).
    let dx = a.x1 - a.x0;
    const w = this.world.w;
    if (dx > w / 2) dx -= w;
    if (dx < -w / 2) dx += w;
    const p1 = { x: p0.x + dx * cam.zoom, y: p0.y + (a.y1 - a.y0) * cam.zoom };
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (len < 24) return;
    const minX = Math.min(p0.x, p1.x) - len * 0.3;
    const maxX = Math.max(p0.x, p1.x) + len * 0.3;
    const minY = Math.min(p0.y, p1.y) - len * 0.3;
    const maxY = Math.max(p0.y, p1.y) + len * 0.3;
    if (maxX < 0 || minX > cam.viewW || maxY < 0 || minY > cam.viewH) return;
    // Bend: to one side, so arrows of a war and its counterattack do not overlap.
    const nx = -(p1.y - p0.y) / len;
    const ny = (p1.x - p0.x) / len;
    const bend = len * 0.18;
    const cx = (p0.x + p1.x) / 2 + nx * bend;
    const cy = (p0.y + p1.y) / 2 + ny * bend;
    // Stop short of the target so the head sits before it.
    const back = Math.min(18, len * 0.1);
    const tx = p1.x - cx;
    const ty = p1.y - cy;
    const tl = Math.hypot(tx, ty) || 1;
    const ex = p1.x - (tx / tl) * back;
    const ey = p1.y - (ty / tl) * back;
    const c = pol.color;
    const col = `rgb(${Math.min(255, c[0] + 40)},${Math.min(255, c[1] + 40)},${Math.min(255, c[2] + 40)})`;
    const width = clamp(len / 60, 3, 6);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.strokeStyle = 'rgba(10,10,14,0.75)';
    ctx.lineWidth = width + 3;
    ctx.stroke();
    ctx.setLineDash([width * 3, width * 2]);
    ctx.lineDashOffset = -now * 30;
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
    // Head.
    const ang = Math.atan2(ey - cy, ex - cx);
    const hl = width * 3.4;
    ctx.beginPath();
    ctx.moveTo(ex + Math.cos(ang) * hl * 0.6, ey + Math.sin(ang) * hl * 0.6);
    ctx.lineTo(ex + Math.cos(ang + 2.5) * hl, ey + Math.sin(ang + 2.5) * hl);
    ctx.lineTo(ex + Math.cos(ang - 2.5) * hl, ey + Math.sin(ang - 2.5) * hl);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(10,10,14,0.85)';
    ctx.stroke();
    ctx.fill();
    // Crossed swords on the curve, halfway.
    const mx = 0.25 * p0.x + 0.5 * cx + 0.25 * ex;
    const my = 0.25 * p0.y + 0.5 * cy + 0.25 * ey;
    ctx.beginPath();
    ctx.arc(mx, my, 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20,16,14,0.85)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = col;
    ctx.stroke();
    drawSwords(ctx, mx, my, 15);
    ctx.restore();
  }

  /** A country's banner, as in god games: flag, crown, name and number of towns. */
  private drawBanner(ctx: CanvasRenderingContext2D, l: Label, cx: number, cy: number): boolean {
    const pol = this.sim.polities[l.id];
    if (!pol) return false;
    const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const size = Math.round(clamp(11 + (l.rank - 4) * 1.4, 11, 16));
    const countText = String(l.count ?? 0);
    ctx.letterSpacing = '0px';
    ctx.font = `700 ${size - 2}px ${font}`;
    const cw = ctx.measureText(countText).width + 10;
    ctx.font = `700 ${size}px ${font}`;
    const tw = ctx.measureText(l.text).width;
    const H = size + 11;
    const fh = H - 8;
    const fw = Math.round(fh * 1.5);
    const crown = l.ruled ? 14 : 0;
    const swords = this.showWarSwords && atWar(this.sim, pol.id) ? 15 : 0;
    const W = 5 + fw + 6 + (crown ? crown + 5 : 0) + tw + 8 + (swords ? swords + 6 : 0) + cw + 4;
    const x0 = Math.round(cx - W / 2);
    const y0 = Math.round(cy - H / 2);
    const box = { x0: x0 - 3, y0: y0 - 3, x1: x0 + W + 3, y1: y0 + H + 3 };
    for (const pb of this.placed) if (box.x0 < pb.x1 && box.x1 > pb.x0 && box.y0 < pb.y1 && box.y1 > pb.y0) return false;
    this.placed.push(box);
    const c = l.color ?? pol.color;
    const rr = (x: number, y: number, w: number, h: number, r: number): void => {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    };
    rr(x0, y0, W, H, 4);
    ctx.fillStyle = `rgba(${Math.round(c[0] * 0.45)},${Math.round(c[1] * 0.45)},${Math.round(c[2] * 0.45)},0.9)`;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = `rgb(${Math.min(255, c[0] + 70)},${Math.min(255, c[1] + 70)},${Math.min(255, c[2] + 70)})`;
    ctx.stroke();
    let x = x0 + 5;
    const img = flagImage(pol.flag);
    if (img) ctx.drawImage(img, x, y0 + 4, fw, fh);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeRect(x + 0.5, y0 + 4.5, fw - 1, fh - 1);
    x += fw + 6;
    if (crown) {
      const h = crown * 0.72;
      const y = y0 + (H - h) / 2;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y + h * 0.2);
      ctx.lineTo(x + crown * 0.27, y + h * 0.55);
      ctx.lineTo(x + crown * 0.5, y);
      ctx.lineTo(x + crown * 0.73, y + h * 0.55);
      ctx.lineTo(x + crown, y + h * 0.2);
      ctx.lineTo(x + crown, y + h);
      ctx.closePath();
      ctx.fillStyle = '#f4c542';
      ctx.fill();
      ctx.strokeStyle = '#5a3c08';
      ctx.stroke();
      x += crown + 5;
    }
    ctx.textAlign = 'left';
    ctx.font = `700 ${size}px ${font}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.fillStyle = '#ffffff';
    ctx.strokeText(l.text, x, y0 + H / 2 + 0.5);
    ctx.fillText(l.text, x, y0 + H / 2 + 0.5);
    x += tw + 8;
    if (swords) {
      drawSwords(ctx, x + swords / 2, y0 + H / 2, swords);
      x += swords + 6;
    }
    rr(x, y0 + 3, cw, H - 6, 3);
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = `700 ${size - 2}px ${font}`;
    ctx.fillStyle = '#f3e7c2';
    ctx.fillText(countText, x + cw / 2, y0 + H / 2 + 0.5);
    return true;
  }

  // ───────────────────────────── minimap ─────────────────────────────

  /** Draws the planet overview with the camera frame into a 2D canvas. */
  drawMinimap(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mw = canvas.width;
    const mh = canvas.height;
    const world = this.world;
    if (!this.minimapImage || this.minimapDirty || this.minimapImage.width !== mw) {
      this.minimapDirty = false;
      const img = ctx.createImageData(mw, mh);
      const sx = world.w / mw;
      const sy = world.h / mh;
      for (let y = 0; y < mh; y++) {
        for (let x = 0; x < mw; x++) {
          const wx = Math.floor((x + 0.5) * sx);
          const wy = Math.floor((y + 0.5) * sy);
          const i = wy * world.w + wx;
          const e = world.elevation[i];
          let r: number;
          let g: number;
          let b: number;
          if (e < 0) {
            const d = Math.min(1, -e / 4500);
            r = 46 - 30 * d;
            g = 92 - 56 * d;
            b = 132 - 50 * d;
          } else {
            const c = BIOMES[world.cover[i * 4 + 1]].color;
            const l = Math.max(0, world.elevation[wy * world.w + ((wx + world.w - Math.ceil(sx)) % world.w)]);
            const shade = clamp(1 + (l - e) * 0.0012, 0.6, 1.3) * 0.82;
            r = c[0] * shade;
            g = c[1] * shade;
            b = c[2] * shade;
          }
          const o = (y * mw + x) * 4;
          img.data[o] = r;
          img.data[o + 1] = g;
          img.data[o + 2] = b;
          img.data[o + 3] = 255;
        }
      }
      this.minimapImage = img;
    }
    ctx.putImageData(this.minimapImage, 0, 0);
    const kx = mw / world.w;
    const ky = mh / world.h;
    // Settlements.
    for (const s of this.sim.settlements) {
      if (!s || !s.alive) continue;
      const pop = s.population();
      ctx.fillStyle = s.nomadic ? 'rgba(255,236,190,0.75)' : 'rgba(255,255,255,0.95)';
      const r = s.nomadic ? 0.8 : Math.min(2.6, 0.9 + Math.log10(pop + 1) * 0.35);
      ctx.fillRect(s.x * kx - r / 2, s.y * ky - r / 2, r, r);
    }
    // Camera frame (may wrap around the seam).
    const cam = this.camera;
    const hw = cam.halfW() * kx;
    const hh = cam.halfH() * ky;
    ctx.strokeStyle = 'rgba(255,214,120,0.95)';
    ctx.lineWidth = 1;
    for (const off of [-mw, 0, mw]) ctx.strokeRect(cam.x * kx - hw + off + 0.5, cam.y * ky - hh + 0.5, hw * 2, hh * 2);
  }

  // ───────────────────────────── selection ─────────────────────────────

  select(sel: Selection | null): void {
    this.selection = sel;
    this.onSelect(sel);
  }

  goTo(x: number, y: number, zoom?: number): void {
    this.camera.goTo(x, y, zoom);
  }

  /** What is under a screen position: a person, then a settlement, then the ground. */
  private pick(sx: number, sy: number): Selection | null {
    const w = this.camera.screenToWorld(sx, sy);
    if (w.y < 0 || w.y >= this.world.h) return null;
    const px = 1 / this.camera.zoom;
    let best = -1;
    let bd = 11 * px;
    for (let k = 0; k < this.scene.people.length; k++) {
      const pp = this.scene.people[k];
      const d = this.world.dist(w.x, w.y, pp.x, pp.y);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    if (best >= 0) {
      const pp = this.scene.people[best];
      return { kind: 'person', id: pp.uid, x: pp.x, y: pp.y };
    }
    const an = this.scene.movers.animalsDrawn;
    for (let k = 0; k < an.length; k++) {
      const d = this.world.dist(w.x, w.y, an[k].x, an[k].y - 0.02);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    if (best >= 0) return { kind: 'animal', id: an[best].uid, x: an[best].x, y: an[best].y };
    // Company buildings: the click must land on the drawing (it stands on its base).
    let co: { id: number; x: number; y: number; club?: boolean } | null = null;
    let cd = Infinity;
    for (const b of this.scene.movers.companySpots) {
      const dx = Math.abs(w.x - b.x);
      const dy = b.y - w.y;
      if (dx > b.size * 0.45 || dy < -b.size * 0.08 || dy > b.size * 0.95) continue;
      const d = dx + Math.abs(dy - b.size * 0.45);
      if (d < cd) {
        cd = d;
        co = b;
      }
    }
    if (co) return { kind: co.club ? 'club' : 'company', id: co.id, x: co.x, y: co.y };
    const s = nearestSettlement(this.sim, w.x, w.y, Math.max(0.8, 16 * px));
    if (s) return { kind: 'settlement', id: s.id, x: s.x, y: s.y };
    return { kind: 'tile', id: Math.floor(w.y) * this.world.w + Math.floor(w.x), x: Math.floor(w.x), y: Math.floor(w.y) };
  }

  /** People (and animals) only: never selects towns, countries or ground by accident. */
  private pickPerson(sx: number, sy: number): Selection | null {
    const w = this.camera.screenToWorld(sx, sy);
    if (w.y < 0 || w.y >= this.world.h) return null;
    const px = 1 / this.camera.zoom;
    let best: Selection | null = null;
    let bd = 16 * px;
    // Sprites stand on their feet: the body is above the anchor point.
    const fig = Math.max(0.028, Math.min(0.075, 26 / this.camera.zoom));
    for (const pp of this.scene.people) {
      const d = this.world.dist(w.x, w.y, pp.x, pp.y - fig * 0.45);
      if (d < bd) {
        bd = d;
        best = { kind: 'person', id: pp.uid, x: pp.x, y: pp.y };
      }
    }
    for (const an of this.scene.movers.animalsDrawn) {
      const d = this.world.dist(w.x, w.y, an.x, an.y - fig * 0.3);
      if (d < bd) {
        bd = d;
        best = { kind: 'animal', id: an.uid, x: an.x, y: an.y };
      }
    }
    return best;
  }

  /** Countries only: the nation whose land is under the cursor. */
  private pickCountry(sx: number, sy: number): Selection | null {
    const w = this.camera.screenToWorld(sx, sy);
    if (w.y < 0 || w.y >= this.world.h) return null;
    const i = Math.floor(w.y) * this.world.w + mod(Math.floor(w.x), this.world.w);
    let s = this.sim.settlements[this.world.owner[i]];
    if (!s || !s.alive) s = nearestSettlement(this.sim, w.x, w.y, Math.max(1, 20 / this.camera.zoom));
    if (!s) return null;
    const pol = this.sim.polities[s.polity];
    if (!pol || !pol.alive) return null;
    const cap = this.sim.settlements[pol.capital];
    return { kind: 'polity', id: pol.id, x: cap ? cap.x : s.x, y: cap ? cap.y : s.y };
  }

  // ───────────────────────────── tools ─────────────────────────────

  setTool(t: ToolId): void {
    this.boxSel = null;
    this.tool = t;
    this.canvas.style.cursor = t === 'inspect' ? 'grab' : 'crosshair';
  }

  // ───────────────────────────── creating many humans ─────────────────────────────

  /**
   * SHIFT + click with "Create human": 100 people appear around the point over about 1.5 seconds,
   * spread out on dry land (a sunflower pattern, so nobody stands on anybody), a few each frame so
   * the game never stalls.
   */
  private startSpawnBatch(x: number, y: number, n = 100): void {
    const points = batchPoints(this.world, x, y, n);
    if (points.length === 0) {
      this.onToast('As pessoas precisam de terra firme.');
      return;
    }
    this.spawnBatches.push({ points, start: performance.now(), done: 0, made: 0, crowd: 0 });
  }

  private runSpawnBatches(now: number): void {
    if (this.spawnBatches.length === 0) return;
    let budget = 30;
    for (const b of this.spawnBatches) {
      const due = Math.min(b.points.length, Math.ceil(((now - b.start) / 1500) * b.points.length));
      while (b.done < due && budget > 0) {
        const [px, py] = b.points[b.done++];
        budget--;
        const r = spawnHuman(this.sim, px, py);
        if (r >= 0) b.made++;
        else if (r === -2) b.crowd++;
      }
    }
    const finished = this.spawnBatches.filter((b) => b.done >= b.points.length);
    if (finished.length === 0) return;
    this.spawnBatches = this.spawnBatches.filter((b) => b.done < b.points.length);
    for (const b of finished) {
      const total = b.made + b.crowd;
      this.onToast(total === 0 ? 'Ninguém pôde ser criado aqui.' : `${total} humanos criados${b.crowd > 0 ? ` (${b.crowd} entraram para a população geral da cidade: o limite de pessoas acompanhadas uma a uma foi atingido)` : ''}.`);
    }
    this.onToolUsed();
  }

  // ───────────────────────────── picking many people ─────────────────────────────

  /** Replaces (or extends) the set of picked people. */
  setPicked(uids: Iterable<number>, add = false): void {
    if (!add) this.picked.clear();
    for (const u of uids) this.picked.add(u);
    this.onPicked();
  }

  togglePicked(uid: number): void {
    if (this.picked.has(uid)) this.picked.delete(uid);
    else this.picked.add(uid);
    this.onPicked();
  }

  clearPicked(): void {
    if (this.picked.size === 0) return;
    this.picked.clear();
    this.onPicked();
  }

  /** Slots of the picked people still alive (the dead drop out of the selection). */
  pickedSlots(): number[] {
    const p = this.sim.people;
    const out: number[] = [];
    let dead = false;
    for (const uid of this.picked) {
      const i = p.slotOf(uid);
      if (i >= 0) out.push(i);
      else dead = true;
    }
    if (dead) {
      this.picked = new Set(out.map((i) => p.uid[i]));
      this.onPicked();
    }
    return out;
  }

  /** A person and their family: spouse, children and everybody of the same household. */
  pickFamily(uid: number, add = false): number {
    const p = this.sim.people;
    const i = p.slotOf(uid);
    if (i < 0) return 0;
    const s = this.sim.settlements[p.settlement[i]];
    const out = new Set<number>([uid]);
    if (p.spouse[i]) out.add(p.spouse[i]);
    if (s) for (const j of s.members) if (p.household[j] === p.household[i] || p.mother[j] === uid || p.father[j] === uid) out.add(p.uid[j]);
    this.setPicked(out, add);
    return out.size;
  }

  /** Every person followed individually in a town. */
  pickTown(id: number, add = false): number {
    const s = this.sim.settlements[id];
    if (!s) return 0;
    this.setPicked(s.members.map((i) => this.sim.people.uid[i]), add);
    return s.members.length;
  }

  /** Every person followed individually in a country (up to 5,000). */
  pickNation(id: number, add = false): number {
    const pol = this.sim.polities[id];
    if (!pol) return 0;
    const out: number[] = [];
    for (const sid of pol.settlements) {
      const s = this.sim.settlements[sid];
      if (!s) continue;
      for (const i of s.members) {
        if (out.length >= 5000) break;
        out.push(this.sim.people.uid[i]);
      }
    }
    this.setPicked(out, add);
    return out.length;
  }

  /** People inside a box of the screen: those drawn there, or — seen from afar — the people of the towns inside. */
  private pickInBox(b: { x0: number; y0: number; x1: number; y1: number }, add: boolean): number {
    const a = this.camera.screenToWorld(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1));
    const c = this.camera.screenToWorld(Math.max(b.x0, b.x1), Math.max(b.y0, b.y1));
    const inBox = (x: number, y: number): boolean => {
      let dx = x - a.x;
      dx -= this.world.w * Math.floor(dx / this.world.w);
      return dx <= c.x - a.x && y >= a.y && y <= c.y;
    };
    const out: number[] = [];
    for (const q of this.scene.people) if (inBox(q.x, q.y)) out.push(q.uid);
    if (out.length === 0) {
      for (const s of this.sim.settlements) {
        if (!s || !s.alive || !inBox(s.x, s.y)) continue;
        for (const i of s.members) if (out.length < 5000) out.push(this.sim.people.uid[i]);
      }
    }
    this.setPicked(out, add);
    return out.length;
  }

  private scheduleRehydrate(): void {
    window.clearTimeout(this.rehydrateTimer);
    this.rehydrateTimer = window.setTimeout(() => {
      if (!this.world.hydrologyStale) return;
      this.onToast('Recalculando rios e lagos…');
      // Let the toast paint before the (synchronous) recomputation.
      window.setTimeout(() => {
        const res = rehydrate(this.sim);
        this.minimapDirty = true;
        if (res) this.onToast(`Hidrografia atualizada: ${res.rivers.toLocaleString('pt-BR')} trechos de rio, ${res.lakes.toLocaleString('pt-BR')} áreas de lago.`);
      }, 40);
    }, 450);
  }

  /** Uses the current tool at a world position. `drag` is true for repeated dabs while the button is held. */
  private useTool(x: number, y: number, drag: boolean): void {
    const sim = this.sim;
    const t = this.tool;
    if (y < 0 || y >= this.world.h) return;
    if (BRUSH_TOOLS.has(t)) {
      applyBrush(sim, t as BrushOp, x, y, this.toolRadius(), this.brushStrength);
      this.minimapDirty = this.minimapDirty || TERRAIN_TOOLS.has(t);
      this.onToolUsed();
      return;
    }
    if (drag) return; // one-shot tools act on click only
    const land = !this.world.isWater(Math.floor(y) * this.world.w + mod(Math.floor(x), this.world.w));
    switch (t) {
      case 'human':
        if (spawnHuman(sim, x, y) < 0) this.onToast('Humanos precisam de terra firme.');
        break;
      case 'spring':
        if (addSpring(sim, x, y)) {
          this.onToast('Nascente criada. O rio correrá morro abaixo.');
          this.scheduleRehydrate();
        } else this.onToast('Uma nascente precisa de terra firme.');
        break;
      case 'deposit':
        {
          const n = scatterMinerals(sim, x, y, this.depositType, this.toolRadius(), this.brushStrength);
          this.onToast(this.depositType === 0 ? (n > 0 ? 'Minerais removidos.' : 'Não há minerais aqui.') : n > 0 ? (this.depositType < 0 ? `${n} depósitos minerais surgiram no solo.` : `${n} depósitos de ${DEPOSITS[this.depositType].name.toLowerCase()} surgiram no solo.`) : 'Minerais não aparecem aqui.');
        }
        this.overlayStamp = 0;
        break;
      case 'band': {
        const s = land ? sim.spawnBand(x, y, this.bandSize) : null;
        if (s) {
          sim.events.add(sim.day, 'god', `Um novo grupo humano surge por vontade divina: ${s.name} (${s.members.length} pessoas).`, s.x, s.y, 2, s.id);
          this.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
        } else this.onToast('As pessoas precisam de terra firme.');
        break;
      }
      case 'village': {
        const s = land ? createVillage(sim, x, y, this.villagePop) : null;
        if (s) this.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
        else this.onToast('Um povoado precisa de terra firme.');
        break;
      }
      case 'protect':
      case 'unprotect': {
        const n = protectArea(sim, x, y, this.toolRadius(), t === 'protect');
        this.onToast(t === 'protect' ? `Reserva natural criada: ${n.toLocaleString('pt-BR')} km² protegidos.` : `Proteção removida de ${n.toLocaleString('pt-BR')} km².`);
        break;
      }
      case 'animal': {
        const n = land ? spawnAnimals(sim, this.animalSpecies, x, y, this.animalCount) : 0;
        if (n === 0) this.onToast('Os animais precisam de terra firme.');
        break;
      }
      case 'quake':
        earthquake(sim, x, y, this.quakeMagnitude(), true);
        break;
      case 'eruption':
        eruption(sim, x, y, 0.2 + this.brushStrength * 0.8, true);
        this.minimapDirty = true;
        this.scheduleRehydrate();
        break;
      case 'meteor':
        meteor(sim, x, y, this.meteorSize());
        this.minimapDirty = true;
        this.scheduleRehydrate();
        break;
      case 'fire':
        if (!ignite(sim, x, y, true)) this.onToast('Não há o que queimar aqui.');
        break;
      case 'flood':
        flood(sim, x, y, this.toolRadius(), true);
        break;
      case 'storm':
        storm(sim, x, y, this.toolRadius(), true);
        // …and the storm system goes on, drifting with the winds.
        spawnSystem(sim, Sky.STORM, x, y, 0.6 + this.brushStrength * 0.4);
        break;
      case 'continent':
      case 'island':
      case 'mountain':
      case 'plain':
      case 'beach':
      case 'lake':
      case 'peninsula': {
        const ok = stampTerrain(sim, t, x, y, this.brushRadius, this.brushStrength);
        if (!ok) {
          this.onToast(t === 'peninsula' ? 'Clique no mar perto de uma costa para estender a península até ali.' : t === 'plain' || t === 'lake' ? 'Isto precisa de terra firme.' : t === 'beach' ? 'Praias se formam na beira da água.' : 'Nada mudou aqui.');
          break;
        }
        this.minimapDirty = true;
        this.scheduleRehydrate();
        break;
      }
      case 'tornado': {
        if (!land) {
          this.onToast('Tornados tocam o chão em terra firme.');
          break;
        }
        const t = spawnTornado(sim, null, x, y, Math.min(5, Math.round(this.brushStrength * 5)));
        this.onToast(`Um tornado F${t.ef} toca o chão.`);
        break;
      }
      case 'blizzard':
        spawnSystem(sim, Sky.BLIZZARD, x, y, 0.55 + this.brushStrength * 0.45);
        this.onToast('Uma nevasca se forma e segue com os ventos.');
        break;
      case 'lightning':
        strikeLightning(sim, x, y);
        break;
      case 'epidemic': {
        const s = nearestSettlement(sim, x, y, 12);
        if (s && !s.epidemic) sim.startEpidemic(s, 0.6 + this.brushStrength * 2, true);
        else this.onToast(s ? 'Já há uma epidemia neste lugar.' : 'Não há nenhum povoado por perto.');
        break;
      }
      case 'drought':
        climateSpell(sim, 'drought', x, y, this.toolRadius(), 12 + this.brushStrength * 36);
        break;
      case 'rains':
        climateSpell(sim, 'rain', x, y, this.toolRadius(), 6 + this.brushStrength * 24);
        break;
      case 'coldwave':
        climateSpell(sim, 'cold', x, y, this.toolRadius(), 3 + this.brushStrength * 12);
        break;
      case 'heatwave':
        climateSpell(sim, 'heat', x, y, this.toolRadius(), 3 + this.brushStrength * 12);
        break;
      default:
        break;
    }
    this.onToolUsed();
  }

  // ───────────────────────────── input ─────────────────────────────

  private attachInput(): void {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = Array.from(this.pointers.values());
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        this.dragStart = null;
        return;
      }
      // Right click with people selected: send them there (as in strategy games).
      if (e.button === 2 && this.picked.size > 0 && (this.tool === 'selectPerson' || this.tool === 'inspect' || this.tool === 'relocate')) {
        const rect = c.getBoundingClientRect();
        const w = this.camera.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this.orderPicked(w.x, w.y);
        return;
      }
      // Right click: put the power away (back to observing), as in most god games.
      if (e.button === 2 && this.tool !== 'inspect') {
        this.setTool('inspect');
        this.onToolUsed();
        return;
      }
      this.dragStart = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button };
      this.dragged = false;
      const rect = c.getBoundingClientRect();
      const w = this.camera.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      this.cursor = { x: w.x, y: w.y, inside: true };
      if (e.button === 0 && BRUSH_TOOLS.has(this.tool)) {
        this.useTool(w.x, w.y, false);
        this.lastBrush = performance.now();
      }
      if (e.button === 0 && this.tool === 'human' && e.shiftKey) this.startSpawnBatch(w.x, w.y);
      if (e.button === 0 && this.tool === 'selectPerson') {
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        this.boxSel = { x0: sx, y0: sy, x1: sx, y1: sy };
      }
    });
    c.addEventListener('pointermove', (e) => {
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const prev = this.pointers.get(e.pointerId);
      if (prev) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const w = this.camera.screenToWorld(sx, sy);
      this.cursor = { x: w.x, y: w.y, inside: true };
      if (this.pinch && this.pointers.size === 2) {
        const [a, b] = Array.from(this.pointers.values());
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        this.camera.pan(mx - this.pinch.mx, my - this.pinch.my);
        if (this.pinch.dist > 0) this.camera.zoomImmediate(mx - rect.left, my - rect.top, dist / this.pinch.dist);
        this.pinch = { dist, mx, my };
        return;
      }
      if (!prev || !this.dragStart) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y) > 5) this.dragged = true;
      const painting = this.dragStart.button === 0 && BRUSH_TOOLS.has(this.tool);
      if (this.boxSel && this.dragStart.button === 0) {
        // Dragging with the person-selection tool draws a selection box instead of moving the map.
        this.boxSel.x1 = sx;
        this.boxSel.y1 = sy;
        return;
      }
      if (this.tool === 'human' && this.dragStart.button === 0 && e.shiftKey) return;
      if (painting) {
        const nowT = performance.now();
        if (nowT - this.lastBrush > 70) {
          this.lastBrush = nowT;
          this.useTool(w.x, w.y, true);
        }
      } else if (this.dragged) {
        this.camera.pan(dx, dy);
        c.style.cursor = 'grabbing';
      }
    });
    const end = (e: PointerEvent): void => {
      const had = this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (!had || !this.dragStart) return;
      const start = this.dragStart;
      this.dragStart = null;
      c.style.cursor = this.tool === 'inspect' ? 'grab' : 'crosshair';
      const box = this.boxSel;
      this.boxSel = null;
      if (box && this.dragged && start.button === 0) {
        const n = this.pickInBox(box, e.shiftKey);
        this.onToast(n > 0 ? `${n} ${n === 1 ? 'pessoa selecionada' : 'pessoas selecionadas'}.` : 'Nenhuma pessoa nesta área.');
        return;
      }
      if (this.tool === 'human' && e.shiftKey && start.button === 0) return;
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (start.button === 0 && BRUSH_TOOLS.has(this.tool)) {
        if (TERRAIN_TOOLS.has(this.tool) || this.world.hydrologyStale) this.scheduleRehydrate();
        return;
      }
      if (this.dragged || start.button !== 0) return;
      if (this.tool === 'inspect') this.select(this.pick(sx, sy));
      else if (this.tool === 'selectPerson') {
        const sel = this.pickPerson(sx, sy);
        if (sel && sel.kind === 'person' && e.shiftKey) this.togglePicked(sel.id);
        else if (sel) {
          this.select(sel);
          if (sel.kind === 'person') this.setPicked([sel.id]);
        } else {
          this.clearPicked();
          this.onToast('Nenhuma pessoa aqui. Aproxime o mapa para ver as pessoas.');
        }
      } else if (this.tool === 'relocate') {
        const w = this.camera.screenToWorld(sx, sy);
        if (this.orderPicked(w.x, w.y)) {
          this.setTool('inspect');
          this.onToolUsed();
        }
      } else if (this.tool === 'selectCountry') {
        const sel = this.pickCountry(sx, sy);
        if (sel) this.select(sel);
        else this.onToast('Esta terra não pertence a nenhum país.');
      } else if (this.tool === 'erasePerson') {
        const sel = this.pickPerson(sx, sy);
        if (sel && sel.kind === 'person' && erasePerson(this.sim, sel.id)) {
          if (this.selection && this.selection.kind === 'person' && this.selection.id === sel.id) this.select(null);
          this.onToolUsed();
        } else if (sel && sel.kind === 'animal') {
          const a = this.sim.animals;
          const i = a.slotOf(sel.id);
          if (i >= 0) a.remove(i, this.sim.day, 'apagado por vontade divina');
          this.onToolUsed();
        } else this.onToast('Clique em cima de uma pessoa (aproxime o mapa).');
      } else if (this.tool === 'eraseCity') {
        const w = this.camera.screenToWorld(sx, sy);
        const s = nearestSettlement(this.sim, w.x, w.y, Math.max(1.2, 18 / this.camera.zoom + 0.6));
        if (s) {
          if (this.selection && this.selection.kind === 'settlement' && this.selection.id === s.id) this.select(null);
          eraseSettlement(this.sim, s);
          this.minimapDirty = true;
          this.onToolUsed();
        } else this.onToast('Clique sobre uma cidade, vila ou acampamento.');
      } else {
        const w = this.camera.screenToWorld(sx, sy);
        this.useTool(w.x, w.y, false);
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    // Double click with the person-selection tool: the person and their whole family.
    c.addEventListener('dblclick', (e) => {
      if (this.tool !== 'selectPerson') return;
      const rect = c.getBoundingClientRect();
      const sel = this.pickPerson(e.clientX - rect.left, e.clientY - rect.top);
      if (!sel || sel.kind !== 'person') return;
      const n = this.pickFamily(sel.id, e.shiftKey);
      this.onToast(`Família selecionada: ${n} ${n === 1 ? 'pessoa' : 'pessoas'}.`);
    });
    c.addEventListener('pointerleave', () => {
      this.cursor.inside = false;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
        this.camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-delta * 0.0016));
      },
      { passive: false },
    );
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.sound.unlock();
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      this.togglePause();
    } else if (k >= '1' && k <= '5') this.setSpeed(Number(k));
    else if (k === '+' || k === '=') this.camera.zoomAt(this.camera.viewW / 2, this.camera.viewH / 2, 1.5);
    else if (k === '-' || k === '_') this.camera.zoomAt(this.camera.viewW / 2, this.camera.viewH / 2, 1 / 1.5);
    else if (k === 'escape') {
      if (this.tool !== 'inspect') this.setTool('inspect');
      else this.select(null);
      this.onToolUsed();
    } else this.keys.add(k);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  dispose(): void {
    this.stop();
    this.sound.dispose();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  // ───────────────────────────── saving ─────────────────────────────

  snapshot(name: string): Uint8Array {
    return saveGame(this.sim, name);
  }
}

export type { Label };

/** Two crossed swords (wars). */
export function drawSwords(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  const r = size / 2;
  ctx.save();
  ctx.lineCap = 'round';
  for (const dir of [1, -1]) {
    // Blade.
    ctx.beginPath();
    ctx.moveTo(cx - dir * r * 0.8, cy + r * 0.8);
    ctx.lineTo(cx + dir * r * 0.85, cy - r * 0.85);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = Math.max(2.5, size / 5);
    ctx.stroke();
    ctx.strokeStyle = '#e8ecf0';
    ctx.lineWidth = Math.max(1.4, size / 9);
    ctx.stroke();
    // Guard and hilt.
    const gx = cx - dir * r * 0.45;
    const gy = cy + r * 0.45;
    ctx.beginPath();
    ctx.moveTo(gx - r * 0.28, gy - dir * r * 0.28);
    ctx.lineTo(gx + r * 0.28, gy + dir * r * 0.28);
    ctx.strokeStyle = '#d9a43a';
    ctx.lineWidth = Math.max(1.6, size / 8);
    ctx.stroke();
  }
  ctx.restore();
}

/** A golden crown (rulers). */
export function drawCrown(ctx: CanvasRenderingContext2D, x: number, y: number, crown: number): void {
  const h = crown * 0.72;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + h * 0.2);
  ctx.lineTo(x + crown * 0.27, y + h * 0.55);
  ctx.lineTo(x + crown * 0.5, y);
  ctx.lineTo(x + crown * 0.73, y + h * 0.55);
  ctx.lineTo(x + crown, y + h * 0.2);
  ctx.lineTo(x + crown, y + h);
  ctx.closePath();
  ctx.fillStyle = '#f4c542';
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#5a3c08';
  ctx.fill();
  ctx.stroke();
}

/** A small flag planted at the destination of a move order. */
export function drawFlagMark(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.strokeStyle = 'rgba(20,16,10,0.9)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - 16);
  ctx.stroke();
  ctx.fillStyle = '#f4c542';
  ctx.beginPath();
  ctx.moveTo(x, y - 16);
  ctx.lineTo(x + 10, y - 12.5);
  ctx.lineTo(x, y - 9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}
