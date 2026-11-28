import { DAYS_PER_YEAR, formatDate, yearShown } from '../sim/Clock';
import { polityDisplayName, type Bloc, type Currency } from '../sim/country';
import { currencyOf, dayChange, formatValue, liveCurrencies, yearChange } from '../sim/currency';
import { orgDo } from '../sim/orgNames';
import type { Simulation } from '../sim/Simulation';
import { esc, num } from './dom';
import { flagSvg } from './flags';

/**
 * Windows of money and international organisations: exchange rates, a market chart of every
 * currency drawn from its real history, a converter, the central banks, and the organisations
 * with their members, treaties, seats, common currencies and histories.
 */

export interface FinanceState {
  sub: number;
  filter: string;
  /** Chart period: 1M, 1A, 5A, 20A, MAX. */
  period?: string;
  conv?: { amount: number; from: string; to: string };
}

interface LiveCurrency {
  key: string;
  cur: Currency;
  issuer: string;
  union: Bloc | null;
  countries: number[];
  gdp: number;
}

/** Every currency in circulation with a stable key ("p<country>" or "u<organisation>"), largest economies first. */
export function currencyList(sim: Simulation): LiveCurrency[] {
  const out: LiveCurrency[] = [];
  for (const c of liveCurrencies(sim)) {
    let gdp = 0;
    for (const p of c.countries) gdp += p.eco.gdp;
    out.push({ key: c.union ? `u${c.union.id}` : `p${c.countries[0].id}`, cur: c.cur, issuer: c.issuer, union: c.union, countries: c.countries.map((p) => p.id), gdp });
  }
  out.sort((a, b) => b.gdp - a.gdp);
  return out;
}

function find(list: LiveCurrency[], key: string): LiveCurrency | null {
  return list.find((c) => c.key === key) ?? null;
}

const pctSigned = (r: number): string => {
  const v = (r - 1) * 100;
  const cls = v > 0.005 ? 'up' : v < -0.005 ? 'down' : '';
  return `<span class="chg ${cls}">${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</span>`;
};

const rate = (v: number): string => `${(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** A line chart in the style of the market charts of search engines. */
export function lineChart(values: number[], labels: string[], fmt: (v: number) => string): string {
  if (values.length < 2) return '<p class="note">Ainda não há histórico suficiente para o gráfico.</p>';
  const W = 600;
  const H = 220;
  const L = 6;
  const R = 70;
  const T = 12;
  const B = 24;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < max * 0.002) {
    max *= 1.002;
    min *= 0.998;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;
  const x = (i: number): number => L + (i / (values.length - 1)) * (W - L - R);
  const y = (v: number): number => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const up = values[values.length - 1] >= values[0];
  const color = up ? '#3fa66b' : '#d9654f';
  let d = '';
  for (let i = 0; i < values.length; i++) d += `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(values[i]).toFixed(1)}`;
  const area = `${d}L${x(values.length - 1).toFixed(1)},${(H - B).toFixed(1)}L${x(0).toFixed(1)},${(H - B).toFixed(1)}Z`;
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const v = min + ((max - min) * k) / 4;
    const yy = y(v).toFixed(1);
    grid += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${W - R + 6}" y="${(Number(yy) + 4).toFixed(1)}" class="lbl">${esc(fmt(v))}</text>`;
  }
  const base = y(values[0]).toFixed(1);
  const lx = labels.map((t, k) => `<text x="${(L + ((W - L - R) * k) / Math.max(1, labels.length - 1)).toFixed(1)}" y="${H - 6}" class="lbl" text-anchor="${k === 0 ? 'start' : k === labels.length - 1 ? 'end' : 'middle'}">${esc(t)}</text>`).join('');
  const lastX = x(values.length - 1).toFixed(1);
  const lastY = y(values[values.length - 1]).toFixed(1);
  const id = `g${Math.round(values[0] * 1e6) % 100000}${values.length}`;
  return `<svg class="mchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.32"/><stop offset="100%" stop-color="${color}" stop-opacity="0.02"/></linearGradient></defs>
${grid}<line x1="${L}" x2="${W - R}" y1="${base}" y2="${base}" class="base"/>
<path d="${area}" fill="url(#${id})" stroke="none"/><path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
<circle cx="${lastX}" cy="${lastY}" r="3.5" fill="${color}"/>${lx}</svg>`;
}

const PERIODS: [string, string][] = [['1M', '1 mês'], ['1A', '1 ano'], ['5A', '5 anos'], ['20A', '20 anos'], ['MAX', 'Máx.']];

/** The series of a currency for a period, with the day of its first point and the step between points. */
function series(sim: Simulation, cur: Currency, period: string): { values: number[]; first: number; step: number } {
  const daily = cur.daily ?? [];
  const monthly = cur.monthly ?? [];
  const take = (arr: number[], n: number): number[] => arr.slice(Math.max(0, arr.length - n));
  let values: number[];
  let step: number;
  switch (period) {
    case '1M':
      values = take(daily, 31);
      step = 1;
      break;
    case '1A':
      values = take(daily, 366);
      step = 1;
      break;
    case '5A':
      values = [...take(monthly, 60), cur.value];
      step = 30;
      break;
    case '20A':
      values = [...take(monthly, 240), cur.value];
      step = 30;
      break;
    default:
      if (cur.history.length * 12 > monthly.length + 24) {
        values = [...cur.history, cur.value];
        step = DAYS_PER_YEAR;
      } else {
        values = [...monthly, cur.value];
        step = 30;
      }
  }
  return { values, first: sim.day - (values.length - 1) * step, step };
}

function currencyLabel(c: LiveCurrency): string {
  return `${esc(c.cur.name)} <span class="note">${esc(c.cur.code)}</span>`;
}

function issuerHtml(sim: Simulation, c: LiveCurrency): string {
  if (c.union) return `<a class="link" data-win-filter="org:${c.union.id}" data-open-window="orgs">${esc(c.union.acronym)}</a> <span class="note">(${c.countries.length} países)</span>`;
  const p = sim.polities[c.countries[0]];
  return p ? `<a class="link" data-polity="${p.id}">${flagSvg(p.flag, 16, 11)} ${esc(p.name)}</a>` : esc(c.issuer);
}

/** Text of the converter's result. */
export function convertText(sim: Simulation, conv: { amount: number; from: string; to: string }): string {
  const list = currencyList(sim);
  const a = find(list, conv.from);
  const b = find(list, conv.to);
  if (!a || !b) return '—';
  const out = (conv.amount * a.cur.value) / b.cur.value;
  return `${conv.amount.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${a.cur.symbol} (${a.cur.code}) = ${out.toLocaleString('pt-BR', { maximumFractionDigits: out < 1 ? 6 : 2 })} ${b.cur.symbol} (${b.cur.code})`;
}

export function currencyWindowHtml(sim: Simulation, st: FinanceState): { tabs: string[]; html: string } {
  const tabs = ['Cotações', 'Gráfico', 'Conversor', 'Juros'];
  const list = currencyList(sim);
  if (list.length === 0) return { tabs: [], html: '<p class="note">Ainda não há moedas: elas surgem quando os povos dominam a cunhagem e se organizam em Estados.</p>' };
  const sel = find(list, st.filter) ?? list[0];
  let html = '';
  if (st.sub === 0) {
    html += `<p class="note">Valores em dólares internacionais (Int$), a unidade da economia mundial. Cada cotação é formada todos os dias pela inflação, juros, comércio, dívida, estabilidade política, guerras e confiança de cada país.</p>`;
    html += `<table class="tbl"><tr><th>Moeda</th><th>Emissor</th><th class="r">Valor (Int$)</th><th class="r">Dia</th><th class="r">Mês</th><th class="r">Ano</th><th class="r">Juros</th><th></th></tr>`;
    for (const c of list.slice(0, 120)) {
      const p = sim.polities[c.countries[0]];
      const r = c.union ? c.union.rate : p ? p.eco.rate : 0;
      html += `<tr><td>${currencyLabel(c)}</td><td>${issuerHtml(sim, c)}</td><td class="r"><b>${formatValue(c.cur.value)}</b></td><td class="r">${pctSigned(dayChange(c.cur, 1))}</td><td class="r">${pctSigned(dayChange(c.cur, 30))}</td><td class="r">${pctSigned(yearChange(c.cur))}</td><td class="r">${rate(r)}</td><td><button class="btn tiny" data-win-filter="${c.key}" data-win-sub="1">Gráfico</button></td></tr>`;
    }
    html += '</table>';
  } else if (st.sub === 1) {
    const period = st.period ?? '1A';
    html += `<div class="chips">${list.slice(0, 16).map((c) => `<button class="chip${c === sel ? ' on' : ''}" data-win-filter="${c.key}">${esc(c.cur.code)}</button>`).join('')}</div>`;
    const { values, first, step } = series(sim, sel.cur, period);
    const now = values[values.length - 1] ?? sel.cur.value;
    const open = values[0] ?? now;
    let hi = -Infinity;
    let lo = Infinity;
    for (const v of values) {
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
    html += `<div class="quote"><div><small>${esc(sel.cur.name)} · ${esc(sel.issuer)}</small><b>${formatValue(now)} Int$</b> ${pctSigned(open > 0 ? now / open : 1)} <span class="note">no período</span></div></div>`;
    html += `<div class="chips">${PERIODS.map(([k, label]) => `<button class="chip${k === period ? ' on' : ''}" data-win-period="${k}">${label}</button>`).join('')}</div>`;
    const span = (values.length - 1) * step;
    const fmtDay = (d: number): string => (span > DAYS_PER_YEAR * 3 ? `ano ${yearShown(Math.max(0, d))}` : formatDate(Math.max(0, d)));
    const labels = [fmtDay(first), fmtDay(first + span / 2), fmtDay(sim.day)];
    html += lineChart(values, labels, formatValue);
    html += `<dl class="kv"><dt>Abertura do período</dt><dd>${formatValue(open)}</dd><dt>Máxima</dt><dd>${formatValue(hi)}</dd><dt>Mínima</dt><dd>${formatValue(lo)}</dd><dt>Variação no dia</dt><dd>${pctSigned(dayChange(sel.cur, 1))}</dd><dt>Variação no mês</dt><dd>${pctSigned(dayChange(sel.cur, 30))}</dd><dt>Variação no ano</dt><dd>${pctSigned(yearChange(sel.cur))}</dd><dt>Recorde histórico</dt><dd>${formatValue(sel.cur.peak ?? sel.cur.value)}</dd><dt>Em circulação desde</dt><dd>${yearShown(sel.cur.founded)}</dd></dl>`;
    html += '<div class="sec">Cotação cruzada</div><ul class="rows">';
    for (const o of list.slice(0, 10)) {
      if (o === sel) continue;
      const x = sel.cur.value / o.cur.value;
      html += `<li><span>1 ${esc(sel.cur.code)} =</span><span>${x.toLocaleString('pt-BR', { maximumSignificantDigits: 5 })} ${esc(o.cur.code)} <span class="note">${esc(o.cur.name)}</span></span></li>`;
    }
    html += '</ul>';
  } else if (st.sub === 2) {
    const conv = st.conv ?? { amount: 100, from: sel.key, to: (list.find((c) => c !== sel) ?? sel).key };
    st.conv = conv;
    const opts = (v: string): string => list.map((c) => `<option value="${c.key}"${c.key === v ? ' selected' : ''}>${esc(c.cur.code)} — ${esc(c.cur.name)}</option>`).join('');
    html += `<div class="conv"><label>Valor <input type="number" min="0" step="any" data-conv="amount" value="${conv.amount}"></label><label>De <select data-conv="from">${opts(conv.from)}</select></label><label>Para <select data-conv="to">${opts(conv.to)}</select></label></div>`;
    html += `<p class="conv-out"><b data-conv-out>${esc(convertText(sim, conv))}</b></p>`;
    html += '<p class="note">A conversão usa a cotação de hoje. Moedas fortes compram mais importados; moedas fracas barateiam as exportações do país e encarecem o que ele compra de fora.</p>';
  } else {
    html += '<p class="note">Os bancos centrais sobem os juros para conter a inflação e os reduzem para estimular o emprego. Juros reais altos atraem capital e valorizam a moeda, mas freiam as contratações.</p>';
    html += `<table class="tbl"><tr><th>Banco central</th><th>Moeda</th><th class="r">Juros</th><th class="r">Inflação</th><th class="r">Juro real</th><th class="r">Desemprego</th><th>Último anúncio</th></tr>`;
    const rows: { name: string; cur: string; r: number; inf: number; un: number; last: number; gdp: number }[] = [];
    for (const b of sim.blocs) {
      if (!b.alive || !b.currency) continue;
      let gdp = 0;
      let inf = 0;
      let un = 0;
      for (const id of b.members) {
        const p = sim.polities[id];
        if (!p || !p.alive || p.currencyUnion !== b.id) continue;
        const g = Math.max(1, p.eco.gdp);
        gdp += g;
        inf += g * p.eco.inflation;
        un += g * p.eco.unemployment;
      }
      if (gdp <= 0) continue;
      rows.push({ name: `Banco central ${orgDo(b)}`, cur: b.currency.code, r: b.rate, inf: inf / gdp, un: un / gdp, last: b.rateNewsDay ?? -1, gdp });
    }
    for (const p of sim.polities) {
      if (!p.alive || p.stage < 3 || p.currencyUnion >= 0 || !p.currency) continue;
      rows.push({ name: `${flagSvg(p.flag, 16, 11)} ${esc(polityDisplayName(p))}`, cur: p.currency.code, r: p.eco.rate, inf: p.eco.inflation, un: p.eco.unemployment, last: p.eco.rateNewsDay, gdp: p.eco.gdp });
    }
    rows.sort((a, b) => b.gdp - a.gdp);
    for (const r of rows.slice(0, 100)) {
      html += `<tr><td>${r.name.startsWith('<') ? r.name : esc(r.name)}</td><td>${esc(r.cur)}</td><td class="r"><b>${rate(r.r)}</b></td><td class="r">${rate(r.inf)}</td><td class="r">${rate(r.r - r.inf)}</td><td class="r">${rate(r.un)}</td><td>${r.last > 0 ? esc(formatDate(r.last)) : '—'}</td></tr>`;
    }
    html += '</table>';
  }
  return { tabs, html };
}

// ───────────────────────────── organisations ─────────────────────────────

const TREATY_NAMES: [keyof Bloc['treaties'], string][] = [
  ['freeTrade', 'Livre comércio'], ['customsUnion', 'União aduaneira'], ['freeMovement', 'Livre circulação'], ['jointFund', 'Fundo comum'], ['commonCurrency', 'Moeda comum'], ['mutualDefense', 'Defesa mútua'],
];

function orgCard(sim: Simulation, b: Bloc, full: boolean): string {
  const hq = sim.settlements[b.hq];
  const members = b.members.filter((id) => sim.polities[id]?.alive);
  let html = `<div class="card-row org"><b>${esc(b.name)} (${esc(b.acronym)})</b> <span class="note">${b.kind === 'militar' ? 'aliança militar' : 'organização econômica'} · fundada em ${yearShown(b.founded)}${hq ? ` · sede em <a class="link" data-settlement="${hq.id}">${esc(hq.name)}</a>` : ''}${b.alive ? '' : ' · encerrada'}</span>`;
  html += `<div class="org-members">${members.length > 0 ? members.map((id) => `<a class="link" data-polity="${id}">${flagSvg(sim.polities[id].flag, 18, 12)} ${esc(sim.polities[id].name)}</a>`).join(' ') : '<span class="note">sem membros</span>'}</div>`;
  html += `<div class="chips">${TREATY_NAMES.map(([k, label]) => `<span class="chip${b.treaties?.[k] ? ' on' : ' off'}">${label}</span>`).join('')}</div>`;
  if (b.goals?.length) html += `<div class="note">Objetivos: ${b.goals.map(esc).join(' · ')}</div>`;
  if (b.currency) html += `<div>Moeda comum: <b>${esc(b.currency.name)}</b> (${esc(b.currency.code)}) · ${formatValue(b.currency.value)} Int$ · juros do banco central ${rate(b.rate)} <button class="btn tiny" data-open-window="currencies" data-win-filter="u${b.id}" data-win-sub="1">Gráfico</button></div>`;
  const hist = b.history ?? [];
  const shown = full ? hist.slice().reverse() : hist.slice(-4).reverse();
  if (shown.length > 0) html += `<ul class="chron">${shown.map((h) => `<li><small>${esc(formatDate(h.day))}</small>${esc(h.text)}</li>`).join('')}</ul>`;
  if (!full && hist.length > 4) html += `<button class="btn tiny" data-win-filter="org:${b.id}">Histórico completo</button>`;
  return html + '</div>';
}

export function orgsWindowHtml(sim: Simulation, st: FinanceState): { tabs: string[]; html: string } {
  const tabs = ['Ativas', 'Encerradas'];
  const m = /^org:(\d+)$/.exec(st.filter);
  if (m) {
    const b = sim.blocs[Number(m[1])];
    if (b) return { tabs: [], html: `<button class="btn small" data-win-filter="">← Todas as organizações</button>${orgCard(sim, b, true)}` };
  }
  const list = sim.blocs.filter((b) => (st.sub === 0 ? b.alive : !b.alive));
  list.sort((a, b) => b.members.length - a.members.length || a.founded - b.founded);
  let html = st.sub === 0 ? '<p class="note">Países que comerciam e confiam uns nos outros fundam organizações. Os membros votam a entrada de novos países; com o tempo, os tratados se aprofundam (união aduaneira, livre circulação, fundo comum e, se as economias convergirem, moeda comum). Guerras entre membros, crises e divergências políticas provocam saídas.</p>' : '';
  html += list.length > 0 ? list.map((b) => orgCard(sim, b, false)).join('') : `<p class="note">${st.sub === 0 ? 'Nenhuma organização internacional por enquanto: elas surgem entre nações da era dos descobrimentos em diante que têm acordos comerciais e boas relações.' : 'Nenhuma organização foi encerrada.'}</p>`;
  return { tabs, html };
}

/** Organisations a country belongs to (links for the country panel). */
export function countryOrgsHtml(sim: Simulation, countryId: number): string {
  const orgs = sim.blocs.filter((b) => b.alive && b.members.includes(countryId));
  if (orgs.length === 0) return '—';
  return orgs.map((b) => `<a class="link" data-open-window="orgs" data-win-filter="org:${b.id}">${esc(b.acronym)}</a>`).join(' · ');
}

/** Currency of a country, linked to its chart. */
export function countryCurrencyHtml(sim: Simulation, countryId: number): string {
  const p = sim.polities[countryId];
  if (!p) return '—';
  const cur = currencyOf(sim, p);
  if (!cur) return '—';
  const key = p.currencyUnion >= 0 && sim.blocs[p.currencyUnion]?.currency === cur ? `u${p.currencyUnion}` : `p${p.id}`;
  return `<a class="link" data-open-window="currencies" data-win-filter="${key}" data-win-sub="1">${esc(cur.name)} (${esc(cur.code)})</a> <span class="note">${formatValue(cur.value)} Int$ · ${num((yearChange(cur) - 1) * 100, 1)}% no ano</span>`;
}
