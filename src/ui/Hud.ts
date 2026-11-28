import { Game, SPEED_LABELS, type LayerId, type Selection, type ToolId } from '../app/Game';
import { exportSave, writeSave } from '../app/storage';
import { SPECIES } from '../sim/animals';
import { seasonName, yearShown } from '../sim/Clock';
import { FLAG_EMBLEMS, FLAG_PATTERNS, Gov, type Polity } from '../sim/country';
import { declareWar, endWarsOf, getRelation } from '../sim/diplomacy';
import { holdElection } from '../sim/elections';
import { changeGovernment } from '../sim/politics';
import { erasePerson, isNation, makeRuler, removeFromOffice } from '../sim/sandbox';
import { TRAITS, hasTrait, setTrait } from '../sim/traits';
import { worldSummary } from '../sim/queries';
import { RULE_DEFS, RULE_PRESETS, type WorldRules } from '../sim/rules';
import { ERA_NAMES } from '../sim/tech';
import { PFlag } from '../sim/People';
import { BIOMES } from '../world/biomes';
import { DEPOSITS } from '../world/resources';
import { compact, confirmClick, esc, h, isSandboxed, num } from './dom';
import { flagSvg } from './flags';
import { WINDOWS, animalPanel, cityEconomyHtml, companyPanel, countryPanel, personModernHtml, windowHtml, type WindowState } from './modern';
import { convertText } from './finance';
import { clubPanel } from './football';
import { WORLD_TABS, personPanel, settlementPanel, tilePanel, worldPanel, type PanelView } from './panels';
import { personGodHtml } from './traitsUi';
import { livingWindowHtml, personLivingHtml, townLivingHtml } from './livingUi';
import { applySetting, settingsHtml } from './settings';
import { meteoWindowHtml } from './meteoUi';
import { energyWindowHtml } from './energyUi';
import { mediaWindowHtml } from './mediaUi';
import { spaceWindowHtml } from './spaceUi';
import { timeWindowHtml, type TimeChoice } from './timeUi';
import { TIME_PRESETS, applyTime } from '../sim/timeline';
import { shownYear, yearText } from '../sim/Clock';

interface ToolDef {
  id: ToolId;
  label: string;
  hint: string;
  radius?: boolean;
  strength?: string;
  extra?: 'deposit' | 'village' | 'band' | 'animal';
}

/** An entry of a dock tray: a power (tool), a window or a map layer. */
interface TrayItem {
  tool?: ToolDef;
  win?: string;
  layer?: LayerId;
  label?: string;
}

const ICON: Record<string, string> = {
  eye: '<path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="2"/>',
  mountain: '<path d="M1 13l4.5-8 3 5 2-3L15 13z"/>',
  leaf: '<path d="M3 13C3 6 8 3 13 3c0 6-3 10-10 10z"/><path d="M3 13l6-6"/>',
  cloud: '<path d="M4.5 12a3 3 0 010-6 4 4 0 017.6 1A2.5 2.5 0 0112 12z"/>',
  people: '<circle cx="5.5" cy="5.5" r="2"/><circle cx="11" cy="6.5" r="1.6"/><path d="M1.5 13c0-2.5 2-4 4-4s4 1.5 4 4M9.5 13c0-1.8 1-3 2.3-3 1.4 0 2.7 1.2 2.7 3"/>',
  bolt: '<path d="M9 1L3 9h4l-1 6 6-8H8z"/>',
  water: '<path d="M8 1.5C8 1.5 3 7 3 10a5 5 0 0010 0c0-3-5-8.5-5-8.5z"/>',
  tree: '<path d="M8 1L3.5 8h2L3 12h10l-2.5-4h2z"/><path d="M8 12v3"/>',
  paw: '<circle cx="4" cy="7" r="1.4"/><circle cx="12" cy="7" r="1.4"/><circle cx="6.2" cy="4" r="1.3"/><circle cx="9.8" cy="4" r="1.3"/><path d="M5 12.5c0-2 1.4-3.5 3-3.5s3 1.5 3 3.5c0 1-1 1.5-3 1.5s-3-.5-3-1.5z"/>',
  temple: '<path d="M2 6l6-4 6 4M3 6v7M13 6v7M6 7v5M10 7v5M1.5 13.5h13"/>',
  flag: '<path d="M3 15V1.5M3 2h9l-2 3 2 3H3"/>',
  city: '<path d="M1.5 14.5h13M2.5 14.5V8h3v6.5M5.5 14.5V3h4v11.5M9.5 14.5V6h4v8.5"/>',
  gem: '<path d="M4 2h8l3 4-7 8-7-8z"/><path d="M1 6h14M6 2L5 6l3 8M10 2l1 4-3 8"/>',
  coin: '<circle cx="8" cy="8" r="6.2"/><path d="M10 5.5C9.5 4.8 8.8 4.5 8 4.5c-1.3 0-2.2.7-2.2 1.7 0 2.4 4.6 1.2 4.6 3.6 0 1-.9 1.7-2.4 1.7-.9 0-1.7-.4-2.2-1M8 3v1.5M8 11.5V13"/>',
  vote: '<path d="M2 9h12v5H2z"/><path d="M5 9l1-6h5l-1 6M7 6l1.5 1.5L11 4"/>',
  ball: '<circle cx="8" cy="8" r="6.2"/><path d="M8 4.6l2.4 1.8-.9 2.9H6.5l-.9-2.9zM8 4.6V1.8M10.4 6.4l2.6-1M9.5 9.3l1.7 2.4M6.5 9.3l-1.7 2.4M5.6 6.4L3 5.4"/>',
  swords: '<path d="M2 2l9 9M14 2L5 11M10.5 12.5l2-2 2 2-2 2zM5.5 12.5l-2-2-2 2 2 2z"/>',
  news: '<path d="M2 3h10v10H3a1 1 0 01-1-1z"/><path d="M12 6h2v6a1 1 0 01-2 0M4.5 5.5h5M4.5 8h5M4.5 10.5h3"/>',
  brush: '<path d="M14 2L7 9M7 9c-1.5-.5-3 .5-3 2 0 1-1 2-2.5 2.5C3 15 6 15 7 13c.8-1.4 1.2-2.6 0-4z"/>',
  rules: '<path d="M2 4h12M2 8h12M2 12h12"/><circle cx="5" cy="4" r="1.5"/><circle cx="11" cy="8" r="1.5"/><circle cx="7" cy="12" r="1.5"/>',
  star: '<path d="M8 1.5l1.9 4.1 4.5.5-3.4 3 1 4.4L8 11.2l-4 2.3 1-4.4-3.4-3 4.5-.5z"/>',
  rocket: '<path d="M8 1.5c2.2 1.6 3.2 4.2 3 7.5l-1.5 2.5h-3L5 9c-.2-3.3.8-5.9 3-7.5z"/><circle cx="8" cy="6" r="1.2"/><path d="M5.2 9.5L3.5 12l2.5-.5M10.8 9.5l1.7 2.5-2.5-.5M7 12.5l1 2 1-2"/>',
};

function icon(name: string): string {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">${ICON[name]}</svg>`;
}

const TOOL_GROUPS: { name: string; icon: string; tools: ToolDef[] }[] = [
  {
    name: 'Observar', icon: 'eye', tools: [
      { id: 'inspect', label: 'Observar e selecionar', hint: 'Clique em uma pessoa, um povoado ou no terreno para ver suas informações. Arraste para mover o mapa.' },
      { id: 'selectPerson', label: 'Selecionar pessoas', hint: 'Somente pessoas e animais — nunca cidades ou países por engano. Clique para abrir a ficha; SHIFT + clique soma (ou tira) da seleção; arraste para selecionar uma área (de longe, os habitantes das cidades da área); duplo clique seleciona a família. A barra de seleção mostra quantos são e o que fazer com todos.' },
      { id: 'relocate', label: 'Mudar seleção para…', hint: 'Clique no mapa (ou use o botão direito com pessoas selecionadas): elas vão para a comunidade do ponto, ou fundam ali uma nova. Na População Viva caminham até lá — e atravessam a água de barco, se o seu povo souber construí-los.' },
      { id: 'selectCountry', label: 'Selecionar países', hint: 'Clique em qualquer ponto do território para ver o país: população, capital, estados, cidades e governante.' },
    ],
  },
  {
    name: 'Terreno e água', icon: 'mountain', tools: [
      { id: 'raise', label: 'Elevar terreno', hint: 'Ergue o relevo: cria colinas, montanhas e terra nova sobre o mar. Rios e clima local são recalculados.', radius: true, strength: 'Intensidade' },
      { id: 'lower', label: 'Rebaixar terreno', hint: 'Cava vales e bacias; abaixo do nível do mar, a água entra. Depressões em clima úmido viram lagos.', radius: true, strength: 'Intensidade' },
      { id: 'smooth', label: 'Suavizar relevo', hint: 'Aplaina o terreno sem mover a linha da costa.', radius: true, strength: 'Intensidade' },
      { id: 'spring', label: 'Criar nascente (rio)', hint: 'Faz brotar água: um rio novo correrá morro abaixo até o mar ou um lago.' },
      { id: 'continent', label: 'Criar continente', hint: 'Ergue do mar uma grande massa de terra de costa recortada, com colinas. O raio do pincel define o tamanho (até ~600 km).', radius: true, strength: 'Altitude' },
      { id: 'island', label: 'Criar ilha', hint: 'Ergue uma ilha no ponto clicado; o raio define o tamanho e a intensidade, a altitude.', radius: true, strength: 'Altitude' },
      { id: 'mountain', label: 'Criar montanhas', hint: 'Levanta uma cordilheira com cristas e vales; o clima, a neve e os rios se ajustam.', radius: true, strength: 'Altura' },
      { id: 'plain', label: 'Criar planície', hint: 'Aplaina a terra em uma planície baixa, boa para lavouras e cidades.', radius: true, strength: 'Intensidade' },
      { id: 'beach', label: 'Criar praia', hint: 'Transforma a beira da água em praia baixa de areia e águas rasas.', radius: true },
      { id: 'lake', label: 'Criar lago', hint: 'Cava uma bacia e faz brotar uma nascente que a enche: um lago com seus riachos.', radius: true, strength: 'Profundidade' },
      { id: 'peninsula', label: 'Criar península', hint: 'Clique no mar perto de uma costa: a terra se estende da costa mais próxima até o ponto clicado.', radius: true, strength: 'Altitude' },
    ],
  },
  {
    name: 'Natureza e recursos', icon: 'leaf', tools: [
      { id: 'forest', label: 'Plantar floresta', hint: 'Aumenta a cobertura de árvores (mais madeira, caça e frutos).', radius: true, strength: 'Intensidade' },
      { id: 'clear', label: 'Remover floresta', hint: 'Derruba a mata.', radius: true, strength: 'Intensidade' },
      { id: 'fertile', label: 'Fertilizar solo', hint: 'Enriquece o solo: lavouras futuras renderão mais.', radius: true, strength: 'Intensidade' },
      { id: 'barren', label: 'Empobrecer solo', hint: 'Esgota o solo.', radius: true, strength: 'Intensidade' },
      { id: 'deposit', label: 'Espalhar minerais', hint: 'Faz surgir pequenos depósitos minerais no solo, conforme o terreno (metais nas serras, carvão e argila nas planícies, sal nas regiões secas, ouro nos rios). Os povos que souberem explorá-los abrem minas.', radius: true, strength: 'Quantidade', extra: 'deposit' },
      { id: 'protect', label: 'Criar reserva natural', hint: 'Protege a área: nada de lavouras, cidades ou corte de árvores. A floresta se recupera mais depressa.', radius: true },
      { id: 'unprotect', label: 'Remover proteção', hint: 'Libera a área para uso humano.', radius: true },
      { id: 'animal', label: 'Criar animais', hint: 'Faz surgir animais da espécie escolhida. Animais domésticos passam a pertencer ao povoado mais próximo.', extra: 'animal' },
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
      { id: 'human', label: 'Criar humano', hint: 'Cada clique cria uma pessoa. SHIFT + clique cria 100 pessoas em volta do ponto, aos poucos, em cerca de um segundo e meio (o jogo continua respondendo). Perto de uma comunidade, as pessoas se juntam a ela; longe, fundam um acampamento de barracas que pode crescer até virar uma nação.' },
      { id: 'erasePerson', label: 'Borracha de pessoas', hint: 'Clique em uma pessoa (ou animal) para removê-la do mundo. A família e a comunidade sentem a perda.' },
      { id: 'eraseCity', label: 'Borracha de cidades', hint: 'Clique em uma cidade, vila ou acampamento para apagá-la por inteiro: pessoas, construções, bairros, rebanhos e território. O país perde a cidade na hora.' },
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
      { id: 'storm', label: 'Tempestade', hint: 'Ventos violentos derrubam construções leves e árvores — e a tempestade segue viagem com os ventos, com chuva e raios.', radius: true },
      { id: 'tornado', label: 'Tornado', hint: 'Um tornado toca o chão e corta o terreno em linha: derruba árvores, destrói casas, mata e deixa desabrigados. A intensidade escolhe a escala (F0 a F5).', strength: 'Intensidade' },
      { id: 'blizzard', label: 'Nevasca', hint: 'Uma nevasca que se desloca com os ventos: frio extremo, neve e perigo para quem está sem abrigo.', strength: 'Intensidade' },
      { id: 'lightning', label: 'Raio', hint: 'Um raio cai no ponto: incendeia a vegetação seca e pode atingir quem estiver ali.' },
      { id: 'epidemic', label: 'Epidemia', hint: 'Solta uma doença fictícia no povoado mais próximo; ela pode se espalhar aos vizinhos.', strength: 'Letalidade' },
    ],
  },
];

const T = (id: ToolId): ToolDef => {
  for (const g of TOOL_GROUPS) for (const t of g.tools) if (t.id === id) return t;
  throw new Error(`tool ${id}`);
};

/** The bottom dock: every category of power and information, as in a god game's toolbar. */
const DOCK: { name: string; icon: string; items: TrayItem[] }[] = [
  { name: 'Observar', icon: 'eye', items: [{ tool: T('inspect') }, { tool: T('selectPerson') }, { tool: T('selectCountry') }] },
  { name: 'Terreno', icon: 'mountain', items: [{ tool: T('raise') }, { tool: T('lower') }, { tool: T('smooth') }, { tool: T('continent') }, { tool: T('island') }, { tool: T('mountain') }, { tool: T('plain') }, { tool: T('beach') }, { tool: T('lake') }, { tool: T('peninsula') }, { layer: 'altitude' }] },
  { name: 'Água', icon: 'water', items: [{ tool: T('spring') }, { tool: T('lake') }, { tool: T('beach') }, { tool: T('flood') }, { tool: T('rains') }, { layer: 'precipitation' }] },
  { name: 'Vegetação', icon: 'tree', items: [{ tool: T('forest') }, { tool: T('clear') }, { tool: T('protect') }, { tool: T('unprotect') }, { tool: T('fertile') }, { tool: T('barren') }, { layer: 'biomes' }, { layer: 'fertility' }] },
  { name: 'Animais', icon: 'paw', items: [{ tool: T('animal') }, { win: 'favorites' }] },
  { name: 'Humanos', icon: 'people', items: [{ tool: T('human') }, { tool: T('selectPerson') }, { tool: T('erasePerson') }, { win: 'living' }, { win: 'rankings' }, { win: 'favorites' }, { layer: 'population' }] },
  { name: 'Civilizações', icon: 'temple', items: [{ tool: T('human') }, { tool: T('village') }, { tool: T('eraseCity') }, { win: 'countries' }, { win: 'rankings' }, { win: 'stats' }] },
  { name: 'Países', icon: 'flag', items: [{ tool: T('selectCountry') }, { win: 'countries' }, { layer: 'political' }, { win: 'relations' }, { win: 'orgs' }] },
  { name: 'Cidades', icon: 'city', items: [{ tool: T('eraseCity') }, { win: 'cities' }] },
  { name: 'Recursos', icon: 'gem', items: [{ tool: T('deposit') }, { layer: 'resources' }] },
  { name: 'Clima', icon: 'cloud', items: [{ win: 'meteo' }, { tool: T('storm') }, { tool: T('tornado') }, { tool: T('blizzard') }, { tool: T('lightning') }, { tool: T('warm') }, { tool: T('cool') }, { tool: T('wet') }, { tool: T('dry') }, { tool: T('drought') }, { tool: T('coldwave') }, { tool: T('heatwave') }, { layer: 'temperature' }] },
  { name: 'Economia', icon: 'coin', items: [{ win: 'economy' }, { win: 'currencies' }, { win: 'companies' }, { win: 'media' }, { win: 'energy' }, { win: 'orgs' }] },
  { name: 'Energia', icon: 'bolt', items: [{ win: 'energy' }] },
  { name: 'Política', icon: 'vote', items: [{ win: 'elections' }, { win: 'ideologies' }, { win: 'countries' }, { win: 'orgs' }] },
  { name: 'Guerras', icon: 'swords', items: [{ win: 'relations' }] },
  { name: 'Futebol', icon: 'ball', items: [{ win: 'football' }, { win: 'news' }] },
  { name: 'Cultura', icon: 'star', items: [{ win: 'media' }, { win: 'rankings' }] },
  { name: 'Espaço', icon: 'rocket', items: [{ win: 'space' }, { win: 'news' }] },
  { name: 'Eventos', icon: 'bolt', items: [{ win: 'news' }, { tool: T('quake') }, { tool: T('eruption') }, { tool: T('meteor') }, { tool: T('fire') }, { tool: T('storm') }, { tool: T('tornado') }, { tool: T('epidemic') }] },
  { name: 'Personalizar', icon: 'brush', items: [{ label: 'Renomear seleção' }, { label: 'Bandeira do país' }, { win: 'favorites' }] },
  { name: 'Regras', icon: 'rules', items: [{ win: 'rules' }, { win: 'settings' }, { win: 'time' }] },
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
  { id: 'political', label: 'Países e territórios' },
];
const FUTURE_LAYERS = ['Religiões'];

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
  private dockEl!: HTMLElement;
  private trayEl!: HTMLElement;
  private activeEl!: HTMLElement;
  private optsEl!: HTMLElement;
  private panelEl!: HTMLElement;
  private feedEl!: HTMLElement;
  private toastEl!: HTMLElement;
  /** Whether the trait editor of the person panel is open. */
  private editTraits = false;
  /** Shown while the world has no people: how to create the first humans. */
  private welcomeEl!: HTMLElement;
  /** Bar with the number of picked people and what can be done to all of them. */
  private selBarEl!: HTMLElement;
  private selBarKey = '';
  private layerMenu!: HTMLElement;
  private mainMenu!: HTMLElement;
  private minimap!: HTMLCanvasElement;
  private modalBack: HTMLElement | null = null;
  private modalKind: 'world' | 'window' | 'dialog' = 'world';
  private winId = '';
  private winState: WindowState = { sub: 0, filter: '' };
  /** What the player is choosing in the time window. */
  private timeChoice: TimeChoice = { year: 1, preset: -1, mode: 'calendar' };

  private panelTab = 0;
  private panelKey = '';
  private panelHtml = '';
  private worldTab = 0;
  private worldHtml = '';
  private feedVersion = -1;
  private timer = 0;
  private toastTimer = 0;
  private openCat = -1;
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
    game.onToolUsed = () => {
      this.syncTools();
      game.sound.click('tool');
    };
    this.timer = window.setInterval(() => this.refresh(), 250);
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
      h('div', { class: 'tb-group glass' }, h('span', { class: 'tb-title' }, 'WORLD SIMULATOR'), h('div', { class: 'tb-date', title: 'História e calendário: escolher o ano e a era', style: 'cursor:pointer', onclick: () => this.openWindow('time') }, this.dateEl, this.subEl)),
      h('div', { class: 'tb-group glass' }, speed, this.speedInfo, h('button', { class: 'tb-btn tb-step', title: 'Avançar um dia (em pausa)', onclick: () => { g.setSpeed(0); g.stepDays(1); } }, '+1 dia')),
      h(
        'div',
        { class: 'tb-group glass' },
        h('div', { class: 'stat' }, h('small', null, 'População'), this.statPop),
        h('div', { class: 'stat opt' }, h('small', null, 'Cidades'), this.statSet),
        h('div', { class: 'stat opt' }, h('small', null, 'Países'), this.statPol),
      ),
      h('div', { class: 'spacer' }),
      h(
        'div',
        { class: 'tb-group glass' },
        h('button', { class: 'tb-btn', onclick: () => this.openWindow('news') }, 'Notícias'),
        h('button', { class: 'tb-btn opt', onclick: () => this.openWindow('countries') }, 'Países'),
        h('button', { class: 'tb-btn', onclick: () => this.openWorld(0) }, 'Mundo'),
        h('button', { class: 'tb-btn', onclick: () => this.toggleMenu(this.layerMenu) }, 'Camadas'),
        h('button', { class: 'tb-btn', onclick: () => this.toggleMenu(this.mainMenu) }, 'Menu'),
      ),
    );

    // Bottom dock with its tray.
    this.dockEl = h('div', { class: 'dock glass' });
    DOCK.forEach((cat, ci) => {
      this.dockEl.appendChild(h('button', { class: 'dock-btn', 'data-cat': ci, title: cat.name, html: `${icon(cat.icon)}<span>${esc(cat.name)}</span>`, onclick: () => this.openCategory(ci) }));
    });
    // On narrow screens the dock scrolls sideways with the mouse wheel.
    this.dockEl.addEventListener('wheel', (e) => {
      if (this.dockEl.scrollWidth <= this.dockEl.clientWidth) return;
      this.dockEl.scrollLeft += e.deltaY + e.deltaX;
      e.preventDefault();
    }, { passive: false });
    this.trayEl = h('div', { class: 'tray glass hidden' });
    this.optsEl = h('div', { class: 'toolopts glass hidden' });
    // The active power is always visible, with a way out.
    this.activeEl = h('div', { class: 'active-tool glass hidden' });
    this.selBarEl = h('div', { class: 'sel-bar glass hidden' });

    // Info panel.
    this.panelEl = h('div', { class: 'panel glass hidden' });
    this.panelEl.addEventListener('click', (e) => this.onPanelClick(e));
    this.panelEl.addEventListener('change', (e) => this.onPanelChange(e));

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
      h('button', { class: 'opt', onclick: () => this.openWindow('rules') }, 'Regras do mundo'),
      h('button', { class: 'opt', onclick: () => this.openWindow('settings') }, 'Configurações da simulação'),
      h('button', { class: 'opt', onclick: () => this.openWindow('time') }, 'História e calendário'),
      h('button', { class: 'opt', onclick: () => this.openWorld(5) }, 'Ajuda e controles'),
      exitBtn,
    );

    const humanCat = DOCK.findIndex((c) => c.name === 'Humanos');
    this.welcomeEl = h(
      'div',
      { class: 'welcome glass hidden' },
      h('b', null, 'Um mundo vazio, à espera de vida'),
      h('p', null, 'Abra Humanos → Criar humano e clique em terra firme: cada clique cria uma pessoa. Segure SHIFT e arraste para criar várias. Pessoas próximas formam uma comunidade, que ergue barracas e cresce até virar aldeia, cidade e nação.'),
      h('button', {
        class: 'btn primary',
        onclick: () => {
          this.openCat = humanCat;
          g.setTool('human');
          this.lastUi = '';
          this.syncTools();
        },
      }, 'Criar humano'),
    );
    this.root.append(top, this.dockEl, this.trayEl, this.activeEl, this.selBarEl, this.optsEl, this.panelEl, this.feedEl, mm, this.toastEl, this.welcomeEl, this.layerMenu, this.mainMenu);
    g.onPicked = () => this.renderSelBar();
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
      m.appendChild(h('button', { class: 'opt' + (g.layer === l.id ? ' active' : ''), onclick: () => { g.layer = l.id; this.buildLayerMenu(); this.lastUi = ''; this.syncTools(); } }, l.label));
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
      m.appendChild(h('p', { class: 'note', style: 'padding:0 6px' }, 'Cores fortes: depósitos já descobertos; listrados: minas em operação.'));
    }
    m.appendChild(h('hr'));
    const chk = (label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement => {
      const input = h('input', { type: 'checkbox' });
      input.checked = get();
      input.addEventListener('change', () => {
        set(input.checked);
        g.saveDisplay();
      });
      return h('label', { class: 'chk' }, input, label);
    };
    m.append(
      chk('Fronteiras', () => g.showBorders, (v) => (g.showBorders = v)),
      chk('Setas de guerra', () => g.showWarArrows, (v) => (g.showWarArrows = v)),
      chk('Coroas e espadas', () => g.showCrowns, (v) => {
        g.showCrowns = v;
        g.showWarSwords = v;
      }),
      chk('Nomes', () => g.showLabels, (v) => (g.showLabels = v)),
      chk('Nuvens', () => g.showClouds, (v) => (g.showClouds = v)),
      chk('Tempo: chuva, raios e tornados', () => g.showWeather, (v) => (g.showWeather = v)),
      chk('Zonas de radiação', () => g.showRadiation, (v) => (g.showRadiation = v)),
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

  // ───────────────────────────── dock and tools ─────────────────────────────

  private openCategory(ci: number): void {
    const g = this.game;
    this.openCat = this.openCat === ci ? -1 : ci;
    // Choosing another part of the bar ends the power in use: only one mode is ever active.
    const holds = DOCK[ci].items.some((it) => it.tool && it.tool.id === g.tool);
    if (!holds) g.setTool('inspect');
    this.lastUi = '';
    this.syncTools();
  }

  /** Leaves any power and returns to observing (windows and layers do not paint the map). */
  private endTool(): void {
    if (this.game.tool !== 'inspect') {
      this.game.setTool('inspect');
      this.lastUi = '';
      this.syncTools();
    }
  }

  private renderTray(): void {
    const t = this.trayEl;
    t.textContent = '';
    if (this.openCat < 0) {
      t.classList.add('hidden');
      return;
    }
    const cat = DOCK[this.openCat];
    t.classList.remove('hidden');
    t.appendChild(h('div', { class: 'tray-title' }, cat.name));
    const g = this.game;
    for (const item of cat.items) {
      if (item.tool) {
        const def = item.tool;
        t.appendChild(h('button', { class: 'tray-btn' + (g.tool === def.id ? ' active' : ''), title: def.hint, onclick: () => { g.setTool(def.id); this.lastUi = ''; this.syncTools(); } }, def.label));
      } else if (item.win) {
        const w = item.win === 'stats' ? { label: 'Estatísticas mundiais' } : WINDOWS.find((x) => x.id === item.win);
        t.appendChild(h('button', { class: 'tray-btn win', onclick: () => { this.endTool(); if (item.win === 'stats') this.openWorld(0); else this.openWindow(item.win as string); } }, `▤ ${w?.label ?? ''}`));
      } else if (item.layer) {
        const l = LAYERS.find((x) => x.id === item.layer);
        t.appendChild(h('button', { class: 'tray-btn layer' + (g.layer === item.layer ? ' active' : ''), onclick: () => { g.layer = g.layer === item.layer ? 'natural' : (item.layer as LayerId); g.setTool('inspect'); this.buildLayerMenu(); this.lastUi = ''; this.syncTools(); } }, `◫ ${l?.label ?? ''}`));
      } else if (item.label === 'Renomear seleção') {
        t.appendChild(h('button', { class: 'tray-btn', onclick: () => this.renameSelection() }, 'Renomear seleção'));
      } else if (item.label === 'Bandeira do país') {
        t.appendChild(h('button', { class: 'tray-btn', onclick: () => this.flagOfSelection() }, 'Bandeira do país selecionado'));
      }
    }
    if (this.openCat === 15) t.appendChild(h('p', { class: 'note tray-note' }, 'Selecione uma pessoa, animal, cidade, estado, país ou empresa no mapa ou nas listas: os botões de personalização aparecem no painel dela.'));
  }

  private findTool(id: ToolId): { def: ToolDef; group: number } | null {
    for (let gi = 0; gi < TOOL_GROUPS.length; gi++) for (const t of TOOL_GROUPS[gi].tools) if (t.id === id) return { def: t, group: gi };
    return null;
  }

  private syncTools(): void {
    const g = this.game;
    const key = `${g.tool}|${this.openCat}|${g.layer}`;
    let toolCat = -1;
    for (let ci = 0; ci < DOCK.length && toolCat < 0; ci++) if (g.tool !== 'inspect' && DOCK[ci].items.some((it) => it.tool && it.tool.id === g.tool)) toolCat = ci;
    for (const el of Array.from(this.dockEl.querySelectorAll<HTMLElement>('.dock-btn'))) {
      const ci = Number(el.dataset.cat);
      el.classList.toggle('active', ci === this.openCat || ci === toolCat || (ci === 0 && g.tool === 'inspect' && this.openCat < 0));
      el.classList.toggle('in-use', ci === toolCat);
    }
    if (key === this.lastUi) return;
    this.lastUi = key;
    this.renderTray();
    const cur = this.findTool(g.tool);
    this.activeEl.textContent = '';
    if (cur && g.tool !== 'inspect') {
      this.activeEl.classList.remove('hidden');
      this.activeEl.append(h('span', null, 'Ferramenta ativa: '), h('b', null, cur.def.label), h('button', { class: 'x', title: 'Voltar a observar (Esc ou clique direito)', onclick: () => this.endTool() }, '×'));
    } else this.activeEl.classList.add('hidden');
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
      sel.appendChild(h('option', { value: -1 }, 'Conforme o terreno'));
      for (const d of DEPOSITS) sel.appendChild(h('option', { value: d.id }, d.id === 0 ? 'Remover minerais' : d.name));
      sel.value = String(g.depositType);
      sel.addEventListener('change', () => (g.depositType = Number(sel.value)));
      o.appendChild(h('div', { class: 'field' }, h('label', null, 'Mineral'), sel));
    } else if (t.extra === 'village') {
      o.appendChild(slider('Habitantes', 50, 3000, 50, g.villagePop, (v) => num(v), (v) => (g.villagePop = v)));
    } else if (t.extra === 'band') {
      o.appendChild(slider('Pessoas', 12, 60, 1, g.bandSize, (v) => num(v), (v) => (g.bandSize = v)));
    } else if (t.extra === 'animal') {
      const sel = h('select');
      for (const sp of SPECIES) sel.appendChild(h('option', { value: sp.id }, `${sp.name}${sp.domestic ? ' (doméstico)' : sp.predator ? ' (predador)' : ''}`));
      sel.value = String(g.animalSpecies);
      sel.addEventListener('change', () => (g.animalSpecies = Number(sel.value)));
      o.appendChild(h('div', { class: 'field' }, h('label', null, 'Espécie'), sel));
      o.appendChild(slider('Quantidade', 1, 20, 1, g.animalCount, (v) => num(v), (v) => (g.animalCount = v)));
    }
    o.appendChild(h('p', { style: 'margin:10px 0 0' }, t.radius ? 'Clique ou arraste sobre o mapa.' : 'Clique no mapa para aplicar.', ' ', h('span', { class: 'note' }, 'Esc volta a observar.')));
  }

  // ───────────────────────────── panels ─────────────────────────────

  private onSelection(sel: Selection | null): void {
    const key = sel ? `${sel.kind}:${sel.id}` : '';
    if (key !== this.panelKey) {
      this.panelTab = 0;
      this.editTraits = false;
    }
    this.panelKey = key;
    this.panelHtml = '';
    this.renderPanel();
  }

  private view(): PanelView | null {
    const sel = this.game.selection;
    const sim = this.game.sim;
    if (!sel) return null;
    if (sel.kind === 'person') {
      const v = personPanel(sim, sel.id, this.panelTab);
      if (v && this.panelTab === 0 && sim.people.slotOf(sel.id) >= 0) v.html = personGodHtml(sim, sel.id, this.editTraits) + personLivingHtml(sim, sel.id, this.game.dayFraction) + personModernHtml(sim, sel.id) + v.html;
      return v;
    }
    if (sel.kind === 'settlement') {
      const s = sim.settlements[sel.id];
      if (!s || !s.alive) return null;
      const modern = sim.polities[s.polity]?.stage >= 3;
      if (modern && this.panelTab === 5) {
        const base = settlementPanel(sim, sel.id, 0);
        if (!base) return null;
        return { ...base, tabs: [...base.tabs, 'Cidade'], html: cityEconomyHtml(sim, s) };
      }
      const v = settlementPanel(sim, sel.id, this.panelTab);
      if (!v) return null;
      if (modern) v.tabs = [...v.tabs, 'Cidade'];
      if (this.panelTab === 0) v.html += townLivingHtml(sim, sel.id, this.game.dayFraction) + `<div class="actions"><button class="btn small" data-act="rename-city">Renomear cidade</button><button class="btn small" data-act="pick-town">Selecionar habitantes</button></div>`;
      return v;
    }
    if (sel.kind === 'polity') {
      const v = countryPanel(sim, sel.id, this.panelTab);
      if (v && this.panelTab === 0) v.html += `<div class="actions"><button class="btn small" data-act="pick-nation">Selecionar cidadãos</button></div>`;
      return v;
    }
    if (sel.kind === 'company') return companyPanel(sim, sel.id);
    if (sel.kind === 'club') return clubPanel(sim, sel.id);
    if (sel.kind === 'animal') return animalPanel(sim, sel.id);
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
    // Do not rebuild while the player is using a control inside the panel.
    const active = document.activeElement;
    if (active && el.contains(active) && (active.tagName === 'SELECT' || active.tagName === 'INPUT')) return;
    this.panelHtml = html;
    const body = el.querySelector('.panel-body');
    const scroll = body ? body.scrollTop : 0;
    el.innerHTML = html;
    const nb = el.querySelector('.panel-body');
    if (nb) nb.scrollTop = scroll;
  }

  private onPanelClick(e: Event): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-person],[data-settlement],[data-polity],[data-company],[data-animal],[data-tab],[data-act],[data-goto],[data-open-window]');
    if (!target || target.tagName === 'SELECT') return;
    this.follow(target);
  }

  private onPanelChange(e: Event): void {
    const t = e.target as HTMLSelectElement;
    if (t.dataset.act === 'gov') {
      const p = this.selectedPolity();
      if (p) {
        changeGovernment(this.game.sim, p, Number(t.value), 'intervenção divina');
        this.toast('A forma de governo mudou.');
        this.panelHtml = '';
      }
    }
  }

  private selectedPolity(): Polity | null {
    const sel = this.game.selection;
    if (!sel) return null;
    const sim = this.game.sim;
    if (sel.kind === 'polity') return sim.polities[sel.id] ?? null;
    if (sel.kind === 'settlement') return sim.polities[sim.settlements[sel.id]?.polity ?? -1] ?? null;
    return null;
  }

  /** God actions and personalisation from the panels. */
  private async act(name: string, target: HTMLElement): Promise<void> {
    const g = this.game;
    const sim = g.sim;
    const sel = g.selection;
    const p = this.selectedPolity();
    switch (name) {
      case 'pick-family':
        if (sel?.kind === 'person') this.toast(`Família selecionada: ${g.pickFamily(sel.id)} pessoas.`);
        break;
      case 'pick-town':
        if (sel?.kind === 'settlement') this.toast(`${g.pickTown(sel.id)} habitantes selecionados.`);
        break;
      case 'pick-nation':
        if (sel?.kind === 'polity') this.toast(`${g.pickNation(sel.id)} cidadãos selecionados.`);
        break;
      case 'rename-person':
        if (sel?.kind === 'person') {
          const v = await this.askText('Novo nome da pessoa', sim.nameOfUid(sel.id));
          if (v) sim.customNames.set(sel.id, v);
        }
        break;
      case 'edit-traits':
        this.editTraits = !this.editTraits;
        break;
      case 'trait':
        if (sel?.kind === 'person') {
          const i = sim.people.slotOf(sel.id);
          const t = Number(target.dataset.id);
          if (i >= 0 && TRAITS[t]) {
            const on = !hasTrait(sim.people, i, t);
            setTrait(sim, i, t, on);
            this.toast(`${sim.personName(i)} ${on ? 'agora é' : 'deixou de ser'} ${TRAITS[t].name.toLowerCase()}.`);
          }
        }
        break;
      case 'make-ruler':
        if (sel?.kind === 'person') {
          const i = sim.people.slotOf(sel.id);
          const box = this.panelEl.querySelector<HTMLSelectElement>('select[data-act="ruler-target"]');
          if (i >= 0 && box) this.toast(makeRuler(sim, i, Number(box.value)));
        }
        break;
      case 'remove-ruler':
        if (sel?.kind === 'person') this.toast(removeFromOffice(sim, sel.id) || 'Nenhum cargo para remover.');
        break;
      case 'fav-person':
        if (sel?.kind === 'person') {
          const i = sim.people.slotOf(sel.id);
          if (i >= 0) sim.people.flags[i] ^= PFlag.FAVORITE;
          if (i >= 0 && sim.people.flags[i] & PFlag.FAVORITE) sim.people.flags[i] |= PFlag.NOTABLE;
        }
        break;
      case 'fav-animal':
        if (sel?.kind === 'animal') {
          const i = sim.animals.slotOf(sel.id);
          if (i >= 0) sim.animals.flags[i] ^= 1;
        }
        break;
      case 'rename-animal':
        if (sel?.kind === 'animal') {
          const v = await this.askText('Nome do animal', sim.animals.names.get(sel.id) ?? '');
          const i = sim.animals.slotOf(sel.id);
          if (v && i >= 0) {
            sim.animals.names.set(sel.id, v);
            sim.animals.flags[i] |= 2;
          }
        }
        break;
      case 'rename-city':
        if (sel?.kind === 'settlement') {
          const s = sim.settlements[sel.id];
          const v = s ? await this.askText('Novo nome da cidade', s.name) : null;
          if (s && v) {
            s.name = v;
            sim.placeNames[s.placeId] = v;
          }
        }
        break;
      case 'rename-polity':
        if (p) {
          const v = await this.askText('Novo nome do país (ou nome completo, como “Reino Unido de …”)', p.customTitle || p.name);
          if (v) {
            if (/^(Reino|República|Império|Federação|Estados|Principado|Sultanato|Emirado|Confederação|União|Comunidade)\b/i.test(v)) p.customTitle = v;
            else {
              p.name = v;
              p.customTitle = '';
            }
            sim.paletteVersion++;
          }
        }
        break;
      case 'rename-province': {
        const pr = sim.provinces[Number(target.dataset.id)];
        const v = pr ? await this.askText('Novo nome do estado/província', pr.name) : null;
        if (pr && v) pr.name = v;
        break;
      }
      case 'rename-company': {
        const c = sim.companies[Number(target.dataset.id)];
        const v = c ? await this.askText('Novo nome da empresa', c.name) : null;
        if (c && v) {
          c.name = v;
          c.renamed = true;
        }
        break;
      }
      case 'flag':
        if (p) this.flagEditor(p);
        break;
      case 'color':
        if (p) {
          const v = await this.askText('Cor no mapa (hexadecimal, ex.: #c0392b)', `#${p.color.map((c) => c.toString(16).padStart(2, '0')).join('')}`);
          const m = v ? /^#?([0-9a-f]{6})$/i.exec(v.trim()) : null;
          if (m) {
            const n = parseInt(m[1], 16);
            p.color = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
            sim.paletteVersion++;
          }
        }
        break;
      case 'election':
        if (p) {
          if (p.gov !== Gov.CONST_MONARCHY && p.gov !== Gov.PRES_REPUBLIC && p.gov !== Gov.PARL_REPUBLIC) changeGovernment(sim, p, Gov.PRES_REPUBLIC, 'intervenção divina');
          holdElection(sim, p, true);
          this.toast('Eleições realizadas — veja o resultado nas notícias.');
        }
        break;
      case 'war':
      case 'ally':
      case 'peace': {
        if (!p) break;
        const sel2 = this.panelEl.querySelector<HTMLSelectElement>('select[data-act="war-target"]');
        const other = sel2 ? sim.polities[Number(sel2.value)] : null;
        if (name === 'peace') {
          endWarsOf(sim, p.id);
          this.toast('A paz foi imposta.');
        } else if (other) {
          if (name === 'war') {
            const w = declareWar(sim, p, other, 'vontade divina');
            this.toast(w ? `Guerra declarada contra ${other.name}.` : 'Os dois países já estão em guerra.');
          } else {
            const r = getRelation(sim, p.id, other.id);
            if (!r.war) {
              r.alliance = true;
              r.trade = true;
              r.opinion = Math.max(r.opinion, 70);
              this.toast(`${p.name} e ${other.name} agora são aliados.`);
            }
          }
        }
        break;
      }
      default:
        break;
    }
    this.panelHtml = '';
    this.renderPanel();
  }

  /** Resolves a cross-reference link from any panel or window. */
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
      if (sel) g.goTo(sel.x, sel.y, Math.max(g.camera.zoom, sel.kind === 'person' || sel.kind === 'animal' ? 120 : sel.kind === 'settlement' ? 26 : sel.kind === 'polity' ? 6 : 14));
      return;
    }
    if (d.openWindow !== undefined) {
      this.windowNav(target);
      return;
    }
    if (d.act) {
      void this.act(d.act, target);
      return;
    }
    if (d.person) {
      const uid = Number(d.person);
      const slot = g.sim.people.slotOf(uid);
      const s = slot >= 0 ? g.sim.settlements[g.sim.people.settlement[slot]] : null;
      g.select({ kind: 'person', id: uid, x: s ? s.x : 0, y: s ? s.y : 0 });
      // "Localizar": close the window and fly to the person's town, where they are highlighted.
      if (d.locate !== undefined && s) {
        this.closeModal();
        g.goTo(s.x, s.y, Math.max(g.camera.zoom, 90));
      }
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
      if (cap && this.modalBack) g.goTo(cap.x, cap.y, Math.max(g.camera.zoom, 4));
    } else if (d.company) {
      const c = g.sim.companies[Number(d.company)];
      const hq = c ? g.sim.settlements[c.hq] : null;
      if (c) g.select({ kind: 'company', id: c.id, x: hq ? hq.x : 0, y: hq ? hq.y : 0 });
    } else if (d.animal) {
      const a = g.sim.animals;
      const i = a.slotOf(Number(d.animal));
      g.select({ kind: 'animal', id: Number(d.animal), x: i >= 0 ? a.x[i] : 0, y: i >= 0 ? a.y[i] : 0 });
      if (i >= 0) g.goTo(a.x[i], a.y[i], Math.max(g.camera.zoom, 160));
    } else if (d.goto) {
      const [x, y] = d.goto.split(',').map(Number);
      g.goTo(x, y, Math.max(g.camera.zoom, 12));
    }
    if (this.modalBack && this.modalKind !== 'dialog' && (d.person || d.settlement || d.polity || d.goto || d.company || d.animal)) this.closeModal();
  }

  private renameSelection(): void {
    const sel = this.game.selection;
    if (!sel) {
      this.toast('Selecione primeiro uma pessoa, animal, cidade, país ou empresa.');
      return;
    }
    const map: Record<string, string> = { person: 'rename-person', animal: 'rename-animal', settlement: 'rename-city', polity: 'rename-polity' };
    const act = map[sel.kind];
    if (act) void this.act(act, this.panelEl);
    else if (sel.kind === 'company') {
      const el = h('span', { 'data-id': sel.id });
      void this.act('rename-company', el);
    }
  }

  private flagOfSelection(): void {
    const p = this.selectedPolity();
    if (p && p.stage >= 1) this.flagEditor(p);
    else this.toast('Selecione um país (ou uma de suas cidades) para editar a bandeira.');
  }

  // ───────────────────────────── dialogs ─────────────────────────────

  private askText(title: string, initial: string): Promise<string | null> {
    return new Promise((resolve) => {
      this.closeModal();
      const input = h('input', { type: 'text', value: initial, maxlength: 60 });
      const done = (v: string | null): void => {
        this.closeModal();
        resolve(v && v.trim() ? v.trim() : null);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') done(input.value);
        if (e.key === 'Escape') done(null);
        e.stopPropagation();
      });
      const box = h(
        'div',
        { class: 'modal dialog' },
        h('h3', null, title),
        input,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => done(input.value) }, 'Confirmar'), h('button', { class: 'btn', onclick: () => done(null) }, 'Cancelar')),
      );
      this.modalKind = 'dialog';
      this.modalBack = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === this.modalBack) done(null); } }, box);
      this.root.appendChild(this.modalBack);
      setTimeout(() => {
        input.focus();
        input.select();
      }, 20);
    });
  }

  private flagEditor(p: Polity): void {
    this.closeModal();
    const f = p.flag;
    const preview = h('div', { class: 'flag-preview', html: flagSvg(f, 180, 120) });
    const redraw = (): void => {
      preview.innerHTML = flagSvg(f, 180, 120);
      this.game.sim.paletteVersion++;
    };
    const hex = (c: number[]): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const parse = (v: string): [number, number, number] => {
      const n = parseInt(v.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const pattern = h('select');
    FLAG_PATTERNS.forEach((n, k) => pattern.appendChild(h('option', { value: k }, n)));
    pattern.value = String(f.pattern);
    pattern.addEventListener('change', () => { f.pattern = Number(pattern.value); redraw(); });
    const emblem = h('select');
    FLAG_EMBLEMS.forEach((n, k) => emblem.appendChild(h('option', { value: k }, n)));
    emblem.value = String(f.emblem);
    emblem.addEventListener('change', () => { f.emblem = Number(emblem.value); redraw(); });
    const colors = h('div', { class: 'colors' });
    for (let k = 0; k < 3; k++) {
      const c = h('input', { type: 'color', value: hex(f.colors[k] ?? [255, 255, 255]) });
      c.addEventListener('input', () => { f.colors[k] = parse(c.value); redraw(); });
      colors.appendChild(c);
    }
    const ec = h('input', { type: 'color', value: hex(f.emblemColor) });
    ec.addEventListener('input', () => { f.emblemColor = parse(ec.value); redraw(); });
    const box = h(
      'div',
      { class: 'modal dialog' },
      h('h3', null, `Bandeira — ${p.name}`),
      preview,
      h('div', { class: 'field' }, h('label', null, 'Desenho'), pattern),
      h('div', { class: 'field' }, h('label', null, 'Cores'), colors),
      h('div', { class: 'field' }, h('label', null, 'Emblema'), emblem),
      h('div', { class: 'field' }, h('label', null, 'Cor do emblema'), ec),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => this.closeModal() }, 'Pronto')),
    );
    this.modalKind = 'dialog';
    this.modalBack = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === this.modalBack) this.closeModal(); } }, box);
    this.root.appendChild(this.modalBack);
  }

  // ───────────────────────────── windows ─────────────────────────────

  private openWindow(id: string): void {
    this.layerMenu.classList.add('hidden');
    this.mainMenu.classList.add('hidden');
    this.closeModal();
    const def = WINDOWS.find((w) => w.id === id);
    if (!def) return;
    this.winId = id;
    this.winState = { sub: 0, filter: '' };
    if (id === 'time') this.timeChoice = { year: shownYear(this.game.sim.day), preset: -1, mode: 'calendar' };
    const body = h('div', { class: 'panel-body' });
    const tabs = h('div', { class: 'tabs' });
    const modal = h(
      'div',
      { class: 'modal wide' },
      h('div', { class: 'panel-head' }, h('div', { class: 'grow' }, h('h3', null, def.label), h('small', null, def.subtitle)), h('button', { class: 'x', onclick: () => this.closeModal() }, '×')),
      tabs,
      body,
    );
    body.addEventListener('click', (e) => {
      const tb = (e.target as HTMLElement).closest<HTMLElement>('[data-time-preset],[data-time-apply],[data-time-mode]');
      if (tb) {
        this.onTimeAction(tb, body);
        return;
      }
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-person],[data-settlement],[data-polity],[data-company],[data-animal],[data-goto],[data-preset],[data-win-filter],[data-win-sub],[data-win-period],[data-open-window]');
      if (!target) return;
      if (target.dataset.openWindow !== undefined || target.dataset.winFilter !== undefined || target.dataset.winSub !== undefined || target.dataset.winPeriod !== undefined) {
        this.windowNav(target);
        return;
      }
      if (target.dataset.preset !== undefined) {
        const preset = RULE_PRESETS[Number(target.dataset.preset)];
        Object.assign(this.game.sim.config.rules, preset.rules);
        this.worldHtml = '';
        this.toast(`Regras: ${preset.name}.`);
        this.refreshWindow(true);
        return;
      }
      this.follow(target);
    });
    const onConv = (e: Event): void => {
      const t = e.target as HTMLInputElement;
      const k = t.dataset.conv;
      if (!k) return;
      const conv = this.winState.conv ?? { amount: 100, from: '', to: '' };
      if (k === 'amount') conv.amount = Math.max(0, Number(t.value) || 0);
      else if (k === 'from') conv.from = t.value;
      else if (k === 'to') conv.to = t.value;
      this.winState.conv = conv;
      const out = body.querySelector<HTMLElement>('[data-conv-out]');
      if (out) out.textContent = convertText(this.game.sim, conv);
    };
    const onSetting = (e: Event): void => {
      const t = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (!t.dataset || t.dataset.setting === undefined) return;
      const label = applySetting(this.game, t);
      const val = body.querySelector<HTMLElement>(`[data-setting-val="${t.dataset.setting}"]`);
      if (val && label !== null) val.textContent = label;
      // The naming mode shows or hides the lists.
      if (t.dataset.setting === 'names.mode' && e.type === 'change') {
        this.worldHtml = '';
        this.refreshWindow(true);
      }
    };
    body.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset && t.dataset.timeYear !== undefined) {
        this.timeChoice.year = Math.round(Number(t.value) || 0);
        this.timeChoice.preset = -1;
        // Updated in place: redrawing the window here (the field loses focus when “Aplicar” is
        // pressed) would replace the button under the pointer and swallow that click.
        for (const b of Array.from(body.querySelectorAll<HTMLElement>('[data-time-preset]'))) b.classList.remove('primary');
        const apply = body.querySelector<HTMLElement>('[data-time-apply]');
        if (apply) apply.textContent = `Aplicar — ano ${yearText(this.timeChoice.year)}`;
      }
    });
    body.addEventListener('change', onConv);
    body.addEventListener('change', onSetting);
    body.addEventListener('input', (e) => {
      onConv(e);
      onSetting(e);
      const t = e.target as HTMLInputElement;
      const key = t.dataset.rule as keyof WorldRules | undefined;
      if (!key) return;
      const rules = this.game.sim.config.rules as unknown as Record<string, number | boolean>;
      const d = RULE_DEFS.find((r) => r.key === key);
      if (!d) return;
      rules[key] = d.kind === 'bool' ? t.checked : Number(t.value);
      const val = body.querySelector<HTMLElement>(`[data-val="${key}"]`);
      if (val && d.format) val.textContent = d.format(Number(t.value));
    });
    this.modalKind = 'window';
    this.modalBack = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === this.modalBack) this.closeModal(); } }, modal);
    this.root.appendChild(this.modalBack);
    this.worldHtml = '';
    this.refreshWindow(true);
  }

  private refreshWindow(force = false): void {
    if (!this.modalBack || this.modalKind !== 'window') return;
    const body = this.modalBack.querySelector<HTMLElement>('.panel-body');
    const tabsEl = this.modalBack.querySelector<HTMLElement>('.tabs');
    if (!body || !tabsEl) return;
    // Controls of the rules, settings and time windows are live: rebuild only on demand.
    if ((this.winId === 'rules' || this.winId === 'settings' || this.winId === 'time') && !force) return;
    // Never rebuild under the player's fingers (the currency converter's fields).
    const active = document.activeElement;
    if (!force && active && body.contains(active) && (active.tagName === 'SELECT' || active.tagName === 'INPUT')) return;
    if (this.winId === 'selection') this.winState.picked = Array.from(this.game.picked);
    const { tabs, html } =
      this.winId === 'settings' ? { tabs: [], html: settingsHtml(this.game) }
      : this.winId === 'living' ? livingWindowHtml(this.game.sim, this.winState.sub, this.game.dayFraction)
      : this.winId === 'meteo' ? meteoWindowHtml(this.game.sim, this.winState.sub, this.game.dayFraction)
      : this.winId === 'energy' ? energyWindowHtml(this.game.sim, this.winState.sub, this.winState.filter)
      : this.winId === 'media' ? mediaWindowHtml(this.game.sim, this.winState.sub)
      : this.winId === 'space' ? spaceWindowHtml(this.game.sim, this.winState.sub)
      : this.winId === 'time' ? { tabs: [], html: timeWindowHtml(this.game.sim, this.timeChoice) }
      : windowHtml(this.game.sim, this.winId, this.winState);
    let full = html;
    if (this.winId === 'rules') full = `<div class="chips">${RULE_PRESETS.map((pr, k) => `<button class="btn small" data-preset="${k}" title="${esc(pr.hint)}">${esc(pr.name)}</button>`).join('')}</div>` + html;
    const tabKey = tabs.join('|') + this.winState.sub;
    if (tabsEl.dataset.key !== tabKey) {
      tabsEl.dataset.key = tabKey;
      tabsEl.textContent = '';
      tabs.forEach((t, i) => tabsEl.appendChild(h('button', { class: i === this.winState.sub ? 'active' : '', onclick: () => { this.winState.sub = i; this.worldHtml = ''; this.refreshWindow(true); body.scrollTop = 0; } }, t)));
      tabsEl.classList.toggle('hidden', tabs.length === 0);
    }
    if (full === this.worldHtml && !force) return;
    this.worldHtml = full;
    const scroll = body.scrollTop;
    body.innerHTML = full;
    body.scrollTop = scroll;
  }

  /** The time window: presets, mode and the button that applies them. */
  private onTimeAction(el: HTMLElement, body: HTMLElement): void {
    const c = this.timeChoice;
    if (el.dataset.timePreset !== undefined) {
      c.preset = Number(el.dataset.timePreset);
      c.year = TIME_PRESETS[c.preset].year;
      if (c.mode === 'calendar') c.mode = 'transition';
    } else if (el.dataset.timeMode !== undefined) {
      c.mode = el.dataset.timeMode as TimeChoice['mode'];
    } else if (el.dataset.timeApply !== undefined) {
      const input = body.querySelector<HTMLInputElement>('[data-time-year]');
      if (input) c.year = Math.round(Number(input.value) || c.year);
      const preset = c.preset >= 0 ? TIME_PRESETS[c.preset] : null;
      const mode = preset ? c.mode : 'calendar';
      const msg = applyTime(this.game.sim, mode, c.year, preset ? preset.era : 0, preset?.extra);
      this.game.minimapDirty = true;
      this.toast(msg);
    }
    this.worldHtml = '';
    this.refreshWindow(true);
  }

  /** Navigation inside a window (and between windows): filters, tabs, chart periods. */
  private windowNav(target: HTMLElement): void {
    const d = target.dataset;
    if (d.openWindow !== undefined && (this.modalKind !== 'window' || this.winId !== d.openWindow)) this.openWindow(d.openWindow);
    if (d.winFilter !== undefined) this.winState.filter = d.winFilter;
    if (d.winSub !== undefined) this.winState.sub = Number(d.winSub);
    if (d.winPeriod !== undefined) this.winState.period = d.winPeriod;
    this.worldHtml = '';
    this.refreshWindow(true);
    const body = this.modalBack?.querySelector<HTMLElement>('.panel-body');
    if (body && (d.winFilter !== undefined || d.winSub !== undefined)) body.scrollTop = 0;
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
    this.modalKind = 'world';
    this.modalBack = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === this.modalBack) this.closeModal(); } }, modal);
    this.root.appendChild(this.modalBack);
    this.worldHtml = '';
    this.refreshWorld();
  }

  private refreshWorld(): void {
    if (!this.modalBack || this.modalKind !== 'world') return;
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

  // ───────────────────────────── many people at once ─────────────────────────────

  /** The bar of the picked people: how many, and what can be done to all of them at once. */
  private renderSelBar(): void {
    const g = this.game;
    const n = g.picked.size;
    const key = `${n}:${g.tool}`;
    if (key === this.selBarKey) return;
    this.selBarKey = key;
    const bar = this.selBarEl;
    bar.classList.toggle('hidden', n === 0);
    if (n === 0) return;
    bar.textContent = '';
    const traitSel = h('select', { title: 'Traço a aplicar a todos' });
    for (const d of TRAITS) traitSel.appendChild(h('option', { value: d.id }, `${d.body ? 'Corpo' : 'Mente'}: ${d.name}`));
    const apply = (on: boolean): void => {
      const t = Number(traitSel.value);
      const slots = g.pickedSlots();
      for (const i of slots) setTrait(g.sim, i, t, on);
      this.toast(`${TRAITS[t].name}: ${on ? 'adicionado a' : 'removido de'} ${slots.length} ${slots.length === 1 ? 'pessoa' : 'pessoas'}.`);
      this.panelHtml = '';
    };
    const erase = h('button', { class: 'btn small danger' }, 'Apagar');
    confirmClick(erase, `Apagar ${n}?`, () => {
      const slots = g.pickedSlots();
      for (const i of slots) erasePerson(g.sim, g.sim.people.uid[i]);
      g.clearPicked();
      this.toast(`${slots.length} ${slots.length === 1 ? 'pessoa apagada' : 'pessoas apagadas'}.`);
    });
    bar.append(
      h('b', null, `${n.toLocaleString('pt-BR')} ${n === 1 ? 'humano selecionado' : 'humanos selecionados'}`),
      h('span', { class: 'note', title: 'Clique com o botão direito em terra firme para mandá-los até lá' }, 'botão direito no mapa: mover'),
      h('button', { class: 'btn small', onclick: () => this.openWindow('selection') }, 'Lista'),
      traitSel,
      h('button', { class: 'btn small', title: 'Adicionar o traço a todos', onclick: () => apply(true) }, '+ Traço'),
      h('button', { class: 'btn small', title: 'Remover o traço de todos', onclick: () => apply(false) }, '− Traço'),
      h('button', {
        class: 'btn small',
        onclick: () => {
          for (const i of g.pickedSlots()) g.sim.people.flags[i] |= PFlag.FAVORITE | PFlag.NOTABLE;
          this.toast('Todos foram para os favoritos.');
        },
      }, '★ Favoritar'),
      h('button', {
        class: 'btn small' + (g.tool === 'relocate' ? ' active' : ''),
        title: 'Clique depois no mapa: os selecionados se mudam para lá (ou fundam uma colônia)',
        onclick: () => {
          g.setTool('relocate');
          this.lastUi = '';
          this.syncTools();
          this.selBarKey = '';
          this.renderSelBar();
          this.toast('Clique no mapa onde os selecionados devem morar.');
        },
      }, 'Mudar para…'),
      erase,
      h('button', { class: 'x', title: 'Limpar a seleção', onclick: () => g.clearPicked() }, '×'),
    );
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
    this.statSet.textContent = `${num(w.settlements)}${w.camps > 0 ? ` + ${num(w.camps)} bandos` : ''}`;
    this.statPol.textContent = num(sim.polities.filter((p) => isNation(sim, p)).length);
    this.welcomeEl.classList.toggle('hidden', sim.people.count > 0 || sim.aliveSettlements() > 0 || g.tool === 'human');
    if (g.picked.size > 0) g.pickedSlots();
    this.renderSelBar();
    if (this.game.selection) this.renderPanel();
    this.refreshWorld();
    this.refreshWindow();
    this.syncTools();
    g.drawMinimap(this.minimap);
    // Headlines feed.
    if (sim.events.version !== this.feedVersion) {
      this.feedVersion = sim.events.version;
      const evs = sim.events.recent(4, 1).reverse();
      this.feedEl.textContent = '';
      for (const e of evs) {
        const row = h('div', { class: `ev glass i${e.importance}`, html: `<small>Ano ${yearShown(e.day)}</small>${esc(e.headline || e.text)}` });
        row.addEventListener('click', () => {
          g.goTo(e.x, e.y, Math.max(g.camera.zoom, 14));
          const s = e.settlement ? sim.settlements[e.settlement] : null;
          if (s && s.alive) g.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
          else if (e.country >= 0 && sim.polities[e.country]) g.select({ kind: 'polity', id: e.country, x: e.x, y: e.y });
        });
        this.feedEl.appendChild(row);
      }
    }
  }
}
