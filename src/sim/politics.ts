import { makePlaceName, NAME_STYLES } from './names';
import type { Simulation } from './Simulation';
import { POLITY_STAGES, type Polity, type Settlement } from './Settlement';
import { Tech } from './tech';
import { Building } from './types';

/**
 * First political divisions: peoples (bands and tribes), chiefdoms and the earliest kingdoms.
 * A polity is a set of settlements that recognise a common centre. It grows by daughter
 * settlements, changes form as its capital grows, and fragments when settlements lie beyond the
 * reach of its means of communication.
 */

/** Distinct, earthy colours: evenly spaced hues with varying lightness. */
function polityColor(index: number): [number, number, number] {
  const hue = (index * 0.61803398875) % 1;
  const sat = 0.55 + 0.25 * ((index * 7) % 3) / 2;
  const light = 0.5 + 0.12 * ((index * 5) % 3 - 1);
  const f = (n: number): number => {
    const k = (n + hue * 12) % 12;
    const a = sat * Math.min(light, 1 - light);
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function polityDisplayName(p: Polity): string {
  const stage = POLITY_STAGES[p.stage];
  return p.stage >= 2 ? `${stage} de ${p.name}` : `${stage} ${p.name}`;
}

export function createPolity(sim: Simulation, s: Settlement, name?: string): Polity {
  const id = sim.polities.length;
  const style = NAME_STYLES[sim.cultures[s.culture].style];
  const polity: Polity = {
    id,
    name: name ?? makePlaceName(style, sim.rng),
    color: polityColor(id),
    capital: s.id,
    culture: s.culture,
    founded: sim.day,
    stage: 0,
    settlements: [s.id],
    alive: true,
    chronicle: [],
  };
  sim.polities.push(polity);
  s.polity = id;
  sim.paletteVersion++;
  return polity;
}

/** How far (tiles) a centre can hold its settlements together. */
function controlRange(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  let r = [30, 48, 75, 125][p.stage];
  if (cap) {
    if (cap.tech[Tech.WRITING]) r *= 1.4;
    if (cap.tech[Tech.WHEEL]) r *= 1.2;
    if (cap.tech[Tech.SAILING]) r *= 1.25;
  }
  return r;
}

/** Yearly upkeep of one polity. */
export function updatePolity(sim: Simulation, p: Polity): void {
  if (!p.alive) return;
  // Drop dead members; pick the largest settlement as the centre.
  p.settlements = p.settlements.filter((id) => {
    const s = sim.settlements[id];
    return s && s.alive && s.polity === p.id;
  });
  if (p.settlements.length === 0) {
    p.alive = false;
    sim.paletteVersion++;
    return;
  }
  let capital = sim.settlements[p.capital];
  let total = 0;
  let biggest: Settlement | null = null;
  let anySedentary = false;
  for (const id of p.settlements) {
    const s = sim.settlements[id] as Settlement;
    const pop = s.population();
    total += pop;
    if (!s.nomadic) anySedentary = true;
    if (!biggest || pop > biggest.population()) biggest = s;
  }
  if (!capital || !capital.alive || capital.polity !== p.id || (biggest && biggest.population() > capital.population() * 1.5)) {
    capital = biggest as Settlement;
    if (p.capital !== capital.id) {
      p.capital = capital.id;
      if (p.stage >= 2) sim.events.add(sim.day, 'polity', `${capital.name} passa a ser a sede de ${polityDisplayName(p)}.`, capital.x, capital.y, 1, capital.id);
    }
  }

  // Form of government follows scale and institutions.
  let stage = 0;
  if (p.settlements.length >= 3 || anySedentary) stage = 1;
  if (capital.buildings[Building.HALL] > 0 && total >= 1500) stage = 2;
  if (stage === 2 && total >= 12000 && (capital.tech[Tech.WRITING] || capital.tech[Tech.BRONZE])) stage = 3;
  if (stage > p.stage) {
    const before = polityDisplayName(p);
    p.stage = stage;
    const now = polityDisplayName(p);
    p.chronicle.push({ day: sim.day, text: `${before} torna-se ${now}.` });
    const imp = stage >= 3 ? 3 : stage === 2 ? 2 : 0;
    if (stage === 2 && !sim.flags.firstChiefdom) {
      sim.flags.firstChiefdom = true;
      sim.events.add(sim.day, 'polity', `Nasce a primeira chefatura do mundo: ${now}, com sede em ${capital.name}.`, capital.x, capital.y, 3, capital.id);
    } else if (stage === 3 && !sim.flags.firstKingdom) {
      sim.flags.firstKingdom = true;
      sim.events.add(sim.day, 'polity', `Surge o primeiro reino do mundo: ${now}, governado a partir de ${capital.name}.`, capital.x, capital.y, 3, capital.id);
    } else if (imp > 0) {
      sim.events.add(sim.day, 'polity', `${before} torna-se ${now}.`, capital.x, capital.y, imp, capital.id);
    }
    sim.paletteVersion++;
  }

  // Settlements too far from the centre go their own way.
  const range = controlRange(sim, p);
  for (const id of p.settlements.slice()) {
    if (id === p.capital) continue;
    const s = sim.settlements[id] as Settlement;
    if (s.travel) continue;
    const d = sim.world.dist(s.x, s.y, capital.x, capital.y);
    if (d > range && sim.rng.chance(0.25)) {
      p.settlements = p.settlements.filter((x) => x !== id);
      const np = createPolity(sim, s);
      // Neighbours that were closer to the seceding settlement than to the old centre follow it.
      for (const oid of p.settlements.slice()) {
        if (oid === p.capital) continue;
        const o = sim.settlements[oid] as Settlement;
        const dOld = sim.world.dist(o.x, o.y, capital.x, capital.y);
        const dNew = sim.world.dist(o.x, o.y, s.x, s.y);
        if (dOld > range * 0.8 && dNew < dOld * 0.6) {
          p.settlements = p.settlements.filter((x) => x !== oid);
          np.settlements.push(oid);
          o.polity = np.id;
        }
      }
      s.note(sim.day, `Distante de ${capital.name}, passou a governar-se: ${polityDisplayName(np)}.`);
      if (p.stage >= 2) {
        sim.events.add(sim.day, 'polity', `${s.name} separa-se de ${polityDisplayName(p)} e forma ${polityDisplayName(np)}.`, s.x, s.y, 2, s.id);
      }
      sim.paletteVersion++;
    }
  }
}
