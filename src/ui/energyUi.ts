import { formatDate, yearShown } from '../sim/Clock';
import { PK, PK_NAMES, PLANT_STATUS, PS, countryEnergy, outputOf, radiationAt } from '../sim/energy';
import { nationalPower } from '../sim/power';
import type { Simulation } from '../sim/Simulation';
import { esc, num, pct } from './dom';
import { cLink, sLink } from './modern';

/** The energy window: every power plant, the energy mix of each country, the nuclear accidents. */

const note = (t: string): string => `<p class="note">${t}</p>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;
const COLORS = ['#5b5048', '#7a5a3a', '#c98d3a', '#3d8fd1', '#c8c23a', '#58b368'];

function mw(v: number): string {
  return v >= 1000 ? `${num(v / 1000, 1)} GW` : `${num(Math.round(v))} MW`;
}

export function energyWindowHtml(sim: Simulation, sub: number, filter: string): { tabs: string[]; html: string } {
  const tabs = ['Usinas', 'Por país', 'Acidentes e zonas'];
  let html = '';
  if (sub === 0) {
    const kinds = ['Todas', ...PK_NAMES];
    const k = Math.max(0, kinds.indexOf(filter));
    html += `<div class="chips">${kinds.map((n, i) => `<button class="btn small${i === k ? ' primary' : ''}" data-win-filter="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
    const list = sim.plants.filter((p) => p.status !== PS.RETIRED && (k === 0 || p.kind === k - 1)).sort((a, b) => b.capacity - a.capacity);
    if (list.length === 0) html += note('Nenhuma usina deste tipo. As cidades constroem usinas quando conhecem a eletricidade e a rede não dá conta de todos.');
    else {
      html += `<table class="tbl small"><tr><th>Usina</th><th>País</th><th class="r">Capacidade</th><th class="r">Gerando</th><th class="r">Conservação</th><th class="r">Segurança</th><th>Situação</th><th class="r">Equipe</th><th class="r">Manutenção/ano</th></tr>`;
      for (const p of list.slice(0, 250)) {
        const extra = p.kind === PK.HYDRO ? `<br><span class="note">reservatório ${pct(p.reservoir)}</span>` : p.kind === PK.NUCLEAR ? `<br><span class="note">${num(Math.round(p.fuel))} t de urânio desde ${yearShown(p.built)}</span>` : '';
        html += `<tr><td><a class="link" data-goto="${p.x.toFixed(1)},${p.y.toFixed(1)}">${esc(p.name)}</a><br><span class="note">${esc(PK_NAMES[p.kind])} · ${sLink(sim, p.town)} · desde ${yearShown(p.built)}</span>${extra}</td><td>${cLink(sim, p.country)}</td><td class="r">${mw(p.capacity)}</td><td class="r">${mw(outputOf(p))}</td><td class="r">${pct(p.condition)}</td><td class="r">${p.kind === PK.NUCLEAR ? pct(p.safety) : '—'}</td><td>${esc(PLANT_STATUS[p.status])}</td><td class="r">${num(p.staff)}</td><td class="r">Int$ ${num(p.upkeep / 1e6, 1)} mi</td></tr>`;
      }
      html += '</table>';
    }
  } else if (sub === 1) {
    const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
    const rows = states.map((p) => ({ p, e: countryEnergy(sim, p.id), lit: nationalPower(sim, p.id) })).filter((r) => r.e.plants > 0).sort((a, b) => b.e.total - a.e.total);
    if (rows.length === 0) html += note('Nenhum país gera eletricidade ainda.');
    else {
      html += `<div class="chips">${PK_NAMES.map((n, i) => `<span class="chip"><i class="swatch" style="background:${COLORS[i]}"></i>${esc(n)}</span>`).join('')}</div>`;
      html += `<table class="tbl small"><tr><th>País</th><th class="r">Gerando</th><th>Matriz</th><th class="r">Usinas</th><th class="r">Com luz</th></tr>`;
      for (const r of rows) {
        const bar = r.e.mw.map((v, i) => (v > 0 ? `<i style="display:inline-block;height:9px;width:${Math.max(1, Math.round((v / r.e.total) * 160))}px;background:${COLORS[i]}" title="${esc(PK_NAMES[i])}: ${pct(v / r.e.total)}"></i>` : '')).join('');
        html += `<tr><td>${cLink(sim, r.p.id)}</td><td class="r">${mw(r.e.total)}</td><td>${bar}</td><td class="r">${r.e.plants}</td><td class="r">${pct(r.lit)}</td></tr>`;
      }
      html += '</table>';
    }
  } else {
    const zones = [...sim.radiation].sort((a, b) => b.day - a.day);
    html += sec('Zonas de exclusão');
    if (zones.length === 0) html += note('Nenhum acidente nuclear deixou terras contaminadas.');
    else {
      html += `<table class="tbl small"><tr><th>Acidente</th><th>Nível</th><th>País</th><th class="r">Raio</th><th class="r">Radiação hoje</th><th class="r">Mortos</th><th class="r">Evacuados</th></tr>`;
      for (const z of zones) {
        html += `<tr><td><a class="link" data-goto="${z.x.toFixed(1)},${z.y.toFixed(1)}">${esc(z.plant)}</a><br><span class="note">${esc(formatDate(z.day))}</span></td><td>${z.level}</td><td>${cLink(sim, z.country)}</td><td class="r">${num(Math.round(z.radius))} km</td><td class="r">${pct(radiationAt(sim, z.x, z.y))}</td><td class="r">${num(Math.round(z.dead))}</td><td class="r">${num(Math.round(z.evacuated))}</td></tr>`;
      }
      html += '</table>';
    }
    const nuclear = sim.plants.filter((p) => p.kind === PK.NUCLEAR && p.status !== PS.RETIRED && p.status !== PS.DESTROYED).sort((a, b) => a.safety - b.safety);
    html += sec('Reatores com menor segurança');
    html += nuclear.length === 0 ? note('Nenhuma usina nuclear em operação.') : `<ul class="rows">${nuclear.slice(0, 10).map((p) => `<li><span><a class="link" data-goto="${p.x.toFixed(1)},${p.y.toFixed(1)}">${esc(p.name)}</a> <span class="note">${cLink(sim, p.country)} · ${Math.round((sim.day - p.built) / 365)} anos</span></span><span>${pct(p.safety)}</span></li>`).join('')}</ul>`;
    html += note('O risco de acidente cresce com a idade do reator, a falta de manutenção, crises econômicas, guerras e terremotos; países que sofreram um acidente ficam uma geração sem construir reatores.');
  }
  return { tabs, html };
}
