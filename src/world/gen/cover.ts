import type { CoarseField } from '../../core/field';
import { clamp, clamp01, mod, smoothstep } from '../../core/math';
import type { CylNoise } from '../../core/noise';
import { BIOMES, Biome, classifyBiome } from '../biomes';
import { DX8, DY8, NO_FLOW, decAmp, decPrecip, decSeason, decTemp, type WorldBuffers } from '../World';

export interface CoverOptions {
  /** Recompute tree cover from the biome (generation) instead of keeping the current stand. */
  resetForest: boolean;
  /** Recompute soil fertility. */
  resetFertility: boolean;
  /** Volcanic potential, adds fertile volcanic soils. */
  volcanism?: CoarseField;
}

/**
 * Derives the living surface of each tile in a rectangle (inclusive, x may exceed the seam):
 * biome, tree cover, marsh wetness and soil fertility.
 */
export function assignCover(
  b: WorldBuffers,
  noise: CylNoise,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opt: CoverOptions,
): void {
  const w = b.params.width;
  const h = w >> 1;
  const elev = b.elevation;
  y0 = clamp(y0, 0, h - 1);
  y1 = clamp(y1, 0, h - 1);
  for (let y = y0; y <= y1; y++) {
    for (let xx = x0; xx <= x1; xx++) {
      const x = mod(xx, w);
      const i = y * w + x;
      const e = elev[i];
      const c4 = i * 4;
      if (e < 0) {
        b.cover[c4] = 0;
        b.cover[c4 + 1] = e > -200 ? Biome.SHELF : Biome.OCEAN;
        b.cover[c4 + 3] = 0;
        if (opt.resetFertility) b.fertility[i] = 0;
        continue;
      }
      if (b.cover[c4 + 2] > 127) {
        b.cover[c4] = 0;
        b.cover[c4 + 1] = Biome.LAKE;
        b.cover[c4 + 3] = 0;
        if (opt.resetFertility) b.fertility[i] = 0;
        continue;
      }
      const tMean = decTemp(b.climate[c4]);
      const precip = decPrecip(b.climate[c4 + 1]);
      const tAmp = decAmp(b.climate[c4 + 2]);
      const season = decSeason(b.climate[c4 + 3]);
      let biome = classifyBiome(tMean, tAmp, precip, season, e);

      // Local relief and shoreline.
      let slope = 0;
      let seaNeighbour = false;
      let waterNeighbour = false;
      let riverNeighbour = false;
      for (let d = 0; d < 8; d++) {
        const ny = y + DY8[d];
        if (ny < 0 || ny >= h) continue;
        const j = ny * w + mod(x + DX8[d], w);
        const ej = elev[j];
        if (ej < 0) {
          seaNeighbour = true;
          waterNeighbour = true;
        } else {
          const diff = Math.abs(ej - e);
          if (diff > slope) slope = diff;
          if (b.cover[j * 4 + 2] > 127) waterNeighbour = true;
          if (b.river[j * 2 + 1] > 0) riverNeighbour = true;
        }
      }
      const riverSize = b.river[i * 2 + 1];
      const q = b.discharge[i];
      const tWarm = tMean + tAmp;
      const tCold = tMean - tAmp;
      const n1 = noise.fbm(x, y, 1 / 18, 3);
      const n2 = noise.fbm(x + 3000, y, 1 / 9, 2);

      // Marshes: flat, low-lying, water-collecting ground in a humid climate.
      let marsh = 0;
      if (biome !== Biome.ICE && tWarm > 8 && biome !== Biome.HOT_DESERT && biome !== Biome.COLD_DESERT) {
        const flat = 1 - smoothstep(3, 12, slope);
        const dir = b.river[i * 2];
        let drop = 99;
        if (dir !== NO_FLOW) {
          const ny = y + DY8[dir];
          if (ny >= 0 && ny < h) drop = e - Math.max(0, elev[ny * w + mod(x + DX8[dir], w)]);
        }
        const sluggish = 1 - smoothstep(0.3, 1.6, drop);
        const collect = smoothstep(10, 55, q);
        const humid = smoothstep(450, 850, precip);
        marsh = flat * sluggish * collect * humid * (0.75 + 0.5 * n2);
        if (e < 3.5 && (seaNeighbour || waterNeighbour)) marsh = Math.max(marsh, flat * humid * (0.45 + 0.6 * n1));
        marsh = clamp01(marsh);
      }
      if (marsh > 0.5) biome = Biome.WETLAND;
      if (tCold >= 18.5 && seaNeighbour && e < 9 && precip > 700 && n1 > -0.2) biome = Biome.MANGROVE;

      b.cover[c4 + 1] = biome;
      b.cover[c4 + 3] = Math.round(marsh * 255);
      const def = BIOMES[biome];

      if (opt.resetForest) {
        let f = def.forest * (0.74 + 0.5 * n1);
        if (def.forest < 0.5 && def.forest > 0.01) {
          // Open biomes: tree cover follows moisture; rivers carry gallery forest into dry land.
          f += clamp(precip / 1400 - 0.3, -0.1, 0.25) * (0.5 + 0.5 * n2);
          if (riverSize > 0) f += 0.32;
          else if (riverNeighbour) f += 0.16;
        }
        if ((biome === Biome.HOT_DESERT || biome === Biome.COLD_DESERT) && riverSize > 0) f += 0.22;
        f *= 1 - smoothstep(220, 700, slope) * 0.78;
        f *= smoothstep(8, 11.5, tWarm);
        b.cover[c4] = Math.round(clamp01(f) * 255);
      }

      if (opt.resetFertility) {
        let fert = def.fertility * (0.82 + 0.36 * (n2 * 0.5 + 0.5));
        if (riverSize > 0) fert = Math.max(fert, 0.56) + 0.14 + (riverSize / 255) * 0.2;
        else if (riverNeighbour) fert = Math.max(fert, 0.4) + 0.08;
        if (opt.volcanism) fert += opt.volcanism.sample(x, y) * 0.22;
        fert *= 1 - smoothstep(110, 520, slope) * 0.8;
        if (biome === Biome.ICE) fert = 0;
        b.fertility[i] = Math.round(clamp01(fert) * 255);
      }
    }
  }
}
