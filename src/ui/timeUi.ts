import { formatDate, shownYear, yearText } from '../sim/Clock';
import type { Simulation } from '../sim/Simulation';
import { ERA_NAMES } from '../sim/tech';
import { TIME_PRESETS, type TimeMode } from '../sim/timeline';
import { esc } from './dom';

/** State of the time window while the player chooses. */
export interface TimeChoice {
  year: number;
  preset: number;
  mode: TimeMode;
}

const MODES: { id: TimeMode; label: string; hint: string }[] = [
  { id: 'calendar', label: 'Somente calendário', hint: 'Muda apenas o ano mostrado. Tecnologias, cidades e pessoas continuam exatamente como estão.' },
  { id: 'transition', label: 'Transição histórica', hint: 'Muda o ano e todos os povos aprendem o que a era escolhida conhece. Nada é tirado; a eletricidade, as empresas e os exércitos acompanham com o tempo.' },
  { id: 'reset', label: 'Reinício histórico controlado', hint: 'Ajusta os conhecimentos exatamente aos da era, para frente ou para trás. Cidades e pessoas permanecem; o que dependia do que se perdeu se apaga aos poucos.' },
];

export function timeWindowHtml(sim: Simulation, c: TimeChoice): string {
  let html = `<dl class="kv"><dt>Hoje</dt><dd><b>${esc(formatDate(sim.day))}</b></dd><dt>Era do mundo</dt><dd>${esc(ERA_NAMES[sim.worldEra] ?? '—')}</dd></dl>`;
  html += '<div class="sec">Escolha o ano</div>';
  html += `<div class="rule"><span><b>Ano</b><br><span class="note">Qualquer ano: negativos são antes de Cristo (−500 = 501 a.C.). Ano mostrado hoje: ${esc(yearText(shownYear(sim.day)))}.</span></span><input type="number" data-time-year step="1" value="${c.year}" style="width:120px"></div>`;
  html += '<div class="sec">Ou uma era</div><div class="chips">';
  TIME_PRESETS.forEach((p, k) => {
    html += `<button class="btn small${k === c.preset ? ' primary' : ''}" data-time-preset="${k}" title="ano ${esc(yearText(p.year))}">${esc(p.label)} <span class="note">${esc(yearText(p.year))}</span></button>`;
  });
  html += '</div>';
  html += '<div class="sec">Como aplicar</div>';
  for (const m of MODES) {
    html += `<label class="rule left"><input type="radio" name="time-mode" data-time-mode="${m.id}"${m.id === c.mode ? ' checked' : ''}><span><b>${esc(m.label)}</b><br><span class="note">${esc(m.hint)}</span></span></label>`;
  }
  const preset = c.preset >= 0 ? TIME_PRESETS[c.preset] : null;
  html += `<div class="actions"><button class="btn primary" data-time-apply>Aplicar${preset && c.mode !== 'calendar' ? `: ${esc(preset.label)}` : ''} — ano ${esc(yearText(c.year))}</button></div>`;
  if (c.mode !== 'calendar' && !preset) html += '<p class="note">Escolha uma era para a transição ou o reinício (o ano sozinho só muda o calendário).</p>';
  return html;
}
