/**
 * Sandbox start without graphics: an empty world, a few people placed one at a time (as the player
 * does with the "create human" tool), and the story of their civilization year by year.
 *   npx tsx tools/sandbox.ts [years] [humans] [pace] [seed] [width]
 */
import { DAYS_PER_YEAR } from '../src/sim/Clock';
import { polityDisplayName } from '../src/sim/country';
import { spawnHuman, isNation } from '../src/sim/sandbox';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { ERA_NAMES, eraOf } from '../src/sim/tech';
import { BUILDINGS, settlementClass } from '../src/sim/types';
import { seedWildlife } from '../src/sim/animals';
import { generateWorld } from '../src/world/gen/generate';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';

const years = Number(process.argv[2] ?? 400);
const humans = Number(process.argv[3] ?? 8);
const pace = Number(process.argv[4] ?? 12);
const seed = Number(process.argv[5] ?? 777);
const width = Number(process.argv[6] ?? 1024);

const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width }));
const sim = new Simulation(world, { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, pace });
seedWildlife(sim);
// A good spot: fertile, by a river, temperate.
let best = { x: 0, y: 0, q: -1 };
for (let k = 0; k < 20000; k++) {
  const x = (k * 7919) % world.w;
  const y = Math.floor(world.h * 0.2 + ((k * 104729) % Math.floor(world.h * 0.6)));
  const i = y * world.w + x;
  if (world.isWater(i) || !world.landAt(x + 0.5, y + 0.5)) continue;
  const t = world.tempMean(i);
  const q = world.fertility[i] / 255 + (world.hasRiver(i) ? 0.6 : 0) - Math.abs(t - 17) / 20;
  if (q > best.q) best = { x, y, q };
}
for (let k = 0; k < humans; k++) spawnHuman(sim, best.x + 0.5 + (k % 3) * 0.1, best.y + 0.5 + Math.floor(k / 3) * 0.1);
console.log(`placed ${sim.people.count} people at ${best.x},${best.y} in ${sim.aliveSettlements()} community`);

const t0 = performance.now();
for (let y = 1; y <= years; y++) {
  for (let d = 0; d < DAYS_PER_YEAR; d++) sim.stepDay();
  if (y % Math.max(1, Math.round(years / 25)) === 0 || y === years) {
    let biggest = null as null | { name: string; pop: number; dw: string; cls: string };
    let era = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      era = Math.max(era, eraOf(s.tech));
      const pop = s.population();
      if (!biggest || pop > biggest.pop) {
        const dw = [0, 1, 2, 3].map((b) => `${BUILDINGS[b].name}:${s.buildings[b]}`).join(' ');
        biggest = { name: s.name, pop, dw: s.urbanTiles > 0 ? `${s.urbanTiles} km² urbanos` : dw, cls: settlementClass(pop, s.nomadic) };
      }
    }
    const nations = sim.polities.filter((p) => isNation(sim, p));
    console.log(
      `ano ${String(sim.year).padStart(4)}  pop ${Math.round(sim.totalPopulation()).toLocaleString('pt-BR').padStart(9)}  lugares ${String(sim.aliveSettlements()).padStart(3)}  nações ${nations.length}  ${ERA_NAMES[era].padEnd(22)} maior: ${biggest?.name} (${biggest?.cls}, ${Math.round(biggest?.pop ?? 0)}) ${biggest?.dw}  ${nations.slice(0, 3).map((p) => polityDisplayName(p)).join(', ')}  ${((performance.now() - t0) / 1000).toFixed(1)}s`,
    );
  }
}
console.log('marcos:');
for (const e of sim.events.list) if (e.importance >= 2) console.log(`  ano ${Math.floor(e.day / 365) + 1}: ${e.headline || e.text}`);
