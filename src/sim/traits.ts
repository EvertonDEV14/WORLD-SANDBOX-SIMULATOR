import { clamp } from '../core/math';
import type { People } from './People';
import type { Simulation } from './Simulation';
import { TRAIT_COUNT, Trait } from './types';

/**
 * Characteristics (traits) of a person, as in a god game's trait editor — and every one of them
 * changes how the simulation treats that person:
 *
 *  • body traits act directly on work, health, death, fertility, cold and looks;
 *  • mind traits set the person's temperament (the personality axes that drive choices of job,
 *    marriage, leadership, migration, research, policy and war) and have their own extra effects.
 *
 * People are born with traits that follow their temperament and their parents; the player can add
 * or remove any of them.
 */

export const T = {
  // ── body ──
  STRONG: 0,
  WEAK: 1,
  HEALTHY: 2,
  FRAGILE: 3,
  LONG_LIVED: 4,
  IMMUNE: 5,
  FERTILE: 6,
  STERILE: 7,
  FAST: 8,
  ATTRACTIVE: 9,
  TALL: 10,
  HARDY: 11,
  // ── mind ──
  CLEVER: 12,
  DIM: 13,
  HARDWORKING: 14,
  LAZY: 15,
  BRAVE: 16,
  COWARD: 17,
  AGGRESSIVE: 18,
  PEACEFUL: 19,
  AMBITIOUS: 20,
  KIND: 21,
  CRUEL: 22,
  CHARISMATIC: 23,
  LEADER: 24,
  WISE: 25,
  GREEDY: 26,
  GENEROUS: 27,
  MAD: 28,
  DEVOUT: 29,
  CURIOUS: 30,
  SHY: 31,
} as const;
export const TRAIT_DEF_COUNT = 32;

export interface TraitDef {
  id: number;
  name: string;
  body: boolean;
  /** What it does, shown in the trait editor. */
  effect: string;
  /** Traits that cannot coexist with this one. */
  opposite: number;
  /** Personality axis it sets, and to which value. */
  axis?: [number, number];
  /** Icon colours (main, accent) for the pixel icon. */
  color: [string, string];
}

const d = (id: number, name: string, body: boolean, opposite: number, effect: string, color: [string, string], axis?: [number, number]): TraitDef => ({ id, name, body, opposite, effect, color, axis });

export const TRAITS: TraitDef[] = [
  d(T.STRONG, 'Forte', true, T.WEAK, 'Produz 25% mais em qualquer trabalho; luta melhor.', ['#b8744a', '#ffd9b0']),
  d(T.WEAK, 'Fraco', true, T.STRONG, 'Produz 25% menos.', ['#8a7a6a', '#cfc2b0']),
  d(T.HEALTHY, 'Saudável', true, T.FRAGILE, 'Adoece menos: risco de morte 30% menor, saúde mais alta.', ['#4fbf5a', '#d8ffd0']),
  d(T.FRAGILE, 'Frágil', true, T.HEALTHY, 'Risco de morte 50% maior.', ['#8f8fa8', '#e0e0f0']),
  d(T.LONG_LIVED, 'Longevo', true, -1, 'Envelhece devagar: risco de morrer de velhice 60% menor.', ['#d9c27a', '#fff2c0']),
  d(T.IMMUNE, 'Imune', true, -1, 'Não morre em epidemias.', ['#4aa8d8', '#d0f0ff']),
  d(T.FERTILE, 'Fértil', true, T.STERILE, 'Chance de ter filhos 80% maior.', ['#e86fa0', '#ffd0e4']),
  d(T.STERILE, 'Estéril', true, T.FERTILE, 'Não pode ter filhos.', ['#6a6a7a', '#b0b0c0']),
  d(T.FAST, 'Ágil', true, -1, 'Anda mais depressa e produz 10% mais.', ['#e0c040', '#fff6b0']),
  d(T.ATTRACTIVE, 'Atraente', true, -1, 'Casa-se com mais facilidade; ânimo maior.', ['#e85a6a', '#ffc8d0']),
  d(T.TALL, 'Alto', true, -1, 'Mais alto que os demais; rende 5% mais em trabalhos pesados.', ['#7a9ad8', '#d0e0ff']),
  d(T.HARDY, 'Resistente ao frio', true, -1, 'Sofre 60% menos com o frio.', ['#9ad0e8', '#ffffff']),
  d(T.CLEVER, 'Inteligente', false, T.DIM, 'Aprende o dobro; contribui para as descobertas; mais chance de ir à universidade.', ['#5ab0e8', '#e0f4ff'], [Trait.INTELLECT, 80]),
  d(T.DIM, 'Tolo', false, T.CLEVER, 'Aprende pela metade; nunca vai à universidade.', ['#9a8a6a', '#e8dcc0'], [Trait.INTELLECT, -80]),
  d(T.HARDWORKING, 'Trabalhador', false, T.LAZY, 'Produz 20% mais.', ['#d8903a', '#ffe0b0'], [Trait.DILIGENCE, 80]),
  d(T.LAZY, 'Preguiçoso', false, T.HARDWORKING, 'Produz 30% menos.', ['#7a8a9a', '#c8d4e0'], [Trait.DILIGENCE, -80]),
  d(T.BRAVE, 'Corajoso', false, T.COWARD, 'Caça e luta melhor; não foge dos perigos.', ['#d84a3a', '#ffd0a0'], [Trait.COURAGE, 80]),
  d(T.COWARD, 'Covarde', false, T.BRAVE, 'Foge dos perigos; evita a caça e a guerra.', ['#c8c070', '#fffbe0'], [Trait.COURAGE, -80]),
  d(T.AGGRESSIVE, 'Agressivo', false, T.PEACEFUL, 'No governo, declara guerras com muito mais facilidade.', ['#c02a2a', '#ff9a8a'], [Trait.AGGRESSION, 85]),
  d(T.PEACEFUL, 'Pacífico', false, T.AGGRESSIVE, 'No governo, quase nunca começa guerras.', ['#6ac8a8', '#e0fff4'], [Trait.AGGRESSION, -85]),
  d(T.AMBITIOUS, 'Ambicioso', false, -1, 'Busca o poder e a riqueza: mais chance de liderar e de fundar empresas.', ['#c8a020', '#fff0a0'], [Trait.AMBITION, 85]),
  d(T.KIND, 'Bondoso', false, T.CRUEL, 'Faz amigos com facilidade; no governo, investe em saúde e assistência.', ['#f08aa8', '#fff0f4'], [Trait.ALTRUISM, 80]),
  d(T.CRUEL, 'Cruel', false, T.KIND, 'No governo, gera revolta e corta gastos sociais.', ['#6a2a4a', '#d06a9a'], [Trait.ALTRUISM, -85]),
  d(T.CHARISMATIC, 'Carismático', false, T.SHY, 'Mais chance de liderar; no governo, eleva a aprovação.', ['#f0b040', '#fff4c8'], [Trait.SOCIABILITY, 80]),
  d(T.LEADER, 'Líder nato', false, -1, 'Grande talento para liderar: favorito para cargos e sucessões.', ['#e8c040', '#8a5a10']),
  d(T.WISE, 'Sábio', false, -1, 'Conta como dois estudiosos nas descobertas da sua cidade.', ['#8a6ad8', '#e8dcff']),
  d(T.GREEDY, 'Ganancioso', false, T.GENEROUS, 'Acumula riqueza depressa; no governo, reduz a aprovação.', ['#d8b030', '#5a4010']),
  d(T.GENEROUS, 'Generoso', false, T.GREEDY, 'Divide o que tem com a família; no governo, eleva a aprovação.', ['#5ac85a', '#e0ffd0']),
  d(T.MAD, 'Louco', false, -1, 'Imprevisível: no governo, pode declarar guerras sem motivo.', ['#a03ad8', '#f0c0ff'], [Trait.IMPULSE, 90]),
  d(T.DEVOUT, 'Devoto', false, -1, 'Fé intensa: ânimo maior, consola-se mais depressa nas perdas.', ['#e8e0b0', '#a08a40'], [Trait.FAITH, 85]),
  d(T.CURIOUS, 'Curioso', false, -1, 'Gosta de explorar: lidera migrações e funda novos povoados.', ['#40b8c8', '#d0f8ff'], [Trait.OPENNESS, 85]),
  d(T.SHY, 'Tímido', false, T.CHARISMATIC, 'Casa-se e faz amigos com dificuldade.', ['#9aa8b8', '#e8eef4'], [Trait.SOCIABILITY, -75]),
];

export function hasTrait(p: People, i: number, t: number): boolean {
  return (p.tbits[i] & (1 << t)) !== 0;
}

/** Adds or removes a trait; mind traits also set the temperament behind them. */
export function setTrait(sim: Simulation, i: number, t: number, on: boolean): void {
  const p = sim.people;
  const def = TRAITS[t];
  if (!def) return;
  if (on) {
    p.tbits[i] |= 1 << t;
    if (def.opposite >= 0) p.tbits[i] &= ~(1 << def.opposite);
    if (def.axis) p.traits[i * TRAIT_COUNT + def.axis[0]] = def.axis[1];
    if (t === T.LEADER) p.skills[i * 10 + 7] = Math.max(p.skills[i * 10 + 7], 70);
    if (t === T.WISE) p.skills[i * 10 + 8] = Math.max(p.skills[i * 10 + 8], 70);
  } else {
    p.tbits[i] &= ~(1 << t);
    // The temperament drifts back towards the middle when the trait is taken away.
    if (def.axis) {
      const k = i * TRAIT_COUNT + def.axis[0];
      p.traits[k] = clamp(Math.round(p.traits[k] * 0.3), -100, 100);
    }
  }
}

/** Traits at birth: temperament shows through, parents pass on their bodies. */
export function drawTraits(sim: Simulation, i: number, father: number, mother: number): void {
  const p = sim.people;
  const rng = sim.rng;
  let bits = 0;
  // Body: partly inherited.
  for (let t = 0; t < 12; t++) {
    let chance = t === T.STERILE ? 0.02 : t === T.IMMUNE || t === T.LONG_LIVED ? 0.03 : 0.05;
    if ((father >= 0 && hasTrait(p, father, t)) || (mother >= 0 && hasTrait(p, mother, t))) chance += 0.35;
    if (rng.chance(chance)) bits |= 1 << t;
  }
  // Mind: strong temperaments become traits.
  const tb = i * TRAIT_COUNT;
  for (const def of TRAITS) {
    if (!def.axis) continue;
    const v = p.traits[tb + def.axis[0]];
    if ((def.axis[1] > 0 && v >= 62) || (def.axis[1] < 0 && v <= -62)) bits |= 1 << def.id;
  }
  if (rng.chance(0.03)) bits |= 1 << T.LEADER;
  if (rng.chance(0.03)) bits |= 1 << T.WISE;
  if (rng.chance(0.04)) bits |= 1 << (rng.chance(0.5) ? T.GREEDY : T.GENEROUS);
  if (rng.chance(0.005)) bits |= 1 << T.MAD;
  // Opposites never coexist.
  for (const def of TRAITS) {
    if (def.opposite >= 0 && bits & (1 << def.id) && bits & (1 << def.opposite)) bits &= ~(1 << def.opposite);
  }
  p.tbits[i] = bits;
}

// ───────────────────────────── effects used across the simulation ─────────────────────────────

/** Multiplier on what a person produces at work. */
export function workFactor(p: People, i: number): number {
  const b = p.tbits[i];
  if (b === 0) return 1;
  let f = 1;
  if (b & (1 << T.STRONG)) f *= 1.25;
  if (b & (1 << T.WEAK)) f *= 0.75;
  if (b & (1 << T.HARDWORKING)) f *= 1.2;
  if (b & (1 << T.LAZY)) f *= 0.7;
  if (b & (1 << T.FAST)) f *= 1.1;
  if (b & (1 << T.TALL)) f *= 1.05;
  return f;
}

/** Multiplier on the risk of dying (age-dependent for longevity). */
export function deathFactor(p: People, i: number, age: number): number {
  const b = p.tbits[i];
  if (b === 0) return 1;
  let f = 1;
  if (b & (1 << T.HEALTHY)) f *= 0.7;
  if (b & (1 << T.FRAGILE)) f *= 1.5;
  if (b & (1 << T.LONG_LIVED) && age >= 50) f *= 0.4;
  return f;
}

export function fertilityFactor(p: People, i: number): number {
  const b = p.tbits[i];
  if (b & (1 << T.STERILE)) return 0;
  return b & (1 << T.FERTILE) ? 1.8 : 1;
}

/** Bonus to the score of someone considered for leadership. */
export function leadBonus(p: People, i: number): number {
  const b = p.tbits[i];
  if (b === 0) return 0;
  return (b & (1 << T.LEADER) ? 25 : 0) + (b & (1 << T.CHARISMATIC) ? 15 : 0) + (b & (1 << T.AMBITIOUS) ? 10 : 0) + (b & (1 << T.CLEVER) ? 8 : 0) - (b & (1 << T.SHY) ? 10 : 0) - (b & (1 << T.DIM) ? 10 : 0);
}

/** How a ruler's character moves popular approval (per month, as a target shift). */
export function rulerApproval(p: People, i: number): number {
  const b = p.tbits[i];
  if (b === 0) return 0;
  return (b & (1 << T.CHARISMATIC) ? 0.08 : 0) + (b & (1 << T.GENEROUS) ? 0.04 : 0) + (b & (1 << T.KIND) ? 0.03 : 0) - (b & (1 << T.CRUEL) ? 0.07 : 0) - (b & (1 << T.GREEDY) ? 0.05 : 0) - (b & (1 << T.MAD) ? 0.04 : 0);
}

/** How a ruler's character changes the will to go to war. */
export function rulerWarFactor(p: People, i: number): number {
  const b = p.tbits[i];
  if (b === 0) return 1;
  let f = 1;
  if (b & (1 << T.AGGRESSIVE)) f *= 2.2;
  if (b & (1 << T.PEACEFUL)) f *= 0.15;
  if (b & (1 << T.MAD)) f *= 3;
  if (b & (1 << T.COWARD)) f *= 0.6;
  if (b & (1 << T.BRAVE)) f *= 1.3;
  return f;
}
