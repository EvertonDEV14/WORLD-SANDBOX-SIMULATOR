import { migrateBloc } from './orgs';
import { restoreFootball, serializeFootball } from './football';
import { Rng } from '../core/rng';
import { World, type WorldBuffers } from '../world/World';
import { Animals } from './animals';
import { EventLog } from './events';
import { People } from './People';
import { migratePolity } from './politics';
import { Simulation, normalizeConfig, type SimConfig } from './Simulation';
import { Settlement, migrateSettlement } from './Settlement';
import { emptyMeteo, type MeteoState } from './meteo';
import { ensurePlants } from './energy';
import { emptyMedia, type MediaState } from './media';
import { emptySpace, type SpaceState } from './space';
import { CALENDAR } from './Clock';
import { plantKind } from './power';

/**
 * Saving and loading whole worlds.
 *
 * A save is one binary blob: a JSON header describing the object tree, followed by the raw bytes
 * of every typed array (terrain layers, the people columns, cohorts, stocks…). Nothing is
 * regenerated on load, so player edits to terrain and the exact state of every person survive, and
 * a loaded world continues deterministically. The blob is gzip-compressed when the platform offers
 * CompressionStream.
 */

const MAGIC = 0x4d495357; // "WSIM"
export const SAVE_VERSION = 2;

type TypedArray = Float32Array | Float64Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;
const CTORS: Record<string, { new (n: number): TypedArray; BYTES_PER_ELEMENT: number }> = {
  Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array,
};

function isTyped(v: unknown): v is TypedArray {
  return ArrayBuffer.isView(v) && !(v instanceof DataView);
}

/** Serialises an object tree containing typed arrays into a single buffer. */
export function pack(root: unknown): Uint8Array {
  const chunks: TypedArray[] = [];
  let offset = 0;
  const walk = (v: unknown): unknown => {
    if (isTyped(v)) {
      const pad = (8 - (offset % 8)) % 8;
      offset += pad;
      const entry = { $t: v.constructor.name, o: offset, n: v.length };
      chunks.push(v);
      offset += v.byteLength;
      return entry;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v instanceof Map) return { $m: Array.from(v.entries()).map(walk) };
    if (v instanceof Set) return { $s: Array.from(v.values()).map(walk) };
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === 'function') continue;
        out[k] = walk(val);
      }
      return out;
    }
    return v;
  };
  const tree = walk(root);
  const json = new TextEncoder().encode(JSON.stringify(tree));
  const headerLen = 16 + json.length;
  const dataStart = headerLen + ((8 - (headerLen % 8)) % 8);
  const out = new Uint8Array(dataStart + offset);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, SAVE_VERSION, true);
  dv.setUint32(8, json.length, true);
  dv.setUint32(12, dataStart, true);
  out.set(json, 16);
  // Second pass: copy the arrays at the offsets assigned above.
  let o = 0;
  for (const c of chunks) {
    o += (8 - (o % 8)) % 8;
    out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), dataStart + o);
    o += c.byteLength;
  }
  return out;
}

export function unpack(bytes: Uint8Array): unknown {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('Arquivo de salvamento inválido.');
  const version = dv.getUint32(4, true);
  if (version > SAVE_VERSION) throw new Error('Este salvamento foi criado por uma versão mais nova do jogo.');
  const jsonLen = dv.getUint32(8, true);
  const dataStart = dv.getUint32(12, true);
  const tree = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + jsonLen)));
  const revive = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(revive);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.$t === 'string') {
        const Ctor = CTORS[o.$t];
        const n = o.n as number;
        const start = bytes.byteOffset + dataStart + (o.o as number);
        // Copy out so every array owns its memory.
        const buf = bytes.buffer.slice(start, start + n * Ctor.BYTES_PER_ELEMENT);
        return new (Ctor as unknown as { new (b: ArrayBuffer): TypedArray })(buf as ArrayBuffer);
      }
      if (Array.isArray(o.$m)) return new Map((o.$m as unknown[]).map(revive) as [unknown, unknown][]);
      if (Array.isArray(o.$s)) return new Set((o.$s as unknown[]).map(revive));
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(o)) out[k] = revive(val);
      return out;
    }
    return v;
  };
  return revive(tree);
}

export interface SaveMeta {
  name: string;
  savedAt: number;
  year: number;
  population: number;
  width: number;
  seed: number;
  version: number;
}

/** Captures the complete state of a running game. */
export function saveGame(sim: Simulation, name: string): Uint8Array {
  const world = sim.world;
  const meta: SaveMeta = {
    name,
    savedAt: Date.now(),
    year: sim.year + sim.yearOffset,
    population: Math.round(sim.totalPopulation()),
    width: world.w,
    seed: world.params.seed,
    version: SAVE_VERSION,
  };
  const s = sim as unknown as Record<string, unknown>;
  const state = {
    meta,
    world: world.buffers(),
    sim: {
      day: sim.day,
      rng: sim.rng.getState(),
      config: sim.config,
      people: sim.people.serialize(),
      settlements: sim.settlements,
      freeIds: s.freeIds,
      placeNames: sim.placeNames,
      polities: sim.polities,
      cultures: sim.cultures,
      events: { list: sim.events.list, nextId: sim.events.nextId },
      travelling: sim.travelling,
      ruins: sim.ruins,
      firstTech: sim.firstTech,
      firstSpecies: sim.firstSpecies,
      worldEra: sim.worldEra,
      flags: sim.flags,
      stats: sim.stats,
      deathsByCause: sim.deathsByCause,
      history: sim.history,
      disturbed: sim.disturbed,
      fires: sim.fires,
      springs: sim.springs,
      usedStyles: s.usedStyles,
      wild: { plants: sim.wild.plants, game: sim.wild.game, lastDay: sim.wild.lastDay },
      weather: { anomalies: sim.weather.anomalies, globalTemp: sim.weather.globalTemp },
      // ── version 2: the modern world ──
      natureRng: sim.natureRng.getState(),
      provinces: sim.provinces,
      parties: sim.parties,
      memberships: sim.memberships,
      relations: sim.relations,
      wars: sim.wars,
      blocs: sim.blocs,
      countryNeighbors: sim.countryNeighbors,
      companies: sim.companies,
      topCompany: sim.topCompany,
      roadEdges: sim.roadEdges,
      roadIndex: sim.roadIndex,
      roadQueue: sim.roadQueue,
      animals: sim.animals.serialize(),
      sports: sim.sports,
      football: serializeFootball(sim.football),
      voyages: sim.voyages,
      oilShock: sim.oilShock,
      warming: sim.warming,
      warmingApplied: sim.warmingApplied,
      sweepPart: sim.sweepPart,
      rulersPast: sim.rulersPast,
      commodityPrice: sim.commodityPrice,
      customNames: sim.customNames,
      // ── version 3: the sandbox expansion ──
      milestones: sim.milestones,
      expeditions: sim.expeditions,
      nextExpeditionId: sim.nextExpeditionId,
      armies: sim.armies,
      nextArmyId: sim.nextArmyId,
      meteo: sim.meteo,
      plants: sim.plants,
      nextPlantId: sim.nextPlantId,
      radiation: sim.radiation,
      media: sim.media,
      space: sim.space,
      yearOffset: sim.yearOffset,
      namesUsed: sim.namesUsed,
    },
  };
  return pack(state);
}

/** Rebuilds a world and its simulation from a save. */
export function loadGame(bytes: Uint8Array): { sim: Simulation; meta: SaveMeta } {
  const state = unpack(bytes) as {
    meta: SaveMeta;
    world: WorldBuffers;
    sim: Record<string, unknown>;
  };
  const world = new World(state.world);
  const d = state.sim;
  const sim = new Simulation(world, normalizeConfig((d.config ?? {}) as Partial<SimConfig>));
  // Worlds saved before the city size limit existed keep growing as they did.
  const savedRules = ((d.config ?? {}) as Partial<SimConfig>).rules as Partial<SimConfig['rules']> | undefined;
  if (!savedRules || savedRules.maxCityPop === undefined) sim.config.rules.maxCityPop = 0;
  const any = sim as unknown as Record<string, unknown>;
  sim.day = d.day as number;
  sim.rng = new Rng(1);
  sim.rng.setState(d.rng as number[]);
  sim.people = People.deserialize(d.people as ReturnType<People['serialize']>);
  sim.settlements = (d.settlements as (Record<string, unknown> | null)[]).map((raw) => {
    if (!raw) return null;
    const st = Object.assign(new Settlement(), raw) as Settlement;
    migrateSettlement(st);
    return st;
  });
  any.freeIds = d.freeIds;
  sim.placeNames = d.placeNames as string[];
  sim.polities = d.polities as Simulation['polities'];
  sim.cultures = d.cultures as Simulation['cultures'];
  const ev = d.events as { list: EventLog['list']; nextId: number };
  sim.events = new EventLog();
  sim.events.list = EventLog.migrate(ev.list);
  sim.events.nextId = ev.nextId;
  sim.travelling = d.travelling as Set<number>;
  sim.ruins = d.ruins as Simulation['ruins'];
  sim.firstTech = d.firstTech as typeof sim.firstTech;
  sim.firstSpecies = d.firstSpecies as Set<string>;
  sim.worldEra = d.worldEra as number;
  sim.flags = d.flags as Simulation['flags'];
  sim.stats = d.stats as Simulation['stats'];
  sim.deathsByCause = d.deathsByCause as typeof sim.deathsByCause;
  sim.history = d.history as Simulation['history'];
  sim.disturbed = d.disturbed as Map<number, number>;
  sim.fires = d.fires as Map<number, number>;
  sim.springs = d.springs as Map<number, number>;
  any.usedStyles = d.usedStyles;
  const wild = d.wild as { plants: Float32Array; game: Float32Array; lastDay: Int32Array };
  sim.wild.plants = wild.plants;
  sim.wild.game = wild.game;
  sim.wild.lastDay = wild.lastDay;
  const weather = d.weather as { anomalies: Simulation['weather']['anomalies']; globalTemp: number };
  sim.weather.anomalies = weather.anomalies;
  sim.weather.globalTemp = weather.globalTemp;
  // Version 2 state (older saves start the modern systems empty).
  if (d.natureRng) sim.natureRng.setState(d.natureRng as number[]);
  const arr = <T>(k: string): T[] => (Array.isArray(d[k]) ? (d[k] as T[]) : []);
  sim.provinces = arr('provinces');
  sim.parties = arr('parties');
  sim.wars = arr('wars');
  sim.blocs = arr('blocs');
  for (const b of sim.blocs) migrateBloc(sim, b);
  sim.companies = arr('companies');
  sim.roadEdges = arr('roadEdges');
  sim.roadQueue = arr('roadQueue');
  sim.sports = arr('sports');
  sim.football = restoreFootball(d.football as Record<string, unknown> | undefined);
  sim.voyages = arr('voyages');
  if (d.memberships instanceof Map) sim.memberships = d.memberships as Simulation['memberships'];
  if (d.relations instanceof Map) sim.relations = d.relations as Simulation['relations'];
  if (d.countryNeighbors instanceof Map) sim.countryNeighbors = d.countryNeighbors as Simulation['countryNeighbors'];
  if (d.roadIndex instanceof Map) sim.roadIndex = d.roadIndex as Simulation['roadIndex'];
  if (d.rulersPast instanceof Map) sim.rulersPast = d.rulersPast as Simulation['rulersPast'];
  if (d.customNames instanceof Map) sim.customNames = d.customNames as Simulation['customNames'];
  if (d.milestones instanceof Set) sim.milestones = d.milestones as Set<string>;
  sim.expeditions = arr('expeditions');
  sim.nextExpeditionId = (d.nextExpeditionId as number) ?? 1;
  // Army groups (version 1.3): older saves start without any; wars raise them again.
  sim.armies = arr('armies');
  sim.nextArmyId = (d.nextArmyId as number) ?? 1;
  // Weather systems (version 1.3): older saves start with a clear sky.
  if (d.meteo) sim.meteo = { ...emptyMeteo(), ...(d.meteo as Partial<MeteoState>) };
  // Power plants as places (version 1.3): older saves get them from the plants counted in each town.
  sim.plants = arr('plants');
  sim.nextPlantId = (d.nextPlantId as number) ?? 1;
  sim.radiation = arr('radiation');
  // Cinema and games (version 1.3).
  if (d.media) sim.media = { ...emptyMedia(), ...(d.media as Partial<MediaState>) };
  // The space race (version 1.3).
  if (d.space) sim.space = { ...emptySpace(), ...(d.space as Partial<SpaceState>) };
  // The calendar the player chose.
  sim.yearOffset = (d.yearOffset as number) ?? 0;
  sim.namesUsed = arr('namesUsed');
  CALENDAR.offset = sim.yearOffset;
  ensurePlants(sim, (s) => plantKind(sim, s));
  if (d.animals) sim.animals = Animals.deserialize(d.animals as Record<string, unknown>);
  if (d.commodityPrice) sim.commodityPrice = d.commodityPrice as Simulation['commodityPrice'];
  sim.topCompany = (d.topCompany as number) ?? -1;
  sim.oilShock = (d.oilShock as number) ?? 0;
  sim.warming = (d.warming as number) ?? 0;
  sim.warmingApplied = (d.warmingApplied as number) ?? 0;
  sim.sweepPart = (d.sweepPart as number) ?? 0;
  for (const p of sim.polities) migratePolity(sim, p);
  sim.paletteVersion++;
  world.markAllDirty();
  return { sim, meta: state.meta };
}

/** Reads only the metadata of a save (for the load menu). */
export function readSaveMeta(bytes: Uint8Array): SaveMeta | null {
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== MAGIC) return null;
    const jsonLen = dv.getUint32(8, true);
    const text = new TextDecoder().decode(bytes.subarray(16, 16 + Math.min(jsonLen, 400)));
    const m = /"meta":(\{[^}]*\})/.exec(text);
    return m ? (JSON.parse(m[1]) as SaveMeta) : null;
  } catch {
    return null;
  }
}

// ───────────── compression ─────────────

async function pipe(bytes: Uint8Array, stream: { readable: ReadableStream; writable: WritableStream }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes);
  void writer.close();
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return bytes;
  return pipe(bytes, new CompressionStream('gzip') as unknown as { readable: ReadableStream; writable: WritableStream });
}

export async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
  // gzip magic 1f 8b; uncompressed saves start with "WSIM".
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador não consegue abrir salvamentos comprimidos.');
  return pipe(bytes, new DecompressionStream('gzip') as unknown as { readable: ReadableStream; writable: WritableStream });
}
