import type { CoarseField } from '../../core/field';
import { clamp01, smoothstep } from '../../core/math';
import { CylNoise } from '../../core/noise';
import { DEPOSITS, DEPOSIT_COUNT, Deposit } from '../resources';
import { decPrecip, decTemp, type WorldBuffers } from '../World';

export interface Geology {
  orogeny: CoarseField;
  volcanism: CoarseField;
  craton: CoarseField;
  /** Depth of dry closed basins per tile (0..255 m). */
  basin: Uint8Array;
}

/**
 * Places mineral deposits according to geology rather than at random:
 * metal ores follow mountain belts and volcanic arcs, diamonds sit in old cratons, coal and
 * hydrocarbons in sedimentary lowlands and shelves, bauxite under tropical weathering, lithium
 * and salt in dry closed basins. Within each favourable zone, deposits are small clusters of a few
 * tiles, and thresholds are calibrated so every mineral ends up with its intended rarity on any
 * planet.
 */
/** Share of land tiles that should carry a deposit of abundance 1. */
const BASE_SHARE = 0.0075;

export function placeDeposits(b: WorldBuffers, geo: Geology, progress: (f: number) => void): void {
  const w = b.params.width;
  const h = w >> 1;
  const noises: CylNoise[] = [];
  for (let r = 0; r < DEPOSIT_COUNT; r++) noises.push(new CylNoise(b.params.seed + 700 + r * 13, w));
  const suit = new Float32Array(DEPOSIT_COUNT);

  const suitability = (x: number, y: number): boolean => {
    const i = y * w + x;
    const e = b.elevation[i];
    if (e < -180 || b.cover[i * 4 + 2] > 127) return false;
    const oro = geo.orogeny.sample(x, y);
    const volc = geo.volcanism.sample(x, y);
    const crat = geo.craton.sample(x, y);
    const t = decTemp(b.climate[i * 4]);
    const p = decPrecip(b.climate[i * 4 + 1]);
    const shelf = e < 0;
    const lowland = shelf ? 1 : 1 - smoothstep(120, 650, e);
    const tropicalWet = smoothstep(19, 24, t) * smoothstep(1000, 1700, p);
    const arid = 1 - smoothstep(180, 420, p);
    const dryBasin = geo.basin[i] > 0 ? 1 : 0;
    const riverTile = b.river[i * 2 + 1] > 0 ? 1 : 0;
    suit.fill(0);
    if (shelf) {
      suit[Deposit.OIL] = 0.75;
      suit[Deposit.GAS] = 0.7;
    } else {
      suit[Deposit.IRON] = 0.3 + 0.55 * crat + 0.3 * oro;
      suit[Deposit.COPPER] = 0.12 + 0.95 * oro + 0.6 * volc;
      suit[Deposit.TIN] = 0.1 + 0.85 * oro + 0.25 * crat;
      suit[Deposit.GOLD] = 0.08 + 0.6 * oro + 0.45 * crat + 0.25 * riverTile * smoothstep(300, 900, e);
      suit[Deposit.SILVER] = 0.08 + 0.8 * oro + 0.45 * volc;
      suit[Deposit.COAL] = lowland * (0.5 + 0.4 * smoothstep(450, 900, p)) + 0.3 * oro * lowland;
      suit[Deposit.OIL] = lowland * (0.5 + 0.35 * arid);
      suit[Deposit.GAS] = lowland * (0.45 + 0.3 * arid);
      suit[Deposit.BAUXITE] = tropicalWet * 0.95;
      suit[Deposit.URANIUM] = 0.1 + 0.7 * crat + 0.2 * lowland;
      suit[Deposit.LITHIUM] = dryBasin * 0.95 + arid * smoothstep(900, 2400, e) * 0.6 + 0.15 * oro;
      suit[Deposit.NICKEL] = 0.1 + 0.5 * crat + 0.45 * tropicalWet + 0.2 * volc;
      suit[Deposit.DIAMOND] = crat * crat * 0.95;
      suit[Deposit.GEMS] = 0.06 + 0.7 * oro + 0.2 * tropicalWet;
      suit[Deposit.LIMESTONE] = 0.3 + 0.5 * lowland;
      suit[Deposit.SALT] = dryBasin * 0.9 + arid * lowland * 0.5 + 0.08;
      suit[Deposit.CLAY] = riverTile * 0.9 + lowland * smoothstep(400, 900, p) * 0.45;
    }
    return true;
  };
  // High-frequency noise: ore comes in small scattered deposits of a few tiles (veins, outcrops,
  // pockets), thicker where the geology favours the mineral — never in vast continuous fields.
  const score = (r: number, x: number, y: number): number => {
    const nz = noises[r].fbm(x, y, 1 / 3.2, 2) * 0.5 + 0.5;
    return Math.min(1, suit[r]) * nz;
  };

  // Pass 1 (subsampled): find, per mineral, the score above which the desired share of land remains.
  const BINS = 512;
  const hist: Uint32Array[] = [];
  for (let r = 0; r < DEPOSIT_COUNT; r++) hist.push(new Uint32Array(BINS));
  let sampled = 0;
  for (let y = 1; y < h; y += 4) {
    for (let x = 1; x < w; x += 4) {
      if (!suitability(x, y)) continue;
      if (b.elevation[y * w + x] >= 0) sampled++;
      for (let r = 1; r < DEPOSIT_COUNT; r++) {
        if (suit[r] < 0.05) continue;
        hist[r][Math.min(BINS - 1, (score(r, x, y) * BINS) | 0)]++;
      }
    }
  }
  const thr = new Float32Array(DEPOSIT_COUNT);
  for (let r = 1; r < DEPOSIT_COUNT; r++) {
    const want = BASE_SHARE * DEPOSITS[r].abundance * sampled;
    let acc = 0;
    let bin = BINS - 1;
    for (; bin > 0; bin--) {
      acc += hist[r][bin];
      if (acc >= want) break;
    }
    thr[r] = Math.max(0.12, bin / BINS);
  }
  progress(0.1);

  // Pass 2: assign the best-scoring mineral that clears its threshold.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      b.deposit[i * 2] = 0;
      b.deposit[i * 2 + 1] = 0;
      if (!suitability(x, y)) continue;
      let best = 0;
      let bestScore = 0;
      for (let r = 1; r < DEPOSIT_COUNT; r++) {
        if (suit[r] < 0.05) continue;
        const ex = (score(r, x, y) - thr[r]) / (1 - thr[r]);
        if (ex > bestScore) {
          bestScore = ex;
          best = r;
        }
      }
      if (best > 0) {
        b.deposit[i * 2] = best;
        b.deposit[i * 2 + 1] = Math.round(40 + 215 * clamp01(bestScore * 4));
      }
    }
    if ((y & 63) === 0) progress(0.1 + 0.9 * (y / h));
  }
}
