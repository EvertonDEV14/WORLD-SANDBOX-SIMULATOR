import { clamp, clamp01 } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { Gov, isAutocracy, isDemocracy, polityDisplayName, type Party, type Policy, type Polity } from './country';
import { changeGovernment, findLeaderCandidate, setRuler } from './politics';
import { personIdeology } from './elections';
import type { Simulation } from './Simulation';
import { Tech, eraOf } from './tech';
import { T } from './traits';
import { Spend } from './country';
import { Trait, TRAIT_COUNT } from './types';

/**
 * Ideologies.
 *
 * Every state has a ruling ideology — the one of its government — and, in its population, a
 * spread of support for all of them. Support is not drawn at random: it follows the country's
 * history and conditions. Inequality and unemployment feed socialism and communism; schooling and
 * prosperity feed liberalism and democracy; faith and rural life feed conservatism; lost wars,
 * occupied cities and grievances feed nationalism and — in a crisis — fascism; repression and
 * despair feed anarchism. Allies and trading partners spread their ideas; governments promote
 * their own (autocracies much more so). Support changes slowly: it carries the country's memory.
 *
 * The ruling ideology comes from the form of government and the party in power (elections), or
 * from a revolution or a coup when a movement grows strong in a crisis. It changes the country:
 * taxes, welfare, openness to trade and to immigrants, the share of the economy the state owns
 * (communists nationalise companies, liberals privatise them), productivity and innovation, civil
 * rights and unrest, friendship or hostility with other regimes, and the will to go to war.
 */

export const Ideo = {
  CAPITALISM: 0,
  SOCIALISM: 1,
  COMMUNISM: 2,
  LIBERALISM: 3,
  CONSERVATISM: 4,
  NATIONALISM: 5,
  MONARCHISM: 6,
  DEMOCRACY: 7,
  AUTHORITARIANISM: 8,
  FASCISM: 9,
  ANARCHISM: 10,
} as const;
export const IDEOLOGY_COUNT = 11;

export interface IdeologyDef {
  id: number;
  name: string;
  /** Adjective for a government of this ideology ("governo socialista"). */
  adj: string;
  color: [number, number, number];
  /** −1 planned economy … +1 free market. */
  market: number;
  /** −1 libertarian … +1 authoritarian. */
  auth: number;
  /** 0 internationalist … 1 nationalist. */
  nation: number;
  /** Share of the large companies the state owns under this ideology. */
  stateOwned: number;
  /** Added will to go to war. */
  war: number;
  /** Era from which the idea exists. */
  era: number;
  desc: string;
  effects: string;
}

export const IDEOLOGIES: IdeologyDef[] = [
  { id: 0, name: 'Capitalismo', adj: 'capitalista', color: [52, 132, 214], market: 1, auth: 0, nation: 0.3, stateOwned: 0, war: 0, era: 8, desc: 'Livre mercado, propriedade privada e Estado pequeno.', effects: 'Impostos baixos, comércio aberto, muitas empresas privadas, crescimento alto e desigualdade maior.' },
  { id: 1, name: 'Socialismo', adj: 'socialista', color: [214, 66, 66], market: -0.55, auth: -0.1, nation: 0.2, stateOwned: 0.3, war: 0, era: 9, desc: 'Igualdade social, Estado de bem-estar e setores estratégicos públicos.', effects: 'Impostos e gastos sociais altos, estatais de energia e mineração, menos desigualdade.' },
  { id: 2, name: 'Comunismo', adj: 'comunista', color: [176, 20, 30], market: -1, auth: 0.8, nation: 0.1, stateOwned: 1, war: 0.3, era: 9, desc: 'Economia planejada, fim da propriedade privada, partido único.', effects: 'Todas as grandes empresas são estatais; industrialização rápida, mas pouca inovação na era moderna; hostilidade a capitalistas.' },
  { id: 3, name: 'Liberalismo', adj: 'liberal', color: [244, 196, 48], market: 0.6, auth: -0.6, nation: 0.1, stateOwned: 0, war: -0.2, era: 8, desc: 'Liberdades individuais, Estado de direito e mercado.', effects: 'Direitos civis amplos, comércio e imigração abertos, mais inovação.' },
  { id: 4, name: 'Conservadorismo', adj: 'conservador', color: [30, 74, 156], market: 0.4, auth: 0.25, nation: 0.5, stateOwned: 0, war: 0, era: 6, desc: 'Tradição, religião, ordem e mudanças lentas.', effects: 'Mais segurança e defesa, menos imigração e gasto social; estabilidade em sociedades rurais e religiosas.' },
  { id: 5, name: 'Nacionalismo', adj: 'nacionalista', color: [122, 78, 44], market: 0.2, auth: 0.4, nation: 1, stateOwned: 0.1, war: 0.5, era: 8, desc: 'A nação acima de tudo: soberania, fronteiras e glória.', effects: 'Protecionismo, fronteiras fechadas, exército forte, reivindica territórios perdidos.' },
  { id: 6, name: 'Monarquismo', adj: 'monarquista', color: [128, 60, 160], market: 0, auth: 0.6, nation: 0.5, stateOwned: 0.1, war: 0.2, era: 0, desc: 'O poder vem do rei e da tradição dinástica.', effects: 'Poder hereditário; estável enquanto o povo é pouco instruído.' },
  { id: 7, name: 'Democracia', adj: 'democrático', color: [46, 160, 120], market: 0, auth: -0.5, nation: 0.2, stateOwned: 0.1, war: -0.3, era: 8, desc: 'Governo eleito pelo povo, direitos civis e bem-estar moderado.', effects: 'Eleições, imprensa livre, menos agitação quando a economia vai bem; democracias raramente lutam entre si.' },
  { id: 8, name: 'Autoritarismo', adj: 'autoritário', color: [96, 96, 104], market: 0, auth: 0.8, nation: 0.6, stateOwned: 0.15, war: 0.3, era: 6, desc: 'Poder concentrado, censura e repressão em nome da ordem.', effects: 'Reprime protestos (menos agitação a curto prazo), menos inovação, inquietação cresce com a escolaridade.' },
  { id: 9, name: 'Fascismo', adj: 'fascista', color: [40, 40, 40], market: 0.1, auth: 1, nation: 1, stateOwned: 0.25, war: 0.9, era: 10, desc: 'Nacionalismo extremo, culto ao líder, partido único e militarismo.', effects: 'Rearmamento e guerras de conquista, perseguição, protecionismo; inimigo de comunistas e democracias.' },
  { id: 10, name: 'Anarquismo', adj: 'anarquista', color: [20, 20, 20], market: -0.5, auth: -1, nation: 0, stateOwned: 0, war: -0.2, era: 9, desc: 'Sociedade sem Estado, autogestão e cooperação voluntária.', effects: 'Movimento popular: greves gerais e protestos quando forte; não governa países.' },
];

const HOSTILE: [number, number][] = [
  [Ideo.COMMUNISM, Ideo.CAPITALISM], [Ideo.COMMUNISM, Ideo.FASCISM], [Ideo.COMMUNISM, Ideo.MONARCHISM], [Ideo.COMMUNISM, Ideo.LIBERALISM],
  [Ideo.FASCISM, Ideo.DEMOCRACY], [Ideo.FASCISM, Ideo.LIBERALISM], [Ideo.FASCISM, Ideo.ANARCHISM], [Ideo.FASCISM, Ideo.SOCIALISM],
  [Ideo.ANARCHISM, Ideo.AUTHORITARIANISM], [Ideo.ANARCHISM, Ideo.MONARCHISM],
];
const FRIENDLY: [number, number][] = [
  [Ideo.DEMOCRACY, Ideo.LIBERALISM], [Ideo.DEMOCRACY, Ideo.SOCIALISM], [Ideo.LIBERALISM, Ideo.CAPITALISM], [Ideo.CONSERVATISM, Ideo.CAPITALISM],
  [Ideo.NATIONALISM, Ideo.CONSERVATISM], [Ideo.AUTHORITARIANISM, Ideo.NATIONALISM], [Ideo.MONARCHISM, Ideo.CONSERVATISM], [Ideo.SOCIALISM, Ideo.COMMUNISM],
];

/** How well two ideologies get along: −1 enemies … +1 the same. */
export function ideologyAffinity(a: number, b: number): number {
  if (a < 0 || b < 0 || a >= IDEOLOGY_COUNT || b >= IDEOLOGY_COUNT) return 0;
  if (a === b) return 1;
  for (const [x, y] of HOSTILE) if ((x === a && y === b) || (x === b && y === a)) return -1;
  for (const [x, y] of FRIENDLY) if ((x === a && y === b) || (x === b && y === a)) return 0.6;
  const A = IDEOLOGIES[a];
  const B = IDEOLOGIES[b];
  const d = Math.hypot((A.market - B.market) * 0.5, (A.auth - B.auth) * 0.6, (A.nation - B.nation) * 0.4);
  return clamp(0.8 - d * 1.2, -1, 1);
}

export function ideologyName(id: number): string {
  return id >= 0 && id < IDEOLOGY_COUNT ? IDEOLOGIES[id].name : 'Tradição tribal';
}

/** Gives a country saved by an earlier version its ideology fields. */
export function migrateIdeology(p: Polity): void {
  if (p.ideology === undefined) p.ideology = -1;
  if (!Array.isArray(p.ideoSupport) || p.ideoSupport.length !== IDEOLOGY_COUNT) p.ideoSupport = new Array(IDEOLOGY_COUNT).fill(0);
  if (p.ideoSince === undefined) p.ideoSince = p.founded ?? 0;
}

function eraOfPolity(sim: Simulation, p: Polity): number {
  const cap = sim.settlements[p.capital];
  return cap ? eraOf(cap.tech) : 0;
}

/** The ideology of a democratic government: that of the party in power. */
function partyIdeo(party: Party | null, era: number): number {
  if (!party) return Ideo.DEMOCRACY;
  if (party.nationalist) return Ideo.NATIONALISM;
  if (party.green) return Ideo.DEMOCRACY;
  // Labour and socialist parties govern as (democratic) socialists, the centre as plain democrats.
  if (party.econ < -0.3) return era >= 9 ? Ideo.SOCIALISM : Ideo.DEMOCRACY;
  if (party.econ <= 0.25) return Ideo.DEMOCRACY;
  if (party.social >= 0.35) return Ideo.CONSERVATISM;
  return party.econ > 0.6 && era >= 8 ? Ideo.CAPITALISM : Ideo.LIBERALISM;
}

/** The ideology the government of a country follows now. */
export function rulingIdeology(sim: Simulation, p: Polity): number {
  if (!p.alive || p.stage < 3) return -1;
  const era = eraOfPolity(sim, p);
  switch (p.gov) {
    case Gov.MONARCHY:
      return Ideo.MONARCHISM;
    case Gov.CONST_MONARCHY:
    case Gov.PRES_REPUBLIC:
    case Gov.PARL_REPUBLIC:
      return partyIdeo(sim.parties[p.ruling] ?? null, era);
    case Gov.JUNTA:
      return p.ideology === Ideo.FASCISM || p.ideology === Ideo.COMMUNISM ? p.ideology : Ideo.AUTHORITARIANISM;
    case Gov.DICTATORSHIP: {
      if (p.ideology === Ideo.FASCISM || p.ideology === Ideo.COMMUNISM || p.ideology === Ideo.AUTHORITARIANISM || p.ideology === Ideo.NATIONALISM) return p.ideology;
      const s = p.ideoSupport;
      if (era >= 10 && s[Ideo.FASCISM] > s[Ideo.COMMUNISM] && s[Ideo.FASCISM] > 0.12) return Ideo.FASCISM;
      if (era >= 9 && s[Ideo.COMMUNISM] > 0.15) return Ideo.COMMUNISM;
      return Ideo.AUTHORITARIANISM;
    }
    default:
      return -1;
  }
}

/** Wealth inequality (Gini 0…1) of the people we follow in a country. */
export function inequalityOf(sim: Simulation, p: Polity): number {
  const pp = sim.people;
  const w: number[] = [];
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    const step = Math.max(1, Math.floor(s.members.length / 400));
    for (let k = 0; k < s.members.length; k += step) {
      const i = s.members[k];
      if (pp.alive[i]) w.push(Math.max(0, pp.wealth[i]));
    }
    if (w.length > 4000) break;
  }
  if (w.length < 8) return 0.35;
  w.sort((a, b) => a - b);
  let cum = 0;
  let weighted = 0;
  for (let k = 0; k < w.length; k++) {
    cum += w[k];
    weighted += (k + 1) * w[k];
  }
  if (cum <= 0) return 0.35;
  const n = w.length;
  return clamp01((2 * weighted) / (n * cum) - (n + 1) / n);
}

/** Faith, schooling and leanings of the people we follow (averages). */
function mood(sim: Simulation, p: Polity): { faith: number; left: number; right: number } {
  const pp = sim.people;
  let n = 0;
  let faith = 0;
  let left = 0;
  let right = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (!s) continue;
    const step = Math.max(1, Math.floor(s.members.length / 150));
    for (let k = 0; k < s.members.length; k += step) {
      const i = s.members[k];
      if (!pp.alive[i]) continue;
      faith += pp.traits[i * TRAIT_COUNT + Trait.FAITH] / 100 + ((pp.tbits[i] & (1 << T.DEVOUT)) !== 0 ? 0.3 : 0);
      const [e] = personIdeology(sim, i);
      if (e < -0.3) left++;
      else if (e > 0.3) right++;
      n++;
    }
    if (n > 2500) break;
  }
  if (n === 0) return { faith: 0.5, left: 0.3, right: 0.3 };
  return { faith: clamp01(faith / n), left: left / n, right: right / n };
}

/** What the people of a country would support, given its conditions (shares summing to 1). */
export function supportTarget(sim: Simulation, p: Polity, gini: number, influence: Float32Array | null): number[] {
  const e = p.eco;
  const era = eraOfPolity(sim, p);
  const cap = sim.settlements[p.capital];
  const knowsDemocracy = !!cap && cap.tech[Tech.DEMOCRACY] === 1;
  const gdp = Math.max(1, e.gdp);
  const lit = e.literacy;
  const crisis = e.crisis > 0 ? 1 : 0;
  const unemp = e.unemployment;
  const industry = e.industry / gdp;
  const rural = e.agri / gdp;
  const rich = clamp01(Math.log10(Math.max(100, e.gdpPc)) / 4.7 - 0.3);
  let grievance = 0;
  for (const v of Object.values(p.grievances)) grievance += v;
  grievance = clamp01(grievance / 40);
  const lost = p.claims.some((id) => sim.settlements[id] && sim.settlements[id]!.polity !== p.id) ? 1 : 0;
  const war = sim.warStatus(p.id) !== 0 ? 1 : 0;
  const losing = sim.isLosingWar(p.id) ? 1 : 0;
  const autoc = isAutocracy(p.gov) ? 1 : 0;
  const m = mood(sim, p);
  const w = new Array(IDEOLOGY_COUNT).fill(0);
  w[Ideo.CAPITALISM] = 0.25 + 0.6 * rich + 4 * Math.max(0, e.growth) + 0.3 * p.policy.tradeOpen + 0.5 * m.right;
  w[Ideo.SOCIALISM] = 0.15 + 1.2 * gini + 2.5 * unemp + 0.8 * industry + 0.3 * lit + 0.5 * m.left;
  w[Ideo.COMMUNISM] = 0.04 + 0.9 * Math.max(0, gini - 0.3) + 2 * Math.max(0, unemp - 0.06) + 0.35 * crisis + 0.3 * losing + 0.25 * industry + 0.15 * autoc;
  w[Ideo.LIBERALISM] = 0.15 + 0.6 * lit + 0.35 * rich + 0.2 * autoc * lit;
  w[Ideo.CONSERVATISM] = 0.25 + 0.9 * m.faith + 0.6 * rural + 0.2 * (1 - lit);
  w[Ideo.NATIONALISM] = 0.1 + 0.5 * grievance + 0.4 * lost + 0.3 * war + 0.2 * m.faith * 0.5;
  w[Ideo.MONARCHISM] = (p.gov === Gov.MONARCHY || p.gov === Gov.CONST_MONARCHY ? 0.6 : 0.08) * (1.3 - lit) + (era < 8 ? 1.2 : 0);
  w[Ideo.DEMOCRACY] = knowsDemocracy ? 0.2 + 0.9 * lit + 0.3 * autoc * lit + (isDemocracy(p.gov) ? 0.3 : 0) : 0;
  w[Ideo.AUTHORITARIANISM] = 0.08 + 0.5 * p.unrest + 0.3 * crisis + 0.2 * war + 0.2 * (1 - lit);
  w[Ideo.FASCISM] = 0.01 + 0.4 * crisis + 1.5 * Math.max(0, unemp - 0.08) + 0.35 * grievance + 0.3 * lost + 0.2 * losing;
  w[Ideo.ANARCHISM] = 0.01 + 0.35 * Math.max(0, p.unrest - 0.3) + 0.15 * autoc + 0.25 * Math.max(0, gini - 0.45);
  // Ideas spread from allies and trading partners; governments promote their own.
  if (influence) for (let k = 0; k < IDEOLOGY_COUNT; k++) w[k] += influence[k];
  if (p.ideology >= 0) w[p.ideology] += autoc ? 0.8 : 0.3;
  for (let k = 0; k < IDEOLOGY_COUNT; k++) {
    const def = IDEOLOGIES[k];
    if (era < def.era) w[k] = 0;
    if (k === Ideo.DEMOCRACY && !knowsDemocracy && era < 8) w[k] = 0;
  }
  let sum = 0;
  for (let k = 0; k < IDEOLOGY_COUNT; k++) sum += Math.max(0, w[k]);
  if (sum <= 0) {
    w.fill(0);
    w[Ideo.MONARCHISM] = 1;
    return w;
  }
  return w.map((v) => Math.max(0, v) / sum);
}

/** Yearly: support moves with the conditions; governments, revolutions and their consequences. */
export function ideologyYearly(sim: Simulation): void {
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
  for (const p of states) migrateIdeology(p);
  // Influence of friends: trading partners and allies spread their ruling ideology.
  const influence = new Map<number, Float32Array>();
  for (const [k, r] of sim.relations) {
    if (!r.trade && !r.alliance) continue;
    const a = sim.polities[Math.floor(k / 65536)];
    const b = sim.polities[k % 65536];
    if (!a || !b || !a.alive || !b.alive) continue;
    const add = (to: Polity, from: Polity): void => {
      if (from.ideology < 0 || to.stage < 3) return;
      let f = influence.get(to.id);
      if (!f) influence.set(to.id, (f = new Float32Array(IDEOLOGY_COUNT)));
      f[from.ideology] = Math.min(0.4, f[from.ideology] + (r.alliance ? 0.1 : 0.05));
    };
    add(a, b);
    add(b, a);
  }
  for (const p of states) {
    const gini = inequalityOf(sim, p);
    p.gini = gini;
    const target = supportTarget(sim, p, gini, influence.get(p.id) ?? null);
    const s = p.ideoSupport;
    const first = s.every((v) => v === 0);
    for (let k = 0; k < IDEOLOGY_COUNT; k++) s[k] = first ? target[k] : s[k] * 0.8 + target[k] * 0.2;
    revolutions(sim, p);
    const ruling = rulingIdeology(sim, p);
    if (ruling !== p.ideology) adopt(sim, p, ruling, null);
  }
}

/** Movements that take power by force, and general strikes. */
export function revolutions(sim: Simulation, p: Polity): void {
  if (!sim.config.rules.revolts) return;
  const era = eraOfPolity(sim, p);
  if (era < 9) return;
  const s = p.ideoSupport;
  const rng = sim.rng;
  const cap = sim.settlements[p.capital];
  if (!cap) return;
  // Communist revolution: strong movement, unrest, an autocracy or a crisis.
  if (p.ideology !== Ideo.COMMUNISM && s[Ideo.COMMUNISM] > 0.24 && p.unrest > 0.35 && (isAutocracy(p.gov) || p.eco.crisis > 0)) {
    if (rng.chance(clamp((s[Ideo.COMMUNISM] - 0.2) * 1.5 * p.unrest, 0, 0.35))) {
      seize(sim, p, Ideo.COMMUNISM, 'revolução comunista', (e) => e < -0.3);
      return;
    }
  }
  // Fascist takeover: a democracy in crisis with a strong extreme-right movement.
  if (era >= 10 && p.ideology !== Ideo.FASCISM && isDemocracy(p.gov) && s[Ideo.FASCISM] > 0.2 && (p.eco.crisis > 0 || p.eco.unemployment > 0.14 || sim.isLosingWar(p.id))) {
    if (rng.chance(clamp((s[Ideo.FASCISM] - 0.15) * 1.6 * (0.5 + p.unrest), 0, 0.3))) {
      seize(sim, p, Ideo.FASCISM, 'ascensão fascista', (_e, so) => so > 0.3);
      return;
    }
  }
  // General strikes: the economy stops for a while (econ.ts reads eco.strike).
  if (s[Ideo.ANARCHISM] + s[Ideo.SOCIALISM] * 0.5 > 0.2 && p.unrest > 0.45 && p.eco.strike <= 0 && rng.chance(0.35)) {
    p.eco.strike = 1 + rng.int(3);
    sim.events.news(sim.day, 'polity', `Greve geral em ${polityDisplayName(p)}: sindicatos e movimentos anarquistas param fábricas e transportes contra o governo.`, cap.x, cap.y, 1, { country: p.id, headline: `Greve geral em ${p.name}` });
  }
}

/** A movement takes power: a new regime with a leader of its own. */
function seize(sim: Simulation, p: Polity, ideo: number, reason: string, fits: (econ: number, social: number) => boolean): void {
  const before = polityDisplayName(p);
  if (p.gov !== Gov.DICTATORSHIP) changeGovernment(sim, p, Gov.DICTATORSHIP, reason);
  const leader = findLeaderCandidate(sim, p, (i) => {
    const [e, so] = personIdeology(sim, i);
    return fits(e, so);
  });
  if (leader >= 0) setRuler(sim, p, leader, reason, 2);
  const cap = sim.settlements[p.capital];
  if (cap) {
    sim.events.news(sim.day, 'polity', `${reason === 'revolução comunista' ? 'Revolução comunista' : 'Os fascistas tomam o poder'} em ${before}: ${sim.nameOfUid(p.ruler) || 'o novo líder'} instaura um regime de partido único.`, cap.x, cap.y, 3, {
      country: p.id,
      headline: reason === 'revolução comunista' ? `Revolução comunista em ${p.name}` : `Fascistas tomam o poder em ${p.name}`,
    });
  }
  adopt(sim, p, ideo, reason);
}

/** A country's government adopts an ideology, with its consequences. */
function adopt(sim: Simulation, p: Polity, ideo: number, reason: string | null): void {
  const old = p.ideology;
  p.ideology = ideo;
  p.ideoSince = sim.day;
  if (ideo < 0) return;
  const cap = sim.settlements[p.capital];
  const era = eraOfPolity(sim, p);
  p.chronicle.push({ day: sim.day, text: `Ideologia no poder: ${ideologyName(ideo)}${old >= 0 ? ` (antes: ${ideologyName(old)})` : ''}.` });
  if (cap && old >= 0 && era >= 8 && !reason) {
    sim.events.news(sim.day, 'polity', `${polityDisplayName(p)} passa a ter um governo ${IDEOLOGIES[ideo].adj} (antes, ${IDEOLOGIES[old].adj}).`, cap.x, cap.y, 1, { country: p.id, headline: `Governo ${IDEOLOGIES[ideo].adj} em ${p.name}` });
  }
  ownership(sim, p, ideo, old);
}

/** Nationalisations and privatisations when a new ideology takes power. */
function ownership(sim: Simulation, p: Polity, ideo: number, old: number): void {
  const cap = sim.settlements[p.capital];
  const def = IDEOLOGIES[ideo];
  const wasShare = old >= 0 ? IDEOLOGIES[old].stateOwned : 0;
  let taken: string[] = [];
  let sold: string[] = [];
  for (const c of sim.companies) {
    if (!c.alive || c.country !== p.id) continue;
    // Strategic sectors (mining, energy, finance) go first; communists take everything. Moderate
    // socialists in a democracy (labour parties) leave the companies alone.
    const strategic = c.sector === 4 || c.sector === 6 || c.sector === 5;
    const party = sim.parties[p.ruling];
    const radical = !isDemocracy(p.gov) || (party ? party.econ < -0.6 : true);
    const nationalise = def.stateOwned >= 1 || (def.stateOwned >= 0.25 && strategic && radical);
    if (nationalise && !c.state) {
      c.state = true;
      c.history.push({ day: sim.day, text: 'Estatizada pelo governo.' });
      taken.push(c.name);
    } else if (!nationalise && c.state && def.stateOwned < wasShare && def.market > 0.3) {
      c.state = false;
      c.history.push({ day: sim.day, text: 'Privatizada.' });
      sold.push(c.name);
    }
  }
  if (def.stateOwned >= 1) {
    // Foreign firms are expropriated: their branches close.
    for (const c of sim.companies) {
      if (!c.alive || c.country === p.id || !c.branches.includes(p.id)) continue;
      c.branches = c.branches.filter((b) => b !== p.id);
      c.history.push({ day: sim.day, text: `Filial em ${p.name} expropriada.` });
      taken.push(c.name);
    }
  }
  if (!cap) return;
  taken = taken.slice(0, 50);
  sold = sold.slice(0, 50);
  if (taken.length > 0) {
    sim.events.news(sim.day, 'economy', `O governo de ${polityDisplayName(p)} estatiza ${taken.length} empresa${taken.length > 1 ? 's' : ''}, entre elas a ${taken[0]}.`, cap.x, cap.y, taken.length > 3 ? 2 : 1, { country: p.id, headline: `${p.name} estatiza empresas` });
  }
  if (sold.length > 0) {
    sim.events.news(sim.day, 'economy', `${polityDisplayName(p)} privatiza ${sold.length} estata${sold.length > 1 ? 'is' : 'l'}, entre elas a ${sold[0]}.`, cap.x, cap.y, 1, { country: p.id, headline: `${p.name} privatiza estatais` });
  }
}

// ───────────────────────────── effects ─────────────────────────────

/** Adjusts the policy a government wants by its ideology. */
export function ideologyPolicy(p: Polity, pol: Policy, era: number): void {
  if (p.ideology < 0) return;
  const d = IDEOLOGIES[p.ideology];
  const modern = era >= 9 ? 1 : 0.4;
  pol.tax = clamp(pol.tax - 0.06 * d.market * modern + 0.04 * d.stateOwned * modern, 0.04, 0.6);
  pol.spend[Spend.WELFARE] = Math.max(0, pol.spend[Spend.WELFARE] - 0.05 * d.market + (p.ideology === Ideo.SOCIALISM ? 0.05 : 0));
  pol.spend[Spend.DEFENSE] = Math.max(0.03, pol.spend[Spend.DEFENSE] + 0.06 * d.war + 0.03 * d.nation);
  pol.spend[Spend.SECURITY] = Math.max(0.03, pol.spend[Spend.SECURITY] + 0.05 * Math.max(0, d.auth));
  pol.spend[Spend.EDUCATION] = Math.max(0.02, pol.spend[Spend.EDUCATION] + (p.ideology === Ideo.COMMUNISM || p.ideology === Ideo.LIBERALISM || p.ideology === Ideo.DEMOCRACY ? 0.03 : 0));
  const sum = pol.spend.reduce((a, b) => a + b, 0);
  for (let k = 0; k < pol.spend.length; k++) pol.spend[k] /= sum;
  pol.tradeOpen = clamp(pol.tradeOpen + 0.2 * d.market - 0.25 * Math.max(0, d.nation - 0.4) - (p.ideology === Ideo.COMMUNISM ? 0.2 : 0), 0.03, 1);
  pol.immigration = clamp(pol.immigration - 0.35 * Math.max(0, d.nation - 0.3) - 0.15 * Math.max(0, d.auth) + 0.15 * Math.max(0, -d.auth), 0, 1);
  if (d.war >= 0.5) pol.conscription = true;
  pol.printing = clamp(pol.printing + 0.1 * d.stateOwned, 0, 0.85);
}

/**
 * Productivity of the economy under an ideology: planned economies industrialise fast but fall
 * behind in the information age; free markets innovate; repression and strikes cost output.
 */
export function ideologyProductivity(p: Polity, era: number): number {
  let k = 1;
  if (p.ideology >= 0) {
    const d = IDEOLOGIES[p.ideology];
    if (d.stateOwned >= 1) k *= era >= 10 ? 0.8 : 1.04;
    else k *= 1 + 0.04 * d.market - 0.05 * Math.max(0, d.auth - 0.5);
  }
  if ((p.eco.strike ?? 0) > 0) k *= 0.9;
  return k;
}

/** Research speed under an ideology (free societies innovate more). */
export function innovationFactor(p: Polity): number {
  if (p.ideology < 0) return 1;
  const d = IDEOLOGIES[p.ideology];
  return clamp(1 - 0.18 * d.auth + (p.ideology === Ideo.COMMUNISM ? 0.08 : 0), 0.75, 1.2);
}

/** Civil rights (0 none … 1 full), from the regime and its ideology. */
export function civilRights(p: Polity): number {
  if (p.stage < 3) return 0.5;
  const d = p.ideology >= 0 ? IDEOLOGIES[p.ideology] : null;
  let r = isDemocracy(p.gov) ? 0.75 : p.gov === Gov.MONARCHY ? 0.35 : 0.25;
  if (d) r -= 0.2 * d.auth;
  return clamp(r, 0.05, 1);
}

/**
 * Monthly unrest added by ideology: repression holds protests down for a while, but an educated
 * people resents it; movements opposed to the government stir trouble in proportion to their
 * support.
 */
export function ideologyUnrest(p: Polity): number {
  if (p.ideology < 0 || p.stage < 3) return 0;
  const d = IDEOLOGIES[p.ideology];
  let u = -0.08 * Math.max(0, d.auth) + 0.12 * Math.max(0, d.auth) * p.eco.literacy;
  let opposed = 0;
  for (let k = 0; k < IDEOLOGY_COUNT; k++) if (ideologyAffinity(k, p.ideology) < 0) opposed += p.ideoSupport[k] ?? 0;
  u += 0.15 * opposed;
  if ((p.eco.strike ?? 0) > 0) u += 0.05;
  return u;
}

/** Extra will to start wars. */
export function warLust(p: Polity): number {
  return p.ideology >= 0 ? IDEOLOGIES[p.ideology].war : 0;
}

/** Share of new large companies founded by private owners (0 under communism). */
export function privateEnterprise(p: Polity): number {
  if (p.ideology < 0) return 1;
  const d = IDEOLOGIES[p.ideology];
  return clamp(1 + 0.3 * d.market - d.stateOwned, 0, 1.3);
}

/** Years an ideology has been in power. */
export function yearsInPower(sim: Simulation, p: Polity): number {
  return (sim.day - (p.ideoSince ?? 0)) / DAYS_PER_YEAR;
}
