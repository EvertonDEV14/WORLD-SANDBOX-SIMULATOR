import { clamp, clamp01, mod } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import type { Polity, War } from './country';
import { captureTown, frontTargets, garrisonOf, inflictLosses, siegeRefugees, sideOf } from './diplomacy';
import { gearStrength } from './equipment';
import { chooseJob, setJob } from './life';
import { PFlag } from './People';
import { breakBridges } from './roads';
import type { Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { eraOf, militaryTech } from './tech';
import { Death, Job, Mem, Sex } from './types';

/**
 * Army groups: the armies of the countries at war, as units that exist on the map.
 *
 * When a war starts, each side raises groups from its soldiers (and, in the Living Population
 * mode, drafts real people of its towns). Groups march across the land to the front — around seas
 * and lakes until their era has ships to carry them — and meet the enemy: battles are fought day
 * by day, losses follow numbers, weapons and morale, and the weaker side retreats to regroup. A
 * town without an army to protect it is besieged and falls; threatened capitals are defended
 * first. When peace comes, the soldiers walk home and the drafted go back to their trades.
 *
 * The monthly reckoning of each war (territory, blood, exhaustion, peace) stays in diplomacy.ts,
 * fed by the losses recorded here.
 */

export const ArmyMode = { MARCH: 0, BATTLE: 1, SIEGE: 2, DEFEND: 3, RETREAT: 4, REST: 5, HOME: 6 } as const;
export const ARMY_MODE_NAMES = ['Marchando para o front', 'Em batalha', 'Cercando a cidade', 'Defendendo', 'Recuando', 'Reagrupando', 'Voltando para casa'];

export interface ArmyGroup {
  id: number;
  country: number;
  war: number;
  name: string;
  x: number;
  y: number;
  /** Where it is heading. */
  tx: number;
  ty: number;
  /** Settlement it attacks or defends (−1: none). */
  target: number;
  /** Town it was raised in and falls back to. */
  home: number;
  mode: number;
  /** Mode to resume after a battle. */
  intent: number;
  men: number;
  /** Soldiers when last at full strength (retreat thresholds). */
  full: number;
  morale: number;
  /** Strength of one soldier: weapons of the era and quality of the gear. */
  equip: number;
  /** Enemy group fought (−1). */
  foe: number;
  /** Days without progress on the march. */
  stuck: number;
  formed: number;
  /** Siege progress 0 … 1. */
  siege: number;
  kills: number;
  lost: number;
  /** Commander (uid, 0: none). */
  general: number;
  /** Crossing water on ships. */
  sea: boolean;
  /** Direction of march (radians), for drawing. */
  heading: number;
  battleDays: number;
  /** Losses of both sides in the current battle (for the news when it ends). */
  battleDead: number;
  /** Day until which the group does not seek or accept battle (after one, to disengage). */
  calm: number;
}

const LIVING_GROUP = 14;

function enemiesOf(war: War, country: number): number[] {
  const side = sideOf(war, country);
  return side > 0 ? war.defenders : side < 0 ? war.attackers : [];
}

function groupsOf(sim: Simulation, war: number, country: number): ArmyGroup[] {
  return sim.armies.filter((g) => g.war === war && g.country === country);
}

export function armyById(sim: Simulation, id: number): ArmyGroup | null {
  for (const g of sim.armies) if (g.id === id) return g;
  return null;
}

/** Tiles per day an army covers in its era (railways and trucks in the industrial age). */
function speedOf(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  const era = cap ? eraOf(cap.tech) : 0;
  if (era >= 10) return 4.5;
  if (era >= 9) return 3;
  if (era >= 7) return 1.8;
  if (era >= 4) return 1.4;
  return 1.1;
}

/** Whether the country's armies can cross the sea (ships of the Iron Age onward). */
function hasShips(sim: Simulation, p: Polity): boolean {
  const cap = sim.settlements[p.capital];
  return !!cap && eraOf(cap.tech) >= 5;
}

function equipOf(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  return (cap ? militaryTech(cap.tech) : 1) * gearStrength(p.army.gear ?? 0);
}

function armyName(sim: Simulation, p: Polity, n: number): string {
  const cap = sim.settlements[p.capital];
  const era = cap ? eraOf(cap.tech) : 0;
  const ord = `${n}º`;
  if (era <= 3) return `${ord} Bando de guerreiros de ${p.name}`;
  if (era <= 6) return `${ord} Legião de ${p.name}`;
  if (era <= 8) return `${ord} Hoste de ${p.name}`;
  return `${ord} Exército de ${p.name}`;
}

/** Soldiers of a country not yet in a group of this war. */
function available(sim: Simulation, war: War, p: Polity): number {
  let used = 0;
  for (const g of sim.armies) if (g.country === p.id) used += g.men;
  if (sim.config.living.enabled) return Math.max(0, Math.round(p.army.soldiers) - used);
  return Math.max(0, p.army.soldiers - used);
}

// ───────────────────────────── raising armies ─────────────────────────────

/** Own towns threatened by enemy groups (capital first). */
function threatened(sim: Simulation, war: War, p: Polity): Settlement | null {
  const enemies = enemiesOf(war, p.id);
  let best: Settlement | null = null;
  let bestScore = 0;
  for (const sid of p.settlements) {
    const s = sim.settlements[sid];
    if (!s || !s.alive || s.occupiedBy >= 0) continue;
    for (const g of sim.armies) {
      // Only armies on the offensive threaten (defenders across the border do not).
      if (g.war !== war.id || !enemies.includes(g.country)) continue;
      if (g.mode !== ArmyMode.MARCH && g.mode !== ArmyMode.SIEGE && g.mode !== ArmyMode.BATTLE) continue;
      const d = sim.world.dist(g.x, g.y, s.x, s.y);
      if (d > 22) continue;
      const score = (sid === p.capital ? 3 : 1) * (1 + Math.log10(s.population() + 10)) * (1 - d / 25) * (g.target === sid ? 2 : 1);
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
  }
  return best;
}

/** Smallest group worth keeping in the field. */
function minMen(sim: Simulation): number {
  return sim.config.living.enabled ? 3 : 40;
}

function newGroup(sim: Simulation, war: War, p: Polity, home: Settlement, men: number, mode: number, target: Settlement): ArmyGroup | null {
  if (men < minMen(sim)) return null;
  const g: ArmyGroup = {
    id: sim.nextArmyId++,
    country: p.id,
    war: war.id,
    name: armyName(sim, p, (p.armiesRaised ?? 0) + 1),
    x: home.x + (sim.rng.float() - 0.5) * 0.6,
    y: home.y + (sim.rng.float() - 0.5) * 0.6,
    tx: target.x,
    ty: target.y,
    target: target.id,
    home: home.id,
    mode,
    intent: mode,
    men,
    full: men,
    morale: 0.85,
    equip: equipOf(sim, p),
    foe: -1,
    stuck: 0,
    formed: sim.day,
    siege: 0,
    kills: 0,
    lost: 0,
    general: 0,
    sea: false,
    heading: Math.atan2(target.y - home.y, target.x - home.x),
    battleDays: 0,
    battleDead: 0,
    calm: 0,
  };
  sim.armies.push(g);
  if (sim.config.living.enabled) {
    g.men = draft(sim, g, home, men);
    g.full = g.men;
    if (g.men < minMen(sim)) {
      disband(sim, g);
      sim.armies.pop();
      return null;
    }
  }
  p.armiesRaised = (p.armiesRaised ?? 0) + 1;
  g.general = pickGeneral(sim, home, g);
  return g;
}

/** A commander: the most experienced soldier of the town (or of the group, in a living world). */
function pickGeneral(sim: Simulation, home: Settlement, g: ArmyGroup): number {
  const p = sim.people;
  let best = -1;
  let bestAge = -1;
  for (const i of home.members) {
    if (!p.alive[i]) continue;
    const soldier = p.job[i] === Job.SOLDIER || p.squad[i] === g.id + 1;
    if (!soldier) continue;
    const age = sim.day - p.birthDay[i];
    if (age > bestAge && age < 62 * DAYS_PER_YEAR) {
      bestAge = age;
      best = i;
    }
  }
  return best >= 0 ? p.uid[best] : 0;
}

/**
 * Living Population: the group is made of real people — the town's soldiers first, then drafted
 * adults (in the old eras, men) who leave their trades until the war ends.
 */
function draft(sim: Simulation, g: ArmyGroup, home: Settlement, want: number): number {
  const p = sim.people;
  const era = eraOf(home.tech);
  let n = 0;
  for (let pass = 0; pass < 2 && n < want; pass++) {
    for (const i of home.members) {
      if (n >= want) break;
      if (!p.alive[i] || p.squad[i] > 0 || p.travelTo[i] > 0) continue;
      if ((p.flags[i] & (PFlag.RULER | PFlag.LEADER)) !== 0) continue;
      const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
      if (pass === 0) {
        if (p.job[i] !== Job.SOLDIER) continue;
      } else {
        if (age < 18 || age > 45 || p.health[i] < 45) continue;
        if (era < 10 && p.sex[i] !== Sex.MALE) continue;
        if (p.job[i] === Job.DOCTOR || p.job[i] === Job.HEALER || p.job[i] === Job.STUDENT) continue;
        setJob(sim, home, i, Job.SOLDIER);
        p.flags[i] |= PFlag.DRAFTED;
      }
      p.squad[i] = g.id + 1;
      p.remember(i, Mem.WAR, sim.day, g.war);
      n++;
    }
  }
  return n;
}

/** Soldiers of a group in a living world (slots). */
function members(sim: Simulation, g: ArmyGroup): number[] {
  const p = sim.people;
  const out: number[] = [];
  const tag = g.id + 1;
  for (let i = 0; i < p.hi; i++) if (p.alive[i] && p.squad[i] === tag) out.push(i);
  return out;
}

/** The group is dissolved: its people go home and the drafted return to civilian life. */
function disband(sim: Simulation, g: ArmyGroup): void {
  if (!sim.config.living.enabled) return;
  const p = sim.people;
  for (const i of members(sim, g)) {
    p.squad[i] = 0;
    if ((p.flags[i] & PFlag.DRAFTED) !== 0) {
      p.flags[i] &= ~PFlag.DRAFTED;
      const s = sim.settlements[p.settlement[i]];
      if (s && s.alive) setJob(sim, s, i, chooseJob(sim, s, i));
    }
  }
}

/** Every ten days each side reviews its armies: defend what is threatened, attack the front. */
function planWar(sim: Simulation, war: War): void {
  const living = sim.config.living.enabled;
  for (const cid of [...war.attackers, ...war.defenders]) {
    const p = sim.polities[cid];
    if (!p || !p.alive) continue;
    const mine = groupsOf(sim, war.id, cid);
    const enemies = enemiesOf(war, cid);
    // ── defence of what is threatened (the capital above all) ──
    const danger = threatened(sim, war, p);
    // Defenders of towns no longer threatened rejoin the offensive.
    for (const g of mine) if (g.mode === ArmyMode.DEFEND && (!danger || g.target !== danger.id)) {
      g.mode = ArmyMode.REST;
      g.intent = ArmyMode.REST;
    }
    if (danger && !mine.some((g) => g.target === danger.id && (g.mode === ArmyMode.DEFEND || g.mode === ArmyMode.BATTLE))) {
      const free = mine.filter((g) => g.mode === ArmyMode.REST || g.mode === ArmyMode.DEFEND || g.mode === ArmyMode.MARCH).sort((a, b) => sim.world.dist(a.x, a.y, danger.x, danger.y) - sim.world.dist(b.x, b.y, danger.x, danger.y))[0];
      if (free && sim.world.dist(free.x, free.y, danger.x, danger.y) < 40) {
        free.target = danger.id;
        free.tx = danger.x;
        free.ty = danger.y;
        free.mode = ArmyMode.DEFEND;
        free.intent = ArmyMode.DEFEND;
      } else {
        const men = available(sim, war, p) * 0.6;
        newGroup(sim, war, p, danger, men, ArmyMode.DEFEND, danger);
      }
    }
    // ── attack: groups for the nearest enemy towns not yet targeted ──
    const soldiers = p.army.soldiers;
    const desired = living ? clamp(Math.floor(soldiers / LIVING_GROUP), 1, 3) : soldiers > 20000 ? 4 : soldiers > 4000 ? 3 : 2;
    const attacking = mine.filter((g) => g.mode !== ArmyMode.DEFEND && g.mode !== ArmyMode.HOME);
    if (attacking.length >= desired) {
      // Rested groups go back to the front.
      for (const g of attacking) if (g.mode === ArmyMode.REST && g.morale > 0.75 && g.men > g.full * 0.55) aim(sim, war, p, g, enemies);
      continue;
    }
    const free = available(sim, war, p);
    if (free < (living ? 4 : 60)) continue;
    const targets = targetsFor(sim, p, enemies, war).filter((t) => !mine.some((g) => g.target === t.id));
    const target = targets[0] ?? targetsFor(sim, p, enemies, war)[0];
    if (!target) continue;
    // Raised in the own town nearest to the target.
    let home: Settlement | null = null;
    let hd = Infinity;
    for (const sid of p.settlements) {
      const s = sim.settlements[sid];
      if (!s || !s.alive || s.occupiedBy >= 0) continue;
      const d = sim.world.dist(s.x, s.y, target.x, target.y);
      if (d < hd) {
        hd = d;
        home = s;
      }
    }
    if (!home) continue;
    const g = newGroup(sim, war, p, home, free / Math.max(1, desired - attacking.length), ArmyMode.MARCH, target);
    if (g && attacking.length === 0 && mine.length === 0) {
      const general = sim.nameOfUid(g.general);
      sim.events.news(sim.day, 'war', `${g.name} parte de ${home.name} rumo a ${target.name}${general ? `, sob o comando de ${general}` : ''}.`, home.x, home.y, 1, { country: p.id, settlement: home.id, headline: `Tropas de ${p.name} marcham para a fronteira`, category: 'guerra' });
    }
  }
}

/**
 * Enemy towns this country can attack: the land front first; with ships, across the sea too (the
 * enemy towns nearest to its own, for a landing).
 */
function targetsFor(sim: Simulation, p: Polity, enemies: number[], war: War): Settlement[] {
  const front = frontTargets(sim, p, enemies, war);
  if (front.length > 0 || !hasShips(sim, p)) return front;
  const ours: Settlement[] = [];
  for (const sid of p.settlements) {
    const s = sim.settlements[sid];
    if (s && s.alive && s.occupiedBy < 0) ours.push(s);
  }
  const out: { s: Settlement; d: number }[] = [];
  for (const e of enemies) {
    const pol = sim.polities[e];
    if (!pol) continue;
    for (const sid of pol.settlements) {
      const t = sim.settlements[sid];
      if (!t || !t.alive || t.occupiedBy >= 0) continue;
      let d = Infinity;
      for (const o of ours) d = Math.min(d, sim.world.dist(o.x, o.y, t.x, t.y));
      if (d < 420) out.push({ s: t, d });
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, 6).map((o) => o.s);
}

/** Points a group at the best enemy town for it (or home if there is none). */
function aim(sim: Simulation, war: War, p: Polity, g: ArmyGroup, enemies: number[]): void {
  const taken = new Set(sim.armies.filter((o) => o !== g && o.country === p.id).map((o) => o.target));
  const list = targetsFor(sim, p, enemies, war);
  let best: Settlement | null = null;
  let bd = Infinity;
  for (const t of list) {
    const d = sim.world.dist(g.x, g.y, t.x, t.y) + (taken.has(t.id) ? 25 : 0);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  if (!best) {
    goHome(sim, g, ArmyMode.REST);
    return;
  }
  g.target = best.id;
  g.tx = best.x;
  g.ty = best.y;
  g.mode = ArmyMode.MARCH;
  g.intent = ArmyMode.MARCH;
  g.siege = 0;
  g.stuck = 0;
}

/** Back to the nearest own town still free. */
function goHome(sim: Simulation, g: ArmyGroup, mode: number): void {
  const p = sim.polities[g.country];
  let best: Settlement | null = null;
  let bd = Infinity;
  if (p) {
    for (const sid of p.settlements) {
      const s = sim.settlements[sid];
      if (!s || !s.alive || s.occupiedBy >= 0) continue;
      const d = sim.world.dist(g.x, g.y, s.x, s.y);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
  }
  if (best) {
    g.home = best.id;
    g.tx = best.x;
    g.ty = best.y;
  }
  g.target = -1;
  g.mode = mode === ArmyMode.HOME ? ArmyMode.HOME : ArmyMode.RETREAT;
  g.intent = g.mode;
  g.foe = -1;
  g.siege = 0;
}

// ───────────────────────────── the march ─────────────────────────────

/** One day of marching toward (tx, ty): around water unless the army has ships. Returns true on arrival. */
function march(sim: Simulation, g: ArmyGroup, speedMul = 1): boolean {
  const p = sim.polities[g.country];
  if (!p) return false;
  const world = sim.world;
  let dx = g.tx - g.x;
  if (dx > world.w / 2) dx -= world.w;
  if (dx < -world.w / 2) dx += world.w;
  const dy = g.ty - g.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.6) return true;
  const ships = hasShips(sim, p);
  let step = Math.min(dist, speedOf(sim, p) * speedMul * (g.sea ? 0.8 : 1));
  // Mountains and forests slow the march.
  const here = world.idx(Math.floor(mod(g.x, world.w)), Math.floor(clamp(g.y, 0, world.h - 1)));
  if (!world.isWater(here)) {
    const h = world.elevation[here];
    if (h > 1800) step *= 0.55;
    else if (h > 900) step *= 0.8;
    if (world.forest(here) > 0.6) step *= 0.85;
  }
  const base = Math.atan2(dy, dx);
  // Try the straight line, then detours on both sides.
  for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    const a = base + off;
    const nx = mod(g.x + Math.cos(a) * step, world.w);
    const ny = clamp(g.y + Math.sin(a) * step, 1, world.h - 2);
    const ni = world.idx(Math.floor(nx), Math.floor(ny));
    const water = world.isWater(ni);
    if (water && !ships && off !== 0) continue;
    if (water && !ships) {
      // Short crossings (rivers, narrow straits) are waded or rafted; open water is not.
      const mid = world.idx(Math.floor(mod(g.x + Math.cos(a) * Math.min(step * 2.5, dist), world.w)), Math.floor(clamp(g.y + Math.sin(a) * Math.min(step * 2.5, dist), 1, world.h - 2)));
      if (world.isWater(mid)) continue;
    }
    g.x = nx;
    g.y = ny;
    g.sea = water;
    g.heading = a;
    if (off !== 0) g.stuck += 0.5;
    else g.stuck = Math.max(0, g.stuck - 1);
    return Math.hypot(dx, dy) - step < 0.6;
  }
  g.stuck += 1;
  return false;
}

// ───────────────────────────── combat ─────────────────────────────

function powerOf(sim: Simulation, g: ArmyGroup): number {
  let terrain = 1;
  // Defending at home: walls, knowledge of the ground.
  if (g.mode === ArmyMode.DEFEND || g.intent === ArmyMode.DEFEND) {
    const t = sim.settlements[g.target];
    if (t && sim.world.dist(g.x, g.y, t.x, t.y) < 4) terrain *= 1.25;
  }
  const i = sim.world.idx(Math.floor(mod(g.x, sim.world.w)), Math.floor(clamp(g.y, 0, sim.world.h - 1)));
  if (sim.world.elevation[i] > 1200) terrain *= 1.15;
  if (g.sea) terrain *= 0.6;
  const p = sim.polities[g.country];
  const tired = p ? 1 - 0.4 * p.army.exhaustion : 1;
  return g.men * g.equip * (0.35 + 0.65 * g.morale) * terrain * tired;
}

/** Losses of a day of battle for a group: soldiers fall (and, in a living world, real people die). */
function takeLosses(sim: Simulation, g: ArmyGroup, war: War, dead: number): number {
  const p = sim.polities[g.country];
  if (!p || dead <= 0) return 0;
  let n = dead;
  if (sim.config.living.enabled) {
    // Whole people: the fraction becomes a chance.
    n = Math.floor(dead) + (sim.rng.chance(dead - Math.floor(dead)) ? 1 : 0);
    if (n > 0) {
      const list = members(sim, g);
      for (let k = 0; k < n && list.length > 0; k++) {
        const j = sim.rng.int(list.length);
        const i = list[j];
        list[j] = list[list.length - 1];
        list.pop();
        sim.killPerson(i, Death.WAR);
      }
      n = Math.min(n, g.men);
    }
  }
  g.men = Math.max(0, g.men - n);
  g.lost += n;
  inflictLosses(sim, p, n, 0, null, war);
  if (sideOf(war, g.country) > 0) war.lossA = (war.lossA ?? 0) + n;
  else war.lossD = (war.lossD ?? 0) + n;
  return n;
}

/** A day of battle between two groups. */
function fight(sim: Simulation, a: ArmyGroup, b: ArmyGroup, war: War): void {
  const pa = powerOf(sim, a);
  const pb = powerOf(sim, b);
  const rng = sim.rng;
  // Each side's fire is spread over the other's soldiers (square law): the stronger bleeds less.
  const da = Math.min(a.men, (0.02 * pb) / Math.max(0.1, a.equip) * (0.7 + rng.float() * 0.6));
  const db = Math.min(b.men, (0.02 * pa) / Math.max(0.1, b.equip) * (0.7 + rng.float() * 0.6));
  const la = takeLosses(sim, a, war, da);
  const lb = takeLosses(sim, b, war, db);
  a.kills += lb;
  b.kills += la;
  a.battleDays++;
  b.battleDays++;
  a.battleDead += la + lb;
  b.battleDead += la + lb;
  // Morale: falls with losses, rises when the enemy falls faster.
  a.morale = clamp01(a.morale - (la / Math.max(1, a.full)) * 3 + (lb > la ? 0.01 : -0.025));
  b.morale = clamp01(b.morale - (lb / Math.max(1, b.full)) * 3 + (la > lb ? 0.01 : -0.025));
  war.battles += a.battleDays === 1 ? 1 : 0;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  if (a.battleDays % 3 === 1) {
    sim.addEffect('battle', mx, my, 3 + Math.log10(a.men + b.men + 10) * 1.5);
    if (a.battleDays === 1) breakBridges(sim, mx, my, 3, 0.1);
  }
}

/** Whether a group gives up the fight. */
function breaks(sim: Simulation, g: ArmyGroup, foe: ArmyGroup): boolean {
  if (g.men < 1) return true;
  if (g.morale < 0.3) return true;
  if (g.men < g.full * 0.4) return true;
  // Hopelessly outmatched: an orderly retreat before the slaughter.
  return powerOf(sim, g) < powerOf(sim, foe) * 0.35 && g.battleDays >= 2;
}

const newsDay = new WeakMap<Simulation, Map<string, number>>();

function endBattle(sim: Simulation, winner: ArmyGroup, loser: ArmyGroup, war: War, routed: boolean): void {
  const place = nearestTown(sim, (winner.x + loser.x) / 2, (winner.y + loser.y) / 2);
  const dead = Math.round(winner.battleDead);
  const pw = sim.polities[winner.country];
  const pl = sim.polities[loser.country];
  // One story per place and war in a few weeks (skirmishes in between are not news).
  let seen = newsDay.get(sim);
  if (!seen) newsDay.set(sim, (seen = new Map()));
  const key = `${war.id}:${place?.id ?? -1}`;
  const fresh = sim.day - (seen.get(key) ?? -999) > 20;
  if (fresh && dead >= (sim.config.living.enabled ? 3 : 50) && pw && pl) {
    seen.set(key, sim.day);
    const name = place ? `Batalha de ${place.name}` : 'Batalha na fronteira';
    sim.events.news(sim.day, 'war', `${name}: ${winner.name} vence ${loser.name} após ${winner.battleDays} ${winner.battleDays === 1 ? 'dia' : 'dias'} de combate; ${dead.toLocaleString('pt-BR')} mortos. ${routed ? `As tropas de ${pl.name} foram destroçadas.` : `As tropas de ${pl.name} recuam.`}`, (winner.x + loser.x) / 2, (winner.y + loser.y) / 2, dead > 5000 ? 2 : 1, {
      country: winner.country,
      settlement: place?.id,
      headline: `${name}: vitória de ${pw.name}`,
      category: 'guerra',
    });
  }
  for (const g of [winner, loser]) {
    g.battleDays = 0;
    g.battleDead = 0;
    g.foe = -1;
  }
  winner.morale = clamp01(winner.morale + 0.12);
  winner.mode = winner.intent === ArmyMode.BATTLE ? ArmyMode.MARCH : winner.intent;
  // Both disengage: the beaten side gets away, the victor regroups before going on.
  winner.calm = sim.day + 3;
  loser.calm = sim.day + 8;
  if (loser.men >= 1) goHome(sim, loser, ArmyMode.RETREAT);
}

function nearestTown(sim: Simulation, x: number, y: number): Settlement | null {
  let best: Settlement | null = null;
  let bd = 30;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const d = sim.world.dist(s.x, s.y, x, y);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** A day of siege of an undefended enemy town; it falls when the progress reaches 1. */
function besiege(sim: Simulation, g: ArmyGroup, war: War): void {
  const t = sim.settlements[g.target];
  const p = sim.polities[g.country];
  if (!t || !t.alive || !p) return;
  const holderId = t.occupiedBy >= 0 ? t.occupiedBy : t.polity;
  const holder = sim.polities[holderId];
  if (!holder || !enemiesOf(war, g.country).includes(holderId)) {
    aim(sim, war, p, g, enemiesOf(war, g.country));
    return;
  }
  const gar = garrisonOf(sim, t);
  const ratio = powerOf(sim, g) / Math.max(1, gar.power);
  const rng = sim.rng;
  // Big cities hold out for weeks or months; villages fall in days.
  const size = 1 + Math.log10(Math.max(1, t.population() / 1000));
  g.siege += (clamp(0.016 * Math.pow(ratio, 0.6), 0.003, 0.08) / size) * (0.7 + rng.float() * 0.6);
  // The walls take their toll on the attacker; the garrison and townsfolk suffer too.
  const own = takeLosses(sim, g, war, Math.min(g.men, gar.men * 0.006 * (0.7 + rng.float() * 0.6)));
  const theirs = Math.min(gar.men, g.men * 0.004 * g.equip / Math.max(0.5, g.equip));
  const civilians = sim.config.living.enabled ? 0 : t.population() * 0.0004 * Math.min(3, ratio);
  inflictLosses(sim, holder, theirs, civilians, sim.config.living.enabled ? null : t, war);
  if (sideOf(war, holderId) > 0) war.lossA = (war.lossA ?? 0) + theirs + civilians;
  else war.lossD = (war.lossD ?? 0) + theirs + civilians;
  g.kills += theirs;
  g.battleDead += own + theirs + civilians;
  t.damage = clamp01(t.damage + 0.004 + 0.004 * Math.min(2, ratio));
  if (g.battleDays++ % 3 === 0) sim.addEffect('battle', t.x, t.y, 3 + Math.log10(g.men + gar.men + 10) * 1.5);
  if (g.battleDays === 1) {
    war.battles++;
    breakBridges(sim, t.x, t.y, 5, 0.12);
    siegeRefugees(sim, t, 0.03);
  }
  // In a living world the townsfolk at the walls may die.
  if (sim.config.living.enabled && rng.chance(0.25)) {
    const m = t.members;
    if (m.length > 0) {
      const i = m[rng.int(m.length)];
      const age = (sim.day - sim.people.birthDay[i]) / DAYS_PER_YEAR;
      if (sim.people.job[i] === Job.SOLDIER || (age > 16 && rng.chance(0.15))) sim.killPerson(i, Death.WAR);
    }
  }
  if (g.siege >= 1) {
    captureTown(sim, war, p, t, g.battleDead);
    g.siege = 0;
    g.battleDays = 0;
    g.battleDead = 0;
    g.morale = clamp01(g.morale + 0.15);
    // A few days in the taken town, then on to the next.
    g.mode = ArmyMode.REST;
    g.intent = ArmyMode.REST;
    g.home = t.id;
  }
}

/** `b` joins `a` (its soldiers, and in a living world its people). */
function merge(sim: Simulation, a: ArmyGroup, b: ArmyGroup): void {
  if (sim.config.living.enabled) {
    const p = sim.people;
    for (const i of members(sim, b)) p.squad[i] = a.id + 1;
  }
  a.morale = (a.morale * a.men + b.morale * b.men) / Math.max(1, a.men + b.men);
  a.men += b.men;
  a.full = Math.max(a.full, a.men);
  b.men = 0;
}

// ───────────────────────────── the day ─────────────────────────────

export function armiesDaily(sim: Simulation): void {
  if (sim.armies.length === 0 && !sim.wars.some((w) => w.status === 'ativa')) return;
  const day = sim.day;
  for (const war of sim.wars) {
    if (war.status !== 'ativa') continue;
    if ((day + war.id * 3) % 10 === 0) planWar(sim, war);
  }
  const wars = new Map<number, War>();
  for (const w of sim.wars) wars.set(w.id, w);
  // ── engagements: enemy groups that meet fight ──
  const list = sim.armies;
  for (let a = 0; a < list.length; a++) {
    const g = list[a];
    if (g.mode === ArmyMode.BATTLE || g.mode === ArmyMode.HOME || g.calm > day) continue;
    const war = wars.get(g.war);
    if (!war || war.status !== 'ativa') continue;
    const enemies = enemiesOf(war, g.country);
    for (let b = 0; b < list.length; b++) {
      const o = list[b];
      if (o === g || o.war !== g.war || o.mode === ArmyMode.HOME || o.calm > day || !enemies.includes(o.country)) continue;
      // Retreating troops can still be caught, but only up close.
      const reach = g.mode === ArmyMode.RETREAT || o.mode === ArmyMode.RETREAT ? 0.8 : 1.6;
      if (sim.world.dist(g.x, g.y, o.x, o.y) > reach) continue;
      if (o.mode !== ArmyMode.BATTLE) {
        o.intent = o.mode;
        o.battleDays = 0;
        o.battleDead = 0;
      }
      g.intent = g.mode;
      g.battleDays = 0;
      g.battleDead = 0;
      g.mode = ArmyMode.BATTLE;
      o.mode = ArmyMode.BATTLE;
      g.foe = o.id;
      o.foe = g.id;
      break;
    }
  }
  // ── each group's day ──
  for (const g of list) {
    const war = wars.get(g.war);
    const p = sim.polities[g.country];
    if (!p || !p.alive) {
      g.men = 0;
      continue;
    }
    if (!war || war.status !== 'ativa') {
      if (g.mode !== ArmyMode.HOME) goHome(sim, g, ArmyMode.HOME);
    }
    // Living soldiers who died elsewhere (old age, accidents) leave the group.
    if (sim.config.living.enabled && day % 5 === g.id % 5) g.men = members(sim, g).length;
    switch (g.mode) {
      case ArmyMode.BATTLE: {
        const foe = armyById(sim, g.foe);
        if (!war || !foe || foe.mode !== ArmyMode.BATTLE || foe.foe !== g.id || foe.men < 1) {
          g.foe = -1;
          g.battleDays = 0;
          g.battleDead = 0;
          g.mode = g.intent === ArmyMode.BATTLE ? ArmyMode.MARCH : g.intent;
          break;
        }
        // One resolution per pair (by the lower id).
        if (g.id < foe.id) {
          fight(sim, g, foe, war);
          const gb = breaks(sim, g, foe);
          const fb = breaks(sim, foe, g);
          if (gb && !fb) endBattle(sim, foe, g, war, g.men < 1);
          else if (fb && !gb) endBattle(sim, g, foe, war, foe.men < 1);
          else if (gb && fb) {
            endBattle(sim, powerOf(sim, g) >= powerOf(sim, foe) ? g : foe, powerOf(sim, g) >= powerOf(sim, foe) ? foe : g, war, false);
          }
        }
        break;
      }
      case ArmyMode.MARCH: {
        const t = sim.settlements[g.target];
        if (!war || !t || !t.alive) {
          if (war) aim(sim, war, p, g, enemiesOf(war, g.country));
          break;
        }
        const holderId = t.occupiedBy >= 0 ? t.occupiedBy : t.polity;
        if (!enemiesOf(war, g.country).includes(holderId)) {
          aim(sim, war, p, g, enemiesOf(war, g.country));
          break;
        }
        g.tx = t.x;
        g.ty = t.y;
        if (march(sim, g)) {
          g.mode = ArmyMode.SIEGE;
          g.intent = ArmyMode.SIEGE;
          g.battleDays = 0;
          g.battleDead = 0;
        } else if (g.stuck > 8) {
          // No way there (open sea without ships): another target, or home.
          const enemies = enemiesOf(war, g.country);
          const others = targetsFor(sim, p, enemies, war).filter((o) => o.id !== t.id);
          if (others.length > 0 && g.stuck < 20) {
            const o = others[sim.rng.int(Math.min(3, others.length))];
            g.target = o.id;
            g.tx = o.x;
            g.ty = o.y;
            g.stuck += 4;
          } else goHome(sim, g, ArmyMode.RETREAT);
        }
        break;
      }
      case ArmyMode.SIEGE:
        if (war) besiege(sim, g, war);
        break;
      case ArmyMode.DEFEND: {
        const t = sim.settlements[g.target];
        if (!t || !t.alive || t.occupiedBy >= 0) {
          goHome(sim, g, ArmyMode.RETREAT);
          break;
        }
        // Intercept an enemy coming near; otherwise hold the town.
        let near: ArmyGroup | null = null;
        let nd = 6;
        if (war) {
          const enemies = enemiesOf(war, g.country);
          for (const o of list) {
            // Intercept invaders on land, not fleeing troops or ships at sea.
            if (o.war !== g.war || !enemies.includes(o.country) || o.mode === ArmyMode.HOME || o.mode === ArmyMode.RETREAT || o.sea) continue;
            const d = sim.world.dist(o.x, o.y, t.x, t.y);
            if (d < nd) {
              nd = d;
              near = o;
            }
          }
        }
        if (near) {
          g.tx = near.x;
          g.ty = near.y;
          march(sim, g);
        } else {
          g.tx = t.x + 0.8;
          g.ty = t.y + 0.4;
          march(sim, g, 0.6);
          g.morale = clamp01(g.morale + 0.01);
        }
        break;
      }
      case ArmyMode.RETREAT:
      case ArmyMode.HOME: {
        const home = sim.settlements[g.home];
        if (!home || !home.alive || (home.occupiedBy >= 0 && home.occupiedBy !== g.country)) goHome(sim, g, g.mode);
        if (march(sim, g, 1.1) || g.stuck > 30) {
          if (g.mode === ArmyMode.HOME || !war || war.status !== 'ativa') g.men = 0; // demobilised
          else {
            g.mode = ArmyMode.REST;
            g.intent = ArmyMode.REST;
          }
        }
        break;
      }
      case ArmyMode.REST: {
        g.morale = clamp01(g.morale + 0.025);
        // Remnants join another group of the country resting nearby, or go back to the barracks.
        if (g.men < g.full * 0.5 || g.men < minMen(sim) * 2) {
          const other = list.find((o) => o !== g && o.country === g.country && o.war === g.war && o.men >= 1 && (o.mode === ArmyMode.REST || o.mode === ArmyMode.DEFEND) && sim.world.dist(o.x, o.y, g.x, g.y) < 3);
          if (other) {
            merge(sim, other, g);
            break;
          }
          if (g.men < minMen(sim)) {
            g.men = 0;
            break;
          }
        }
        // Reinforcements from the soldiers not yet in a group.
        if (war && g.men < g.full) {
          const free = available(sim, war, p);
          if (free > 0) {
            const home = sim.settlements[g.home];
            const add = Math.min(free, g.full - g.men) * 0.2;
            if (sim.config.living.enabled) {
              if (home && day % 5 === g.id % 5) g.men += draft(sim, g, home, Math.ceil(add));
            } else g.men += add;
          }
        }
        if (war && g.morale > 0.75 && g.men > g.full * 0.55 && (day + g.id) % 5 === 0) aim(sim, war, p, g, enemiesOf(war, g.country));
        break;
      }
    }
  }
  // ── groups that are no more ──
  if (list.some((g) => g.men < 1)) {
    sim.armies = list.filter((g) => {
      if (g.men >= 1) return true;
      disband(sim, g);
      return false;
    });
  }
}

// ───────────────────────────── for the map and the interface ─────────────────────────────

/** Position of a group (for soldiers following it, the renderer and the selection tool). */
export function armyPosition(sim: Simulation, id: number): [number, number] | null {
  const g = armyById(sim, id);
  return g ? [g.x, g.y] : null;
}

/** Soldiers of each group in a living world (slots), cached for the day. */
const memberCache = new WeakMap<Simulation, { day: number; n: number; map: Map<number, number[]> }>();
export function armyMembers(sim: Simulation): Map<number, number[]> {
  let c = memberCache.get(sim);
  if (!c || c.day !== sim.day || c.n !== sim.armies.length) {
    const map = new Map<number, number[]>();
    if (sim.config.living.enabled && sim.armies.length > 0) {
      const p = sim.people;
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || p.squad[i] === 0) continue;
        const id = p.squad[i] - 1;
        let l = map.get(id);
        if (!l) map.set(id, (l = []));
        l.push(i);
      }
    }
    memberCache.set(sim, (c = { day: sim.day, n: sim.armies.length, map }));
  }
  return c.map;
}

export interface WarArrow {
  war: number;
  attacker: number;
  defender: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Who attacks whom: one arrow per pair of enemies (capital to capital, bent toward the fronts). */
export function warArrows(sim: Simulation): WarArrow[] {
  const out: WarArrow[] = [];
  for (const w of sim.wars) {
    if (w.status !== 'ativa') continue;
    for (const a of w.attackers) {
      const pa = sim.polities[a];
      const ca = pa ? sim.settlements[pa.capital] : null;
      if (!pa || !pa.alive || !ca) continue;
      for (const d of w.defenders) {
        const pd = sim.polities[d];
        const cd = pd ? sim.settlements[pd.capital] : null;
        if (!pd || !pd.alive || !cd) continue;
        // Aim at the front: the defender's town an attacking group is heading for, if any.
        let tx = cd.x;
        let ty = cd.y;
        for (const g of sim.armies) {
          if (g.war !== w.id || g.country !== a) continue;
          const t = sim.settlements[g.target];
          if (t && (t.polity === d || t.occupiedBy === d)) {
            tx = t.x;
            ty = t.y;
            break;
          }
        }
        out.push({ war: w.id, attacker: a, defender: d, x0: ca.x, y0: ca.y, x1: tx, y1: ty });
      }
    }
  }
  return out;
}

/** Countries at war (for the crossed swords on their banners). */
export function atWar(sim: Simulation, country: number): boolean {
  for (const w of sim.wars) if (w.status === 'ativa' && (w.attackers.includes(country) || w.defenders.includes(country))) return true;
  return false;
}

export { DAYS_PER_YEAR };
