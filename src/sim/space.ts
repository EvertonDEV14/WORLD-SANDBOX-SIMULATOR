import { clamp, clamp01 } from '../core/math';
import { hashFloat } from '../core/rng';
import { DAYS_PER_YEAR } from './Clock';
import { isAutocracy, polityDisplayName, type Polity } from './country';
import { getRelation } from './diplomacy';
import { PFlag } from './People';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { Tech } from './tech';
import { Death, Job, Mem } from './types';

/**
 * The space race.
 *
 * Countries that master rockets and are rich enough found a space agency. Each agency climbs a
 * ladder of missions — the first satellite, communication and weather satellites, a probe to the
 * Moon, the first human in orbit, a space telescope, astronauts on the Moon, a space station,
 * probes to Venus, Mars and the outer planets, a lunar base and, at the very top, a crewed mission
 * to Mars (no crew goes further). Missions cost real money (a share of the economy, larger when a
 * rival has just beaten the country to a "first"), take months to prepare, launch from the
 * country's spaceport and can fail — rockets explode, probes are lost, crews die. Successes bring
 * science (human capital), technology (satellites improve the infrastructure), prestige abroad and
 * the headlines of the century; the space center lists every mission with its outcome.
 */

export const MT = { SAT_FIRST: 0, SAT_COMMS: 1, SAT_WEATHER: 2, PROBE_MOON: 3, CREW_ORBIT: 4, TELESCOPE: 5, CREW_MOON: 6, STATION: 7, PROBE_VENUS: 8, PROBE_MARS: 9, PROBE_OUTER: 10, MOON_BASE: 11, CREW_MARS: 12 } as const;

interface MissionDef {
  name: string;
  objective: string;
  needs: number[];
  /** Cost as a share of the country's yearly GDP (paid from the agency's fund). */
  cost: number;
  /** Chance of failure for a newcomer. */
  risk: number;
  /** Days from launch to the outcome. */
  days: number;
  crew: number;
  prestige: number;
  science: number;
  /** How many a country may fly (1: a one-time achievement). */
  most: number;
  tech?: number;
  first: string;
}

export const MISSIONS: MissionDef[] = [
  { name: 'Primeiro satélite', objective: 'Colocar o primeiro satélite artificial em órbita', needs: [], cost: 0.004, risk: 0.35, days: 1, crew: 0, prestige: 10, science: 2, most: 1, first: 'lança o primeiro satélite artificial da história' },
  { name: 'Satélite de comunicações', objective: 'Transmitir telefone, rádio e TV entre continentes', needs: [MT.SAT_FIRST], cost: 0.002, risk: 0.15, days: 1, crew: 0, prestige: 2, science: 1, most: 6, first: 'põe em órbita o primeiro satélite de comunicações' },
  { name: 'Satélite meteorológico', objective: 'Observar nuvens, tempestades e ciclones do espaço', needs: [MT.SAT_FIRST], cost: 0.002, risk: 0.15, days: 1, crew: 0, prestige: 2, science: 2, most: 3, first: 'lança o primeiro satélite meteorológico' },
  { name: 'Sonda lunar', objective: 'Fotografar e tocar o solo da Lua', needs: [MT.SAT_FIRST], cost: 0.005, risk: 0.4, days: 4, crew: 0, prestige: 8, science: 5, most: 2, first: 'faz a primeira sonda alcançar a Lua' },
  { name: 'Voo tripulado em órbita', objective: 'Levar um ser humano ao espaço e trazê-lo de volta', needs: [MT.SAT_FIRST], cost: 0.01, risk: 0.25, days: 1, crew: 1, prestige: 15, science: 3, most: 2, first: 'leva o primeiro ser humano ao espaço' },
  { name: 'Telescópio espacial', objective: 'Observar o universo acima da atmosfera', needs: [MT.SAT_COMMS], cost: 0.009, risk: 0.15, days: 1, crew: 0, prestige: 8, science: 12, most: 2, first: 'põe em órbita o primeiro telescópio espacial' },
  { name: 'Pouso tripulado na Lua', objective: 'Pousar astronautas na Lua e trazê-los de volta', needs: [MT.CREW_ORBIT, MT.PROBE_MOON], cost: 0.03, risk: 0.3, days: 8, crew: 3, prestige: 30, science: 10, most: 3, first: 'pousa os primeiros seres humanos na Lua' },
  { name: 'Estação espacial', objective: 'Manter uma estação habitada em órbita da Terra', needs: [MT.CREW_ORBIT], cost: 0.02, risk: 0.15, days: 1, crew: 3, prestige: 15, science: 15, most: 1, first: 'monta a primeira estação espacial habitada' },
  { name: 'Sonda a Vênus', objective: 'Estudar a atmosfera de Vênus', needs: [MT.PROBE_MOON], cost: 0.004, risk: 0.35, days: 110, crew: 0, prestige: 5, science: 8, most: 1, first: 'faz a primeira sonda chegar a Vênus' },
  { name: 'Sonda a Marte', objective: 'Pousar um robô em Marte e procurar água', needs: [MT.PROBE_MOON], cost: 0.007, risk: 0.4, days: 210, crew: 0, prestige: 10, science: 12, most: 3, first: 'pousa o primeiro robô em Marte' },
  { name: 'Sonda aos planetas exteriores', objective: 'Visitar Júpiter e Saturno e seguir para fora do Sistema Solar', needs: [MT.PROBE_MARS], cost: 0.006, risk: 0.25, days: 700, crew: 0, prestige: 10, science: 15, most: 1, first: 'manda a primeira sonda aos planetas exteriores' },
  { name: 'Base lunar', objective: 'Manter astronautas vivendo e trabalhando na Lua', needs: [MT.CREW_MOON, MT.STATION], cost: 0.06, risk: 0.25, days: 10, crew: 4, prestige: 25, science: 20, most: 1, tech: Tech.AI, first: 'instala a primeira base permanente na Lua' },
  { name: 'Missão tripulada a Marte', objective: 'Levar humanos a Marte e trazê-los de volta', needs: [MT.MOON_BASE, MT.PROBE_MARS], cost: 0.12, risk: 0.35, days: 520, crew: 4, prestige: 50, science: 30, most: 2, tech: Tech.AI, first: 'leva os primeiros seres humanos a Marte' },
];

export const MissionStatus = { PLANNED: 0, FLYING: 1, SUCCESS: 2, FAILURE: 3, OPERATING: 4 } as const;
export const MISSION_STATUS_NAMES = ['Em preparação', 'Em voo', 'Sucesso', 'Falha', 'Em operação'];

export interface Mission {
  id: number;
  country: number;
  type: number;
  name: string;
  objective: string;
  launch: number;
  arrive: number;
  status: number;
  result: string;
  cost: number;
  crew: number[];
  site: number;
  /** Satellites and stations: day their service ends. */
  until: number;
}

export interface SpaceProgram {
  country: number;
  agency: string;
  /** Name of its rockets and missions. */
  family: string;
  founded: number;
  /** Money set aside (Int$). */
  fund: number;
  /** Yearly budget last set. */
  budget: number;
  science: number;
  prestige: number;
  achieved: number[];
  flown: Record<string, number>;
  launches: number;
  failures: number;
  astronauts: number[];
  deaths: number;
}

export interface SpaceState {
  programs: Record<string, SpaceProgram>;
  missions: Mission[];
  nextId: number;
  /** World firsts: type → { country, day, mission }. */
  firsts: Record<string, { country: number; day: number; mission: number }>;
}

export function emptySpace(): SpaceState {
  return { programs: {}, missions: [], nextId: 1, firsts: {} };
}

/** "Pousar astronautas na Lua" → "pousar astronautas na Lua". */
function lowerFirst(t: string): string {
  return t.charAt(0).toLowerCase() + t.slice(1);
}

const FAMILIES = ['Aurora', 'Fênix', 'Órion', 'Atlas', 'Zênite', 'Hélios', 'Pioneiro', 'Horizonte', 'Ícaro', 'Vega', 'Altair', 'Cosmos', 'Andrômeda', 'Centauro', 'Polaris', 'Titã'];

function capitalOf(sim: Simulation, p: Polity): Settlement | null {
  const s = sim.settlements[p.capital];
  return s && s.alive ? s : null;
}

function knows(sim: Simulation, p: Polity, tech: number): boolean {
  const cap = capitalOf(sim, p);
  return !!cap && cap.tech[tech] > 0;
}

/** The city that launches: the spaceport, else the capital. */
function siteOf(sim: Simulation, p: Polity): Settlement | null {
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s && s.alive && s.landmarks[Landmark.SPACEPORT] > 0) return s;
  }
  return capitalOf(sim, p);
}

function program(sim: Simulation, country: number): SpaceProgram | null {
  return sim.space.programs[String(country)] ?? null;
}

/** Monthly: agencies are founded, money is set aside, missions are prepared, launched and concluded. */
export function spaceMonthly(sim: Simulation): void {
  let biggest = 0;
  for (const p of sim.polities) if (p.alive && p.stage >= 3) biggest = Math.max(biggest, p.eco.gdp);
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3) continue;
    let prog = program(sim, p.id);
    if (!prog) {
      // Only the big economies of the world can afford rockets.
      if (!knows(sim, p, Tech.SPACEFLIGHT) || p.eco.gdp < biggest * 0.2) continue;
      prog = found(sim, p);
    }
    // The budget: a share of the economy, more when a rival has just made history.
    const recentRivalFirst = Object.values(sim.space.firsts).some((f) => f.country !== p.id && sim.day - f.day < 5 * DAYS_PER_YEAR);
    let share = 0.0015 + (recentRivalFirst ? 0.0015 : 0) + (isAutocracy(p.gov) ? 0.0007 : 0) + clamp01(p.eco.dev - 0.5) * 0.002;
    if (p.eco.crisis > 0) share *= 0.5;
    if (sim.warStatus(p.id) !== 0) share *= 0.7;
    prog.budget = Math.max(0, p.eco.gdp) * share;
    prog.fund += prog.budget / 12;
    p.eco.debt += (prog.budget / 12) * 0.3;
  }
  // Missions under way.
  for (const m of sim.space.missions) {
    if (m.status === MissionStatus.PLANNED && sim.day >= m.launch) launch(sim, m);
    else if (m.status === MissionStatus.FLYING && sim.day >= m.arrive) conclude(sim, m);
    else if (m.status === MissionStatus.OPERATING && m.until > 0 && sim.day >= m.until) {
      m.status = MissionStatus.SUCCESS;
      m.result += ' Encerrou a operação.';
    }
  }
  // New missions for agencies with no launch in preparation.
  for (const key in sim.space.programs) {
    const prog = sim.space.programs[key];
    const p = sim.polities[prog.country];
    if (!p || !p.alive) continue;
    if (sim.space.missions.some((m) => m.country === p.id && m.status === MissionStatus.PLANNED)) continue;
    plan(sim, p, prog);
  }
}

function found(sim: Simulation, p: Polity): SpaceProgram {
  const family = FAMILIES[Math.floor(hashFloat(p.id, 3, 811) * FAMILIES.length)];
  const prog: SpaceProgram = {
    country: p.id,
    agency: `Agência Espacial de ${p.name}`,
    family,
    founded: sim.day,
    fund: 0,
    budget: 0,
    science: 0,
    prestige: 0,
    achieved: [],
    flown: {},
    launches: 0,
    failures: 0,
    astronauts: [],
    deaths: 0,
  };
  sim.space.programs[String(p.id)] = prog;
  const cap = capitalOf(sim, p);
  sim.events.news(sim.day, 'tech', `${polityDisplayName(p)} cria a ${prog.agency} e anuncia o programa espacial ${family}.`, cap ? cap.x : 0, cap ? cap.y : 0, 1, { country: p.id, category: 'espaco', headline: `${p.name} entra na corrida espacial` });
  return prog;
}

/** The next mission the agency can afford and is ready for. */
function plan(sim: Simulation, p: Polity, prog: SpaceProgram): void {
  const rng = sim.rng;
  let choice = -1;
  for (let t = 0; t < MISSIONS.length; t++) {
    const d = MISSIONS[t];
    const flown = prog.flown[String(t)] ?? 0;
    if (flown >= d.most) continue;
    if (d.tech !== undefined && !knows(sim, p, d.tech)) continue;
    if (!d.needs.every((n) => prog.achieved.includes(n))) continue;
    // Firsts and the next step of the ladder come before repeating what was done.
    if (prog.achieved.includes(t) && rng.chance(0.6)) continue;
    choice = t;
    break;
  }
  if (choice < 0) return;
  const d = MISSIONS[choice];
  const cost = d.cost * Math.max(0, p.eco.gdp) * (0.8 + 0.4 * rng.float());
  if (prog.fund < cost) return;
  prog.fund -= cost;
  const site = siteOf(sim, p);
  if (!site) return;
  const n = (prog.launches + 1) + sim.space.missions.filter((m) => m.country === p.id && m.status === MissionStatus.PLANNED).length;
  const crew: number[] = [];
  if (d.crew > 0) {
    // Astronauts: fit, educated adults of the launch city (pilots, engineers, scientists).
    const people = sim.people;
    const cands = site.members.filter((i) => {
      if (!people.alive[i] || (people.flags[i] & PFlag.RULER) !== 0) return false;
      const age = (sim.day - people.birthDay[i]) / DAYS_PER_YEAR;
      return age >= 27 && age <= 48 && people.health[i] >= 70 && (people.job[i] === Job.ENGINEER || people.job[i] === Job.SCIENTIST || people.job[i] === Job.SOLDIER || people.job[i] === Job.DOCTOR);
    });
    for (let k = 0; k < d.crew && cands.length > 0; k++) {
      const j = rng.int(cands.length);
      crew.push(people.uid[cands[j]]);
      cands.splice(j, 1);
    }
  }
  const prep = d.crew > 0 ? 8 + rng.int(10) : 4 + rng.int(8);
  sim.space.missions.push({
    id: sim.space.nextId++,
    country: p.id,
    type: choice,
    name: `${prog.family} ${n}`,
    objective: d.objective,
    launch: sim.day + prep * 30,
    arrive: 0,
    status: MissionStatus.PLANNED,
    result: '',
    cost: Math.round(cost),
    crew,
    site: site.id,
    until: 0,
  });
}

/** The agency's experience lowers the risk of each flight. */
function failureChance(prog: SpaceProgram, d: MissionDef): number {
  const experience = clamp(prog.launches * 0.04 + prog.science * 0.002, 0, 0.75);
  return clamp(d.risk * (1 - experience), 0.02, 0.6);
}

function launch(sim: Simulation, m: Mission): void {
  const prog = program(sim, m.country);
  const p = sim.polities[m.country];
  const site = sim.settlements[m.site];
  const d = MISSIONS[m.type];
  if (!prog || !p || !p.alive || !site || !site.alive) {
    m.status = MissionStatus.FAILURE;
    m.result = 'Cancelada antes do lançamento.';
    return;
  }
  prog.launches++;
  sim.addEffect('launch', site.x, site.y, 3);
  const people = sim.people;
  for (const uid of m.crew) {
    const i = people.slotOf(uid);
    if (i >= 0) {
      people.flags[i] |= PFlag.NOTABLE;
      if (!prog.astronauts.includes(uid)) prog.astronauts.push(uid);
    }
  }
  // Half of the danger is at launch, half on the way.
  if (sim.rng.chance(failureChance(prog, d) * 0.5)) {
    fail(sim, m, prog, p, 'O foguete explodiu pouco depois do lançamento.');
    return;
  }
  m.status = MissionStatus.FLYING;
  m.arrive = sim.day + d.days;
  if (d.days <= 1) conclude(sim, m);
  else if (m.crew.length > 0 || d.prestige >= 10) {
    sim.events.news(sim.day, 'tech', `Lançada a missão ${m.name}, de ${p.name}: ${lowerFirst(d.objective)}${m.crew.length > 0 ? `, com ${m.crew.length} ${m.crew.length === 1 ? 'astronauta' : 'astronautas'} a bordo` : ''}.`, site.x, site.y, 1, { country: p.id, settlement: site.id, category: 'espaco', headline: `${p.name} lança a missão ${m.name}` });
  }
}

function fail(sim: Simulation, m: Mission, prog: SpaceProgram, p: Polity, why: string): void {
  m.status = MissionStatus.FAILURE;
  m.result = why;
  prog.failures++;
  prog.prestige = Math.max(0, prog.prestige - 3);
  const people = sim.people;
  let dead = 0;
  for (const uid of m.crew) {
    const i = people.slotOf(uid);
    if (i >= 0) {
      sim.killPerson(i, Death.ACCIDENT);
      dead++;
    }
  }
  prog.deaths += dead;
  const site = sim.settlements[m.site];
  sim.events.news(sim.day, 'disaster', `Falha na missão ${m.name}, de ${p.name}: ${why}${dead > 0 ? ` ${dead} ${dead === 1 ? 'astronauta morreu' : 'astronautas morreram'}.` : ''}`, site ? site.x : 0, site ? site.y : 0, dead > 0 ? 2 : 1, { country: p.id, settlement: m.site, category: 'espaco', headline: `${dead > 0 ? 'Tragédia' : 'Falha'} na missão ${m.name}` });
}

function conclude(sim: Simulation, m: Mission): void {
  const prog = program(sim, m.country);
  const p = sim.polities[m.country];
  const d = MISSIONS[m.type];
  if (!prog || !p) {
    m.status = MissionStatus.FAILURE;
    m.result = 'Perdida: a agência deixou de existir.';
    return;
  }
  if (d.days > 1 && sim.rng.chance(failureChance(prog, d) * 0.5)) {
    fail(sim, m, prog, p, m.type >= MT.PROBE_VENUS && m.crew.length === 0 ? 'A sonda perdeu contato no caminho.' : 'Uma pane obrigou a abortar a missão.');
    return;
  }
  const first = !sim.space.firsts[String(m.type)];
  prog.flown[String(m.type)] = (prog.flown[String(m.type)] ?? 0) + 1;
  if (!prog.achieved.includes(m.type)) prog.achieved.push(m.type);
  prog.prestige += d.prestige * (first ? 2 : 1);
  prog.science += d.science;
  // What it brings home: knowledge, connections, prestige.
  if (m.type === MT.SAT_COMMS) p.eco.infrastructure = clamp01(p.eco.infrastructure + 0.01);
  if (d.science >= 5) p.eco.humanCapital = clamp01(p.eco.humanCapital + 0.004);
  const lasting = m.type === MT.SAT_COMMS || m.type === MT.SAT_WEATHER || m.type === MT.TELESCOPE || m.type === MT.STATION || m.type === MT.MOON_BASE || m.type === MT.SAT_FIRST;
  m.status = lasting ? MissionStatus.OPERATING : MissionStatus.SUCCESS;
  m.until = lasting ? sim.day + Math.round(DAYS_PER_YEAR * (m.type === MT.SAT_FIRST ? 0.3 : m.type === MT.STATION || m.type === MT.MOON_BASE ? 25 : 12)) : 0;
  const crew = m.crew.map((u) => sim.nameOfUid(u)).filter(Boolean);
  m.result = d.crew > 0 ? `Sucesso: ${crew.length > 0 ? crew.join(', ') : 'a tripulação'} ${d.crew > 1 ? 'voltaram' : 'voltou'} em segurança.` : 'Sucesso: objetivos cumpridos.';
  for (const uid of m.crew) {
    const i = sim.people.slotOf(uid);
    if (i >= 0) {
      sim.people.wealth[i] += 10;
      sim.people.remember(i, Mem.DISCOVERY, sim.day, m.type);
    }
  }
  const site = sim.settlements[m.site];
  if (first) {
    sim.space.firsts[String(m.type)] = { country: p.id, day: sim.day, mission: m.id };
    // The world admires the feat.
    for (const o of sim.polities) {
      if (!o.alive || o.id === p.id || o.stage < 3) continue;
      const r = getRelation(sim, o.id, p.id);
      r.opinion = Math.min(100, r.opinion + 3);
    }
    sim.events.news(sim.day, 'tech', `${polityDisplayName(p)} ${d.first}: missão ${m.name}${crew.length > 0 ? `, com ${crew.join(', ')}` : ''}.`, site ? site.x : 0, site ? site.y : 0, 3, { country: p.id, settlement: m.site, category: 'espaco', headline: `${p.name} faz história: ${lowerFirst(d.name)}` });
  } else if (d.prestige >= 8) {
    sim.events.news(sim.day, 'tech', `Missão ${m.name}, de ${p.name}, cumpre seu objetivo: ${lowerFirst(d.objective)}.`, site ? site.x : 0, site ? site.y : 0, 1, { country: p.id, settlement: m.site, category: 'espaco', headline: `Sucesso da missão ${m.name}` });
  }
}

/** Yearly: stations and bases in orbit keep producing science. */
export function spaceYearly(sim: Simulation): void {
  for (const m of sim.space.missions) {
    if (m.status !== MissionStatus.OPERATING) continue;
    const prog = program(sim, m.country);
    if (!prog) continue;
    if (m.type === MT.STATION) prog.science += 5;
    if (m.type === MT.MOON_BASE) prog.science += 8;
    if (m.type === MT.TELESCOPE) prog.science += 3;
  }
  if (sim.space.missions.length > 1500) sim.space.missions = sim.space.missions.filter((m, i) => i > sim.space.missions.length - 1000 || sim.space.firsts[String(m.type)]?.mission === m.id);
}

/** Satellites working now (for the night sky of the map). */
export function satellitesInOrbit(sim: Simulation): number {
  let n = 0;
  for (const m of sim.space.missions) if (m.status === MissionStatus.OPERATING && (m.type === MT.SAT_COMMS || m.type === MT.SAT_WEATHER || m.type === MT.TELESCOPE || m.type === MT.STATION || m.type === MT.SAT_FIRST)) n++;
  return n;
}
