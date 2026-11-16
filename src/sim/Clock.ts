/** Simulation calendar: 365-day years, twelve months, no leap years. Day 0 is 1 January of year 1. */

export const DAYS_PER_YEAR = 365;
export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
export const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function yearOf(day: number): number {
  return Math.floor(day / DAYS_PER_YEAR) + 1;
}

export function monthOf(day: number): number {
  const d = ((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
  let m = 11;
  while (m > 0 && MONTH_START[m] > d) m--;
  return m;
}

export function dayOfMonth(day: number): number {
  const d = ((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
  return d - MONTH_START[monthOf(day)] + 1;
}

export function yearFrac(day: number): number {
  return (((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR) / DAYS_PER_YEAR;
}

export function formatDate(day: number): string {
  return `${dayOfMonth(day)} de ${MONTH_NAMES[monthOf(day)]} do ano ${yearOf(day).toLocaleString('pt-BR')}`;
}

export function formatYear(day: number): string {
  return `ano ${yearOf(day).toLocaleString('pt-BR')}`;
}

/** Season name for a hemisphere at a given day. */
export function seasonName(day: number, north: boolean): string {
  const m = monthOf(day);
  const idx = Math.floor((((m + 1) % 12) / 3)); // 0 = Dec–Feb, 1 = Mar–May, 2 = Jun–Aug, 3 = Sep–Nov
  const northNames = ['Inverno', 'Primavera', 'Verão', 'Outono'];
  const southNames = ['Verão', 'Outono', 'Inverno', 'Primavera'];
  return north ? northNames[idx] : southNames[idx];
}
