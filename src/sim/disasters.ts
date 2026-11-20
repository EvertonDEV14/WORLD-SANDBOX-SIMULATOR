import { clamp, clamp01, mod } from '../core/math';
import { BIOMES } from '../world/biomes';
import { FOOD_GROUP_COUNT } from '../world/resources';
import { buildCone } from '../world/gen/generate';
import { CLIMATE_W, DX8, DY8 } from '../world/World';
import { yearFrac } from './Clock';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { animalsDisaster } from './animals';
import { abandon } from './migration';
import { breakBridges, cutRoads } from './roads';
import { recomputeTerritory, releaseTerritory } from './territory';
import { District } from '../world/World';
import { BUILDING_COUNT, Building, COHORTS, Death, Mem } from './types';

/**
 * Catastrophes, natural or unleashed by the player. Each one acts on the same world data as
 * everything else: it reshapes terrain, burns forest, wrecks buildings, spoils food and kills
 * people in proportion to how exposed they are.
 */

/** Kills a share of a settlement's people (individuals by chance, the crowd in proportion). */
export function strike(sim: Simulation, s: Settlement, share: number, cause: number, mitigate = true): number {
  if (share <= 0) return 0;
  // Warnings, solid buildings and emergency services save lives in modern cities (not at ground zero).
  share = Math.min(1, mitigate ? share * (1 - 0.7 * s.econ.medicine) : share);
  s.damage = Math.min(1, s.damage + share * 3);
  const p = sim.people;
  let dead = 0;
  for (const i of s.members.slice()) {
    if (p.alive[i] && sim.rng.chance(share)) {
      sim.killPerson(i, cause);
      dead++;
    }
  }
  for (let b = 0; b < COHORTS; b++) {
    const d = s.agg[b] * share;
    s.agg[b] -= d;
    dead += d;
    sim.stats.deaths += d;
  }
  // Survivors remember.
  for (const i of s.members) p.remember(i, Mem.DISASTER, sim.day, cause);
  return dead;
}

/** Destroys a share of the buildings; flimsy shelters matter less than masonry. */
function wreck(s: Settlement, share: number, masonryBias: number): number {
  let lost = 0;
  for (let b = 0; b < BUILDING_COUNT; b++) {
    const n = s.buildings[b];
    if (n === 0) continue;
    const vuln = b === Building.STONE_HOUSE ? masonryBias : b === Building.SHELTER ? 0.25 : 1;
    const k = Math.min(n, Math.round(n * clamp01(share * vuln)));
    s.buildings[b] = n - k;
    lost += k;
  }
  return lost;
}

function spoil(s: Settlement, share: number): void {
  for (let fg = 0; fg < FOOD_GROUP_COUNT; fg++) s.food[fg] *= 1 - clamp01(share);
}

function settlementsNear(sim: Simulation, x: number, y: number, radius: number): { s: Settlement; d: number }[] {
  const out: { s: Settlement; d: number }[] = [];
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const pos = s.position(sim.day);
    const d = sim.world.dist(x, y, pos.x, pos.y);
    if (d <= radius) out.push({ s, d });
  }
  return out;
}

// ───────────────────────────── earthquake ─────────────────────────────

export function earthquake(sim: Simulation, x: number, y: number, magnitude: number, divine: boolean): void {
  const world = sim.world;
  x = mod(Math.round(x), world.w);
  y = clamp(Math.round(y), 0, world.h - 1);
  const radius = 6 * Math.pow(Math.max(0.2, magnitude - 4.5), 1.3);
  sim.addEffect('quake', x, y, radius);
  // Strong quakes bring bridges down near the epicentre.
  if (magnitude >= 6) breakBridges(sim, x, y, radius * 0.6, Math.min(0.8, (magnitude - 5.5) * 0.25));
  animalsDisaster(sim, x, y, radius * 0.5, 0.1, 'terremoto');
  let dead = 0;
  let wrecked = 0;
  const hit: string[] = [];
  for (const { s, d } of settlementsNear(sim, x, y, radius)) {
    const force = clamp01(((magnitude - 5) / 4) * (1 - d / radius));
    if (force <= 0.01) continue;
    const lost = wreck(s, force * 0.9, 1.4);
    wrecked += lost;
    // People die under what falls on them: tents kill nobody, stone houses many.
    const heavy = (s.buildings[Building.STONE_HOUSE] * 2 + s.buildings[Building.HOUSE] + s.buildings[Building.HUT] * 0.4) / Math.max(1, s.buildingCount());
    const deaths = strike(sim, s, force * (0.03 + 0.3 * clamp01(heavy)), Death.EARTHQUAKE);
    dead += deaths;
    if (lost > 0 || deaths >= 1) {
      hit.push(s.name);
      s.note(sim.day, `Terremoto: ${lost} construções destruídas, ${Math.round(deaths)} mortos.`);
    }
  }
  const undersea = world.elevation[y * world.w + x] < 0;
  if (undersea && magnitude >= 7) tsunami(sim, x, y, radius * 2.2, (magnitude - 6) / 3);
  if (hit.length > 0 || divine || magnitude >= 7.5) {
    const where = hit.length > 0 ? ` Atingidos: ${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ' e outros' : ''}.` : '';
    const toll = dead >= 1 ? ` ${Math.round(dead)} mortos.` : '';
    sim.events.add(sim.day, 'disaster', `Terremoto de magnitude ${magnitude.toFixed(1)}.${where}${toll}`, x, y, dead >= 50 ? 2 : hit.length > 0 || divine ? 1 : 0);
  }
}

/** A wave floods low coasts around a point at sea. */
export function tsunami(sim: Simulation, x: number, y: number, radius: number, force: number): void {
  sim.addEffect('flood', x, y, radius);
  let dead = 0;
  const hit: string[] = [];
  for (const { s, d } of settlementsNear(sim, x, y, radius)) {
    if (!s.catchment || !s.catchment.coastal) continue;
    const i = Math.round(s.y) * sim.world.w + mod(Math.round(s.x), sim.world.w);
    if (sim.world.elevation[i] > 40) continue;
    const f = clamp01(force * (1 - d / radius) + 0.15);
    wreck(s, f * 0.7, 0.6);
    spoil(s, f * 0.7);
    dead += strike(sim, s, f * 0.25, Death.FLOOD);
    hit.push(s.name);
    s.note(sim.day, 'Uma grande onda varreu a costa.');
  }
  if (hit.length > 0) sim.events.add(sim.day, 'disaster', `Tsunami atinge ${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ' e outras costas' : ''}. ${Math.round(dead)} mortos.`, x, y, dead >= 50 ? 2 : 1);
}

// ───────────────────────────── volcano ─────────────────────────────

export function eruption(sim: Simulation, x: number, y: number, power: number, divine: boolean): void {
  const world = sim.world;
  x = mod(Math.round(x), world.w);
  y = clamp(Math.round(y), 2, world.h - 3);
  // Use an existing volcano if the point is on one; otherwise a new one is born.
  let v = world.volcanoes.find((o) => world.dist(o.x, o.y, x, y) <= 4);
  if (!v) {
    const names = ['Novo', 'Negro', 'Ardente', 'Fumegante', 'Vermelho', 'Trovão'];
    v = { x, y, activity: 0.6, lastEruption: sim.day, name: `Monte ${sim.rng.pick(names)}` };
    world.volcanoes.push(v);
    buildCone(world.elevation, world.w, world.h, x, y, 3.6, 500 + 500 * power);
    world.hydrologyStale = true;
  } else {
    x = v.x;
    y = v.y;
    buildCone(world.elevation, world.w, world.h, x, y, 2.6, 60 + 120 * power);
  }
  v.lastEruption = sim.day;
  world.markDirty('elevation', x - 6, y - 6, x + 6, y + 6);
  const lavaR = 2 + 2.5 * power;
  const ashR = 14 + 22 * power;
  sim.addEffect('eruption', x, y, ashR);
  animalsDisaster(sim, x, y, ashR * 0.6, 0.5, 'erupção vulcânica');

  // Lava and ash on the land.
  const r = Math.ceil(ashR);
  for (let dy = -r; dy <= r; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > ashR) continue;
      const i = yy * world.w + mod(x + dx, world.w);
      if (world.elevation[i] < 0) continue;
      const c4 = i * 4;
      if (d <= lavaR) {
        sim.noteDisturbed(i);
        world.landuse[c4 + 3] = 255;
        world.landuse[c4 + 2] = 255;
        world.landuse[c4] = 0;
        world.cover[c4] = 0;
      } else {
        const ash = (1 - d / ashR) * (0.5 + 0.5 * power);
        if (ash > 0.15) {
          sim.noteDisturbed(i);
          world.landuse[c4 + 2] = Math.max(world.landuse[c4 + 2], Math.round(ash * 200));
          world.cover[c4] = Math.round(world.cover[c4] * (1 - ash * 0.6));
        }
        // Volcanic ash weathers into rich soil.
        world.fertility[i] = Math.min(255, world.fertility[i] + Math.round(ash * 45));
      }
    }
  }
  world.markDirty('landuse', x - r, y - r, x + r, y + r);
  world.markDirty('cover', x - r, y - r, x + r, y + r);

  let dead = 0;
  const hit: string[] = [];
  for (const { s, d } of settlementsNear(sim, x, y, ashR)) {
    const f = clamp01(1 - d / ashR) * (0.5 + 0.5 * power);
    if (d <= lavaR + 1.5) {
      dead += strike(sim, s, 0.9, Death.ERUPTION);
      wreck(s, 1, 1);
    } else {
      dead += strike(sim, s, f * 0.2, Death.ERUPTION);
      wreck(s, f * 0.4, 0.8);
    }
    spoil(s, f * 0.8);
    s.dryMonths += 4; // ruined harvests
    hit.push(s.name);
    s.note(sim.day, `Erupção do ${v.name}: cinzas cobriram tudo.`);
  }
  // Big eruptions cool the whole planet for a few years.
  if (power > 0.6) sim.weather.globalTemp -= 0.5 + power;
  // Hot ejecta start fires.
  for (let k = 0; k < 6; k++) {
    const a = sim.rng.float() * Math.PI * 2;
    ignite(sim, x + Math.cos(a) * (lavaR + 1.5), y + Math.sin(a) * (lavaR + 1.5), true);
  }
  const where = hit.length > 0 ? ` Atingidos: ${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ' e outros' : ''}. ${Math.round(dead)} mortos.` : '';
  sim.events.add(sim.day, 'disaster', `Erupção do ${v.name}.${where}`, x, y, dead >= 50 || power > 0.7 ? 2 : hit.length > 0 || divine ? 1 : 0);
}

// ───────────────────────────── meteor ─────────────────────────────

export function meteor(sim: Simulation, x: number, y: number, size: number): void {
  const world = sim.world;
  x = mod(Math.round(x), world.w);
  y = clamp(Math.round(y), 2, world.h - 3);
  const craterR = 2 + size * 2.2;
  const blastR = 7 + size * 9;
  sim.addEffect('meteor', x, y, blastR);
  animalsDisaster(sim, x, y, blastR, 0.8, 'impacto de meteoro');
  const i0 = y * world.w + x;
  const sea = world.elevation[i0] < 0;

  // ── the ground: a bowl with a raised rim, scorched and burning around it ──
  const r = Math.ceil(blastR);
  for (let dy = -r; dy <= r; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= world.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > blastR) continue;
      const i = yy * world.w + mod(x + dx, world.w);
      const c4 = i * 4;
      if (d <= craterR * 1.35) {
        const t = d / craterR;
        const bowl = t < 1 ? -(220 + 260 * size) * (1 - t * t) : 0;
        const rim = (90 + 70 * size) * Math.exp(-((t - 1.05) * (t - 1.05)) / 0.03);
        world.elevation[i] += bowl + rim;
        if (world.elevation[i] >= 0) {
          world.landuse[c4] = 0;
          world.landuse[c4 + 2] = 255;
          world.landuse[c4 + 3] = t < 0.8 ? 220 : 0;
          sim.noteDisturbed(i);
          world.cover[c4] = 0;
        }
        // Nothing built survives inside the crater.
        world.urban.fill(0, c4, c4 + 4);
        world.landuse[c4 + 1] = 0;
        world.roads.fill(0, c4, c4 + 4);
        world.tileFlags[i] &= ~4;
      } else if (world.elevation[i] >= 0) {
        const f = 1 - d / blastR;
        sim.noteDisturbed(i);
        world.landuse[c4 + 2] = Math.max(world.landuse[c4 + 2], Math.round(f * 255));
        world.cover[c4] = Math.round(world.cover[c4] * (1 - f * 0.9));
        // The blast flattens neighbourhoods and tears up roads, more the closer to the impact.
        if (world.urban[c4] !== District.NONE && sim.rng.chance(0.25 + f)) {
          if (f > 0.55) {
            world.urban.fill(0, c4, c4 + 4);
            world.landuse[c4 + 1] = 0;
          } else {
            world.urban[c4] = District.DEGRADED;
            world.urban[c4 + 1] = Math.round(world.urban[c4 + 1] * (1 - f));
            world.urban[c4 + 2] = Math.min(world.urban[c4 + 2], 30);
          }
        }
        if ((world.roads[c4] !== 0 || world.roads[c4 + 2] !== 0) && sim.rng.chance(f * 1.4)) world.roads.fill(0, c4, c4 + 4);
      }
    }
  }
  world.hydrologyStale = true;
  world.markDirty('elevation', x - r, y - r, x + r, y + r);
  world.markDirty('landuse', x - r, y - r, x + r, y + r);
  world.markDirty('cover', x - r, y - r, x + r, y + r);
  world.markDirty('urban', x - r, y - r, x + r, y + r);
  world.markDirty('roads', x - r, y - r, x + r, y + r);
  world.markDirty('deposit', x - r, y - r, x + r, y + r);
  // Routes through the devastated area are cut (and with them the traffic on them); they will be
  // planned and built again later if the towns they served still exist.
  cutRoads(sim, x, y, blastR);

  // ── people and towns ──
  let dead = 0;
  const gone: string[] = [];
  const hit: { s: Settlement; d: number }[] = settlementsNear(sim, x, y, blastR);
  for (const { s, d } of hit) {
    const ground = d <= craterR * 1.1;
    // Inside the crater no one survives; in the blast zone the toll falls with distance and grows with size.
    const f = ground ? 1 : clamp01(Math.pow(1 - d / blastR, 1.2) * (0.75 + 0.25 * size));
    dead += strike(sim, s, f, Death.METEOR, false);
    wreck(s, ground ? 1 : f * 1.2, 1);
    spoil(s, ground ? 1 : f);
    for (let g = 0; g < s.goods.length; g++) s.goods[g] *= 1 - (ground ? 1 : f);
    s.damage = Math.min(1, s.damage + (ground ? 1 : f * 1.5));
    s.farmArea *= 1 - f;
    s.catchment = null;
    gone.push(s.name);
    s.note(sim.day, 'Um meteoro caiu do céu.');
  }
  // A town wiped out — or now at the bottom of a crater lake — collapses into ruins.
  for (const { s, d } of hit) {
    if (!s.alive) continue;
    const ci = Math.round(s.y) * world.w + mod(Math.round(s.x), world.w);
    const drowned = world.elevation[ci] < 0 || world.cover[ci * 4 + 2] > 127;
    if (d <= craterR * 1.1 || drowned || s.population() < 4) {
      abandon(sim, s, drowned ? 'cratera inundada após o impacto de um meteoro' : 'destruída por um meteoro');
    }
  }
  if (sea) tsunami(sim, x, y, blastR * 3, 0.6 + size * 0.3);
  if (size >= 2) sim.weather.globalTemp -= 0.6 * size;
  for (let k = 0; k < 8; k++) {
    const a = sim.rng.float() * Math.PI * 2;
    ignite(sim, x + Math.cos(a) * blastR * 0.8, y + Math.sin(a) * blastR * 0.8, true);
  }
  // Land in the area changes hands: survivors and neighbours re-survey it.
  recomputeTerritory(sim, x - r - 2, y - r - 2, x + r + 2, y + r + 2);
  const where = gone.length > 0 ? ` Atingidos: ${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ' e outros' : ''}. ${Math.round(dead).toLocaleString('pt-BR')} mortos.` : '';
  sim.events.add(sim.day, 'disaster', `Um meteoro atinge ${sea ? 'o mar' : 'a terra'}.${where}`, x, y, 2);
}

// ───────────────────────────── fire ─────────────────────────────

function fuelOf(sim: Simulation, i: number): number {
  const world = sim.world;
  if (world.elevation[i] < 0 || world.cover[i * 4 + 2] > 127) return 0;
  if (world.landuse[i * 4 + 2] > 150 || world.landuse[i * 4 + 3] > 0) return 0;
  const forest = world.cover[i * 4] / 255;
  const grass = BIOMES[world.cover[i * 4 + 1]].pasture * 0.3;
  return Math.max(forest, grass);
}

/** 0 (soaked) .. 1 (tinder dry) for the climate cell containing a tile, cached for the month. */
function dryness(sim: Simulation, i: number): number {
  const world = sim.world;
  const month = Math.floor(sim.day / 30);
  if (month !== sim.drynessMonth) {
    sim.drynessCache.clear();
    sim.drynessMonth = month;
  }
  const drynessCache = sim.drynessCache;
  const x = i % world.w;
  const y = (i / world.w) | 0;
  const cell = ((y / world.cell) | 0) * CLIMATE_W + ((x / world.cell) | 0);
  let d = drynessCache.get(cell);
  if (d === undefined) {
    const rain = world.precipAt(i, yearFrac(sim.day)) * sim.weather.rainFactor(x, y, sim.day);
    const cold = world.tempAt(i, yearFrac(sim.day)) < 2 ? 0.3 : 1;
    d = clamp01(1 - rain / 75) * cold;
    drynessCache.set(cell, d);
  }
  return d;
}

/** Sets a tile alight if there is anything to burn. */
export function ignite(sim: Simulation, x: number, y: number, force = false): boolean {
  const world = sim.world;
  const xi = mod(Math.round(x), world.w);
  const yi = Math.round(y);
  if (yi < 0 || yi >= world.h) return false;
  const i = yi * world.w + xi;
  if (sim.fires.has(i) || fuelOf(sim, i) < 0.08) return false;
  if (!force && dryness(sim, i) < 0.35) return false;
  sim.fires.set(i, 2);
  return true;
}

/** Daily spread of wildfires (cellular automaton driven by fuel and dryness). */
export function stepFires(sim: Simulation): void {
  const world = sim.world;
  const { w, h } = world;
  const next: number[] = [];
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  const tooMany = sim.fires.size > 3500;
  for (const [i, left] of sim.fires) {
    const x = i % w;
    const y = (i / w) | 0;
    if (!tooMany) {
      const dry = dryness(sim, i);
      for (let d = 0; d < 8; d++) {
        const ny = y + DY8[d];
        if (ny < 0 || ny >= h) continue;
        const j = ny * w + mod(x + DX8[d], w);
        if (sim.fires.has(j)) continue;
        const fuel = fuelOf(sim, j);
        if (fuel < 0.08) continue;
        if (sim.rng.float() < 0.3 * Math.pow(fuel, 0.6) * (0.08 + dry)) next.push(j);
      }
    }
    if (left <= 1) {
      sim.fires.delete(i);
      sim.noteDisturbed(i);
      world.landuse[i * 4 + 2] = 255;
      world.landuse[i * 4] = Math.round(world.landuse[i * 4] * 0.3);
      world.cover[i * 4] = Math.min(world.cover[i * 4], 18);
      // Fire reaching a settlement.
      const owner = world.owner[i];
      if (owner !== 0) {
        const s = sim.settlements[owner];
        if (s && s.alive && world.dist(x, y, s.x, s.y) < 1.6 && !s.travel) {
          const lost = wreck(s, 0.5, 0.2);
          spoil(s, 0.4);
          const dead = strike(sim, s, 0.03, Death.FIRE);
          s.note(sim.day, `Um incêndio atingiu o povoado: ${lost} construções queimadas.`);
          if (s.population() >= 100) sim.events.add(sim.day, 'disaster', `Incêndio atinge ${s.name}: ${lost} construções queimadas, ${Math.round(dead)} mortos.`, s.x, s.y, 1, s.id);
        }
      }
    } else sim.fires.set(i, left - 1);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  for (const j of next) if (!sim.fires.has(j)) sim.fires.set(j, 2);
  if (maxX >= minX) {
    world.markDirty('landuse', minX - 1, minY - 1, maxX + 1, maxY + 1);
    world.markDirty('cover', minX - 1, minY - 1, maxX + 1, maxY + 1);
  }
}

// ───────────────────────────── water and wind ─────────────────────────────

export function flood(sim: Simulation, x: number, y: number, radius: number, divine: boolean): void {
  sim.addEffect('flood', x, y, radius);
  breakBridges(sim, x, y, radius, 0.2);
  animalsDisaster(sim, x, y, radius, 0.3, 'enchente');
  let dead = 0;
  const hit: string[] = [];
  for (const { s, d } of settlementsNear(sim, x, y, radius)) {
    const c = s.catchment;
    if (!c || (c.river === 0 && !c.coastal && !c.freshWater)) continue;
    const f = clamp01(1 - d / radius) * 0.8 + 0.2;
    wreck(s, f * 0.35, 0.5);
    spoil(s, f * 0.6);
    s.dryMonths += 3; // drowned crops
    dead += strike(sim, s, f * 0.04, Death.FLOOD);
    hit.push(s.name);
    s.note(sim.day, 'As águas subiram e inundaram casas e lavouras.');
  }
  if (hit.length > 0 || divine) {
    sim.events.add(sim.day, 'disaster', hit.length > 0 ? `Inundação atinge ${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ' e outros' : ''}. ${Math.round(dead)} mortos.` : 'As águas sobem, mas não há ninguém por perto.', x, y, dead >= 50 ? 2 : dead >= 1 || divine ? 1 : 0);
  }
}

export function storm(sim: Simulation, x: number, y: number, radius: number, divine: boolean): void {
  const world = sim.world;
  sim.addEffect('storm', x, y, radius);
  animalsDisaster(sim, x, y, radius, 0.15, 'tempestade');
  let dead = 0;
  const hit: string[] = [];
  for (const { s, d } of settlementsNear(sim, x, y, radius)) {
    const f = clamp01(1 - d / radius) * 0.8 + 0.2;
    wreck(s, f * 0.3, 0.2);
    spoil(s, f * 0.2);
    dead += strike(sim, s, f * 0.015, Death.STORM);
    hit.push(s.name);
    s.note(sim.day, 'Uma tempestade violenta derrubou construções.');
  }
  // Windthrow in forests.
  const r = Math.ceil(radius);
  const cx = mod(Math.round(x), world.w);
  const cy = Math.round(y);
  for (let dy = -r; dy <= r; dy += 1) {
    const yy = cy + dy;
    if (yy < 0 || yy >= world.h) continue;
    for (let dx = -r; dx <= r; dx += 1) {
      if (dx * dx + dy * dy > radius * radius || !sim.rng.chance(0.25)) continue;
      const i = yy * world.w + mod(cx + dx, world.w);
      if (world.cover[i * 4] > 60) {
        sim.noteDisturbed(i);
        world.cover[i * 4] = Math.round(world.cover[i * 4] * 0.8);
      }
    }
  }
  world.markDirty('cover', cx - r, cy - r, cx + r, cy + r);
  if (hit.length > 0 || divine) {
    sim.events.add(sim.day, 'disaster', hit.length > 0 ? `Tempestade atinge ${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ' e outros' : ''}. ${Math.round(dead)} mortos.` : 'Uma tempestade varre terras desabitadas.', x, y, dead >= 50 ? 2 : dead >= 1 || divine ? 1 : 0);
  }
}

/** Regional drought (or blessed rains) lasting some months. */
export function climateSpell(sim: Simulation, kind: 'drought' | 'rain' | 'cold' | 'heat', x: number, y: number, radius: number, months: number, strength = 0.9): void {
  sim.weather.anomalies.push({ kind, x, y, radius, strength, start: sim.day, end: sim.day + Math.round(months * 30) });
  const label = kind === 'drought' ? 'Uma grande seca' : kind === 'rain' ? 'Chuvas abundantes' : kind === 'cold' ? 'Uma onda de frio' : 'Uma onda de calor';
  const names = settlementsNear(sim, x, y, radius).map((e) => e.s.name);
  sim.events.add(sim.day, 'weather', `${label} se instala${names.length > 0 ? ` sobre ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' e arredores' : ''}` : ''} por cerca de ${Math.round(months)} meses.`, x, y, 1);
}

/** Drowns a settlement whose ground has gone under water. */
export function drownIfSubmerged(sim: Simulation, s: Settlement): boolean {
  const world = sim.world;
  const i = Math.round(s.y) * world.w + mod(Math.round(s.x), world.w);
  if (world.elevation[i] >= 0 || s.travel) return false;
  const dead = strike(sim, s, 0.85, Death.FLOOD);
  s.note(sim.day, 'O chão afundou sob as águas.');
  sim.events.add(sim.day, 'disaster', `${s.name} foi engolida pelas águas. ${Math.round(dead)} mortos.`, s.x, s.y, 2);
  releaseTerritory(sim, s);
  return true;
}

// ───────────────────────────── nature's own schedule ─────────────────────────────

/** Monthly roll for natural catastrophes. Frequencies follow the planet's geology and climate. */
export function naturalHazards(sim: Simulation): void {
  const world = sim.world;
  const rng = sim.rng;
  const freq = sim.config.rules.disasters;
  const scale = (world.w / 2048) * freq;
  // A warmer planet has more extreme weather.
  const extreme = 1 + Math.min(2, sim.warming * 0.6);

  // Earthquakes: where plates grind.
  if (rng.chance(0.02 * scale)) {
    for (let tries = 0; tries < 40; tries++) {
      const cell = rng.int(world.hazard.length);
      if (rng.float() * 255 < world.hazard[cell]) {
        const cx = ((cell % CLIMATE_W) + rng.float()) * world.cell;
        const cy = (Math.floor(cell / CLIMATE_W) + rng.float()) * world.cell;
        const mag = Math.min(8.9, 5.2 + -Math.log(1 - rng.float()) * 0.75);
        earthquake(sim, cx, cy, mag, false);
        break;
      }
    }
  }
  // Volcanoes.
  for (const v of world.volcanoes) {
    if (rng.chance(v.activity * 0.00014 * freq)) {
      eruption(sim, v.x, v.y, 0.2 + rng.float() * 0.8, false);
      break;
    }
  }
  // Lightning fires in the dry season.
  if (rng.chance(0.05 * scale * extreme)) {
    for (let tries = 0; tries < 25; tries++) {
      const x = rng.int(world.w);
      const y = rng.int(world.h);
      const i = y * world.w + x;
      if (world.cover[i * 4] > 110 && dryness(sim, i) > 0.72 && ignite(sim, x, y)) break;
    }
  }
  // Tropical cyclones hit warm coasts in the warm season.
  if (rng.chance(0.03 * scale * extreme)) {
    const candidates: Settlement[] = [];
    for (const s of sim.settlements) {
      if (!s || !s.alive || !s.catchment || !s.catchment.coastal) continue;
      const lat = Math.abs(world.latitude(Math.round(s.y)));
      if (lat < 8 || lat > 32) continue;
      const i = Math.round(s.y) * world.w + mod(Math.round(s.x), world.w);
      if (world.tempAt(i, yearFrac(sim.day)) > 24) candidates.push(s);
    }
    if (candidates.length > 0) {
      const s = rng.pick(candidates);
      storm(sim, s.x + rng.range(-5, 5), s.y + rng.range(-5, 5), 10 + rng.float() * 8, false);
    }
  }
  // Droughts, heat waves, cold snaps and seasons of heavy rain over whole regions.
  if (rng.chance(0.045 * scale * extreme)) {
    for (let tries = 0; tries < 20; tries++) {
      const x = rng.float() * world.w;
      const y = world.h * (0.12 + rng.float() * 0.76);
      const i = Math.floor(y) * world.w + Math.floor(x);
      if (world.isWater(i)) continue;
      const t = world.tempMean(i);
      const p = world.precip(i);
      const roll = rng.float();
      const kind = roll < 0.38 ? (p < 1500 ? 'drought' : 'rain') : roll < 0.62 ? 'heat' : roll < 0.8 ? (t < 18 ? 'cold' : 'heat') : 'rain';
      climateSpell(sim, kind, x, y, 25 + rng.float() * 45, 2 + rng.float() * (kind === 'drought' ? 10 : 3), 0.5 + rng.float() * 0.45);
      if (kind === 'heat' && rng.chance(0.5)) {
        // Heat dries the forests: fires follow.
        for (let k = 0; k < 6; k++) {
          const fx = mod(Math.round(x + rng.range(-20, 20)), world.w);
          const fy = clamp(Math.round(y + rng.range(-20, 20)), 1, world.h - 2);
          if (world.cover[(fy * world.w + fx) * 4] > 110 && ignite(sim, fx, fy)) break;
        }
      }
      break;
    }
  }
  // River floods after exceptionally wet months.
  if (rng.chance(0.03 * scale * extreme)) {
    const candidates: Settlement[] = [];
    for (const s of sim.settlements) {
      if (!s || !s.alive || s.nomadic || !s.catchment || s.catchment.river < 60) continue;
      if (sim.weather.rainFactor(s.x, s.y, sim.day) > 1.75) candidates.push(s);
    }
    if (candidates.length > 0) {
      const s = rng.pick(candidates);
      flood(sim, s.x, s.y, 9, false);
    }
  }
}
