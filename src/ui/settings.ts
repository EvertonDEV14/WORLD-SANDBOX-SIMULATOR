import type { Game } from '../app/Game';
import { esc } from './dom';
import { parseNames } from '../sim/naming';

/**
 * The simulation settings window: options read by the systems they govern (population, map
 * symbols, weather, sound). Each definition knows how to read and write its value, so the window
 * is built from data and every control is live.
 */

export interface SettingDef {
  key: string;
  group: string;
  label: string;
  hint: string;
  kind: 'bool' | 'range' | 'select' | 'text';
  min?: number;
  max?: number;
  step?: number;
  options?: [number, string][];
  format?: (v: number) => string;
  /** Shown only when this returns true (e.g. Living Population options in a living world). */
  when?: (g: Game) => boolean;
  get: (g: Game) => number | boolean | string;
  set: (g: Game, v: number | boolean | string) => void;
}

const SETTINGS: SettingDef[] = [];

/** Other modules add their settings (weather, sound, war symbols…). */
export function registerSettings(defs: SettingDef[]): void {
  for (const d of defs) {
    const k = SETTINGS.findIndex((s) => s.key === d.key);
    if (k >= 0) SETTINGS[k] = d;
    else SETTINGS.push(d);
  }
}

const living = (g: Game): boolean => g.sim.config.living.enabled;

registerSettings([
  {
    key: 'living.perCountry', group: 'População Viva', label: 'Habitantes por país', kind: 'range', min: 500, max: 5000, step: 100,
    hint: 'Limite de indivíduos de cada país. Perto dele os nascimentos diminuem; acima, ninguém novo chega.',
    format: (v) => `${v.toLocaleString('pt-BR')} pessoas`, when: living,
    get: (g) => g.sim.config.living.perCountry, set: (g, v) => (g.sim.config.living.perCountry = Number(v)),
  },
  {
    key: 'living.maxTotal', group: 'População Viva', label: 'Limite de habitantes no mundo', kind: 'select',
    options: [[30000, 'Até 30 mil'], [60000, 'Até 60 mil'], [100000, 'Até 100 mil']],
    hint: 'Proteção para o computador: vale para o mundo inteiro, qualquer que seja o número de países.', when: living,
    get: (g) => g.sim.config.living.maxTotal, set: (g, v) => (g.sim.config.living.maxTotal = Number(v)),
  },
  {
    key: 'living.quality', group: 'População Viva', label: 'Qualidade da simulação', kind: 'select',
    options: [[0, 'Leve — decisões a cada 3 dias'], [1, 'Normal — a cada 2 dias'], [2, 'Detalhada — todos os dias']],
    hint: 'Com que frequência cada pessoa revê o seu dia (necessidades, trabalho, viagens, fugas). Quanto mais frequente, mais o computador trabalha.', when: living,
    get: (g) => g.sim.config.living.quality, set: (g, v) => (g.sim.config.living.quality = Number(v)),
  },
]);

registerSettings([
  {
    key: 'map.warArrows', group: 'Símbolos de guerra no mapa', label: 'Setas de ataque', kind: 'bool',
    hint: 'Uma seta na cor do país atacante mostra quem ataca quem, apontando para a frente de batalha.',
    get: (g) => g.showWarArrows, set: (g, v) => {
      g.showWarArrows = !!v;
      g.saveDisplay();
    },
  },
  {
    key: 'map.swords', group: 'Símbolos de guerra no mapa', label: 'Espadas nos países em guerra', kind: 'bool',
    hint: 'Duas espadas cruzadas no estandarte dos países em guerra e nos exércitos em combate.',
    get: (g) => g.showWarSwords, set: (g, v) => {
      g.showWarSwords = !!v;
      g.saveDisplay();
    },
  },
  {
    key: 'map.crowns', group: 'Símbolos de guerra no mapa', label: 'Coroa sobre os governantes', kind: 'bool',
    hint: 'Uma coroa dourada sobre a cabeça de quem governa cada país, quando o mapa está próximo.',
    get: (g) => g.showCrowns, set: (g, v) => {
      g.showCrowns = !!v;
      g.saveDisplay();
    },
  },
]);

const NAME_LISTS: [string, string, string][] = [
  ['countries', 'Países', 'Nomes para os novos países (um por linha ou separados por vírgula).'],
  ['cities', 'Cidades e capitais', 'Nomes para as novas cidades, vilas e capitais.'],
  ['leaders', 'Presidentes e líderes', 'Nomes para quem assume o governo de um país.'],
  ['companies', 'Empresas', 'Nomes para as novas empresas (aqui você pode usar marcas reais, se quiser).'],
  ['clubs', 'Clubes e equipes', 'Nomes para os novos clubes de futebol.'],
];

registerSettings([
  {
    key: 'names.mode', group: 'Nomes', label: 'Como o mundo dá nomes', kind: 'select',
    options: [[0, 'Aleatórios, no som de cada cultura'], [1, 'Reais: países e cidades do mundo real'], [2, 'Lista do jogador (abaixo)']],
    hint: 'Vale para o que surgir daqui em diante; tudo pode ser renomeado à mão. No modo real, clubes e empresas recebem nomes das cidades reais (marcas reais só se você as digitar na lista).',
    get: (g) => ['auto', 'real', 'list'].indexOf(g.sim.config.names.mode),
    set: (g, v) => (g.sim.config.names.mode = (['auto', 'real', 'list'] as const)[Number(v)] ?? 'auto'),
  },
  ...NAME_LISTS.map(([k, label, hint]): SettingDef => ({
    key: `names.list.${k}`, group: 'Nomes', label, kind: 'text', hint,
    when: (g) => g.sim.config.names.mode === 'list',
    get: (g) => (g.sim.config.names.lists as unknown as Record<string, string[]>)[k].join('\n'),
    set: (g, v) => ((g.sim.config.names.lists as unknown as Record<string, string[]>)[k] = parseNames(String(v))),
  })),
]);

const VOL = (key: 'master' | 'ambient' | 'city' | 'events' | 'music' | 'effects', label: string, hint: string): SettingDef => ({
  key: `sound.${key}`, group: 'Som', label, kind: 'range', min: 0, max: 100, step: 5, hint,
  format: (v) => `${v}%`,
  get: (g) => Math.round(g.sound.volumes[key] * 100),
  set: (g, v) => g.sound.setVolume(key, Number(v) / 100),
});

registerSettings([
  {
    key: 'sound.muted', group: 'Som', label: 'Sem som', kind: 'bool',
    hint: 'Silencia tudo. O som começa no primeiro clique no mapa (exigência dos navegadores).',
    get: (g) => g.sound.volumes.muted, set: (g, v) => g.sound.setMuted(!!v),
  },
  VOL('master', 'Volume geral', 'Todos os sons do jogo.'),
  VOL('ambient', 'Ambiente', 'Vento, chuva, ondas, rios, floresta e pássaros — conforme o lugar e a distância da câmera.'),
  VOL('city', 'Cidades', 'Multidões, mercados, sinos, obras, trânsito e indústria das cidades à vista.'),
  VOL('events', 'Eventos', 'Trovões dos raios, batalhas, explosões, terremotos, incêndios, tornados e lançamentos de foguetes.'),
  VOL('music', 'Música', 'Melodia tranquila que muda de modo com a era.'),
  VOL('effects', 'Efeitos', 'Sons da interface e dos poderes usados.'),
]);

/** The settings window. */
export function settingsHtml(g: Game): string {
  let html = '<p class="note">As opções valem na hora e são guardadas com o mundo (as de som e de exibição ficam neste computador).</p>';
  let group = '';
  for (const d of SETTINGS) {
    if (d.when && !d.when(g)) continue;
    if (d.group !== group) {
      group = d.group;
      html += `<div class="sec">${esc(group)}</div>`;
    }
    const v = d.get(g);
    if (d.kind === 'text') {
      html += `<div class="rule col"><span><b>${esc(d.label)}</b><br><span class="note">${esc(d.hint)}</span></span><textarea data-setting="${d.key}" rows="3" spellcheck="false">${esc(String(v))}</textarea></div>`;
    } else if (d.kind === 'bool') {
      html += `<label class="rule"><input type="checkbox" data-setting="${d.key}"${v ? ' checked' : ''}><span><b>${esc(d.label)}</b><br><span class="note">${esc(d.hint)}</span></span></label>`;
    } else if (d.kind === 'select') {
      html += `<div class="rule"><span><b>${esc(d.label)}</b><br><span class="note">${esc(d.hint)}</span></span><select data-setting="${d.key}">${(d.options ?? []).map(([ov, ol]) => `<option value="${ov}"${Number(v) === ov ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select></div>`;
    } else {
      const val = Number(v);
      html += `<div class="rule"><span><b>${esc(d.label)}</b> <span class="val" data-setting-val="${d.key}">${esc(d.format ? d.format(val) : String(val))}</span><br><span class="note">${esc(d.hint)}</span></span><input type="range" data-setting="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${val}"></div>`;
    }
  }
  if (!living(g)) html += '<div class="sec">População Viva</div><p class="note">Este mundo usa a população clássica. O modo População Viva é escolhido ao criar um mundo novo.</p>';
  return html;
}

/** Applies a control of the settings window; returns the text for its value label, if any. */
export function applySetting(g: Game, el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string | null {
  const d = SETTINGS.find((s) => s.key === el.dataset.setting);
  if (!d) return null;
  if (d.kind === 'text') {
    d.set(g, el.value);
    return null;
  }
  const v = d.kind === 'bool' ? (el as HTMLInputElement).checked : Number(el.value);
  d.set(g, v);
  return d.format ? d.format(Number(v)) : null;
}
