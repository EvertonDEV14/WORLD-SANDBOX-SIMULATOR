import { clamp, clamp01 } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { hire, pickEmployer } from './companies';
import { PFlag } from './People';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech, eraOf } from './tech';
import { T, deathFactor, fertilityFactor, hasTrait, workFactor } from './traits';
import { birthRoom, countsChanged } from './living';
import { gearFactor } from './equipment';
import { COHORTS, COHORT_YEARS, Death, Goal, JOB_COUNT, JOB_EDUCATION, JOB_SKILL, Job, Mem, SKILL_COUNT, Sex, Skill, TRAIT_COUNT, Trait, isFoodJob } from './types';

/**
 * The life of individuals: every person takes one "turn" a month in which they eat, work, age,
 * may fall ill or die, may conceive or give birth, reconsider their occupation and their mood.
 * Outcomes are probabilities shaped by real conditions — food, diet, shelter, cold, crowding,
 * disease — never arbitrary dice.
 */

const MONTH = 30 / DAYS_PER_YEAR;

/** Baseline yearly probability of dying at a given age in a pre-modern society. */
export function baseMortality(age: number, aging = true): number {
  if (!aging && age > 50) age = 50;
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
export function conditionRisk(s: Settlement, nutrition: number, age: number, famine = true): number {
  let m = s.riskCommon;
  if (nutrition < 0.8 && famine) {
    const d = 0.8 - nutrition;
    m *= 1 + 9 * d * Math.sqrt(d);
  }
  const fragile = age < 5 || age >= 55;
  if (s.coldStress > 0) m *= 1 + 2.5 * s.coldStress * (fragile ? 1.5 : 1);
  if (s.crowding > 0) m *= 1 + 0.9 * s.crowding * (age < 5 ? 1.4 : 1);
  return m * medicineFactor(s, age);
}

/** How much modern medicine cuts the risk of dying at a given age (children gain the most). */
export function medicineFactor(s: Settlement, age: number): number {
  const med = s.econ.medicine;
  if (!(med > 0)) return 1;
  const f = 1 - Math.min(1, med);
  if (age < 5) return 0.03 + 0.97 * f * f;
  if (age < 55) return 0.08 + 0.92 * Math.pow(f, 1.5);
  return 0.35 + 0.65 * f;
}

/**
 * Children a couple wants. Natural fertility (no limit) until modern medicine and contraception
 * arrive; then families shrink as schooling and incomes rise — the demographic transition.
 */
export function desiredChildren(s: Settlement): number {
  if (!s.tech[Tech.VACCINES]) return 99;
  const x = clamp01(0.5 * s.econ.education + 0.5 * s.econ.wealth);
  return 1.5 + 4.4 * Math.pow(1 - x, 1.3);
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
    case Job.SCIENTIST:
      a += tr[tb + Trait.INTELLECT] / 120 + tr[tb + Trait.OPENNESS] / 400;
      break;
    case Job.TEACHER:
      a += tr[tb + Trait.INTELLECT] / 300 + tr[tb + Trait.SOCIABILITY] / 250 + tr[tb + Trait.ALTRUISM] / 400;
      break;
    case Job.DOCTOR:
      a += tr[tb + Trait.INTELLECT] / 200 + tr[tb + Trait.ALTRUISM] / 300 + tr[tb + Trait.DILIGENCE] / 400;
      break;
    case Job.ENGINEER:
    case Job.PROGRAMMER:
      a += tr[tb + Trait.INTELLECT] / 150 + tr[tb + Trait.DILIGENCE] / 400;
      break;
    case Job.POLICE:
    case Job.SOLDIER:
      a += tr[tb + Trait.COURAGE] / 200 + tr[tb + Trait.AGGRESSION] / 400 + (male ? 0.25 : 0);
      break;
    case Job.BUSINESS:
      a += tr[tb + Trait.AMBITION] / 150 + tr[tb + Trait.SOCIABILITY] / 400;
      break;
    case Job.MERCHANT:
      a += tr[tb + Trait.SOCIABILITY] / 250 + tr[tb + Trait.AMBITION] / 400;
      break;
    case Job.POLITICIAN:
      a += tr[tb + Trait.AMBITION] / 150 + tr[tb + Trait.SOCIABILITY] / 250;
      break;
    case Job.ARTIST:
      a += tr[tb + Trait.OPENNESS] / 150;
      break;
    case Job.CLERK:
      a += tr[tb + Trait.DILIGENCE] / 200 - tr[tb + Trait.IMPULSE] / 500;
      break;
    case Job.WORKER:
    case Job.DRIVER:
      a += tr[tb + Trait.DILIGENCE] / 300;
      break;
    default:
      break;
  }
  return a < 0.2 ? 0.2 : a;
}

/** Whether a person has the schooling a job needs (only enforced once schools exist). */
function qualified(sim: Simulation, s: Settlement, i: number, job: number): boolean {
  const need = JOB_EDUCATION[job];
  if (need === 0 || s.econ.education < 0.05) return true;
  return sim.people.edu[i] >= need;
}

/** Jobs with no output that do not count as working. */
function idle(job: number): boolean {
  return job === Job.STUDENT || job === Job.RETIRED || job === Job.UNEMPLOYED;
}

/** Jobs that companies hire for. */
function companyJob(job: number): boolean {
  return (
    job === Job.WORKER || job === Job.ENGINEER || job === Job.PROGRAMMER || job === Job.BUSINESS || job === Job.MERCHANT || job === Job.DRIVER ||
    job === Job.SCIENTIST || job === Job.CLERK || job === Job.ARTIST || job === Job.MINER || job === Job.FARMER || job === Job.BUILDER
  );
}

/** Picks the occupation where this person is most wanted and most able. */
export function chooseJob(sim: Simulation, s: Settlement, i: number): number {
  let best: number = Job.FORAGER;
  let bestScore = -Infinity;
  for (let j = 1; j < JOB_COUNT; j++) {
    if (j === Job.LEADER || j === Job.STUDENT || j === Job.RETIRED) continue;
    const gap = s.gap[j];
    if (gap <= 0 && s.plan[j] <= 0) continue;
    if (!qualified(sim, s, i, j)) continue;
    // Being out of work is what is left when nothing else is wanted.
    const score = j === Job.UNEMPLOYED ? gap * 0.3 - 0.5 : (gap + 0.4) * aptitude(sim, i, j) + sim.rng.float() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = j;
    }
  }
  return best;
}

export function setJob(sim: Simulation, s: Settlement, i: number, job: number): void {
  const p = sim.people;
  const old = p.job[i];
  if (old === job) return;
  if (old !== Job.NONE) s.gap[old] += 1;
  s.gap[job] -= 1;
  // Changing trades after years in one is a life event worth remembering.
  if (job === Job.UNEMPLOYED && old !== Job.NONE && old !== Job.STUDENT) p.remember(i, Mem.LOST_JOB, sim.day, old);
  else if (job === Job.RETIRED) p.remember(i, Mem.RETIRED, sim.day, old);
  else if (old !== Job.NONE && old !== Job.LEADER && !idle(old) && sim.day - p.jobSince[i] > 3 * DAYS_PER_YEAR) p.remember(i, Mem.JOB_CHANGED, sim.day, job);
  p.job[i] = job;
  p.jobSince[i] = sim.day;
  // Who pays the salary.
  p.employer[i] = 0;
  if (companyJob(job) && sim.companies.length > 0) {
    const c = pickEmployer(sim, s, job);
    if (c >= 0) hire(sim, i, c);
  }
}

/** School, university and retirement: sets the person's status for this stage of life. Returns true if not working. */
function lifeStage(sim: Simulation, s: Settlement, i: number, age: number): boolean {
  const p = sim.people;
  const edu = s.econ.education;
  const job = p.job[i];
  if (edu >= 0.05 && age >= 6 && age < 18) {
    // Basic school from 6, secondary from 14, as far as the country offers it.
    const enrolled = job === Job.STUDENT;
    if (!enrolled && (job === Job.NONE || age < 13) && sim.rng.chance(edu)) setJob(sim, s, i, Job.STUDENT);
    if (p.job[i] === Job.STUDENT) {
      if (age >= 11 && p.edu[i] < 1) p.edu[i] = 1;
      if (age >= 17.5 && p.edu[i] < 2) p.edu[i] = 2;
      if (age >= 14 && p.edu[i] < 1) p.edu[i] = 1;
      // Some leave school for work in poorer places.
      if (age >= 14 && sim.rng.chance((1 - edu) * 0.04)) {
        setJob(sim, s, i, Job.NONE);
        return false;
      }
      return true;
    }
    return false;
  }
  if (job === Job.STUDENT) {
    // University: the able and the well-off continue to a degree.
    if (age < 18.5 && p.edu[i] < 2 && edu >= 0.05) p.edu[i] = 2;
    if (p.edu[i] >= 2 && age < 24 && s.tech[Tech.UNIVERSITY]) {
      if (age >= 22.5) {
        p.edu[i] = 3;
        p.remember(i, Mem.GRADUATED, sim.day, s.placeId);
        setJob(sim, s, i, Job.NONE);
        return false;
      }
      return true;
    }
    setJob(sim, s, i, Job.NONE);
    return false;
  }
  if (age >= 17.5 && age < 18.5 && p.edu[i] === 2 && s.tech[Tech.UNIVERSITY] && job === Job.NONE) {
    const tb = i * TRAIT_COUNT;
    const chance = hasTrait(p, i, T.DIM) ? 0 : clamp01(0.08 + 0.5 * edu * edu + p.traits[tb + Trait.INTELLECT] / 250 + s.econ.wealth * 0.2 + (hasTrait(p, i, T.CLEVER) ? 0.3 : 0));
    if (sim.rng.chance(chance)) {
      setJob(sim, s, i, Job.STUDENT);
      return true;
    }
  }
  // Pensions: people retire where the state can pay for it.
  if (age >= 65 && job !== Job.RETIRED && job !== Job.LEADER && (p.flags[i] & PFlag.RULER) === 0 && eraOf(s.tech) >= 9 && s.econ.education > 0.3) {
    setJob(sim, s, i, Job.RETIRED);
    return true;
  }
  return job === Job.RETIRED;
}

/**
 * In the god-game pace (Sandbox), infancy and everyday illness kill less often, so a handful of
 * people placed by the player can grow into a people instead of dying out by bad luck. Epidemics
 * and famines stay as deadly as ever.
 */
function sandboxVitality(sim: Simulation, age: number): number {
  if (sim.config.pace < 8) return 1;
  return age < 5 ? 0.4 : age < 15 ? 0.5 : age < 55 ? 0.65 : 0.9;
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

  const rules = sim.config.rules;

  // ── eat ──
  const n0 = p.nutrition[i];
  let n = n0 + (s.ration * 100 - n0) * 0.5;
  if (n > 100) n = 100;
  p.nutrition[i] = n;
  const nf = n / 100;

  // ── health ──
  const ageWear = age < 45 || !rules.aging ? 1 : Math.max(0.45, 1 - (age - 45) * 0.012 * (1 - 0.4 * s.econ.medicine) * (hasTrait(p, i, T.LONG_LIVED) ? 0.5 : 1));
  const cold = s.coldStress * (hasTrait(p, i, T.HARDY) ? 0.4 : 1);
  let targetHealth = 100 * clamp(0.3 + 0.7 * nf, 0, 1) * (0.85 + 0.15 * s.diet) * (1 - 0.3 * cold) * ageWear;
  if (hasTrait(p, i, T.HEALTHY)) targetHealth = Math.min(100, targetHealth + 12);
  if (hasTrait(p, i, T.FRAGILE)) targetHealth -= 10;
  let health = p.health[i] + (targetHealth - p.health[i]) * 0.35;
  if (s.epidemic && rng.float() < s.epidemic.infected * 0.5) health *= 0.8;
  p.health[i] = clamp(health, 1, 100);

  // ── death ──
  let hazard = baseMortality(age, rules.aging) * conditionRisk(s, nf, age, rules.famine) * (1.6 - 0.6 * (p.health[i] / 100)) * rules.mortality * deathFactor(p, i, age) * sandboxVitality(sim, age);
  let epidemicHazard = 0;
  if (s.epidemic && !hasTrait(p, i, T.IMMUNE)) {
    epidemicHazard = s.epidemic.infected * s.epidemic.lethality * (age < 5 || age > 55 ? 1.6 : 1) * medicineFactor(s, age) * rules.mortality;
    hazard += epidemicHazard;
  }
  if (nf < 0.25 && rules.famine) hazard += 0.6;
  const pDie = hazard * MONTH;
  if (rng.float() < pDie / (1 + 0.5 * pDie)) {
    let cause: number = Death.ILLNESS;
    if (epidemicHazard > hazard * 0.45) cause = Death.EPIDEMIC;
    else if (nf < 0.4 && rules.famine) cause = Death.STARVATION;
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
          let chance = conceptionChance(age) * clamp((nf - 0.6) / 0.3, 0, 1) * rules.fertility * fertilityFactor(p, i);
          if (husband >= 0) chance *= fertilityFactor(p, husband);
          // Family planning: couples that have the children they want stop (mostly).
          const want = desiredChildren(s) + ((p.traits[tb + Trait.FAITH] + p.traits[tb + Trait.SOCIABILITY]) / 200);
          if (p.childCount[i] >= want) chance *= 0.04;
          else if (want < 10 && (p.job[i] === Job.STUDENT || age < 21)) chance *= 0.3;
          if (s.housed < 0.6) chance *= 0.75;
          // Living Population: births slow down as the country reaches its limit.
          if (sim.config.living.enabled) chance *= birthRoom(sim, s);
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
  const notWorking = age >= 6 && lifeStage(sim, s, i, age);
  job = p.job[i];
  if (age >= 13 && !notWorking) {
    if (job === Job.NONE || job === Job.STUDENT || job === Job.RETIRED) {
      job = chooseJob(sim, s, i);
      setJob(sim, s, i, job);
    } else if (job !== Job.LEADER && (p.flags[i] & PFlag.RULER) === 0 && p.squad[i] === 0 && (s.gap[job] < -0.8 || (job === Job.UNEMPLOYED && rng.chance(0.5))) && rng.chance(0.35)) {
      const nj = chooseJob(sim, s, i);
      if (nj !== job && (s.gap[nj] > 0.3 || job === Job.UNEMPLOYED)) {
        setJob(sim, s, i, nj);
        job = nj;
      }
    }
    const sk = JOB_SKILL[job];
    const skill = p.skills[i * SKILL_COUNT + sk];
    const ageF = age < 16 ? 0.6 : age < 58 ? 1 : Math.max(0.3, 1 - (age - 58) * 0.035);
    const dil = 1 + tr8(p.traits[tb + Trait.DILIGENCE]) * 0.15;
    const output = (0.55 + (0.9 * skill) / 100) * (0.5 + 0.5 * (p.health[i] / 100)) * (0.6 + 0.4 * nf) * dil * ageF * workFactor(p, i) * gearFactor(p, i);
    if (job !== Job.UNEMPLOYED) {
      t.labor[job] += output;
      t.heads[job] += 1;
      // Practice makes perfect, faster for the bright.
      const learn = hasTrait(p, i, T.CLEVER) ? 2 : hasTrait(p, i, T.DIM) ? 0.5 : 1;
      if (skill < 100 && rng.float() < 0.5 * Math.min(1, learn)) p.addSkill(i, sk, Math.max(1, Math.round(learn)) + (p.traits[tb + Trait.INTELLECT] > 40 && rng.chance(0.4) ? 1 : 0));
      if ((job === Job.LEADER || job === Job.POLITICIAN || job === Job.BUSINESS) && rng.chance(0.3)) p.addSkill(i, Skill.LEAD, 1);
    } else t.heads[job] += 1;
    const greed = hasTrait(p, i, T.GREEDY) ? 2 : hasTrait(p, i, T.GENEROUS) ? 0.6 : 1;
    p.wealth[i] = p.wealth[i] * 0.995 + 0.03 * (0.5 + skill / 100) * s.ration * JOB_PAY[job] * (0.6 + 0.8 * s.econ.wealth) * greed;
    // The generous share with their spouse.
    if (greed < 1 && p.spouse[i] !== 0) {
      const sp = p.slotOf(p.spouse[i]);
      if (sp >= 0) p.wealth[sp] += 0.01 * (0.5 + skill / 100) * s.ration * JOB_PAY[job];
    }
  } else if (notWorking) {
    p.wealth[i] *= 0.998;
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
    const consolation = hasTrait(p, i, T.DEVOUT) ? 6 : 3;
    grief = grief > consolation ? grief - consolation : 0;
    p.grief[i] = grief;
  }
  let mood = 50 + clamp(((nf - 0.7) / 0.3) * 25, -40, 25) + 8 * s.housed - 15 * s.coldStress - grief * 0.6;
  if (p.spouse[i] !== 0) mood += 6;
  if (p.friends[i * 3] !== 0) mood += 4;
  if (p.job[i] === Job.UNEMPLOYED) mood -= 14;
  if (hasTrait(p, i, T.ATTRACTIVE)) mood += 4;
  if (hasTrait(p, i, T.DEVOUT)) mood += 5;
  if (s.econ.education > 0.05) mood += (s.econ.happiness - 0.5) * 20;
  mood += p.traits[tb + Trait.SOCIABILITY] > 30 && s.last.people > 20 ? 3 : 0;
  p.mood[i] = clamp(mood, 0, 100);
  t.moodSum += p.mood[i];
  if (age >= 16 && age < 50 && (p.mood[i] < 36 || s.ration < 0.82 || p.job[i] === Job.UNEMPLOYED)) {
    const drive = p.traits[tb + Trait.OPENNESS] + p.traits[tb + Trait.AMBITION] + p.traits[tb + Trait.COURAGE];
    if (drive > -60) t.restless++;
  }

  // ── once a year, just after the birthday: reconsider what one wants from life ──
  if ((day - p.birthDay[i]) % DAYS_PER_YEAR < 30) p.goal[i] = chooseGoal(sim, i, age, nf);
}

function tr8(v: number): number {
  return v / 100;
}

/** Relative earnings of each occupation (savings and inheritance follow them). */
const JOB_PAY = (() => {
  const pay = new Float32Array(JOB_COUNT).fill(1);
  pay[Job.LEADER] = 3;
  pay[Job.BUSINESS] = 4;
  pay[Job.POLITICIAN] = 3;
  pay[Job.DOCTOR] = 2.6;
  pay[Job.ENGINEER] = 2.2;
  pay[Job.PROGRAMMER] = 2.4;
  pay[Job.SCIENTIST] = 1.8;
  pay[Job.TEACHER] = 1.3;
  pay[Job.MERCHANT] = 1.4;
  pay[Job.CLERK] = 1.2;
  pay[Job.POLICE] = 1.2;
  pay[Job.SOLDIER] = 1;
  pay[Job.UNEMPLOYED] = 0.15;
  pay[Job.STUDENT] = 0.2;
  pay[Job.RETIRED] = 0.6;
  return pay;
})();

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
      if (sim.config.living.enabled) countsChanged(sim);
    } else if (!sim.config.living.enabled) {
      s.agg[0] += 1;
    } else continue; // the country is full: no statistical crowd in living mode

    p.remember(mother, Mem.CHILD_BORN, day, childUid);
    if (father >= 0) p.remember(father, Mem.CHILD_BORN, day, childUid);
    sim.stats.births++;
  }
  // Childbirth was dangerous.
  const risk = 0.012 * (healers > 0 ? 0.8 : 1) * (p.nutrition[mother] < 60 ? 1.6 : 1) * medicineFactor(s, 4) * sim.config.rules.mortality;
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
  const rules = sim.config.rules;
  let deaths = 0;
  for (let b = 0; b < COHORTS; b++) {
    const v = agg[b];
    if (v <= 0) continue;
    const age = b * COHORT_YEARS + 2.5;
    let hazard: number;
    if (b === 0) hazard = (0.2 + 0.045 * 4) / 5; // infants and toddlers share the band
    else hazard = baseMortality(age, rules.aging);
    hazard *= conditionRisk(s, nf, age, rules.famine) * rules.mortality * sandboxVitality(sim, age);
    if (s.epidemic) hazard += s.epidemic.infected * s.epidemic.lethality * (b === 0 || b >= 11 ? 1.6 : 1) * medicineFactor(s, age) * rules.mortality;
    if (nf < 0.25 && rules.famine) hazard += 0.6;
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
    // Natural fertility gives about six children per woman; planned families have fewer.
    const planned = Math.min(1, desiredChildren(s) / 6);
    const births = (women * 0.8 * fed * (s.housed < 0.6 ? 0.75 : 1) * 0.97 * planned * rules.fertility) / interval;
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
  agg[COHORTS - 1] *= 0.86 + 0.08 * s.econ.medicine;
}

/** Marks a person as worth remembering after death. */
export function makeNotable(sim: Simulation, i: number): void {
  sim.people.flags[i] |= PFlag.NOTABLE;
}
