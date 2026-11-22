import { clamp } from '../core/math';
import { polityDisplayName, relKey, type Bloc, type Currency, type Polity } from './country';
import { createCurrency } from './country';
import { NAME_STYLES } from './names';
import { orgDo, orgFeminine, orgO, orgO1 } from './orgNames';
import { getRelation } from './diplomacy';
import { moveCrowd } from './econ';
import { ideologyAffinity } from './ideology';
import type { Simulation } from './Simulation';
import { eraOf } from './tech';

/**
 * International organisations.
 *
 * Countries that trade with and trust each other found organisations — economic unions, common
 * markets, defence pacts. Each has members, a seat, goals and a history. Others ask to join; the
 * members vote (on their opinion of the candidate, shared interests and political affinity).
 * Economic unions deepen with time: free trade, then a customs union, free movement of people, a
 * common investment fund and — when the members' economies have converged — a common currency
 * with one central bank. Crises, wars between members and political rifts make members leave;
 * an organisation left with fewer than two members is dissolved.
 *
 * Effects: free trade and customs unions raise members' exports (econ.ts), free movement lets
 * people migrate towards richer members, the fund moves money from rich to poor members' roads
 * and schools, defence pacts make members allies, a common currency replaces the national ones.
 */

const ECON_NAMES = ['União Econômica {R}', 'Mercado Comum {R}', 'Comunidade Econômica {R}', 'Zona de Livre Comércio {R}', 'União {R}', 'Associação de Nações {R}'];
const MIL_NAMES = ['Pacto de {C}', 'Aliança {R}', 'Tratado de Defesa de {C}', 'Liga de Defesa {R}'];

/** Region adjective from the founders' capitals, e.g. "do Norte", "de Kasora". */
function region(sim: Simulation, members: Polity[]): string {
  let y = 0;
  for (const p of members) y += sim.settlements[p.capital]?.y ?? sim.world.h / 2;
  y /= Math.max(1, members.length);
  const f = y / sim.world.h;
  const cap = sim.settlements[members[0].capital];
  if (sim.rng.chance(0.5) && cap) return `de ${cap.name}`;
  return f < 0.33 ? 'do Norte' : f > 0.66 ? 'do Sul' : sim.rng.chance(0.5) ? 'do Centro' : 'Equatorial';
}

function acronymOf(name: string): string {
  const small = new Set(['de', 'do', 'da', 'dos', 'das', 'e']);
  return name.split(/\s+/).filter((w) => w && !small.has(w.toLowerCase())).map((w) => w[0].toUpperCase()).join('').slice(0, 5);
}

function note(b: Bloc, day: number, text: string): void {
  b.history.push({ day, text });
  if (b.history.length > 80) b.history.shift();
}

/** Brings organisations saved by earlier versions up to date. */
export function migrateBloc(sim: Simulation, b: Bloc): void {
  const o = b as Partial<Bloc> & Bloc;
  if (!o.acronym) o.acronym = acronymOf(o.name);
  if (o.hq === undefined) o.hq = sim.polities[o.members[0]]?.capital ?? -1;
  if (!o.goals) o.goals = o.kind === 'militar' ? ['Defesa mútua dos membros'] : ['Livre comércio entre os membros'];
  if (!o.treaties) o.treaties = { freeTrade: o.kind === 'economico', customsUnion: false, freeMovement: false, jointFund: false, commonCurrency: false, mutualDefense: o.kind === 'militar' };
  if (o.currency === undefined) o.currency = null;
  if (o.rate === undefined) o.rate = 0.03;
  if (!o.applicants) o.applicants = [];
  if (!o.history) o.history = [];
  if (o.ideology === undefined) o.ideology = -1;
}

/** Founds an organisation. */
function found(sim: Simulation, kind: 'economico' | 'militar', members: Polity[]): Bloc {
  const reg = region(sim, members);
  const cap = sim.settlements[members[0].capital];
  const pattern = sim.rng.pick(kind === 'economico' ? ECON_NAMES : MIL_NAMES);
  const name = pattern.replace('{R}', reg).replace('{C}', cap ? cap.name : members[0].name);
  const b: Bloc = {
    id: sim.blocs.length,
    name,
    kind,
    members: members.map((m) => m.id),
    founded: sim.day,
    alive: true,
    acronym: acronymOf(name),
    hq: members[0].capital,
    goals: kind === 'economico' ? ['Livre comércio entre os membros', 'Cooperação econômica e desenvolvimento'] : ['Defesa mútua dos membros', 'Cooperação militar'],
    treaties: { freeTrade: kind === 'economico', customsUnion: false, freeMovement: false, jointFund: false, commonCurrency: false, mutualDefense: kind === 'militar' },
    currency: null,
    rate: 0.03,
    applicants: [],
    history: [],
    ideology: members[0].ideology,
  };
  note(b, sim.day, `Fundação, com ${members.map((m) => m.name).join(', ')}. Sede em ${cap ? cap.name : members[0].name}.`);
  sim.blocs.push(b);
  bind(sim, b);
  return b;
}

/** Members of an economic union trade freely; those of a pact are allies. */
function bind(sim: Simulation, b: Bloc): void {
  for (const a of b.members) {
    for (const c of b.members) {
      if (a >= c) continue;
      const r = getRelation(sim, a, c);
      if (b.treaties.freeTrade) r.trade = true;
      if (b.treaties.mutualDefense) r.alliance = true;
      r.opinion = Math.max(r.opinion, 20);
    }
  }
}

function members(sim: Simulation, b: Bloc): Polity[] {
  return b.members.map((id) => sim.polities[id]).filter((p): p is Polity => !!p && p.alive);
}

function inOrg(sim: Simulation, p: Polity, kind: 'economico' | 'militar'): boolean {
  return sim.blocs.some((b) => b.alive && b.kind === kind && b.members.includes(p.id));
}

/** Yearly life of the organisations: foundings, applications, treaties, crises. */
export function orgsYearly(sim: Simulation): void {
  for (const b of sim.blocs) migrateBloc(sim, b);
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3 && (sim.settlements[p.capital] ? eraOf(sim.settlements[p.capital]!.tech) >= 9 : false));
  const rng = sim.rng;
  // ── foundings ──
  for (const p of states) {
    if (!inOrg(sim, p, 'economico')) {
      const partners = states.filter((o) => {
        if (o === p || inOrg(sim, o, 'economico')) return false;
        const r = sim.relations.get(relKey(p.id, o.id));
        return !!r && r.trade && r.opinion > 30 && ideologyAffinity(p.ideology, o.ideology) >= 0;
      });
      if (partners.length >= 2 && rng.chance(0.12)) {
        const b = found(sim, 'economico', [p, ...partners.slice(0, 5)]);
        const cap = sim.settlements[b.hq];
        sim.events.news(sim.day, 'diplomacy', `Nasce ${orgO(b)} (${b.acronym}), organização econômica de ${members(sim, b).map((m) => m.name).join(', ')}, com sede em ${cap ? cap.name : p.name}.`, cap ? cap.x : 0, cap ? cap.y : 0, 2, { country: p.id, headline: `Nasce ${orgFeminine(b.name) ? 'a' : 'o'} ${b.acronym}` });
      }
    }
    if (!inOrg(sim, p, 'militar')) {
      const allies = states.filter((o) => o !== p && sim.relations.get(relKey(p.id, o.id))?.alliance && !inOrg(sim, o, 'militar'));
      if (allies.length >= 2 && rng.chance(0.15)) {
        const b = found(sim, 'militar', [p, ...allies.slice(0, 5)]);
        const cap = sim.settlements[b.hq];
        sim.events.news(sim.day, 'diplomacy', `${members(sim, b).map((m) => m.name).join(', ')} assinam ${orgO(b)}, uma aliança militar.`, cap ? cap.x : 0, cap ? cap.y : 0, 2, { country: p.id, headline: `${orgFeminine(b.name) ? 'Assinada a' : 'Assinado o'} ${b.name}` });
      }
    }
  }
  for (const b of sim.blocs) {
    if (!b.alive) continue;
    b.members = b.members.filter((id) => sim.polities[id]?.alive);
    const mem = members(sim, b);
    const cap = sim.settlements[b.hq] ?? sim.settlements[mem[0]?.capital ?? -1];
    const x = cap ? cap.x : 0;
    const y = cap ? cap.y : 0;
    // ── applications ──
    for (const c of states) {
      if (b.members.includes(c.id) || inOrg(sim, c, b.kind)) continue;
      let opinion = 0;
      let trade = 0;
      for (const m of mem) {
        const r = sim.relations.get(relKey(m.id, c.id));
        if (!r) continue;
        opinion += r.opinion;
        if (r.trade) trade++;
        if (r.war) opinion -= 200;
      }
      opinion /= Math.max(1, mem.length);
      const interest = opinion + trade * 8 + ideologyAffinity(c.ideology, b.ideology) * 15;
      if (interest < 25 || !rng.chance(0.06)) continue;
      // The members vote.
      let yes = 0;
      for (const m of mem) {
        const r = sim.relations.get(relKey(m.id, c.id));
        if ((r ? r.opinion : 0) + ideologyAffinity(m.ideology, c.ideology) * 20 + (c.eco.crisis > 0 ? -15 : 0) > 5) yes++;
      }
      if (yes * 2 > mem.length) {
        b.members.push(c.id);
        bind(sim, b);
        note(b, sim.day, `Adesão de ${c.name}.`);
        sim.events.news(sim.day, 'diplomacy', `${polityDisplayName(c)} entra para ${orgO(b)} (${b.acronym}), que passa a ter ${b.members.length} membros.`, x, y, 1, { country: c.id, headline: `${c.name} entra para ${orgFeminine(b.name) ? 'a' : 'o'} ${b.acronym}` });
        if (b.currency && b.treaties.commonCurrency && c.eco.inflation < 0.08) adoptCommon(sim, b, c);
      } else {
        note(b, sim.day, `Pedido de adesão de ${c.name} recusado (${yes} votos a favor de ${mem.length}).`);
        sim.events.news(sim.day, 'diplomacy', `${orgO1(b)} recusa o pedido de adesão de ${polityDisplayName(c)}.`, x, y, 0, { country: c.id, headline: `${b.acronym} recusa ${c.name}` });
      }
    }
    if (b.kind === 'economico') deepen(sim, b, mem, x, y);
    effects(sim, b, mem);
    // ── crises and exits ──
    for (const m of members(sim, b)) {
      let warWithMember = false;
      for (const o of b.members) if (o !== m.id && sim.relations.get(relKey(m.id, o))?.war) warWithMember = true;
      const othersOk = mem.filter((o) => o !== m && o.eco.crisis === 0).length;
      const rift = ideologyAffinity(m.ideology, b.ideology) < 0 ? 0.04 : 0;
      const p = 0.008 + (warWithMember ? 0.35 : 0) + (m.eco.crisis > 0 && othersOk > 0 ? 0.05 : 0) + rift;
      if (!rng.chance(p)) continue;
      leave(sim, b, m, warWithMember ? 'a guerra com outro membro' : m.eco.crisis > 0 ? 'a crise econômica' : 'divergências políticas', x, y);
    }
    if (b.alive && b.members.length < 2) dissolve(sim, b, x, y);
  }
}

/** Treaties an economic union adopts as it matures. */
export function deepen(sim: Simulation, b: Bloc, mem: Polity[], x: number, y: number): void {
  const age = (sim.day - b.founded) / 365;
  const t = b.treaties;
  const rng = sim.rng;
  const add = (what: string, text: string): void => {
    note(b, sim.day, what);
    b.goals.push(what);
    sim.events.news(sim.day, 'diplomacy', text, x, y, 1, { headline: `${b.acronym}: ${what.toLowerCase()}` });
  };
  if (!t.customsUnion && age >= 5 && mem.length >= 3 && rng.chance(0.2)) {
    t.customsUnion = true;
    add('União aduaneira', `Os membros ${orgDo(b)} criam uma união aduaneira: tarifa externa comum e comércio interno sem barreiras.`);
  } else if (!t.freeMovement && age >= 10 && rng.chance(0.15)) {
    const devs = mem.map((m) => m.eco.dev);
    if (Math.max(...devs) - Math.min(...devs) < 0.3) {
      t.freeMovement = true;
      add('Livre circulação de pessoas', `Cidadãos dos países ${orgDo(b)} passam a poder viver e trabalhar em qualquer país membro.`);
    }
  } else if (!t.jointFund && age >= 8 && rng.chance(0.15)) {
    t.jointFund = true;
    add('Fundo comum de investimentos', `${orgO1(b)} cria um fundo comum: os membros mais ricos financiam estradas, escolas e hospitais nos mais pobres.`);
  } else if (!t.commonCurrency && t.customsUnion && age >= 15 && mem.length >= 3 && rng.chance(0.12)) {
    // Convergence: tame inflation and debt in every member, all with a currency.
    const ok = mem.every((m) => m.currency && m.eco.inflation < 0.06 && m.eco.debt / Math.max(1, m.eco.gdp) < 1.2 && m.eco.crisis === 0);
    if (!ok) return;
    t.commonCurrency = true;
    const root = b.name.split(/\s+/).filter((w) => w.length > 3).pop() ?? b.acronym;
    const nm = root.replace(/[^A-Za-zÀ-ú]/g, '').slice(0, 4);
    let value = 0;
    let gdp = 0;
    for (const m of mem) {
      const g = Math.max(1, m.eco.gdp);
      value += (m.currency?.value ?? 1) * g;
      gdp += g;
    }
    const cur: Currency = { name: `${nm.charAt(0).toUpperCase()}${nm.slice(1).toLowerCase()}o`, plural: `${nm.toLowerCase()}os`, symbol: nm.charAt(0).toUpperCase() + '$', code: (b.acronym + 'XX').slice(0, 3), value: value / gdp, history: [], founded: sim.day, daily: [], monthly: [] };
    b.currency = cur;
    for (const m of mem) adoptCommon(sim, b, m);
    note(b, sim.day, `Moeda comum: o ${cur.name}, com banco central único.`);
    b.goals.push('Moeda comum e banco central único');
    sim.events.news(sim.day, 'economy', `Os países ${orgDo(b)} adotam uma moeda comum, o ${cur.name} (${cur.code}), administrada por um banco central único.`, x, y, 2, { headline: `Nasce o ${cur.name}, moeda comum ${orgFeminine(b.name) ? 'da' : 'do'} ${b.acronym}` });
  }
}

/** A member gives up its own currency for the union's. */
function adoptCommon(sim: Simulation, b: Bloc, p: Polity): void {
  if (!b.currency) return;
  p.currencyUnion = b.id;
  p.chronicle.push({ day: sim.day, text: `Adota o ${b.currency.name}, moeda comum ${orgDo(b)}.` });
}

/** Yearly effects on the members. */
function effects(sim: Simulation, b: Bloc, mem: Polity[]): void {
  if (b.treaties.jointFund && mem.length >= 2) {
    // The richest third pays 0.3% of its income; the poorest third builds with it.
    const sorted = mem.slice().sort((a, c) => c.eco.gdpPc - a.eco.gdpPc);
    const k = Math.max(1, Math.floor(sorted.length / 3));
    let fund = 0;
    for (const p of sorted.slice(0, k)) {
      const pay = p.eco.gdp * 0.003;
      fund += pay;
      p.eco.debt += pay;
    }
    const poor = sorted.slice(-k);
    for (const p of poor) {
      const got = fund / poor.length;
      p.eco.infrastructure = clamp(p.eco.infrastructure + (got / Math.max(1, p.eco.gdp)) * 0.6, 0, 1);
    }
  }
  if (b.treaties.freeMovement && mem.length >= 2) {
    // People move from the poorest member to the richest.
    const sorted = mem.slice().sort((a, c) => a.eco.gdpPc - c.eco.gdpPc);
    const from = sorted[0];
    const to = sorted[sorted.length - 1];
    if (to.eco.gdpPc > from.eco.gdpPc * 1.3) {
      const a = sim.settlements[from.capital];
      const c = sim.settlements[to.capital];
      if (a && c && a.aggPop() > 2000) {
        const n = moveCrowd(a, c, a.aggPop() * 0.002);
        if (n > 500 && sim.rng.chance(0.25)) sim.events.add(sim.day, 'found', `${Math.round(n).toLocaleString('pt-BR')} pessoas de ${from.name} mudam-se para ${to.name} aproveitando a livre circulação ${orgFeminine(b.name) ? 'da' : 'do'} ${b.acronym}.`, c.x, c.y, 0, c.id);
      }
    }
  }
}

/** A member leaves an organisation (and its currency union, with a new national currency). */
export function leave(sim: Simulation, b: Bloc, m: Polity, why: string, x: number, y: number): void {
  b.members = b.members.filter((id) => id !== m.id);
  note(b, sim.day, `Saída de ${m.name} (${why}).`);
  sim.events.news(sim.day, 'diplomacy', `${polityDisplayName(m)} deixa ${orgO(b)} após ${why}.`, x, y, 1, { country: m.id, headline: `${m.name} deixa ${orgFeminine(b.name) ? 'a' : 'o'} ${b.acronym}` });
  if (m.currencyUnion === b.id) {
    // Back to a national currency.
    m.currencyUnion = -1;
    const style = NAME_STYLES[sim.cultures[m.culture]?.style ?? 0]?.key ?? 'latin';
    m.currency = createCurrency(sim.rng, style, m.name, sim.day);
    if (b.currency) m.currency.value = b.currency.value * 0.85;
    m.chronicle.push({ day: sim.day, text: `Volta a ter moeda própria: ${m.currency.name}.` });
    sim.events.news(sim.day, 'economy', `${polityDisplayName(m)} abandona o ${b.currency?.name ?? 'moeda comum'} e volta a ter moeda própria: ${m.currency.name}.`, x, y, 1, { country: m.id, headline: `${m.name} adota nova moeda` });
  }
  if (b.treaties.mutualDefense) for (const o of b.members) {
    const r = sim.relations.get(relKey(m.id, o));
    if (r) r.alliance = false;
  }
}

function dissolve(sim: Simulation, b: Bloc, x: number, y: number): void {
  b.alive = false;
  for (const id of b.members) {
    const p = sim.polities[id];
    if (p && p.currencyUnion === b.id) leave(sim, b, p, 'a dissolução da organização', x, y);
  }
  note(b, sim.day, 'Dissolução.');
  sim.events.news(sim.day, 'diplomacy', `${orgO1(b)} é ${orgFeminine(b.name) ? 'dissolvida' : 'dissolvido'}.`, x, y, 1, { headline: `Fim ${orgFeminine(b.name) ? 'da' : 'do'} ${b.acronym}` });
}

/** Export bonus from belonging to economic unions (free trade, customs union). */
export function tradeBonus(sim: Simulation, p: Polity): number {
  let k = 1;
  for (const b of sim.blocs) {
    if (!b.alive || !b.members.includes(p.id)) continue;
    if (b.treaties.freeTrade) k += 0.03 * Math.min(6, b.members.length - 1) / 6;
    if (b.treaties.customsUnion) k += 0.04;
    if (b.treaties.commonCurrency && p.currencyUnion === b.id) k += 0.03;
  }
  return k;
}

