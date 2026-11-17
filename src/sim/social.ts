import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import { T, hasTrait, leadBonus } from './traits';
import { LEADER_TITLES, type Settlement } from './Settlement';
import { Goal, Job, Mem, Sex, Skill, TRAIT_COUNT, Trait } from './types';

/**
 * Social life: unions, friendships and leadership. Run once a year for each settlement.
 */

function related(sim: Simulation, a: number, b: number): boolean {
  const p = sim.people;
  const ua = p.uid[a];
  const ub = p.uid[b];
  if (p.father[a] === ub || p.mother[a] === ub || p.father[b] === ua || p.mother[b] === ua) return true;
  if (p.father[a] !== 0 && p.father[a] === p.father[b]) return true;
  if (p.mother[a] !== 0 && p.mother[a] === p.mother[b]) return true;
  return false;
}

/** 0..1 — how well two temperaments get along. */
function compatibility(sim: Simulation, a: number, b: number): number {
  const tr = sim.people.traits;
  let diff = 0;
  for (let k = 0; k < TRAIT_COUNT; k++) diff += Math.abs(tr[a * TRAIT_COUNT + k] - tr[b * TRAIT_COUNT + k]);
  return 1 - diff / (TRAIT_COUNT * 200);
}

export function marry(sim: Simulation, a: number, b: number): void {
  const p = sim.people;
  p.spouse[a] = p.uid[b];
  p.spouse[b] = p.uid[a];
  // The couple founds a household (or she joins his if he already heads one with dependants).
  const man = p.sex[a] === Sex.MALE ? a : b;
  const woman = man === a ? b : a;
  const hh = p.childCount[man] > 0 ? p.household[man] : p.nextHousehold++;
  p.household[man] = hh;
  p.household[woman] = hh;
  p.remember(a, Mem.MARRIED, sim.day, p.uid[b]);
  p.remember(b, Mem.MARRIED, sim.day, p.uid[a]);
  if (p.goal[a] === Goal.FAMILY) p.goal[a] = Goal.PROVIDE;
  if (p.goal[b] === Goal.FAMILY) p.goal[b] = Goal.PROVIDE;
  sim.stats.marriages++;
}

/** Yearly round of pairings among the single adults of a settlement. */
export function yearlyMarriages(sim: Simulation, s: Settlement): void {
  const p = sim.people;
  const rng = sim.rng;
  const day = sim.day;
  const women: number[] = [];
  const men: number[] = [];
  for (const i of s.members) {
    if (p.spouse[i] !== 0) continue;
    const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
    if (p.sex[i] === Sex.FEMALE) {
      if (age >= 15 && age < 50) women.push(i);
    } else if (age >= 17 && age < 60) men.push(i);
  }
  // Shuffle so nobody is systematically first.
  for (let k = women.length - 1; k > 0; k--) {
    const j = rng.int(k + 1);
    const tmp = women[k];
    women[k] = women[j];
    women[j] = tmp;
  }
  const taken = new Set<number>();
  for (const w of women) {
    const ageW = (day - p.birthDay[w]) / DAYS_PER_YEAR;
    let eager = p.goal[w] === Goal.FAMILY ? 0.85 : 0.55;
    if (hasTrait(p, w, T.SHY)) eager *= 0.45;
    if (hasTrait(p, w, T.ATTRACTIVE)) eager = Math.min(0.97, eager + 0.15);
    if (!rng.chance(eager)) continue;
    let best = -1;
    let bestScore = 3.2; // below this, better to wait
    for (const m of men) {
      if (taken.has(m) || related(sim, w, m)) continue;
      const ageM = (day - p.birthDay[m]) / DAYS_PER_YEAR;
      const gap = ageM - ageW;
      if (gap < -8 || gap > 22) continue;
      const score = 6 - Math.abs(gap - 3) * 0.35 + compatibility(sim, w, m) * 4 + Math.min(1.5, p.wealth[m] * 0.2) + (hasTrait(p, m, T.ATTRACTIVE) ? 2 : 0) - (hasTrait(p, m, T.SHY) ? 1.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    if (best >= 0) {
      taken.add(best);
      marry(sim, w, best);
      continue;
    }
    // Nobody suitable among the people we follow one by one: look in the wider community…
    if (s.aggPop() >= 4 && sim.canAddIndividual(s) && rng.chance(0.6)) {
      const partner = sim.materialize(s, Math.min(60, ageW + rng.range(0, 7)), Sex.MALE);
      if (partner >= 0) {
        marry(sim, w, partner);
        continue;
      }
    }
    // …or in a neighbouring band of the same people (she moves in with him).
    if (rng.chance(0.4)) {
      for (const nid of sim.neighbors(s)) {
        const o = sim.settlements[nid];
        if (!o || !o.alive || o.culture !== s.culture || o.travel) continue;
        let found = -1;
        for (const m of o.members) {
          if (p.spouse[m] !== 0 || p.sex[m] !== Sex.MALE || related(sim, w, m)) continue;
          const ageM = (day - p.birthDay[m]) / DAYS_PER_YEAR;
          if (ageM < 17 || ageM - ageW < -6 || ageM - ageW > 18) continue;
          found = m;
          break;
        }
        if (found >= 0) {
          sim.movePerson(w, o, true);
          marry(sim, w, found);
          break;
        }
      }
    }
  }
  // Single men may likewise find a wife in the wider community.
  for (const m of men) {
    if (taken.has(m) || p.spouse[m] !== 0) continue;
    const ageM = (day - p.birthDay[m]) / DAYS_PER_YEAR;
    if (ageM > 45 || !rng.chance(0.35)) continue;
    if (s.aggPop() >= 4 && sim.canAddIndividual(s)) {
      const partner = sim.materialize(s, Math.max(15, ageM - rng.range(0, 7)), Sex.FEMALE);
      if (partner >= 0) marry(sim, partner, m);
    }
  }
}

/** A few new friendships form each year between people of similar age and temper. */
export function yearlyFriendships(sim: Simulation, s: Settlement): void {
  const p = sim.people;
  const rng = sim.rng;
  const n = s.members.length;
  if (n < 3) return;
  const tries = Math.min(24, Math.ceil(n / 3));
  for (let k = 0; k < tries; k++) {
    const a = s.members[rng.int(n)];
    const b = s.members[rng.int(n)];
    if (a === b) continue;
    const ageA = (sim.day - p.birthDay[a]) / DAYS_PER_YEAR;
    const ageB = (sim.day - p.birthDay[b]) / DAYS_PER_YEAR;
    if (ageA < 6 || ageB < 6 || Math.abs(ageA - ageB) > 12) continue;
    if (p.friends[a * 3 + 2] !== 0 || p.friends[b * 3 + 2] !== 0) continue;
    const social = (p.traits[a * TRAIT_COUNT + Trait.SOCIABILITY] + p.traits[b * TRAIT_COUNT + Trait.SOCIABILITY]) / 400 + (hasTrait(p, a, T.KIND) || hasTrait(p, b, T.KIND) ? 0.15 : 0) + (hasTrait(p, a, T.GENEROUS) ? 0.08 : 0);
    if (compatibility(sim, a, b) + social < 0.62) continue;
    const first = p.friends[a * 3] === 0;
    const firstB = p.friends[b * 3] === 0;
    if (p.addFriend(a, p.uid[b])) {
      p.addFriend(b, p.uid[a]);
      if (first) p.remember(a, Mem.FRIEND_MADE, sim.day, p.uid[b]);
      if (firstB) p.remember(b, Mem.FRIEND_MADE, sim.day, p.uid[a]);
    }
  }
}

/** Standing of a person as a potential leader. */
function leadershipScore(sim: Simulation, i: number, previous: number): number {
  const p = sim.people;
  const tb = i * TRAIT_COUNT;
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  if (age < 22 || age > 72) return -1;
  let score = p.skill(i, Skill.LEAD) * 0.6 + Math.min(age, 55) * 0.5;
  score += p.traits[tb + Trait.AMBITION] * 0.25 + p.traits[tb + Trait.SOCIABILITY] * 0.2 + p.traits[tb + Trait.INTELLECT] * 0.25 + p.traits[tb + Trait.COURAGE] * 0.12;
  score += Math.min(20, p.wealth[i] * 2) + leadBonus(p, i);
  // Kinship with the previous leader counts: leadership tends to stay in a family.
  if (previous !== 0 && (p.father[i] === previous || p.mother[i] === previous)) score += 30;
  return score;
}

/** Fills a vacant leadership. Returns the slot chosen, or -1. */
export function chooseLeader(sim: Simulation, s: Settlement, previousUid: number): number {
  const p = sim.people;
  let best = -1;
  let bestScore = -Infinity;
  for (const i of s.members) {
    const sc = leadershipScore(sim, i, previousUid);
    if (sc < 0) continue;
    const v = sc + sim.rng.float() * 12;
    if (v > bestScore) {
      bestScore = v;
      best = i;
    }
  }
  if (best < 0) {
    // No adult among the followed individuals: one steps forward from the community.
    if (s.aggPop() >= 3 && sim.canAddIndividual(s)) best = sim.materialize(s, sim.rng.range(30, 50), sim.rng.chance(0.75) ? Sex.MALE : Sex.FEMALE);
    if (best < 0) {
      s.leaderUid = 0;
      return -1;
    }
  }
  s.leaderUid = p.uid[best];
  s.leaderSince = sim.day;
  p.flags[best] |= PFlag.LEADER | PFlag.NOTABLE;
  p.remember(best, Mem.BECAME_LEADER, sim.day, s.placeId);
  // In a band the leader still forages and hunts; larger communities free them from manual work.
  if (s.population() >= 150 && p.job[best] !== Job.LEADER) {
    if (p.job[best] !== Job.NONE) s.gap[p.job[best]] += 1;
    p.job[best] = Job.LEADER;
    p.jobSince[best] = sim.day;
  }
  const polity = sim.polities[s.polity];
  const stage = polity ? polity.stage : 0;
  const title = LEADER_TITLES[stage][p.sex[best] === Sex.FEMALE ? 1 : 0];
  const name = sim.personName(best);
  const isCapital = polity ? polity.capital === s.id : false;
  s.note(sim.day, `${name} tornou-se ${title.toLowerCase()}.`);
  if (previousUid !== 0 || isCapital) {
    const imp = isCapital && stage >= 2 ? 2 : s.population() >= 150 ? 1 : 0;
    sim.events.add(sim.day, 'leader', `${name} assume a liderança de ${s.name}.`, s.x, s.y, imp, s.id, p.uid[best]);
  }
  return best;
}
