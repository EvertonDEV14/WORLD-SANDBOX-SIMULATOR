import { DAYS_PER_YEAR } from './Clock';
import { currencyOf } from './currency';
import { Gov, isDemocracy, isFederal, polityDisplayName, type Polity, type Province } from './country';
import { NAME_STYLES, makePlaceName } from './names';
import { PFlag } from './People';
import { createPolity, findLeaderCandidate, transferSettlement } from './politics';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech } from './tech';
import { Job, Mem, Sex } from './types';

/**
 * Provinces (states): once a state can administer its territory, its cities are grouped into
 * provinces with a capital and a governor. Provinces are the units that rebel, declare
 * independence or change hands in peace treaties.
 */

export function provinceTitle(sim: Simulation, pr: Province): string {
  const p = sim.polities[pr.country];
  if (!p) return pr.name;
  if (isFederal(p)) return `Estado de ${pr.name}`;
  if (p.gov === Gov.MONARCHY && p.stage >= 3 && p.settlements.length >= 25) return `Província de ${pr.name}`;
  return `Província de ${pr.name}`;
}

export function governorTitle(sim: Simulation, pr: Province, female: boolean): string {
  const p = sim.polities[pr.country];
  if (p && p.gov === Gov.MONARCHY) return female ? 'Duquesa' : 'Duque';
  return female ? 'Governadora' : 'Governador';
}

function newProvince(sim: Simulation, p: Polity, capital: Settlement): Province {
  const style = NAME_STYLES[sim.cultures[p.culture].style];
  let name = makePlaceName(style, sim.rng);
  for (let k = 0; k < 4 && sim.provinces.some((o) => o.alive && o.name === name); k++) name = makePlaceName(style, sim.rng);
  const pr: Province = { id: sim.provinces.length, country: p.id, name, capital: capital.id, settlements: [], governor: 0, founded: sim.day, alive: true, unrest: 0 };
  sim.provinces.push(pr);
  p.provinces.push(pr.id);
  return pr;
}

function attach(sim: Simulation, pr: Province, s: Settlement): void {
  const old = sim.provinces[s.province];
  if (old && old !== pr) old.settlements = old.settlements.filter((id) => id !== s.id);
  if (!pr.settlements.includes(s.id)) pr.settlements.push(s.id);
  if (s.province !== pr.id) sim.paletteVersion++;
  s.province = pr.id;
}

/** Puts a settlement in the nearest province of its (new) country. */
export function provinceJoin(sim: Simulation, s: Settlement): void {
  const p = sim.polities[s.polity];
  const old = sim.provinces[s.province];
  if (old && old.country === s.polity && old.alive) return;
  if (old) old.settlements = old.settlements.filter((id) => id !== s.id);
  s.province = 0;
  if (!p || p.provinces.length === 0) return;
  let best: Province | null = null;
  let bd = Infinity;
  for (const id of p.provinces) {
    const pr = sim.provinces[id];
    if (!pr || !pr.alive) continue;
    const c = sim.settlements[pr.capital];
    if (!c) continue;
    const d = sim.world.dist(s.x, s.y, c.x, c.y);
    if (d < bd) {
      bd = d;
      best = pr;
    }
  }
  if (best) attach(sim, best, s);
}

/** Groups a country's settlements into provinces (k-means on the map). */
function buildProvinces(sim: Simulation, p: Polity): void {
  const members = p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive);
  const k = Math.max(2, Math.min(28, Math.round(members.length / 7)));
  if (members.length < 4) return;
  // Farthest-point seeding from the capital.
  const centers: Settlement[] = [];
  const cap = sim.settlements[p.capital] ?? members[0];
  centers.push(cap);
  while (centers.length < k) {
    let best: Settlement | null = null;
    let bd = -1;
    for (const s of members) {
      let d = Infinity;
      for (const c of centers) d = Math.min(d, sim.world.dist(s.x, s.y, c.x, c.y));
      const score = d * Math.sqrt(s.population() + 50);
      if (score > bd) {
        bd = score;
        best = s;
      }
    }
    if (!best || centers.includes(best)) break;
    centers.push(best);
  }
  // A few Lloyd iterations (centres snap back to the largest member of each group).
  let assign = new Array(members.length).fill(0);
  for (let it = 0; it < 5; it++) {
    assign = members.map((s) => {
      let bi = 0;
      let bd = Infinity;
      centers.forEach((c, ci) => {
        const d = sim.world.dist(s.x, s.y, c.x, c.y);
        if (d < bd) {
          bd = d;
          bi = ci;
        }
      });
      return bi;
    });
    for (let ci = 0; ci < centers.length; ci++) {
      let best: Settlement | null = null;
      members.forEach((s, mi) => {
        if (assign[mi] === ci && (!best || s.population() > best.population())) best = s;
      });
      if (best) centers[ci] = best;
    }
  }
  const provinces = centers.map((c) => newProvince(sim, p, c));
  members.forEach((s, mi) => attach(sim, provinces[assign[mi]], s));
  for (const pr of provinces) appointGovernor(sim, pr);
  const capS = sim.settlements[p.capital];
  if (capS) {
    sim.events.news(sim.day, 'polity', `${polityDisplayName(p)} organiza seu território em ${provinces.length} províncias, cada uma com seu governador.`, capS.x, capS.y, 1, { country: p.id });
  }
}

/** Gives a province a governor (appointed; democracies replace them at elections). */
export function appointGovernor(sim: Simulation, pr: Province, slot = -1): void {
  const p = sim.polities[pr.country];
  if (!p) return;
  const people = sim.people;
  if (slot < 0) {
    const cap = sim.settlements[pr.capital];
    if (!cap) return;
    let best = -1;
    let bestScore = -Infinity;
    for (const i of cap.members) {
      if ((people.flags[i] & PFlag.RULER) !== 0) continue;
      const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
      if (age < 28 || age > 75) continue;
      const sc = people.skill(i, 7) + sim.rng.float() * 30 + ((people.flags[i] & PFlag.POLITICAL) !== 0 ? 20 : 0);
      if (sc > bestScore) {
        bestScore = sc;
        best = i;
      }
    }
    if (best < 0 && cap.aggPop() >= 2) best = sim.materialize(cap, sim.rng.range(38, 60), sim.rng.chance(0.65) ? Sex.MALE : Sex.FEMALE);
    slot = best;
  }
  if (slot < 0) return;
  pr.governor = people.uid[slot];
  people.flags[slot] |= PFlag.NOTABLE | PFlag.POLITICAL;
  if (p.stage >= 3 && people.job[slot] !== Job.LEADER) {
    const s = sim.settlements[people.settlement[slot]];
    if (s && people.job[slot] !== 0) s.gap[people.job[slot]] += 1;
    people.job[slot] = Job.POLITICIAN;
    people.jobSince[slot] = sim.day;
  }
  people.remember(slot, Mem.APPOINTED, sim.day, sim.settlements[pr.capital]?.placeId ?? 0);
}

/** Yearly upkeep of the provinces of one country. */
export function updateProvinces(sim: Simulation, p: Polity): void {
  if (!p.alive || p.stage < 3) return;
  const cap = sim.settlements[p.capital];
  if (!cap || !cap.tech[Tech.FEUDALISM]) return;
  if (p.provinces.length === 0) {
    buildProvinces(sim, p);
    return;
  }
  for (const id of p.provinces) {
    const pr = sim.provinces[id];
    if (!pr || !pr.alive) continue;
    pr.settlements = pr.settlements.filter((sid) => {
      const s = sim.settlements[sid];
      return s && s.alive && s.polity === p.id && s.province === pr.id;
    });
    if (pr.settlements.length === 0) {
      pr.alive = false;
      continue;
    }
    // Capital = largest city of the province.
    let best = sim.settlements[pr.capital];
    for (const sid of pr.settlements) {
      const s = sim.settlements[sid] as Settlement;
      if (!best || !best.alive || best.province !== pr.id || s.population() > best.population() * 1.5) best = s;
    }
    if (best) pr.capital = best.id;
    if (sim.people.slotOf(pr.governor) < 0) appointGovernor(sim, pr);
  }
  p.provinces = p.provinces.filter((id) => sim.provinces[id]?.alive);
  for (const sid of p.settlements) {
    const s = sim.settlements[sid];
    if (s && (!sim.provinces[s.province]?.alive || sim.provinces[s.province].country !== p.id)) provinceJoin(sim, s);
  }
  // Large provinces with distant cities split in two.
  if (p.provinces.length < 40) {
    for (const id of p.provinces.slice()) {
      const pr = sim.provinces[id];
      if (!pr || pr.settlements.length < 16) continue;
      const c = sim.settlements[pr.capital];
      if (!c) continue;
      let far: Settlement | null = null;
      let fd = 0;
      for (const sid of pr.settlements) {
        const s = sim.settlements[sid] as Settlement;
        const d = sim.world.dist(s.x, s.y, c.x, c.y);
        if (d > fd) {
          fd = d;
          far = s;
        }
      }
      if (!far || fd < 60) continue;
      const npr = newProvince(sim, p, far);
      for (const sid of pr.settlements.slice()) {
        const s = sim.settlements[sid] as Settlement;
        if (sim.world.dist(s.x, s.y, far.x, far.y) < sim.world.dist(s.x, s.y, c.x, c.y)) attach(sim, npr, s);
      }
      appointGovernor(sim, npr);
    }
  }
}

/** A province leaves its country and becomes independent. */
export function provinceIndependence(sim: Simulation, pr: Province, reason: string): Polity | null {
  const old = sim.polities[pr.country];
  const cap = sim.settlements[pr.capital];
  if (!old || !cap || old.capital === cap.id) return null;
  const np = createPolity(sim, cap, pr.name);
  old.settlements = old.settlements.filter((id) => id !== cap.id);
  np.stage = 3;
  np.gov = isDemocracy(old.gov) || old.gov === Gov.MONARCHY ? (sim.rng.chance(0.6) ? Gov.PRES_REPUBLIC : Gov.PARL_REPUBLIC) : Gov.DICTATORSHIP;
  np.parentCountry = old.id;
  np.independence = sim.day;
  np.culture = cap.culture;
  // The new country inherits the province's cities and the old currency's habits.
  for (const sid of pr.settlements.slice()) {
    const s = sim.settlements[sid];
    if (s && s.alive && s.id !== cap.id) transferSettlement(sim, s, np, 'secession');
  }
  pr.alive = false;
  old.provinces = old.provinces.filter((id) => id !== pr.id);
  cap.province = 0;
  // The rebel governor (or a local leader) becomes the first head of the new country.
  const gov = sim.people.slotOf(pr.governor);
  if (gov >= 0) sim.installRuler(np, gov, 'líder da independência');
  sim.ensureParties(np);
  const parentMoney = currencyOf(sim, old);
  if (np.currency === null && old.currency && parentMoney) {
    // A new currency of its own (fresh histories), worth a little less than the parent's.
    const v = parentMoney.value * 0.8;
    np.currency = { name: `${old.currency.name.split(' de ')[0]} de ${np.name}`, plural: old.currency.plural, symbol: old.currency.symbol, code: (np.name.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2) + old.currency.code.charAt(2)).padEnd(3, 'X'), value: v, history: [], founded: sim.day, daily: [v], monthly: [v] };
    np.currencyUnion = -1;
  }
  np.eco.literacy = old.eco.literacy;
  np.eco.humanCapital = old.eco.humanCapital;
  np.eco.infrastructure = old.eco.infrastructure * 0.8;
  np.eco.healthcare = old.eco.healthcare * 0.8;
  sim.events.news(sim.day, 'revolt', `${pr.name} proclama sua independência de ${polityDisplayName(old)} (${reason}). Nasce ${polityDisplayName(np)}, com capital em ${cap.name}.`, cap.x, cap.y, 3, {
    country: np.id,
    headline: `${pr.name} declara independência`,
    settlement: cap.id,
  });
  sim.paletteVersion++;
  return np;
}
