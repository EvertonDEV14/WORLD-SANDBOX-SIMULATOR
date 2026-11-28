import { clamp, clamp01 } from '../core/math';
import { Deposit } from '../world/resources';
import { polityDisplayName } from './country';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech } from './tech';
import { buildPlant, kindFromLabel, nuclearPaused, supplyOf } from './energy';

/**
 * Electricity.
 *
 * Knowing how to make electricity does not light a country. Each city has to build power plants —
 * burning coal, oil or gas, damming a river, splitting uranium or catching the wind and the sun,
 * depending on what it has and knows — and then string the lines, street by street: `s.power` is the
 * share of a place already on the grid (0…1). It climbs over decades, faster in rich, well-equipped
 * countries; small towns hook up to the plants of nearby cities of their own country, and villages
 * come last. Until then people keep lighting fires and oil lamps (see app/Scene.ts), and only lit
 * streets and windows show at night once the grid arrives.
 */

/** Kind of power plant a city can build with what it has and knows. */
export function plantKind(sim: Simulation, s: Settlement): 'carvão' | 'petróleo' | 'gás' | 'hidrelétrica' | 'nuclear' | 'renovável' {
  const p = sim.polities[s.polity];
  const known = p ? p.knownDeposits : 0;
  const k = s.tech;
  if (k[Tech.RENEWABLES] && (s.id * 7 + Math.floor(sim.day / 3650)) % 3 === 0) return 'renovável';
  if (k[Tech.NUCLEAR] && known & (1 << Deposit.URANIUM)) return 'nuclear';
  if (s.catchment && s.catchment.river > 180) return 'hidrelétrica';
  if (known & (1 << Deposit.GAS) && k[Tech.COMBUSTION]) return 'gás';
  if (known & (1 << Deposit.OIL) && k[Tech.COMBUSTION]) return 'petróleo';
  return 'carvão';
}


/** Monthly: plants are built, lines are strung, the share of the place on the grid moves on. */
export function powerMonthly(sim: Simulation, s: Settlement): void {
  if (!s.tech[Tech.ELECTRICITY] || s.travel) {
    // Without the knowledge (or on the move) the grid decays.
    if (s.power > 0) s.power = Math.max(0, s.power - 0.01);
    return;
  }
  const pop = s.urbanPop();
  if (pop < 1) return;
  const pol = sim.polities[s.polity];
  const infra = pol ? pol.eco.infrastructure : 0.1;
  const wealth = clamp01(s.econ.wealth);
  // A city builds a plant when the grid it has cannot carry it (one every few years at most).
  let plants = s.landmarks[Landmark.POWER_PLANT];
  if (pop >= 6000 && supplyOf(sim, s) < pop * 1.1 && plants < 12 && s.damage < 0.3 && sim.rng.chance(0.012 + 0.03 * infra + 0.02 * wealth)) {
    plants = Math.min(12, plants + 1);
    s.landmarks[Landmark.POWER_PLANT] = plants;
    let kind = plantKind(sim, s);
    // After an accident the country builds no reactors for a generation.
    if (kind === 'nuclear' && nuclearPaused(sim, s.polity)) kind = s.catchment && s.catchment.river > 180 ? 'hidrelétrica' : 'gás';
    buildPlant(sim, s, kindFromLabel(kind));
    const first = !sim.milestones.has('firstPowerPlant');
    if (first) sim.milestones.add('firstPowerPlant');
    s.note(sim.day, `Inaugurou ${plants === 1 ? 'sua primeira usina' : 'mais uma usina'} (${kind}).`);
    if (first || (plants === 1 && pop >= 50000)) {
      sim.events.news(sim.day, 'tech', first ? `${s.name} inaugura a primeira usina elétrica do mundo (${kind}). As primeiras lâmpadas se acendem nas ruas.` : `${s.name} inaugura sua primeira usina elétrica (${kind}) e começa a levar luz às casas e às ruas.`, s.x, s.y, first ? 3 : 1, {
        country: pol ? pol.id : -1,
        settlement: s.id,
        headline: first ? 'A primeira usina elétrica do mundo' : `${s.name} ganha sua usina elétrica`,
        category: 'ciencia',
      });
    }
  }
  // Power available here: own plants, then spare power of nearby cities of the same country.
  let supply = supplyOf(sim, s);
  if (supply < pop) {
    for (const nid of sim.neighbors(s)) {
      const o = sim.settlements[nid];
      if (!o || !o.alive || o.polity !== s.polity) continue;
      const oPlants = o.landmarks[Landmark.POWER_PLANT];
      if (oPlants === 0) continue;
      const spare = supplyOf(sim, o) - o.urbanPop();
      if (spare > 0) supply += spare * 0.5;
      if (supply >= pop) break;
    }
  }
  // War and disaster damage takes lines and substations down until they are repaired.
  const target = clamp01(supply / pop) * (1 - clamp01(s.damage));
    // About 25 years to light a big city in a well-equipped country, twice that for its villages;
  // the god-game pace of history speeds it up like everything else.
  const rate = (0.0008 + 0.003 * infra + 0.0015 * wealth) * (s.urbanTiles > 0 ? 1 : 0.45) * (s.damage > 0.2 ? 0.3 : 1) * Math.sqrt(sim.config.pace);
  const before = s.power;
  s.power = clamp(before + clamp(target - before, -0.04, rate), 0, 1);
  if (before < 0.5 && s.power >= 0.5 && pop >= 100000) {
    sim.events.add(sim.day, 'tech', `Metade de ${s.name} já tem luz elétrica.`, s.x, s.y, 1, s.id);
  }
}

/** Share of a country's people with electricity (population-weighted). */
export function nationalPower(sim: Simulation, polityId: number): number {
  const p = sim.polities[polityId];
  if (!p) return 0;
  let pop = 0;
  let lit = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive) continue;
    const n = s.urbanPop();
    pop += n;
    lit += n * s.power;
  }
  return pop > 0 ? lit / pop : 0;
}

/** Yearly: countries that finish lighting up their land make the news. */
export function powerYearly(sim: Simulation): void {
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3) continue;
    const key = `electrified:${p.id}`;
    if (sim.milestones.has(key)) continue;
    const share = nationalPower(sim, p.id);
    if (share < 0.9) continue;
    sim.milestones.add(key);
    const cap = sim.settlements[p.capital];
    sim.events.news(sim.day, 'tech', `${polityDisplayName(p)} conclui a eletrificação: nove em cada dez habitantes já têm luz elétrica em casa.`, cap ? cap.x : 0, cap ? cap.y : 0, 1, {
      country: p.id,
      headline: `${p.name} está eletrificado`,
      category: 'ciencia',
    });
  }
}
