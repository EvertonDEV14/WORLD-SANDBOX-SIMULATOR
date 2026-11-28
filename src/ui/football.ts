import { DAYS_PER_YEAR, formatDate, yearLabel, yearShown, yearText } from '../sim/Clock';
import { polityDisplayName } from '../sim/country';
import { DIVISION_NAMES, groupTable, squadOf, standings, type Club, type FootballState, type WorldCup } from '../sim/football';
import { POS_NAMES, POS_SHORT } from '../sim/footballPlayers';
import type { Simulation } from '../sim/Simulation';
import { esc, num, pct } from './dom';
import { flagSvg } from './flags';
import type { PanelView } from './panels';

/**
 * The football window and the club panel: national leagues with tables, results, scorers and
 * champions; clubs with stadium, fans, money, coach and squad; players; the transfer market;
 * national teams; World Cups (bids, groups, knockout, champions and top scorers).
 */

export interface FootballView {
  sub: number;
  filter: string;
}

const money = (v: number): string => {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}Int$ ${(a / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} bi`;
  if (a >= 1e6) return `${sign}Int$ ${(a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e3) return `${sign}Int$ ${Math.round(a / 1e3).toLocaleString('pt-BR')} mil`;
  return `${sign}Int$ ${Math.round(a)}`;
};

function crest(c: Club): string {
  const [a, b] = c.colors;
  return `<i class="crest" style="background:linear-gradient(90deg,rgb(${a.join(',')}) 50%,rgb(${b.join(',')}) 50%)"></i>`;
}

export function clubLink(fs: FootballState, id: number): string {
  const c = fs.clubs[id];
  if (!c) return '—';
  return `<a class="link${c.alive ? '' : ' dead'}" data-open-window="football" data-win-filter="club:${id}">${crest(c)}${esc(c.name)}</a>`;
}

function playerLink(sim: Simulation, uid: number, name?: string): string {
  const pl = sim.football.players;
  const i = pl.slotOf(uid);
  const n = name ?? (i >= 0 ? pl.name(i) : '—');
  return `<a class="link" data-open-window="football" data-win-filter="player:${uid}">${esc(n)}</a>`;
}

function countryLink(sim: Simulation, id: number): string {
  const p = sim.polities[id];
  return p ? `<a class="link" data-polity="${id}">${flagSvg(p.flag, 16, 11)} ${esc(p.name)}</a>` : '—';
}

function nations(sim: Simulation): number[] {
  const fs = sim.football;
  return Object.keys(fs.nations)
    .map(Number)
    .filter((id) => sim.polities[id]?.alive)
    .sort((a, b) => (sim.polities[b]?.eco.gdp ?? 0) - (sim.polities[a]?.eco.gdp ?? 0));
}

// ───────────────────────────── club ─────────────────────────────

export function clubHtml(sim: Simulation, id: number): string {
  const fs = sim.football;
  const c = fs.clubs[id];
  if (!c) return '<p class="note">Clube não encontrado.</p>';
  const pl = fs.players;
  const table = c.alive ? standings(fs, c.country, c.division) : [];
  const pos = table.indexOf(c) + 1;
  let html = `<div class="club-head">${crest(c)}<div><b>${esc(c.name)}</b><br><span class="note">${c.alive ? `${DIVISION_NAMES[c.division]} de ${esc(sim.polities[c.country]?.name ?? '')}${pos > 0 && c.st.p > 0 ? ` · ${pos}º lugar` : ''}` : `fechado em ${formatDate(c.closed)}`}</span></div></div>`;
  html += `<dl class="kv">
<dt>Cidade</dt><dd><a class="link" data-settlement="${c.city}">${esc(sim.settlements[c.city]?.name ?? sim.placeNames[c.city] ?? '—')}</a> · ${countryLink(sim, c.country)}</dd>
<dt>Fundação</dt><dd>${c.founded > 0 ? `ano ${yearShown(c.founded)}` : 'antes do início da história'}</dd>
<dt>Estádio</dt><dd>${esc(c.stadium.name)} — ${num(c.stadium.capacity)} lugares</dd>
<dt>Torcida</dt><dd>${num(c.fans)} torcedores</dd>
<dt>Técnico</dt><dd>${esc(c.coach.name)} <span class="note">desde ${formatDate(c.coach.since)}</span></dd>
<dt>Títulos nacionais</dt><dd>${c.titles > 0 ? `<b>${c.titles}</b> ${c.titles === 1 ? 'título' : 'títulos'} da ${DIVISION_NAMES[0]}` : 'nenhum'}</dd>
<dt>Reputação</dt><dd>${num(c.reputation, 0)}/100</dd>
<dt>Orçamento</dt><dd>${money(c.budget)}</dd>
<dt>Receita da temporada</dt><dd>${money(c.revenue)}</dd>
<dt>Folha salarial</dt><dd>${money(c.wages)}</dd>
<dt>Campanha atual</dt><dd>${c.st.p} jogos · ${c.st.w}V ${c.st.d}E ${c.st.l}D · ${c.st.gf}-${c.st.ga} · <b>${c.st.pts} pts</b></dd>
</dl>`;
  if (c.alive) {
    const squad = squadOf(fs, c.id).sort((a, b) => pl.pos[a] - pl.pos[b] || pl.skill[b] - pl.skill[a]);
    html += `<div class="sec">Elenco (${squad.length})</div><table class="tbl"><tr><th>Pos.</th><th>Jogador</th><th class="r">Idade</th><th class="r">Nota</th><th class="r">Gols</th><th class="r">Valor</th><th class="r">Salário/ano</th><th>Contrato</th></tr>`;
    for (const i of squad) {
      const age = Math.floor((sim.day - pl.born[i]) / DAYS_PER_YEAR);
      html += `<tr><td>${POS_SHORT[pl.pos[i]]}</td><td>${playerLink(sim, pl.uid[i], pl.name(i))}${pl.nat[i] !== c.country ? ` <span class="note">${esc(sim.polities[pl.nat[i]]?.name ?? '')}</span>` : ''}</td><td class="r">${age}</td><td class="r"><b>${Math.round(pl.skill[i])}</b></td><td class="r">${pl.goals[i]}</td><td class="r">${money(pl.value[i])}</td><td class="r">${money(pl.wage[i])}</td><td>${yearShown(pl.contract[i])}</td></tr>`;
    }
    html += '</table>';
  }
  const moves = fs.transfers.filter((t) => t.from === c.id || t.to === c.id).slice(-12).reverse();
  if (moves.length > 0) html += `<div class="sec">Transferências</div><ul class="rows">${moves.map((t) => `<li><span>${t.to === c.id ? '⬅' : '➡'} ${playerLink(sim, t.uid, t.name)} <span class="note">${t.to === c.id ? `do ${esc(fs.clubs[t.from]?.name ?? '')}` : `para o ${esc(fs.clubs[t.to]?.name ?? '')}`} · ${formatDate(t.day)}</span></span><span>${money(t.fee)}</span></li>`).join('')}</ul>`;
  if (c.history.length > 0) html += `<div class="sec">História</div><ul class="chron">${c.history.slice().reverse().map((h) => `<li><small>${esc(formatDate(h.day))}</small>${esc(h.text)}</li>`).join('')}</ul>`;
  return html;
}

/** Side panel of a club (clicking its stadium on the map). */
export function clubPanel(sim: Simulation, id: number): PanelView | null {
  const c = sim.football.clubs[id];
  if (!c) return null;
  return { title: c.name, subtitle: `${DIVISION_NAMES[c.division]} · ${sim.polities[c.country]?.name ?? ''} · ${c.stadium.name}`, tabs: [], html: clubHtml(sim, id) + `<div class="actions"><button class="btn small" data-open-window="football" data-win-filter="c:${c.country}:${c.division}">Ver campeonato</button></div>` };
}

function playerHtml(sim: Simulation, uid: number): string {
  const fs = sim.football;
  const pl = fs.players;
  const i = pl.slotOf(uid);
  const moves = fs.transfers.filter((t) => t.uid === uid);
  if (i < 0) return `<p class="note">${esc(moves[0]?.name ?? 'Jogador')} já encerrou a carreira.</p>`;
  const age = Math.floor((sim.day - pl.born[i]) / DAYS_PER_YEAR);
  let html = `<div class="club-head"><div><b>${esc(pl.name(i))}</b><br><span class="note">${POS_NAMES[pl.pos[i]]} · ${age} anos · ${esc(sim.polities[pl.nat[i]]?.name ?? '')}</span></div></div>`;
  html += `<dl class="kv">
<dt>Clube</dt><dd>${pl.club[i] >= 0 ? clubLink(fs, pl.club[i]) : 'sem clube'}</dd>
<dt>Seleção</dt><dd>${countryLink(sim, pl.nat[i])} · ${pl.caps[i]} jogos, ${pl.natGoals[i]} gols</dd>
<dt>Nota</dt><dd><b>${Math.round(pl.skill[i])}</b> <span class="note">(potencial ${pl.pot[i]})</span></dd>
<dt>Valor de mercado</dt><dd>${money(pl.value[i])}</dd>
<dt>Salário anual</dt><dd>${money(pl.wage[i])}</dd>
<dt>Contrato até</dt><dd>ano ${yearShown(pl.contract[i])}</dd>
<dt>Gols na temporada</dt><dd>${pl.goals[i]}</dd>
<dt>Gols na carreira</dt><dd>${pl.career[i]}</dd>
</dl>`;
  if (moves.length > 0) html += `<div class="sec">Transferências</div><ul class="rows">${moves.slice().reverse().map((t) => `<li><span>${clubLink(fs, t.from)} → ${clubLink(fs, t.to)} <span class="note">${formatDate(t.day)}</span></span><span>${money(t.fee)}</span></li>`).join('')}</ul>`;
  return html;
}

// ───────────────────────────── the window ─────────────────────────────

function leagueHtml(sim: Simulation, country: number, div: number): string {
  const fs = sim.football;
  const n = fs.nations[String(country)];
  const list = nations(sim);
  let html = `<div class="chips">${list.slice(0, 24).map((id) => `<button class="chip${id === country ? ' on' : ''}" data-win-filter="c:${id}:0">${esc(sim.polities[id]?.name ?? '')}</button>`).join('')}</div>`;
  const divs = DIVISION_NAMES.map((name, d) => ({ name, d })).filter(({ d }) => fs.clubs.some((c) => c.alive && c.country === country && c.division === d));
  html += `<div class="chips">${divs.map(({ name, d }) => `<button class="chip${d === div ? ' on' : ''}" data-win-filter="c:${country}:${d}">${name}</button>`).join('')}</div>`;
  if (!n) return html + '<p class="note">Este país ainda não joga futebol.</p>';
  if (n.league === 0) html += '<p class="note">O campeonato nacional ainda não começou: faltam clubes (são necessários pelo menos 4).</p>';
  const table = standings(fs, country, div);
  const down = div < 3 && fs.clubs.some((c) => c.alive && c.country === country && c.division === div + 1) ? [4, 4, 2][div] : 0;
  const up = div > 0 ? [4, 4, 2][div - 1] : 0;
  html += `<table class="tbl league"><tr><th>#</th><th>Clube</th><th class="r">J</th><th class="r">V</th><th class="r">E</th><th class="r">D</th><th class="r">GP</th><th class="r">GC</th><th class="r">SG</th><th class="r">Pts</th></tr>`;
  table.forEach((c, k) => {
    const cls = k === 0 && div === 0 ? 'champ' : k < up ? 'up' : k >= table.length - down ? 'down' : '';
    html += `<tr class="${cls}"><td>${k + 1}</td><td>${clubLink(fs, c.id)}</td><td class="r">${c.st.p}</td><td class="r">${c.st.w}</td><td class="r">${c.st.d}</td><td class="r">${c.st.l}</td><td class="r">${c.st.gf}</td><td class="r">${c.st.ga}</td><td class="r">${c.st.gf - c.st.ga}</td><td class="r"><b>${c.st.pts}</b></td></tr>`;
  });
  html += '</table>';
  html += `<p class="note">${div === 0 ? 'O primeiro é campeão; ' : `Os ${up} primeiros sobem; `}${down > 0 ? `os ${down} últimos caem para a ${DIVISION_NAMES[div + 1]}.` : 'não há rebaixamento.'}</p>`;
  const last = fs.last[`${country}:${div}`];
  if (last && last.length > 0) html += `<div class="sec">Última rodada</div><ul class="rows">${last.map(([h, a, gh, ga]) => `<li><span>${clubLink(fs, h)}</span><span><b>${gh} × ${ga}</b></span><span>${clubLink(fs, a)}</span></li>`).join('')}</ul>`;
  // Top scorers.
  const pl = fs.players;
  const ids = new Set(table.map((c) => c.id));
  const sc: number[] = [];
  for (let i = 0; i < pl.hi; i++) if (pl.alive[i] && ids.has(pl.club[i]) && pl.goals[i] > 0) sc.push(i);
  sc.sort((a, b) => pl.goals[b] - pl.goals[a] || pl.uid[a] - pl.uid[b]);
  if (sc.length > 0) html += `<div class="sec">Artilharia</div><ul class="rows">${sc.slice(0, 10).map((i) => `<li><span>${playerLink(sim, pl.uid[i], pl.name(i))} <span class="note">${esc(fs.clubs[pl.club[i]]?.name ?? '')}</span></span><span><b>${pl.goals[i]}</b> gols</span></li>`).join('')}</ul>`;
  if (n.history.length > 0) {
    html += `<div class="sec">Campeões</div><table class="tbl"><tr><th>Ano</th><th>Campeão</th><th>Vice</th><th>Artilheiro</th></tr>`;
    for (const h of n.history.slice().reverse().slice(0, 30)) html += `<tr><td>${yearText(yearLabel(h.year))}</td><td>${clubLink(fs, h.champion)}</td><td>${clubLink(fs, h.runnerUp)}</td><td>${esc(h.scorer)} <span class="note">(${h.goals})</span></td></tr>`;
    html += '</table>';
  }
  return html;
}

function cupHtml(sim: Simulation, cup: WorldCup): string {
  const fs = sim.football;
  let html = `<div class="sec">Copa do Mundo de ${yearText(yearLabel(cup.year))} — ${esc(sim.polities[cup.host]?.name ?? '')} <span class="note">(${esc(cup.status)})</span></div>`;
  html += `<dl class="kv"><dt>Sede</dt><dd>${countryLink(sim, cup.host)} · escolhida em ${formatDate(cup.chosen)}</dd><dt>Cidades-sede</dt><dd>${cup.cities.map((id) => `<a class="link" data-settlement="${id}">${esc(sim.settlements[id]?.name ?? sim.placeNames[id] ?? '')}</a>`).join(', ')}</dd><dt>Investimento do país-sede</dt><dd>${money(cup.cost)}</dd>${cup.income > 0 ? `<dt>Receita com ingressos e turismo</dt><dd>${money(cup.income)}</dd>` : ''}</dl>`;
  if (cup.candidates.length > 1) html += `<p class="note">Candidaturas (economia, infraestrutura, estádios, segurança e turismo): ${cup.candidates.map((c) => `${esc(sim.polities[c.country]?.name ?? '')} ${num(c.score * 100, 0)}`).join(' · ')}</p>`;
  if (cup.champion >= 0) html += `<p><b>Campeão: ${countryLink(sim, cup.champion)}</b> · vice: ${countryLink(sim, cup.runnerUp)}${cup.third >= 0 ? ` · 3º: ${countryLink(sim, cup.third)}` : ''}${cup.scorer ? ` · artilheiro: ${playerLink(sim, cup.scorer.uid, cup.scorer.name)} (${cup.scorer.goals} gols)` : ''}</p>`;
  cup.groups.forEach((_, g) => {
    const t = groupTable(cup, g);
    html += `<div class="sub">Grupo ${String.fromCharCode(65 + g)}</div><table class="tbl"><tr><th>Seleção</th><th class="r">J</th><th class="r">SG</th><th class="r">Pts</th></tr>${t.map((r) => `<tr><td>${countryLink(sim, r.id)}</td><td class="r">${r.p}</td><td class="r">${r.gd}</td><td class="r"><b>${r.pts}</b></td></tr>`).join('')}</table>`;
  });
  const ko = cup.matches.filter((m) => !m.stage.startsWith('Grupo'));
  if (ko.length > 0) html += `<div class="sub">Mata-mata</div><ul class="rows">${ko.map((m) => `<li><span><span class="note">${esc(m.stage)}</span> ${countryLink(sim, m.a)}</span><span><b>${m.ga} × ${m.gb}</b>${m.pens ? ` <span class="note">(pên. ${m.pens[0]}×${m.pens[1]})</span>` : ''}</span><span>${countryLink(sim, m.b)}</span></li>`).join('')}</ul>`;
  void fs;
  return html;
}

export function footballWindowHtml(sim: Simulation, st: FootballView): { tabs: string[]; html: string } {
  const fs = sim.football;
  const tabs = ['Ligas', 'Clubes', 'Transferências', 'Seleções', 'Copa do Mundo'];
  if (fs.invented < 0) return { tabs: [], html: '<p class="note">O futebol ainda não foi inventado. Ele surge em uma cidade industrial (era industrial em diante) e se espalha pelo comércio, alianças, fronteiras e culturas em comum.</p>' };
  const club = /^club:(\d+)$/.exec(st.filter);
  if (club) return { tabs, html: `<button class="btn small" data-win-filter="">← Voltar</button>${clubHtml(sim, Number(club[1]))}` };
  const player = /^player:(\d+)$/.exec(st.filter);
  if (player) return { tabs, html: `<button class="btn small" data-win-filter="">← Voltar</button>${playerHtml(sim, Number(player[1]))}` };
  const list = nations(sim);
  let html = '';
  if (st.sub === 0) {
    const m = /^c:(\d+):(\d+)$/.exec(st.filter);
    const country = m ? Number(m[1]) : list[0] ?? -1;
    html += leagueHtml(sim, country, m ? Number(m[2]) : 0);
  } else if (st.sub === 1) {
    const clubs = fs.clubs.filter((c) => c.alive).sort((a, b) => b.reputation - a.reputation || b.titles - a.titles).slice(0, 80);
    html += `<table class="tbl"><tr><th>#</th><th>Clube</th><th>País</th><th>Divisão</th><th class="r">Títulos</th><th class="r">Estádio</th><th class="r">Torcida</th><th class="r">Orçamento</th></tr>`;
    clubs.forEach((c, k) => {
      html += `<tr><td>${k + 1}</td><td>${clubLink(fs, c.id)}</td><td>${countryLink(sim, c.country)}</td><td>${DIVISION_NAMES[c.division]}</td><td class="r">${c.titles}</td><td class="r">${num(c.stadium.capacity)}</td><td class="r">${num(c.fans)}</td><td class="r">${money(c.budget)}</td></tr>`;
    });
    html += '</table>';
    const closed = fs.clubs.filter((c) => !c.alive && c.closed > 0).slice(-10).reverse();
    if (closed.length > 0) html += `<div class="sec">Clubes extintos</div><ul class="rows">${closed.map((c) => `<li><span>${clubLink(fs, c.id)}</span><span class="note">${formatDate(c.closed)}</span></li>`).join('')}</ul>`;
  } else if (st.sub === 2) {
    html += `<p class="note">Recorde mundial de transferência: <b>${money(fs.record)}</b>. Clubes ricos compram os jogadores de que precisam; clubes endividados vendem seus salários mais altos.</p>`;
    html += `<table class="tbl"><tr><th>Data</th><th>Jogador</th><th>De</th><th>Para</th><th class="r">Valor</th></tr>`;
    for (const t of fs.transfers.slice(-100).reverse()) html += `<tr><td>${formatDate(t.day)}</td><td>${playerLink(sim, t.uid, t.name)} <span class="note">${POS_SHORT[t.pos]}, ${t.age}</span></td><td>${clubLink(fs, t.from)}</td><td>${clubLink(fs, t.to)}</td><td class="r">${money(t.fee)}</td></tr>`;
    html += '</table>';
  } else if (st.sub === 3) {
    const rows = list.map((id) => ({ id, n: fs.nations[String(id)] })).sort((a, b) => b.n.rating - a.n.rating || b.n.titles - a.n.titles);
    const pl = fs.players;
    const best = new Map<number, number>();
    for (let i = 0; i < pl.hi; i++) {
      if (!pl.alive[i]) continue;
      const b = best.get(pl.nat[i]);
      if (b === undefined || pl.skill[i] > pl.skill[b]) best.set(pl.nat[i], i);
    }
    html += `<table class="tbl"><tr><th>#</th><th>Seleção</th><th class="r">Força</th><th class="r">Copas</th><th class="r">Popularidade</th><th>Craque</th><th>Futebol desde</th></tr>`;
    rows.forEach(({ id, n }, k) => {
      const b = best.get(id);
      html += `<tr><td>${k + 1}</td><td>${countryLink(sim, id)}</td><td class="r"><b>${n.rating}</b></td><td class="r">${n.titles}</td><td class="r">${pct(n.popularity)}</td><td>${b !== undefined ? playerLink(sim, pl.uid[b], pl.name(b)) : '—'}</td><td>${n.since > 0 ? `ano ${yearShown(n.since)}` : 'antes da história'}</td></tr>`;
    });
    html += '</table>';
  } else {
    const cups = fs.cups.slice().sort((a, b) => b.year - a.year);
    const now = cups.find((c) => c.status === 'em andamento') ?? cups.find((c) => c.status === 'encerrada') ?? null;
    const next = cups.filter((c) => c.status === 'escolhida').sort((a, b) => a.year - b.year)[0];
    if (next) html += `<p>Próxima Copa: <b>ano ${yearText(yearLabel(next.year))}</b>, em ${countryLink(sim, next.host)}.</p>`;
    if (now) html += cupHtml(sim, now);
    const done = cups.filter((c) => c.status === 'encerrada');
    if (done.length > 0) {
      html += `<div class="sec">Todas as Copas</div><table class="tbl"><tr><th>Ano</th><th>Sede</th><th>Campeão</th><th>Vice</th><th>3º</th><th>Artilheiro</th></tr>`;
      for (const c of done) html += `<tr><td>${yearText(yearLabel(c.year))}</td><td>${esc(sim.polities[c.host]?.name ?? '')}</td><td>${countryLink(sim, c.champion)}</td><td>${countryLink(sim, c.runnerUp)}</td><td>${c.third >= 0 ? countryLink(sim, c.third) : '—'}</td><td>${c.scorer ? `${playerLink(sim, c.scorer.uid, c.scorer.name)} (${c.scorer.goals})` : '—'}</td></tr>`;
      html += '</table>';
    }
    if (!now && !next) html += '<p class="note">Ainda não há Copas: são necessárias pelo menos 4 seleções com campeonato nacional.</p>';
    const hosts = list.filter((id) => fs.nations[String(id)].hosted.length > 0);
    if (hosts.length > 0) html += `<p class="note">Regra das sedes: um país só pode sediar de novo 20 anos depois. ${hosts.map((id) => `${esc(sim.polities[id]?.name ?? '')}: ${fs.nations[String(id)].hosted.join(', ')}`).join(' · ')}</p>`;
  }
  void polityDisplayName;
  return { tabs, html };
}
