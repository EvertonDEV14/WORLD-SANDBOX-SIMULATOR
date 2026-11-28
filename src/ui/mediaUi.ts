import { formatDate, yearLabel, yearShown, yearText } from '../sim/Clock';
import { moneyShort } from '../sim/companies';
import { MediaKind, worksOf, type Work } from '../sim/media';
import type { Simulation } from '../sim/Simulation';
import { esc, num } from './dom';
import { cLink, coLink, pLink } from './modern';

/** Cinema and video games: releases, the all-time charts, the studios and the awards. */

const note = (t: string): string => `<p class="note">${t}</p>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;

function money(v: number): string {
  return v < 0 ? `<span style="color:var(--bad)">−${moneyShort(-v)}</span>` : moneyShort(v);
}

function table(sim: Simulation, list: Work[], kind: number): string {
  if (list.length === 0) return note(kind === MediaKind.FILM ? 'Nenhum filme lançado ainda: os estúdios de cinema surgem com a eletricidade e o rádio.' : 'Nenhum jogo lançado ainda: os estúdios de jogos surgem com os computadores.');
  const film = kind === MediaKind.FILM;
  let html = `<table class="tbl small"><tr><th>${film ? 'Filme' : 'Jogo'}</th><th>${film ? 'Estúdio' : 'Desenvolvedora'}</th><th>Lançamento</th><th>Gênero</th><th class="r">Orçamento</th><th class="r">Popularidade</th><th class="r">${film ? 'Crítica / público' : 'Análises / jogadores'}</th><th class="r">${film ? 'Bilheteria' : 'Vendas'}</th><th class="r">Resultado</th></tr>`;
  for (const w of list) {
    const people = film ? [w.director ? `direção: ${pLink(sim, w.director)}` : '', w.star ? `estrela: ${pLink(sim, w.star)}` : ''].filter(Boolean).join(' · ') : [w.platform, w.director ? `criação: ${pLink(sim, w.director)}` : ''].filter(Boolean).join(' · ');
    html += `<tr><td><b>${esc(w.title)}</b>${people ? `<br><span class="note">${people}</span>` : ''}</td><td>${coLink(sim, w.studio)}<br><span class="note">${cLink(sim, w.country)}</span></td><td>${esc(formatDate(w.release))}</td><td>${esc(w.genre)}</td><td class="r">${moneyShort(w.budget)}<br><span class="note">+ ${moneyShort(w.marketing)} marketing</span></td><td class="r">${w.popularity}</td><td class="r">${w.critics} / ${num(w.rating, 1)}</td><td class="r">${moneyShort(w.gross)}<br><span class="note">${num(w.units)} ${film ? 'ingressos' : 'cópias'}</span></td><td class="r">${money(w.profit)}</td></tr>`;
  }
  return html + '</table>';
}

export function mediaWindowHtml(sim: Simulation, sub: number): { tabs: string[]; html: string } {
  const tabs = ['Filmes', 'Jogos', 'Maiores sucessos', 'Estúdios', 'Prêmios', 'Em produção'];
  const released = sim.media.works.filter((w) => w.released && !w.title.endsWith('(cancelado)'));
  let html = '';
  if (sub === 0 || sub === 1) {
    const kind = sub === 0 ? MediaKind.FILM : MediaKind.GAME;
    const list = released.filter((w) => w.kind === kind).sort((a, b) => b.release - a.release).slice(0, 120);
    html += table(sim, list, kind);
  } else if (sub === 2) {
    html += sec('Maiores bilheterias da história') + table(sim, released.filter((w) => w.kind === MediaKind.FILM).sort((a, b) => b.gross - a.gross).slice(0, 15), MediaKind.FILM);
    html += sec('Jogos mais vendidos da história') + table(sim, released.filter((w) => w.kind === MediaKind.GAME).sort((a, b) => b.gross - a.gross).slice(0, 15), MediaKind.GAME);
  } else if (sub === 3) {
    const studios = Object.values(sim.media.studios).filter((st) => sim.companies[st.company]?.alive).sort((a, b) => b.reputation - a.reputation);
    if (studios.length === 0) html += note('Nenhum estúdio ainda.');
    else {
      html += `<table class="tbl small"><tr><th>Estúdio</th><th>Tipo</th><th class="r">Reputação</th><th class="r">Equipe</th><th class="r">Obras</th><th class="r">Sucessos</th><th class="r">Fracassos</th><th class="r">Prêmios</th><th class="r">Faturamento total</th></tr>`;
      for (const st of studios) {
        const works = worksOf(sim, st.company).filter((w) => w.released);
        const total = works.reduce((a, w) => a + w.gross, 0);
        html += `<tr><td>${coLink(sim, st.company)}<br><span class="note">${cLink(sim, sim.companies[st.company].country)} · desde ${yearShown(st.since)}</span></td><td>${st.kind === MediaKind.FILM ? 'Cinema' : 'Jogos'}${st.kind === MediaKind.GAME ? `<br><span class="note">tecnologia ${Math.round(st.tech * 100)}%</span>` : ''}</td><td class="r">${Math.round(st.reputation)}</td><td class="r">${num(st.staff)}</td><td class="r">${works.length}</td><td class="r">${st.hits}</td><td class="r">${st.flops}</td><td class="r">${st.awards}</td><td class="r">${moneyShort(total)}</td></tr>`;
      }
      html += '</table>';
    }
  } else if (sub === 4) {
    const awards = sim.media.awards.slice().reverse();
    const byId = new Map(sim.media.works.map((w) => [w.id, w]));
    html += awards.length === 0 ? note('Os prêmios são entregues no fim de cada ano, ao melhor filme e ao melhor jogo lançados nele.') : `<ul class="chron">${awards.map((a) => {
      const f = byId.get(a.film);
      const g = byId.get(a.game);
      return `<li><small>Ano ${yearText(yearLabel(a.year))}</small>${f ? `Melhor filme: <b>${esc(f.title)}</b> (${coLink(sim, f.studio)})` : ''}${f && g ? '<br>' : ''}${g ? `Jogo do ano: <b>${esc(g.title)}</b> (${coLink(sim, g.studio)})` : ''}</li>`;
    }).join('')}</ul>`;
  } else {
    const list = sim.media.works.filter((w) => !w.released).sort((a, b) => a.release - b.release);
    html += list.length === 0 ? note('Nada em produção agora.') : `<ul class="rows">${list.map((w) => `<li><span>${w.kind === MediaKind.FILM ? '🎬' : '🎮'} <b>${esc(w.title)}</b> <span class="note">${esc(w.genre)} · ${coLink(sim, w.studio)}${w.sequelOf ? ' · continuação' : ''}</span></span><span>orçamento ${moneyShort(w.budget)} · estreia prevista ${esc(formatDate(w.release))}</span></li>`).join('')}</ul>`;
  }
  return { tabs, html };
}

/** "Obras" section of a studio's company panel. */
export function studioWorksHtml(sim: Simulation, company: number): string {
  const st = sim.media.studios[String(company)];
  const works = worksOf(sim, company).filter((w) => !w.title.endsWith('(cancelado)')).sort((a, b) => b.release - a.release);
  if (!st && works.length === 0) return '';
  let html = sec(st && st.kind === MediaKind.GAME ? 'Estúdio de jogos' : 'Estúdio de cinema');
  if (st) html += `<p class="note">Reputação ${Math.round(st.reputation)} · equipe de ${num(st.staff)} · ${st.hits} sucessos, ${st.flops} fracassos, ${st.awards} prêmios${st.kind === MediaKind.GAME ? ` · tecnologia do motor ${Math.round(st.tech * 100)}%` : ''}</p>`;
  if (works.length > 0) html += `<ul class="rows">${works.slice(0, 20).map((w) => `<li><span>${w.released ? '' : '⏳ '}<b>${esc(w.title)}</b> <span class="note">${esc(w.genre)} · ${w.released ? yearShown(w.release) : 'em produção'}</span></span><span>${w.released ? `${moneyShort(w.gross)} · ${money(w.profit)}` : moneyShort(w.budget)}</span></li>`).join('')}</ul>`;
  return html;
}
