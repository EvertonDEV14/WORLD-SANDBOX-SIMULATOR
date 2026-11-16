import { Game, SPEED_LABELS, type LayerId, type Selection, type ToolId } from '../app/Game';
import { exportSave, writeSave } from '../app/storage';
import { seasonName, yearOf } from '../sim/Clock';
import { worldSummary } from '../sim/queries';
import { ERA_NAMES } from '../sim/tech';
import { BIOMES } from '../world/biomes';
import { DEPOSITS } from '../world/resources';
import { compact, confirmClick, esc, h, isSandboxed, num } from './dom';
import { WORLD_TABS, personPanel, polityPanel, settlementPanel, tilePanel, worldPanel, type PanelView } from './panels';

interface ToolDef {
  id: ToolId;
  label: string;
  hint: string;
  radius?: boolean;
  strength?: string;
  extra?: 'deposit' | 'village' | 'band';
}

const ICON: Record<string, string> = {
  eye: '<path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="2"/>',
  mountain: '<path d="M1 13l4.5-8 3 5 2-3L15 13z"/>',
  leaf: '<path d="M3 13C3 6 8 3 13 3c0 6-3 10-10 10z"/><path d="M3 13l6-6"/>',
  cloud: '<path d="M4.5 12a3 3 0 010-6 4 4 0 017.6 1A2.5 2.5 0 0112 12z"/>',
  people: '<circle cx="5.5" cy="5.5" r="2"/><circle cx="11" cy="6.5" r="1.6"/><path d="M1.5 13c0-2.5 2-4 4-4s4 1.5 4 4M9.5 13c0-1.8 1-3 2.3-3 1.4 0 2.7 1.2 2.7 3"/>',
  bolt: '<path d="M9 1L3 9h4l-1 6 6-8H8z"/>',
};

function icon(name: string): string {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">${ICON[name]}</svg>`;
}

const TOOL_GROUPS: { name: string; icon: string; tools: ToolDef[] }[] = [
  { name: 'Observar', icon: 'eye', tools: [{ id: 'inspect', label: 'Observar e selecionar', hint: 'Clique em uma pessoa, um povoado ou no terreno para ver suas informações. Arraste para mover o mapa.' }] },
  {
    name: 'Terreno e água', icon: 'mountain', tools: [
      { id: 'raise', label: 'Elevar terreno', hint: 'Ergue o relevo: cria colinas, montanhas e terra nova sobre o mar. Rios e clima local são recalculados.', radius: true, strength: 'Intensidade' },
      { id: 'lower', label: 'Rebaixar terreno', hint: 'Cava vales e bacias; abaixo do nível do mar, a água entra. Depressões em clima úmido viram lagos.', radius: true, strength: 'Intensidade' },
      { id: 'smooth', label: 'Suavizar relevo', hint: 'Aplaina o terreno sem mover a linha da costa.', radius: true, strength: 'Intensidade' },
      { id: 'spring', label: 'Criar nascente', hint: 'Faz brotar água: um rio novo correrá morro abaixo até o mar ou um lago.' },
    ],
  },
  {
    name: 'Natureza e recursos', icon: 'leaf', tools: [
      { id: 'forest', label: 'Plantar floresta', hint: 'Aumenta a cobertura de árvores (mais madeira, caça e frutos).', radius: true, strength: 'Intensidade' },
      { id: 'clear', label: 'Remover floresta', hint: 'Derruba a mata.', radius: true, strength: 'Intensidade' },
      { id: 'fertile', label: 'Fertilizar solo', hint: 'Enriquece o solo: lavouras futuras renderão mais.', radius: true, strength: 'Intensidade' },
      { id: 'barren', label: 'Empobrecer solo', hint: 'Esgota o solo.', radius: true, strength: 'Intensidade' },
      { id: 'deposit', label: 'Criar jazida mineral', hint: 'Coloca um depósito mineral no subsolo. Só será útil a quem souber explorá-lo.', radius: true, extra: 'deposit' },
    ],
  },
  {
    name: 'Clima', icon: 'cloud', tools: [
      { id: 'warm', label: 'Aquecer a região', hint: 'Eleva permanentemente a temperatura média. Os biomas se ajustam; a vegetação muda ao longo de décadas.', radius: true, strength: 'Intensidade' },
      { id: 'cool', label: 'Esfriar a região', hint: 'Reduz permanentemente a temperatura média.', radius: true, strength: 'Intensidade' },
      { id: 'wet', label: 'Aumentar as chuvas', hint: 'Torna o clima mais úmido de forma permanente. Rios engrossam; desertos podem virar savanas.', radius: true, strength: 'Intensidade' },
      { id: 'dry', label: 'Reduzir as chuvas', hint: 'Torna o clima mais seco de forma permanente.', radius: true, strength: 'Intensidade' },
      { id: 'rains', label: 'Chuvas abundantes', hint: 'Um período passageiro de chuvas fartas na região.', radius: true, strength: 'Duração' },
      { id: 'drought', label: 'Seca', hint: 'Uma seca regional passageira: colheitas e coleta definham.', radius: true, strength: 'Duração' },
      { id: 'coldwave', label: 'Onda de frio', hint: 'Frio intenso por alguns meses.', radius: true, strength: 'Duração' },
      { id: 'heatwave', label: 'Onda de calor', hint: 'Calor intenso por alguns meses.', radius: true, strength: 'Duração' },
    ],
  },
  {
    name: 'Humanidade', icon: 'people', tools: [
      { id: 'band', label: 'Criar bando humano', hint: 'Faz surgir um grupo de famílias nômades, com uma nova cultura. Precisam de clima ameno enquanto não dominarem o fogo.', extra: 'band' },
      { id: 'village', label: 'Criar povoado', hint: 'Funda um povoado permanente, que herda os conhecimentos do povo mais próximo. Sem agricultura, um povoado grande não consegue se alimentar e tende a se dispersar.', extra: 'village' },
    ],
  },
  {
    name: 'Catástrofes', icon: 'bolt', tools: [
      { id: 'quake', label: 'Terremoto', hint: 'Abala a região: construções desabam; no mar, pode levantar um tsunami.', strength: 'Magnitude' },
      { id: 'eruption', label: 'Erupção vulcânica', hint: 'Desperta um vulcão existente ou faz nascer um novo. Lava, cinzas, incêndios — e, depois, solo fértil.', strength: 'Potência' },
      { id: 'meteor', label: 'Meteoro', hint: 'Abre uma cratera e devasta os arredores.', strength: 'Tamanho' },
      { id: 'fire', label: 'Incêndio', hint: 'Ateia fogo à vegetação. O fogo se alastra conforme a secura e o combustível.' },
      { id: 'flood', label: 'Inundação', hint: 'Faz as águas subirem junto a rios, lagos e costas.', radius: true },
      { id: 'storm', label: 'Tempestade', hint: 'Ventos violentos derrubam construções leves e árvores.', radius: true },
      { id: 'epidemic', label: 'Epidemia', hint: 'Solta uma doença fictícia no povoado mais próximo; ela pode se espalhar aos vizinhos.', strength: 'Letalidade' },
    ],
  },
];

const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'natural', label: 'Natural (satélite)' },
  { id: 'biomes', label: 'Biomas' },
  { id: 'temperature', label: 'Temperatura' },
  { id: 'precipitation', label: 'Chuvas' },
  { id: 'altitude', label: 'Altitude' },
  { id: 'fertility', label: 'Fertilidade do solo' },
  { id: 'resources', label: 'Recursos minerais' },
  { id: 'population', label: 'Densidade populacional' },
  { id: 'political', label: 'Povos e territórios' },
];
const FUTURE_LAYERS = ['Economia', 'Religiões', 'Infraestrutura'];

/** In-game interface: everything drawn on top of the map. */
export class Hud {
  readonly root: HTMLElement;
  private dateEl!: HTMLElement;
  private subEl!: HTMLElement;
  private speedBtns: HTMLButtonElement[] = [];
  private speedInfo!: HTMLElement;
  private statPop!: HTMLElement;
  private statSet!: HTMLElement;
  private statPol!: HTMLElement;
  private toolsEl!: HTMLElement;
  private optsEl!: HTMLElement;
  private panelEl!: HTMLElement;
  private feedEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private layerMenu!: HTMLElement;
  private mainMenu!: HTMLElement;
  private minimap!: HTMLCanvasElement;
  private modalBack: HTMLElement | null = null;

  private panelTab = 0;
  private panelKey = '';
  private panelHtml = '';
  private worldTab = 0;
  private worldHtml = '';
  private feedVersion = -1;
  private timer = 0;
  private toastTimer = 0;
  private openGroup = 0;
  private lastUi = '';

  constructor(
    private game: Game,
    private container: HTMLElement,
    private worldName: string,
    private onExit: () => void,
  ) {
    this.root = h('div', { class: 'hud' });
    this.build();
    container.appendChild(this.root);
    game.onSelect = (sel) => this.onSelection(sel);
    game.onToast = (msg) => this.toast(msg);
    game.onToolUsed = () => this.syncTools();
    this.timer = window.setInterval(() => this.refresh(), 220);
    this.refresh();
  }

  dispose(): void {
    window.clearInterval(this.timer);
    this.root.remove();
  }

  // ───────────────────────────── construction ─────────────────────────────

  private build(): void {
    const g = this.game;
    // Top bar.
    this.dateEl = h('b');
    this.subEl = h('small');
    const speed = h('div', { class: 'speed' });
    const glyph = ['❚❚', '▸', '▸▸', '▸▸▸', '▸▸▸▸', '▸▸▸▸▸'];
    SPEED_LABELS.forEach((label, i) => {
      const b = h('button', { title: label, onclick: () => g.setSpeed(i) }, glyph[i]);
      this.speedBtns.push(b);
      speed.appendChild(b);
    });
    this.speedInfo = h('div', { class: 'speed-info' });
    this.statPop = h('b');
    this.statSet = h('b');
    this.statPol = h('b');
    const top = h(
      'div',
      { class: 'topbar' },
      h('div', { class: 'tb-group glass' }, h('span', { class: 'tb-title' }, 'WORLD SIMULATOR'), h('div', { class: 'tb-date' }, this.dateEl, this.subEl)),
      h('div', { class: 'tb-group glass' }, speed, this.speedInfo, h('button', { class: 'tb-btn tb-step', title: 'Avançar um dia (em pausa)', onclick: () => { g.setSpeed(0); g.stepDays(1); } }, '+1 dia')),
      h(
        'div',
        { class: 'tb-group glass' },
        h('div', { class: 'stat' }, h('small', null, 'População'), this.statPop),
        h('div', { class: 'stat opt' }, h('small', null, 'Povoados'), this.statSet),
        h('div', { class: 'stat opt' }, h('small', null, 'Povos'), this.statPol),
      ),
      h('div', { class: 'spacer' }),
      h(
        'div',
        { class: 'tb-group glass' },
        h('button', { class: 'tb-btn', onclick: () => this.toggleMenu(this.layerMenu) }, 'Camadas'),
        h('button', { class: 'tb-btn', onclick: () => this.openWorld(0) }, 'Mundo'),
        h('button', { class: 'tb-btn', onclick: () => this.toggleMenu(this.mainMenu) }, 'Menu'),
      ),
    );

    // Tools.
    this.toolsEl = h('div', { class: 'tools glass' });
    TOOL_GROUPS.forEach((grp, gi) => {
      const listEl = h('div', { class: 'tool-list' });
      for (const t of grp.tools) {
        listEl.appendChild(h('button', { class: 'tool', 'data-tool': t.id, onclick: () => { g.setTool(t.id); this.syncTools(); } }, t.label));
      }
      const head = h('button', { html: `${icon(grp.icon)}<span>${esc(grp.name)}</span>`, onclick: () => { this.openGroup = this.openGroup === gi ? -1 : gi; this.syncTools(); } });
      this.toolsEl.appendChild(h('div', { class: 'tool-group', 'data-group': gi }, head, listEl));
    });
    this.optsEl = h('div', { class: 'toolopts glass hidden' });

    // Info panel.
    this.panelEl = h('div', { class: 'panel glass hidden' });
    this.panelEl.addEventListener('click', (e) => this.onPanelClick(e));

    // Event feed, minimap, toast.
    this.feedEl = h('div', { class: 'feed' });
    this.minimap = h('canvas', { width: 232, height: 116 });
    const mm = h('div', { class: 'minimap glass' }, this.minimap);
    const jump = (e: PointerEvent): void => {
      const r = this.minimap.getBoundingClientRect();
      g.camera.jumpTo(((e.clientX - r.left) / r.width) * g.world.w, ((e.clientY - r.top) / r.height) * g.world.h);
    };
    this.minimap.addEventListener('pointerdown', (e) => { this.minimap.setPointerCapture(e.pointerId); jump(e); });
    this.minimap.addEventListener('pointermove', (e) => { if (e.buttons & 1) jump(e); });
    this.toastEl = h('div', { class: 'toast glass' });

    // Layer menu.
    this.layerMenu = h('div', { class: 'menu-pop glass hidden' });
    // Main menu.
    const exitBtn = h('button', { class: 'opt' }, 'Sair para o menu inicial');
    confirmClick(exitBtn, 'Confirmar saída? (o que não foi salvo se perde)', () => this.onExit());
    this.mainMenu = h(
      'div',
      { class: 'menu-pop glass hidden' },
      h('h4', null, this.worldName),
      h('button', { class: 'opt', onclick: () => this.save(false) }, 'Salvar mundo'),
      // File downloads are blocked inside sandboxed hosts, so the option is only offered where it works.
      isSandboxed() ? null : h('button', { class: 'opt', onclick: () => this.save(true) }, 'Exportar para arquivo'),
      h('hr'),
      h('button', { class: 'opt', onclick: () => this.openWorld(5) }, 'Ajuda e controles'),
      exitBtn,
    );

    this.root.append(top, this.toolsEl, this.optsEl, this.panelEl, this.feedEl, mm, this.toastEl, this.layerMenu, this.mainMenu);
    this.buildLayerMenu();
    this.syncTools();
  }

  private toggleMenu(el: HTMLElement): void {
    const other = el === this.layerMenu ? this.mainMenu : this.layerMenu;
    other.classList.add('hidden');
    el.classList.toggle('hidden');
  }

  private buildLayerMenu(): void {
    const g = this.game;
    const m = this.layerMenu;
    m.textContent = '';
    m.appendChild(h('h4', null, 'Camada do mapa'));
    for (const l of LAYERS) {
      m.appendChild(h('button', { class: 'opt' + (g.layer === l.id ? ' active' : ''), onclick: () => { g.layer = l.id; this.buildLayerMenu(); } }, l.label));
    }
    for (const name of FUTURE_LAYERS) m.appendChild(h('button', { class: 'opt', disabled: true, title: 'Ainda não implementado' }, name, h('small', null, 'em breve')));
    // Legend of the active layer.
    if (g.layer === 'biomes') {
      const lg = h('div', { class: 'legend' });
      for (const b of BIOMES) if (!b.water) lg.appendChild(h('span', { html: `<i style="background:rgb(${b.color.join(',')})"></i>${esc(b.name)}` }));
      m.appendChild(lg);
    } else if (g.layer === 'resources') {
      const lg = h('div', { class: 'legend' });
      for (const d of DEPOSITS) if (d.id > 0) lg.appendChild(h('span', { html: `<i style="background:rgb(${d.color.join(',')})"></i>${esc(d.name)}` }));
      m.appendChild(lg);
    }
    m.appendChild(h('hr'));
    const chk = (label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement => {
      const input = h('input', { type: 'checkbox' });
      input.checked = get();
      input.addEventListener('change', () => set(input.checked));
      return h('label', { class: 'chk' }, input, label);
    };
    m.append(
      chk('Fronteiras', () => g.showBorders, (v) => (g.showBorders = v)),
      chk('Nomes', () => g.showLabels, (v) => (g.showLabels = v)),
      chk('Nuvens', () => g.showClouds, (v) => (g.showClouds = v)),
      chk('Dia e noite (em 1 hora/s)', () => g.dayNight, (v) => (g.dayNight = v)),
    );
    m.appendChild(h('hr'));
    m.appendChild(h('h4', null, 'Qualidade gráfica'));
    const q = h('div', { style: 'display:flex;gap:4px;padding:0 4px 4px' });
    (['Baixa', 'Média', 'Alta'] as const).forEach((label, i) => {
      q.appendChild(h('button', { class: 'btn small' + (g.renderer.quality === i ? ' primary' : ''), style: 'flex:1;padding:4px 6px', onclick: () => { g.renderer.quality = i; g.renderer.renderScale = i === 0 ? 0.7 : 1; g.resize(); this.buildLayerMenu(); } }, label));
    });
    m.appendChild(q);
  }

  // ───────────────────────────── tools ─────────────────────────────

  private findTool(id: ToolId): { def: ToolDef; group: number } | null {
    for (let gi = 0; gi < TOOL_GROUPS.length; gi++) for (const t of TOOL_GROUPS[gi].tools) if (t.id === id) return { def: t, group: gi };
    return null;
  }

  private syncTools(): void {
    const g = this.game;
    const key = `${g.tool}|${this.openGroup}`;
    for (const el of Array.from(this.toolsEl.querySelectorAll<HTMLElement>('.tool'))) el.classList.toggle('active', el.dataset.tool === g.tool);
    for (const el of Array.from(this.toolsEl.querySelectorAll<HTMLElement>('.tool-group'))) el.classList.toggle('open', Number(el.dataset.group) === this.openGroup);
    if (key === this.lastUi) return;
    this.lastUi = key;
    const found = this.findTool(g.tool);
    const o = this.optsEl;
    o.textContent = '';
    if (!found || g.tool === 'inspect') {
      o.classList.add('hidden');
      return;
    }
    const t = found.def;
    o.classList.remove('hidden');
    o.append(h('h4', null, t.label), h('p', null, t.hint));
    const slider = (label: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string, set: (v: number) => void): HTMLElement => {
      const val = h('b', null, fmt(value));
      const input = h('input', { type: 'range', min, max, step, value });
      input.addEventListener('input', () => {
        const v = Number(input.value);
        set(v);
        val.textContent = fmt(v);
      });
      return h('div', { class: 'field' }, h('label', null, label, val), input);
    };
    if (t.radius) o.appendChild(slider('Raio', 1, 40, 1, g.brushRadius, (v) => `${v} km`, (v) => (g.brushRadius = v)));
    if (t.strength) {
      const fmt = (v: number): string => {
        if (t.id === 'quake') return (5.5 + v * 3.3).toFixed(1);
        if (t.strength === 'Duração') {
          const months = t.id === 'drought' ? 12 + v * 36 : t.id === 'rains' ? 6 + v * 24 : 3 + v * 12;
          return `${Math.round(months)} meses`;
        }
        return `${Math.round(v * 100)}%`;
      };
      o.appendChild(slider(t.strength, 0.05, 1, 0.05, g.brushStrength, fmt, (v) => (g.brushStrength = v)));
    }
    if (t.extra === 'deposit') {
      const sel = h('select');
      for (const d of DEPOSITS) sel.appendChild(h('option', { value: d.id }, d.id === 0 ? 'Remover jazida' : d.name));
      sel.value = String(g.depositType);
      sel.addEventListener('change', () => (g.depositType = Number(sel.value)));
      o.appendChild(h('div', { class: 'field' }, h('label', null, 'Mineral'), sel));
    } else if (t.extra === 'village') {
      o.appendChild(slider('Habitantes', 50, 3000, 50, g.villagePop, (v) => num(v), (v) => (g.villagePop = v)));
    } else if (t.extra === 'band') {
      o.appendChild(slider('Pessoas', 12, 60, 1, g.bandSize, (v) => num(v), (v) => (g.bandSize = v)));
    }
    o.appendChild(h('p', { style: 'margin:10px 0 0' }, t.radius ? 'Clique ou arraste sobre o mapa.' : 'Clique no mapa para aplicar.', ' ', h('span', { class: 'note' }, 'Esc volta a observar.')));
  }

  // ───────────────────────────── panels ─────────────────────────────

  private onSelection(sel: Selection | null): void {
    const key = sel ? `${sel.kind}:${sel.id}` : '';
    if (key !== this.panelKey) this.panelTab = 0;
    this.panelKey = key;
    this.panelHtml = '';
    this.renderPanel();
  }

  private view(): PanelView | null {
    const sel = this.game.selection;
    const sim = this.game.sim;
    if (!sel) return null;
    if (sel.kind === 'person') return personPanel(sim, sel.id, this.panelTab);
    if (sel.kind === 'settlement') return settlementPanel(sim, sel.id, this.panelTab);
    if (sel.kind === 'polity') return polityPanel(sim, sel.id, this.panelTab);
    return tilePanel(sim, sel.x, sel.y);
  }

  private renderPanel(): void {
    const el = this.panelEl;
    const v = this.view();
    const gameEl = this.container;
    if (!v) {
      if (this.game.selection) this.game.selection = null;
      el.classList.add('hidden');
      gameEl.classList.remove('has-panel');
      this.panelHtml = '';
      return;
    }
    if (this.panelTab >= Math.max(1, v.tabs.length)) this.panelTab = 0;
    const html =
      `<div class="panel-head"><div class="grow"><h3>${esc(v.title)}</h3><small>${esc(v.subtitle)}</small></div>` +
      `<button class="btn small" data-act="goto" title="Centralizar no mapa">Ir</button><button class="x" data-act="close" title="Fechar">×</button></div>` +
      (v.tabs.length > 1 ? `<div class="tabs">${v.tabs.map((t, i) => `<button data-tab="${i}" class="${i === this.panelTab ? 'active' : ''}">${esc(t)}</button>`).join('')}</div>` : '') +
      `<div class="panel-body">${v.html}</div>`;
    el.classList.remove('hidden');
    gameEl.classList.add('has-panel');
    if (html === this.panelHtml) return;
    this.panelHtml = html;
    const body = el.querySelector('.panel-body');
    const scroll = body ? body.scrollTop : 0;
    el.innerHTML = html;
    const nb = el.querySelector('.panel-body');
    if (nb) nb.scrollTop = scroll;
  }

  private onPanelClick(e: Event): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-person],[data-settlement],[data-polity],[data-tab],[data-act],[data-goto]');
    if (!target) return;
    this.follow(target);
  }

  /** Resolves a cross-reference link from any panel or the world window. */
  private follow(target: HTMLElement): void {
    const g = this.game;
    const d = target.dataset;
    if (d.tab !== undefined) {
      this.panelTab = Number(d.tab);
      this.panelHtml = '';
      this.renderPanel();
      const body = this.panelEl.querySelector('.panel-body');
      if (body) body.scrollTop = 0;
      return;
    }
    if (d.act === 'close') {
      g.select(null);
      return;
    }
    if (d.act === 'goto') {
      const sel = g.selection;
      if (sel) g.goTo(sel.x, sel.y, Math.max(g.camera.zoom, sel.kind === 'person' ? 60 : sel.kind === 'settlement' ? 26 : sel.kind === 'polity' ? 6 : 14));
      return;
    }
    if (d.person) {
      const uid = Number(d.person);
      const slot = g.sim.people.slotOf(uid);
      const s = slot >= 0 ? g.sim.settlements[g.sim.people.settlement[slot]] : null;
      g.select({ kind: 'person', id: uid, x: s ? s.x : 0, y: s ? s.y : 0 });
    } else if (d.settlement) {
      const s = g.sim.settlements[Number(d.settlement)];
      if (s && s.alive) {
        g.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
        if (d.goto || this.modalBack) g.goTo(s.x, s.y, Math.max(g.camera.zoom, 20));
      } else if (d.goto) {
        const [x, y] = d.goto.split(',').map(Number);
        g.goTo(x, y, Math.max(g.camera.zoom, 12));
      }
    } else if (d.polity) {
      const pol = g.sim.polities[Number(d.polity)];
      const cap = pol ? g.sim.settlements[pol.capital] : null;
      if (pol) g.select({ kind: 'polity', id: pol.id, x: cap ? cap.x : 0, y: cap ? cap.y : 0 });
    } else if (d.goto) {
      const [x, y] = d.goto.split(',').map(Number);
      g.goTo(x, y, Math.max(g.camera.zoom, 12));
    }
    if (this.modalBack && (d.person || d.settlement || d.polity || d.goto)) this.closeModal();
  }

  // ───────────────────────────── world window ─────────────────────────────

  private openWorld(tab: number): void {
    this.layerMenu.classList.add('hidden');
    this.mainMenu.classList.add('hidden');
    this.worldTab = tab;
    this.closeModal();
    const body = h('div', { class: 'panel-body' });
    const tabs = h('div', { class: 'tabs' });
    const modal = h(
      'div',
      { class: 'modal' },
      h('div', { class: 'panel-head' }, h('div', { class: 'grow' }, h('h3', null, this.worldName), h('small', null, 'Visão geral do planeta e de sua história')), h('button', { class: 'x', onclick: () => this.closeModal() }, '×')),
      tabs,
      body,
    );
    const renderTabs = (): void => {
      tabs.textContent = '';
      WORLD_TABS.forEach((t, i) => tabs.appendChild(h('button', { class: i === this.worldTab ? 'active' : '', onclick: () => { this.worldTab = i; this.worldHtml = ''; renderTabs(); this.refreshWorld(); body.scrollTop = 0; } }, t)));
    };
    renderTabs();
    body.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-person],[data-settlement],[data-polity],[data-goto]');
      if (target) this.follow(target);
    });
    this.modalBack = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === this.modalBack) this.closeModal(); } }, modal);
    this.root.appendChild(this.modalBack);
    this.worldHtml = '';
    this.refreshWorld();
  }

  private refreshWorld(): void {
    if (!this.modalBack) return;
    const body = this.modalBack.querySelector('.panel-body');
    if (!body) return;
    const html = worldPanel(this.game.sim, this.worldTab);
    if (html === this.worldHtml) return;
    this.worldHtml = html;
    const scroll = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = scroll;
  }

  private closeModal(): void {
    if (this.modalBack) {
      this.modalBack.remove();
      this.modalBack = null;
    }
  }

  // ───────────────────────────── saving ─────────────────────────────

  private async save(toFile: boolean): Promise<void> {
    this.mainMenu.classList.add('hidden');
    try {
      this.toast('Salvando…');
      await new Promise((r) => setTimeout(r, 30));
      const raw = this.game.snapshot(this.worldName);
      if (toFile) {
        await exportSave(this.worldName, raw);
        this.toast('Arquivo de salvamento gerado.');
      } else {
        await writeSave(this.worldName, raw);
        this.toast(`Mundo salvo (${(raw.length / 1048576).toFixed(1)} MB antes da compressão).`);
      }
    } catch (err) {
      this.toast('Não foi possível salvar neste navegador: ' + (err as Error).message);
    }
  }

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 3800);
  }

  // ───────────────────────────── periodic refresh ─────────────────────────────

  private refresh(): void {
    const g = this.game;
    const sim = g.sim;
    const w = worldSummary(sim);
    this.dateEl.textContent = w.date.charAt(0).toUpperCase() + w.date.slice(1);
    const north = g.camera.y < g.world.h / 2;
    this.subEl.textContent = `${seasonName(sim.day, north)} (${north ? 'norte' : 'sul'}) · ${ERA_NAMES[sim.worldEra]}`;
    this.speedBtns.forEach((b, i) => b.classList.toggle('active', i === g.speedIndex));
    let info = SPEED_LABELS[g.speedIndex];
    if (g.speedIndex >= 3) {
      const yps = g.daysPerSecond / 365;
      info += `<br><span class="note">≈ ${yps >= 1 ? num(yps, 1) + ' anos/s' : num(g.daysPerSecond / 30, 1) + ' meses/s'}</span>`;
    }
    this.speedInfo.innerHTML = info;
    this.statPop.textContent = compact(w.population);
    this.statSet.textContent = `${num(w.settlements)} + ${num(w.camps)} bandos`;
    this.statPol.textContent = num(w.polities);
    if (this.game.selection) this.renderPanel();
    this.refreshWorld();
    g.drawMinimap(this.minimap);
    // Event feed.
    if (sim.events.version !== this.feedVersion) {
      this.feedVersion = sim.events.version;
      const evs = sim.events.recent(5, 1).reverse();
      this.feedEl.textContent = '';
      for (const e of evs) {
        const row = h('div', { class: `ev glass i${e.importance}`, html: `<small>Ano ${num(yearOf(e.day))}</small>${esc(e.text)}` });
        row.addEventListener('click', () => {
          g.goTo(e.x, e.y, Math.max(g.camera.zoom, 14));
          const s = e.settlement ? sim.settlements[e.settlement] : null;
          if (s && s.alive) g.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
        });
        this.feedEl.appendChild(row);
      }
    }
  }
}
