import { clamp } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { SECTORS, Sector, moneyShort, type Company, type Plant } from './companies';
import { polityDisplayName } from './country';
import { Landmark, type Settlement } from './Settlement';
import type { Simulation } from './Simulation';
import { TECHS, TECH_COUNT, eraOf } from './tech';
import { moneyScale } from './living';

/**
 * The life of companies as the business press tells it.
 *
 * Every story is something that really happens to the firm, with a date, a place and a
 * consequence: launching a product (a hit raises the quality of what it sells, a flop costs money),
 * a research breakthrough (quality, and progress for the country's science), opening a factory or
 * an office in another city (the jobs move there and the building appears on the map), a new
 * headquarters as the firm grows (a bigger building downtown), mass hiring and layoffs, record
 * revenue, collapsing shares, financial crises (factories closed) and recoveries, and the fight
 * for the leadership of each sector. Foundings, foreign expansion, mergers and bankruptcies are
 * announced by companies.ts as they happen.
 */

export const PlantKind = { FACTORY: 0, OFFICE: 1, MINE: 2, REFINERY: 3, LAB: 4, DEPOT: 5 } as const;
export const PLANT_NAMES = ['Fábrica', 'Escritório', 'Mina', 'Refinaria', 'Centro de pesquisa', 'Centro de distribuição'];

/** The kind of facility a company of a sector builds. */
export function plantKindOf(sector: number): number {
  switch (sector) {
    case Sector.MINING:
      return PlantKind.MINE;
    case Sector.ENERGY:
      return PlantKind.REFINERY;
    case Sector.TRANSPORT:
      return PlantKind.DEPOT;
    case Sector.TECH:
    case Sector.HEALTH:
      return PlantKind.LAB;
    case Sector.FINANCE:
    case Sector.TELECOM:
    case Sector.ENTERTAINMENT:
      return PlantKind.OFFICE;
    default:
      return PlantKind.FACTORY;
  }
}

const SEASONS = ['Primavera', 'Verão', 'Outono', 'Inverno'];
const NOUNS: [string, 'm' | 'f'][] = [
  ['Fronteira', 'f'], ['Tempestade', 'f'], ['Montanha', 'f'], ['Rei', 'm'], ['Estrela', 'f'], ['Floresta', 'f'], ['Coroa', 'f'],
  ['Maré', 'f'], ['Aurora', 'f'], ['Lua', 'f'], ['Deserto', 'm'], ['Oceano', 'm'], ['Dragão', 'm'], ['Império', 'm'], ['Guardião', 'm'],
];

/** A film, series or game title with the right articles ("A Lenda da Montanha", "O Último Rei"). */
function workTitle(rng: { pick<T>(a: T[]): T; int(n: number): number }): string {
  const [noun, g] = rng.pick(NOUNS);
  const d = g === 'f' ? 'da' : 'do';
  const forms = [
    g === 'f' ? `A Última ${noun}` : `O Último ${noun}`,
    `O Segredo ${d} ${noun}`,
    `A Lenda ${d} ${noun}`,
    `A Volta ${d} ${noun}`,
    `Os Filhos ${d} ${noun}`,
    `Noites ${d} ${noun}`,
    `O Caminho ${d} ${noun}`,
    g === 'f' ? `A Grande ${noun}` : `O Grande ${noun}`,
  ];
  return forms[rng.int(forms.length)];
}

function brandOf(c: Company): string {
  const w = c.name.split(/\s+/).filter((x) => x.length > 2 && !/^(de|do|da|dos|das|e|&)$/i.test(x));
  const generic = new Set(['Banco', 'Companhia', 'Construtora', 'Mineradora', 'Laboratórios', 'Estúdios', 'Rede', 'Fazendas', 'Têxtil', 'Tecelagem', 'Minas', 'Expresso', 'Linhas', 'Veículos', 'Hospitais', 'Rádio', 'Telégrafos', 'Cimentos', 'Moinhos', 'Laticínios', 'Casa', 'Siderúrgica', 'Navegação', 'Bancária', 'Companhia', 'Filhos', 'Motores', 'Alimentos', 'Logística', 'Engenharia', 'Energia', 'Seguros', 'Metais', 'Obras', 'Moda', 'Saúde', 'Farmacêutica', 'Entretenimento', 'Filmes', 'Televisão', 'Sistemas', 'Digital', 'Computação', 'Telecom', 'Elétrica', 'Automóveis', 'Foods', 'Motors', 'Gás']);
  return w.find((x) => !generic.has(x)) ?? w[0] ?? c.name;
}

/** A product of a company, named by its sector and era. */
function productName(sim: Simulation, c: Company, era: number): string {
  const rng = sim.rng;
  const b = brandOf(c);
  const n = 100 + rng.int(9) * 100 + (rng.chance(0.3) ? rng.int(99) : 0);
  const title = workTitle(rng);
  const hq = sim.settlements[c.hq];
  switch (c.sector) {
    case Sector.FOOD:
      return rng.pick([`Biscoitos ${b}`, `Suco ${b}`, `Iogurte ${b}`, `Café ${b}`, `Chocolate ${b}`, `Pão ${b} Integral`]);
    case Sector.CLOTHING:
      return rng.pick([`coleção ${rng.pick(SEASONS)} ${b}`, `linha de tênis ${b}`, `jeans ${b} ${n}`]);
    case Sector.CONSTRUCTION:
      return rng.pick([`Residencial ${hq ? hq.name : b}`, `Torre ${b}`, `Complexo ${b}`, `Ponte ${hq ? hq.name : b}`]);
    case Sector.TRANSPORT:
      return era >= 10 ? rng.pick([`rota aérea ${b}`, `frota de caminhões ${b}`, `linha expressa ${b}`]) : rng.pick([`linha de navios ${b}`, `rota ferroviária ${b}`]);
    case Sector.MINING:
      return `mina ${hq ? hq.name : b} ${['Norte', 'Sul', 'Leste', 'Oeste'][rng.int(4)]}`;
    case Sector.FINANCE:
      return era >= 11 ? rng.pick([`banco digital ${b}`, `aplicativo ${b} Pay`, `cartão ${b} Platinum`]) : rng.pick([`fundo de investimento ${b}`, `seguro ${b}`, `cartão ${b}`]);
    case Sector.ENERGY:
      return era >= 11 ? rng.pick([`parque eólico ${b}`, `usina solar ${b}`]) : rng.pick([`usina ${b} ${n}`, `campo de petróleo ${b}`]);
    case Sector.AUTO:
      return era >= 11 ? `carro elétrico ${b} ${rng.pick(['E', 'EV', 'Volt'])}${n}` : `${rng.pick(['sedã', 'picape', 'utilitário', 'esportivo'])} ${b} ${n}`;
    case Sector.TELECOM:
      return era >= 11 ? rng.pick([`rede ${b} 5G`, `plano ${b} Fibra`]) : era >= 10 ? rng.pick([`canal de TV ${b}`, `telefone ${b} ${n}`]) : `rádio ${b}`;
    case Sector.HEALTH:
      return rng.pick([`vacina ${b}-${n}`, `remédio ${b}${rng.pick(['zol', 'cina', 'max', 'vir'])}`, `exame ${b} Rápido`]);
    case Sector.ENTERTAINMENT:
      return era >= 11 ? rng.pick([`jogo "${title}"`, `série "${title}"`, `filme "${title}"`]) : `filme "${title}"`;
    case Sector.TECH:
      return era >= 11 ? rng.pick([`smartphone ${b} ${n % 20}`, `assistente de inteligência artificial ${b}`, `sistema ${b} OS`, `notebook ${b} ${n}`]) : rng.pick([`computador ${b} ${n}`, `sistema ${b} OS`]);
    default:
      return `${b} ${n}`;
  }
}

/** Discoveries a company of a sector can announce (built on demand: companies.ts imports this module). */
function breakthroughs(sector: number): string[] | null {
  switch (sector) {
    case Sector.TECH:
      return ['um processador muito mais rápido', 'um sistema de inteligência artificial', 'uma nova geração de memória', 'uma bateria de longa duração'];
    case Sector.HEALTH:
      return ['uma vacina contra uma doença tropical', 'um novo tratamento contra o câncer', 'um antibiótico de nova geração', 'um exame que detecta doenças cedo'];
    case Sector.AUTO:
      return ['um motor muito mais econômico', 'uma linha de montagem automatizada', 'um sistema de direção assistida'];
    case Sector.ENERGY:
      return ['uma turbina mais eficiente', 'uma nova técnica de perfuração', 'painéis solares mais baratos'];
    case Sector.TELECOM:
      return ['uma rede de dados mais rápida', 'cabos de fibra óptica de longo alcance'];
    case Sector.MINING:
      return ['um processo de extração mais limpo', 'uma nova técnica de refino'];
    case Sector.FOOD:
      return ['uma semente mais produtiva', 'uma técnica de conservação de alimentos'];
    case Sector.ENTERTAINMENT:
      return ['uma nova técnica de efeitos visuais'];
    case Sector.FINANCE:
      return ['um sistema de pagamentos instantâneos'];
    default:
      return null;
  }
}

function where(sim: Simulation, c: Company): Settlement | null {
  return sim.settlements[c.hq] ?? null;
}

function say(sim: Simulation, c: Company, s: Settlement | null, text: string, headline: string, importance: number): void {
  c.lastNews = sim.day;
  sim.events.news(sim.day, 'company', text, s ? s.x : 0, s ? s.y : 0, importance, { company: c.id, country: c.country, headline, settlement: s ? s.id : 0 });
}

function note(c: Company, day: number, text: string): void {
  c.history.push({ day, text });
  if (c.history.length > 30) c.history.shift();
}

function eraOfCompany(sim: Simulation, c: Company): number {
  const p = sim.polities[c.country];
  const cap = p ? sim.settlements[p.capital] : null;
  return cap ? eraOf(cap.tech) : 9;
}

/** Monthly: launches, breakthroughs, records, crashes, crises, recoveries and leaderships. */
export function businessMonthly(sim: Simulation): void {
  const rng = sim.rng;
  const ms = moneyScale(sim);
  const alive = sim.companies.filter((c) => c.alive && c.revenue > 2e7 * ms);
  alive.sort((a, b) => b.revenue - a.revenue);
  let budget = 6; // stories per month the business pages can carry
  for (const c of alive) {
    const hq = where(sim, c);
    const def = SECTORS[c.sector];
    const quiet = sim.day - (c.lastNews ?? -1e9) > 180;
    // Small firms live their stories too, but only notable ones make the business pages.
    const notable = c.revenue > 3e8 * ms || c.share > 0.05;
    const big = c.revenue > 2e9 * ms ? 1 : 0;
    const era = eraOfCompany(sim, c);
    // ── financial crisis and recovery ──
    if (!c.crisis && c.distress >= 3) {
      c.crisis = true;
      c.capacity *= 0.9;
      note(c, sim.day, 'Crise financeira: fecha unidades e corta custos.');
      if (budget-- > 0) say(sim, c, hq, `A ${c.name} enfrenta grave crise financeira, com dívidas de ${moneyShort(c.debt)}, e fecha parte de suas unidades.`, `${c.name} em crise`, 1 + big);
      continue;
    }
    if (c.crisis && c.distress === 0 && c.profit > 0) {
      c.crisis = false;
      note(c, sim.day, 'Recupera-se da crise.');
      if (budget-- > 0) say(sim, c, hq, `Depois da crise, a ${c.name} volta a dar lucro e retoma os investimentos.`, `${c.name} se recupera`, big);
      continue;
    }
    // ── shares crash ──
    const last = c.lastValue ?? c.marketValue;
    c.lastValue = c.marketValue;
    if (last > 5e8 * ms && c.marketValue < last * 0.72) {
      note(c, sim.day, 'Ações despencam.');
      if (budget-- > 0) say(sim, c, hq, `As ações da ${c.name} despencam ${Math.round((1 - c.marketValue / last) * 100)}% em um mês; a empresa passa a valer ${moneyShort(c.marketValue)}.`, `Ações da ${c.name} despencam`, 1);
      continue;
    }
    // ── record revenue (against the last record announced) ──
    if (c.recordRevenue === undefined) c.recordRevenue = c.revenue;
    else if (c.revenue > c.recordRevenue * 1.3 && c.revenue > 5e8 * ms && quiet && budget > 0) {
      c.recordRevenue = c.revenue;
      budget--;
      note(c, sim.day, `Faturamento recorde: ${moneyShort(c.revenue)} por ano.`);
      say(sim, c, hq, `A ${c.name} registra faturamento recorde de ${moneyShort(c.revenue)} ao ano, com lucro de ${moneyShort(c.profit)}.`, `Faturamento recorde da ${c.name}`, big);
      continue;
    }
    if (!quiet) continue;
    // ── a product launch: a hit improves what the firm sells, a flop costs money ──
    if (rng.chance((0.006 + 0.012 * def.rd) * (c.state ? 0.6 : 1))) {
      const name = productName(sim, c, era);
      const success = rng.chance(0.55 + 0.1 * Math.min(2, c.quality) / 2 + (c.share > 0.1 ? 0.1 : 0));
      c.products = c.products ?? [];
      c.products.push(name);
      if (c.products.length > 12) c.products.shift();
      const tell = notable && budget > 0;
      if (tell) budget--;
      if (success) {
        c.quality = clamp(c.quality * (1.02 + 0.02 * rng.float()), 0.4, 4.5);
        note(c, sim.day, `Lança ${name}: sucesso de vendas.`);
        if (tell) say(sim, c, hq, `A ${c.name} lança ${name}${hq ? ` em ${hq.name}` : ''}, que vira sucesso de vendas.`, `${c.name} lança ${name}`, big);
        else c.lastNews = sim.day;
      } else {
        c.cash -= c.revenue * 0.02;
        c.quality = clamp(c.quality * 0.99, 0.4, 4.5);
        note(c, sim.day, `Lança ${name}: fracasso.`);
        if (tell) say(sim, c, hq, `${name.charAt(0).toUpperCase() + name.slice(1)}, novo lançamento da ${c.name}, fracassa nas vendas e dá prejuízo.`, `Fracasso para a ${c.name}`, 0);
        else c.lastNews = sim.day;
      }
      continue;
    }
    if (budget <= 0) continue;
    // ── a research breakthrough ──
    const ideas = breakthroughs(c.sector);
    if (ideas && def.rd >= 0.5 && rng.chance(0.004 * def.rd * (1 + c.quality))) {
      const what = rng.pick(ideas);
      c.quality = clamp(c.quality * (1.1 + 0.1 * rng.float()), 0.4, 4.5);
      note(c, sim.day, `Inovação: ${what}.`);
      say(sim, c, hq, `Cientistas da ${c.name} anunciam ${what}${hq ? `, desenvolvido em ${hq.name}` : ''}.`, `Inovação da ${c.name}`, 1);
      boostResearch(sim, c);
      budget--;
    }
  }
  sectorLeaders(sim);
}

/** A breakthrough helps the country's science: progress on a technology it is working towards. */
function boostResearch(sim: Simulation, c: Company): void {
  const p = sim.polities[c.country];
  const cap = p ? sim.settlements[p.capital] : null;
  if (!cap) return;
  let best = -1;
  let bestCost = Infinity;
  for (let t = 0; t < TECH_COUNT; t++) {
    if (cap.tech[t]) continue;
    const def = TECHS[t];
    if (!def.requires.every((r) => cap.tech[r])) continue;
    if (def.cost < bestCost) {
      bestCost = def.cost;
      best = t;
    }
  }
  if (best >= 0) cap.techProgress[best] += TECHS[best].cost * 0.08;
}

/** The firm with the largest revenue leads its sector; a change of leader is news. */
function sectorLeaders(sim: Simulation): void {
  const lead: (Company | null)[] = new Array(SECTORS.length).fill(null);
  const old: (Company | null)[] = new Array(SECTORS.length).fill(null);
  for (const c of sim.companies) {
    if (!c.alive) continue;
    if (c.leader) old[c.sector] = c;
    const l = lead[c.sector];
    if (!l || c.revenue > l.revenue) lead[c.sector] = c;
  }
  for (let s = 0; s < SECTORS.length; s++) {
    const now = lead[s];
    const was = old[s];
    if (!now || now === was || now.revenue < 1e8 * moneyScale(sim)) continue;
    // Hysteresis: the challenger must be clearly ahead.
    if (was && was.alive && now.revenue < was.revenue * 1.05) continue;
    if (was) was.leader = false;
    now.leader = true;
    if (was && was.alive) {
      const hq = where(sim, now);
      note(now, sim.day, `Assume a liderança do setor de ${SECTORS[s].name.toLowerCase()}.`);
      say(sim, now, hq, `A ${now.name} (${sim.polities[now.country]?.name ?? ''}) supera a ${was.name} e passa a liderar o mercado mundial de ${SECTORS[s].name.toLowerCase()}.`, `${now.name} lidera o setor de ${SECTORS[s].name.toLowerCase()}`, now.revenue > 5e9 ? 1 : 0);
    }
  }
}

/** Yearly: headquarters, new factories and offices, hiring and layoffs. */
export function businessYearly(sim: Simulation): void {
  for (const c of sim.companies) {
    if (!c.alive) continue;
    const p = sim.polities[c.country];
    if (!p || !p.alive) continue;
    const hq = where(sim, c);
    // ── a bigger headquarters as the firm grows ──
    const mss = moneyScale(sim);
    const level = c.marketValue >= 5e10 * mss || c.employees >= 60000 * mss ? 2 : c.marketValue >= 2e9 * mss || c.employees >= 6000 * mss ? 1 : 0;
    if (level > (c.hqLevel ?? 0)) {
      c.hqLevel = level;
      const building = level === 2 ? hqTower(c.sector) : 'um novo edifício-sede';
      note(c, sim.day, `Inaugura ${building} em ${hq ? hq.name : p.name}.`);
      say(sim, c, hq, `A ${c.name} inaugura ${building} em ${hq ? hq.name : p.name}.`, `${c.name} inaugura nova sede`, level === 2 ? 1 : 0);
    }
    // ── a new factory or office when demand outgrows the old ones ──
    c.plants = c.plants ?? [];
    const home = c.plants.filter((pl) => sim.settlements[pl.city]?.polity === c.country);
    const base = c.plantCap ?? c.capacity;
    if (c.plantCap === undefined) c.plantCap = c.capacity;
    if (c.capacity > base * 1.6 && c.employees > 1500 * mss && home.length < 4 && !c.crisis) {
      const city = siteFor(sim, c);
      if (city) {
        const kind = plantKindOf(c.sector);
        c.plants.push({ city: city.id, kind, opened: sim.day, country: city.polity });
        c.plantCap = c.capacity;
        const jobs = Math.round(c.employees * 0.6 / (home.length + 1.5));
        note(c, sim.day, `Inaugura ${PLANT_NAMES[kind].toLowerCase()} em ${city.name}.`);
        if (c.revenue > 3e8 * mss) say(sim, c, city, `A ${c.name} inaugura ${kind === PlantKind.OFFICE || kind === PlantKind.DEPOT ? 'um' : 'uma'} ${PLANT_NAMES[kind].toLowerCase()} em ${city.name} (${polityDisplayName(p)}), com cerca de ${jobs.toLocaleString('pt-BR')} empregos.`, `${c.name} abre ${PLANT_NAMES[kind].toLowerCase()} em ${city.name}`, c.revenue > 3e9 ? 1 : 0);
      }
    }
    // ── hiring and layoffs, against a year ago ──
    const before = c.prevEmployees ?? c.employees;
    if (before > 800 * mss && c.employees > before * 1.35 && c.employees - before > 2000 * mss) {
      say(sim, c, hq, `A ${c.name} contrata ${Math.round(c.employees - before).toLocaleString('pt-BR')} pessoas em um ano e chega a ${Math.round(c.employees).toLocaleString('pt-BR')} funcionários.`, `${c.name} faz contratação em massa`, c.employees > 50000 ? 1 : 0);
    } else if (before > 1500 * mss && c.employees < before * 0.78 && before - c.employees > 1000 * mss) {
      say(sim, c, hq, `A ${c.name} demite ${Math.round(before - c.employees).toLocaleString('pt-BR')} funcionários em um ano${c.crisis ? ' em meio à crise' : ' para cortar custos'}.`, `Demissões na ${c.name}`, before - c.employees > 20000 ? 2 : 1);
    }
    c.prevEmployees = c.employees;
    c.prevValue = c.marketValue;
  }
}

function hqTower(sector: number): string {
  switch (sector) {
    case Sector.TECH:
      return 'um campus de tecnologia com torre de vidro';
    case Sector.FINANCE:
      return 'um arranha-céu como nova sede';
    case Sector.AUTO:
      return 'um grande complexo industrial e sede';
    case Sector.ENERGY:
    case Sector.MINING:
      return 'uma torre corporativa e um centro de operações';
    case Sector.ENTERTAINMENT:
      return 'um complexo de estúdios';
    case Sector.HEALTH:
      return 'um grande centro de pesquisa e sede';
    default:
      return 'uma torre corporativa como nova sede';
  }
}

/** The city of the home country best suited for a new facility of the company. */
function siteFor(sim: Simulation, c: Company): Settlement | null {
  const p = sim.polities[c.country];
  if (!p) return null;
  const used = new Set((c.plants ?? []).map((pl) => pl.city));
  let best: Settlement | null = null;
  let bestScore = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s || !s.alive || s.occupiedBy >= 0 || s.id === c.hq || used.has(s.id)) continue;
    const pop = s.population();
    if (pop < 2000) continue;
    let score = Math.sqrt(pop);
    switch (c.sector) {
      case Sector.MINING:
        score *= 0.2 + s.mines.length;
        break;
      case Sector.FOOD:
        score *= 0.5 + s.econ.foodOut / Math.max(1, pop) * 4;
        break;
      case Sector.ENERGY:
        score *= 1 + s.landmarks[Landmark.POWER_PLANT] + s.landmarks[Landmark.PORT];
        break;
      case Sector.AUTO:
      case Sector.CLOTHING:
      case Sector.CONSTRUCTION:
        score *= 1 + s.landmarks[Landmark.FACTORY] * 0.5 + s.landmarks[Landmark.STEEL_MILL];
        break;
      case Sector.TRANSPORT:
        score *= 1 + s.landmarks[Landmark.PORT] + s.landmarks[Landmark.TRAIN_STATION];
        break;
      default:
        score *= 1 + s.landmarks[Landmark.UNIVERSITY];
    }
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/** A unit abroad: an office (or factory) in the capital of a new market. */
export function openForeignUnit(sim: Simulation, c: Company, country: number): Plant | null {
  const p = sim.polities[country];
  const cap = p ? sim.settlements[p.capital] : null;
  if (!cap) return null;
  c.plants = c.plants ?? [];
  if (c.plants.some((pl) => pl.city === cap.id)) return null;
  const industrial = plantKindOf(c.sector) === PlantKind.FACTORY;
  const pl: Plant = { city: cap.id, kind: industrial && c.revenue > 2e9 ? PlantKind.FACTORY : PlantKind.OFFICE, opened: sim.day, country };
  c.plants.push(pl);
  return pl;
}

/** Cities where a company works in a country, with the share of its jobs in each. */
export function jobSites(sim: Simulation, c: Company, country: number): [number, number][] {
  const sites: [number, number][] = [];
  const plants = (c.plants ?? []).filter((pl) => pl.country === country && sim.settlements[pl.city]?.alive && sim.settlements[pl.city]?.polity === country);
  if (country === c.country) {
    if (plants.length === 0) return [[c.hq, 1]];
    sites.push([c.hq, 0.4]);
    for (const pl of plants) sites.push([pl.city, 0.6 / plants.length]);
    return sites;
  }
  if (plants.length === 0) return [];
  for (const pl of plants) sites.push([pl.city, 1 / plants.length]);
  return sites;
}

/** Years since a company was founded. */
export function companyAge(sim: Simulation, c: Company): number {
  return (sim.day - c.founded) / DAYS_PER_YEAR;
}
