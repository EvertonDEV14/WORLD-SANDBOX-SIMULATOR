/**
 * Development tool: generates a world headlessly and writes preview maps as PNG.
 *   npm run worldmap -- [seed] [width] [outDir]
 */
import { mkdirSync } from 'node:fs';
import { BIOMES, Biome } from '../src/world/biomes';
import { DEPOSITS } from '../src/world/resources';
import { DEFAULT_WORLD_PARAMS, World, decPrecip, decTemp } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';
import { writePng } from './png';

const seed = Number(process.argv[2] ?? 12345);
const width = Number(process.argv[3] ?? 1024);
const outDir = process.argv[4] ?? 'out';
mkdirSync(outDir, { recursive: true });

const t0 = performance.now();
let lastStage = '';
let tStage = t0;
const buffers = generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width }, (stage) => {
  if (stage !== lastStage) {
    const now = performance.now();
    if (lastStage) console.log(`  ${lastStage}: ${(now - tStage).toFixed(0)} ms`);
    lastStage = stage;
    tStage = now;
  }
});
console.log(`generated ${width}x${width / 2} in ${(performance.now() - t0).toFixed(0)} ms`);
const world = new World(buffers);
const { w, h, n } = world;

// Statistics
const biomeCount = new Uint32Array(BIOMES.length);
let land = 0;
let rivers = 0;
let maxE = -Infinity;
let minE = Infinity;
let sumE = 0;
const depCount = new Uint32Array(DEPOSITS.length);
for (let i = 0; i < n; i++) {
  const b = world.biome(i);
  biomeCount[b]++;
  const e = world.elevation[i];
  if (e >= 0 && b !== Biome.LAKE) {
    land++;
    sumE += e;
  }
  if (e > maxE) maxE = e;
  if (e < minE) minE = e;
  if (world.river[i * 2 + 1] > 0) rivers++;
  depCount[world.deposit[i * 2]]++;
}
console.log(`land ${((land / n) * 100).toFixed(1)}%  elev [${minE.toFixed(0)}, ${maxE.toFixed(0)}] mean land ${(sumE / land).toFixed(0)} m  river tiles ${rivers}  volcanoes ${world.volcanoes.length}`);
for (const b of BIOMES) {
  const c = biomeCount[b.id];
  if (c > 0 && !b.water) console.log(`  ${b.name.padEnd(28)} ${((c / land) * 100).toFixed(1)}% of land`);
}
console.log('deposits: ' + DEPOSITS.filter((d) => d.id > 0).map((d) => `${d.symbol}:${depCount[d.id]}`).join(' '));

function shade(i: number, x: number, y: number): number {
  const e = Math.max(0, world.elevation[i]);
  const l = Math.max(0, world.elevation[y * w + ((x + w - 1) % w)]);
  const u = Math.max(0, world.elevation[Math.max(0, y - 1) * w + x]);
  const s = 1 + ((l - e) + (u - e)) * 0.0035;
  return Math.max(0.45, Math.min(1.5, s));
}

// Biome map with hillshade + rivers
{
  const rgb = new Uint8Array(n * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const b = BIOMES[world.biome(i)];
      let [r, g, bl] = b.color;
      const e = world.elevation[i];
      if (e < 0) {
        const d = Math.min(1, -e / 4500);
        r = 60 - 45 * d;
        g = 120 - 85 * d;
        bl = 170 - 80 * d;
      } else if (!b.water) {
        const s = shade(i, x, y);
        r *= s;
        g *= s;
        bl *= s;
        if (world.river[i * 2 + 1] > 0) {
          const k = Math.min(1, 0.45 + world.river[i * 2 + 1] / 120);
          r = r * (1 - k) + 40 * k;
          g = g * (1 - k) + 90 * k;
          bl = bl * (1 - k) + 190 * k;
        }
      }
      rgb[i * 3] = Math.min(255, r);
      rgb[i * 3 + 1] = Math.min(255, g);
      rgb[i * 3 + 2] = Math.min(255, bl);
    }
  }
  for (const v of world.volcanoes) {
    for (let d = -1; d <= 1; d++) {
      const i = v.y * w + ((v.x + d + w) % w);
      rgb[i * 3] = 255; rgb[i * 3 + 1] = 40; rgb[i * 3 + 2] = 20;
    }
  }
  writePng(`${outDir}/biomes.png`, w, h, rgb);
}

// Elevation
{
  const rgb = new Uint8Array(n * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = world.elevation[i];
      let r: number, g: number, b: number;
      if (e < 0) {
        const d = Math.min(1, -e / 6000);
        r = 40 * (1 - d); g = 90 * (1 - d) + 20; b = 160 - 90 * d;
      } else {
        const t = Math.min(1, e / 5000);
        const s = shade(i, x, y);
        r = (90 + 150 * t) * s; g = (140 - 20 * t + 100 * Math.max(0, t - 0.6)) * s; b = (70 + 160 * Math.max(0, t - 0.5)) * s;
      }
      rgb[i * 3] = Math.min(255, Math.max(0, r));
      rgb[i * 3 + 1] = Math.min(255, Math.max(0, g));
      rgb[i * 3 + 2] = Math.min(255, Math.max(0, b));
    }
  }
  writePng(`${outDir}/elevation.png`, w, h, rgb);
}

// Temperature & precipitation
{
  const rgbT = new Uint8Array(n * 3);
  const rgbP = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const water = world.elevation[i] < 0;
    const t = decTemp(world.climate[i * 4]);
    const tt = Math.max(0, Math.min(1, (t + 25) / 55));
    const k = water ? 0.45 : 1;
    rgbT[i * 3] = 255 * Math.min(1, tt * 1.8) * k;
    rgbT[i * 3 + 1] = 255 * (1 - Math.abs(tt - 0.5) * 1.8) * k;
    rgbT[i * 3 + 2] = 255 * Math.min(1, (1 - tt) * 1.8) * k;
    const p = decPrecip(world.climate[i * 4 + 1]);
    const pp = Math.max(0, Math.min(1, Math.sqrt(p / 3500)));
    rgbP[i * 3] = (230 - 210 * pp) * k;
    rgbP[i * 3 + 1] = (215 - 110 * pp) * k;
    rgbP[i * 3 + 2] = (150 + 80 * pp) * k;
  }
  writePng(`${outDir}/temperature.png`, w, h, rgbT);
  writePng(`${outDir}/precipitation.png`, w, h, rgbP);
}
console.log(`wrote previews to ${outDir}/`);
