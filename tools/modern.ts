/**
 * Runs a world that starts in a later era (default: the Modern world) without graphics and prints
 * how its countries, economies, companies, politics and wars evolve — used to balance the systems.
 *   npx tsx tools/modern.ts [years] [era] [seed] [width] [--events]
 */
import { bootstrapEra } from '../src/sim/bootstrap';
import { formatDate } from '../src/sim/Clock';
import { SECTORS, moneyShort } from '../src/sim/companies';
import { GOV_NAMES, polityDisplayName } from '../src/sim/country';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { ERA_NAMES, eraOf } from '../src/sim/tech';
import { DEATH_NAMES, JOB_NAMES, JOB_COUNT } from '../src/sim/types';
import { generateWorld } from '../src/world/gen/generate';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';

const years = Number(process.argv[2] ?? 30);
const era = Number(process.argv[3] ?? 11);
const seed = Number(process.argv[4] ?? 777);
const width = Number(process.argv[5] ?? 1024);
const verbose = process.argv.includes('--events');

let t0 = performance.now();
const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width }));
console.log(`world ${width}x${width / 2} generated in ${(performance.now() - t0).toFixed(0)} ms`);
const sim = new Simulation(world, { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules } });
t0 = performance.now();
const countries = bootstrapEra(sim, era);
console.log(`bootstrap ${ERA_NAMES[era]}: ${countries.length} countries, ${sim.aliveSettlements()} settlements, ${Math.round(sim.totalPopulation()).toLocaleString('en')} people, ${sim.people.count} individuals, ${sim.roadEdges.length} roads, ${sim.companies.length} companies in ${(performance.now() - t0).toFixed(0)} ms`);

function report(): void {
  const alive = sim.polities.filter((p) => p.alive && p.stage >= 3).sort((a, b) => b.eco.gdp - a.eco.gdp);
  console.log(`  ${'country'.padEnd(34)} ${'pop'.padStart(11)} ${'GDP'.padStart(14)} ${'GDPpc'.padStart(8)} ${'grow'.padStart(6)} ${'unem'.padStart(5)} ${'infl'.padStart(6)} ${'appr'.padStart(4)} ${'lit'.padStart(4)} ${'life'.padStart(4)} gov`);
  for (const p of alive.slice(0, 12)) {
    const pop = sim.countryPopulation(p);
    console.log(
      `  ${polityDisplayName(p).slice(0, 34).padEnd(34)} ${Math.round(pop).toLocaleString('en').padStart(11)} ${moneyShort(p.eco.gdp).padStart(14)} ${Math.round(p.eco.gdpPc).toString().padStart(8)} ${(p.eco.growth * 100).toFixed(1).padStart(6)} ${(p.eco.unemployment * 100).toFixed(1).padStart(5)} ${(p.eco.inflation * 100).toFixed(1).padStart(6)} ${Math.round(p.approval * 100).toString().padStart(4)} ${Math.round(p.eco.literacy * 100).toString().padStart(4)} ${Math.round(p.eco.lifeExp).toString().padStart(4)} ${GOV_NAMES[p.gov]}`,
    );
  }
}

let lastEvent = 0;
t0 = performance.now();
for (let y = 1; y <= years; y++) {
  const ty = performance.now();
  for (let d = 0; d < 365; d++) sim.stepDay();
  if (verbose) {
    for (const e of sim.events.list) if (e.id > lastEvent && e.importance >= 2) console.log(`   [${formatDate(e.day)}] ${e.headline ? e.headline + ' — ' : ''}${e.text}`);
    lastEvent = sim.events.nextId - 1;
  }
  let food = 0;
  let need = 0;
  let maxPop = 0;
  let maxName = '';
  let topEra = 0;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    food += s.econ.foodOut;
    need += s.econ.need;
    if (s.population() > maxPop) {
      maxPop = s.population();
      maxName = s.name;
    }
    topEra = Math.max(topEra, eraOf(s.tech));
  }
  const wars = sim.wars.filter((w) => w.status === 'ativa').length;
  console.log(
    `year ${String(sim.year).padStart(4)}  pop ${Math.round(sim.totalPopulation()).toLocaleString('en').padStart(13)}  settl ${sim.aliveSettlements()}  countries ${sim.polities.filter((p) => p.alive && p.stage >= 3).length}  ` +
      `food/need ${(food / Math.max(1, need)).toFixed(2)}  biggest ${maxName} ${Math.round(maxPop).toLocaleString('en')}  companies ${sim.companies.filter((c) => c.alive).length}  wars ${wars}  animals ${sim.animals.count}  ${ERA_NAMES[topEra]}  ${((performance.now() - ty) / 1000).toFixed(1)}s`,
  );
  if (y % 10 === 0 || y === years) report();
}
console.log(`\n${years} years in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
const top = sim.companies.filter((c) => c.alive).sort((a, b) => b.marketValue - a.marketValue).slice(0, 8);
console.log('top companies:');
for (const c of top) console.log(`  ${c.name.padEnd(28)} ${SECTORS[c.sector].name.padEnd(20)} ${sim.polities[c.country]?.name.padEnd(14)} value ${moneyShort(c.marketValue)} revenue ${moneyShort(c.revenue)} employees ${Math.round(c.employees).toLocaleString('en')} branches ${c.branches.length}`);
const tot = sim.deathsByCause.reduce((a, b) => a + b, 0);
console.log('deaths (individuals) by cause: ' + DEATH_NAMES.map((n, i) => (sim.deathsByCause[i] > 0 ? `${n} ${((sim.deathsByCause[i] / tot) * 100).toFixed(1)}%` : '')).filter(Boolean).join(', '));
const jobs = new Float64Array(JOB_COUNT);
for (let i = 0; i < sim.people.hi; i++) if (sim.people.alive[i]) jobs[sim.people.job[i]]++;
console.log('jobs of individuals: ' + JOB_NAMES.map((n, j) => (jobs[j] > 0 ? `${n[0]} ${jobs[j]}` : '')).filter(Boolean).join(', '));
const kinds = new Map<string, number>();
for (const e of sim.events.list) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
console.log('events: ' + [...kinds.entries()].map(([k, v]) => `${k} ${v}`).join(', '));
console.log('recent headlines:');
for (const e of sim.events.recent(25, 1)) console.log(`  [${formatDate(e.day)}] ${e.headline || e.text}`);
