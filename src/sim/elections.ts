import { clamp } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { Gov, isDemocracy, makeParties, polityDisplayName, type Party, type Polity } from './country';
import type { ElectionCandidate, ElectionData } from './events';
import { PFlag } from './People';
import { findLeaderCandidate, partyIdeology, setRuler } from './politics';
import { appointGovernor } from './provinces';
import type { Simulation } from './Simulation';
import { Job, Mem, Sex, TRAIT_COUNT, Trait } from './types';
import { currencyOf, shockCurrency } from './currency';

/**
 * Elections in democracies. Voters are the simulated people themselves: each one leans left or
 * right, progressive or conservative according to temperament, age, schooling, wealth and work,
 * and judges the government by the economy. Parties field real candidates; the votes of each
 * city are weighted by its population. Presidential races go to a runoff when nobody gets half of
 * the votes; parliaments are filled proportionally; governors come out of the same vote.
 */

export function personIdeology(sim: Simulation, i: number): [number, number] {
  const people = sim.people;
  const tb = i * TRAIT_COUNT;
  const t = people.traits;
  const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
  const job = people.job[i];
  const wealth = Math.log10(people.wealth[i] + 1) - 0.7;
  let econ = -t[tb + Trait.ALTRUISM] / 170 + t[tb + Trait.AMBITION] / 260 + wealth * 0.45;
  if (job === Job.BUSINESS) econ += 0.35;
  if (job === Job.UNEMPLOYED || job === Job.WORKER) econ -= 0.2;
  if (job === Job.TEACHER || job === Job.ARTIST) econ -= 0.1;
  let social = -t[tb + Trait.OPENNESS] / 140 + t[tb + Trait.FAITH] / 220 + (age - 42) / 90;
  if (people.edu[i] >= 3) social -= 0.2;
  return [clamp(econ, -1, 1), clamp(social, -1, 1)];
}

/** Creates parties for a country that becomes (or is) a democracy. */
export function ensureParties(sim: Simulation, p: Polity): void {
  if (!isDemocracy(p.gov)) return;
  const alive = p.parties.filter((id) => sim.parties[id]?.alive);
  if (alive.length >= 2) return;
  const n = 3 + sim.rng.int(3);
  const parties = makeParties(sim.rng, p, sim.parties.length, sim.day, n);
  for (const party of parties) {
    sim.parties.push(party);
    p.parties.push(party.id);
  }
}

function pickPartyLeader(sim: Simulation, p: Polity, party: Party): number {
  const cur = sim.people.slotOf(party.leader);
  if (cur >= 0) return cur;
  // A politician whose views match the party.
  const slot = findLeaderCandidate(sim, p, (i) => {
    const m = sim.memberships.get(sim.people.uid[i]);
    if (m !== undefined && m !== party.id) return false;
    const [e, s] = personIdeology(sim, i);
    return Math.hypot(e - party.econ, s - party.social) < 0.9;
  });
  const leader = slot >= 0 ? slot : findLeaderCandidate(sim, p, (i) => !sim.memberships.has(sim.people.uid[i]));
  if (leader < 0) return -1;
  party.leader = sim.people.uid[leader];
  sim.memberships.set(party.leader, party.id);
  sim.people.flags[leader] |= PFlag.POLITICAL | PFlag.NOTABLE;
  const s = sim.settlements[sim.people.settlement[leader]];
  if (sim.people.job[leader] !== Job.POLITICIAN && (sim.people.flags[leader] & PFlag.RULER) === 0) {
    if (s && sim.people.job[leader] !== Job.NONE) s.gap[sim.people.job[leader]] += 1;
    sim.people.job[leader] = Job.POLITICIAN;
    sim.people.jobSince[leader] = sim.day;
  }
  return leader;
}

interface Tally {
  votes: Float64Array;
  /** Votes per province: province id → votes by party index. */
  byProvince: Map<number, Float64Array>;
  total: number;
}

const U = new Float64Array(16);

/** Counts the votes of all cities for a list of parties. */
function countVotes(sim: Simulation, p: Polity, parties: Party[], appeal: number[]): Tally {
  const k = parties.length;
  const votes = new Float64Array(k);
  const byProvince = new Map<number, Float64Array>();
  const people = sim.people;
  const approval = p.approval;
  let total = 0;
  const fallback = new Float64Array(k);
  let fallbackN = 0;
  const cityVotes = (s: { id: number; province: number; members: number[]; population(): number }): void => {
    const sample: number[] = [];
    for (const i of s.members) {
      const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
      if (age >= 16) sample.push(i);
      if (sample.length >= 48) break;
    }
    const local = new Float64Array(k);
    let n = 0;
    for (const i of sample) {
      const [e, so] = personIdeology(sim, i);
      let best = -Infinity;
      let sum = 0;
      for (let j = 0; j < k; j++) {
        const pt = parties[j];
        let u = -2.4 * Math.hypot(e - pt.econ, so - pt.social) + appeal[j] + sim.rng.gauss() * 0.35;
        if (pt.id === p.ruling) u += 2.4 * (approval - 0.5);
        if (pt.green && p.policy.environment < 0.3) u += 0.15;
        U[j] = u;
        if (u > best) best = u;
      }
      for (let j = 0; j < k; j++) {
        U[j] = Math.exp((U[j] - best) / 0.6);
        sum += U[j];
      }
      for (let j = 0; j < k; j++) local[j] += U[j] / sum;
      n++;
    }
    const pop = s.population() * 0.7;
    if (n === 0) {
      if (fallbackN === 0) return;
      for (let j = 0; j < k; j++) local[j] = fallback[j] / fallbackN;
      n = 1;
    } else {
      for (let j = 0; j < k; j++) fallback[j] += local[j] / n;
      fallbackN++;
    }
    let prov = byProvince.get(s.province);
    if (!prov) {
      prov = new Float64Array(k);
      byProvince.set(s.province, prov);
    }
    for (let j = 0; j < k; j++) {
      const v = (local[j] / n) * pop;
      votes[j] += v;
      prov[j] += v;
      total += v;
    }
  };
  const cities = p.settlements.map((id) => sim.settlements[id]).filter((s) => s && s.alive && s.occupiedBy < 0);
  cities.sort((a, b) => (b!.members.length > 0 ? 1 : 0) - (a!.members.length > 0 ? 1 : 0));
  for (const s of cities) if (s) cityVotes(s);
  return { votes, byProvince, total };
}

/** Holds a general election. */
export function holdElection(sim: Simulation, p: Polity, early: boolean): void {
  if (!isDemocracy(p.gov)) return;
  ensureParties(sim, p);
  const parties = p.parties.map((id) => sim.parties[id]).filter((x): x is Party => !!x && x.alive);
  if (parties.length < 2) return;
  const cap = sim.settlements[p.capital];
  if (!cap) return;
  const people = sim.people;
  // Candidates: party leaders; an incumbent in their first term runs again.
  const leaders: number[] = parties.map((pt) => {
    const rulerSlot = people.slotOf(p.ruler);
    if (pt.id === p.ruling && rulerSlot >= 0 && p.terms < 2 && p.gov === Gov.PRES_REPUBLIC) {
      pt.leader = p.ruler;
      sim.memberships.set(p.ruler, pt.id);
      return rulerSlot;
    }
    return pickPartyLeader(sim, p, pt);
  });
  const appeal = leaders.map((slot) => {
    if (slot < 0) return -0.5;
    const tb = slot * TRAIT_COUNT;
    return (people.traits[tb + Trait.SOCIABILITY] * 0.6 + people.traits[tb + Trait.INTELLECT] * 0.3 + people.traits[tb + Trait.AMBITION] * 0.1) / 180;
  });
  const first = countVotes(sim, p, parties, appeal);
  if (first.total <= 0) return;
  const shares = Array.from(first.votes).map((v) => v / first.total);
  const turnout = clamp(0.45 + 0.3 * p.eco.literacy + 0.15 * Math.abs(p.approval - 0.5) + sim.rng.gauss() * 0.03, 0.3, 0.92);
  const cand: ElectionCandidate[] = parties.map((pt, j) => ({
    name: leaders[j] >= 0 ? sim.personName(leaders[j]) : '—',
    uid: leaders[j] >= 0 ? people.uid[leaders[j]] : 0,
    party: pt.name,
    color: pt.color,
    pct: shares[j] * 100,
  }));
  const order = cand.map((_, j) => j).sort((a, b) => shares[b] - shares[a]);
  // Parliament: proportional representation with a 3% threshold.
  const totalSeats = clamp(Math.round(60 + 30 * Math.log2(sim.countryPopulation(p) / 1e5 + 1)), 60, 600);
  const eligible = order.filter((j) => shares[j] >= 0.03);
  const eligibleSum = eligible.reduce((a, j) => a + shares[j], 0) || 1;
  const seatsArr = new Array(parties.length).fill(0);
  let assigned = 0;
  const remainders: { j: number; r: number }[] = [];
  for (const j of eligible) {
    const exact = (totalSeats * shares[j]) / eligibleSum;
    seatsArr[j] = Math.floor(exact);
    assigned += seatsArr[j];
    remainders.push({ j, r: exact - seatsArr[j] });
  }
  remainders.sort((a, b) => b.r - a.r);
  for (let k = 0; k < totalSeats - assigned && k < remainders.length; k++) seatsArr[remainders[k].j]++;
  parties.forEach((pt, j) => {
    pt.seats = seatsArr[j] / totalSeats;
    pt.lastVote = shares[j];
  });

  let winnerIdx = order[0];
  let runoff: ElectionCandidate[] | null = null;
  const presidential = p.gov === Gov.PRES_REPUBLIC;
  if (presidential && shares[order[0]] < 0.5 && order.length >= 2) {
    const a = order[0];
    const b = order[1];
    const second = countVotes(sim, p, [parties[a], parties[b]], [appeal[a], appeal[b]]);
    const sa = second.votes[0] / Math.max(1, second.total);
    runoff = [
      { ...cand[a], pct: sa * 100 },
      { ...cand[b], pct: (1 - sa) * 100 },
    ];
    winnerIdx = sa >= 0.5 ? a : b;
  } else if (!presidential) {
    // Parliamentary: the largest party governs, alone or in coalition with close parties.
    winnerIdx = order[0];
  }
  const winnerParty = parties[winnerIdx];
  const winnerSlot = leaders[winnerIdx];
  const wasRuling = p.ruling;
  const prevRuler = p.ruler;
  const firstElection = p.lastElection === 0;
  p.ruling = winnerParty.id;
  p.lastElection = sim.day;
  p.nextElection = sim.day + Math.round(sim.config.rules.electionYears * DAYS_PER_YEAR);
  if (winnerSlot >= 0) {
    if (people.uid[winnerSlot] === prevRuler) {
      p.terms++;
      p.rulerSince = sim.day;
    } else {
      const office = presidential ? 'eleito' : 'escolhido pelo parlamento';
      setRuler(sim, p, winnerSlot, `${office} com ${Math.round((runoff ? runoff.find((c) => c.uid === people.uid[winnerSlot])?.pct ?? shares[winnerIdx] * 100 : shares[winnerIdx] * 100))}% dos votos`, 1);
    }
    people.remember(winnerSlot, Mem.ELECTED, sim.day, cap.placeId);
  }
  const margin = runoff ? Math.abs(runoff[0].pct - runoff[1].pct) : (shares[order[0]] - (shares[order[1]] ?? 0)) * 100;
  p.approval = clamp(0.5 + margin / 200 + 0.05, 0.4, 0.75);
  // Governors: the strongest party in each province.
  for (const prId of p.provinces) {
    const pr = sim.provinces[prId];
    if (!pr || !pr.alive) continue;
    const pv = first.byProvince.get(prId);
    if (!pv) continue;
    let bj = 0;
    for (let j = 1; j < pv.length; j++) if (pv[j] > pv[bj]) bj = j;
    const gcap = sim.settlements[pr.capital];
    if (!gcap) continue;
    let slot = -1;
    for (const i of gcap.members) {
      if (sim.memberships.get(people.uid[i]) === parties[bj].id && (people.flags[i] & PFlag.RULER) === 0) {
        slot = i;
        break;
      }
    }
    appointGovernor(sim, pr, slot);
    if (pr.governor) sim.memberships.set(pr.governor, parties[bj].id);
  }
  // ── the news ──
  const winnerName = winnerSlot >= 0 ? sim.personName(winnerSlot) : winnerParty.name;
  const female = winnerSlot >= 0 && people.sex[winnerSlot] === Sex.FEMALE;
  const office = presidential ? (female ? 'presidenta' : 'presidente') : female ? 'primeira-ministra' : 'primeiro-ministro';
  const pct = runoff ? (runoff.find((c) => c.uid === (winnerSlot >= 0 ? people.uid[winnerSlot] : -1))?.pct ?? 50) : shares[winnerIdx] * 100;
  const change = wasRuling >= 0 && wasRuling !== winnerParty.id;
  const ideology = partyIdeology(winnerParty);
  const headline = presidential
    ? `${winnerName} é ${female ? 'eleita' : 'eleito'} ${office} de ${p.name}`
    : `${winnerParty.short} vence eleições em ${p.name}; ${winnerName} será ${office}`;
  let text = presidential
    ? `${winnerName} (${winnerParty.name}, ${ideology.toLowerCase()}) vence a eleição presidencial de ${polityDisplayName(p)} com ${pct.toFixed(1).replace('.', ',')}% dos votos${runoff ? ' no segundo turno' : ''}.`
    : `O ${winnerParty.name} (${ideology.toLowerCase()}) conquista ${seatsArr[winnerIdx]} de ${totalSeats} cadeiras no parlamento de ${polityDisplayName(p)}; ${winnerName} assume como ${office}.`;
  if (change) text += ` É uma mudança de governo: o ${sim.parties[wasRuling]?.name ?? 'partido anterior'} deixa o poder.`;
  if (early) text += ' A eleição foi antecipada.';
  // Markets react to the economic programme of the winner.
  if (currencyOf(sim, p) && change) {
    if (winnerParty.econ > 0.3) {
      shockCurrency(sim, p, 1.03);
      text += ' Os mercados reagem com otimismo.';
    } else if (winnerParty.econ < -0.5) {
      shockCurrency(sim, p, 0.96);
      text += ' Os mercados reagem com apreensão.';
    }
  }
  const data: ElectionData = {
    type: 'election',
    country: p.id,
    office: presidential ? 'Presidência' : 'Parlamento',
    candidates: order.map((j) => cand[j]),
    turnout,
    runoff,
    seats: order.filter((j) => seatsArr[j] > 0).map((j) => ({ party: parties[j].name, color: parties[j].color, seats: seatsArr[j] })),
  };
  const big = sim.countryPopulation(p) > 2e6;
  sim.events.news(sim.day, 'election', text, cap.x, cap.y, firstElection ? 3 : big ? 2 : 1, {
    country: p.id,
    headline: firstElection ? `Primeiras eleições em ${p.name}: ${headline}` : headline,
    person: winnerSlot >= 0 ? people.uid[winnerSlot] : 0,
    data,
  });
  p.chronicle.push({ day: sim.day, text: `Eleições: ${winnerName} (${winnerParty.short}) vence com ${pct.toFixed(1).replace('.', ',')}%.` });
  // Close and polarised results bring people to the streets.
  if (sim.config.rules.revolts && margin < 3 && sim.rng.chance(0.5)) {
    sim.events.news(sim.day + 2, 'revolt', `Protestos em ${cap.name}: apoiadores da oposição contestam o resultado apertado da eleição em ${p.name}.`, cap.x, cap.y, 1, { country: p.id, headline: `Protestos após eleição em ${p.name}` });
    p.unrest = Math.min(1, p.unrest + 0.1);
  }
  // Parties that keep failing dissolve; occasionally a new movement appears.
  for (const pt of parties) {
    if (pt.lastVote < 0.015 && sim.day - pt.founded > DAYS_PER_YEAR * 8 && sim.rng.chance(0.4)) {
      pt.alive = false;
      p.parties = p.parties.filter((id) => id !== pt.id);
    }
  }
  if (p.parties.length < 6 && sim.rng.chance(0.12)) {
    const extra = makeParties(sim.rng, p, sim.parties.length, sim.day, 7).filter((np) => !parties.some((o) => Math.hypot(o.econ - np.econ, o.social - np.social) < 0.35));
    if (extra.length > 0) {
      const np = extra[sim.rng.int(extra.length)];
      np.id = sim.parties.length;
      sim.parties.push(np);
      p.parties.push(np.id);
      sim.events.news(sim.day, 'election', `Novo partido surge em ${p.name}: ${np.name} (${partyIdeology(np).toLowerCase()}).`, cap.x, cap.y, 0, { country: p.id });
    }
  }
}
