import type { Game } from '../app/Game';
import { esc } from './dom';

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
  kind: 'bool' | 'range' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: [number, string][];
  format?: (v: number) => string;
  /** Shown only when this returns true (e.g. Living Population options in a living world). */
  when?: (g: Game) => boolean;
  get: (g: Game) => number | boolean;
  set: (g: Game, v: number | boolean) => void;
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
    get: (g) => g.showWarArrows, set: (g, v) => (g.showWarArrows = !!v),
  },
  {
    key: 'map.swords', group: 'Símbolos de guerra no mapa', label: 'Espadas nos países em guerra', kind: 'bool',
    hint: 'Duas espadas cruzadas no estandarte dos países em guerra e nos exércitos em combate.',
    get: (g) => g.showWarSwords, set: (g, v) => (g.showWarSwords = !!v),
  },
  {
    key: 'map.crowns', group: 'Símbolos de guerra no mapa', label: 'Coroa sobre os governantes', kind: 'bool',
    hint: 'Uma coroa dourada sobre a cabeça de quem governa cada país, quando o mapa está próximo.',
    get: (g) => g.showCrowns, set: (g, v) => (g.showCrowns = !!v),
  },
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
    if (d.kind === 'bool') {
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
export function applySetting(g: Game, el: HTMLInputElement | HTMLSelectElement): string | null {
  const d = SETTINGS.find((s) => s.key === el.dataset.setting);
  if (!d) return null;
  const v = d.kind === 'bool' ? (el as HTMLInputElement).checked : Number(el.value);
  d.set(g, v);
  return d.format ? d.format(Number(v)) : null;
}
