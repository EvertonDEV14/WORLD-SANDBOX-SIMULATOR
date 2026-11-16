import { clamp } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech } from './tech';
import { COHORTS, COHORT_YEARS, Death, Goal, JOB_COUNT, JOB_SKILL, Job, Mem, SKILL_COUNT, Sex, Skill, TRAIT_COUNT, Trait } from './types';

/**
 * The life of individuals: every person takes one "turn" a month in which they eat, work, age,
 * may fall ill or die, may conceive or give birth, reconsider their occupation and their mood.
 * Outcomes are probabilities shaped by real conditions — food, diet, shelter, cold, crowding,
 * disease — never arbitrary dice.
 */

const MONTH = 30 / DAYS_PER_YEAR;

/** Baseline yearly probability of dying at a given age in a pre-modern society. */
export function baseMortality(age: number): number {
  if (age < 1) return 0.2;
  if (age < 5) return 0.045;
  if (age < 15) return 0.008;
  if (age < 40) return 0.011;
  if (age < 55) return 0.018;
  return Math.min(0.95, 0.03 * Math.exp(0.075 * (age - 55)));
}

/** Part of the mortality multiplier that is the same for everyone in a settlement (cached monthly). */
export function commonRisk(s: Settlement): number {
  let m = 1 + 0.5 * (1 - s.diet);
  if (s.tech[Tech.FIRE]) m *= 0.92;
  const healers = s.last.heads[Job.HEALER] + s.plan[Job.HEALER] * s.aggPop() * 0.5;
  if (healers > 0) m *= 1 - 0.08 * Math.min(1, (healers * 90) / Math.max(1, s.last.people));
  return m;
}

/** Mortality multiplier from living conditions (shared by individuals and the statistical crowd). */
export function conditionRisk(s: Settlement, nutrition: number, age: number): number {
  let m = s.riskCommon;
  if (nutrition < 0.8) {
    const d = 0.8 - nutrition;
    m *= 1 + 9 * d * Math.sqrt(d);
  }
  const fragile = age < 5 || age >= 55;
  if (s.coldStress > 0) m *= 1 + 2.5 * s.coldStress * (fragile ? 1.5 : 1);
  if (s.crowding > 0) m *= 1 + 0.9 * s.crowding * (age < 5 ? 1.4 : 1);
  return m;
}

/** Monthly chance of conception for a fertile woman in good health. */
function conceptionChance(age: number): number {
  if (age < 15 || age >= 47) return 0;
  if (age < 20) return 0.045;
  if (age < 35) return 0.06;
  if (age < 40) return 0.04;
  if (age < 45) return 0.018;
  return 0.005;
}

/** Months of infertility after a birth (breast-feeding): shorter once soft weaning foods exist. */
function birthSpacingMonths(s: Settlement): number {
  if (s.tech[Tech.AGRICULTURE] || (s.tech[Tech.POTTERY] && !s.nomadic)) return 22;
  return s.nomadic ? 34 : 28;
}

function aptitude(sim: Simulation, i: number, job: number): number {
  const p = sim.people;
  const tb = i * TRAIT_COUNT;
  const tr = p.traits;
  const male = p.sex[i] === Sex.MALE;
  let a = 1 + p.skill(i, JOB_SKILL[job]) / 60;
  switch (job) {
    case Job.FORAGER:
      a += -tr[tb + Trait.IMPULSE] / 500 + (male ? 0 : 0.25);
      break;
    case Job.HUNTER:
      a += tr[tb + Trait.COURAGE] / 200 + tr[tb + Trait.AGGRESSION] / 500 + (male ? 0.3 : 0);
      break;
    case Job.FARMER:
    case Job.HERDER:
      a += tr[tb + Trait.DILIGENCE] / 250;
      break;
    case Job.WOODCUTTER:
    case Job.MINER:
    case Job.BUILDER:
      a += tr[tb + Trait.DILIGENCE] / 250 + (male ? 0.25 : 0);
      break;
    case Job.ARTISAN:
    case Job.SMITH:
      a += tr[tb + Trait.INTELLECT] / 250 + tr[tb + Trait.DILIGENCE] / 400;
      break;
    case Job.HEALER:
      a += tr[tb + Trait.INTELLECT] / 250 + tr[tb + Trait.FAITH] / 250 + tr[tb + Trait.ALTRUISM] / 350;
      break;
    case Job.SCHOLAR:
      a += tr[tb + Trait.INTELLECT] / 120;
      break;
    default:
      break;
  }
  return a < 0.2 ? 0.2 : a;
}

/** Picks the occupation where this person is most wanted and most able. */
function chooseJob(sim: Simulation, s: Settlement, i: number): number {
  let best: number = Job.FORAGER;
  let bestScore = -Infinity;
  for (let j = 1; j < JOB_COUNT; j++) {
    if (j === Job.LEADER) continue;
    const gap = s.gap[j];
    if (gap <= 0 && s.plan[j] <= 0) continue;
    const score = (gap + 0.4) * aptitude(sim, i, j) + sim.rng.float() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = j;
    }
  }
  return best;
}

function setJob(sim: Simulation, s: Settlement, i: number, job: number): void {
  const p = sim.people;
  const old = p.job[i];
  if (old === job) return;
  if (old !== Job.NONE) s.gap[old] += 1;
  s.gap[job] -= 1;
  // Changing trades after years in one is a life event worth remembering.
  if (old !== Job.NONE && old !== Job.LEADER && sim.day - p.jobSince[i] > 3 * DAYS_PER_YEAR) p.remember(i, Mem.JOB_CHANGED, sim.day, job);
  p.job[i] = job;
  p.jobSince[i] = sim.day;
}

/** One monthly turn of person `i`. */
export function updatePerson(sim: Simulation, i: number): void {
  const p = sim.people;
  const s = sim.settlements[p.settlement[i]];
  if (!s) return;
  const day = sim.day;
  const rng = sim.rng;
  const age = (day - p.birthDay[i]) / DAYS_PER_YEAR;
  const tb = i * TRAIT_COUNT;
  const t = s.tally;

  // ── eat ──
  const n0 = p.nutrition[i];
  let n = n0 + (s.ration * 100 - n0) * 0.5;
  if (n > 100) n = 100;
  p.nutrition[i] = n;
  const nf = n / 100;

  // ── health ──
  const ageWear = age < 45 ? 1 : Math.max(0.45, 1 - (age - 45) * 0.012);
  const targetHealth = 100 * clamp(0.3 + 0.7 * nf, 0, 1) * (0.85 + 0.15 * s.diet) * (1 - 0.3 * s.coldStress) * ageWear;
  let health = p.health[i] + (targetHealth - p.health[i]) * 0.35;
  if (s.epidemic && rng.float() < s.epidemic.infected * 0.5) health *= 0.8;
  p.health[i] = clamp(health, 1, 100);

  // ── death ──
  let hazard = baseMortality(age) * conditionRisk(s, nf, age) * (1.6 - 0.6 * (p.health[i] / 100));
  let epidemicHazard = 0;
  if (s.epidemic) {
    epidemicHazard = s.epidemic.infected * s.epidemic.lethality * (age < 5 || age > 55 ? 1.6 : 1);
    hazard += epidemicHazard;
  }
  if (nf < 0.25) hazard += 0.6;
  const pDie = hazard * MONTH;
  if (rng.float() < pDie / (1 + 0.5 * pDie)) {
    let cause: number = Death.ILLNESS;
    if (epidemicHazard > hazard * 0.45) cause = Death.EPIDEMIC;
    else if (nf < 0.4) cause = Death.STARVATION;
    else if (age < 5) cause = Death.INFANT;
    else if (s.coldStress > 0.45 && rng.chance(0.5)) cause = Death.EXPOSURE;
    else if (age >= 55) cause = Death.OLD_AGE;
    else if (rng.chance(0.2)) cause = Death.ACCIDENT;
    sim.killPerson(i, cause);
    return;
  }

  // ── motherhood ──
  if (p.sex[i] === Sex.FEMALE) {
    if (p.pregnantUntil[i] > 0) {
      if (day >= p.pregnantUntil[i]) {
        giveBirth(sim, s, i);
        if (!p.alive[i]) return;
      }
    } else if (age >= 15 && age < 47 && p.spouse[i] !== 0) {
      const husband = p.slotOf(p.spouse[i]);
      if (husband >= 0 && p.settlement[husband] === p.settlement[i]) {
        const sinceBirth = p.lastBirth[i] > 0 ? (day - p.lastBirth[i]) / 30 : 999;
        if (sinceBirth >= birthSpacingMonths(s)) {
          let chance = conceptionChance(age) * clamp((nf - 0.6) / 0.3, 0, 1);
          if (s.housed < 0.6) chance *= 0.75;
          if (p.goal[i] === Goal.FAMILY || p.goal[i] === Goal.PROVIDE) chance *= 1.1;
          if (rng.float() < chance) {
            p.pregnantUntil[i] = day + 270;
            p.pregFather[i] = p.spouse[i];
          }
        }
      }
    }
  }

  // ── work ──
  let job = p.job[i];
  if (age >= 13) {
    if (job === Job.NONE) {
      job = chooseJob(sim, s, i);
      setJob(sim, s, i, job);
    } else if (job !== Job.LEADER && s.gap[job] < -0.8 && rng.chance(0.35)) {
      const nj = chooseJob(sim, s, i);
      if (nj !== job && s.gap[nj] > 0.3) {
        setJob(sim, s, i, nj);
        job = nj;
      }
    }
    const sk = JOB_SKILL[job];
    const skill = p.skills[i * SKILL_COUNT + sk];
    const ageF = age < 16 ? 0.6 : age < 58 ? 1 : Math.max(0.3, 1 - (age - 58) * 0.035);
    const dil = 1 + tr8(p.traits[tb + Trait.DILIGENCE]) * 0.15;
    const output = (0.55 + (0.9 * skill) / 100) * (0.5 + 0.5 * (p.health[i] / 100)) * (0.6 + 0.4 * nf) * dil * ageF;
    t.labor[job] += output;
    t.heads[job] += 1;
    // Practice makes perfect, faster for the bright.
    if (skill < 100 && rng.float() < 0.5) p.addSkill(i, sk, 1 + (p.traits[tb + Trait.INTELLECT] > 40 && rng.chance(0.4) ? 1 : 0));
    if (job === Job.LEADER && rng.chance(0.3)) p.addSkill(i, Skill.LEAD, 1);
    p.wealth[i] = p.wealth[i] * 0.995 + 0.03 * (0.5 + skill / 100) * s.ration * (job === Job.LEADER ? 3 : 1);
  }

  // ── tallies for the settlement ──
  t.people++;
  if (age < 13) {
    t.children++;
    t.need += age < 3 ? 0.3 : 0.6;
  } else if (age < 58) {
    t.adults++;
    t.need += 1;
  } else {
    t.elders++;
    t.need += 0.85;
  }
  t.healthSum += p.health[i];
  t.openSum += p.traits[tb + Trait.OPENNESS];

  // ── mood ──
  let grief = p.grief[i];
  if (grief > 0) {
    grief = grief > 3 ? grief - 3 : 0;
    p.grief[i] = grief;
  }
  let mood = 50 + clamp(((nf - 0.7) / 0.3) * 25, -40, 25) + 8 * s.housed - 15 * s.coldStress - grief * 0.6;
  if (p.spouse[i] !== 0) mood += 6;
  if (p.friends[i * 3] !== 0) mood += 4;
  mood += p.traits[tb + Trait.SOCIABILITY] > 30 && s.last.people > 20 ? 3 : 0;
  p.mood[i] = clamp(mood, 0, 100);
  t.moodSum += p.mood[i];
  if (age >= 16 && age < 50 && (p.mood[i] < 36 || s.ration < 0.82)) {
    const drive = p.traits[tb + Trait.OPENNESS] + p.traits[tb + Trait.AMBITION] + p.traits[tb + Trait.COURAGE];
    if (drive > -60) t.restless++;
  }

  // ── once a year, just after the birthday: reconsider what one wants from life ──
  if ((day - p.birthDay[i]) % DAYS_PER_YEAR < 30) p.goal[i] = chooseGoal(sim, i, age, nf);
}

function tr8(v: number): number {
  return v / 100;
}

function chooseGoal(sim: Simulation, i: number, age: number, nf: number): number {
  const p = sim.people;
  const tb = i * TRAIT_COUNT;
  const tr = p.traits;
  if (age < 14) return Goal.NONE;
  if (nf < 0.55) return Goal.SURVIVE;
  if (age >= 58) return Goal.REST;
  if (p.spouse[i] === 0 && age < 36 && tr[tb + Trait.SOCIABILITY] > -50) return Goal.FAMILY;
  if (tr[tb + Trait.AMBITION] > 50 && age >= 24) return Goal.LEAD;
  if (tr[tb + Trait.OPENNESS] > 45 && tr[tb + Trait.COURAGE] > 15) return Goal.EXPLORE;
  if (p.childCount[i] > 0 && age < 45) return Goal.PROVIDE;
  if (tr[tb + Trait.INTELLECT] > 50) return Goal.WISDOM;
  if (tr[tb + Trait.COURAGE] > 45 && tr[tb + Trait.AGGRESSION] > 0) return Goal.PROTECT;
  if (tr[tb + Trait.DILIGENCE] > 35) return Goal.MASTERY;
  if (tr[tb + Trait.AMBITION] > 15) return Goal.WEALTH;
  return Goal.PROVIDE;
}

/** Brings a child into the world (or, when the detailed-population budget is full, into the crowd). */
function giveBirth(sim: Simulation, s: Settlement, mother: number): void {
  const p = sim.people;
  const rng = sim.rng;
  const day = sim.day;
  p.pregnantUntil[mother] = 0;
  p.lastBirth[mother] = day;
  const healers = s.last.heads[Job.HEALER];
  // Stillbirth.
  if (rng.chance(0.03)) return;
  const twins = rng.chance(0.012) ? 2 : 1;
  const fatherUid = p.pregFather[mother];
  const father = p.slotOf(fatherUid);
  for (let k = 0; k < twins; k++) {
    if (p.childCount[mother] < 255) p.childCount[mother]++;
    if (father >= 0 && p.childCount[father] < 255) p.childCount[father]++;
    let childUid = 0;
    if (sim.canAddIndividual(s)) {
      const c = sim.createChild(s, mother, father, fatherUid);
      childUid = p.uid[c];
    } else {
      s.agg[0] += 1;
    }
    p.remember(mother, Mem.CHILD_BORN, day, childUid);
    if (father >= 0) p.remember(father, Mem.CHILD_BORN, day, childUid);
    sim.stats.births++;
  }
  // Childbirth was dangerous.
  const risk = 0.012 * (healers > 0 ? 0.8 : 1) * (p.nutrition[mother] < 60 ? 1.6 : 1);
  if (rng.chance(risk)) sim.killPerson(mother, Death.CHILDBIRTH);
}

/**
 * Monthly demography of the statistically simulated residents of a settlement. Uses the same
 * mortality and fertility rules as individuals, applied to 5-year cohorts.
 */
export function updateCrowd(sim: Simulation, s: Settlement): void {
  const agg = s.agg;
  let total = 0;
  for (let b = 0; b < COHORTS; b++) total += agg[b];
  if (total <= 0) return;
  const nf = s.ration;
  let deaths = 0;
  for (let b = 0; b < COHORTS; b++) {
    const v = agg[b];
    if (v <= 0) continue;
    const age = b * COHORT_YEARS + 2.5;
    let hazard: number;
    if (b === 0) hazard = (0.2 + 0.045 * 4) / 5; // infants and toddlers share the band
    else hazard = baseMortality(age);
    hazard *= conditionRisk(s, nf, age);
    if (s.epidemic) hazard += s.epidemic.infected * s.epidemic.lethality * (b === 0 || b >= 11 ? 1.6 : 1);
    if (nf < 0.25) hazard += 0.6;
    const d = v * (1 - Math.exp(-hazard * MONTH));
    agg[b] = v - d;
    deaths += d;
  }
  sim.stats.deaths += deaths;
  // Births: women of 15–44, most of them in a union.
  let women = 0;
  for (let b = 3; b <= 8; b++) women += agg[b] * 0.5;
  if (women > 0) {
    const interval = 9 + birthSpacingMonths(s) + 17;
    const fed = clamp((nf - 0.6) / 0.3, 0, 1);
    const births = (women * 0.8 * fed * (s.housed < 0.6 ? 0.75 : 1) * 0.97) / interval;
    agg[0] += births;
    sim.stats.births += births;
  }
}

/** Once a year the cohorts advance: a fifth of each band moves up. */
export function ageCrowd(s: Settlement): void {
  const agg = s.agg;
  for (let b = COHORTS - 2; b >= 0; b--) {
    const move = agg[b] / COHORT_YEARS;
    agg[b] -= move;
    agg[b + 1] += move;
  }
  // Nobody lives forever in the open-ended last band (75+).
  agg[COHORTS - 1] *= 0.86;
}

/** Marks a person as worth remembering after death. */
export function makeNotable(sim: Simulation, i: number): void {
  sim.people.flags[i] |= PFlag.NOTABLE;
}
