import type { People } from './People';
import { PFlag } from './People';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech, eraOf } from './tech';
import { Building, Good, Job } from './types';
import { DAYS_PER_YEAR } from './Clock';

/**
 * Tools, weapons and armour.
 *
 * Every person the simulation follows carries the equipment of their trade: a farmer a hoe, a
 * woodcutter an axe, a miner a pick, a hunter a bow or a spear, a soldier weapons and armour. What
 * they are made of depends on what their town knows and can get — stone and wood, then copper,
 * bronze, iron, steel and modern alloys — and on its smiths and industry (metal needs a forge;
 * steel needs a steel mill or iron at hand; when tools are scarce people make do with old ones).
 * Better tools make people work better; better weapons and armour make a country's army stronger.
 */

export const Material = { NONE: 0, STONE: 1, COPPER: 2, BRONZE: 3, IRON: 4, STEEL: 5, MODERN: 6 } as const;
export const MATERIAL_NAMES = ['nada', 'pedra e madeira', 'cobre', 'bronze', 'ferro', 'aço', 'liga moderna'];
/** Colour of each material (the head of the tool, the blade, the armour plates). */
export const MATERIAL_COLORS: [number, number, number][] = [
  [140, 120, 100], [150, 138, 120], [206, 122, 62], [204, 160, 70], [150, 154, 162], [196, 202, 212], [86, 96, 112],
];

export const Weapon = { NONE: 0, SPEAR: 1, BOW: 2, SWORD: 3, AXE: 4, RIFLE: 5 } as const;
export const WEAPON_NAMES = ['Nenhuma', 'Lança', 'Arco', 'Espada', 'Machado de guerra', 'Fuzil'];
export const ARMOR_NAMES = ['Nenhuma', 'Couro', 'Escamas de bronze', 'Cota de malha', 'Armadura de placas', 'Colete balístico'];

/** Tool of each trade (for names): [noun, gender 'm'|'f']. */
const TOOL_OF: Partial<Record<number, [string, 'm' | 'f']>> = {
  [Job.FARMER]: ['Enxada', 'f'], [Job.WOODCUTTER]: ['Machado', 'm'], [Job.MINER]: ['Picareta', 'f'], [Job.BUILDER]: ['Martelo', 'm'],
  [Job.SMITH]: ['Martelo de forja', 'm'], [Job.ARTISAN]: ['Ferramentas de ofício', 'f'], [Job.FISHER]: ['Anzol e arpão', 'm'],
  [Job.HERDER]: ['Cajado e faca', 'm'], [Job.FORAGER]: ['Faca e cesto', 'f'], [Job.WORKER]: ['Ferramentas de fábrica', 'f'],
  [Job.HUNTER]: ['Faca de caça', 'f'],
};

/** Trades that work with their hands (and their tools). */
export function manualJob(job: number): boolean {
  return TOOL_OF[job] !== undefined;
}

/** The best material a town can arm and equip its people with. */
export function materialTier(sim: Simulation, s: Settlement, steelNearby = false): number {
  const k = s.tech;
  if (!k[Tech.STONE_TOOLS]) return Material.NONE;
  let tier: number = Material.STONE;
  if (k[Tech.COPPER] && (s.metalAccess[0] || s.goods[Good.COPPER] > 1)) tier = Material.COPPER;
  if (k[Tech.BRONZE] && ((s.metalAccess[0] && s.metalAccess[1]) || s.goods[Good.BRONZE] > 1)) tier = Material.BRONZE;
  if (k[Tech.IRON] && (s.metalAccess[2] || s.goods[Good.IRON] > 1)) tier = Material.IRON;
  if (k[Tech.STEEL] && (steelNearby || s.metalAccess[2])) tier = Material.STEEL;
  if (eraOf(k) >= 10 && k[Tech.INDUSTRY]) tier = Material.MODERN;
  // Metal has to be worked: a village without a forge makes do with stone, wood and bone.
  const smiths = s.buildings[Building.SMITHY] > 0 || s.urbanTiles > 0 || s.landmarks[Landmark.FACTORY] > 0;
  if (!smiths && tier > Material.STONE) tier = Material.STONE;
  void sim;
  return tier;
}

/** Equips one person for their trade with what the town can make. */
export function equipPerson(sim: Simulation, s: Settlement, i: number, tier: number, toolsShort: boolean): void {
  const p = sim.people;
  const o = i * 3;
  const job = p.job[i];
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  if (age < 12) {
    p.gear[o] = 0;
    p.gear[o + 1] = 0;
    p.gear[o + 2] = 0;
    return;
  }
  // Tools: the town's own, or an older set when tools run short.
  p.gear[o] = manualJob(job) ? Math.max(Material.STONE, tier - (toolsShort ? 1 : 0)) : 0;
  // Weapons and armour.
  let weapon: number = Weapon.NONE;
  let wtier = tier;
  let armor = 0;
  const firearms = s.tech[Tech.GUNPOWDER] === 1;
  if (job === Job.SOLDIER) {
    weapon = firearms ? Weapon.RIFLE : tier >= Material.BRONZE ? Weapon.SWORD : Weapon.SPEAR;
    if (weapon === Weapon.RIFLE) wtier = Math.max(tier, Material.STEEL);
    armor = tier >= Material.MODERN ? 5 : firearms ? (tier >= Material.STEEL ? 1 : 0) : tier >= Material.STEEL ? 4 : tier >= Material.IRON ? 3 : tier >= Material.BRONZE ? 2 : 1;
  } else if (job === Job.HUNTER) {
    weapon = s.tech[Tech.BOW] ? Weapon.BOW : Weapon.SPEAR;
  } else if (job === Job.POLICE) {
    weapon = firearms ? Weapon.RIFLE : Weapon.SPEAR;
    armor = tier >= Material.MODERN ? 5 : 1;
  } else if ((p.flags[i] & (PFlag.LEADER | PFlag.RULER)) !== 0 && tier >= Material.BRONZE && !firearms) {
    weapon = Weapon.SWORD;
  }
  p.gear[o + 1] = weapon === Weapon.NONE ? 0 : (weapon << 4) | (wtier & 15);
  p.gear[o + 2] = armor;
}

/** Work multiplier from a person's tools (manual trades only). */
export function gearFactor(p: People, i: number): number {
  const t = p.gear[i * 3];
  return t > 0 ? 0.92 + 0.045 * t : 1;
}

export function weaponOf(p: People, i: number): { kind: number; tier: number } {
  const v = p.gear[i * 3 + 1];
  return { kind: v >> 4, tier: v & 15 };
}

/** Readable description of a person's equipment. */
export function describeGear(p: People, i: number): { tool: string; weapon: string; armor: string } {
  const job = p.job[i];
  const t = p.gear[i * 3];
  const of = TOOL_OF[job];
  const mat = (k: number): string => MATERIAL_NAMES[k] ?? '';
  const tool = t > 0 && of ? `${of[0]} de ${mat(t)}` : '—';
  const w = weaponOf(p, i);
  const weapon = w.kind > 0 ? (w.kind === Weapon.RIFLE ? (w.tier >= Material.MODERN ? 'Fuzil automático' : 'Mosquete/fuzil') : `${WEAPON_NAMES[w.kind]} de ${mat(w.tier)}`) : '—';
  const a = p.gear[i * 3 + 2];
  return { tool, weapon, armor: a > 0 ? ARMOR_NAMES[a] : '—' };
}

/**
 * Monthly: a twelfth of the towns re-equip their people (each town once a year), and every
 * country's army gets the average quality of its weapons and armour.
 */
export function equipmentMonthly(sim: Simulation): void {
  const month = Math.floor(sim.day / 30) % 12;
  // Steel mills supply the whole country.
  const steel = new Set<number>();
  for (const s of sim.settlements) if (s && s.alive && s.landmarks[Landmark.STEEL_MILL] > 0) steel.add(s.polity);
  for (const s of sim.settlements) {
    if (!s || !s.alive || s.id % 12 !== month) continue;
    const tier = materialTier(sim, s, steel.has(s.polity));
    let workers = 0;
    for (const i of s.members) if (manualJob(sim.people.job[i])) workers++;
    const short = s.goods[Good.TOOLS] < workers * 0.6 && s.urbanTiles === 0;
    for (const i of s.members) equipPerson(sim, s, i, tier, short);
  }
  if (month !== 0) return;
  for (const pol of sim.polities) {
    if (!pol.alive) continue;
    const cap = sim.settlements[pol.capital];
    if (!cap) continue;
    // The army is equipped like the capital's soldiers.
    const tier = materialTier(sim, cap, steel.has(pol.id));
    const firearms = cap.tech[Tech.GUNPOWDER] === 1;
    pol.army.gear = firearms ? Math.max(tier, 5) + (cap.tech[Tech.MECHANIZATION] ? 1 : 0) : tier;
  }
}

/** Equips everybody at once (a world that starts in a later era). */
export function equipAll(sim: Simulation): void {
  const steel = new Set<number>();
  for (const s of sim.settlements) if (s && s.alive && s.landmarks[Landmark.STEEL_MILL] > 0) steel.add(s.polity);
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const tier = materialTier(sim, s, steel.has(s.polity));
    for (const i of s.members) equipPerson(sim, s, i, tier, false);
  }
  for (const pol of sim.polities) {
    const cap = sim.settlements[pol.capital];
    if (!pol.alive || !cap) continue;
    const tier = materialTier(sim, cap, steel.has(pol.id));
    pol.army.gear = cap.tech[Tech.GUNPOWDER] ? Math.max(tier, 5) + (cap.tech[Tech.MECHANIZATION] ? 1 : 0) : tier;
  }
}

/** Multiplier of an army's strength from the quality of its equipment. */
export function gearStrength(gear: number): number {
  return 0.8 + 0.06 * Math.min(7, gear);
}
