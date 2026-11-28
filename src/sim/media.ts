import { clamp, clamp01 } from '../core/math';
import { hashFloat } from '../core/rng';
import { DAYS_PER_YEAR, yearLabel, yearOf, yearText } from './Clock';
import { foundCompanyOf, moneyShort, type Company } from './companies';
import type { Polity } from './country';
import { moneyScale } from './living';
import type { Simulation } from './Simulation';
import { Tech, eraOf } from './tech';
import { Job } from './types';

/**
 * Cinema and video games.
 *
 * Entertainment companies become film studios; some technology companies become game studios,
 * and programmers found new ones once computers exist. A studio develops one project at a time:
 * it picks a genre of its era that the public wants, sets a budget it can afford, hires a director
 * and a star (real people of its city), spends for months, then releases. What the work earns
 * follows the studio's reputation, the money put in it, its quality (the talent of the studio, the
 * budget, luck — and the technology of the engine, for games), its marketing, the economies of the
 * countries where it is shown or sold, and the competition of the other releases of the year.
 * Profits and losses go to the company's books; hits grow the studio, flops shrink or sink it.
 * Genres rise and fade with the decades; sequels follow hits; every year the best are awarded.
 */

export const MediaKind = { FILM: 0, GAME: 1 } as const;

interface GenreDef {
  name: string;
  era: number;
  /** Era after which it goes out of fashion (99: never). */
  until: number;
}

export const FILM_GENRES: GenreDef[] = [
  { name: 'Drama', era: 9, until: 99 },
  { name: 'Comédia', era: 9, until: 99 },
  { name: 'Aventura', era: 9, until: 99 },
  { name: 'Faroeste', era: 9, until: 10 },
  { name: 'Musical', era: 9, until: 11 },
  { name: 'Romance', era: 9, until: 99 },
  { name: 'Terror', era: 9, until: 99 },
  { name: 'Documentário', era: 9, until: 99 },
  { name: 'Ação', era: 10, until: 99 },
  { name: 'Ficção científica', era: 10, until: 99 },
  { name: 'Animação', era: 10, until: 99 },
  { name: 'Suspense', era: 10, until: 99 },
  { name: 'Fantasia', era: 10, until: 99 },
  { name: 'Super-heróis', era: 11, until: 99 },
];

export const GAME_GENRES: GenreDef[] = [
  { name: 'Arcade', era: 10, until: 11 },
  { name: 'Plataforma', era: 10, until: 99 },
  { name: 'Esporte', era: 10, until: 99 },
  { name: 'Corrida', era: 10, until: 99 },
  { name: 'Quebra-cabeça', era: 10, until: 99 },
  { name: 'RPG', era: 10, until: 99 },
  { name: 'Estratégia', era: 10, until: 99 },
  { name: 'Tiro', era: 10, until: 99 },
  { name: 'Luta', era: 10, until: 99 },
  { name: 'Simulação', era: 10, until: 99 },
  { name: 'Mundo aberto', era: 11, until: 99 },
  { name: 'Battle royale', era: 11, until: 99 },
];

export interface Work {
  id: number;
  kind: number;
  title: string;
  studio: number;
  country: number;
  genre: string;
  start: number;
  release: number;
  budget: number;
  marketing: number;
  /** Hidden quality 0 … 1 (critics read it). */
  quality: number;
  released: boolean;
  /** 0 … 100. */
  popularity: number;
  /** Audience score 0 … 10. */
  rating: number;
  /** Critics (films) or reviews (games) 0 … 100. */
  critics: number;
  /** Box office (films) or sales revenue (games), Int$. */
  gross: number;
  /** Tickets (films) or copies (games). */
  units: number;
  profit: number;
  director: number;
  star: number;
  platform: string;
  /** Id of the work it continues (sequels), 0 if none. */
  sequelOf: number;
}

export interface StudioInfo {
  company: number;
  kind: number;
  reputation: number;
  talent: number;
  /** Games: technology of the engine 0 … 1. */
  tech: number;
  staff: number;
  hits: number;
  flops: number;
  awards: number;
  since: number;
}

export interface MediaState {
  works: Work[];
  studios: Record<string, StudioInfo>;
  nextId: number;
  /** Public taste for each genre (films then games), ≈0.4 … 2. */
  trends: number[];
  awards: { year: number; film: number; game: number }[];
}

export function emptyMedia(): MediaState {
  return { works: [], studios: {}, nextId: 1, trends: [], awards: [] };
}

function trendOf(sim: Simulation, kind: number, g: number): number {
  const idx = kind === MediaKind.FILM ? g : FILM_GENRES.length + g;
  const t = sim.media.trends[idx];
  return t === undefined ? 1 : t;
}

function eraOfCountry(sim: Simulation, p: Polity | undefined): number {
  const cap = p ? sim.settlements[p.capital] : null;
  return cap ? eraOf(cap.tech) : 0;
}

function countryHas(sim: Simulation, p: Polity | undefined, tech: number): boolean {
  const cap = p ? sim.settlements[p.capital] : null;
  return !!cap && cap.tech[tech] > 0;
}

// ───────────────────────────── titles ─────────────────────────────

const NOUNS_M = ['Segredo', 'Último Verão', 'Vento', 'Caminho', 'Silêncio', 'Império', 'Guardião', 'Sonho', 'Reino', 'Destino', 'Mistério', 'Fogo', 'Herdeiro', 'Viajante', 'Labirinto'];
const NOUNS_F = ['Última Noite', 'Cidade', 'Lenda', 'Promessa', 'Fronteira', 'Tempestade', 'Estrela', 'Batalha', 'Rainha', 'Viagem', 'Sombra', 'Ilha', 'Memória', 'Revolta'];
const GAME_WORDS = ['Galáxia', 'Turbo', 'Dragões', 'Pixel', 'Neon', 'Titãs', 'Cavaleiros', 'Robôs', 'Corsários', 'Fortaleza', 'Lendas', 'Arena', 'Planeta', 'Horizonte'];

function pickWord(list: string[], a: number, b: number): string {
  return list[Math.floor(hashFloat(a, b, 731) * list.length) % list.length];
}

function filmTitle(sim: Simulation, seed: number, place: string, person: string): string {
  const r = Math.floor(hashFloat(seed, 1, 733) * 8);
  switch (r) {
    case 0:
      return `O ${pickWord(NOUNS_M, seed, 2)} de ${place}`;
    case 1:
      return `A ${pickWord(NOUNS_F, seed, 3)}`;
    case 2:
      return person ? `${person.split(' ')[0]} contra o mundo` : `Noite em ${place}`;
    case 3:
      return `Noite em ${place}`;
    case 4:
      return `A ${pickWord(NOUNS_F, seed, 4)} de ${place}`;
    case 5:
      return `O ${pickWord(NOUNS_M, seed, 5)}`;
    case 6:
      return person ? `A história de ${person.split(' ')[0]}` : `O ${pickWord(NOUNS_M, seed, 6)}`;
    default:
      return `Depois de ${place}`;
  }
}

function gameTitle(sim: Simulation, seed: number, place: string, person: string): string {
  const r = Math.floor(hashFloat(seed, 1, 737) * 7);
  const w = pickWord(GAME_WORDS, seed, 2);
  switch (r) {
    case 0:
      return `${w} de ${place}`;
    case 1:
      return `Super ${person ? person.split(' ')[0] : w}`;
    case 2:
      return `${w} Online`;
    case 3:
      return `Império ${w}`;
    case 4:
      return `Corrida em ${place}`;
    case 5:
      return `${w}: A Ascensão`;
    default:
      return `Lendas de ${place}`;
  }
}

const ROMAN = ['', '', ' 2', ' 3', ' 4', ' 5', ' 6', ' 7'];

// ───────────────────────────── studios ─────────────────────────────

function studioOf(sim: Simulation, c: Company): StudioInfo | null {
  return sim.media.studios[String(c.id)] ?? null;
}

/** Entertainment companies are film studios; some tech companies make games. */
function registerStudios(sim: Simulation): void {
  for (const c of sim.companies) {
    if (!c.alive) {
      delete sim.media.studios[String(c.id)];
      continue;
    }
    if (sim.media.studios[String(c.id)]) continue;
    const p = sim.polities[c.country];
    let kind = -1;
    if (c.sector === 10 && countryHas(sim, p, Tech.ELECTRICITY)) kind = MediaKind.FILM;
    else if (c.sector === 11 && countryHas(sim, p, Tech.COMPUTERS) && hashFloat(c.id, 7, 741) < 0.4) kind = MediaKind.GAME;
    if (kind < 0) continue;
    sim.media.studios[String(c.id)] = {
      company: c.id,
      kind,
      reputation: 30 + 20 * hashFloat(c.id, 8, 741),
      talent: clamp(0.35 + 0.3 * hashFloat(c.id, 9, 741) + 0.15 * (c.quality - 1), 0.15, 0.95),
      tech: kind === MediaKind.GAME ? 0.3 + 0.3 * hashFloat(c.id, 10, 741) : 0,
      staff: kind === MediaKind.GAME ? 20 + Math.round(60 * hashFloat(c.id, 11, 741)) : 60 + Math.round(200 * hashFloat(c.id, 11, 741)),
      hits: 0,
      flops: 0,
      awards: 0,
      since: sim.day,
    };
  }
}

/** Programmers found game studios where computers have spread. */
function foundGameStudios(sim: Simulation): void {
  const rng = sim.rng;
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3 || !countryHas(sim, p, Tech.COMPUTERS)) continue;
    let have = 0;
    for (const k in sim.media.studios) {
      const st = sim.media.studios[k];
      if (st.kind === MediaKind.GAME && sim.companies[st.company]?.country === p.id) have++;
    }
    if (have >= 4 || !rng.chance(0.03 * (1 + p.eco.humanCapital))) continue;
    const c = foundCompanyOf(sim, p, 11, p.eco.gdp * 0.0004);
    if (!c) continue;
    const city = sim.settlements[c.hq];
    c.name = `${pickWord(['Estúdio', 'Pixel', 'Neon', 'Lume', 'Nova'], c.id, 1)} ${city ? city.name : p.name} ${pickWord(['Games', 'Interativo', 'Jogos', 'Digital'], c.id, 2)}`;
    sim.media.studios[String(c.id)] = { company: c.id, kind: MediaKind.GAME, reputation: 25, talent: 0.35 + 0.35 * rng.float(), tech: 0.3, staff: 8 + rng.int(15), hits: 0, flops: 0, awards: 0, since: sim.day };
  }
}

// ───────────────────────────── projects ─────────────────────────────

/** Budget range of the era (Int$ of the real economy). */
function budgetRange(kind: number, era: number): [number, number] {
  if (kind === MediaKind.FILM) return era >= 11 ? [3e6, 2.5e8] : era >= 10 ? [8e5, 6e7] : [3e4, 2e6];
  return era >= 11 ? [3e5, 2.5e8] : [2e4, 1.5e7];
}

function personOfCity(sim: Simulation, city: number, job: number, salt: number, not = 0): number {
  const s = sim.settlements[city];
  if (!s) return 0;
  const p = sim.people;
  const list = s.members.filter((i) => p.alive[i] && p.job[i] === job && p.uid[i] !== not);
  if (list.length === 0) return 0;
  return p.uid[list[Math.floor(sim.rng.float() * list.length) % list.length]];
}

function startProject(sim: Simulation, c: Company, st: StudioInfo): void {
  const rng = sim.rng;
  const p = sim.polities[c.country];
  const era = eraOfCountry(sim, p);
  const genres = st.kind === MediaKind.FILM ? FILM_GENRES : GAME_GENRES;
  // What the public wants now (with a taste of the studio's own).
  const weights = genres.map((g, k) => (era >= g.era && era <= g.until ? trendOf(sim, st.kind, k) * (0.6 + hashFloat(c.id, k, 745)) : 0));
  const g = rng.weighted(weights);
  if (g < 0) return;
  const [lo, hi] = budgetRange(st.kind, era);
  const scale = moneyScale(sim);
  const affordable = Math.max(0, c.cash) * 0.6 + c.capacity * 0.25;
  const budget = clamp(affordable * (0.25 + 0.5 * rng.float()) * (0.5 + st.reputation / 100), lo * scale, hi * scale);
  // A hit of the studio may get a sequel.
  const mine = sim.media.works.filter((w) => w.studio === c.id && w.released);
  const hit = mine.filter((w) => w.popularity >= 75 && w.sequelOf === 0 && !sim.media.works.some((o) => o.sequelOf === w.id)).sort((a, b) => b.gross - a.gross)[0];
  const id = sim.media.nextId++;
  const hq = sim.settlements[c.hq];
  const director = personOfCity(sim, c.hq, st.kind === MediaKind.FILM ? Job.ARTIST : Job.PROGRAMMER, id * 3);
  const star = st.kind === MediaKind.FILM ? personOfCity(sim, c.hq, Job.ARTIST, id * 7 + 1, director) : 0;
  let title: string;
  let sequelOf = 0;
  if (hit && rng.chance(0.45)) {
    const n = 2 + sim.media.works.filter((w) => w.sequelOf === hit.id).length;
    title = `${hit.title.replace(/ \d+$/, '')}${ROMAN[Math.min(7, n)]}`;
    sequelOf = hit.id;
  } else {
    // Places and people of the world name the works.
    const places = p ? p.settlements.map((sid) => sim.settlements[sid]?.name).filter(Boolean) as string[] : [];
    const place = places.length > 0 ? places[Math.floor(hashFloat(id, 3, 747) * places.length)] : hq?.name ?? 'Lugar Nenhum';
    const person = star ? sim.nameOfUid(star) : director ? sim.nameOfUid(director) : '';
    title = st.kind === MediaKind.FILM ? filmTitle(sim, id, place, person) : gameTitle(sim, id, place, person);
  }
  const months = st.kind === MediaKind.FILM ? 8 + rng.int(14) + Math.round(Math.log10(1 + budget / (lo * scale)) * 4) : 12 + rng.int(18) + Math.round(Math.log10(1 + budget / (lo * scale)) * 8);
  const platform = st.kind === MediaKind.FILM ? '' : countryHas(sim, p, Tech.AI) ? (rng.chance(0.3) ? 'Realidade virtual' : rng.chance(0.5) ? 'Console' : 'Celular') : era >= 11 ? (rng.chance(0.45) ? 'Celular' : rng.chance(0.6) ? 'Console' : 'Computador') : countryHas(sim, p, Tech.INTERNET) ? (rng.chance(0.6) ? 'Console' : 'Computador') : rng.chance(0.5) ? 'Fliperama' : 'Computador';
  sim.media.works.push({
    id,
    kind: st.kind,
    title,
    studio: c.id,
    country: c.country,
    genre: genres[g].name,
    start: sim.day,
    release: sim.day + months * 30,
    budget: Math.round(budget),
    marketing: Math.round(budget * (0.2 + 0.4 * rng.float())),
    quality: 0,
    released: false,
    popularity: 0,
    rating: 0,
    critics: 0,
    gross: 0,
    units: 0,
    profit: 0,
    director,
    star,
    platform,
    sequelOf,
  });
}

/** Market of a country for a kind of work (Int$ a year): a share of its economy. */
function marketOf(sim: Simulation, p: Polity, kind: number): number {
  if (kind === MediaKind.FILM && !countryHas(sim, p, Tech.ELECTRICITY)) return 0;
  if (kind === MediaKind.GAME && !countryHas(sim, p, Tech.COMPUTERS)) return 0;
  // Cinemas plus television and streaming rights; games grow with the internet.
  const share = kind === MediaKind.FILM ? (countryHas(sim, p, Tech.INTERNET) ? 0.0014 : 0.001) : countryHas(sim, p, Tech.INTERNET) ? 0.0018 : 0.0007;
  return Math.max(0, p.eco.gdp) * share * (p.eco.crisis > 0 ? 0.8 : 1);
}

function release(sim: Simulation, w: Work): void {
  const rng = sim.rng;
  const c = sim.companies[w.studio];
  const st = c ? studioOf(sim, c) : null;
  if (!c || !st) {
    w.released = true;
    return;
  }
  const p = sim.polities[c.country];
  const era = eraOfCountry(sim, p);
  const [lo] = budgetRange(w.kind, era);
  const scale = moneyScale(sim);
  const genres = w.kind === MediaKind.FILM ? FILM_GENRES : GAME_GENRES;
  const g = Math.max(0, genres.findIndex((x) => x.name === w.genre));
  // Quality: the studio's talent, the money put in, the engine (games), and luck.
  const money = clamp(Math.log10(1 + w.budget / (lo * scale)) / 3, 0, 1);
  w.quality = clamp01(st.talent * 0.55 + money * 0.25 + (w.kind === MediaKind.GAME ? st.tech * 0.2 : 0.12) + rng.gauss() * 0.1);
  const interest = trendOf(sim, w.kind, g) * (0.4 + 0.6 * (st.reputation / 100)) * (1 + Math.min(1, w.marketing / Math.max(1, w.budget))) * (w.star ? 1.15 : 1) * (w.sequelOf ? 1.3 : 1);
  const appeal = interest * Math.pow(w.quality, 1.6) * Math.exp(rng.gauss() * 0.55) * 2.6;
  // Every country where it is shown or sold, sharing the year with the other releases.
  let gross = 0;
  for (const q of sim.polities) {
    if (!q.alive || q.stage < 3) continue;
    const market = marketOf(sim, q, w.kind);
    if (market <= 0) continue;
    const reach = q.id === c.country ? 1 : c.branches.includes(q.id) ? 0.6 : 0.08 + 0.25 * (st.reputation / 100);
    let rivals = 0;
    for (const o of sim.media.works) if (o.released && o.kind === w.kind && sim.day - o.release < DAYS_PER_YEAR && (o.country === q.id || reach < 1)) rivals++;
    gross += (market * reach * appeal) / (rivals * 0.25 + 2);
  }
  w.gross = Math.round(gross);
  const price = w.kind === MediaKind.FILM ? (era >= 11 ? 9 : era >= 10 ? 4 : 0.5) : era >= 11 ? 45 : 30;
  w.units = Math.round(gross / Math.max(0.1, price * Math.max(0.05, scale)));
  // Studios keep about half of the box office, two thirds of game sales.
  const revenue = gross * (w.kind === MediaKind.FILM ? 0.55 : 0.68);
  w.profit = Math.round(revenue - w.budget - w.marketing);
  w.critics = Math.round(clamp(w.quality * 100 + rng.gauss() * 8, 5, 99));
  w.rating = Math.round(clamp((0.65 * w.quality + 0.35 * Math.min(1, interest / 1.2)) * 10 + rng.gauss() * 0.6, 1, 10) * 10) / 10;
  w.popularity = Math.round(clamp(28 * Math.log10(1 + (3 * gross) / Math.max(1, w.budget + w.marketing)) + w.critics * 0.35 + (w.sequelOf ? 6 : 0), 1, 100));
  w.released = true;
  w.release = sim.day;
  // The books of the company and the life of the studio.
  c.cash += revenue - w.marketing;
  const hit = w.profit > w.budget * 0.5 && w.popularity >= 60;
  const flop = w.profit < -w.budget * 0.4;
  st.reputation = clamp(st.reputation + (w.critics - 55) * 0.15 + (hit ? 6 : flop ? -6 : 0), 2, 100);
  st.talent = clamp(st.talent + (hit ? 0.02 : flop ? -0.015 : 0.003) + (st.reputation / 100 - st.talent) * 0.05, 0.1, 0.98);
  if (w.kind === MediaKind.GAME && w.profit > 0) st.tech = clamp01(st.tech + 0.04 + Math.min(0.08, w.profit / Math.max(1, c.capacity) * 0.1));
  st.staff = Math.max(5, Math.round(st.staff * (hit ? 1.25 : flop ? 0.75 : 1.04)));
  if (hit) st.hits++;
  if (flop) st.flops++;
  if (!c.products) c.products = [];
  c.products.push(w.title);
  if (c.products.length > 24) c.products.splice(0, c.products.length - 24);
  c.history.push({ day: sim.day, text: `${w.kind === MediaKind.FILM ? 'Lançou o filme' : 'Lançou o jogo'} “${w.title}” (${w.genre}): ${moneyShort(w.gross)} ${w.kind === MediaKind.FILM ? 'de bilheteria' : 'em vendas'}, ${w.profit >= 0 ? 'lucro' : 'prejuízo'} de ${moneyShort(Math.abs(w.profit))}.` });
  if (c.history.length > 40) c.history.splice(0, c.history.length - 40);
  // News: big releases, hits, flops and records.
  const record = !sim.media.works.some((o) => o !== w && o.released && o.kind === w.kind && o.gross >= w.gross);
  const hq = sim.settlements[c.hq];
  const what = w.kind === MediaKind.FILM ? 'filme' : 'jogo';
  const bigBudget = w.budget >= 0.2 * budgetRange(w.kind, era)[1] * scale;
  if (record && sim.media.works.filter((o) => o.kind === w.kind && o.released).length > 5) {
    sim.events.news(sim.day, 'company', `“${w.title}”, da ${c.name}, torna-se ${w.kind === MediaKind.FILM ? 'a maior bilheteria da história' : 'o jogo mais vendido da história'}: ${moneyShort(w.gross)}.`, hq ? hq.x : 0, hq ? hq.y : 0, 2, { company: c.id, country: c.country, category: 'empresas', headline: `Recorde: “${w.title}”` });
  } else if (hit && (bigBudget || w.popularity >= 80)) {
    sim.events.news(sim.day, 'company', `Sucesso: o ${what} “${w.title}” (${w.genre}), da ${c.name}, fatura ${moneyShort(w.gross)} e conquista ${w.kind === MediaKind.FILM ? 'o público' : 'os jogadores'} — nota ${w.critics} da crítica.`, hq ? hq.x : 0, hq ? hq.y : 0, 1, { company: c.id, country: c.country, category: 'empresas', headline: `“${w.title}” é sucesso de ${w.kind === MediaKind.FILM ? 'bilheteria' : 'vendas'}` });
  } else if (flop && bigBudget) {
    sim.events.news(sim.day, 'company', `Fracasso: o ${what} “${w.title}”, da ${c.name}, custou ${moneyShort(w.budget + w.marketing)} e rendeu só ${moneyShort(w.gross)}.`, hq ? hq.x : 0, hq ? hq.y : 0, 1, { company: c.id, country: c.country, category: 'empresas', headline: `“${w.title}” fracassa` });
  }
}

// ───────────────────────────── the month and the year ─────────────────────────────

export function mediaMonthly(sim: Simulation): void {
  registerStudios(sim);
  // Once a quarter (this runs once a month, on a fixed day of it).
  if (Math.floor(sim.day / 30) % 3 === 0) foundGameStudios(sim);
  const busy = new Map<number, number>();
  for (const w of sim.media.works) {
    if (w.released) continue;
    const c = sim.companies[w.studio];
    if (!c || !c.alive) {
      // The studio closed: the project is abandoned.
      w.released = true;
      w.title += ' (cancelado)';
      continue;
    }
    // Production costs are paid month by month.
    const months = Math.max(1, Math.round((w.release - w.start) / 30));
    c.cash -= w.budget / months;
    if (sim.day >= w.release) release(sim, w);
    else busy.set(w.studio, (busy.get(w.studio) ?? 0) + 1);
  }
  for (const k in sim.media.studios) {
    const st = sim.media.studios[k];
    const c = sim.companies[st.company];
    // Big studios run several productions at once.
    if (!c || !c.alive || (busy.get(c.id) ?? 0) >= 1 + Math.floor(st.reputation / 35)) continue;
    // A studio in deep debt makes no new film or game.
    if (c.cash < -c.capacity * 0.5) continue;
    if (sim.rng.chance(st.kind === MediaKind.FILM ? 0.35 : 0.3)) startProject(sim, c, st);
  }
  // Keep the archive bounded: old works of little note are forgotten.
  if (sim.media.works.length > 3000) {
    const keep = sim.media.works.filter((w, i) => i > sim.media.works.length - 2000 || w.popularity >= 70);
    sim.media.works = keep;
  }
}

/** Yearly: tastes drift, and the best film and game of the year are awarded. */
export function mediaYearly(sim: Simulation): void {
  const rng = sim.rng;
  const n = FILM_GENRES.length + GAME_GENRES.length;
  const t = sim.media.trends;
  for (let k = 0; k < n; k++) t[k] = clamp((t[k] ?? 1) * Math.exp(rng.gauss() * 0.12) + (1 - (t[k] ?? 1)) * 0.08, 0.35, 2.2);
  const year = yearOf(sim.day) - 1;
  const from = sim.day - DAYS_PER_YEAR;
  const best = (kind: number): Work | null => {
    let b: Work | null = null;
    for (const w of sim.media.works) if (w.released && w.kind === kind && w.release >= from && (!b || w.critics * 2 + w.popularity > b.critics * 2 + b.popularity)) b = w;
    return b;
  };
  const film = best(MediaKind.FILM);
  const game = best(MediaKind.GAME);
  if (!film && !game) return;
  sim.media.awards.push({ year, film: film ? film.id : 0, game: game ? game.id : 0 });
  if (sim.media.awards.length > 200) sim.media.awards.shift();
  for (const w of [film, game]) {
    if (!w) continue;
    const st = sim.media.studios[String(w.studio)];
    if (st) {
      st.awards++;
      st.reputation = clamp(st.reputation + 5, 0, 100);
    }
  }
  const parts: string[] = [];
  if (film) parts.push(`melhor filme: “${film.title}” (${sim.companies[film.studio]?.name ?? ''})`);
  if (game) parts.push(`jogo do ano: “${game.title}” (${sim.companies[game.studio]?.name ?? ''})`);
  const c = sim.companies[(film ?? game)!.studio];
  const hq = c ? sim.settlements[c.hq] : null;
  sim.events.news(sim.day, 'culture', `Prêmios do ano ${yearText(yearLabel(year))}: ${parts.join('; ')}.`, hq ? hq.x : 0, hq ? hq.y : 0, 1, { company: c?.id, category: 'sociedade', headline: `Os melhores do ano ${yearText(yearLabel(year))} no cinema e nos jogos` });
}

/** Works of a company (for its panel). */
export function worksOf(sim: Simulation, company: number): Work[] {
  return sim.media.works.filter((w) => w.studio === company);
}
