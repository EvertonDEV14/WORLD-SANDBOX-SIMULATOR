/**
 * Sound of the world, synthesised in the browser (Web Audio, no sound files).
 *
 * Continuous layers — wind, rain, sea waves, rivers, forest, the murmur of crowds, traffic and
 * industry — follow what the camera is looking at and how close it is; one-off sounds — birds,
 * bells, thunder after the real lightning of the simulation, battles (blades or gunfire, by
 * era), explosions, fires, construction, rocket launches — answer to events on screen; a quiet
 * generative music changes mode with the era. Five volumes (ambient, cities, events, music,
 * effects) and a master volume are kept in this browser.
 *
 * Browsers only allow sound after the player interacts with the page: the engine starts on the
 * first click or key press.
 */

export interface AudioVolumes {
  master: number;
  ambient: number;
  city: number;
  events: number;
  music: number;
  effects: number;
  muted: boolean;
}

const DEFAULT_VOLUMES: AudioVolumes = { master: 0.7, ambient: 0.7, city: 0.6, events: 0.8, music: 0.3, effects: 0.6, muted: false };
const STORE = 'ws-audio-volumes';

/** What the camera sees, sampled a few times a second by the game. */
export interface SoundEnv {
  zoom: number;
  /** 0 … 1 of land around the view centre. */
  land: number;
  coast: number;
  forest: number;
  river: number;
  night: number;
  rain: number;
  storm: number;
  snow: number;
  /** Murmur of the cities in view (0 … 1). */
  crowd: number;
  traffic: number;
  industry: number;
  /** Highest era among the towns in view. */
  era: number;
  /** Armies fighting in view, and whether they have gunpowder. */
  battles: number;
  gunpowder: boolean;
  fires: number;
  building: number;
  tornado: number;
}

type Layer = { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode };

export class SoundScape {
  volumes: AudioVolumes = { ...DEFAULT_VOLUMES };
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: Record<'ambient' | 'city' | 'events' | 'music' | 'effects', GainNode> | null = null;
  private noise: AudioBuffer | null = null;
  private layers: Record<string, Layer> = {};
  private lastShot: Record<string, number> = {};
  private nextNote = 0;
  private started = false;

  constructor() {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) this.volumes = { ...DEFAULT_VOLUMES, ...(JSON.parse(raw) as Partial<AudioVolumes>) };
    } catch {
      // Storage may be blocked (private windows): defaults then.
    }
  }

  /** Starts the engine on the first gesture (browsers require it). Safe to call many times. */
  unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    this.started = true;
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    const mk = (): GainNode => {
      const g = ctx.createGain();
      g.connect(this.master as GainNode);
      return g;
    };
    this.bus = { ambient: mk(), city: mk(), events: mk(), music: mk(), effects: mk() };
    // Two seconds of white noise, the raw material of wind, rain, waves and crowds.
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const layer = (name: string, bus: GainNode, type: BiquadFilterType, freq: number, q = 0.7): void => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      src.playbackRate.value = 0.8 + Math.random() * 0.4;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(bus);
      src.start();
      this.layers[name] = { src, filter, gain };
    };
    const b = this.bus;
    layer('wind', b.ambient, 'bandpass', 420, 0.6);
    layer('rain', b.ambient, 'highpass', 2200, 0.4);
    layer('waves', b.ambient, 'lowpass', 520, 0.5);
    layer('river', b.ambient, 'bandpass', 1300, 0.9);
    layer('forest', b.ambient, 'highpass', 3800, 0.3);
    layer('crowd', b.city, 'bandpass', 900, 1.4);
    layer('traffic', b.city, 'lowpass', 260, 0.8);
    layer('industry', b.city, 'bandpass', 140, 3);
    layer('fire', b.events, 'bandpass', 2500, 0.5);
    layer('tornado', b.events, 'bandpass', 180, 0.8);
    this.applyVolumes();
  }

  setVolume(key: keyof Omit<AudioVolumes, 'muted'>, v: number): void {
    this.volumes[key] = Math.max(0, Math.min(1, v));
    this.applyVolumes();
    this.save();
  }

  setMuted(m: boolean): void {
    this.volumes.muted = m;
    this.applyVolumes();
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.volumes));
    } catch {
      // Not stored: only this session keeps the choice.
    }
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.master || !this.bus) return;
    const t = this.ctx.currentTime;
    const v = this.volumes;
    this.master.gain.setTargetAtTime(v.muted ? 0 : v.master, t, 0.1);
    this.bus.ambient.gain.setTargetAtTime(v.ambient, t, 0.1);
    this.bus.city.gain.setTargetAtTime(v.city, t, 0.1);
    this.bus.events.gain.setTargetAtTime(v.events, t, 0.1);
    this.bus.music.gain.setTargetAtTime(v.music, t, 0.1);
    this.bus.effects.gain.setTargetAtTime(v.effects, t, 0.1);
  }

  private set(name: string, level: number, freq?: number): void {
    const l = this.layers[name];
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    l.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)), t, 0.6);
    if (freq !== undefined) l.filter.frequency.setTargetAtTime(freq, t, 0.8);
  }

  /** A few times a second: the layers follow the view; some one-off sounds come up by chance. */
  update(env: SoundEnv): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const z = env.zoom;
    const far = Math.max(0, Math.min(1, (8 - z) / 7));
    const near = Math.max(0, Math.min(1, (z - 10) / 60));
    const t = this.ctx.currentTime;
    const gust = 0.5 + 0.5 * Math.sin(t * 0.13) * Math.sin(t * 0.07 + 1.3);
    // Wind: the planet from afar, storms and blizzards anywhere.
    this.set('wind', 0.05 + 0.18 * far + 0.25 * env.storm + 0.3 * env.snow + 0.08 * gust, 300 + 500 * gust + 400 * env.storm);
    this.set('rain', 0.38 * env.rain + 0.2 * env.storm);
    // The sea: waves on the coasts and over the open ocean (slow swell).
    const swell = 0.6 + 0.4 * Math.sin(t * 0.7) * Math.sin(t * 0.23);
    this.set('waves', (0.06 + 0.32 * env.coast + 0.12 * (1 - env.land)) * swell * (0.4 + 0.6 * (1 - far)), 380 + 260 * swell);
    this.set('river', 0.22 * env.river * near);
    this.set('forest', 0.06 * env.forest * (0.3 + 0.7 * near) * (1 - env.rain * 0.5));
    // Cities: crowds, markets and streets; traffic and industry in modern times.
    this.set('crowd', 0.3 * env.crowd * (env.night > 0.6 ? 0.35 : 1), 700 + 400 * Math.sin(t * 0.9));
    this.set('traffic', 0.35 * env.traffic * (env.night > 0.6 ? 0.5 : 1));
    this.set('industry', 0.22 * env.industry);
    this.set('fire', Math.min(0.45, 0.15 * env.fires));
    this.set('tornado', 0.55 * env.tornado, 140 + 80 * gust);
    // ── one-off sounds ──
    if (env.forest > 0.3 && env.night < 0.5 && near > 0.1 && env.rain < 0.3 && this.chance('bird', 1.2)) this.chirp();
    if (env.crowd > 0.15 && env.era >= 6 && env.era <= 10 && this.chance('bell', 25)) this.bell();
    if (env.battles > 0 && this.chance('battle', 0.35)) (env.gunpowder ? this.gunshot() : this.clash());
    if (env.building > 0 && near > 0.2 && this.chance('hammer', 1.5)) this.hammer();
    this.music(env);
  }

  private chance(name: string, every: number): boolean {
    if (!this.ctx) return false;
    const t = this.ctx.currentTime;
    const last = this.lastShot[name] ?? -1e9;
    if (t - last < every * 0.5) return false;
    if (Math.random() > 0.25) return false;
    this.lastShot[name] = t;
    return true;
  }

  // ───────────────────────────── voices ─────────────────────────────

  private osc(bus: GainNode, type: OscillatorType, f0: number, f1: number, dur: number, peak: number, delay = 0): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private burst(bus: GainNode, freq: number, q: number, dur: number, peak: number, delay = 0, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx as AudioContext;
    if (!this.noise) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private chirp(): void {
    if (!this.bus) return;
    const base = 2200 + Math.random() * 1800;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) this.osc(this.bus.ambient, 'sine', base, base * (1.2 + Math.random() * 0.3), 0.08, 0.05, k * 0.11);
  }

  private bell(): void {
    if (!this.bus) return;
    const f = 330 + Math.random() * 80;
    for (const [m, a] of [[1, 0.06], [2.01, 0.03], [2.76, 0.02], [4.07, 0.01]]) this.osc(this.bus.city, 'sine', f * m, f * m * 0.998, 3.2, a);
  }

  private clash(): void {
    if (!this.bus) return;
    this.burst(this.bus.events, 3400 + Math.random() * 1500, 6, 0.12, 0.12);
    this.osc(this.bus.events, 'triangle', 1800 + Math.random() * 600, 1200, 0.15, 0.04);
    if (Math.random() < 0.4) this.burst(this.bus.events, 600, 0.8, 0.6, 0.05, 0.05);
  }

  private gunshot(): void {
    if (!this.bus) return;
    const n = 1 + Math.floor(Math.random() * 4);
    for (let k = 0; k < n; k++) this.burst(this.bus.events, 900 + Math.random() * 600, 0.7, 0.25, 0.18, k * (0.08 + Math.random() * 0.12), 'lowpass');
  }

  private hammer(): void {
    if (!this.bus) return;
    for (let k = 0; k < 3; k++) this.osc(this.bus.city, 'square', 220 + Math.random() * 40, 120, 0.06, 0.03, k * 0.32);
  }

  /** Thunder some time after a lightning strike seen on screen (the farther, the later and softer). */
  thunder(distance01: number): void {
    if (!this.bus || !this.ctx) return;
    const delay = 0.2 + distance01 * 2.5;
    const peak = 0.35 * (1 - distance01 * 0.6);
    this.burst(this.bus.events, 2400, 0.6, 0.25, peak * 0.6, delay, 'lowpass');
    this.burst(this.bus.events, 120, 0.7, 2.6 + Math.random(), peak, delay + 0.05, 'lowpass');
  }

  /** A blast: meteor, eruption, explosion. */
  boom(strength = 1): void {
    if (!this.bus) return;
    this.burst(this.bus.events, 90, 0.7, 2.2, Math.min(0.6, 0.3 * strength), 0, 'lowpass');
    this.osc(this.bus.events, 'sine', 70, 30, 1.6, Math.min(0.4, 0.2 * strength));
  }

  /** The ground shakes. */
  rumble(): void {
    if (!this.bus) return;
    this.burst(this.bus.events, 60, 0.6, 3.5, 0.4, 0, 'lowpass');
  }

  /** A rocket leaving the pad. */
  roar(): void {
    if (!this.bus || !this.ctx) return;
    this.burst(this.bus.events, 220, 0.5, 5.5, 0.35, 0, 'lowpass');
    this.burst(this.bus.events, 1400, 0.4, 4.5, 0.08, 0.3);
  }

  /** Interface: a power used, a button pressed. */
  click(kind: 'tool' | 'notice' = 'tool'): void {
    if (!this.bus) return;
    if (kind === 'tool') this.osc(this.bus.effects, 'triangle', 660, 520, 0.09, 0.08);
    else this.osc(this.bus.effects, 'sine', 880, 990, 0.12, 0.05);
  }

  // ───────────────────────────── music ─────────────────────────────

  /** A slow generative melody: modal in old eras, major pentatonic in modern ones. */
  private music(env: SoundEnv): void {
    if (!this.ctx || !this.bus || this.volumes.music <= 0.01) return;
    const t = this.ctx.currentTime;
    if (t < this.nextNote) return;
    const ancient = [0, 2, 3, 7, 9];
    const medieval = [0, 2, 3, 5, 7, 10];
    const modern = [0, 2, 4, 7, 9];
    const scale = env.era <= 5 ? ancient : env.era <= 8 ? medieval : modern;
    const root = env.night > 0.6 ? 196 : 220;
    const deg = scale[Math.floor(Math.random() * scale.length)];
    const oct = Math.random() < 0.3 ? 2 : 1;
    const f = root * oct * Math.pow(2, deg / 12);
    const dur = 1.6 + Math.random() * 1.8;
    this.osc(this.bus.music, env.era >= 9 ? 'triangle' : 'sine', f, f * 0.999, dur, 0.05);
    if (Math.random() < 0.35) this.osc(this.bus.music, 'sine', f / 2, f / 2, dur * 1.5, 0.035);
    this.nextNote = t + dur * (0.7 + Math.random() * 0.8);
  }

  dispose(): void {
    try {
      void this.ctx?.close();
    } catch {
      // Already closed.
    }
    this.ctx = null;
    this.started = false;
  }
}
