/** Simulation calendar: 365-day years, twelve months, no leap years. Day 0 is 1 January of year 1. */

export const DAYS_PER_YEAR = 365;
export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
export const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Year of the simulation's own count (day 0 = year 1); the systems use it for their schedules. */
export function yearOf(day: number): number {
  return Math.floor(day / DAYS_PER_YEAR) + 1;
}

/**
 * The calendar shown to the player: the year count can be moved (the time controls let the player
 * say "this is the year 1500"). Only what is displayed changes; schedules keep their own count.
 * One world runs at a time, so the offset lives here (set when a world is created or loaded).
 */
export const CALENDAR = { offset: 0 };

/** Year shown for a day (with the player's calendar). */
export function shownYear(day: number): number {
  return yearOf(day) + CALENDAR.offset;
}

/** Shown number of a year of the simulation's own count (cups, awards…). */
export function yearLabel(simYear: number): number {
  return simYear + CALENDAR.offset;
}

/** Shown year of a day, as text. */
export function yearShown(day: number): string {
  return yearText(shownYear(day));
}

/** "1500", "476 a.C." (years are written without a thousands separator). */
export function yearText(y: number): string {
  return y <= 0 ? `${1 - y} a.C.` : String(y);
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

/** "de 1990", "de 500 a.C.", "do ano 12" — a year after a noun ("a Copa do Mundo de 1990"). */
export function ofYear(y: number): string {
  return `${y >= 1000 || y <= 0 ? 'de' : 'do ano'} ${yearText(y)}`;
}

/** "17 de fevereiro de 1990", "3 de maio de 500 a.C.", "9 de junho do ano 12". */
export function formatDate(day: number): string {
  const y = shownYear(day);
  return `${dayOfMonth(day)} de ${MONTH_NAMES[monthOf(day)]} ${ofYear(y)}`;
}

export function formatYear(day: number): string {
  return `ano ${yearText(shownYear(day))}`;
}

/** Season name for a hemisphere at a given day. */
export function seasonName(day: number, north: boolean): string {
  const m = monthOf(day);
  const idx = Math.floor((((m + 1) % 12) / 3)); // 0 = Dec–Feb, 1 = Mar–May, 2 = Jun–Aug, 3 = Sep–Nov
  const northNames = ['Inverno', 'Primavera', 'Verão', 'Outono'];
  const southNames = ['Verão', 'Outono', 'Inverno', 'Primavera'];
  return north ? northNames[idx] : southNames[idx];
}
