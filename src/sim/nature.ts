import { clamp, clamp01, mod } from '../core/math';
import { BIOMES, Biome } from '../world/biomes';
import { downscaleClimate } from '../world/gen/climate';
import { assignCover } from '../world/gen/cover';
import { CLIMATE_H, CLIMATE_W, District, TileFlag } from '../world/World';
import { polityDisplayName } from './country';
import type { Simulation } from './Simulation';
import { Tech, eraOf } from './tech';

/**
 * The living land.
 *
 * Forests grow back by themselves wherever people do not farm or build: every tile slowly returns
 * towards the tree cover its climate and soil support (fast in the humid tropics, slowly in the
 * boreal north), so the world stays green without the player planting trees. Bare, cleared ground
 * loses fertility; countries that care about the environment create reserves and replant. And the
 * smoke of industry slowly warms the whole planet, shifting climates and biomes.
 */

/** Rows handled per call of the regrowth sweep (the whole planet every ~40 calls). */
const SWEEP_PARTS = 40;

/** Natural tree cover (0..255) a tile would hold if left alone. */
export function potentialCover(sim: Simulation, i: number): number {
  const world = sim.world;
  const p = world.potential[i];
  const biome = world.cover[i * 4 + 1];
  if (biome <= Biome.LAKE || biome === Biome.ICE) return 0;
  // Biome changes (climate change, divine edits) move the potential towards the new biome.
  const fromBiome = Math.round(BIOMES[biome].forest * 230);
  return Math.abs(p - fromBiome) > 90 ? fromBiome : p;
}

/** Called every few days: one stripe of the planet regrows. */
export function vegetationSweep(sim: Simulation): void {
  const world = sim.world;
  const { w, h } = world;
  const part = sim.sweepPart % SWEEP_PARTS;
  sim.sweepPart++;
  const y0 = Math.floor((part * h) / SWEEP_PARTS);
  const y1 = Math.floor(((part + 1) * h) / SWEEP_PARTS) - 1;
  const cover = world.cover;
  const landuse = world.landuse;
  let changed = false;
  let urbanCleared = false;
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c4 = i * 4;
      let district = world.urban[c4];
      // Districts that belong to no town, or that ended up under water, never linger.
      if (district !== District.NONE && (world.owner[i] === 0 || world.elevation[i] < 0 || cover[c4 + 2] > 127)) {
        world.urban.fill(0, c4, c4 + 4);
        landuse[c4 + 1] = 0;
        district = District.NONE;
        urbanCleared = true;
      }
      if (world.elevation[i] < 0) continue;
      if (cover[c4 + 2] > 127) continue;
      const farm = landuse[c4];
      const urban = landuse[c4 + 1];
      if (sim.fires.has(i) || landuse[c4 + 3] > 0) continue;
      let target = potentialCover(sim, i);
      if (district !== District.NONE) target = district === District.PARK ? Math.min(target, 170) : district === District.RES_LOW ? Math.min(target, 70) : Math.min(target, 25);
      else if (farm > 40) target = Math.min(target, Math.round(255 * (1 - (farm / 255) * 0.9) * 0.5));
      else if (urban > 60) target = Math.min(target, 50);
      const burnt = landuse[c4 + 2];
      if (burnt > 0) {
        landuse[c4 + 2] = Math.max(0, burnt - 20);
        target = Math.round(target * (1 - (burnt / 255) * 0.6));
        changed = true;
      }
      const cur = cover[c4];
      if (cur === target) continue;
      // Growth speed follows warmth and rain; a tree-planting country doubles it.
      const t = world.tempMean(i);
      const pr = world.precip(i);
      let rate = 3 + 9 * clamp01((t + 5) / 30) * clamp01(pr / 1500);
      const owner = world.owner[i];
      if (owner) {
        const s = sim.settlements[owner];
        const pol = s ? sim.polities[s.polity] : null;
        if (pol && pol.policy.environment > 0.5) rate *= 2;
      }
      if ((world.tileFlags[i] & TileFlag.PROTECTED) !== 0) rate *= 1.5;
      cover[c4] = cur < target ? Math.min(target, cur + Math.ceil(rate)) : Math.max(target, cur - 10);
      changed = true;
      // Long-cleared bare ground erodes.
      if (cur < 25 && target > 120 && farm < 40 && district === District.NONE && world.fertility[i] > 40 && sim.natureRng.chance(0.15)) world.fertility[i] -= 1;
    }
  }
  if (changed) {
    world.markDirty('cover', 0, y0, w - 1, y1);
    world.markDirty('landuse', 0, y0, w - 1, y1);
  }
  if (urbanCleared) world.markDirty('urban', 0, y0, w - 1, y1);
}

/** Yearly: environmental policies — nature reserves and replanting. */
export function natureYearly(sim: Simulation): void {
  const world = sim.world;
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3 || p.policy.environment < 0.45) continue;
    const cap = sim.settlements[p.capital];
    if (!cap || eraOf(cap.tech) < 9) continue;
    // Protect the best-preserved forests of a few cities each year.
    let protectedNow = 0;
    for (const sid of p.settlements) {
      const s = sim.settlements[sid];
      if (!s || !s.alive || !sim.rng.chance(0.15)) continue;
      const r = Math.ceil(s.reach);
      const cx = Math.round(s.x);
      const cy = Math.round(s.y);
      for (let dy = -r; dy <= r; dy += 2) {
        const y = cy + dy;
        if (y < 0 || y >= world.h) continue;
        for (let dx = -r; dx <= r; dx += 2) {
          const i = y * world.w + mod(cx + dx, world.w);
          if (world.owner[i] !== s.id || world.urban[i * 4] !== 0 || world.landuse[i * 4] > 40) continue;
          if (world.cover[i * 4] > 170 && sim.rng.chance(p.policy.environment * 0.35)) {
            for (let k = 0; k < 4; k++) {
              const j = Math.min(world.h - 1, y + (k >> 1)) * world.w + mod(cx + dx + (k & 1), world.w);
              if (world.owner[j] === s.id && world.urban[j * 4] === 0) world.tileFlags[j] |= TileFlag.PROTECTED;
            }
            protectedNow += 4;
          }
        }
      }
    }
    if (protectedNow > 0) world.markAllDirty('deposit');
    if (protectedNow > 200 && sim.rng.chance(0.3)) {
      sim.events.news(sim.day, 'weather', `${polityDisplayName(p)} cria novos parques nacionais e protege ${protectedNow.toLocaleString('pt-BR')} km² de florestas.`, cap.x, cap.y, 1, {
        country: p.id,
        headline: `${p.name} amplia suas áreas de preservação`,
        category: 'natureza',
      });
    }
  }
}

/** Yearly: industrial emissions warm the planet; climates shift a little at a time. */
export function climateYearly(sim: Simulation): void {
  if (!sim.config.rules.climateChange) return;
  let emissions = 0;
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3) continue;
    const cap = sim.settlements[p.capital];
    if (!cap || !cap.tech[Tech.STEAM]) continue;
    const clean = (cap.tech[Tech.RENEWABLES] ? 0.4 : 0) + (cap.tech[Tech.NUCLEAR] ? 0.15 : 0) + p.policy.environment * 0.3;
    emissions += (p.eco.industry + p.eco.mining * 2 + p.eco.gdp * 0.1) * clamp(1 - clean, 0.15, 1);
  }
  // Roughly: a modern world economy of 100 trillion Int$ warms the planet ~0.02 °C per year.
  const dT = emissions / 5e15;
  sim.warming += dT;
  if (sim.warming - sim.warmingApplied >= 0.25) {
    const step = sim.warming - sim.warmingApplied;
    sim.warmingApplied = sim.warming;
    applyWarming(sim, step);
    const anyCity = sim.settlements.find((s) => s && s.alive);
    sim.events.news(sim.day, 'weather', `A temperatura média do planeta já subiu ${sim.warming.toFixed(1).replace('.', ',')} °C desde a industrialização. Secas, ondas de calor e o derretimento do gelo se intensificam.`, anyCity ? anyCity.x : 0, anyCity ? anyCity.y : 0, 2, {
      headline: 'Aquecimento global se agrava',
      category: 'natureza',
    });
  }
}

/** Warms the climate normals (more near the poles) and lets biomes follow. */
function applyWarming(sim: Simulation, dT: number): void {
  const world = sim.world;
  for (let cy = 0; cy < CLIMATE_H; cy++) {
    const lat = Math.abs(90 - ((cy + 0.5) / CLIMATE_H) * 180);
    const polar = 1 + 1.2 * (lat / 90);
    for (let cx = 0; cx < CLIMATE_W; cx++) world.seaTemp[cy * CLIMATE_W + cx] += dT * polar;
  }
  // Re-derive climate bytes and biomes (one pass; done rarely).
  const b = world.buffers();
  downscaleClimate(b, sim.coverNoise, 0, 0, world.w - 1, world.h - 1);
  assignCover(b, sim.coverNoise, 0, 0, world.w - 1, world.h - 1, { resetForest: false, resetFertility: false });
  world.markAllDirty('climate');
  world.markAllDirty('cover');
  for (const s of sim.settlements) if (s && s.alive) s.catchment = null;
}
