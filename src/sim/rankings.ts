import { DAYS_PER_YEAR } from './Clock';
import { PFlag } from './People';
import { countryPopulation } from './politics';
import type { Simulation } from './Simulation';
import { T } from './traits';
import { Job, Mem, MEM_SLOTS, SKILL_COUNT, Skill, TRAIT_COUNT, Trait } from './types';

/**
 * Rankings of the world's people, computed from what each person really is and has: wealth (and
 * the companies they own or run), body and health, mind and schooling, offices and the people they
 * govern, voyages led, wars fought, homes, land and company buildings. Recomputed on demand (at most
 * once a day), so they change as the world does.
 */

export interface RankingDef {
  id: string;
  label: string;
  metric: string;
  desc: string;
}

export const RANKINGS: RankingDef[] = [
  { id: 'ricos', label: 'Mais ricos', metric: 'Patrimônio', desc: 'Patrimônio estimado: poupança (pela renda do país) e participações nas empresas que fundaram ou comandam.' },
  { id: 'pobres', label: 'Mais pobres', metric: 'Patrimônio', desc: 'Adultos com o menor patrimônio.' },
  { id: 'fortes', label: 'Mais fortes', metric: 'Força', desc: 'Saúde, trabalho braçal, coragem, idade e traços como Forte, Robusto e Saudável.' },
  { id: 'influentes', label: 'Mais influentes', metric: 'Influência', desc: 'Cargos, riqueza, amizades, liderança, carisma, empresas e filhos.' },
  { id: 'inteligentes', label: 'Mais inteligentes', metric: 'Intelecto', desc: 'Intelecto, escolaridade, saber acumulado e traços como Inteligente e Sábio.' },
  { id: 'velhos', label: 'Mais velhos', metric: 'Idade', desc: 'As pessoas mais idosas do mundo.' },
  { id: 'politicos', label: 'Maior poder político', metric: 'Poder político', desc: 'Chefes de Estado, governadores, prefeitos e líderes partidários, pelo tamanho do que governam.' },
  { id: 'lideres', label: 'Líderes mais importantes', metric: 'Peso do país', desc: 'Chefes de Estado e de governo, pelo poder econômico e pela população de seus países.' },
  { id: 'empresarios', label: 'Maiores empresários', metric: 'Valor das empresas', desc: 'Fundadores e presidentes, pelo valor de mercado das empresas que comandam.' },
  { id: 'exploradores', label: 'Exploradores', metric: 'Expedições', desc: 'Capitães de expedições: terras descobertas, colônias fundadas e viagens.' },
  { id: 'guerreiros', label: 'Guerreiros', metric: 'Valor militar', desc: 'Guerras lutadas, profissão de soldado, coragem, força, armas e armadura.' },
  { id: 'propriedades', label: 'Mais propriedades', metric: 'Propriedades', desc: 'Casas, fazendas, palácios, sedes e unidades das empresas que possuem.' },
];

export interface RankRow {
  uid: number;
  slot: number;
  score: number;
  /** The metric as text ("Int$ 3,2 mi", "87 anos", "3 colônias"). */
  text: string;
}

/** One voyage led by a captain (expeditions.ts). */
export interface Voyage {
  uid: number;
  day: number;
  kind: 'exploracao' | 'colonia';
  ok: boolean;
  /** First people ever to reach that land. */
  first: boolean;
}

const cache = new WeakMap<Simulation, { day: number; rows: Map<string, RankRow[]> }>();

function age(sim: Simulation, i: number): number {
  return (sim.day - sim.people.birthDay[i]) / DAYS_PER_YEAR;
}

function has(sim: Simulation, i: number, t: number): boolean {
  return (sim.people.tbits[i] & (1 << t)) !== 0;
}

function money(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `Int$ ${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} bi`;
  if (a >= 1e6) return `Int$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e3) return `Int$ ${Math.round(v / 1e3).toLocaleString('pt-BR')} mil`;
  return `Int$ ${Math.round(v).toLocaleString('pt-BR')}`;
}

/** Company value controlled by each person (uid → value as chief executive / stake as founder). */
function companyHoldings(sim: Simulation): { ceo: Map<number, number>; equity: Map<number, number>; units: Map<number, number> } {
  const ceo = new Map<number, number>();
  const equity = new Map<number, number>();
  const units = new Map<number, number>();
  for (const c of sim.companies) {
    if (!c.alive || c.state) continue;
    const v = Math.max(0, c.marketValue);
    if (c.ceo) {
      ceo.set(c.ceo, (ceo.get(c.ceo) ?? 0) + v);
      equity.set(c.ceo, (equity.get(c.ceo) ?? 0) + v * 0.03);
    }
    if (c.founder) {
      equity.set(c.founder, (equity.get(c.founder) ?? 0) + v * 0.2);
      units.set(c.founder, (units.get(c.founder) ?? 0) + 1 + (c.plants?.length ?? 0));
    }
  }
  return { ceo, equity, units };
}

/** Average personal wealth (abstract units) of the people we follow in each country. */
function averages(sim: Simulation): Map<number, number> {
  const p = sim.people;
  const sum = new Map<number, [number, number]>();
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    const s = sim.settlements[p.settlement[i]];
    const c = s ? s.polity : -1;
    const a = sum.get(c) ?? [0, 0];
    a[0] += p.wealth[i];
    a[1]++;
    sum.set(c, a);
  }
  const out = new Map<number, number>();
  for (const [k, [w, n]] of sum) out.set(k, w / Math.max(1, n));
  return out;
}

/** A person's net worth in international dollars. */
export function netWorth(sim: Simulation, i: number, avg: Map<number, number>, equity: Map<number, number>): number {
  const p = sim.people;
  const s = sim.settlements[p.settlement[i]];
  const pol = s ? sim.polities[s.polity] : null;
  const income = pol && pol.stage >= 3 && pol.eco.gdpPc > 0 ? pol.eco.gdpPc : 400 + 60 * (s ? s.econ.wealth * 100 : 0);
  const rel = p.wealth[i] / Math.max(0.01, avg.get(s ? s.polity : -1) ?? 1);
  return rel * income * 3 + (equity.get(p.uid[i]) ?? 0);
}

function warsFought(sim: Simulation, i: number): number {
  const p = sim.people;
  let n = 0;
  for (let k = 0; k < MEM_SLOTS; k++) if (p.memType[i * MEM_SLOTS + k] === Mem.WAR) n++;
  return n;
}

/** The top `limit` people of a ranking. */
export function ranking(sim: Simulation, id: string, limit = 50): RankRow[] {
  let c = cache.get(sim);
  if (!c || c.day !== sim.day) cache.set(sim, (c = { day: sim.day, rows: new Map() }));
  const hit = c.rows.get(id);
  if (hit) return hit.slice(0, limit);
  const rows = compute(sim, id);
  c.rows.set(id, rows);
  return rows.slice(0, limit);
}

function compute(sim: Simulation, id: string): RankRow[] {
  const p = sim.people;
  const out: RankRow[] = [];
  const push = (i: number, score: number, text: string): void => {
    out.push({ uid: p.uid[i], slot: i, score, text });
  };
  const adult = (i: number): boolean => age(sim, i) >= 16;
  switch (id) {
    case 'ricos':
    case 'pobres': {
      const avg = averages(sim);
      const { equity } = companyHoldings(sim);
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || !adult(i)) continue;
        const w = netWorth(sim, i, avg, equity);
        push(i, id === 'ricos' ? w : -w, money(w));
      }
      break;
    }
    case 'fortes':
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i]) continue;
        const a = age(sim, i);
        const tb = i * TRAIT_COUNT;
        let f = p.health[i] * 0.4 + p.skills[i * SKILL_COUNT + Skill.LABOR] * 0.3 + Math.max(0, p.traits[tb + Trait.COURAGE]) / 5;
        if (has(sim, i, T.STRONG)) f += 25;
        if (has(sim, i, T.HARDY)) f += 10;
        if (has(sim, i, T.HEALTHY)) f += 5;
        if (has(sim, i, T.WEAK)) f -= 25;
        if (has(sim, i, T.FRAGILE)) f -= 10;
        f -= a < 16 ? (16 - a) * 5 : a > 32 ? (a - 32) * 1.1 : 0;
        push(i, f, `${Math.round(f)} pontos`);
      }
      break;
    case 'influentes': {
      const { ceo } = companyHoldings(sim);
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || !adult(i)) continue;
        const fl = p.flags[i];
        let f = (fl & PFlag.RULER ? 120 : 0) + (fl & PFlag.LEADER ? 40 : 0) + (fl & PFlag.NOTABLE ? 15 : 0) + (fl & PFlag.POLITICAL ? 10 : 0);
        f += Math.log10(Math.max(1, p.wealth[i] + 1)) * 6 + p.skills[i * SKILL_COUNT + Skill.LEAD] * 0.3 + p.childCount[i];
        for (let k = 0; k < 3; k++) if (p.friends[i * 3 + k]) f += 4;
        if (has(sim, i, T.CHARISMATIC)) f += 20;
        if (has(sim, i, T.LEADER)) f += 10;
        const v = ceo.get(p.uid[i]) ?? 0;
        if (v > 0) f += 20 + Math.log10(v + 1) * 3;
        push(i, f, `${Math.round(f)} pontos`);
      }
      break;
    }
    case 'inteligentes':
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || age(sim, i) < 12) continue;
        const job = p.job[i];
        let f = (p.traits[i * TRAIT_COUNT + Trait.INTELLECT] + 100) / 4 + p.edu[i] * 12 + p.skills[i * SKILL_COUNT + Skill.LORE] * 0.3;
        if (has(sim, i, T.CLEVER)) f += 15;
        if (has(sim, i, T.WISE)) f += 12;
        if (has(sim, i, T.DIM)) f -= 20;
        if (job === Job.SCIENTIST || job === Job.ENGINEER || job === Job.DOCTOR || job === Job.PROGRAMMER || job === Job.TEACHER) f += 5;
        push(i, f, `${Math.round(f)} pontos`);
      }
      break;
    case 'velhos':
      for (let i = 0; i < p.hi; i++) if (p.alive[i]) push(i, age(sim, i), `${Math.floor(age(sim, i))} anos`);
      break;
    case 'politicos': {
      const power = new Map<number, [number, string]>();
      const add = (uid: number, v: number, what: string): void => {
        if (!uid) return;
        const cur = power.get(uid);
        if (!cur || cur[0] < v) power.set(uid, [(cur ? cur[0] * 0.2 : 0) + v, what]);
      };
      for (const pol of sim.polities) {
        if (!pol.alive || !pol.ruler) continue;
        const n = countryPopulation(sim, pol);
        add(pol.ruler, Math.log10(Math.max(10, n)) * 100 * (pol.stage >= 3 ? 1 : 0.5), `governa ${pol.name}`);
      }
      for (const pr of sim.provinces) {
        if (!pr.alive || !pr.governor) continue;
        let n = 0;
        for (const sid of pr.settlements) n += sim.settlements[sid]?.population() ?? 0;
        add(pr.governor, Math.log10(Math.max(10, n)) * 55, `governa ${pr.name}`);
      }
      for (const s of sim.settlements) {
        if (!s || !s.alive || !s.leaderUid) continue;
        add(s.leaderUid, Math.log10(Math.max(10, s.population())) * 30, `lidera ${s.name}`);
      }
      for (const pt of sim.parties) if (pt.alive && pt.leader) add(pt.leader, 120 + pt.seats * 150, `lidera o ${pt.name}`);
      for (const [uid, [v, what]] of power) {
        const i = p.slotOf(uid);
        if (i >= 0) push(i, v, what);
      }
      break;
    }
    case 'lideres':
      for (const pol of sim.polities) {
        if (!pol.alive || !pol.ruler || pol.stage < 1) continue;
        const i = p.slotOf(pol.ruler);
        if (i < 0) continue;
        const n = countryPopulation(sim, pol);
        push(i, pol.eco.power * 10 + Math.log10(Math.max(10, n)) * 20 + (pol.stage >= 3 ? 50 : 0), pol.name);
      }
      break;
    case 'empresarios': {
      const { ceo, equity } = companyHoldings(sim);
      const uids = new Set<number>([...ceo.keys(), ...equity.keys()]);
      for (const uid of uids) {
        const i = p.slotOf(uid);
        if (i < 0) continue;
        const v = (ceo.get(uid) ?? 0) + (equity.get(uid) ?? 0) * 2;
        push(i, v, money(ceo.get(uid) ?? v));
      }
      break;
    }
    case 'exploradores': {
      const by = new Map<number, { trips: number; lands: number; colonies: number; firsts: number }>();
      for (const v of sim.voyages) {
        const a = by.get(v.uid) ?? { trips: 0, lands: 0, colonies: 0, firsts: 0 };
        a.trips++;
        if (v.ok && v.kind === 'exploracao') a.lands++;
        if (v.ok && v.kind === 'colonia') a.colonies++;
        if (v.ok && v.first) a.firsts++;
        by.set(v.uid, a);
      }
      for (const [uid, a] of by) {
        const i = p.slotOf(uid);
        if (i < 0) continue;
        const parts = [a.firsts > 0 ? `${a.firsts} terra${a.firsts > 1 ? 's' : ''} inédita${a.firsts > 1 ? 's' : ''}` : '', a.lands > 0 ? `${a.lands} desembarque${a.lands > 1 ? 's' : ''}` : '', a.colonies > 0 ? `${a.colonies} colônia${a.colonies > 1 ? 's' : ''}` : '', `${a.trips} viage${a.trips > 1 ? 'ns' : 'm'}`].filter(Boolean);
        push(i, a.firsts * 40 + a.lands * 15 + a.colonies * 25 + a.trips * 5, parts.join(', '));
      }
      break;
    }
    case 'guerreiros':
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || !adult(i)) continue;
        const wars = warsFought(sim, i);
        const soldier = p.job[i] === Job.SOLDIER;
        if (!soldier && wars === 0) continue;
        const tb = i * TRAIT_COUNT;
        const weapon = p.gear[i * 3 + 1] & 15;
        let f = wars * 25 + (soldier ? 20 : 0) + Math.max(0, p.traits[tb + Trait.COURAGE]) / 4 + Math.max(0, p.traits[tb + Trait.AGGRESSION]) / 8 + weapon * 4 + p.gear[i * 3 + 2] * 3 + p.health[i] * 0.1;
        if (has(sim, i, T.STRONG)) f += 10;
        if (has(sim, i, T.BRAVE)) f += 10;
        if (age(sim, i) > 45) f -= (age(sim, i) - 45) * 1.5;
        push(i, f, `${wars} guerra${wars === 1 ? '' : 's'} · ${Math.round(f)} pontos`);
      }
      break;
    case 'propriedades': {
      const { units } = companyHoldings(sim);
      // The head of each household (its oldest adult) owns the home; farmers and herders own land too.
      const heads = new Map<number, number>();
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || !adult(i) || p.household[i] <= 0) continue;
        const h = heads.get(p.household[i]);
        if (h === undefined || p.birthDay[i] < p.birthDay[h]) heads.set(p.household[i], i);
      }
      const homes = new Set(heads.values());
      const avg = averages(sim);
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || !adult(i)) continue;
        let n = 0;
        if (homes.has(i)) {
          n++;
          if (p.job[i] === Job.FARMER || p.job[i] === Job.HERDER) n++;
          // The well-off have more houses, shops and land.
          const s = sim.settlements[p.settlement[i]];
          const rel = p.wealth[i] / Math.max(0.01, avg.get(s ? s.polity : -1) ?? 1);
          n += Math.max(0, Math.floor(Math.log2(Math.max(1, rel))));
        }
        if ((p.flags[i] & PFlag.RULER) !== 0) n++;
        n += units.get(p.uid[i]) ?? 0;
        if (n > 0) push(i, n, `${n} ${n === 1 ? 'propriedade' : 'propriedades'}`);
      }
      break;
    }
    default:
      break;
  }
  out.sort((a, b) => b.score - a.score || a.uid - b.uid);
  return out.slice(0, 200);
}
