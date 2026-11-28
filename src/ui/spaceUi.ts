import { formatDate, yearShown } from '../sim/Clock';
import { moneyShort } from '../sim/companies';
import type { Simulation } from '../sim/Simulation';
import { MISSIONS, MISSION_STATUS_NAMES, MissionStatus, satellitesInOrbit } from '../sim/space';
import { esc, num } from './dom';
import { cLink, pLink, sLink } from './modern';

/** The space center: every mission, the agencies of the race, the world firsts and the astronauts. */

const note = (t: string): string => `<p class="note">${t}</p>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;
const STATUS_COLOR = ['var(--muted)', 'var(--accent)', '#5fbf6f', 'var(--bad)', '#6fb6e8'];

export function spaceWindowHtml(sim: Simulation, sub: number): { tabs: string[]; html: string } {
  const tabs = ['Missões', 'Agências', 'Conquistas', 'Astronautas'];
  const space = sim.space;
  let html = '';
  if (Object.keys(space.programs).length === 0) {
    return { tabs: [], html: note('Nenhum país está no espaço ainda. Uma agência espacial nasce quando um país domina os foguetes (tecnologia “Foguetes e satélites”) e está entre as maiores economias do mundo.') };
  }
  if (sub === 0) {
    const list = [...space.missions].sort((a, b) => b.launch - a.launch).slice(0, 200);
    html += `<p class="note">${num(satellitesInOrbit(sim))} satélites, telescópios e estações em operação.</p>`;
    html += `<table class="tbl small"><tr><th>País</th><th>Missão</th><th>Objetivo</th><th>Lançamento</th><th>Situação</th><th>Resultado</th></tr>`;
    for (const m of list) {
      const d = MISSIONS[m.type];
      const crew = m.crew.length > 0 ? `<br><span class="note">tripulação: ${m.crew.map((u) => pLink(sim, u)).join(', ')}</span>` : '';
      html += `<tr><td>${cLink(sim, m.country)}</td><td><b>${esc(m.name)}</b><br><span class="note">${esc(d.name)} · ${moneyShort(m.cost)}</span></td><td>${esc(m.objective)}${crew}</td><td>${esc(formatDate(m.launch))}<br><span class="note">de ${sLink(sim, m.site)}</span></td><td><b style="color:${STATUS_COLOR[m.status]}">${esc(MISSION_STATUS_NAMES[m.status])}</b>${m.status === MissionStatus.FLYING && m.arrive > sim.day ? `<br><span class="note">chega em ${esc(formatDate(m.arrive))}</span>` : ''}</td><td>${esc(m.result || '—')}</td></tr>`;
    }
    html += '</table>';
  } else if (sub === 1) {
    const progs = Object.values(space.programs).sort((a, b) => b.prestige - a.prestige);
    html += `<table class="tbl small"><tr><th>Agência</th><th class="r">Orçamento/ano</th><th class="r">Prestígio</th><th class="r">Ciência</th><th class="r">Lançamentos</th><th class="r">Falhas</th><th>Conquistas</th></tr>`;
    for (const g of progs) {
      html += `<tr><td>${cLink(sim, g.country)}<br><span class="note">${esc(g.agency)} · programa ${esc(g.family)} · desde ${yearShown(g.founded)}</span></td><td class="r">${moneyShort(g.budget)}</td><td class="r">${num(g.prestige)}</td><td class="r">${num(g.science)}</td><td class="r">${g.launches}</td><td class="r">${g.failures}${g.deaths > 0 ? `<br><span class="note">${g.deaths} mortos</span>` : ''}</td><td>${g.achieved.map((t) => `<span class="chip">${esc(MISSIONS[t].name)}</span>`).join(' ') || '—'}</td></tr>`;
    }
    html += '</table>';
    html += note('Quando um rival faz história, os outros países aumentam o orçamento espacial; crises e guerras o cortam.');
  } else if (sub === 2) {
    html += sec('Marcos da exploração espacial');
    html += `<ul class="chron">${MISSIONS.map((d, t) => {
      const f = space.firsts[String(t)];
      if (!f) return `<li><small>—</small><span class="note">${esc(d.name)}: ainda não alcançado</span></li>`;
      const m = space.missions.find((x) => x.id === f.mission);
      return `<li><small>${esc(formatDate(f.day))}</small><b>${esc(d.name)}</b> — ${cLink(sim, f.country)}${m ? ` (missão ${esc(m.name)})` : ''}</li>`;
    }).join('')}</ul>`;
    html += note('A missão tripulada a Marte é o limite: nenhuma tripulação vai além.');
  } else {
    const all: { uid: number; country: number; missions: number }[] = [];
    for (const g of Object.values(space.programs)) for (const uid of g.astronauts) all.push({ uid, country: g.country, missions: space.missions.filter((m) => m.crew.includes(uid)).length });
    html += all.length === 0 ? note('Nenhum ser humano foi ao espaço ainda.') : `<ul class="rows">${all.map((a) => `<li><span>${pLink(sim, a.uid)} <span class="note">${cLink(sim, a.country)}</span></span><span>${a.missions} ${a.missions === 1 ? 'missão' : 'missões'}</span></li>`).join('')}</ul>`;
  }
  return { tabs, html };
}
