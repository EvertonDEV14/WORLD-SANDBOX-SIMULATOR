import { formatDate } from '../sim/Clock';
import { SKY_NAMES, Sky, forecast, warnings } from '../sim/meteo';
import type { Simulation } from '../sim/Simulation';
import { esc, num, pct } from './dom';
import { cLink, sLink } from './modern';
import { registerSettings } from './settings';
import { meltIce, restoreIce } from '../sim/powers';

/**
 * The weather service: forecasts for every country from the systems on the map, severe weather
 * warnings, the systems themselves and the tornadoes of the last weeks.
 */

const note = (t: string): string => `<p class="note">${t}</p>`;
const sec = (t: string): string => `<div class="sec">${t}</div>`;

const ICON: Record<string, string> = {
  Ensolarado: '☀',
  'Parcialmente nublado': '⛅',
  Nublado: '☁',
  Chuva: '🌧',
  Tempestade: '⛈',
  Neve: '❄',
  Nevasca: '❄',
};

function compass(vx: number, vy: number): string {
  // Screen y grows southward.
  const a = (Math.atan2(-vy, vx) * 180) / Math.PI;
  const dirs = ['leste', 'nordeste', 'norte', 'noroeste', 'oeste', 'sudoeste', 'sul', 'sudeste'];
  return dirs[(Math.round(a / 45) + 8) % 8];
}

function nearestName(sim: Simulation, x: number, y: number): string {
  let best = '';
  let bd = 25;
  for (const s of sim.settlements) {
    if (!s || !s.alive) continue;
    const d = sim.world.dist(s.x, s.y, x, y);
    if (d < bd) {
      bd = d;
      best = s.name;
    }
  }
  if (best) return `perto de ${esc(best)}`;
  const i = sim.world.idx(Math.floor(x), Math.floor(y));
  return sim.world.isWater(i) ? 'sobre o oceano' : 'sobre áreas desabitadas';
}

export function meteoWindowHtml(sim: Simulation, sub: number, dayFraction: number): { tabs: string[]; html: string } {
  const tabs = ['Previsão por país', 'Alertas', 'Sistemas ativos', 'Tornados'];
  let html = '';
  if (sub === 0) {
    const states = sim.polities.filter((p) => p.alive && p.stage >= 2 && sim.settlements[p.capital]);
    html += note('Previsões calculadas a partir dos sistemas de tempo que existem no mapa — onde estão, para onde vão e com que força — e do clima de cada lugar na estação. Quanto mais distante o dia, maior a incerteza.');
    html += `<table class="tbl small"><tr><th>País</th><th>Capital</th><th class="r">Agora</th><th>Hoje</th><th>Amanhã</th><th>Depois</th><th class="r">Chuva</th><th class="r">Tempestade</th><th>Tornado</th></tr>`;
    for (const p of states.slice(0, 120)) {
      const c = sim.settlements[p.capital]!;
      const hour = (((dayFraction + c.x / sim.world.w) % 1) + 1) % 1 * 24;
      const f = forecast(sim, c.x, c.y, hour, 3);
      const day = (k: number): string => {
        const d = f.days[k];
        return `<span title="${esc(d.sky)}">${ICON[d.sky] ?? ''}</span> ${d.max}° / ${d.min}°`;
      };
      const d0 = f.days[0];
      html += `<tr><td>${cLink(sim, p.id)}</td><td>${sLink(sim, c.id)}</td><td class="r"><b>${f.now}°C</b>${f.wind > 30 ? `<br><span class="note">vento ${f.wind} km/h</span>` : ''}</td><td>${day(0)}</td><td>${day(1)}</td><td>${day(2)}</td><td class="r">${pct(d0.rain)}</td><td class="r">${pct(d0.storm)}</td><td>${d0.tornado === 'nulo' ? '—' : esc(d0.tornado)}</td></tr>`;
    }
    html += '</table>';
  } else if (sub === 1) {
    const list = warnings(sim);
    html += list.length === 0 ? note('Nenhum alerta de tempo severo para os próximos dias.') : `<ul class="rows">${list.slice(0, 80).map((w) => `<li><span>${w.level >= 3 ? '🔴' : '🟠'} ${sLink(sim, w.s.id)} <span class="note">${cLink(sim, w.s.polity)}</span></span><span>${esc(w.text)}</span></li>`).join('')}</ul>`;
  } else if (sub === 2) {
    const cells = [...sim.meteo.cells].sort((a, b) => b.intensity - a.intensity);
    const count = new Array(SKY_NAMES.length).fill(0);
    for (const c of cells) count[c.kind]++;
    html += `<div class="chips">${SKY_NAMES.map((n, k) => (count[k] > 0 ? `<span class="chip">${esc(n)}: ${count[k]}</span>` : '')).join('')}</div>`;
    if (cells.length === 0) html += note('Céu limpo em todo o mundo.');
    else {
      html += `<table class="tbl small"><tr><th>Sistema</th><th>Onde</th><th class="r">Força</th><th>Rumo</th><th class="r">Velocidade</th><th class="r">Dura até</th></tr>`;
      for (const c of cells.slice(0, 120)) {
        const kmd = Math.round(Math.hypot(c.vx, c.vy));
        html += `<tr><td>${esc(SKY_NAMES[c.kind])}${c.name ? ` <b>${esc(c.name)}</b>` : ''}</td><td><a class="link" data-goto="${c.x.toFixed(1)},${c.y.toFixed(1)}">${nearestName(sim, c.x, c.y)}</a></td><td class="r">${pct(c.intensity)}</td><td>para o ${compass(c.vx, c.vy)}</td><td class="r">${kmd} km/dia</td><td class="r">${esc(formatDate(c.dies))}</td></tr>`;
      }
      html += '</table>';
    }
    const strikes = sim.meteo.strikeDay === sim.day ? sim.meteo.strikes.length / 3 : 0;
    html += note(`${num(strikes)} raios hoje. ${sim.meteo.cells.filter((c) => c.kind === Sky.CYCLONE).length > 0 ? 'Há ciclones tropicais ativos.' : ''}`);
  } else {
    const list = [...sim.meteo.tornadoes].sort((a, b) => b.born - a.born);
    if (list.length === 0) html += note('Nenhum tornado nas últimas semanas.');
    else {
      html += `<table class="tbl small"><tr><th>Data</th><th>Escala</th><th>Cidades atingidas</th><th class="r">Mortos</th><th class="r">Feridos</th><th class="r">Desabrigados</th><th class="r">Trilha</th></tr>`;
      for (const t of list) {
        const km = Math.max(1, Math.round((t.track.length / 2) * 1));
        html += `<tr><td><a class="link" data-goto="${t.x.toFixed(1)},${t.y.toFixed(1)}">${esc(formatDate(t.born))}</a>${t.alive ? ' <b>(em curso)</b>' : ''}</td><td>F${Math.round(t.ef)}</td><td>${t.towns.length > 0 ? t.towns.map((id) => sLink(sim, id)).join(', ') : '<span class="note">área desabitada</span>'}</td><td class="r">${num(Math.round(t.dead))}</td><td class="r">${num(t.injured)}</td><td class="r">${num(t.homeless)}</td><td class="r">${num(km)} km</td></tr>`;
      }
      html += '</table>';
    }
  }
  html += sec('Configurações') + note('Chuva, tempestades, tornados, neve, raios, eventos extremos, frequência e intensidade: <a class="link" data-open-window="settings">Configurações da simulação → Clima e tempo</a>.');
  return { tabs, html };
}

// ───────────────────────────── settings ─────────────────────────────

const W = (key: string, label: string, hint: string): Parameters<typeof registerSettings>[0][number] => ({
  key: `weather.${key}`,
  group: 'Clima e tempo',
  label,
  hint,
  kind: 'bool',
  get: (g) => (g.sim.config.weather as unknown as Record<string, boolean>)[key],
  set: (g, v) => ((g.sim.config.weather as unknown as Record<string, boolean>)[key] = !!v),
});

registerSettings([
  W('rain', 'Chuva', 'Frentes de chuva cruzam o mapa; dias seguidos de chuva forte podem fazer rios transbordarem.'),
  W('storms', 'Tempestades', 'Tempestades com ventos fortes, ventanias e ciclones tropicais.'),
  W('tornadoes', 'Tornados', 'Nascem de tempestades fortes sobre terra quente nas latitudes médias.'),
  W('snow', 'Neve', 'Nevadas e nevascas onde o ar é frio o bastante.'),
  W('lightning', 'Raios', 'Raios das tempestades: incêndios na vegetação seca e, às vezes, vítimas.'),
  W('extremes', 'Eventos extremos', 'Permite que tornados, ciclones, nevascas e ventanias destruam e matem. Desligado, o tempo só é paisagem.'),
  {
    key: 'weather.frequency', group: 'Clima e tempo', label: 'Frequência', kind: 'range', min: 0.25, max: 3, step: 0.25,
    hint: 'Quantos sistemas de tempo se formam (1 = como no clima do planeta).', format: (v) => `${v.toLocaleString('pt-BR')}×`,
    get: (g) => g.sim.config.weather.frequency, set: (g, v) => (g.sim.config.weather.frequency = Number(v)),
  },
  {
    key: 'weather.intensity', group: 'Clima e tempo', label: 'Intensidade', kind: 'range', min: 0.5, max: 2, step: 0.1,
    hint: 'Força das chuvas, ventos e tornados.', format: (v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}×`,
    get: (g) => g.sim.config.weather.intensity, set: (g, v) => (g.sim.config.weather.intensity = Number(v)),
  },
  {
    key: 'weather.glaciers', group: 'Clima e tempo', label: 'Neve e geleiras', kind: 'select',
    options: [[0, 'Manter (como o clima faz)'], [1, 'Reduzir (só o gelo mais frio fica)'], [2, 'Remover (o gelo vira tundra)'], [3, 'Desativar a neve no mapa']],
    hint: 'Reduzir ou remover derrete de fato as geleiras e calotas (a terra pode ser habitada); desativar só deixa de desenhar a neve e o gelo marinho.',
    get: (g) => g.sim.config.weather.glaciers,
    set: (g, v) => {
      const mode = Number(v);
      const before = g.sim.config.weather.glaciers;
      g.sim.config.weather.glaciers = mode;
      if (mode === 1 || mode === 2) meltIce(g.sim, mode);
      else if (mode === 0 && (before === 1 || before === 2)) restoreIce(g.sim);
      g.minimapDirty = true;
    },
  },
  {
    key: 'map.weather', group: 'Clima e tempo', label: 'Mostrar o tempo no mapa', kind: 'bool',
    hint: 'Nuvens dos sistemas, chuva, neve, raios e tornados desenhados sobre o mapa.',
    get: (g) => g.showWeather,
    set: (g, v) => {
      g.showWeather = !!v;
      g.saveDisplay();
    },
  },
]);
