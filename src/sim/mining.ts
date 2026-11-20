import { mod } from '../core/math';
import { DEPOSITS, Deposit } from '../world/resources';
import { TileFlag } from '../world/World';
import { polityDisplayName } from './country';
import { Landmark, type Mine, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech } from './tech';
import { Building } from './types';

/**
 * Mining.
 *
 * Minerals lie in small, scattered deposits on the ground (a few tiles each, see
 * world/gen/deposits.ts). A town that knows how to work a mineral opens a handful of extraction
 * points — pits, shafts, oil wells — on real deposit tiles of its land, organised by a single
 * mining centre. Every mine has a capacity and wears its deposit down: when the ore runs out the
 * mine closes, the tile is bare, and the town looks for another deposit. What comes out goes to the
 * town's stores (copper, tin, iron, gold, silver, salt feed smiths and industry) and, for a state,
 * into the national accounts.
 */

/** Technology needed before a mineral is worth extracting. */
export function depositTech(dep: number): number {
  switch (dep) {
    case Deposit.OIL:
    case Deposit.GAS:
      return Tech.COMBUSTION;
    case Deposit.URANIUM:
      return Tech.NUCLEAR;
    case Deposit.BAUXITE:
      return Tech.ELECTRICITY;
    case Deposit.COAL:
      return Tech.STEAM;
    case Deposit.LITHIUM:
      return Tech.COMPUTERS;
    case Deposit.NICKEL:
      return Tech.STEEL;
    case Deposit.IRON:
      return Tech.IRON;
    case Deposit.TIN:
      return Tech.BRONZE;
    case Deposit.COPPER:
    case Deposit.GOLD:
    case Deposit.SILVER:
      return Tech.COPPER;
    case Deposit.DIAMOND:
    case Deposit.GEMS:
      return Tech.COPPER;
    default:
      return Tech.STONE_TOOLS;
  }
}

/** Whether a town has its mining centre (a building in a village, a landmark in a city). */
export function hasMiningCenter(s: Settlement): boolean {
  return s.buildings[Building.MINE_CENTER] > 0 || s.landmarks[Landmark.MINING_CENTER] > 0;
}

/** How many extraction points a town can run: more with more miners, a mining centre and machines. */
export function mineSlots(s: Settlement, miners: number): number {
  if (miners < 0.5) return 0;
  let slots = Math.ceil(miners / 25);
  const cap = (hasMiningCenter(s) ? 5 : 2) + (s.tech[Tech.MECHANIZATION] ? 3 : s.tech[Tech.STEAM] ? 1 : 0);
  if (slots > cap) slots = cap;
  return Math.max(1, slots);
}

/** Richness (0..255) a mine takes out of its deposit each month: faster with steam and machines. */
function wearPerMonth(s: Settlement): number {
  return 0.07 + (s.tech[Tech.STEAM] ? 0.08 : 0) + (s.tech[Tech.MECHANIZATION] ? 0.18 : 0);
}

/**
 * Monthly: keeps the town's mines open on its best deposits, closes exhausted ones and wears the
 * deposits down. `miners` is the town's mining labour (people).
 */
export function manageMines(sim: Simulation, s: Settlement, miners: number): void {
  const world = sim.world;
  const mines = s.mines;
  // Close mines on deposits that are gone (exhausted, removed by a god, or land lost).
  for (let k = mines.length - 1; k >= 0; k--) {
    const m = mines[k];
    if (world.deposit[m.t * 2] !== m.dep || world.deposit[m.t * 2 + 1] === 0 || world.owner[m.t] !== s.id) {
      closeMine(sim, s, k, world.deposit[m.t * 2 + 1] === 0 ? 'esgotada' : '');
    }
  }
  const slots = mineSlots(s, miners);
  while (mines.length > slots) closeMine(sim, s, mines.length - 1, '');
  if (mines.length < slots && s.catchment) openMines(sim, s, slots - mines.length);
  // Extraction wears the deposits.
  const wear = wearPerMonth(s) * (hasMiningCenter(s) ? 1.2 : 1);
  for (let k = mines.length - 1; k >= 0; k--) {
    const m = mines[k];
    m.wear += wear;
    if (m.wear >= 1) {
      const take = Math.floor(m.wear);
      m.wear -= take;
      const left = Math.max(0, world.deposit[m.t * 2 + 1] - take);
      world.deposit[m.t * 2 + 1] = left;
      if (left === 0) {
        world.deposit[m.t * 2] = 0;
        world.tileFlags[m.t] &= ~(TileFlag.MINE | TileFlag.DISCOVERED);
        const x = m.t % world.w;
        const y = Math.floor(m.t / world.w);
        world.markDirty('deposit', x, y, x, y);
        closeMine(sim, s, k, 'esgotada');
      }
    }
  }
}

/** Opens up to `n` new mines on the richest workable deposits of the town's land, nearest first. */
function openMines(sim: Simulation, s: Settlement, n: number): void {
  const world = sim.world;
  const r = Math.ceil(Math.min(Math.max(s.radius, s.reach), 24));
  const cx = Math.round(s.x);
  const cy = Math.round(s.y);
  const taken = new Set(s.mines.map((m) => m.t));
  const cands: { t: number; dep: number; score: number }[] = [];
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 1 || y >= world.h - 1) continue;
    for (let dx = -r; dx <= r; dx++) {
      const t = y * world.w + mod(cx + dx, world.w);
      const dep = world.deposit[t * 2];
      if (dep === 0 || taken.has(t) || world.owner[t] !== s.id) continue;
      if (!s.tech[depositTech(dep)]) continue;
      if (world.urban[t * 4] !== 0 && dep !== Deposit.OIL && dep !== Deposit.GAS) continue;
      // Offshore oil and gas need modern platforms.
      if (world.elevation[t] < 0 && !s.tech[Tech.MECHANIZATION]) continue;
      const rich = world.deposit[t * 2 + 1];
      const d = Math.hypot(dx, dy);
      // Valuable, rich and close deposits first; a variety of minerals before a second mine of the same.
      const same = s.mines.filter((m) => m.dep === dep).length;
      cands.push({ t, dep, score: (rich / 255) * VALUE_RANK[dep] / (1 + d * 0.15) / (1 + same * 0.6) });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const p = sim.polities[s.polity];
  for (const c of cands) {
    if (n <= 0) break;
    if (s.mines.some((m) => m.t === c.t)) continue;
    s.mines.push({ t: c.t, dep: c.dep, wear: 0, since: sim.day });
    world.tileFlags[c.t] |= TileFlag.DISCOVERED | TileFlag.MINE;
    const x = c.t % world.w;
    const y = Math.floor(c.t / world.w);
    world.markDirty('deposit', x, y, x, y);
    n--;
    // A mineral new to the people is a discovery.
    if (p && (p.knownDeposits & (1 << c.dep)) === 0) {
      p.knownDeposits |= 1 << c.dep;
      const def = DEPOSITS[c.dep];
      s.note(sim.day, `Abriu sua primeira mina de ${def.name.toLowerCase()}.`);
      if (STRATEGIC.has(c.dep) && p.stage >= 3) {
        sim.events.news(sim.day, 'discovery', `Descoberta de ${def.name.toLowerCase()} em ${s.name} anima a economia de ${polityDisplayName(p)}.`, x + 0.5, y + 0.5, c.dep === Deposit.OIL || c.dep === Deposit.GOLD || c.dep === Deposit.URANIUM ? 2 : 1, {
          country: p.id,
          settlement: s.id,
          headline: `${p.name} descobre ${def.name.toLowerCase()}`,
        });
      } else sim.events.add(sim.day, 'tech', `${s.name} abre uma mina de ${def.name.toLowerCase()}.`, x + 0.5, y + 0.5, 0, s.id);
    }
  }
}

function closeMine(sim: Simulation, s: Settlement, k: number, why: string): void {
  const m = s.mines[k];
  const world = sim.world;
  world.tileFlags[m.t] &= ~TileFlag.MINE;
  s.mines.splice(k, 1);
  if (why === 'esgotada') {
    const def = DEPOSITS[m.dep];
    s.note(sim.day, `A mina de ${def.name.toLowerCase()} se esgotou e foi fechada.`);
    const years = (sim.day - m.since) / 365;
    if (years > 20 && s.population() > 2000) sim.events.add(sim.day, 'tech', `A mina de ${def.name.toLowerCase()} de ${s.name} se esgota após ${Math.round(years)} anos de exploração.`, (m.t % world.w) + 0.5, Math.floor(m.t / world.w) + 0.5, 1, s.id);
  }
}

/** Removes every mine of a town (abandoned, erased, destroyed). */
export function closeAllMines(sim: Simulation, s: Settlement): void {
  for (let k = s.mines.length - 1; k >= 0; k--) closeMine(sim, s, k, '');
}

/** Ore a town's mines yield this month, per mineral (in richness units of the deposit worked). */
export function mineYield(s: Settlement, dep: number, world: Simulation['world']): number {
  let y = 0;
  for (const m of s.mines) if (m.dep === dep) y += 0.4 + world.deposit[m.t * 2 + 1] / 255;
  return y;
}

/** Minerals whose discovery is national news. */
const STRATEGIC = new Set<number>([Deposit.OIL, Deposit.GAS, Deposit.GOLD, Deposit.COAL, Deposit.URANIUM, Deposit.LITHIUM, Deposit.DIAMOND, Deposit.IRON, Deposit.BAUXITE]);

/** How eagerly each mineral is mined, all else equal (rough relative value). */
const VALUE_RANK: Record<number, number> = {
  [Deposit.IRON]: 3, [Deposit.COPPER]: 3.2, [Deposit.TIN]: 2.6, [Deposit.GOLD]: 4, [Deposit.SILVER]: 3, [Deposit.COAL]: 3.2,
  [Deposit.OIL]: 5, [Deposit.GAS]: 4, [Deposit.BAUXITE]: 2.5, [Deposit.URANIUM]: 3.5, [Deposit.LITHIUM]: 3.5, [Deposit.NICKEL]: 2.5,
  [Deposit.DIAMOND]: 4, [Deposit.GEMS]: 2.6, [Deposit.LIMESTONE]: 0.8, [Deposit.SALT]: 1.6, [Deposit.CLAY]: 0.6,
};

/** Kinds of mineral a god can scatter on a terrain, with weights. */
export function mineralsForTerrain(world: Simulation['world'], i: number): [number, number][] {
  const e = world.elevation[i];
  const t = world.tempMean(i);
  const p = world.precip(i);
  const river = world.hasRiver(i);
  const out: [number, number][] = [];
  if (e < 0) {
    out.push([Deposit.OIL, 1], [Deposit.GAS, 0.8]);
    return out;
  }
  const high = Math.min(1, Math.max(0, (e - 300) / 1200));
  const low = 1 - high;
  out.push([Deposit.IRON, 0.6 + high], [Deposit.COPPER, 0.3 + high], [Deposit.TIN, 0.15 + 0.5 * high], [Deposit.SILVER, 0.1 + 0.5 * high], [Deposit.GOLD, 0.08 + 0.35 * high + (river ? 0.4 : 0)]);
  out.push([Deposit.GEMS, 0.05 + 0.25 * high], [Deposit.DIAMOND, 0.06], [Deposit.URANIUM, 0.08], [Deposit.NICKEL, 0.12]);
  out.push([Deposit.COAL, 0.2 + 0.8 * low * Math.min(1, p / 900)], [Deposit.LIMESTONE, 0.2 + 0.5 * low], [Deposit.CLAY, (river ? 0.8 : 0.1) + 0.3 * low]);
  out.push([Deposit.OIL, 0.25 * low * (p < 500 ? 2 : 1)], [Deposit.GAS, 0.18 * low]);
  if (p < 450) out.push([Deposit.SALT, 1], [Deposit.LITHIUM, 0.25]);
  else out.push([Deposit.SALT, 0.1]);
  if (t > 19 && p > 1100) out.push([Deposit.BAUXITE, 0.9]);
  return out;
}

export type { Mine };
