import { CALENDAR, yearOf, yearText } from './Clock';
import { equipAll } from './equipment';
import type { Simulation } from './Simulation';
import { ERA_NAMES, TECHS, TECH_COUNT, Tech, eraOf } from './tech';

/**
 * Time controls: the player can say which year it is and which era the world lives in.
 *
 * Three ways, chosen by the player:
 * - "Somente calendário": the year shown changes; the world stays exactly as it is.
 * - "Transição histórica": the year changes and every people learns what its era knew — nothing
 *   is taken away, no city or person disappears; electricity, companies, armies and the rest
 *   follow the new knowledge as the months go by.
 * - "Reinício histórico controlado": knowledge is set to exactly that of the era, forward or
 *   backward. Cities and people stay; what depended on lost knowledge (power grids, companies,
 *   modern weapons) fades as the systems notice it is gone.
 */

export interface TimePreset {
  label: string;
  era: number;
  year: number;
  /** 'space' adds rockets; 'future' grants every technology. */
  extra?: 'space' | 'future';
}

export const TIME_PRESETS: TimePreset[] = [
  { label: 'Idade da Pedra', era: 2, year: -8000 },
  { label: 'Idade do Bronze', era: 4, year: -2500 },
  { label: 'Idade do Ferro', era: 5, year: -800 },
  { label: 'Antiguidade', era: 6, year: 100 },
  { label: 'Idade Média', era: 7, year: 1000 },
  { label: 'Era dos Descobrimentos', era: 8, year: 1500 },
  { label: 'Era Industrial', era: 9, year: 1850 },
  // The game's own era names: “Contemporânea” (radio, cars, planes) comes before “Moderna”.
  { label: 'Era Contemporânea', era: 10, year: 1950 },
  { label: 'Era Moderna', era: 11, year: 2000 },
  { label: 'Era Espacial', era: 11, year: 2026, extra: 'space' },
  { label: 'Futuro tecnológico', era: 11, year: 2150, extra: 'future' },
];

export type TimeMode = 'calendar' | 'transition' | 'reset';

/** The calendar year a world that begins in `era` starts at (the latest preset of that era or before). */
export function startYearOfEra(era: number): number | null {
  let best: TimePreset | null = null;
  for (const p of TIME_PRESETS) if (!p.extra && p.era <= era && (!best || p.era >= best.era)) best = p;
  return best ? best.year : null;
}

/** The year shown now becomes `year` (only the calendar). */
export function setCalendarYear(sim: Simulation, year: number): void {
  sim.yearOffset = Math.round(year) - yearOf(sim.day);
  CALENDAR.offset = sim.yearOffset;
}

/** Technologies of an era (and of the extras). */
export function techsOfEra(era: number, extra?: 'space' | 'future'): Uint8Array {
  const k = new Uint8Array(TECH_COUNT);
  if (extra === 'future') {
    k.fill(1);
    return k;
  }
  // Everything of the earlier eras and of this one, prerequisites first.
  for (let pass = 0; pass < 6; pass++) {
    for (const def of TECHS) {
      if (k[def.id] || def.era > era) continue;
      if (def.requires.every((r) => k[r])) k[def.id] = 1;
    }
  }
  if (extra === 'space') {
    k[Tech.SPACEFLIGHT] = 1;
    for (const r of TECHS[Tech.SPACEFLIGHT].requires) k[r] = 1;
  }
  return k;
}

/**
 * Applies a year and an era to the world. Returns a short description of what changed (for the
 * player) — the number of towns whose knowledge changed.
 */
export function applyTime(sim: Simulation, mode: TimeMode, year: number, era: number, extra?: 'space' | 'future'): string {
  setCalendarYear(sim, year);
  if (mode === 'calendar') {
    sim.events.news(sim.day, 'god', `O calendário do mundo passa a marcar o ano ${yearText(year)}.`, 0, 0, 1, { category: 'mundo', headline: `Agora é o ano ${yearText(year)}` });
    return `Calendário ajustado para o ano ${yearText(year)}.`;
  }
  const target = techsOfEra(era, extra);
  let changed = 0;
  let gained = 0;
  let lost = 0;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    let touched = false;
    for (let t = 0; t < TECH_COUNT; t++) {
      if (target[t] && !s.tech[t]) {
        s.tech[t] = 1;
        gained++;
        touched = true;
        if (sim.firstTech[t] === 0) sim.firstTech[t] = sim.day + 1;
      } else if (mode === 'reset' && !target[t] && s.tech[t]) {
        s.tech[t] = 0;
        lost++;
        touched = true;
      }
    }
    if (touched) changed++;
  }
  // The world's era follows its most advanced people.
  let top = 0;
  for (const s of sim.settlements) if (s && s.alive) top = Math.max(top, eraOf(s.tech));
  sim.worldEra = mode === 'reset' ? top : Math.max(sim.worldEra, top);
  // Weapons, tools and armour of the new times.
  equipAll(sim);
  sim.paletteVersion++;
  const label = TIME_PRESETS.find((p) => p.era === era && p.extra === extra)?.label ?? ERA_NAMES[era];
  const text = mode === 'reset'
    ? `Reinício histórico: o mundo volta à ${label}, no ano ${yearText(year)}. Cidades e pessoas permanecem; o que dependia de conhecimentos perdidos se apaga com o tempo.`
    : `O mundo avança para a ${label}, no ano ${yearText(year)}: os povos aprendem o que sua época conhece.`;
  sim.events.news(sim.day, 'god', text, 0, 0, 3, { category: 'mundo', headline: mode === 'reset' ? `Reinício histórico: ${label}` : `O mundo entra na ${label}` });
  return `${changed} cidades atualizadas (${gained} conhecimentos ganhos${mode === 'reset' ? `, ${lost} perdidos` : ''}).`;
}
