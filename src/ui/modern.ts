import { SPECIES } from '../sim/animals';
import { DAYS_PER_YEAR, formatDate, yearShown } from '../sim/Clock';
import { SECTORS, moneyShort } from '../sim/companies';
import { GOV_NAMES, SPENDING, headTitle, ideologyName, isDemocracy, polityDisplayName, relKey, type Polity } from '../sim/country';
import { NEWS_CATEGORIES, formatMinute, type NewsCategory, type SimEvent } from '../sim/events';
import { PFlag } from '../sim/People';
import { countryEra, partyIdeology, rulerSlot } from '../sim/politics';
import { isNation } from '../sim/sandbox';
import { RULE_DEFS } from '../sim/rules';
import type { Simulation } from '../sim/Simulation';
import { LANDMARK_NAMES, type Settlement } from '../sim/Settlement';
import { ERA_NAMES, eraOf } from '../sim/tech';
import { JOB_COUNT, Sex, jobName, settlementClass } from '../sim/types';
import { DEPOSITS } from '../world/resources';
import { DISTRICT_NAMES } from '../world/World';
import { compact, esc, meter, num, pct, sparkline } from './dom';
import { flagSvg } from './flags';
import type { PanelView } from './panels';
import { countryCurrencyHtml, countryOrgsHtml, currencyWindowHtml, lineChart, orgsWindowHtml } from './finance';
import { currencyOf, formatValue } from '../sim/currency';
import { orgDo } from '../sim/orgNames';
import { IDEOLOGIES, civilRights, ideologyName as ideoName } from '../sim/ideology';
import { PLANT_NAMES } from '../sim/business';
import { footballWindowHtml } from './football';
import { rankingsWindowHtml } from './rankings';
import { ARMY_MODE_NAMES, ArmyMode } from '../sim/armies';
import { studioWorksHtml } from './mediaUi';

/**
 * The modern side of the interface: countries, cities, companies, animals, the news center,
 * elections, international relations, the world economy, favourites and the rules of the world.
 * Builders return HTML; links carry data attributes resolved by the HUD.
 */

const kv = (rows: [string, string][]): string => `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;
const note = (t: string): string => `<p class="note">${t}</p>`;
const list = (rows: [string, string][]): string => (rows.length === 0 ? '<p class="note">Nada.</p>' : `<ul class="rows">${rows.map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join('')}</ul>`);
export const cLink = (sim: Simulation, id: number): string => {
  const p = sim.polities[id];
  return p ? `<a class="link" data-polity="${id}">${flagSvg(p.flag, 18, 12)} ${esc(p.name)}</a>` : '—';
};
export const sLink = (sim: Simulation, id: number): string => {
  const s = sim.settlements[id];
  return s ? `<a class="link" data-settlement="${id}">${esc(s.name)}</a>` : esc(sim.placeNames[id] ?? '—');
};
export const pLink = (sim: Simulation, uid: number): string => {
  const n = sim.nameOfUid(uid);
  if (!n) return '—';
  const alive = sim.people.slotOf(uid) >= 0;
  return `<a class="link${alive ? '' : ' dead'}" data-person="${uid}">${esc(n)}</a>${alive ? '' : ' †'}`;
};
export const coLink = (sim: Simulation, id: number): string => {
  const c = sim.companies[id];
  return c ? `<a class="link" data-company="${id}">${esc(c.name)}</a>` : '—';
};
const money = (v: number): string => moneyShort(v);
const signed = (v: number, digits = 1): string => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: digits })}%`;

function countryPopulation(sim: Simulation, p: Polity): number {
  let t = 0;
  for (const id of p.settlements) t += sim.settlements[id]?.population() ?? 0;
  return t;
}

function territory(sim: Simulation, p: Polity): number {
  // Counting tiles is costly; settlements' reach gives a fair estimate refreshed rarely.
  let a = 0;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s) a += s.catchment ? s.catchment.tiles : Math.PI * s.reach * s.reach * 0.5;
  }
  return a;
}

// ───────────────────────────── country ─────────────────────────────

export const COUNTRY_TABS = ['Resumo', 'Economia', 'Política', 'Estados', 'Relações', 'Defesa', 'Cidades', 'História'];

export function countryPanel(sim: Simulation, id: number, tab: number): PanelView | null {
  const p = sim.polities[id];
  if (!p) return null;
  const cap = sim.settlements[p.capital];
  const pop = countryPopulation(sim, p);
  const e = p.eco;
  const name = polityDisplayName(p);
  if (p.stage < 3) {
    // Bands, tribes and chiefdoms: no state yet.
    const nation = isNation(sim, p);
    const leader = cap ? sim.people.slotOf(cap.leaderUid) : -1;
    let html = '';
    if (nation) html += `<div class="country-head">${flagSvg(p.flag, 66, 44)}<div><b>${esc(name)}</b><br><span class="note">${esc(['Bando', 'Tribo', 'Chefatura'][p.stage])} · nação desde ${yearShown(p.nationDay)}</span></div></div>`;
    html += kv([
      ['Forma política', esc(['Bando', 'Tribo', 'Chefatura', 'Estado'][p.stage]) + (nation ? '' : ' <span class="note">(ainda não é uma nação)</span>')],
      ['Capital', cap ? sLink(sim, cap.id) : '—'],
      ['Líder', leader >= 0 ? pLink(sim, cap!.leaderUid) : '—'],
      ['População', `<b>${num(Math.round(pop))}</b>`],
      ['Território', `${num(Math.round(territory(sim, p)))} km²`],
      ['Aldeias e cidades', num(p.settlements.length)],
      ['Estados', 'Ainda sem divisão em estados'],
      ['Cultura', esc(sim.cultures[p.culture]?.name ?? '')],
      ['Era', esc(ERA_NAMES[countryEra(sim, p)])],
    ]);
    html += note(nation
      ? 'Uma nação jovem, sem Estado central, moeda nem economia nacional. Ao crescer e dominar a escrita e as leis, torna-se um reino, com capital, estados e capitais estaduais.'
      : 'Uma comunidade pequena. Quando tiver uma aldeia de verdade (cerca de 150 pessoas) ou várias aldeias, vira uma nação, com cor, fronteiras e estandarte no mapa.');
    if (p.settlements.length > 1) html += sec('Aldeias e cidades') + list(p.settlements.map((id) => sim.settlements[id]).filter((s): s is NonNullable<typeof s> => !!s && s.alive).sort((a, b) => b.population() - a.population()).slice(0, 30).map((s) => [sLink(sim, s.id) + (s.id === p.capital ? ' ★' : ''), num(Math.round(s.population()))]));
    html += `<div class="actions"><button class="btn small" data-act="rename-polity">Renomear</button>${nation ? '<button class="btn small" data-act="flag">Editar bandeira</button><button class="btn small" data-act="color">Mudar cor</button>' : ''}</div>`;
    return { title: name, subtitle: `${num(Math.round(pop))} pessoas · ${p.settlements.length} ${p.settlements.length === 1 ? 'aldeia' : 'aldeias e cidades'}`, tabs: ['Resumo'], html };
  }
  const ruler = rulerSlot(sim, p);
  const female = ruler >= 0 && sim.people.sex[ruler] === Sex.FEMALE;
  const party = sim.parties[p.ruling];
  let html = '';
  if (tab === 0) {
    html += `<div class="country-head">${flagSvg(p.flag, 66, 44)}<div><b>${esc(name)}</b><br><span class="note">${esc(GOV_NAMES[p.gov])}${p.independence !== p.founded && p.parentCountry >= 0 ? ` · independente desde ${yearShown(p.independence)}` : ''}</span></div></div>`;
    html += kv([
      ['Capital', cap ? sLink(sim, cap.id) : '—'],
      [headTitle(p, female), ruler >= 0 ? `${pLink(sim, p.ruler)}<br><span class="note">no cargo desde ${yearShown(p.rulerSince)}${party ? ` · ${esc(party.name)}` : ''}</span>` : '—'],
      ['População', `<b>${num(Math.round(pop))}</b>`],
      ['Território', `${num(Math.round(territory(sim, p)))} km²`],
      ['Cidades', num(p.settlements.length)],
      ['Estados', num(p.provinces.length)],
      ['Moeda', countryCurrencyHtml(sim, p.id)],
      ['Ideologia no poder', ideologyBadge(p.ideology) + (party ? ` <span class="note">${esc(party.name)} · ${esc(partyIdeology(party))}</span>` : '')],
      ['Organizações', countryOrgsHtml(sim, p.id)],
      ['Aprovação do governo', `${pct(p.approval)}${meter(p.approval)}`],
      ['Era', esc(ERA_NAMES[countryEra(sim, p)])],
      ['Cultura', esc(sim.cultures[p.culture]?.name ?? '')],
    ]);
    html += sec('Indicadores sociais');
    html += kv([
      ['PIB per capita', money(e.gdpPc)],
      ['Expectativa de vida', `${num(e.lifeExp, 1)} anos`],
      ['Alfabetização', `${pct(e.literacy)}${meter(e.literacy)}`],
      ['Desenvolvimento humano', `${num(e.dev, 2)}${meter(e.dev)}`],
      ['Desemprego', `${pct(e.unemployment)}${meter(e.unemployment, false)}`],
      ['Agitação social', `${pct(p.unrest)}${meter(p.unrest, false)}`],
    ]);
    html += `<div class="actions"><button class="btn small" data-act="rename-polity">Renomear</button><button class="btn small" data-act="flag">Editar bandeira</button><button class="btn small" data-act="color">Mudar cor</button></div>`;
  } else if (tab === 1) {
    html += '<div class="grid2">';
    html += `<div class="big"><small>PIB</small><b>${money(e.gdp)}</b></div>`;
    html += `<div class="big"><small>Crescimento</small><b>${signed(e.growth)}</b></div>`;
    html += `<div class="big"><small>Inflação</small><b>${signed(e.inflation)}</b></div>`;
    html += `<div class="big"><small>Desemprego</small><b>${pct(e.unemployment)}</b></div>`;
    html += '</div>';
    if (e.history.length > 2) html += sec('PIB ao longo dos anos') + sparkline(e.history.map((h) => h.gdp));
    html += kv([
      ['PIB per capita', money(e.gdpPc)],
      ['Agropecuária', money(e.agri)],
      ['Mineração', money(e.mining)],
      ['Indústria e empresas', money(e.industry)],
      ['Serviços', money(e.services)],
      ['Setor público', money(e.government)],
      ['Exportações', money(e.exports)],
      ['Importações', money(e.imports)],
      ['Arrecadação', money(e.revenue)],
      ['Gastos do governo', money(e.spending)],
      ['Dívida pública', `${money(e.debt)} <span class="note">(${pct(e.debt / Math.max(1, e.gdp))} do PIB)</span>`],
      ['Poder econômico', `${num(e.power, 1)}${meter(e.power / 100)}`],
      ['Situação', e.crisis > 0 ? '<b style="color:var(--bad)">em crise</b>' : e.growth > 0.04 ? 'em expansão' : e.growth < 0 ? 'em recessão' : 'estável'],
    ]);
    const money0 = currencyOf(sim, p);
    if (money0) {
      const union = p.currencyUnion >= 0 ? sim.blocs[p.currencyUnion] : null;
      html += sec('Moeda e banco central');
      html += kv([
        ['Moeda', countryCurrencyHtml(sim, p.id)],
        ['Símbolo', esc(money0.symbol)],
        ['Emissor', union && union.currency === money0 ? `Banco central ${esc(orgDo(union))} (moeda comum)` : `Banco central de ${esc(p.name)}`],
        ['Juros básicos', `${num(e.rate * 100, 1)}% ao ano`],
        ['Juro real', `${num((e.rate - e.inflation) * 100, 1)}%`],
      ]);
      const hist = money0.monthly && money0.monthly.length > 2 ? money0.monthly.slice(-120) : money0.history;
      if (hist.length > 2) html += lineChart([...hist, money0.value], [hist === money0.history ? 'anos atrás' : `${Math.round(hist.length / 12)} anos atrás`, 'hoje'], formatValue);
    }
    html += sec('Recursos minerais explorados');
    const deps = DEPOSITS.filter((d) => d.id > 0 && (p.knownDeposits & (1 << d.id)) !== 0).map((d) => d.name);
    html += deps.length > 0 ? `<div class="chips">${deps.map((d) => `<span class="chip">${esc(d)}</span>`).join('')}</div>` : note('Nenhum.');
    const firms = sim.companies.filter((c) => c.alive && c.country === p.id).sort((a, b) => b.marketValue - a.marketValue).slice(0, 8);
    html += sec('Maiores empresas');
    html += firms.length > 0 ? `<ul class="rows">${firms.map((c) => `<li><span>${coLink(sim, c.id)}</span><span>${money(c.marketValue)}</span></li>`).join('')}</ul>` : note('Ainda não há empresas.');
  } else if (tab === 2) {
    html += kv([
      ['Forma de governo', esc(GOV_NAMES[p.gov])],
      ['Aprovação', `${pct(p.approval)}${meter(p.approval)}`],
      ['Impostos', `${pct(p.policy.tax)} do PIB`],
      ['Abertura comercial', `${pct(p.policy.tradeOpen)}${meter(p.policy.tradeOpen)}`],
      ['Proteção ambiental', `${pct(p.policy.environment)}${meter(p.policy.environment)}`],
      ['Imigração', `${pct(p.policy.immigration)}${meter(p.policy.immigration)}`],
      ['Serviço militar', p.policy.conscription ? 'obrigatório' : 'voluntário'],
    ]);
    html += sec('Ideologia');
    const idef = p.ideology >= 0 ? IDEOLOGIES[p.ideology] : null;
    html += kv([
      ['No poder', `${ideologyBadge(p.ideology)}${p.ideoSince ? ` <span class="note">desde ${yearShown(p.ideoSince)}</span>` : ''}`],
      ['O que defende', idef ? esc(idef.desc) : 'Costumes e tradição dos antepassados.'],
      ['Efeitos', idef ? esc(idef.effects) : '—'],
      ['Direitos civis', `${pct(civilRights(p))}${meter(civilRights(p))}`],
      ['Desigualdade (Gini)', `${num(p.gini ?? 0, 2)}${meter(p.gini ?? 0, false)}`],
    ]);
    html += `<div class="sub">Apoio da população</div>${supportBars(p.ideoSupport)}`;
    html += sec('Orçamento');
    html += `<ul class="rows">${SPENDING.map((n, k) => `<li><span>${esc(n)}</span><span>${pct(p.policy.spend[k])}${meter(p.policy.spend[k] * 3)}</span></li>`).join('')}</ul>`;
    if (isDemocracy(p.gov)) {
      html += sec('Partidos e parlamento');
      const parties = p.parties.map((pid) => sim.parties[pid]).filter((x) => x && x.alive).sort((a, b) => b.seats - a.seats);
      html += parties.length > 0
        ? `<ul class="rows">${parties.map((pt) => `<li><span><i class="swatch" style="background:rgb(${pt.color.join(',')})"></i>${esc(pt.name)} <span class="note">${esc(partyIdeology(pt))}${pt.leader ? ` · ${esc(sim.nameOfUid(pt.leader))}` : ''}</span></span><span>${pct(pt.seats)}</span></li>`).join('')}</ul>`
        : note('Sem partidos.');
      html += kv([
        ['Última eleição', p.lastElection > 0 ? formatDate(p.lastElection) : '—'],
        ['Próxima eleição', p.nextElection > 0 ? formatDate(p.nextElection) : '—'],
      ]);
    }
    html += `<div class="actions"><button class="btn small" data-act="election">Convocar eleição</button><select class="mini" data-act="gov">${GOV_NAMES.map((g, k) => (k >= 3 ? `<option value="${k}"${k === p.gov ? ' selected' : ''}>${esc(g)}</option>` : '')).join('')}</select></div>`;
    html += note('Intervenções divinas: convocar eleições ou trocar a forma de governo têm as mesmas consequências que teriam se acontecessem por si.');
  } else if (tab === 3) {
    if (p.provinces.length === 0) html += note('O país ainda não está dividido em estados ou províncias (exige administração territorial).');
    for (const prId of p.provinces) {
      const pr = sim.provinces[prId];
      if (!pr || !pr.alive) continue;
      let ppop = 0;
      for (const sid of pr.settlements) ppop += sim.settlements[sid]?.population() ?? 0;
      html += `<div class="card-row"><b>${esc(pr.name)}</b> <span class="note">capital ${sLink(sim, pr.capital)} · ${num(Math.round(ppop))} hab. · ${pr.settlements.length} cidades</span><br><span class="note">Governo: ${pLink(sim, pr.governor)}</span> <button class="btn tiny" data-act="rename-province" data-id="${pr.id}">Renomear</button></div>`;
    }
  } else if (tab === 4) {
    const rows: string[] = [];
    for (const o of sim.polities) {
      if (!o.alive || o === p || o.stage < 2) continue;
      const r = sim.relations.get(relKey(p.id, o.id));
      if (!r) continue;
      const tags = [r.war ? '<b style="color:var(--bad)">em guerra</b>' : '', r.alliance ? 'aliança' : '', r.trade ? 'acordo comercial' : '', r.embargo ? 'embargo' : ''].filter(Boolean).join(' · ');
      rows.push(`<li><span>${cLink(sim, o.id)} <span class="note">${tags}</span></span><span>${r.opinion > 0 ? '+' : ''}${Math.round(r.opinion)}</span></li>`);
    }
    html += rows.length > 0 ? `<ul class="rows">${rows.join('')}</ul>` : note('Sem relações diplomáticas.');
    const blocs = sim.blocs.filter((b) => b.alive && b.members.includes(p.id));
    if (blocs.length > 0) html += sec('Blocos') + blocs.map((b) => `<span class="chip">${esc(b.name)}</span>`).join(' ');
    const others = sim.polities.filter((o) => o.alive && o !== p && o.stage >= 3);
    html += sec('Intervenção divina');
    html += `<div class="actions"><select class="mini" data-act="war-target">${others.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select><button class="btn small danger" data-act="war">Declarar guerra</button><button class="btn small" data-act="peace">Impor a paz</button><button class="btn small" data-act="ally">Forçar aliança</button></div>`;
  } else if (tab === 5) {
    html += kv([
      ['Soldados', num(Math.round(p.army.soldiers))],
      ['Força militar', num(Math.round(p.army.strength))],
      ['Gasto com defesa', money(e.spending * p.policy.spend[4])],
      ['Cansaço de guerra', `${pct(p.army.exhaustion)}${meter(p.army.exhaustion, false)}`],
      ['Baixas acumuladas', num(Math.round(p.army.casualties))],
    ]);
    const wars = sim.wars.filter((w) => w.attackers.includes(p.id) || w.defenders.includes(p.id)).slice(-8).reverse();
    html += sec('Guerras');
    html += wars.length > 0
      ? `<ul class="chron">${wars.map((w) => `<li><small>${yearShown(w.start)}${w.end ? `–${yearShown(w.end)}` : ''}</small><b>${esc(w.name)}</b> — ${esc(w.status === 'ativa' ? 'em andamento' : w.result)}</li>`).join('')}</ul>`
      : note('Nenhuma guerra.');
  } else if (tab === 6) {
    const list = p.settlements.map((sid) => sim.settlements[sid]).filter((s): s is Settlement => !!s && s.alive).sort((a, b) => b.population() - a.population());
    html += `<table class="tbl"><tr><th>Cidade</th><th>Tipo</th><th class="r">População</th></tr>${list
      .slice(0, 80)
      .map((s) => `<tr><td>${sLink(sim, s.id)}${s.id === p.capital ? ' ★' : ''}</td><td>${esc(settlementClass(s.population(), s.nomadic))}</td><td class="r">${num(Math.round(s.population()))}</td></tr>`)
      .join('')}</table>`;
  } else {
    html += p.chronicle.length > 0
      ? `<ul class="chron">${p.chronicle.slice().reverse().map((c) => `<li><small>${esc(formatDate(c.day))}</small>${esc(c.text)}</li>`).join('')}</ul>`
      : note('Nada registrado ainda.');
    if (e.history.length > 2) html += sec('População') + sparkline(e.history.map((h) => h.pop));
  }
  return { title: name, subtitle: `${GOV_NAMES[p.gov]} · ${compact(pop)} habitantes · PIB ${money(e.gdp)}`, tabs: COUNTRY_TABS, html };
}

// ───────────────────────────── city (modern additions) ─────────────────────────────

export function cityEconomyHtml(sim: Simulation, s: Settlement): string {
  const c = s.econ;
  const era = eraOf(s.tech);
  let html = kv([
    ['Classe', esc(settlementClass(s.population(), s.nomadic))],
    ['Renda média', `${money(c.income)} por pessoa/ano`],
    ['Riqueza', `${pct(c.wealth)}${meter(c.wealth)}`],
    ['Desemprego', `${pct(c.unemployment)}${meter(c.unemployment, false)}`],
    ['Trabalho informal', `${pct(c.informal)}${meter(c.informal, false)}`],
    ['Moradias precárias', `${pct(c.slum)}${meter(c.slum, false)}`],
    ['Educação', `${pct(c.education)}${meter(c.education)}`],
    ['Saúde', `${pct(c.health)}${meter(c.health)}`],
    ['Segurança', `${pct(c.safety)}${meter(c.safety)}`],
    ['Qualidade de vida', `${pct(c.happiness)}${meter(c.happiness)}`],
    ['Atratividade', `${num(c.attract, 2)}`],
    ['Danos (guerra, desastres)', `${pct(s.damage)}${meter(s.damage, false)}`],
  ]);
  const jobs: [string, number][] = [];
  for (let j = 1; j < JOB_COUNT; j++) if (c.jobMix[j] > 0.005) jobs.push([jobName(j, false, era), c.jobMix[j]]);
  jobs.sort((a, b) => b[1] - a[1]);
  if (jobs.length > 0) html += sec('Em que trabalham') + `<ul class="rows">${jobs.slice(0, 12).map(([n, v]) => `<li><span>${esc(n)}</span><span>${pct(v)}${meter(v * 3)}</span></li>`).join('')}</ul>`;
  const lm: string[] = [];
  for (let k = 0; k < s.landmarks.length; k++) if (s.landmarks[k] > 0) lm.push(`${LANDMARK_NAMES[k][era >= 9 ? 1 : 0]}${s.landmarks[k] > 1 ? ` (${s.landmarks[k]})` : ''}`);
  if (lm.length > 0) html += sec('Construções notáveis') + `<div class="chips">${lm.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>`;
  // Neighbourhoods.
  if (s.urbanTiles > 0) {
    const world = sim.world;
    const counts = new Map<number, number>();
    const r = Math.ceil(Math.sqrt(s.urbanTiles) + 3);
    for (let dy = -r; dy <= r; dy++) {
      const y = Math.round(s.y) + dy;
      if (y < 0 || y >= world.h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const i = y * world.w + (((Math.round(s.x) + dx) % world.w) + world.w) % world.w;
        if (world.owner[i] !== s.id) continue;
        const d = world.urban[i * 4];
        if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
      }
    }
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    html += sec(`Bairros (${num(s.urbanTiles)} km² urbanizados)`) + `<ul class="rows">${rows.map(([d, n]) => `<li><span>${esc(DISTRICT_NAMES[d])}</span><span>${num(n)} km²</span></li>`).join('')}</ul>`;
  }
  const firms = sim.companies.filter((co) => co.alive && co.hq === s.id);
  if (firms.length > 0) html += sec('Sedes de empresas') + `<ul class="rows">${firms.map((co) => `<li><span>${coLink(sim, co.id)}</span><span>${esc(SECTORS[co.sector].name)}</span></li>`).join('')}</ul>`;
  return html;
}

// ───────────────────────────── company ─────────────────────────────

export function companyPanel(sim: Simulation, id: number): PanelView | null {
  const c = sim.companies[id];
  if (!c) return null;
  const def = SECTORS[c.sector];
  let html = kv([
    ['Setor', esc(def.name)],
    ['Controle', c.state ? '<b>Estatal</b> (pertence ao governo)' : 'Privada'],
    ['Sede', `${sLink(sim, c.hq)} · ${cLink(sim, c.country)}<br><span class="note">${['escritórios', 'edifício-sede', 'torre corporativa / campus'][c.hqLevel ?? 0]}${c.leader ? ' · líder mundial do setor' : ''}</span>`],
    ['Fundação', `${formatDate(c.founded)}${c.founder ? `<br><span class="note">por ${pLink(sim, c.founder)}</span>` : ''}`],
    ['Presidente', pLink(sim, c.ceo)],
    ['Situação', c.alive ? (c.crisis || c.distress > 2 ? '<b style="color:var(--bad)">em crise financeira</b>' : 'ativa') : `fechada em ${formatDate(c.closed)}`],
    ['Funcionários', num(Math.round(c.employees))],
    ['Faturamento anual', money(c.revenue)],
    ['Lucro anual', money(c.profit)],
    ['Valor de mercado', money(c.marketValue)],
    ['Participação mundial no setor', pct(c.share)],
    ['Qualidade dos produtos', `${num(c.quality, 2)}${meter(c.quality / 3)}`],
    ['Caixa', money(c.cash)],
    ['Dívidas', money(c.debt)],
  ]);
  if (c.branches.length > 0) html += sec('Filiais no exterior') + c.branches.map((b) => cLink(sim, b)).join(' · ');
  const plants = (c.plants ?? []).filter((pl) => sim.settlements[pl.city]?.alive);
  if (plants.length > 0) html += sec('Unidades (visíveis no mapa)') + `<ul class="rows">${plants.map((pl) => `<li><span>${esc(PLANT_NAMES[pl.kind] ?? 'Unidade')} em ${sLink(sim, pl.city)}</span><span class="note">${cLink(sim, pl.country)} · desde ${yearShown(pl.opened)}</span></li>`).join('')}</ul>`;
  const studio = studioWorksHtml(sim, c.id);
  if (studio) html += studio;
  else if (c.products && c.products.length > 0) html += sec('Produtos lançados') + `<div class="chips">${c.products.slice().reverse().map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div>`;
  const rivals = sim.companies.filter((o) => o.alive && o !== c && o.sector === c.sector).sort((a, b) => b.marketValue - a.marketValue).slice(0, 6);
  if (rivals.length > 0) html += sec('Concorrentes') + `<ul class="rows">${rivals.map((o) => `<li><span>${coLink(sim, o.id)} <span class="note">${esc(sim.polities[o.country]?.name ?? '')}</span></span><span>${money(o.marketValue)}</span></li>`).join('')}</ul>`;
  html += sec('História') + (c.history.length > 0 ? `<ul class="chron">${c.history.slice().reverse().map((h) => `<li><small>${esc(formatDate(h.day))}</small>${esc(h.text)}</li>`).join('')}</ul>` : note('—'));
  html += `<div class="actions"><button class="btn small" data-act="rename-company" data-id="${c.id}">Renomear</button></div>`;
  return { title: c.name, subtitle: `${def.name} · ${sim.polities[c.country]?.name ?? ''} · ${money(c.marketValue)}`, tabs: [], html };
}

// ───────────────────────────── animal ─────────────────────────────

export function animalPanel(sim: Simulation, uid: number): PanelView | null {
  const a = sim.animals;
  const i = a.slotOf(uid);
  if (i < 0) {
    const d = a.dead.get(uid);
    if (!d) return null;
    const sp = SPECIES[d.species];
    return {
      title: `${d.name || sp.name} †`,
      subtitle: `${sp.name} · morreu em ${formatDate(d.deathDay)}`,
      tabs: [],
      html: kv([['Espécie', esc(sp.name)], ['Nascimento', formatDate(d.birthDay)], ['Morte', `${formatDate(d.deathDay)} (${esc(d.cause)})`], ['Lar', d.home ? sLink(sim, d.home) : 'vida selvagem']]),
    };
  }
  const sp = SPECIES[a.species[i]];
  const age = (sim.day - a.birthDay[i]) / DAYS_PER_YEAR;
  const fav = (a.flags[i] & 1) !== 0;
  const name = a.names.get(uid);
  const home = a.home[i];
  const html =
    kv([
      ['Espécie', esc(sp.name)],
      ['Idade', `${num(age, 1)} anos <span class="note">(vive até ~${sp.lifespan})</span>`],
      ['Sexo', a.sex[i] === 1 ? 'Fêmea' : 'Macho'],
      ['Condição', sp.domestic ? `Domesticado — ${home ? `pertence a ${sLink(sim, home)}` : 'sem dono'}` : 'Selvagem'],
      ['Comportamento', sp.predator ? 'Predador' : sp.domestic ? 'Criação' : 'Herbívoro'],
      ['Local', `${Math.round(a.x[i])}, ${Math.round(a.y[i])}`],
    ]) + `<div class="actions"><button class="btn small" data-act="fav-animal">${fav ? '★ Favorito' : '☆ Favoritar'}</button><button class="btn small" data-act="rename-animal">Dar um nome</button></div>`;
  return { title: name ? `${name}` : sp.name, subtitle: `${sp.name} · ${num(age, 1)} anos`, tabs: [], html };
}

// ───────────────────────────── windows ─────────────────────────────

export interface WindowState {
  sub: number;
  filter: string;
  /** People picked on the map (for the selection window). */
  picked?: number[];
  /** Currency window: chart period and converter inputs. */
  period?: string;
  conv?: { amount: number; from: string; to: string };
}

export const WINDOWS: { id: string; label: string; subtitle: string }[] = [
  { id: 'news', label: 'Notícias', subtitle: 'Central de notícias do mundo' },
  { id: 'countries', label: 'Países', subtitle: 'Todos os países e povos' },
  { id: 'cities', label: 'Cidades', subtitle: 'Maiores cidades do mundo' },
  { id: 'economy', label: 'Economia mundial', subtitle: 'PIB, comércio, preços e crises' },
  { id: 'companies', label: 'Empresas', subtitle: 'As maiores empresas do mundo' },
  { id: 'elections', label: 'Eleições', subtitle: 'Resultados e próximas eleições' },
  { id: 'relations', label: 'Relações internacionais', subtitle: 'Guerras, alianças, acordos e blocos' },
  { id: 'currencies', label: 'Moedas e câmbio', subtitle: 'Cotações, gráficos, conversor e bancos centrais' },
  { id: 'orgs', label: 'Organizações internacionais', subtitle: 'Membros, tratados, sedes, moedas comuns e histórias' },
  { id: 'ideologies', label: 'Ideologias', subtitle: 'Governos, apoio popular e efeitos de cada ideologia' },
  { id: 'football', label: 'Futebol', subtitle: 'Campeonatos, clubes, jogadores, transferências e Copas do Mundo' },
  { id: 'rankings', label: 'Rankings', subtitle: 'Os humanos mais ricos, fortes, influentes, poderosos, sábios e lendários' },
  { id: 'favorites', label: 'Favoritos', subtitle: 'Pessoas e animais que você acompanha' },
  { id: 'rules', label: 'Regras do mundo', subtitle: 'O que o mundo pode fazer' },
  { id: 'time', label: 'História e calendário', subtitle: 'Escolha o ano e a era do mundo' },
  { id: 'space', label: 'Centro espacial', subtitle: 'Corrida espacial: missões, agências, conquistas e astronautas' },
  { id: 'media', label: 'Cinema e jogos', subtitle: 'Filmes, jogos eletrônicos, estúdios, bilheterias, vendas e prêmios' },
  { id: 'energy', label: 'Energia', subtitle: 'Usinas hidrelétricas, nucleares e térmicas, matriz de cada país e acidentes' },
  { id: 'meteo', label: 'Central meteorológica', subtitle: 'Previsão do tempo por país, alertas, sistemas ativos e tornados' },
  { id: 'living', label: 'População individual', subtitle: 'O que cada habitante está fazendo, necessidades, viagens e limites por país' },
  { id: 'settings', label: 'Configurações da simulação', subtitle: 'População, símbolos do mapa, clima e som' },
  { id: 'selection', label: 'Seleção', subtitle: 'Os humanos que você selecionou' },
];

function newsItem(sim: Simulation, e: SimEvent): string {
  const links = [e.country >= 0 && sim.polities[e.country] ? cLink(sim, e.country) : '', e.company >= 0 && sim.companies[e.company] ? coLink(sim, e.company) : '', e.person ? pLink(sim, e.person) : ''].filter(Boolean).join(' · ');
  let extra = '';
  if (e.data && e.data.candidates) {
    const best = Math.max(...e.data.candidates.map((c) => c.pct));
    extra = `<ul class="rows small">${e.data.candidates.map((c) => `<li><span><i class="swatch" style="background:rgb(${c.color.join(',')})"></i>${c.uid ? pLink(sim, c.uid) : esc(c.name)} <span class="note">${esc(c.party)}</span>${c.pct === best ? ' ✔' : ''}</span><span>${num(c.pct, 1)}%</span></li>`).join('')}</ul>`;
  }
  const place = e.settlement && sim.settlements[e.settlement] ? sim.settlements[e.settlement]!.name : e.country >= 0 && sim.polities[e.country] ? sim.polities[e.country].name : '';
  return `<article class="news i${e.importance}"><small>${esc(formatDate(e.day))}, ${formatMinute(e.minute)}${place ? ` · ${esc(place)}` : ''} · ${esc(NEWS_CATEGORIES.find((c) => c.id === e.category)?.label ?? '')}</small><h4><a class="link" data-goto="${e.x.toFixed(1)},${e.y.toFixed(1)}"${e.settlement ? ` data-settlement="${e.settlement}"` : ''}>${esc(e.headline || e.text)}</a></h4>${e.headline ? `<p>${esc(e.text)}</p>` : ''}${extra}${links ? `<div class="note">${links}</div>` : ''}</article>`;
}

export function windowHtml(sim: Simulation, id: string, st: WindowState): { tabs: string[]; html: string } {
  switch (id) {
    case 'currencies':
      return currencyWindowHtml(sim, st);
    case 'orgs':
      return orgsWindowHtml(sim, st);
    case 'ideologies':
      return ideologiesWindowHtml(sim);
    case 'football':
      return footballWindowHtml(sim, st);
    case 'rankings':
      return rankingsWindowHtml(sim, st.filter);
    case 'selection': {
      const p = sim.people;
      const slots = (st.picked ?? []).map((u) => p.slotOf(u)).filter((i) => i >= 0);
      if (slots.length === 0) return { tabs: [], html: note('Ninguém selecionado. Use a ferramenta “Selecionar pessoas”: clique (SHIFT soma), arraste uma área ou dê duplo clique para a família.') };
      // Who they are: where they live and what they do.
      const towns = new Map<number, number>();
      const jobs = new Map<string, number>();
      let age = 0;
      for (const i of slots) {
        towns.set(p.settlement[i], (towns.get(p.settlement[i]) ?? 0) + 1);
        const s = sim.settlements[p.settlement[i]];
        const job = jobName(p.job[i], p.sex[i] === Sex.FEMALE, s ? eraOf(s.tech) : 0);
        jobs.set(job, (jobs.get(job) ?? 0) + 1);
        age += (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
      }
      let html = kv([
        ['Selecionados', `<b>${num(slots.length)}</b>`],
        ['Idade média', `${num(age / slots.length, 1)} anos`],
        ['Cidades', [...towns.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => `${sLink(sim, id)} (${n})`).join(', ')],
        ['Ocupações', [...jobs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([j, n]) => `${esc(j)} (${n})`).join(', ')],
      ]);
      html += `<table class="tbl"><tr><th>Nome</th><th class="r">Idade</th><th>Ocupação</th><th>Cidade</th></tr>`;
      for (const i of slots.slice(0, 300)) {
        const s = sim.settlements[p.settlement[i]];
        html += `<tr><td>${pLink(sim, p.uid[i])}</td><td class="r">${Math.floor((sim.day - p.birthDay[i]) / DAYS_PER_YEAR)}</td><td>${esc(jobName(p.job[i], p.sex[i] === Sex.FEMALE, s ? eraOf(s.tech) : 0))}</td><td>${s ? sLink(sim, s.id) : '—'}</td></tr>`;
      }
      html += '</table>';
      if (slots.length > 300) html += note(`E mais ${num(slots.length - 300)} pessoas.`);
      return { tabs: [], html };
    }
    case 'news': {
      const tabs = ['Tudo', ...NEWS_CATEGORIES.filter((c) => c.id !== 'mundo').map((c) => c.label)];
      const cat: NewsCategory | null = st.sub === 0 ? null : NEWS_CATEGORIES.filter((c) => c.id !== 'mundo')[st.sub - 1].id;
      const evs = sim.events.recent(80, 1, cat);
      return { tabs, html: evs.length > 0 ? evs.map((e) => newsItem(sim, e)).join('') : note('Nenhuma notícia por enquanto.') };
    }
    case 'countries': {
      const tabs = ['Por população', 'Por PIB', 'Por PIB per capita', 'Por desenvolvimento', 'Por poder militar'];
      const list = sim.polities.filter((p) => p.alive && (p.stage >= 3 || p.settlements.length >= 3));
      const key = (p: Polity): number => (st.sub === 0 ? countryPopulation(sim, p) : st.sub === 1 ? p.eco.gdp : st.sub === 2 ? p.eco.gdpPc : st.sub === 3 ? p.eco.dev : p.army.soldiers);
      list.sort((a, b) => key(b) - key(a));
      let html = `<table class="tbl"><tr><th>#</th><th>País</th><th>Governo</th><th class="r">População</th><th class="r">PIB</th><th class="r">PIB p.c.</th><th class="r">IDH</th></tr>`;
      list.slice(0, 120).forEach((p, k) => {
        html += `<tr><td>${k + 1}</td><td>${cLink(sim, p.id)}</td><td>${esc(GOV_NAMES[p.gov])}</td><td class="r">${compact(countryPopulation(sim, p))}</td><td class="r">${p.stage >= 3 ? money(p.eco.gdp) : '—'}</td><td class="r">${p.stage >= 3 ? money(p.eco.gdpPc) : '—'}</td><td class="r">${p.stage >= 3 ? num(p.eco.dev, 2) : '—'}</td></tr>`;
      });
      return { tabs, html: html + '</table>' };
    }
    case 'cities': {
      const list = sim.settlements.filter((s): s is Settlement => !!s && s.alive).sort((a, b) => b.population() - a.population()).slice(0, 150);
      let html = `<table class="tbl"><tr><th>#</th><th>Cidade</th><th>Classe</th><th>País</th><th class="r">População</th><th class="r">Renda</th></tr>`;
      list.forEach((s, k) => {
        html += `<tr><td>${k + 1}</td><td>${sLink(sim, s.id)}${sim.polities[s.polity]?.capital === s.id ? ' ★' : ''}</td><td>${esc(settlementClass(s.population(), s.nomadic))}</td><td>${cLink(sim, s.polity)}</td><td class="r">${num(Math.round(s.population()))}</td><td class="r">${money(s.econ.income)}</td></tr>`;
      });
      return { tabs: [], html: html + '</table>' };
    }
    case 'economy': {
      const alive = sim.polities.filter((p) => p.alive && p.stage >= 3);
      let gdp = 0;
      let pop = 0;
      for (const p of alive) {
        gdp += p.eco.gdp;
        pop += countryPopulation(sim, p);
      }
      let html = '<div class="grid2">';
      html += `<div class="big"><small>PIB mundial</small><b>${money(gdp)}</b></div>`;
      html += `<div class="big"><small>PIB per capita</small><b>${money(gdp / Math.max(1, pop))}</b></div>`;
      html += `<div class="big"><small>Empresas ativas</small><b>${num(sim.companies.filter((c) => c.alive).length)}</b></div>`;
      html += `<div class="big"><small>Países em crise</small><b>${num(alive.filter((p) => p.eco.crisis > 0).length)}</b></div>`;
      html += '</div>';
      html += sec('Maiores economias') + `<ul class="rows">${alive.sort((a, b) => b.eco.gdp - a.eco.gdp).slice(0, 12).map((p) => `<li><span>${cLink(sim, p.id)}</span><span>${money(p.eco.gdp)} <span class="note">${signed(p.eco.growth)}</span></span></li>`).join('')}</ul>`;
      html += sec('Preços das matérias-primas (1 = normal)') + `<ul class="rows">${DEPOSITS.filter((d) => d.id > 0).map((d) => `<li><span><i class="swatch" style="background:rgb(${d.color.join(',')})"></i>${esc(d.name)}</span><span>${num(sim.commodityPrice[d.id], 2)}</span></li>`).join('')}</ul>`;
      if (sim.oilShock > 0) html += note('<b>Choque do petróleo em curso.</b>');
      const blocs = sim.blocs.filter((b) => b.alive && b.kind === 'economico');
      if (blocs.length > 0) html += sec('Blocos econômicos') + `<ul class="rows">${blocs.map((b) => `<li><span>${esc(b.name)}</span><span>${b.members.map((m) => cLink(sim, m)).join(' ')}</span></li>`).join('')}</ul>`;
      html += sec('Clima') + kv([['Aquecimento global', `${num(sim.warming, 2)} °C`]]);
      return { tabs: [], html };
    }
    case 'companies': {
      const tabs = ['Todas', ...SECTORS.map((s) => s.name)];
      const list = sim.companies.filter((c) => c.alive && (st.sub === 0 || c.sector === st.sub - 1)).sort((a, b) => b.marketValue - a.marketValue).slice(0, 100);
      let html = `<table class="tbl"><tr><th>#</th><th>Empresa</th><th>Setor</th><th>País</th><th class="r">Valor</th><th class="r">Faturamento</th><th class="r">Funcionários</th></tr>`;
      list.forEach((c, k) => {
        html += `<tr><td>${k + 1}</td><td>${coLink(sim, c.id)}</td><td>${esc(SECTORS[c.sector].name)}</td><td>${cLink(sim, c.country)}</td><td class="r">${money(c.marketValue)}</td><td class="r">${money(c.revenue)}</td><td class="r">${compact(c.employees)}</td></tr>`;
      });
      if (list.length === 0) html += `<tr><td colspan="7">${note('Ainda não há empresas: elas surgem com os bancos e as companhias por ações.')}</td></tr>`;
      return { tabs, html: html + '</table>' };
    }
    case 'elections': {
      const evs = sim.events.list.filter((e) => e.kind === 'election' && e.data).slice(-30).reverse();
      let html = sec('Próximas eleições');
      const next = sim.polities.filter((p) => p.alive && isDemocracy(p.gov) && p.nextElection > 0).sort((a, b) => a.nextElection - b.nextElection).slice(0, 12);
      html += next.length > 0 ? `<ul class="rows">${next.map((p) => `<li><span>${cLink(sim, p.id)}</span><span>${esc(formatDate(p.nextElection))}</span></li>`).join('')}</ul>` : note('Nenhuma democracia no mundo.');
      html += sec('Resultados recentes') + (evs.length > 0 ? evs.map((e) => newsItem(sim, e)).join('') : note('Nenhuma eleição ainda.'));
      return { tabs: [], html };
    }
    case 'relations': {
      let html = sec('Guerras em andamento');
      const active = sim.wars.filter((w) => w.status === 'ativa');
      html += active.length > 0
        ? active.map((w) => `<div class="card-row"><b>${esc(w.name)}</b> <span class="note">desde ${yearShown(w.start)} · ${esc(w.cause)}</span><br>${w.attackers.map((x) => cLink(sim, x)).join(', ')} <b>⚔</b> ${w.defenders.map((x) => cLink(sim, x)).join(', ')}<br><span class="note">${w.battles} batalhas · ${num(Math.round(Object.values(w.casualties).reduce((a, b) => a + b, 0)))} mortos · ${Object.keys(w.occupied).length} cidades ocupadas · ${w.score > 0.2 ? 'atacantes vencendo' : w.score < -0.2 ? 'defensores vencendo' : 'equilibrada'}</span>${armiesHtml(sim, w.id)}</div>`).join('')
        : note('O mundo está em paz.');
      html += sec('Alianças e acordos comerciais');
      const rows: string[] = [];
      for (const [k, r] of sim.relations) {
        if (!r.alliance && !r.trade) continue;
        const a = Math.floor(k / 65536);
        const b = k % 65536;
        if (!sim.polities[a]?.alive || !sim.polities[b]?.alive) continue;
        rows.push(`<li><span>${cLink(sim, a)} — ${cLink(sim, b)}</span><span>${[r.alliance ? 'aliança militar' : '', r.trade ? 'comércio' : ''].filter(Boolean).join(' · ')}</span></li>`);
      }
      html += rows.length > 0 ? `<ul class="rows">${rows.slice(0, 60).join('')}</ul>` : note('Nenhum acordo.');
      const blocs = sim.blocs.filter((b) => b.alive);
      html += sec('Blocos') + (blocs.length > 0 ? `<ul class="rows">${blocs.map((b) => `<li><span>${esc(b.name)} <span class="note">${b.kind === 'militar' ? 'militar' : 'econômico'} · desde ${yearShown(b.founded)}</span></span><span>${b.members.map((m) => cLink(sim, m)).join(' ')}</span></li>`).join('')}</ul>` : note('Nenhum bloco.'));
      const ended = sim.wars.filter((w) => w.status !== 'ativa').slice(-12).reverse();
      if (ended.length > 0) html += sec('Guerras encerradas') + `<ul class="chron">${ended.map((w) => `<li><small>${yearShown(w.start)}–${yearShown(w.end)}</small><b>${esc(w.name)}</b> — ${esc(w.result)}</li>`).join('')}</ul>`;
      return { tabs: [], html };
    }
    case 'favorites': {
      const p = sim.people;
      let html = sec('Pessoas');
      const people: string[] = [];
      for (let i = 0; i < p.hi; i++) {
        if (!p.alive[i] || (p.flags[i] & PFlag.FAVORITE) === 0) continue;
        const s = sim.settlements[p.settlement[i]];
        const age = Math.floor((sim.day - p.birthDay[i]) / DAYS_PER_YEAR);
        const era = s ? eraOf(s.tech) : 0;
        people.push(`<li><span>${pLink(sim, p.uid[i])} <span class="note">${age} anos · ${esc(jobName(p.job[i], p.sex[i] === Sex.FEMALE, era))}</span></span><span>${s ? sLink(sim, s.id) : ''}</span></li>`);
      }
      for (const [uid, d] of p.dead) if ((d.flags & PFlag.FAVORITE) !== 0) people.push(`<li><span>${pLink(sim, uid)}</span><span class="note">† ${yearShown(d.deathDay)}</span></li>`);
      html += people.length > 0 ? `<ul class="rows">${people.join('')}</ul>` : note('Clique em uma pessoa e use “Favoritar” para acompanhá-la aqui.');
      html += sec('Animais');
      const a = sim.animals;
      const animals: string[] = [];
      for (let i = 0; i < a.hi; i++) {
        if (!a.alive[i] || (a.flags[i] & 1) === 0) continue;
        animals.push(`<li><span><a class="link" data-animal="${a.uid[i]}">${esc(a.displayName(i))}</a></span><span class="note">${num((sim.day - a.birthDay[i]) / DAYS_PER_YEAR, 1)} anos</span></li>`);
      }
      for (const [uid, d] of a.dead) animals.push(`<li><span><a class="link dead" data-animal="${uid}">${esc(d.name || SPECIES[d.species].name)}</a> †</span><span class="note">${esc(d.cause)}</span></li>`);
      html += animals.length > 0 ? `<ul class="rows">${animals.join('')}</ul>` : note('Aproxime bastante o mapa, clique em um animal e use “Favoritar”.');
      return { tabs: [], html };
    }
    case 'rules': {
      const r = sim.config.rules as unknown as Record<string, number | boolean>;
      let html = note('Cada regra é lida pelo sistema que ela governa — desligar uma regra remove de fato aquela força do mundo.');
      html += '<div class="presets"></div>';
      for (const d of RULE_DEFS) {
        const v = r[d.key];
        if (d.kind === 'bool') {
          html += `<label class="rule"><input type="checkbox" data-rule="${d.key}"${v ? ' checked' : ''}><span><b>${esc(d.label)}</b><br><span class="note">${esc(d.hint)}</span></span></label>`;
        } else {
          const val = Number(v);
          html += `<div class="rule"><span><b>${esc(d.label)}</b> <span class="val" data-val="${d.key}">${esc(d.format ? d.format(val) : String(val))}</span><br><span class="note">${esc(d.hint)}</span></span><input type="range" data-rule="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${val}"></div>`;
        }
      }
      return { tabs: [], html };
    }
    default:
      return { tabs: [], html: '' };
  }
}

/** The armies of a war: who they are, what they do, where they go. */
function armiesHtml(sim: Simulation, war: number): string {
  const list = sim.armies.filter((g) => g.war === war);
  if (list.length === 0) return '<p class="note">Os exércitos ainda estão sendo reunidos.</p>';
  const living = sim.config.living.enabled;
  return `<table class="tbl small"><tr><th>Exército</th><th>Situação</th><th class="r">Soldados</th><th class="r">Moral</th><th>Comandante</th></tr>${list
    .map((g) => {
      const t = sim.settlements[g.target];
      const where = g.mode === ArmyMode.MARCH || g.mode === ArmyMode.SIEGE || g.mode === ArmyMode.DEFEND ? (t ? ` — ${esc(t.name)}` : '') : '';
      return `<tr><td>${cLink(sim, g.country).replace(/>[^<]*<\/a>$/, `>${esc(g.name)}</a>`)} <a class="link" data-goto="${g.x.toFixed(1)},${g.y.toFixed(1)}" title="Ver no mapa">◎</a></td><td>${esc(ARMY_MODE_NAMES[g.mode])}${where}${g.sea ? ' (embarcado)' : ''}</td><td class="r">${living ? num(Math.round(g.men)) : compact(g.men)}</td><td class="r">${pct(g.morale)}</td><td>${g.general ? pLink(sim, g.general) : '—'}</td></tr>`;
    })
    .join('')}</table>`;
}

/** Short description of a person's modern situation (education, employer, party). */
export function personModernHtml(sim: Simulation, uid: number): string {
  const p = sim.people;
  const i = p.slotOf(uid);
  if (i < 0) return '';
  const edu = ['Sem escolaridade', 'Ensino básico', 'Ensino médio', 'Ensino superior'][p.edu[i]] ?? '—';
  const rows: [string, string][] = [['Escolaridade', edu]];
  const emp = p.employer[i] - 1;
  if (emp >= 0 && sim.companies[emp]) rows.push(['Trabalha em', coLink(sim, emp)]);
  const party = sim.memberships.get(uid);
  if (party !== undefined && sim.parties[party]) rows.push(['Partido', esc(sim.parties[party].name)]);
  const ruled = sim.rulerCountryOf(uid);
  if (ruled >= 0) rows.push(['Governa', cLink(sim, ruled)]);
  const fav = (p.flags[i] & PFlag.FAVORITE) !== 0;
  return kv(rows) + `<div class="actions"><button class="btn small" data-act="fav-person">${fav ? '★ Favorito' : '☆ Favoritar'}</button><button class="btn small" data-act="rename-person">Renomear</button><button class="btn small" data-act="pick-family">Selecionar família</button></div>`;
}

export function ideologyOf(econ: number, social: number): string {
  return ideologyName(econ, social);
}

// ───────────────────────────── ideologies ─────────────────────────────

/** Coloured badge with the name of an ideology. */
export function ideologyBadge(id: number): string {
  if (id < 0 || id >= IDEOLOGIES.length) return '<span class="note">Tradição tribal</span>';
  const d = IDEOLOGIES[id];
  return `<span class="ideo"><i class="swatch" style="background:rgb(${d.color.join(',')})"></i>${esc(d.name)}</span>`;
}

/** Bars of popular support for each ideology, largest first. */
function supportBars(support: number[] | undefined): string {
  if (!support || support.every((v) => v === 0)) return note('Ainda não medido (calculado uma vez por ano).');
  const rows = support.map((v, k) => [k, v] as [number, number]).filter(([, v]) => v >= 0.005).sort((a, b) => b[1] - a[1]);
  return `<ul class="rows">${rows.map(([k, v]) => `<li><span>${ideologyBadge(k)}</span><span>${pct(v)}<span class="bar"><i style="width:${Math.round(v * 100)}%;background:rgb(${IDEOLOGIES[k].color.join(',')})"></i></span></span></li>`).join('')}</ul>`;
}

/** The ideologies window: what each one stands for, who governs with it and where it has support. */
function ideologiesWindowHtml(sim: Simulation): { tabs: string[]; html: string } {
  const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
  let html = note('A ideologia de cada governo vem da forma de governo e do partido no poder; o apoio popular a cada ideia nasce das condições do país — desigualdade, desemprego, escolaridade, religiosidade, guerras perdidas, crises, repressão — e da influência de aliados e parceiros comerciais. Movimentos fortes em tempos de crise podem tomar o poder.');
  for (const d of IDEOLOGIES) {
    const ruled = states.filter((p) => p.ideology === d.id);
    let supportSum = 0;
    let n = 0;
    for (const p of states) {
      if (!p.ideoSupport) continue;
      supportSum += p.ideoSupport[d.id] ?? 0;
      n++;
    }
    html += `<div class="card-row"><b>${ideologyBadge(d.id)}</b> <span class="note">apoio médio ${pct(n > 0 ? supportSum / n : 0)} · ${ruled.length} ${ruled.length === 1 ? 'governo' : 'governos'}</span><br>${esc(d.desc)}<br><span class="note">${esc(d.effects)}</span>${ruled.length > 0 ? `<div class="org-members">${ruled.map((p) => cLink(sim, p.id)).join(' ')}</div>` : ''}</div>`;
  }
  void ideoName;
  return { tabs: [], html };
}
