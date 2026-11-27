import { DAYS_PER_YEAR, formatDate } from '../sim/Clock';
import { ACT_NAMES, Act, NEED_COUNT, NEED_NAMES, TRIP_NAMES, Trip, agentAt, capOf, livingStats, localHour } from '../sim/living';
import type { Simulation } from '../sim/Simulation';
import { esc, meter, num, pct } from './dom';
import { cLink, pLink, sLink } from './modern';

/**
 * Interface of the Living Population mode: what a person is doing, their needs and plan for the
 * day, and the population window (what everybody is doing now, how each country is living).
 */

const kv = (rows: [string, string][]): string => `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;
const note = (t: string): string => `<p class="note">${t}</p>`;

/** "07:45" from quarter hours since midnight. */
function clock(q: number): string {
  const m = Math.round(q * 15) % (24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Icon-like glyph for each activity (plain text, safe for any font). */
const ACT_GLYPH = ['☾', '⌂', '⚒', '✎', '⚖', '☺', '✝', '⚒', '➜', '?', '⚔', '⚠', '☂', '☆', '✊', '♪'];

/** The "Rotina" section of a living person's panel. */
export function personLivingHtml(sim: Simulation, uid: number, dayFraction: number): string {
  if (!sim.config.living.enabled) return '';
  const p = sim.people;
  const i = p.slotOf(uid);
  if (i < 0) return '';
  const a = agentAt(sim, i, dayFraction);
  const hx = p.homeXY[i * 2] || a.x;
  const hourQ = localHour(sim, hx, dayFraction) * 4;
  const rows: [string, string][] = [
    ['Agora', `<b>${ACT_GLYPH[a.act]} ${esc(ACT_NAMES[a.act])}</b>${a.moving && a.act !== Act.TRAVEL && a.act !== Act.FLEE ? ' <span class="note">(a caminho)</span>' : ''}`],
    ['Hora local', clock(hourQ)],
  ];
  if (p.travelTo[i] > 0) {
    const dest = sim.settlements[p.travelTo[i] - 1];
    const left = Math.max(0, p.travelEnd[i] - sim.day);
    rows.push(['Viagem', `${esc(TRIP_NAMES[p.travelKind[i]] || 'Viagem')} para ${dest ? sLink(sim, dest.id) : '—'}<br><span class="note">${left <= 0 ? 'chega hoje' : `chega em ${left} ${left === 1 ? 'dia' : 'dias'} (${esc(formatDate(p.travelEnd[i]))})`}</span>`]);
  }
  if (p.rival[i] !== 0) rows.push(['Desafeto', pLink(sim, p.rival[i])]);
  if (p.squad[i] > 0) rows.push(['Tropa', `Unidade nº ${p.squad[i]}`]);
  let html = sec('Rotina de hoje') + kv(rows);
  // Needs: 0 = satisfied, 100 = urgent.
  html += `<ul class="rows">${NEED_NAMES.map((name, k) => {
    const v = p.needs[i * 5 + k];
    return `<li><span>${esc(name)}</span><span>${v}%${meter(v / 100, false)}</span></li>`;
  }).join('')}</ul>`;
  // The plan of the day, the current step highlighted.
  const n = p.planN[i];
  if (n > 0 && p.travelTo[i] === 0) {
    let cur = 0;
    while (cur + 1 < n && p.planH[i * 8 + cur + 1] <= hourQ) cur++;
    html += `<ul class="chron">${Array.from({ length: n }, (_, k) => {
      const act = p.planA[i * 8 + k];
      const t = clock(p.planH[i * 8 + k]);
      return `<li${k === cur ? ' class="now"' : ''}><small>${t}</small>${k === cur ? '<b>' : ''}${ACT_GLYPH[act]} ${esc(ACT_NAMES[act])}${k === cur ? '</b>' : ''}</li>`;
    }).join('')}</ul>`;
  } else if (p.travelTo[i] === 0) {
    html += note('Ainda não planejou o dia.');
  }
  return html;
}

/** Population window: activities now, needs, travellers, countries and their limits. */
export function livingWindowHtml(sim: Simulation, sub: number, dayFraction: number): { tabs: string[]; html: string } {
  const tabs = ['Agora', 'Países', 'Viajantes'];
  if (!sim.config.living.enabled) {
    return {
      tabs: [],
      html: note('Este mundo usa a população clássica: multidões estatísticas e até alguns milhares de pessoas acompanhadas individualmente. O modo <b>População Viva</b> — em que cada habitante é um indivíduo com necessidades, rotina, casa, trabalho, amigos e desafetos — é escolhido ao criar um mundo novo (menu inicial → “Modo de população”).'),
    };
  }
  const p = sim.people;
  let html = '';
  if (sub === 0) {
    const st = livingStats(sim, dayFraction);
    html += '<div class="grid2">';
    html += `<div class="big"><small>Habitantes</small><b>${num(st.people)}</b></div>`;
    html += `<div class="big"><small>Viajando agora</small><b>${num(st.travelling)}</b></div>`;
    html += `<div class="big"><small>Limite por país</small><b>${num(capOf(sim))}</b></div>`;
    html += `<div class="big"><small>Qualidade</small><b>${['Leve', 'Normal', 'Detalhada'][Math.round(sim.config.living.quality)] ?? '—'}</b></div>`;
    html += '</div>';
    html += sec(`O que as pessoas estão fazendo agora <span class="note">(hora de Greenwich do mundo: ${clock(dayFraction * 96)})</span>`);
    const total = Math.max(1, st.people);
    const order = st.acts.map((v, k) => [k, v] as [number, number]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    html += `<ul class="rows">${order.map(([k, v]) => `<li><span>${ACT_GLYPH[k]} ${esc(ACT_NAMES[k])}</span><span>${num(v)} <span class="note">${pct(v / total)}</span><span class="bar"><i style="width:${Math.round((v / total) * 100)}%"></i></span></span></li>`).join('')}</ul>`;
    html += sec('Necessidades médias (0 = satisfeitas, 100 = urgentes)');
    html += `<ul class="rows">${Array.from({ length: NEED_COUNT }, (_, k) => `<li><span>${esc(NEED_NAMES[k])}</span><span>${num(st.needs[k], 1)}${meter(st.needs[k] / 100, false)}</span></li>`).join('')}</ul>`;
    html += note('Cada pessoa decide o seu dia a partir das próprias necessidades e do que acontece à volta: trabalho, escola, mercado, amigos, templo, obras, abrigo de tempestades, fuga de guerras, protestos e viagens entre cidades e países. As posições no mapa vêm dessa agenda, hora a hora (a hora local muda com a longitude).');
  } else if (sub === 1) {
    const rows: { id: number; pop: number; towns: number; mood: number; hungry: number; jobless: number; adults: number }[] = [];
    const byPol = new Map<number, { pop: number; mood: number; hungry: number; jobless: number; adults: number; towns: Set<number> }>();
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i]) continue;
      const s = sim.settlements[p.settlement[i]];
      if (!s) continue;
      let r = byPol.get(s.polity);
      if (!r) byPol.set(s.polity, (r = { pop: 0, mood: 0, hungry: 0, jobless: 0, adults: 0, towns: new Set() }));
      r.pop++;
      r.mood += p.mood[i];
      if (p.needs[i * 5] > 50) r.hungry++;
      r.towns.add(s.id);
      const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
      if (age >= 16 && age < 65) {
        r.adults++;
        if (p.job[i] === 0) r.jobless++;
      }
    }
    for (const [id, r] of byPol) rows.push({ id, pop: r.pop, towns: r.towns.size, mood: r.mood / Math.max(1, r.pop), hungry: r.hungry, jobless: r.jobless, adults: r.adults });
    rows.sort((a, b) => b.pop - a.pop);
    const cap = capOf(sim);
    html += `<table class="tbl"><tr><th>País</th><th class="r">Habitantes</th><th class="r">do limite</th><th class="r">Cidades</th><th class="r">Ânimo</th><th class="r">Com fome</th><th class="r">Sem ocupação</th></tr>`;
    for (const r of rows.slice(0, 120)) {
      html += `<tr><td>${cLink(sim, r.id)}</td><td class="r">${num(r.pop)}</td><td class="r">${pct(r.pop / cap)}</td><td class="r">${r.towns}</td><td class="r">${num(r.mood)}%</td><td class="r">${num(r.hungry)}</td><td class="r">${pct(r.jobless / Math.max(1, r.adults))}</td></tr>`;
    }
    html += '</table>';
    html += note('Os nascimentos diminuem quando um país se aproxima do limite de habitantes escolhido em Configurações; mortes, guerras e migrações abrem espaço de novo.');
  } else {
    const list: number[] = [];
    for (let i = 0; i < p.hi; i++) if (p.alive[i] && p.travelTo[i] > 0) list.push(i);
    list.sort((a, b) => p.travelEnd[a] - p.travelEnd[b]);
    const kinds = new Array(TRIP_NAMES.length).fill(0);
    for (const i of list) kinds[p.travelKind[i]]++;
    html += kv(TRIP_NAMES.map((name, k) => [name, k] as [string, number]).filter(([, k]) => k !== Trip.NONE && kinds[k] > 0).map(([name, k]) => [esc(name), num(kinds[k])]));
    if (list.length === 0) html += note('Ninguém está viajando agora.');
    else {
      html += `<table class="tbl"><tr><th>Pessoa</th><th>Motivo</th><th>De</th><th>Para</th><th class="r">Chegada</th></tr>`;
      for (const i of list.slice(0, 200)) {
        const dest = sim.settlements[p.travelTo[i] - 1];
        html += `<tr><td>${pLink(sim, p.uid[i])}</td><td>${esc(TRIP_NAMES[p.travelKind[i]])}</td><td>${sLink(sim, p.settlement[i])}</td><td>${dest ? sLink(sim, dest.id) : '—'}</td><td class="r">${esc(formatDate(p.travelEnd[i]))}</td></tr>`;
      }
      html += '</table>';
      if (list.length > 200) html += note(`E mais ${num(list.length - 200)} viajantes.`);
    }
  }
  return { tabs, html };
}

/** "Agora na cidade": what the inhabitants of a town are doing at this moment. */
export function townLivingHtml(sim: Simulation, sid: number, dayFraction: number): string {
  if (!sim.config.living.enabled) return '';
  const s = sim.settlements[sid];
  if (!s || !s.alive || s.members.length === 0) return '';
  const acts = new Array(ACT_NAMES.length).fill(0);
  const p = sim.people;
  let hungry = 0;
  let mood = 0;
  for (const i of s.members) {
    acts[agentAt(sim, i, dayFraction).act]++;
    if (p.needs[i * 5] > 50) hungry++;
    mood += p.mood[i];
  }
  const n = s.members.length;
  const order = acts.map((v, k) => [k, v] as [number, number]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 7);
  return (
    sec(`Agora na cidade <span class="note">${clock(localHour(sim, s.x, dayFraction) * 4)}</span>`) +
    `<ul class="rows">${order.map(([k, v]) => `<li><span>${ACT_GLYPH[k]} ${esc(ACT_NAMES[k])}</span><span>${num(v)}<span class="bar"><i style="width:${Math.round((v / n) * 100)}%"></i></span></span></li>`).join('')}</ul>` +
    kv([
      ['Ânimo médio', `${num(mood / n)}%${meter(mood / n / 100)}`],
      ['Com fome', num(hungry)],
    ])
  );
}
