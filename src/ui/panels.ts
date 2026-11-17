import { formatDate } from '../sim/Clock';
import {
  personInfo, polityInfo, settlementInfo, settlementPeople, techTimeline, tileInfo, topPolities, topSettlements, worldSummary,
  type Ref,
} from '../sim/queries';
import type { Simulation } from '../sim/Simulation';
import { FUTURE_ERAS } from '../sim/tech';
import { compact, esc, meter, num, pct, sparkline } from './dom';

/**
 * Information panels. Each builder returns { title, subtitle, tabs, html } for the selected
 * entity; cross-references are links carrying data attributes that the HUD resolves on click.
 */

export interface PanelView {
  title: string;
  subtitle: string;
  tabs: string[];
  html: string;
}

function pLink(r: Ref | null, fallback = '—'): string {
  if (!r) return fallback;
  const cls = r.alive ? 'link' : 'link dead';
  return `<a class="${cls}" data-person="${r.uid}">${esc(r.name)}</a>${r.alive ? '' : ' †'}${r.note ? ` <span class="note">${esc(r.note)}</span>` : ''}`;
}

function sLink(id: number, name: string): string {
  return id ? `<a class="link" data-settlement="${id}">${esc(name)}</a>` : esc(name || '—');
}

function kv(rows: [string, string][]): string {
  return `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

function list(rows: [string, string][]): string {
  if (rows.length === 0) return '<p class="note">Nada.</p>';
  return `<ul class="rows">${rows.map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join('')}</ul>`;
}

function chips(items: string[], muted = false): string {
  if (items.length === 0) return '<p class="note">—</p>';
  return `<div class="chips">${items.map((t) => `<span class="chip${muted ? ' muted' : ''}">${esc(t)}</span>`).join('')}</div>`;
}

// ───────────────────────────── person ─────────────────────────────

export function personPanel(sim: Simulation, uid: number, tab: number): PanelView | null {
  const p = personInfo(sim, uid);
  if (!p) return null;
  if (!p.alive) {
    return {
      title: `${p.name} †`,
      subtitle: `Viveu ${p.age} anos · morreu em ${p.deathDate}`,
      tabs: ['Registro'],
      html:
        kv([
          ['Nascimento', p.birthDate],
          ['Morte', `${p.deathDate} (${esc(p.deathCause)})`],
          ['Cultura', esc(p.culture)],
          ['Pai', pLink(p.father)],
          ['Mãe', pLink(p.mother)],
        ]) + (p.notable ? '<p class="note">Pessoa notável: seu nome é lembrado nas crônicas.</p>' : ''),
    };
  }
  const tabs = ['Perfil', 'Família', 'Vida'];
  let html = '';
  if (tab === 0) {
    html += kv([
      ['Idade', `${p.age} anos`],
      ['Sexo', p.female ? 'Feminino' : 'Masculino'],
      ['Ocupação', esc(p.title ? `${p.title} · ${p.job}` : p.job)],
      ['Mora em', sLink(p.settlementId, p.settlementName)],
      ['Nasceu em', `${esc(p.birthPlace)}<br><span class="note">${p.birthDate}</span>`],
      ['Povo', esc(p.nationality)],
      ['Cultura', esc(p.culture)],
      ['Condição', esc(p.wealth)],
      ['Objetivo de vida', esc(p.goal)],
    ]);
    html += '<div class="sec">Necessidades</div>';
    html += kv([
      ['Alimentação', `${p.nutrition}%${meter(p.nutrition / 100)}`],
      ['Saúde', `${p.health}%${meter(p.health / 100)}`],
      ['Ânimo', `${p.mood}%${meter(p.mood / 100)}`],
    ]);
    html += '<div class="sec">Personalidade</div>' + chips(p.traits.length > 0 ? p.traits : ['Temperamento equilibrado'], p.traits.length === 0);
    html += '<div class="axis">' + p.traitAxes.map((a) => {
      const v = Math.max(-100, Math.min(100, a.value));
      const left = v >= 0 ? 50 : 50 + v / 2;
      return `<span>${esc(a.axis)}</span><i><b style="left:${left}%;width:${Math.abs(v) / 2}%"></b></i>`;
    }).join('') + '</div>';
    if (p.skills.length > 0) html += '<div class="sec">Habilidades</div>' + list(p.skills.map((s) => [esc(s.name), `${s.value}${meter(s.value / 100)}`]));
  } else if (tab === 1) {
    html += kv([
      ['Cônjuge', pLink(p.spouse, 'Sem cônjuge')],
      ['Pai', pLink(p.father, 'Desconhecido')],
      ['Mãe', pLink(p.mother, 'Desconhecida')],
    ]);
    if (p.pregnant) html += '<p class="note">Está esperando um filho.</p>';
    html += `<div class="sec">Filhos (${p.children.length}${p.childrenBorn > p.children.length ? ` de ${p.childrenBorn} nascidos` : ''})</div>`;
    html += p.children.length > 0 ? list(p.children.map((c) => [pLink(c), ''])) : '<p class="note">Nenhum filho acompanhado individualmente.</p>';
    if (p.childrenBorn > p.children.length) html += '<p class="note">Os demais vivem entre a população geral ou seus registros já se perderam.</p>';
    if (p.siblings.length > 0) html += '<div class="sec">Irmãos</div>' + list(p.siblings.map((c) => [pLink(c), '']));
    html += '<div class="sec">Amizades</div>' + (p.friends.length > 0 ? list(p.friends.map((c) => [pLink(c), ''])) : '<p class="note">Sem amizades próximas.</p>');
  } else {
    html += '<div class="sec">Memórias</div>';
    html += p.memories.length > 0
      ? `<ul class="chron">${p.memories.map((m) => `<li><small>${esc(m.date)}</small>${esc(m.text)}</li>`).join('')}</ul>`
      : '<p class="note">Ainda não viveu nada que tenha marcado sua vida.</p>';
  }
  return { title: p.name, subtitle: `${p.title ? p.title + ' · ' : ''}${p.job} · ${p.age} anos · ${p.settlementName}`, tabs, html };
}

// ───────────────────────────── settlement ─────────────────────────────

export function settlementPanel(sim: Simulation, id: number, tab: number): PanelView | null {
  const s = settlementInfo(sim, id);
  if (!s) return null;
  const tabs = ['Resumo', 'Pessoas', 'Economia', 'Saber', 'Crônica'];
  let html = '';
  if (tab === 0) {
    html += kv([
      ['Tipo', esc(s.kind) + (s.travelling ? ' <span class="note">(em deslocamento)</span>' : '')],
      ['População', `<b>${num(Math.round(s.population))}</b>`],
      ['Liderança', s.leader ? `${pLink(s.leader)}<br><span class="note">${esc(s.leaderTitle)}</span>` : 'Sem líder'],
      ['Povo', `<a class="link" data-polity="${s.polityId}">${esc(s.polityName)}</a>`],
      ['Cultura', esc(s.culture)],
      ['Era', esc(s.era)],
      ['Fundação', `${s.founded}${s.founder ? `<br><span class="note">por ${pLink(s.founder)}</span>` : ''}`],
      ['Ambiente', esc(s.biome)],
    ]);
    if (s.popHistory.length > 2) html += '<div class="sec">População ao longo dos anos</div>' + sparkline(s.popHistory);
    html += '<div class="sec">Condições de vida</div>';
    html += kv([
      ['Alimentação', `${pct(s.ration)}${meter(s.ration)}`],
      ['Qualidade da dieta', `${pct(s.diet)}${meter(s.diet)}`],
      ['Reservas', `${num(s.foodMonths, 1)} meses`],
      ['Moradia', `${pct(s.housed)}${meter(s.housed)}`],
      ['Frio sem abrigo', `${pct(s.coldStress)}${meter(s.coldStress, false)}`],
      ['Doenças por aglomeração', `${pct(s.crowding)}${meter(s.crowding, false)}`],
      ['Ânimo', `${num(s.mood)}%${meter(s.mood / 100)}`],
    ]);
    if (s.epidemic) html += `<p class="note" style="color:var(--bad)">Epidemia em curso: ${esc(s.epidemic)}.</p>`;
    html += kv([
      ['Território', `${num(s.territory)} km²`],
      ['Lavouras', `${num(s.farmArea, 1)} km²`],
      ['Capacidade estimada', `${num(Math.round(s.capacity))} pessoas`],
    ]);
  } else if (tab === 1) {
    html += kv([
      ['Crianças', num(Math.round(s.children))],
      ['Adultos', num(Math.round(s.adults))],
      ['Idosos', num(Math.round(s.elders))],
      ['Acompanhados um a um', num(s.individuals)],
    ]);
    if (s.population - s.individuals >= 1) {
      html += `<p class="note">${num(Math.round(s.population - s.individuals))} habitantes são simulados estatisticamente, com as mesmas regras de nascimento e morte.</p>`;
    }
    const people = settlementPeople(sim, id, 60);
    html += '<div class="sec">Habitantes</div>';
    html += list(people.map((q) => [`<a class="link" data-person="${q.uid}">${esc(q.name)}</a>${q.leader ? ' ★' : ''}`, `${esc(q.job)} · ${q.age}`]));
    if (s.individuals > people.length) html += `<p class="note">…e mais ${s.individuals - people.length}.</p>`;
  } else if (tab === 2) {
    html += '<div class="sec">Trabalho (último mês)</div>';
    html += list(s.jobs.map((j) => [esc(j.name), `${num(j.count)}${j.output > 0.5 ? ` · ${num(Math.round(j.output))} un.` : ''}`]));
    html += '<div class="sec">Alimentos em estoque (rações)</div>' + list(s.food.map((f) => [esc(f.name), num(Math.round(f.amount))]));
    if (s.crops.length > 0) html += '<div class="sec">Cultivos</div>' + chips(s.crops);
    if (s.livestock.length > 0) html += '<div class="sec">Rebanhos (cabeças)</div>' + list(s.livestock.map((f) => [esc(f.name), num(Math.round(f.amount))]));
    html += '<div class="sec">Bens</div>' + list(s.goods.map((f) => [esc(f.name), num(Math.round(f.amount))]));
    html += '<div class="sec">Construções</div>' + list(s.buildings.map((b) => [esc(b.name), num(b.count)]));
    if (s.building) html += `<p class="note">Em construção: ${esc(s.building)}.</p>`;
    html += kv([['Ferramentas', esc(s.tools)]]);
  } else if (tab === 3) {
    html += kv([['Era', esc(s.era)]]);
    if (s.research.length > 0) {
      html += '<div class="sec">Em desenvolvimento</div>';
      html += list(s.research.map((r) => [`${esc(r.name)}${r.taught ? ' <span class="note">(aprendendo com vizinhos)</span>' : ''}`, `${pct(r.progress)}${meter(r.progress)}`]));
    }
    html += `<div class="sec">Conhecimentos (${s.techs.length})</div>` + chips(s.techs);
  } else {
    html += s.chronicle.length > 0
      ? `<ul class="chron">${s.chronicle.map((c) => `<li><small>${esc(c.date)}</small>${esc(c.text)}</li>`).join('')}</ul>`
      : '<p class="note">Nada registrado ainda.</p>';
  }
  return { title: s.name, subtitle: `${s.kind} · ${num(Math.round(s.population))} habitantes · ${s.polityName}`, tabs, html };
}

// ───────────────────────────── polity ─────────────────────────────

export function polityPanel(sim: Simulation, id: number, tab: number): PanelView | null {
  const p = polityInfo(sim, id);
  if (!p) return null;
  const tabs = ['Resumo', 'Povoados', 'Crônica'];
  let html = '';
  if (tab === 0) {
    html += kv([
      ['Forma política', esc(p.stage)],
      ['Sede', sLink(p.capitalId, p.capitalName)],
      ['Governante', p.leader ? `${pLink(p.leader)}<br><span class="note">${esc(p.leaderTitle)}</span>` : '—'],
      ['População', `<b>${num(Math.round(p.population))}</b>`],
      ['Povoados', num(p.settlements.length)],
      ['Território', `${num(p.territory)} km²`],
      ['Cultura', esc(p.culture)],
      ['Era', esc(p.era)],
      ['Origem', p.founded],
      ['Cor no mapa', `<span class="swatch" style="background:rgb(${p.color.join(',')})"></span>`],
    ]);
    html += '<p class="note">Economia nacional, diplomacia, exércitos e eleições fazem parte das próximas etapas do projeto e ainda não são simulados.</p>';
  } else if (tab === 1) {
    html += list(p.settlements.map((s) => [sLink(s.id, s.name), `${esc(s.kind)} · ${num(Math.round(s.population))}`]));
  } else {
    html += p.chronicle.length > 0
      ? `<ul class="chron">${p.chronicle.map((c) => `<li><small>${esc(c.date)}</small>${esc(c.text)}</li>`).join('')}</ul>`
      : '<p class="note">Nada registrado ainda.</p>';
  }
  return { title: p.name, subtitle: `${p.stage} · ${num(Math.round(p.population))} pessoas · ${p.settlements.length} povoados`, tabs, html };
}

// ───────────────────────────── tile ─────────────────────────────

export function tilePanel(sim: Simulation, x: number, y: number): PanelView | null {
  const t = tileInfo(sim, x, y);
  if (!t) return null;
  const lat = `${Math.abs(t.latitude).toFixed(1)}° ${t.latitude >= 0 ? 'N' : 'S'}`;
  let html = `<p class="note">${esc(t.biomeDescription)}</p>`;
  html += kv([
    ['Latitude', lat],
    ['Altitude', t.elevation >= 0 ? `${num(Math.round(t.elevation))} m` : `${num(Math.round(-t.elevation))} m de profundidade`],
    ['Temperatura média', `${num(t.tempMean, 1)} °C`],
    ['Inverno / verão', `${num(t.tempWinter, 1)} °C / ${num(t.tempSummer, 1)} °C`],
    ['Chuva anual', `${num(Math.round(t.precip))} mm`],
  ]);
  if (!t.water) {
    html += kv([
      ['Fertilidade do solo', `${pct(t.fertility)}${meter(t.fertility)}`],
      ['Cobertura de árvores', `${pct(t.forest)}${meter(t.forest)}`],
      ['Rio', t.river > 0 ? `vazão ${num(Math.round(t.river))}` : 'não'],
      ['Jazida', t.deposit ? `${esc(t.deposit)} <span class="note">(${pct(t.depositRichness)})</span>` : 'nenhuma conhecida'],
      ['Risco sísmico', `${pct(t.seismic)}${meter(t.seismic, false)}`],
    ]);
    if (t.volcano) html += `<p class="note">Vulcão: ${esc(t.volcano)}.</p>`;
    if (t.burning) html += '<p class="note" style="color:var(--bad)">Em chamas.</p>';
    html += '<div class="sec">Plantas domesticáveis nativas</div>' + chips(t.wildCrops, true);
    html += '<div class="sec">Animais domesticáveis nativos</div>' + chips(t.wildAnimals, true);
    html += '<div class="sec">Ocupação</div>';
    html += t.settlementId
      ? kv([['Terras de', sLink(t.settlementId, t.settlementName)], ['Povo', esc(t.polityName)]])
      : '<p class="note">Terra sem dono.</p>';
  } else if (t.deposit) {
    html += kv([['Jazida submarina', esc(t.deposit)]]);
  }
  return { title: t.biome, subtitle: `Posição ${t.x}, ${t.y} · ${lat}`, tabs: [], html };
}

// ───────────────────────────── world ─────────────────────────────

export const WORLD_TABS = ['Resumo', 'Povos', 'Povoados', 'Tecnologia', 'Crônica', 'Ajuda'];

export function worldPanel(sim: Simulation, tab: number): string {
  const w = worldSummary(sim);
  let html = '';
  if (tab === 0) {
    html += '<div class="grid2">';
    html += `<div class="big"><small>População</small><b>${compact(w.population)}</b></div>`;
    html += `<div class="big"><small>Povoados fixos</small><b>${num(w.settlements)}</b></div>`;
    html += `<div class="big"><small>Bandos nômades</small><b>${num(w.camps)}</b></div>`;
    html += `<div class="big"><small>Povos</small><b>${num(w.polities)}</b></div>`;
    html += `<div class="big"><small>Era mais avançada</small><b style="font-size:15px">${esc(w.era)}</b></div>`;
    html += `<div class="big"><small>Data</small><b style="font-size:15px">${esc(w.date)}</b></div>`;
    html += '</div>';
    if (sim.history.length > 2) html += '<div class="sec">População mundial</div>' + sparkline(sim.history.map((h) => h.population), 700, 90).replace('class="spark"', 'class="spark" style="height:90px"');
    html += kv([
      ['Nascimentos desde o início', num(Math.round(w.births))],
      ['Mortes desde o início', num(Math.round(w.deaths))],
      ['Pessoas acompanhadas individualmente', `${num(w.individuals)} de ${num(sim.config.maxIndividuals)}`],
      ['Maior povoado', w.biggestId ? `${sLink(w.biggestId, w.biggestName)} (${num(Math.round(w.biggestPop))})` : '—'],
      ['Planeta', `${sim.world.w} × ${sim.world.h} km · semente ${sim.world.params.seed}`],
    ]);
  } else if (tab === 1) {
    const rows = topPolities(sim, 40);
    html += '<table class="tbl"><tr><th>Povo</th><th class="r">População</th><th class="r">Povoados</th></tr>';
    for (const r of rows) html += `<tr><td><span class="swatch" style="background:rgb(${r.color.join(',')})"></span><a class="link" data-polity="${r.id}">${esc(r.name)}</a></td><td class="r">${num(Math.round(r.population))}</td><td class="r">${r.settlements}</td></tr>`;
    html += '</table>';
  } else if (tab === 2) {
    const rows = topSettlements(sim, 50);
    html += '<table class="tbl"><tr><th>Povoado</th><th>Tipo</th><th>Povo</th><th class="r">População</th></tr>';
    for (const r of rows) html += `<tr><td>${sLink(r.id, r.name)}</td><td>${esc(r.kind)}</td><td>${esc(r.polity)}</td><td class="r">${num(Math.round(r.population))}</td></tr>`;
    html += '</table>';
  } else if (tab === 3) {
    html += '<table class="tbl"><tr><th>Tecnologia</th><th>Área</th><th>Era</th><th class="r">Primeira vez</th></tr>';
    for (const t of techTimeline(sim)) {
      html += `<tr class="${t.year ? '' : 'pending'}"><td>${esc(t.name)}<br><span class="note">${esc(t.effect)}</span></td><td>${esc(t.area)}</td><td>${esc(t.era)}</td><td class="r">${t.year ? 'ano ' + num(t.year) : '—'}</td></tr>`;
    }
    html += '</table>';
    html += `<p class="note" style="margin-top:12px">Eras posteriores previstas no projeto e ainda não implementadas: ${FUTURE_ERAS.join(', ')}.</p>`;
  } else if (tab === 4) {
    const evs = sim.events.recent(140, 1);
    html += evs.length > 0
      ? `<ul class="chron">${evs.map((e) => `<li><small>${esc(formatDate(e.day))}</small><a class="link" data-goto="${e.x.toFixed(1)},${e.y.toFixed(1)}" ${e.settlement ? `data-settlement="${e.settlement}"` : ''}>${esc(e.text)}</a></li>`).join('')}</ul>`
      : '<p class="note">A história ainda está por começar.</p>';
  } else {
    html += `
      <div class="sec">Controles</div>
      ${kv([
        ['Mover o mapa', 'arrastar · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> · setas'],
        ['Aproximar / afastar', 'roda do mouse · pinça · <kbd>+</kbd> <kbd>−</kbd>'],
        ['Pausar / continuar', '<kbd>Espaço</kbd>'],
        ['Velocidade', '<kbd>1</kbd> a <kbd>5</kbd>'],
        ['Voltar a observar', '<kbd>Esc</kbd>'],
        ['Ver de perto', 'aproxime bastante para ver ruas, veículos, pessoas e animais'],
      ])}
      <div class="sec">Como o mundo funciona</div>
      <p class="note">Os primeiros humanos vivem da coleta e da caça e precisam mudar de acampamento quando esgotam a região. Fogo, roupas e abrigos abrem os climas frios; a agricultura só nasce onde existem plantas domesticáveis e depois se espalha por contato. Excedentes de comida liberam artesãos, construtores e sábios, e os povoados crescem até virar vilas e cidades. Nada disso é garantido: secas, epidemias, erupções e a falta de terras podem fazer um povo estagnar ou desaparecer.</p>
      <p class="note">Com o tempo surgem Estados com moeda, impostos, províncias e exércitos; depois a imprensa, a ciência, as fábricas, as ferrovias, a democracia, a eletricidade, os carros, os aviões e os computadores. Países fazem eleições, comércio, alianças e guerras; empresas nascem, crescem e quebram; as cidades se tornam metrópoles. No modo Mundo Moderno, tudo isso já começa formado.</p>
      <p class="note">Aproxime o mapa para ver ruas, prédios, carros e pessoas; clique em qualquer pessoa, animal, cidade, país ou trecho de terra para abrir suas informações. A barra inferior reúne os seus poderes e as janelas de notícias, países, cidades, economia, empresas, eleições, relações internacionais, favoritos e regras do mundo.</p>
      <div class="sec">O que ainda não existe</div>
      <p class="note">Religiões organizadas e o futuro tecnológico (colonização espacial).</p>`;
  }
  return html;
}
