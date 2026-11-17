/**
 * Runs the simulation without any graphics and prints a chronicle — used to verify and balance
 * the systems, and as proof that the simulation core is independent from rendering.
 *   npm run sim -- [years] [seed] [width] [bands] [pace]
 */
import { Simulation, DEFAULT_SIM_CONFIG } from '../src/sim/Simulation';
import { seedWildlife } from '../src/sim/animals';
import { ERA_NAMES, TECHS, eraOf } from '../src/sim/tech';
import { formatDate } from '../src/sim/Clock';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

const years = Number(process.argv[2] ?? 1000);
const seed = Number(process.argv[3] ?? 777);
const width = Number(process.argv[4] ?? 1024);
const bands = Number(process.argv[5] ?? 6);
const pace = Number(process.argv[6] ?? 1);
const verbose = process.argv.includes('--events');

let t0 = performance.now();
const world = new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width }));
console.log(`world ${width}x${width / 2} generated in ${(performance.now() - t0).toFixed(0)} ms`);
const sim = new Simulation(world, { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, pace });
seedWildlife(sim);
sim.seedHumanity(bands);
console.log(`seeded ${sim.aliveSettlements()} bands, ${Math.round(sim.totalPopulation())} people`);

let lastEvent = 0;
const step = Math.max(50, Math.round(years / 20));
t0 = performance.now();
for (let y = 1; y <= years; y++) {
  for (let d = 0; d < 365; d++) sim.stepDay();
  if (verbose) {
    for (const e of sim.events.list) {
      if (e.id > lastEvent && e.importance >= 2) console.log(`   [${formatDate(e.day)}] ${e.text}`);
    }
    lastEvent = sim.events.nextId - 1;
  }
  if (y % step === 0 || y === years) {
    let nomad = 0;
    let fixed = 0;
    let maxPop = 0;
    let maxName = '';
    let era = 0;
    let rationSum = 0;
    let agg = 0;
    for (const s of sim.settlements) {
      if (!s || !s.alive) continue;
      if (s.nomadic) nomad++;
      else fixed++;
      const pop = s.population();
      if (pop > maxPop) {
        maxPop = pop;
        maxName = s.name;
      }
      era = Math.max(era, eraOf(s.tech));
      rationSum += s.ration;
      agg += s.aggPop();
    }
    const n = nomad + fixed;
    const techs = TECHS.filter((t) => sim.firstTech[t.id] > 0).length;
    const ms = performance.now() - t0;
    console.log(
      `year ${String(y).padStart(5)}  pop ${String(Math.round(sim.totalPopulation())).padStart(7)} (indiv ${sim.people.count}, crowd ${Math.round(agg)})  ` +
        `camps ${nomad} villages ${fixed} polities ${sim.polities.filter((p) => p.alive).length}  biggest ${maxName} ${Math.round(maxPop)}  ` +
        `ration ${(rationSum / Math.max(1, n)).toFixed(2)}  techs ${techs}/${TECHS.length} ${ERA_NAMES[era]}  ${(ms / 1000).toFixed(1)}s`,
    );
  }
}
const total = (performance.now() - t0) / 1000;
console.log(`\n${years} years in ${total.toFixed(1)} s → ${(years / total).toFixed(1)} years/s`);
console.log('first discoveries:');
for (const t of TECHS) if (sim.firstTech[t.id] > 0) console.log(`  ${t.name.padEnd(34)} ano ${Math.floor((sim.firstTech[t.id] - 1) / 365) + 1}`);
import('../src/sim/types').then(({ DEATH_NAMES }) => {
  const tot = sim.deathsByCause.reduce((a, b) => a + b, 0);
  console.log('deaths by cause: ' + DEATH_NAMES.map((n, i) => (sim.deathsByCause[i] > 0 ? `${n} ${((sim.deathsByCause[i] / tot) * 100).toFixed(1)}%` : '')).filter(Boolean).join(', '));
  // Age structure and vital signs of the living.
  const p = sim.people;
  let kids = 0, adults = 0, elders = 0, married = 0, women = 0, nut = 0, health = 0, mood = 0;
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    const age = (sim.day - p.birthDay[i]) / 365;
    if (age < 15) kids++; else if (age < 55) adults++; else elders++;
    if (age >= 16 && age < 45 && p.sex[i] === 0) { women++; if (p.spouse[i]) married++; }
    nut += p.nutrition[i]; health += p.health[i]; mood += p.mood[i];
  }
  const n = Math.max(1, p.count);
  console.log(`age: <15 ${((kids / n) * 100).toFixed(0)}%  15-54 ${((adults / n) * 100).toFixed(0)}%  55+ ${((elders / n) * 100).toFixed(0)}%   fertile women married ${((married / Math.max(1, women)) * 100).toFixed(0)}%   nutrition ${(nut / n).toFixed(0)} health ${(health / n).toFixed(0)} mood ${(mood / n).toFixed(0)}`);
  let cold = 0, diet = 0, housed = 0, cnt = 0, cap = 0, pop = 0;
  for (const s of sim.settlements) { if (!s || !s.alive) continue; cold += s.coldStress; diet += s.diet; housed += s.housed; cnt++; cap += s.capacity; pop += s.population(); }
  console.log(`settlements: coldStress ${(cold / cnt).toFixed(2)} diet ${(diet / cnt).toFixed(2)} housed ${(housed / cnt).toFixed(2)} capacity ${Math.round(cap)} pop ${Math.round(pop)}`);
});
console.log(`births ${Math.round(sim.stats.births)} deaths ${Math.round(sim.stats.deaths)} marriages ${sim.stats.marriages} settlements founded ${sim.stats.settlementsFounded} ruins ${sim.ruins.length}`);
