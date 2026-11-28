import { clamp, clamp01 } from '../core/math';
import { hash32 } from '../core/rng';
import { DAYS_PER_YEAR, yearLabel, yearText } from './Clock';
import { polityDisplayName, relKey, type Polity } from './country';
import { Players, Pos } from './footballPlayers';
import { NAME_STYLES, composeName } from './names';
import type { Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { chosenName } from './naming';
import { Tech, eraOf } from './tech';

/**
 * Football.
 *
 * The game is born in an industrial city (workers kicking a ball in their free time) and spreads
 * along trade routes, alliances, borders and shared cultures. Where it takes root, clubs are
 * founded in the cities — each with a name, colours, a stadium, fans, a budget, a coach and a
 * squad of real players — and organised into national leagues: Série A, B and C (20 clubs each)
 * and the Divisão de Acesso (10), with promotion and relegation every season. Matches are played
 * week by week from the strength of the players on the pitch; goals have scorers. Between seasons
 * players grow, peak and retire, academies bring youngsters, contracts end and clubs trade players
 * at home and abroad. Clubs earn from tickets, television and prizes, pay wages, expand their
 * stadiums (which stand on the map), fall into debt and may go bankrupt; new clubs are founded and
 * some move to bigger cities.
 *
 * Every four years the World Cup: countries bid to host it (economy, infrastructure, stadiums,
 * security, tourism; nobody hosts twice within 20 years); the host invests in stadiums and earns
 * from tickets and tourism; qualifiers by region, groups, knockout rounds, a final, a champion and
 * a top scorer — all from the players of each nation.
 */

export const DIVISION_NAMES = ['Série A', 'Série B', 'Série C', 'Divisão de Acesso'];
const DIV_SIZE = [20, 20, 20, 10];
/** Clubs promoted/relegated between consecutive divisions. */
const SWAPS = [4, 4, 2];
const SQUAD = [2, 7, 7, 6];
const LINEUP = [1, 4, 4, 2];
const MAX_CLUBS = 70;
const SEASON_START = 15;
const SEASON_END = 335;
/** League pause for the World Cup (days of the year). */
const PAUSE: [number, number] = [150, 200];
const CUP = { qualifiers: 100, groups: [160, 164, 168], knockout: [173, 177, 181, 185], next: 200 };

export interface Club {
  id: number;
  name: string;
  short: string;
  country: number;
  city: number;
  founded: number;
  alive: boolean;
  closed: number;
  colors: [number, number, number][];
  division: number;
  stadium: { name: string; capacity: number; built: number };
  fans: number;
  budget: number;
  revenue: number;
  wages: number;
  /** 0…100: history, titles and size. */
  reputation: number;
  coach: { name: string; since: number; skill: number };
  titles: number;
  history: { day: number; text: string }[];
  /** This season: played, won, drawn, lost, goals for and against, points. */
  st: { p: number; w: number; d: number; l: number; gf: number; ga: number; pts: number };
  debtSeasons: number;
}

export interface SeasonRecord {
  year: number;
  champion: number;
  runnerUp: number;
  scorer: string;
  scorerClub: number;
  goals: number;
  promoted: number[];
  relegated: number[];
}

export interface NationFootball {
  since: number;
  popularity: number;
  /** World Cup titles. */
  titles: number;
  /** Year of the first national league (0 = none yet). */
  league: number;
  hosted: number[];
  history: SeasonRecord[];
  /** Strength of the national team (computed before each World Cup and yearly). */
  rating: number;
  /** Average income of a first-division club last season (Int$), the money scale of wages and values. */
  income?: number;
}

export interface Transfer {
  day: number;
  uid: number;
  name: string;
  pos: number;
  age: number;
  from: number;
  to: number;
  fee: number;
}

export interface CupMatch {
  stage: string;
  a: number;
  b: number;
  ga: number;
  gb: number;
  pens?: [number, number];
  day: number;
}

export interface WorldCup {
  year: number;
  host: number;
  cities: number[];
  candidates: { country: number; score: number }[];
  chosen: number;
  teams: number[];
  groups: number[][];
  matches: CupMatch[];
  champion: number;
  runnerUp: number;
  third: number;
  scorer: { uid: number; name: string; country: number; goals: number } | null;
  scorers: Record<string, number>;
  cost: number;
  income: number;
  status: 'escolhida' | 'em andamento' | 'encerrada' | 'cancelada';
}

export interface FootballState {
  invented: number;
  inventor: number;
  nations: Record<string, NationFootball>;
  clubs: Club[];
  players: Players;
  transfers: Transfer[];
  cups: WorldCup[];
  arenas: { city: number; name: string; capacity: number; built: number; country: number }[];
  /** Largest transfer fee ever paid. */
  record: number;
  /** Results of the last round of each league ("country:division"). */
  last: Record<string, [number, number, number, number][]>;
}

export function emptyFootball(): FootballState {
  return { invented: -1, inventor: -1, nations: {}, clubs: [], players: new Players(), transfers: [], cups: [], arenas: [], record: 0, last: {} };
}

// ───────────────────────────── helpers ─────────────────────────────

function nationOf(fs: FootballState, id: number): NationFootball | null {
  return fs.nations[String(id)] ?? null;
}

function eraOfCountry(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  return cap ? eraOf(cap.tech) : 0;
}

function cityName(sim: Simulation, id: number): string {
  return sim.settlements[id]?.name ?? sim.placeNames[id] ?? '?';
}

function note(c: Club, day: number, text: string): void {
  c.history.push({ day, text });
  if (c.history.length > 40) c.history.shift();
}

function clubsOf(fs: FootballState, country: number): Club[] {
  return fs.clubs.filter((c) => c.alive && c.country === country);
}

function cities(sim: Simulation, p: Polity): Settlement[] {
  return p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive && s.occupiedBy < 0 && !s.nomadic).sort((a, b) => b.population() - a.population());
}

/** A first-division club's typical income in a country (television, tickets, prizes), Int$ a season. */
function leagueIncome(sim: Simulation, country: number): number {
  const p = sim.polities[country];
  const n = nationOf(sim.football, country);
  if (!p || !n) return 1e5;
  if (n.income && n.income > 0) return n.income;
  return Math.max(2e4, ((p.eco.gdp * 0.0015 * Math.max(0.1, n.popularity) * 0.62) / 20) * 1.4);
}

/**
 * Money scale of a country's football: values and wages are such that a typical first-division
 * squad costs about half of what a first-division club earns. Rich, football-mad countries pay
 * (and sell) far more than poor ones.
 */
function marketScale(sim: Simulation, country: number): number {
  const level = divisionLevel(sim, country, 0);
  const squadWages = 23 * 0.1 * 2e5 * Math.exp((level - 50) / 7);
  return clamp((0.5 * leagueIncome(sim, country)) / squadWages, 0.003, 8);
}

/** Market value of a player (Int$). */
export function playerValue(skill: number, age: number, pot: number, w: number): number {
  const ageF = age < 21 ? 1 + (pot - skill) / 40 : age <= 28 ? 1 : age <= 31 ? 0.75 : 0.45;
  return 2e5 * Math.exp((skill - 50) / 7) * ageF * w;
}

function ageOf(sim: Simulation, fs: FootballState, i: number): number {
  return (sim.day - fs.players.born[i]) / DAYS_PER_YEAR;
}

// ───────────────────────────── names ─────────────────────────────

const CLUB_PATTERNS = ['Esporte Clube {C}', 'Atlético {C}', '{C} Futebol Clube', 'Sport Club {C}', 'Real {C}', 'Sporting {C}', 'Racing {C}', 'Associação Atlética {C}', 'Clube Atlético {C}', 'União {C}', 'Dínamo {C}', 'Olímpico {C}'];
const SECOND_CLUB = ['Operário', 'Ferroviário', 'Comercial', 'Industrial', 'Universitário', 'Portuário', 'Juventude', 'Estrela', 'Unidos', 'Botafogo', 'Internacional', 'América', 'Palmeiras', 'Vitória'];
const CLUB_COLORS: [number, number, number][] = [
  [200, 30, 40], [20, 60, 160], [10, 120, 60], [250, 200, 20], [255, 255, 255], [20, 20, 20], [120, 20, 60], [240, 120, 20], [90, 40, 140], [40, 160, 220], [110, 60, 30],
];

function clubName(sim: Simulation, fs: FootballState, city: Settlement): { name: string; short: string } {
  const rng = sim.rng;
  const chosen = chosenName(sim, 'clubs', '');
  if (chosen) return { name: chosen, short: chosen.split(/\s+/).filter((w) => w.length > 2).map((w) => w[0].toUpperCase()).join('').slice(0, 4) || chosen.slice(0, 3).toUpperCase() };
  const same = fs.clubs.filter((c) => c.alive && c.city === city.id).length;
  for (let tries = 0; tries < 8; tries++) {
    const name = same === 0 || tries > 4 ? rng.pick(CLUB_PATTERNS).replace('{C}', city.name) : `${rng.pick(['Esporte Clube', 'Clube', 'Associação', 'Sport Club'])} ${rng.pick(SECOND_CLUB)}${rng.chance(0.5) ? ` de ${city.name}` : ''}`;
    if (!fs.clubs.some((c) => c.alive && c.name === name)) {
      const short = name.split(/\s+/).filter((w) => w.length > 2 && !/^(de|do|da|dos|das)$/i.test(w)).map((w) => w[0].toUpperCase()).join('').slice(0, 4);
      return { name, short };
    }
  }
  return { name: `${city.name} ${fs.clubs.length}`, short: city.name.slice(0, 3).toUpperCase() };
}

function personName(sim: Simulation, country: number): string {
  const p = sim.polities[country];
  const style = NAME_STYLES[sim.cultures[p?.culture ?? 0]?.style ?? 0] ?? NAME_STYLES[0];
  return composeName(style, sim.rng.int(9973), sim.rng.int(9967), false);
}

function styleOf(sim: Simulation, country: number): number {
  const p = sim.polities[country];
  return sim.cultures[p?.culture ?? 0]?.style ?? 0;
}

// ───────────────────────────── players ─────────────────────────────

/** Football development of a country: how good its youngsters are. */
function development(sim: Simulation, country: number): number {
  const fs = sim.football;
  const n = nationOf(fs, country);
  const p = sim.polities[country];
  const years = n ? (sim.day - n.since) / DAYS_PER_YEAR : 0;
  return clamp01(0.25 + 0.45 * Math.sqrt(n?.popularity ?? 0) + 0.15 * (p?.eco.humanCapital ?? 0) + 0.15 * Math.min(1, years / 60));
}

function newPlayer(sim: Simulation, country: number, pos: number, age: number, skill: number, club: number): number {
  const fs = sim.football;
  const pl = fs.players;
  const rng = sim.rng;
  const i = pl.add();
  pl.nat[i] = country;
  pl.pos[i] = pos;
  pl.born[i] = sim.day - Math.round(age * DAYS_PER_YEAR) - rng.int(300);
  pl.skill[i] = clamp(skill, 15, 97);
  pl.pot[i] = clamp(Math.round(skill + Math.max(0, (27 - age) * 2.2) + rng.gauss() * 6), Math.round(skill), 99);
  pl.style[i] = styleOf(sim, country);
  pl.club[i] = club;
  pl.since[i] = sim.day;
  const c = fs.clubs[club];
  const w = marketScale(sim, c ? c.country : country);
  pl.value[i] = playerValue(pl.skill[i], age, pl.pot[i], w);
  pl.wage[i] = pl.value[i] * 0.1;
  pl.contract[i] = sim.day + (1 + rng.int(4)) * DAYS_PER_YEAR;
  return i;
}

/** Players of a club (slots). */
export function squadOf(fs: FootballState, club: number): number[] {
  const out: number[] = [];
  const pl = fs.players;
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && pl.club[i] === club) out.push(i);
  return out;
}

/** Index of players by club, built once per use (one pass over all players). */
function squads(fs: FootballState): Map<number, number[]> {
  const m = new Map<number, number[]>();
  const pl = fs.players;
  for (let i = 0; i < pl.hi; i++) {
    if (!pl.alive[i] || pl.club[i] < 0) continue;
    let a = m.get(pl.club[i]);
    if (!a) m.set(pl.club[i], (a = []));
    a.push(i);
  }
  return m;
}

/** Typical ability in each division of a country. */
function divisionLevel(sim: Simulation, country: number, div: number): number {
  const dev = development(sim, country);
  return 46 + 22 * dev - div * 6;
}

// ───────────────────────────── team strength and matches ─────────────────────────────

interface Side {
  att: number;
  def: number;
  lineup: number[];
  weights: number[];
}

const sides = new WeakMap<FootballState, Map<number, Side>>();

function lineupOf(fs: FootballState, players: number[]): number[] {
  const pl = fs.players;
  const out: number[] = [];
  for (let pos = 0; pos < 4; pos++) {
    const list = players.filter((i) => pl.pos[i] === pos).sort((a, b) => pl.skill[b] - pl.skill[a] || pl.uid[a] - pl.uid[b]);
    out.push(...list.slice(0, LINEUP[pos]));
  }
  return out;
}

function sideFrom(fs: FootballState, lineup: number[], coach: number): Side {
  const pl = fs.players;
  const avg = (pos: number): number => {
    let s = 0;
    let n = 0;
    for (const i of lineup) {
      if (pl.pos[i] !== pos) continue;
      s += pl.skill[i];
      n++;
    }
    return n > 0 ? s / n : 25;
  };
  const gk = avg(Pos.GK);
  const df = avg(Pos.DEF);
  const md = avg(Pos.MID);
  const fw = avg(Pos.FWD);
  const k = 0.95 + 0.1 * (coach / 100);
  const weights = lineup.map((i) => [0.02, 0.6, 1.6, 3.2][pl.pos[i]] * Math.pow(pl.skill[i] / 50, 2));
  return { att: (0.6 * fw + 0.4 * md) * k, def: (0.45 * df + 0.3 * gk + 0.25 * md) * k, lineup, weights };
}

function clubSide(fs: FootballState, c: Club, idx?: Map<number, number[]>): Side {
  let m = sides.get(fs);
  if (!m) sides.set(fs, (m = new Map()));
  const hit = m.get(c.id);
  if (hit) return hit;
  const s = sideFrom(fs, lineupOf(fs, idx ? idx.get(c.id) ?? [] : squadOf(fs, c.id)), c.coach.skill);
  m.set(c.id, s);
  return s;
}

function resetSides(fs: FootballState): void {
  sides.delete(fs);
}

/** Plays a match; returns the goals and credits the scorers. */
function playMatch(sim: Simulation, a: Side, b: Side, adv: number, scorers?: Record<string, number>): [number, number] {
  const rng = sim.rng;
  const la = 1.3 * Math.pow(a.att / Math.max(10, b.def), 2.4) * adv;
  const lb = 1.15 * Math.pow(b.att / Math.max(10, a.def), 2.4) / Math.sqrt(adv);
  const ga = rng.poisson(clamp(la, 0.15, 5));
  const gb = rng.poisson(clamp(lb, 0.15, 5));
  const pl = sim.football.players;
  const credit = (s: Side, n: number): void => {
    for (let g = 0; g < n; g++) {
      const k = rng.weighted(s.weights);
      if (k < 0) continue;
      const i = s.lineup[k];
      if (scorers) {
        const key = String(pl.uid[i]);
        scorers[key] = (scorers[key] ?? 0) + 1;
        pl.natGoals[i] = Math.min(65535, pl.natGoals[i] + 1);
      } else {
        pl.goals[i] = Math.min(65535, pl.goals[i] + 1);
        pl.career[i] = Math.min(65535, pl.career[i] + 1);
      }
    }
  };
  credit(a, ga);
  credit(b, gb);
  return [ga, gb];
}

// ───────────────────────────── fixtures ─────────────────────────────

/** Round-robin by the circle method: pairs [home, away] (indices) of round r of a double round-robin. */
function roundPairs(n: number, r: number): [number, number][] {
  const m = n % 2 === 0 ? n : n + 1;
  const half = m - 1;
  const leg = r >= half ? 1 : 0;
  const k = r % half;
  const idx: number[] = [];
  for (let i = 0; i < m; i++) idx.push(i);
  const rot = [idx[0], ...idx.slice(1).map((_, j) => idx[1 + ((j + k) % half)])];
  const out: [number, number][] = [];
  for (let i = 0; i < m / 2; i++) {
    const a = rot[i];
    const b = rot[m - 1 - i];
    if (a >= n || b >= n) continue;
    const flip = (i === 0 ? k % 2 === 1 : i % 2 === 1) !== (leg === 1);
    out.push(flip ? [b, a] : [a, b]);
  }
  return out;
}

const scheduleCache = new Map<number, Map<number, number>>();

/** Days of the year on which each round of a league with `rounds` rounds is played. */
function schedule(rounds: number): Map<number, number> {
  const hit = scheduleCache.get(rounds);
  if (hit) return hit;
  const days: number[] = [];
  for (let d = SEASON_START; d < SEASON_END; d++) if (d < PAUSE[0] || d >= PAUSE[1]) days.push(d);
  const m = new Map<number, number>();
  for (let r = 0; r < rounds; r++) m.set(days[Math.floor(((r + 0.5) * days.length) / rounds)], r);
  scheduleCache.set(rounds, m);
  return m;
}

function divisionClubs(fs: FootballState, country: number, div: number): Club[] {
  return fs.clubs.filter((c) => c.alive && c.country === country && c.division === div).sort((a, b) => a.id - b.id);
}

export function standings(fs: FootballState, country: number, div: number): Club[] {
  return divisionClubs(fs, country, div).sort((a, b) => b.st.pts - a.st.pts || b.st.gf - b.st.ga - (a.st.gf - a.st.ga) || b.st.gf - a.st.gf || a.id - b.id);
}

// ───────────────────────────── the daily calendar ─────────────────────────────

export function footballDaily(sim: Simulation): void {
  const fs = sim.football;
  if (fs.invented < 0) return;
  const doy = sim.day % DAYS_PER_YEAR;
  const year = Math.floor(sim.day / DAYS_PER_YEAR) + 1;
  if (doy === SEASON_START) startSeasons(sim);
  else if (doy === SEASON_END) endSeasons(sim, year);
  else if (doy > SEASON_START && doy < SEASON_END) playRounds(sim, doy);
  if (year % 4 === 2) worldCupDay(sim, year, doy);
  if (doy === CUP.next + 1) planCups(sim, year);
}

function startSeasons(sim: Simulation): void {
  const fs = sim.football;
  resetSides(fs);
  for (const key of Object.keys(fs.nations)) {
    const country = Number(key);
    const p = sim.polities[country];
    const n = fs.nations[key];
    if (!p || !p.alive) continue;
    const clubs = clubsOf(fs, country);
    if (clubs.length < 4) continue;
    // Divisions: keep everybody's division, push the overflow down, fill holes from below.
    clubs.sort((a, b) => a.division - b.division || b.reputation - a.reputation || a.id - b.id);
    let k = 0;
    for (let d = 0; d < DIV_SIZE.length; d++) {
      for (let j = 0; j < DIV_SIZE[d] && k < clubs.length; j++) clubs[k++].division = d;
    }
    for (const c of clubs) c.st = { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 };
    if (n.league === 0) {
      n.league = Math.floor(sim.day / DAYS_PER_YEAR) + 1;
      const cap = sim.settlements[p.capital];
      if (cap && sim.day > 30) sim.events.news(sim.day, 'sport', `Começa o primeiro campeonato nacional de futebol de ${polityDisplayName(p)}, com ${Math.min(clubs.length, 20)} clubes na ${DIVISION_NAMES[0]}.`, cap.x, cap.y, 1, { country: p.id, headline: `Nasce o campeonato de ${p.name}`, category: 'esportes' });
    }
  }
  const pl = fs.players;
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i]) pl.goals[i] = 0;
}

function playRounds(sim: Simulation, doy: number): void {
  const fs = sim.football;
  let idx: Map<number, number[]> | undefined;
  for (const key of Object.keys(fs.nations)) {
    const country = Number(key);
    if (fs.nations[key].league === 0) continue;
    for (let d = 0; d < DIV_SIZE.length; d++) {
      const clubs = divisionClubs(fs, country, d);
      if (clubs.length < 2) continue;
      const rounds = 2 * (clubs.length % 2 === 0 ? clubs.length - 1 : clubs.length);
      const r = schedule(rounds).get(doy);
      if (r === undefined) continue;
      if (!idx) idx = squads(fs);
      const res: [number, number, number, number][] = [];
      for (const [hi, ai] of roundPairs(clubs.length, r)) {
        const h = clubs[hi];
        const a = clubs[ai];
        const [gh, ga] = playMatch(sim, clubSide(fs, h, idx), clubSide(fs, a, idx), 1.12);
        record(h, gh, ga);
        record(a, ga, gh);
        res.push([h.id, a.id, gh, ga]);
      }
      fs.last[`${country}:${d}`] = res;
      if (r === Math.floor(rounds / 2)) coachChanges(sim, country, d, false);
    }
  }
}

function record(c: Club, f: number, a: number): void {
  c.st.p++;
  c.st.gf += f;
  c.st.ga += a;
  if (f > a) {
    c.st.w++;
    c.st.pts += 3;
  } else if (f === a) {
    c.st.d++;
    c.st.pts += 1;
  } else c.st.l++;
}

/** Clubs at the bottom fire their coaches (mid-season and after relegation). */
function coachChanges(sim: Simulation, country: number, div: number, end: boolean): void {
  const fs = sim.football;
  const table = standings(fs, country, div);
  const bottom = table.slice(Math.max(0, table.length - (end ? 4 : 3)));
  for (const c of bottom) {
    if (sim.day - c.coach.since < 200 || !sim.rng.chance(end ? 0.5 : 0.3)) continue;
    const old = c.coach.name;
    c.coach = { name: personName(sim, country), since: sim.day, skill: clamp(50 + sim.rng.gauss() * 15 + c.reputation * 0.15, 20, 97) };
    resetSides(fs);
    note(c, sim.day, `Demite o técnico ${old}; ${c.coach.name} assume.`);
    const s = sim.settlements[c.city];
    if ((div === 0 || c.reputation > 70) && s) sim.events.news(sim.day, 'sport', `O ${c.name} demite o técnico ${old} após ${c.st.l} derrotas na ${DIVISION_NAMES[div]}; ${c.coach.name} assume o time.`, s.x, s.y, c.reputation > 70 ? 1 : 0, { country, headline: `${c.short} demite o técnico`, category: 'esportes' });
  }
}

// ───────────────────────────── end of season ─────────────────────────────

function endSeasons(sim: Simulation, year: number): void {
  const fs = sim.football;
  for (const key of Object.keys(fs.nations)) {
    const country = Number(key);
    const n = fs.nations[key];
    const p = sim.polities[country];
    if (!p || !p.alive || n.league === 0) continue;
    const cap = sim.settlements[p.capital];
    const x = cap ? cap.x : 0;
    const y = cap ? cap.y : 0;
    const tables: Club[][] = [];
    for (let d = 0; d < DIV_SIZE.length; d++) tables.push(standings(fs, country, d));
    const top = tables[0];
    if (top.length < 2 || top[0].st.p === 0) continue;
    const champ = top[0];
    champ.titles++;
    note(champ, sim.day, `Campeão da ${DIVISION_NAMES[0]} (${champ.titles}º título).`);
    // Top scorer of the first division.
    const pl = fs.players;
    let best = -1;
    for (let i = 0; i < pl.hi; i++) {
      if (!pl.alive[i] || pl.club[i] < 0) continue;
      const c = fs.clubs[pl.club[i]];
      if (!c || c.country !== country || c.division !== 0) continue;
      if (best < 0 || pl.goals[i] > pl.goals[best]) best = i;
    }
    const scorer = best >= 0 ? pl.name(best) : '—';
    const goals = best >= 0 ? pl.goals[best] : 0;
    sim.events.news(sim.day, 'sport', `${champ.name} é campeão da ${DIVISION_NAMES[0]} de ${p.name}${champ.titles > 1 ? ` pela ${champ.titles}ª vez` : ' pela primeira vez'}, com ${champ.st.pts} pontos; ${top[1].name} fica com o vice. Artilheiro: ${scorer} (${goals} gols).`, x, y, p.eco.gdp > 2e11 ? 2 : 1, { country, headline: `${champ.name} campeão em ${p.name}`, category: 'esportes' });
    // Promotion and relegation.
    const promoted: number[] = [];
    const relegated: number[] = [];
    for (let d = 0; d < SWAPS.length; d++) {
      const upper = tables[d];
      const lower = tables[d + 1];
      if (!lower || lower.length === 0 || upper.length < DIV_SIZE[d]) continue;
      const k = Math.min(SWAPS[d], lower.length);
      const down = upper.slice(upper.length - k);
      const up = lower.slice(0, k);
      for (const c of down) {
        c.division = d + 1;
        relegated.push(c.id);
        // Relegation clauses cut the wages.
        for (const i of squadOf(fs, c.id)) pl.wage[i] *= 0.7;
        note(c, sim.day, `Rebaixado para a ${DIVISION_NAMES[d + 1]}.`);
        const s = sim.settlements[c.city];
        if (d === 0 && s) sim.events.news(sim.day, 'sport', `${c.name} é rebaixado para a ${DIVISION_NAMES[1]} de ${p.name}${c.titles > 0 ? `, apesar de seus ${c.titles} títulos` : ''}.`, s.x, s.y, c.reputation > 65 ? 1 : 0, { country, headline: `${c.short} rebaixado`, category: 'esportes' });
      }
      for (const c of up) {
        c.division = d;
        promoted.push(c.id);
        note(c, sim.day, `Conquista o acesso à ${DIVISION_NAMES[d]}.`);
        const s = sim.settlements[c.city];
        if (d === 0 && s) sim.events.news(sim.day, 'sport', `${c.name} conquista o acesso à ${DIVISION_NAMES[0]} de ${p.name}.`, s.x, s.y, 0, { country, headline: `${c.short} sobe para a ${DIVISION_NAMES[0]}`, category: 'esportes' });
      }
      for (const c of down) coachChanges(sim, country, d + 1, true);
    }
    n.history.push({ year, champion: champ.id, runnerUp: top[1].id, scorer, scorerClub: best >= 0 ? pl.club[best] : -1, goals, promoted, relegated });
    if (n.history.length > 80) n.history.shift();
    finances(sim, country, tables);
  }
  developPlayers(sim);
  transferWindow(sim);
  fillSquads(sim);
  resetSides(fs);
}

/** Money of the season: tickets, television and prizes against wages and upkeep. */
function finances(sim: Simulation, country: number, tables: Club[][]): void {
  const fs = sim.football;
  const p = sim.polities[country];
  const n = nationOf(fs, country);
  if (!p || !n) return;
  const pool = p.eco.gdp * 0.0015 * n.popularity;
  const share = [0.62, 0.22, 0.11, 0.05];
  const ticket = Math.max(1, p.eco.gdpPc * 0.0005);
  const idx = squads(fs);
  let topIncome = 0;
  for (let d = 0; d < tables.length; d++) {
    const t = tables[d];
    for (let k = 0; k < t.length; k++) {
      const c = t[k];
      const homeGames = Math.ceil(c.st.p / 2);
      const form = clamp01(c.st.pts / Math.max(1, c.st.p * 3));
      const attendance = Math.min(c.stadium.capacity, c.fans * (0.25 + 0.25 * form) * (1 - d * 0.15));
      const tv = (pool * share[d]) / Math.max(1, t.length);
      const prize = k === 0 ? pool * 0.02 : k < 4 ? pool * 0.005 : 0;
      c.revenue = homeGames * attendance * ticket + tv + prize;
      if (d === 0) topIncome += c.revenue / t.length;
      let wages = 0;
      for (const i of idx.get(c.id) ?? []) wages += fs.players.wage[i];
      c.wages = wages;
      c.budget += c.revenue - wages - c.stadium.capacity * ticket * 0.05;
      c.debtSeasons = c.budget < -0.6 * Math.max(1, c.revenue) ? c.debtSeasons + 1 : 0;
      // Reputation follows results and size.
      const target = 78 - d * 18 + (t.length > 1 ? (1 - k / (t.length - 1)) * 18 : 0) + Math.min(10, c.titles * 1.5);
      c.reputation = clamp(c.reputation * 0.85 + target * 0.15, 5, 99);
      // A full stadium is expanded: the club pays a third, the city and the state the rest.
      const s = sim.settlements[c.city];
      if (attendance >= c.stadium.capacity * 0.85 && d <= 1 && c.stadium.capacity < 90000) {
        const add = Math.round(Math.min(25000, c.stadium.capacity * 0.5 + 3000) / 1000) * 1000;
        const cost = add * p.eco.gdpPc * 0.05;
        if (c.budget > cost * 0.3) {
          c.budget -= cost * 0.3;
          p.eco.debt += cost * 0.7;
          const before = c.stadium.capacity;
          c.stadium.capacity += add;
          note(c, sim.day, `Amplia o ${c.stadium.name} para ${c.stadium.capacity.toLocaleString('pt-BR')} lugares.`);
          if (s && (d === 0 || Math.floor(before / 20000) !== Math.floor(c.stadium.capacity / 20000))) {
            sim.events.news(sim.day, 'sport', `O ${c.name} inaugura a ampliação do ${c.stadium.name}, em ${s.name}, que passa a receber ${c.stadium.capacity.toLocaleString('pt-BR')} torcedores; a obra teve apoio do governo.`, s.x, s.y, 0, { country, headline: `${c.short} amplia seu estádio`, category: 'esportes' });
          }
        }
      }
      if (c.debtSeasons >= 3) bankrupt(sim, c);
    }
  }
  if (topIncome > 0) n.income = n.income ? n.income * 0.5 + topIncome * 0.5 : topIncome;
}

function bankrupt(sim: Simulation, c: Club): void {
  const fs = sim.football;
  c.alive = false;
  c.closed = sim.day;
  note(c, sim.day, 'Falência: o clube encerra as atividades.');
  const pl = fs.players;
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && pl.club[i] === c.id) pl.club[i] = -1;
  const s = sim.settlements[c.city];
  sim.events.news(sim.day, 'sport', `Afundado em dívidas, o ${c.name}${s ? `, de ${s.name},` : ''} vai à falência e fecha as portas; seus jogadores ficam livres no mercado.`, s ? s.x : 0, s ? s.y : 0, c.reputation > 60 ? 1 : 0, { country: c.country, headline: `${c.short} vai à falência`, category: 'esportes' });
}

/** Players grow, peak and decline; old ones retire; contracts end. */
function developPlayers(sim: Simulation): void {
  const fs = sim.football;
  const pl = fs.players;
  const rng = sim.rng;
  const scales = new Map<number, number>();
  for (let i = 0; i < pl.hi; i++) {
    if (!pl.alive[i]) continue;
    const age = ageOf(sim, fs, i);
    if (age < 24) pl.skill[i] += (pl.pot[i] - pl.skill[i]) * 0.22 + rng.gauss() * 1.6;
    else if (age < 30) pl.skill[i] += (pl.pot[i] - pl.skill[i]) * 0.08 + rng.gauss() * 1.2;
    else pl.skill[i] -= 1.2 + (age - 30) * 0.7 + rng.gauss() * 1.2;
    pl.skill[i] = clamp(pl.skill[i], 10, 99);
    const club = pl.club[i] >= 0 ? fs.clubs[pl.club[i]] : null;
    const w = scales.get(club ? club.country : pl.nat[i]) ?? marketScale(sim, club ? club.country : pl.nat[i]);
    if (!scales.has(club ? club.country : pl.nat[i])) scales.set(club ? club.country : pl.nat[i], w);
    pl.value[i] = playerValue(pl.skill[i], age, pl.pot[i], w);
    // Wages follow the market (renegotiations, bonuses, cuts).
    if (pl.club[i] >= 0) pl.wage[i] += (pl.value[i] * 0.1 - pl.wage[i]) * 0.3;
    // Retirement.
    const quit = age >= 38 || (age >= 33 && rng.chance(0.18 + 0.12 * (age - 33))) || (age >= 30 && pl.club[i] < 0 && rng.chance(0.5));
    if (quit) {
      if (pl.career[i] >= 150 || pl.skill[i] >= 80) {
        const s = club ? sim.settlements[club.city] : null;
        sim.events.news(sim.day, 'sport', `${pl.name(i)} anuncia a aposentadoria aos ${Math.floor(age)} anos, com ${pl.career[i]} gols na carreira${pl.caps[i] > 0 ? ` e ${pl.caps[i]} jogos pela seleção de ${sim.polities[pl.nat[i]]?.name ?? ''}` : ''}.`, s ? s.x : 0, s ? s.y : 0, 0, { country: pl.nat[i], headline: `${pl.name(i)} se aposenta`, category: 'esportes' });
      }
      pl.remove(i);
      continue;
    }
    // Contracts: most are renewed, some players leave.
    if (pl.club[i] >= 0 && pl.contract[i] <= sim.day + 60) {
      if (rng.chance(0.75)) {
        pl.contract[i] = sim.day + (1 + rng.int(4)) * DAYS_PER_YEAR;
        pl.wage[i] = pl.value[i] * 0.1;
      } else {
        const c = fs.clubs[pl.club[i]];
        if (c) note(c, sim.day, `${pl.name(i)} sai ao fim do contrato.`);
        pl.club[i] = -1;
      }
    }
  }
}

/** The transfer window: rich clubs buy the players they need, at home and abroad. */
function transferWindow(sim: Simulation): void {
  const fs = sim.football;
  const pl = fs.players;
  const rng = sim.rng;
  const idx = squads(fs);
  const buyers = fs.clubs.filter((c) => c.alive && c.budget > 0).sort((a, b) => b.budget - a.budget || a.id - b.id);
  // The market: players under contract, sampled by ability.
  const market: number[] = [];
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && pl.club[i] >= 0 && ageOf(sim, fs, i) < 33) market.push(i);
  if (market.length === 0) return;
  let deals = 0;
  let failedNews = 0;
  // Clubs in debt sell their most expensive players (or let them go) until the wages fit the income.
  for (const seller of fs.clubs.filter((c) => c.alive && c.budget < 0).sort((a, b) => a.budget - b.budget || a.id - b.id)) {
    for (let k = 0; k < 4; k++) {
      const mine = idx.get(seller.id) ?? [];
      let bill = 0;
      for (const i of mine) bill += pl.wage[i];
      if (bill <= seller.revenue * 0.8 || mine.length <= 18) break;
      const star = mine.slice().sort((a, b) => pl.wage[b] - pl.wage[a] || pl.uid[a] - pl.uid[b])[0];
      const buyer = buyers.find((b) => b !== seller && b.budget > pl.value[star] * 1.3 && b.reputation >= seller.reputation - 15);
      if (buyer) {
        sell(sim, star, seller, buyer, Math.round(pl.value[star]), idx, true);
        deals++;
      } else {
        pl.club[star] = -1;
        pl.since[star] = sim.day;
        idx.set(seller.id, mine.filter((i) => i !== star));
        note(seller, sim.day, `Rescinde com ${pl.name(star)} para cortar custos.`);
      }
    }
  }
  for (const c of buyers.slice(0, 160)) {
    const mine = idx.get(c.id) ?? [];
    const lineup = lineupOf(fs, mine);
    let weakest = -1;
    for (const i of lineup) if (weakest < 0 || pl.skill[i] < pl.skill[weakest]) weakest = i;
    if (weakest < 0) continue;
    const pos = pl.pos[weakest];
    const need = pl.skill[weakest] + 3;
    let target = -1;
    let ask = 0;
    for (let t = 0; t < 70; t++) {
      const i = market[rng.int(market.length)];
      if (!pl.alive[i] || pl.club[i] === c.id || pl.club[i] < 0 || pl.pos[i] !== pos || pl.skill[i] < need) continue;
      const seller = fs.clubs[pl.club[i]];
      if (!seller || seller.reputation > c.reputation + 5) continue;
      const starter = lineupOf(fs, idx.get(seller.id) ?? []).includes(i);
      const price = pl.value[i] * (seller.budget < 0 ? 1 : 1.1 + (starter ? 0.4 : 0) + (seller.budget > c.budget ? 0.2 : 0));
      if (target < 0 || pl.skill[i] > pl.skill[target]) {
        target = i;
        ask = price;
      }
    }
    if (target < 0) continue;
    const seller = fs.clubs[pl.club[target]];
    const offer = Math.min((c.budget - 0.3 * c.revenue) * 0.5, pl.value[target] * 1.6);
    if (offer < ask * 0.92) {
      if (failedNews < 2 && ask > fs.record * 0.6 && fs.record > 0 && rng.chance(0.15)) {
        failedNews++;
        const s = sim.settlements[c.city];
        sim.events.news(sim.day, 'sport', `Fracassa a negociação entre ${c.name} e ${seller.name} por ${pl.name(target)}: o clube vendedor pediu Int$ ${money(ask)}.`, s ? s.x : 0, s ? s.y : 0, 0, { country: c.country, headline: `Negociação por ${pl.name(target)} fracassa`, category: 'esportes' });
      }
      continue;
    }
    const fee = Math.round(Math.min(offer, (ask + offer) / 2));
    sell(sim, target, seller, c, fee, idx, false);
    if (++deals > 400) break;
  }
}

/** A transfer: the fee changes hands, the player changes club (and, maybe, country). */
function sell(sim: Simulation, i: number, seller: Club, buyer: Club, fee: number, idx: Map<number, number[]>, forced: boolean): void {
  const fs = sim.football;
  const pl = fs.players;
  const age = ageOf(sim, fs, i);
  buyer.budget -= fee;
  seller.budget += fee;
  idx.set(seller.id, (idx.get(seller.id) ?? []).filter((x) => x !== i));
  const mine = idx.get(buyer.id) ?? [];
  mine.push(i);
  idx.set(buyer.id, mine);
  pl.club[i] = buyer.id;
  pl.since[i] = sim.day;
  pl.contract[i] = sim.day + (2 + sim.rng.int(4)) * DAYS_PER_YEAR;
  pl.value[i] = playerValue(pl.skill[i], age, pl.pot[i], marketScale(sim, buyer.country));
  pl.wage[i] = Math.max(pl.wage[i], pl.value[i] * 0.1);
  const t: Transfer = { day: sim.day, uid: pl.uid[i], name: pl.name(i), pos: pl.pos[i], age: Math.floor(age), from: seller.id, to: buyer.id, fee };
  fs.transfers.push(t);
  if (fs.transfers.length > 400) fs.transfers.shift();
  note(buyer, sim.day, `Contrata ${t.name} (${seller.name}) por Int$ ${money(fee)}.`);
  note(seller, sim.day, `${forced ? 'Endividado, vende' : 'Vende'} ${t.name} ao ${buyer.name} por Int$ ${money(fee)}.`);
  const record = fee > fs.record;
  if (record) fs.record = fee;
  const abroad = seller.country !== buyer.country;
  // The press follows the big deals: records, the most expensive of each league, stars going abroad.
  const big = fee >= leagueIncome(sim, buyer.country) * 0.25;
  if (record || big || (abroad && fee >= leagueIncome(sim, seller.country) * 0.1)) {
    const s = sim.settlements[buyer.city];
    sim.events.news(sim.day, 'sport', `${record && fs.transfers.length > 20 ? 'Transferência mais cara da história: ' : ''}O ${buyer.name}${abroad ? ` (${sim.polities[buyer.country]?.name ?? ''})` : ''} contrata ${t.name}, ${['goleiro', 'defensor', 'meio-campista', 'atacante'][t.pos]} de ${t.age} anos, do ${seller.name}${abroad ? ` (${sim.polities[seller.country]?.name ?? ''})` : ''} por Int$ ${money(fee)}${forced ? '; o clube vendedor precisava pagar dívidas' : ''}.`, s ? s.x : 0, s ? s.y : 0, record ? 2 : 1, { country: buyer.country, headline: `${buyer.short} contrata ${t.name}`, category: 'esportes' });
  }
}

function money(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} bi`;
  if (v >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (v >= 1e3) return `${Math.round(v / 1e3).toLocaleString('pt-BR')} mil`;
  return Math.round(v).toLocaleString('pt-BR');
}

/** Every club ends the window with a full squad: academy youngsters, free agents, local amateurs. */
function fillSquads(sim: Simulation): void {
  const fs = sim.football;
  const pl = fs.players;
  const rng = sim.rng;
  const idx = squads(fs);
  // Free agents by position, best first.
  const free: number[][] = [[], [], [], []];
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && pl.club[i] < 0) free[pl.pos[i]].push(i);
  for (const f of free) f.sort((a, b) => pl.skill[b] - pl.skill[a] || pl.uid[a] - pl.uid[b]);
  for (const c of fs.clubs) {
    if (!c.alive) continue;
    const mine = idx.get(c.id) ?? [];
    const level = divisionLevel(sim, c.country, c.division);
    // The academy: one or two youngsters a year.
    const youth = 1 + (c.budget > 0 && rng.chance(0.5) ? 1 : 0);
    for (let k = 0; k < youth; k++) {
      const pos = rng.weighted(SQUAD);
      mine.push(newPlayer(sim, c.country, pos, 17 + rng.int(2), level - 14 + rng.gauss() * 6, c.id));
    }
    for (let pos = 0; pos < 4; pos++) {
      let have = mine.filter((i) => pl.pos[i] === pos).length;
      while (have < SQUAD[pos]) {
        const f = c.budget > 0 ? free[pos].findIndex((i) => pl.skill[i] <= level + 8 && pl.alive[i] && pl.club[i] < 0) : -1;
        let i: number;
        if (f >= 0 && rng.chance(0.7)) {
          i = free[pos][f];
          free[pos].splice(f, 1);
          pl.club[i] = c.id;
          pl.since[i] = sim.day;
          pl.contract[i] = sim.day + (1 + rng.int(3)) * DAYS_PER_YEAR;
          pl.wage[i] = pl.value[i] * 0.09;
        } else i = newPlayer(sim, c.country, pos, 19 + rng.int(9), level - 6 + rng.gauss() * 5, c.id);
        mine.push(i);
        have++;
      }
      // Too many at a position: the worst leave.
      const list = mine.filter((i) => pl.pos[i] === pos).sort((a, b) => pl.skill[a] - pl.skill[b] || pl.uid[a] - pl.uid[b]);
      while (list.length > SQUAD[pos] + 2) {
        const i = list.shift() as number;
        pl.club[i] = -1;
        mine.splice(mine.indexOf(i), 1);
      }
    }
    idx.set(c.id, mine);
  }
  // Free agents nobody wants for two years leave the game.
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && pl.club[i] < 0 && sim.day - pl.since[i] > DAYS_PER_YEAR * 2) pl.remove(i);
}

// ───────────────────────────── clubs: founding, moving ─────────────────────────────

function foundClub(sim: Simulation, p: Polity, city: Settlement, established: boolean): Club {
  const fs = sim.football;
  const rng = sim.rng;
  const { name, short } = clubName(sim, fs, city);
  const div = established ? 0 : 3;
  const c1 = rng.pick(CLUB_COLORS);
  let c2 = rng.pick(CLUB_COLORS);
  if (c2 === c1) c2 = [255, 255, 255];
  const club: Club = {
    id: fs.clubs.length,
    name,
    short,
    country: p.id,
    city: city.id,
    founded: established ? sim.day - rng.int(80 * DAYS_PER_YEAR) : sim.day,
    alive: true,
    closed: 0,
    colors: [c1, c2],
    division: div,
    stadium: { name: rng.chance(0.5) ? `Estádio ${city.name}` : rng.chance(0.5) ? `Arena ${short}` : `Estádio Municipal de ${city.name}`, capacity: Math.round(clamp((city.population() * (nationOf(fs, p.id)?.popularity ?? 0.3) * (established ? 0.1 : 0.03)) / Math.sqrt(1 + fs.clubs.filter((c) => c.alive && c.city === city.id).length), 2000, 60000) / 500) * 500, built: sim.day },
    fans: 0,
    budget: established ? leagueIncome(sim, p.id) * (0.3 + 0.4 * rng.float()) : leagueIncome(sim, p.id) * 0.05,
    revenue: 0,
    wages: 0,
    reputation: established ? 30 + rng.int(40) : 15 + rng.int(10),
    coach: { name: personName(sim, p.id), since: sim.day, skill: clamp(45 + rng.gauss() * 15, 20, 95) },
    titles: 0,
    history: [],
    st: { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 },
    debtSeasons: 0,
  };
  fs.clubs.push(club);
  note(club, sim.day, `Fundado em ${city.name}.`);
  // A first squad.
  const level = divisionLevel(sim, p.id, established ? 0 : 3);
  const q = established ? (club.reputation - 50) / 6 : 0;
  for (let pos = 0; pos < 4; pos++) for (let k = 0; k < SQUAD[pos]; k++) newPlayer(sim, p.id, pos, 18 + rng.int(15), level + q + rng.gauss() * 6, club.id);
  resetSides(fs);
  return club;
}

/** Clubs a town can hold: one per small town, more in big cities. */
function cityRoom(s: Settlement): number {
  const pop = s.urbanPop();
  return pop < 1500 ? 0 : clamp(Math.floor(pop / 6000), 1, 10);
}

/**
 * How many clubs a country's football sustains: where the game is popular, the full pyramid
 * (Série A, B and C with 20 clubs and the Divisão de Acesso with 10), as far as its towns allow.
 */
function clubTarget(sim: Simulation, p: Polity, n: NationFootball): number {
  let room = 0;
  for (const s of cities(sim, p)) room += cityRoom(s);
  // Living Population mode: a small country of a few thousand people has one league of clubs.
  const max = sim.config.living.enabled ? 12 : MAX_CLUBS;
  const want = n.popularity >= 0.3 ? max : Math.round((Math.min(20, max) * n.popularity) / 0.3);
  return clamp(Math.min(want, room), 4, max);
}

/** New clubs where the game is popular and cities have none (or room for another). */
function growClubs(sim: Simulation, p: Polity, n: NationFootball, established: boolean): void {
  const fs = sim.football;
  const have = clubsOf(fs, p.id);
  const target = clubTarget(sim, p, n);
  let missing = target - have.length;
  if (missing <= 0) return;
  if (!established) missing = Math.min(missing, 8);
  const list = cities(sim, p).filter((s) => s.urbanPop() >= 1500);
  if (list.length === 0) return;
  const count = new Map<number, number>();
  for (const c of have) count.set(c.city, (count.get(c.city) ?? 0) + 1);
  for (let k = 0; k < missing; k++) {
    // The city with the most people per club.
    let best: Settlement | null = null;
    let bestScore = 0;
    for (const s of list) {
      if ((count.get(s.id) ?? 0) >= cityRoom(s)) continue;
      const score = s.population() / (1 + (count.get(s.id) ?? 0)) / (1 + 2 * (count.get(s.id) ?? 0));
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (!best) break;
    const club = foundClub(sim, p, best, established);
    count.set(best.id, (count.get(best.id) ?? 0) + 1);
    if (!established) {
      sim.events.news(sim.day, 'sport', `Fundado em ${best.name} o ${club.name}, que estreia na ${DIVISION_NAMES[Math.min(3, divisionCount(fs, p.id))]} de ${p.name}.`, best.x, best.y, 0, { country: p.id, headline: `Nasce o ${club.name}`, category: 'esportes' });
    }
  }
}

function divisionCount(fs: FootballState, country: number): number {
  const n = clubsOf(fs, country).length;
  let k = 0;
  let total = 0;
  while (k < DIV_SIZE.length && total < n) total += DIV_SIZE[k++];
  return Math.max(0, k - 1);
}

/** Clubs of dying towns, or deep in debt, move to big cities without a club. */
function relocations(sim: Simulation, p: Polity): void {
  const fs = sim.football;
  const rng = sim.rng;
  const list = cities(sim, p);
  const count = new Map<number, number>();
  for (const c of clubsOf(fs, p.id)) count.set(c.city, (count.get(c.city) ?? 0) + 1);
  const empty = list.find((s) => s.urbanPop() > 50000 && (count.get(s.id) ?? 0) < cityRoom(s) / 2);
  if (!empty) return;
  for (const c of clubsOf(fs, p.id)) {
    const s = sim.settlements[c.city];
    const small = !s || !s.alive || s.urbanPop() < 3000 || s.polity !== p.id;
    if (!(small || (c.budget < 0 && c.debtSeasons > 0)) || !rng.chance(small ? 0.6 : 0.15)) continue;
    const from = s ? s.name : cityName(sim, c.city);
    c.city = empty.id;
    c.stadium = { name: `Arena ${empty.name}`, capacity: Math.max(c.stadium.capacity, 15000), built: sim.day };
    note(c, sim.day, `Muda-se de ${from} para ${empty.name}.`);
    sim.events.news(sim.day, 'sport', `O ${c.name} deixa ${from} e se muda para ${empty.name}, onde ganha um novo estádio.`, empty.x, empty.y, 0, { country: p.id, headline: `${c.short} muda de cidade`, category: 'esportes' });
    return;
  }
}

/** Clubs whose city now belongs to another country play in that country's league. */
function borders(sim: Simulation): void {
  const fs = sim.football;
  for (const c of fs.clubs) {
    if (!c.alive) continue;
    const s = sim.settlements[c.city];
    if (!s || !s.alive) {
      bankrupt(sim, c);
      continue;
    }
    if (s.polity !== c.country && sim.polities[s.polity]?.alive && nationOf(fs, s.polity)) {
      c.country = s.polity;
      c.division = 3;
      note(c, sim.day, `Passa a disputar o campeonato de ${sim.polities[s.polity].name}.`);
    }
  }
}

// ───────────────────────────── birth and spread of the game ─────────────────────────────

/** Yearly: invention, spread, popularity, new clubs, moves, national team ratings. */
export function footballYearly(sim: Simulation): void {
  const fs = sim.football;
  const rng = sim.rng;
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
  if (fs.invented < 0) {
    const cand = states.filter((p) => eraOfCountry(sim, p) >= 9 && cities(sim, p).some((s) => s.urbanPop() >= 20000));
    if (cand.length === 0 || !rng.chance(0.3)) return;
    const k = rng.weighted(cand.map((p) => Math.sqrt(cities(sim, p)[0]?.population() ?? 1)));
    const p = cand[Math.max(0, k)];
    const city = cities(sim, p)[0];
    fs.invented = sim.day;
    fs.inventor = p.id;
    fs.nations[String(p.id)] = { since: sim.day, popularity: 0.15, titles: 0, league: 0, hosted: [], history: [], rating: 0 };
    sim.events.news(sim.day, 'sport', `Operários de ${city.name}, em ${polityDisplayName(p)}, criam um novo jogo: duas equipes de onze disputam uma bola com os pés. Nasce o futebol.`, city.x, city.y, 2, { country: p.id, headline: 'Nasce o futebol', category: 'esportes' });
    return;
  }
  // Spread along trade, alliances, borders and shared cultures.
  for (const p of states) {
    if (nationOf(fs, p.id) || eraOfCountry(sim, p) < 9) continue;
    let from: Polity | null = null;
    for (const key of Object.keys(fs.nations)) {
      const o = sim.polities[Number(key)];
      if (!o || !o.alive) continue;
      const r = sim.relations.get(relKey(p.id, o.id));
      const near = sim.countryNeighbors.get(p.id)?.has(o.id) ?? false;
      if ((r && (r.trade || r.alliance)) || near || o.culture === p.culture) {
        from = o;
        break;
      }
    }
    if (!rng.chance(from ? 0.3 : 0.03)) continue;
    fs.nations[String(p.id)] = { since: sim.day, popularity: 0.1, titles: 0, league: 0, hosted: [], history: [], rating: 0 };
    const cap = sim.settlements[p.capital];
    if (cap) sim.events.news(sim.day, 'sport', `O futebol chega a ${polityDisplayName(p)}${from ? `, trazido por marinheiros, comerciantes e estudantes de ${from.name}` : ''}; os primeiros times surgem em ${cap.name}.`, cap.x, cap.y, 1, { country: p.id, headline: `O futebol chega a ${p.name}`, category: 'esportes' });
  }
  borders(sim);
  for (const key of Object.keys(fs.nations)) {
    const p = sim.polities[Number(key)];
    const n = fs.nations[key];
    if (!p || !p.alive) continue;
    // Popularity grows with cities, schooling, radio and television — and with victories.
    const cap = sim.settlements[p.capital];
    let urban = 0;
    let pop = 0;
    for (const s of cities(sim, p)) {
      pop += s.population();
      if (s.urbanPop() >= 20000) urban += s.population();
    }
    const media = cap ? (cap.tech[Tech.RADIO] ? 0.12 : 0) + (cap.tech[Tech.INTERNET] ? 0.08 : 0) : 0;
    const taste = (hash32(p.id * 31 + 7) % 1000) / 1000 - 0.5;
    const target = clamp01(0.25 + 0.35 * (urban / Math.max(1, pop)) + media + 0.25 * taste + Math.min(0.15, n.titles * 0.04));
    n.popularity = clamp01(n.popularity + (target - n.popularity) * 0.12);
    growClubs(sim, p, n, false);
    relocations(sim, p);
    updateFans(sim, p, n);
  }
  ratings(sim);
  planCups(sim, Math.floor(sim.day / DAYS_PER_YEAR) + 1);
}

/** Fans of each club: the city's people who follow football, shared by reputation (and titles). */
function updateFans(sim: Simulation, p: Polity, n: NationFootball): void {
  const byCity = new Map<number, Club[]>();
  for (const c of clubsOf(sim.football, p.id)) {
    let a = byCity.get(c.city);
    if (!a) byCity.set(c.city, (a = []));
    a.push(c);
  }
  for (const [cityId, list] of byCity) {
    const s = sim.settlements[cityId];
    const people = s ? s.population() : 0;
    let rep = 0;
    for (const c of list) rep += c.reputation;
    for (const c of list) c.fans = Math.round(people * n.popularity * 0.6 * (c.reputation / Math.max(1, rep)) + c.titles * 2000 * n.popularity);
  }
}

/** Strength of each national team: its best eleven (by position), wherever they play. */
function ratings(sim: Simulation): Map<number, Side> {
  const fs = sim.football;
  const pl = fs.players;
  const by = new Map<number, number[]>();
  for (let i = 0; i < pl.hi; i++) {
    if (!pl.alive[i]) continue;
    let a = by.get(pl.nat[i]);
    if (!a) by.set(pl.nat[i], (a = []));
    a.push(i);
  }
  const out = new Map<number, Side>();
  for (const key of Object.keys(fs.nations)) {
    const id = Number(key);
    const list = by.get(id) ?? [];
    const side = sideFrom(fs, lineupOf(fs, list), 60);
    out.set(id, side);
    fs.nations[key].rating = list.length >= 11 ? Math.round((side.att + side.def) / 2) : 0;
  }
  return out;
}

// ───────────────────────────── the World Cup ─────────────────────────────

function cupOf(fs: FootballState, year: number): WorldCup | null {
  return fs.cups.find((c) => c.year === year) ?? null;
}

/** Countries bid for the next World Cups; the best bid wins (nobody hosts twice within 20 years). */
function planCups(sim: Simulation, year: number): void {
  const fs = sim.football;
  const nations = Object.keys(fs.nations).map(Number).filter((id) => sim.polities[id]?.alive && fs.nations[String(id)].league > 0);
  if (nations.length < 4) return;
  // The next cup year at least two years away.
  let next = year + 1;
  while (next % 4 !== 2 || next - year < 2) next++;
  if (cupOf(fs, next)) return;
  const bids: { country: number; score: number }[] = [];
  for (const id of nations) {
    const p = sim.polities[id];
    if (sim.warStatus(id) !== 0) continue;
    const last = fs.nations[String(id)].hosted;
    if (last.some((y) => next - y < 20)) continue;
    const stadiums = clubsOf(fs, id).map((c) => c.stadium.capacity).sort((a, b) => b - a).slice(0, 8);
    let seats = 0;
    for (const v of stadiums) seats += v;
    const big = cities(sim, p).filter((s) => s.urbanPop() > 100000).length;
    const score =
      0.3 * Math.min(1, Math.log10(Math.max(1e8, p.eco.gdp)) / 13) +
      0.2 * p.eco.infrastructure +
      0.2 * Math.min(1, seats / 300000) +
      0.15 * (1 - p.unrest) +
      0.15 * Math.min(1, big / 6) +
      0.05 * sim.rng.float();
    bids.push({ country: id, score });
  }
  if (bids.length === 0) return;
  bids.sort((a, b) => b.score - a.score);
  const host = sim.polities[bids[0].country];
  const n = fs.nations[String(host.id)];
  n.hosted.push(next);
  // Host cities: the biggest, whose stadiums are expanded or built.
  const hostCities = cities(sim, host).slice(0, 6);
  const cost = host.eco.gdp * 0.003;
  host.eco.debt += cost;
  for (const s of hostCities) {
    const club = clubsOf(fs, host.id).filter((c) => c.city === s.id).sort((a, b) => b.stadium.capacity - a.stadium.capacity)[0];
    if (club) club.stadium.capacity = Math.max(club.stadium.capacity, 45000);
    else fs.arenas.push({ city: s.id, name: `Arena ${s.name}`, capacity: 45000, built: sim.day, country: host.id });
  }
  const cup: WorldCup = {
    year: next, host: host.id, cities: hostCities.map((s) => s.id), candidates: bids.slice(0, 6), chosen: sim.day, teams: [], groups: [], matches: [],
    champion: -1, runnerUp: -1, third: -1, scorer: null, scorers: {}, cost, income: 0, status: 'escolhida',
  };
  fs.cups.push(cup);
  const cap = sim.settlements[host.capital];
  const rivals = bids.slice(1, 3).map((b) => sim.polities[b.country]?.name).filter(Boolean);
  if (cap) sim.events.news(sim.day, 'sport', `${polityDisplayName(host)} vence a disputa e vai sediar a Copa do Mundo do ano ${yearText(yearLabel(next))}${rivals.length ? `, superando ${rivals.join(' e ')}` : ''}. O país investirá Int$ ${money(cost)} em estádios e infraestrutura em ${hostCities.length} cidades.`, cap.x, cap.y, 2, { country: host.id, headline: `${host.name} sediará a Copa de ${yearText(yearLabel(next))}`, category: 'esportes' });
}

function worldCupDay(sim: Simulation, year: number, doy: number): void {
  const fs = sim.football;
  const cup = cupOf(fs, year);
  if (!cup || cup.status === 'encerrada' || cup.status === 'cancelada') return;
  if (doy === CUP.qualifiers) qualify(sim, cup);
  else if (cup.status === 'em andamento') {
    const g = CUP.groups.indexOf(doy);
    if (g >= 0) groupDay(sim, cup, g);
    const k = CUP.knockout.indexOf(doy);
    if (k >= 0) knockoutDay(sim, cup, k);
  }
}

/** National teams of the running World Cup (derived from the players; rebuilt after a load). */
const cupSides = new WeakMap<FootballState, Map<number, Side>>();

function teamSide(sim: Simulation, id: number): Side {
  let m = cupSides.get(sim.football);
  if (!m) cupSides.set(sim.football, (m = ratings(sim)));
  return m.get(id) ?? sideFrom(sim.football, [], 50);
}

function cupMatch(sim: Simulation, cup: WorldCup, stage: string, a: number, b: number, knockout: boolean): CupMatch {
  const adv = a === cup.host ? 1.15 : b === cup.host ? 1 / 1.15 : 1;
  const sa = teamSide(sim, a);
  const sb = teamSide(sim, b);
  let [ga, gb] = playMatch(sim, sa, sb, adv, cup.scorers);
  const m: CupMatch = { stage, a, b, ga, gb, day: sim.day };
  if (knockout && ga === gb) {
    // Extra time, then penalties.
    const [ea, eb] = playMatch(sim, { ...sa, att: sa.att * 0.7 }, { ...sb, att: sb.att * 0.7 }, adv, cup.scorers);
    ga += ea;
    gb += eb;
    m.ga = ga;
    m.gb = gb;
    if (ga === gb) {
      let pa = 0;
      let pb = 0;
      for (let k = 0; k < 5; k++) {
        if (sim.rng.chance(0.75)) pa++;
        if (sim.rng.chance(0.75)) pb++;
      }
      while (pa === pb) {
        if (sim.rng.chance(0.72)) pa++;
        if (sim.rng.chance(0.72)) pb++;
      }
      m.pens = [pa, pb];
    }
  }
  // Caps for the players of both teams.
  const pl = sim.football.players;
  for (const i of [...sa.lineup, ...sb.lineup]) pl.caps[i] = Math.min(65535, pl.caps[i] + 1);
  cup.matches.push(m);
  return m;
}

function winnerOf(m: CupMatch): number {
  if (m.ga !== m.gb) return m.ga > m.gb ? m.a : m.b;
  return m.pens && m.pens[0] > m.pens[1] ? m.a : m.b;
}

/** Qualifiers by region, then the draw of the groups. */
function qualify(sim: Simulation, cup: WorldCup): void {
  const fs = sim.football;
  cupSides.set(fs, ratings(sim));
  const eligible = Object.keys(fs.nations).map(Number).filter((id) => sim.polities[id]?.alive && fs.nations[String(id)].rating > 0);
  if (!eligible.includes(cup.host) && sim.polities[cup.host]?.alive && fs.nations[String(cup.host)]) eligible.push(cup.host);
  const host = sim.polities[cup.host];
  if (eligible.length < 4 || !host || !host.alive) {
    cup.status = 'cancelada';
    const cap = host ? sim.settlements[host.capital] : null;
    sim.events.news(sim.day, 'sport', `A Copa do Mundo do ano ${yearText(yearLabel(cup.year))} é cancelada${host && !host.alive ? `: ${host.name} deixou de existir` : ': não há seleções suficientes'}.`, cap ? cap.x : 0, cap ? cap.y : 0, 1, { headline: `Copa de ${yearText(yearLabel(cup.year))} cancelada`, category: 'esportes' });
    return;
  }
  // 32 teams in 8 groups of four … down to 4 teams in one group (groups of three for 12 and 6).
  const size = eligible.length >= 32 ? 32 : eligible.length >= 16 ? 16 : eligible.length >= 12 ? 12 : eligible.length >= 8 ? 8 : eligible.length >= 6 ? 6 : 4;
  let teams: number[];
  if (eligible.length <= size) teams = eligible.slice();
  else {
    // Qualifiers: regions are the continents (landmasses) of the capitals; groups of up to six play home and away.
    const region = (id: number): number => {
      const cap = sim.settlements[sim.polities[id].capital];
      if (!cap || !sim.landmass) return 0;
      return sim.landmass[Math.floor(cap.y) * sim.world.w + Math.floor(cap.x)] ?? 0;
    };
    const byRegion = new Map<number, number[]>();
    for (const id of eligible) {
      if (id === cup.host) continue;
      const r = region(id);
      let a = byRegion.get(r);
      if (!a) byRegion.set(r, (a = []));
      a.push(id);
    }
    const ranked: { id: number; place: number; pts: number; gd: number }[] = [];
    for (const list of byRegion.values()) {
      list.sort((a, b) => fs.nations[String(b)].rating - fs.nations[String(a)].rating || a - b);
      const groups = Math.max(1, Math.ceil(list.length / 6));
      const gs: number[][] = Array.from({ length: groups }, () => []);
      list.forEach((id, k) => gs[Math.floor(k / groups) % 2 === 0 ? k % groups : groups - 1 - (k % groups)].push(id));
      for (const g of gs) {
        const pts = new Map<number, [number, number]>();
        for (const id of g) pts.set(id, [0, 0]);
        for (let i = 0; i < g.length; i++) {
          for (let j = 0; j < g.length; j++) {
            if (i === j) continue;
            const [ga, gb] = playMatch(sim, teamSide(sim, g[i]), teamSide(sim, g[j]), 1.12);
            const a = pts.get(g[i]) as [number, number];
            const b = pts.get(g[j]) as [number, number];
            a[0] += ga > gb ? 3 : ga === gb ? 1 : 0;
            b[0] += gb > ga ? 3 : ga === gb ? 1 : 0;
            a[1] += ga - gb;
            b[1] += gb - ga;
          }
        }
        const order = g.slice().sort((a, b) => (pts.get(b) as number[])[0] - (pts.get(a) as number[])[0] || (pts.get(b) as number[])[1] - (pts.get(a) as number[])[1] || a - b);
        order.forEach((id, place) => ranked.push({ id, place, pts: (pts.get(id) as number[])[0], gd: (pts.get(id) as number[])[1] }));
      }
    }
    ranked.sort((a, b) => a.place - b.place || b.pts - a.pts || b.gd - a.gd || a.id - b.id);
    teams = [cup.host, ...ranked.slice(0, size - 1).map((r) => r.id)];
    const out = ranked.slice(size - 1).filter((r) => fs.nations[String(r.id)].titles > 0);
    const cap = sim.settlements[host.capital];
    if (out.length > 0 && cap) sim.events.news(sim.day, 'sport', `Eliminatórias: ${out.map((r) => sim.polities[r.id]?.name).join(', ')}, já campe${out.length > 1 ? 'ões' : 'ão'} do mundo, fica${out.length > 1 ? 'm' : ''} fora da Copa de ${yearText(yearLabel(cup.year))}.`, cap.x, cap.y, 1, { headline: 'Zebra nas eliminatórias', category: 'esportes' });
  }
  // The draw: seeds (host and best rated) spread over the groups.
  const ng = size / (size === 12 || size === 6 ? 3 : 4);
  const pots = teams.slice().sort((a, b) => (a === cup.host ? -1 : b === cup.host ? 1 : fs.nations[String(b)].rating - fs.nations[String(a)].rating || a - b));
  const groups: number[][] = Array.from({ length: ng }, () => []);
  // One team of each pot (by rating) in every group.
  for (let k = 0; k < pots.length; k++) groups[k % ng].push(pots[k]);
  cup.teams = teams;
  cup.groups = groups;
  cup.status = 'em andamento';
  const cap = sim.settlements[host.capital];
  if (cap) sim.events.news(sim.day, 'sport', `Definidas as ${size} seleções da Copa do Mundo de ${yearText(yearLabel(cup.year))}, em ${host.name}. Favoritas: ${pots.slice(0, 3).map((id) => sim.polities[id]?.name).join(', ')}.`, cap.x, cap.y, 1, { country: host.id, headline: `Sorteados os grupos da Copa de ${yearText(yearLabel(cup.year))}`, category: 'esportes' });
}

/** Points table of a World Cup group. */
export function groupTable(cup: WorldCup, g: number): { id: number; pts: number; gd: number; gf: number; p: number }[] {
  const ids = cup.groups[g] ?? [];
  const rows = ids.map((id) => ({ id, pts: 0, gd: 0, gf: 0, p: 0 }));
  const at = (id: number) => rows.find((r) => r.id === id);
  for (const m of cup.matches) {
    if (m.stage !== `Grupo ${String.fromCharCode(65 + g)}`) continue;
    const a = at(m.a);
    const b = at(m.b);
    if (!a || !b) continue;
    a.p++;
    b.p++;
    a.gf += m.ga;
    b.gf += m.gb;
    a.gd += m.ga - m.gb;
    b.gd += m.gb - m.ga;
    if (m.ga > m.gb) a.pts += 3;
    else if (m.gb > m.ga) b.pts += 3;
    else {
      a.pts++;
      b.pts++;
    }
  }
  return rows.sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.id - y.id);
}

function groupDay(sim: Simulation, cup: WorldCup, round: number): void {
  const fs = sim.football;
  if (round === 0) cupSides.set(fs, ratings(sim));
  // Round-robin in three matchdays (in groups of three one team rests each day).
  const four = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]][round];
  const three = [[[0, 1]], [[0, 2]], [[1, 2]]][round];
  cup.groups.forEach((g, gi) => {
    for (const [i, j] of g.length === 3 ? three : four) {
      if (g[i] === undefined || g[j] === undefined) continue;
      const m = cupMatch(sim, cup, `Grupo ${String.fromCharCode(65 + gi)}`, g[i], g[j], false);
      // Upsets make the news.
      const ra = fs.nations[String(m.a)]?.rating ?? 0;
      const rb = fs.nations[String(m.b)]?.rating ?? 0;
      const fav = ra >= rb ? m.a : m.b;
      const lost = (fav === m.a && m.gb > m.ga) || (fav === m.b && m.ga > m.gb);
      if (lost && Math.abs(ra - rb) >= 5) {
        const cap = sim.settlements[sim.polities[cup.host]?.capital ?? -1];
        const winner = fav === m.a ? m.b : m.a;
        sim.events.news(sim.day, 'sport', `Zebra na Copa: ${sim.polities[winner]?.name} vence ${sim.polities[fav]?.name} por ${Math.max(m.ga, m.gb)} a ${Math.min(m.ga, m.gb)}.`, cap ? cap.x : 0, cap ? cap.y : 0, 1, { country: winner, headline: `Zebra: ${sim.polities[winner]?.name} bate ${sim.polities[fav]?.name}`, category: 'esportes' });
      }
    }
  });
}

const STAGES: Record<number, string> = { 16: 'Oitavas de final', 8: 'Quartas de final', 4: 'Semifinal', 2: 'Final' };

function knockoutDay(sim: Simulation, cup: WorldCup, k: number): void {
  const fs = sim.football;
  // Who is alive in the knockout: from the groups (first day) or the winners of the last round.
  let alive: number[];
  const ko = cup.matches.filter((m) => !m.stage.startsWith('Grupo') && m.stage !== 'Terceiro lugar');
  if (ko.length === 0) {
    const tables = cup.groups.map((_, g) => groupTable(cup, g));
    if (cup.groups.length === 1) alive = [tables[0][0].id, tables[0][1].id];
    else {
      alive = [];
      for (let g = 0; g < tables.length; g += 2) {
        alive.push(tables[g][0].id, tables[g + 1][1].id, tables[g + 1][0].id, tables[g][1].id);
      }
    }
  } else {
    const lastStage = ko[ko.length - 1].stage;
    if (lastStage === 'Final') return;
    alive = ko.filter((m) => m.stage === lastStage).map(winnerOf);
  }
  if (alive.length < 2) return;
  const stage = STAGES[alive.length] ?? 'Mata-mata';
  if (stage === 'Final') {
    // Third place first (the losers of the semifinals).
    const semis = ko.filter((m) => m.stage === 'Semifinal');
    if (semis.length === 2) {
      const losers = semis.map((m) => (winnerOf(m) === m.a ? m.b : m.a));
      const t = cupMatch(sim, cup, 'Terceiro lugar', losers[0], losers[1], true);
      cup.third = winnerOf(t);
    }
    if (cup.groups.length === 1) cup.third = groupTable(cup, 0)[2]?.id ?? -1;
    const f = cupMatch(sim, cup, 'Final', alive[0], alive[1], true);
    finishCup(sim, cup, f);
    return;
  }
  for (let i = 0; i + 1 < alive.length; i += 2) cupMatch(sim, cup, stage, alive[i], alive[i + 1], true);
  void fs;
  void k;
}

function finishCup(sim: Simulation, cup: WorldCup, f: CupMatch): void {
  const fs = sim.football;
  const champ = winnerOf(f);
  const runner = champ === f.a ? f.b : f.a;
  cup.champion = champ;
  cup.runnerUp = runner;
  cup.status = 'encerrada';
  const n = fs.nations[String(champ)];
  if (n) {
    n.titles++;
    n.popularity = clamp01(n.popularity + 0.05);
  }
  // Top scorer.
  let best = '';
  let goals = 0;
  for (const [uid, g] of Object.entries(cup.scorers)) if (g > goals || (g === goals && uid < best)) {
    best = uid;
    goals = g;
  }
  const pl = fs.players;
  const slot = best ? pl.slotOf(Number(best)) : -1;
  cup.scorer = slot >= 0 ? { uid: Number(best), name: pl.name(slot), country: pl.nat[slot], goals } : null;
  // The host's income: tickets and tourism (taxes on them help the treasury; the economy gets a boost).
  const host = sim.polities[cup.host];
  if (host && host.alive) {
    cup.income = host.eco.gdp * 0.004;
    host.eco.debt = Math.max(0, host.eco.debt - cup.income * 0.3);
    host.eco.event = 3;
  }
  const cap = host ? sim.settlements[host.capital] : null;
  const c = sim.polities[champ];
  const r = sim.polities[runner];
  const score = `${Math.max(f.ga, f.gb)} a ${Math.min(f.ga, f.gb)}${f.pens ? ` (${Math.max(...f.pens)} a ${Math.min(...f.pens)} nos pênaltis)` : ''}`;
  sim.events.news(sim.day, 'sport', `${c?.name ?? '?'} vence ${r?.name ?? '?'} por ${f.pens ? `${f.ga} a ${f.gb} e ${score.split(' (')[1].replace(')', '')}` : score} na final em ${cap ? cap.name : host?.name ?? ''} e conquista a Copa do Mundo do ano ${yearText(yearLabel(cup.year))}${n && n.titles > 1 ? ` — seu ${n.titles}º título` : ' — seu primeiro título'}.${cup.scorer ? ` Artilheiro: ${cup.scorer.name} (${sim.polities[cup.scorer.country]?.name ?? ''}), com ${cup.scorer.goals} gols.` : ''}`, cap ? cap.x : 0, cap ? cap.y : 0, 2, { country: champ, headline: `${c?.name ?? '?'} é campeão da Copa do Mundo`, category: 'esportes' });
  // Kept for the world statistics of earlier versions.
  sim.sports.push({ year: cup.year, kind: 'Copa do Mundo', host: cup.host, winner: champ, second: runner });
  cupSides.delete(fs);
}

// ───────────────────────────── a world that starts in a later era ─────────────────────────────

/** In an industrial or later start, football already exists: nations, clubs and leagues. */
export function bootstrapFootball(sim: Simulation, era: number): void {
  if (era < 9) return;
  const fs = sim.football;
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3 && eraOfCountry(sim, p) >= 9).sort((a, b) => b.eco.gdp - a.eco.gdp);
  if (states.length === 0) return;
  fs.invented = 0;
  fs.inventor = states[0].id;
  for (const p of states) {
    const taste = (hash32(p.id * 31 + 7) % 1000) / 1000 - 0.5;
    const n: NationFootball = { since: era >= 10 ? -70 * DAYS_PER_YEAR : -10 * DAYS_PER_YEAR, popularity: clamp01((era >= 10 ? 0.6 : 0.3) + 0.3 * taste), titles: 0, league: era >= 10 ? 1 : 0, hosted: [], history: [], rating: 0 };
    if (era === 9 && p !== states[0] && sim.rng.chance(0.6)) continue;
    fs.nations[String(p.id)] = n;
    growClubs(sim, p, n, true);
  }
  // Established clubs: the best start in the first division.
  for (const key of Object.keys(fs.nations)) {
    const clubs = clubsOf(fs, Number(key)).sort((a, b) => b.reputation - a.reputation || a.id - b.id);
    let k = 0;
    for (let d = 0; d < DIV_SIZE.length; d++) for (let j = 0; j < DIV_SIZE[d] && k < clubs.length; j++) clubs[k++].division = d;
  }
  for (const key of Object.keys(fs.nations)) {
    const p = sim.polities[Number(key)];
    if (p) updateFans(sim, p, fs.nations[key]);
  }
  ratings(sim);
  planCups(sim, 1);
}

// ───────────────────────────── save ─────────────────────────────

export function serializeFootball(fs: FootballState): Record<string, unknown> {
  return { ...fs, players: fs.players.serialize() };
}

export function restoreFootball(d: Record<string, unknown> | null | undefined): FootballState {
  if (!d) return emptyFootball();
  const fs = { ...emptyFootball(), ...(d as unknown as FootballState) };
  fs.players = Players.restore(d.players as Parameters<typeof Players.restore>[0]);
  return fs;
}

/** Stadiums of a city (clubs and World Cup arenas), largest first: for the map. */
export function stadiumsIn(fs: FootballState, city: number): { name: string; capacity: number; club: number }[] {
  const out: { name: string; capacity: number; club: number }[] = [];
  for (const c of fs.clubs) if (c.alive && c.city === city) out.push({ name: c.stadium.name, capacity: c.stadium.capacity, club: c.id });
  for (const a of fs.arenas) if (a.city === city) out.push({ name: a.name, capacity: a.capacity, club: -1 });
  return out.sort((a, b) => b.capacity - a.capacity);
}
