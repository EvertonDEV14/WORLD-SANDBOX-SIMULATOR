import { CylNoise } from '../core/noise';
import { ANIMALS, CROPS, animalSuitability, cropSuitability } from './resources';
import type { World } from './World';

/**
 * Where the wild ancestors of domesticable plants and animals live.
 *
 * A species is native to a tile when the climate suits it AND the tile falls inside the species'
 * own range mask (low-frequency noise). So some fertile regions simply have nothing to
 * domesticate, and agriculture can only begin where nature offers candidates — it must then spread
 * by contact. Nothing is stored per tile: presence is a pure function of the world seed.
 */
export class Species {
  private cropNoise: CylNoise[] = [];
  private animalNoise: CylNoise[] = [];
  private cropThr: number[] = [];
  private animalThr: number[] = [];

  constructor(private world: World) {
    const seed = world.params.seed;
    // Threshold on the range noise such that roughly `share` of suitable land is native range.
    const thr = (share: number): number => 0.3 * 4.91 * (Math.pow(1 - share, 0.14) - Math.pow(share, 0.14));
    for (const c of CROPS) {
      this.cropNoise.push(new CylNoise(seed + 9000 + c.id * 17, world.w));
      this.cropThr.push(thr(c.nativeShare));
    }
    for (const a of ANIMALS) {
      this.animalNoise.push(new CylNoise(seed + 9500 + a.id * 23, world.w));
      this.animalThr.push(thr(a.nativeShare));
    }
  }

  cropNative(crop: number, x: number, y: number): boolean {
    const i = y * this.world.w + x;
    if (this.world.isWater(i)) return false;
    if (cropSuitability(CROPS[crop], this.world.tempMean(i), this.world.precip(i)) < 0.3) return false;
    return this.cropNoise[crop].fbm(x, y, 1 / (this.world.w * 0.07), 2) > this.cropThr[crop];
  }

  animalNative(animal: number, x: number, y: number): boolean {
    const i = y * this.world.w + x;
    if (this.world.isWater(i)) return false;
    if (animalSuitability(ANIMALS[animal], this.world.tempMean(i), this.world.precip(i)) < 0.3) return false;
    return this.animalNoise[animal].fbm(x, y, 1 / (this.world.w * 0.07), 2) > this.animalThr[animal];
  }
}
