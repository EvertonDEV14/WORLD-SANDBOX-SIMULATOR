import { describe, expect, it } from 'vitest';
import { BIOMES, Biome, classifyBiome } from '../src/world/biomes';
import { DEFAULT_WORLD_PARAMS, World, NO_FLOW } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

const params = { ...DEFAULT_WORLD_PARAMS, seed: 99, width: 512 };
const world = new World(generateWorld(params));

describe('geração do planeta', () => {
  it('é determinística para a mesma semente', () => {
    const again = generateWorld(params);
    expect(again.elevation).toEqual(world.elevation);
    expect(again.cover).toEqual(world.cover);
    expect(again.river).toEqual(world.river);
  });

  it('respeita a fração de oceano pedida', () => {
    let sea = 0;
    for (let i = 0; i < world.n; i++) if (world.elevation[i] < 0) sea++;
    expect(sea / world.n).toBeGreaterThan(params.oceanFraction - 0.07);
    expect(sea / world.n).toBeLessThan(params.oceanFraction + 0.07);
  });

  it('todo rio corre para baixo até o mar ou um lago', () => {
    let checked = 0;
    for (let i = 0; i < world.n; i += 7) {
      if (world.river[i * 2 + 1] === 0) continue;
      let j = i;
      let steps = 0;
      let reached = false;
      while (steps++ < 5000) {
        const d = world.river[j * 2];
        if (d === NO_FLOW) {
          reached = true;
          break;
        }
        const nx = world.neighbor(j, d);
        if (nx < 0) break;
        if (world.isWater(nx) && world.elevation[nx] < 0) {
          reached = true;
          break;
        }
        j = nx;
      }
      expect(reached).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('produz diversidade de biomas reais', () => {
    const seen = new Set<number>();
    for (let i = 0; i < world.n; i++) seen.add(world.biome(i));
    expect(seen.size).toBeGreaterThanOrEqual(12);
    for (const b of seen) expect(BIOMES[b]).toBeDefined();
  });

  it('é mais frio nos polos do que no equador', () => {
    const mean = (y: number): number => {
      let s = 0;
      for (let x = 0; x < world.w; x++) s += world.tempMean(y * world.w + x) + 0.0065 * Math.max(0, world.elevation[y * world.w + x]);
      return s / world.w;
    };
    expect(mean(world.h >> 1)).toBeGreaterThan(mean(4) + 20);
    expect(mean(world.h >> 1)).toBeGreaterThan(mean(world.h - 5) + 20);
  });

  it('classifica climas conhecidos nos biomas esperados', () => {
    expect(classifyBiome(26, 1, 2600, 0.1, 100)).toBe(Biome.TROPICAL_RAINFOREST);
    expect(classifyBiome(27, 6, 40, 0, 300)).toBe(Biome.HOT_DESERT);
    expect(classifyBiome(-12, 14, 300, 0.3, 50)).toBe(Biome.TUNDRA);
    expect(classifyBiome(-2, 18, 550, 0.4, 200)).toBe(Biome.TAIGA);
    expect(classifyBiome(10, 9, 900, 0, 150)).toBe(Biome.TEMPERATE_FOREST);
    expect(classifyBiome(16, 7, 600, -0.6, 100)).toBe(Biome.MEDITERRANEAN);
    expect(classifyBiome(-25, 8, 150, 0, 2500)).toBe(Biome.ICE);
  });
});
