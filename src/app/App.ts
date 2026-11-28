import { hashString } from '../core/rng';
import { CALENDAR, yearText } from '../sim/Clock';
import { setCalendarYear, startYearOfEra } from '../sim/timeline';
import { seedWildlife } from '../sim/animals';
import { bootstrapEraAsync } from '../sim/bootstrap';
import { seedSandbox } from '../sim/sandbox';
import { drownWorld } from '../sim/powers';
import { loadGame } from '../sim/save';
import { DEFAULT_LIVING, DEFAULT_SIM_CONFIG, Simulation, type SimConfig } from '../sim/Simulation';
import { compact, confirmClick, h, num } from '../ui/dom';
import { Hud } from '../ui/Hud';
import { DEFAULT_WORLD_PARAMS, World, type WorldParams } from '../world/World';
import { generateWorldAsync } from '../world/gen/client';
import { Game } from './Game';
import { deleteSave, importSave, listSaves, readSave } from './storage';

export const VERSION = '1.3.0';

interface NewWorldOptions {
  name: string;
  params: WorldParams;
  config: SimConfig;
  /** Nomadic bands of foragers to place (developer start). */
  bands: number;
  /** Small groups of first humans placed for the player (0: the player creates them). */
  groups: number;
  /** −1: humanity starts from its first people; otherwise the era the world begins in (developer start). */
  startEra: number;
  /** Countries to create when starting in a later era (0 = automatic). */
  countries: number;
  /** Start with a planet of water only (the player raises the land). */
  oceanWorld?: boolean;
}

/** Application shell: start menu → world generation → running game. */
export class App {
  private game: Game | null = null;
  private hud: Hud | null = null;
  private menuEl: HTMLElement | null = null;
  private gameEl: HTMLElement | null = null;

  constructor(private root: HTMLElement) {
    window.addEventListener('resize', () => this.game?.resize());
  }

  start(): void {
    const q = new URLSearchParams(location.search);
    if (q.has('auto')) {
      // Developer/automation entry: ?auto=1&seed=7&w=1024&bands=8&years=300
      const n = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
      void this.createWorld(
        {
          name: 'Mundo de teste',
          params: { ...DEFAULT_WORLD_PARAMS, seed: n('seed', 777), width: n('w', 1024), islands: n('islands', 1) },
          oceanWorld: q.has('ocean'),
          config: {
            ...DEFAULT_SIM_CONFIG,
            rules: { ...DEFAULT_SIM_CONFIG.rules },
            pace: n('pace', 1),
            // ?living=1&per=2000&lq=1: Living Population mode.
            living: { ...DEFAULT_LIVING, enabled: q.has('living'), perCountry: n('per', DEFAULT_LIVING.perCountry), quality: n('lq', DEFAULT_LIVING.quality), maxTotal: n('total', DEFAULT_LIVING.maxTotal) },
            names: { mode: q.get('names') === 'real' ? 'real' : 'auto', lists: { countries: [], cities: [], leaders: [], companies: [], clubs: [] } },
          },
          bands: n('bands', q.has('groups') ? 0 : 8),
          groups: n('groups', 0),
          startEra: n('era', -1),
          countries: n('countries', 0),
        },
        n('years', 0),
      );
      return;
    }
    this.showMenu();
  }

  // ───────────────────────────── menu ─────────────────────────────

  private showMenu(): void {
    this.teardownGame();
    const root = this.root;
    root.textContent = '';
    const state = {
      name: 'Novo Mundo',
      seed: String(Math.floor(Math.random() * 900000) + 100000),
      width: 2048,
      continents: 6,
      ocean: 68,
      relief: 100,
      temp: 0,
      humidity: 100,
      groups: 0,
      islands: 1,
      /** 0: generated land; 1: an ocean world where the player raises the land. */
      ocean0: 0,
      pace: 12,
      detail: 16000,
      /** −1: an empty world; otherwise the era the world begins in, with countries. */
      start: -1,
      countries: 0,
      /** Naming: 0 coined names, 1 real countries and cities. */
      names: 0,
      /** Living Population mode (every human an individual). */
      living: 0,
      perCountry: DEFAULT_LIVING.perCountry,
      quality: DEFAULT_LIVING.quality,
      maxTotal: DEFAULT_LIVING.maxTotal,
    };
    const field = (label: string, control: HTMLElement, value?: HTMLElement): HTMLElement => h('div', { class: 'field' }, h('label', null, label, value ?? null), control);
    const range = (label: string, key: keyof typeof state, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement => {
      const val = h('b', null, fmt(state[key] as number));
      const input = h('input', { type: 'range', min, max, step, value: state[key] });
      input.addEventListener('input', () => {
        (state[key] as number) = Number(input.value);
        val.textContent = fmt(Number(input.value));
      });
      return field(label, input, val);
    };
    const select = (label: string, key: keyof typeof state, options: [number, string][]): HTMLElement => {
      const sel = h('select');
      for (const [v, text] of options) sel.appendChild(h('option', { value: v }, text));
      sel.value = String(state[key]);
      sel.addEventListener('change', () => ((state[key] as number) = Number(sel.value)));
      return field(label, sel);
    };
    const nameInput = h('input', { type: 'text', value: state.name, maxlength: 40 });
    nameInput.addEventListener('input', () => (state.name = nameInput.value));
    const seedInput = h('input', { type: 'text', value: state.seed, maxlength: 24 });
    seedInput.addEventListener('input', () => (state.seed = seedInput.value));

    const progress = h('div', { class: 'progress hidden' }, h('div', { class: 'bar' }, h('i')), h('div', { class: 'stage' }));
    const errorEl = h('div', { class: 'error hidden' });
    const createBtn = h('button', { class: 'btn primary' }, 'Criar mundo');
    const savesEl = h('div', { class: 'saves' });
    const importInput = h('input', { type: 'file', accept: '.wsim', class: 'hidden' });

    const groupsField = range('Humanos iniciais', 'groups', 0, 12, 1, (v) => (v === 0 ? 'nenhum — você cria os primeiros' : `${v} ${v === 1 ? 'grupo' : 'grupos'} de 6 pessoas`));
    const startField = select('Começo da história', 'start', [
      [-1, 'Do zero — você cria os primeiros humanos'],
      [4, 'Idade do Bronze, com os primeiros reinos'],
      [6, 'Antiguidade, com reinos e impérios'],
      [7, 'Idade Média'],
      [8, 'Era dos Descobrimentos'],
      [9, 'Era Industrial'],
      [10, 'Era Contemporânea'],
      [11, 'Era Moderna'],
    ]);
    const countriesField = range('Países iniciais', 'countries', 0, 40, 1, (v) => (v === 0 ? 'automático' : String(v)));
    const detailField = select('Pessoas simuladas individualmente', 'detail', [
      [8000, 'Até 8 mil (computadores modestos)'],
      [16000, 'Até 16 mil'],
      [30000, 'Até 30 mil (computadores rápidos)'],
    ]);
    const perCountryField = range('Habitantes por país', 'perCountry', 500, 5000, 100, (v) => `${num(v)} pessoas`);
    const qualityField = select('Qualidade da simulação individual', 'quality', [
      [0, 'Leve — cada pessoa decide a cada 3 dias'],
      [1, 'Normal — a cada 2 dias'],
      [2, 'Detalhada — todos os dias (exige mais do computador)'],
    ]);
    const maxTotalField = select('Limite de habitantes no mundo', 'maxTotal', [
      [30000, 'Até 30 mil (computadores modestos)'],
      [60000, 'Até 60 mil'],
      [100000, 'Até 100 mil (computadores rápidos)'],
    ]);
    const livingHint = h('p', { class: 'note' }, 'Cada pessoa tem nome, idade, família, casa, trabalho, necessidades e uma rotina diária; viaja, muda de cidade, foge de guerras e desastres. A capital concentra a maior parte dos habitantes de cada país.');
    const intro = h(
      'div',
      { class: 'intro' },
      h('b', null, 'O mundo começa vazio.'),
      h('span', null, ' Sem países e sem fronteiras: crie humanos com a ferramenta “Criar humano” (segure SHIFT para criar vários). Eles erguem barracas, formam aldeias que viram vilas, cidades e, por fim, nações com capitais, estados e fronteiras.'),
    );

    const form = h(
      'div',
      { class: 'form' },
      field('Nome do mundo', nameInput),
      field('Semente', seedInput),
      select('Tamanho do planeta', 'width', [
        [1024, 'Pequeno — 1.024 × 512'],
        [2048, 'Grande — 2.048 × 1.024'],
        [4096, 'Gigante — 4.096 × 2.048 (exige boa GPU e memória)'],
      ]),
      range('Continentes', 'continents', 2, 12, 1, (v) => String(v)),
      range('Oceanos', 'ocean', 45, 85, 1, (v) => `${v}%`),
      range('Montanhas (relevo)', 'relief', 60, 150, 5, (v) => (v < 85 ? 'suave' : v > 120 ? 'acidentado' : 'equilibrado')),
      select('Ilhas', 'islands', [
        [0, 'Nenhuma ilha vulcânica'],
        [1, 'Algumas cadeias de ilhas'],
        [2, 'Muitas ilhas'],
        [3, 'Arquipélagos por toda parte'],
      ]),
      range('Temperatura global', 'temp', -8, 8, 1, (v) => (v === 0 ? 'como a Terra' : `${v > 0 ? '+' : ''}${v} °C`)),
      range('Umidade global (chuvas, rios e biomas)', 'humidity', 60, 150, 5, (v) => `${v}%`),
      select('Terreno inicial', 'ocean0', [
        [0, 'Gerado: continentes, ilhas, rios e biomas'],
        [1, 'Só oceano — você ergue as terras com as ferramentas'],
      ]),
      groupsField,
      select('Ritmo da história', 'pace', [
        [12, 'Sandbox — a civilização evolui depressa'],
        [4, 'Acelerado'],
        [1, 'Realista — milênios até as cidades'],
      ]),
      startField,
      countriesField,
      select('Nomes', 'names', [
        [0, 'Aleatórios, no som de cada cultura'],
        [1, 'Reais: países e cidades do mundo real'],
      ]),
      h('div', { class: 'sec-title' }, 'População'),
      select('Modo de população', 'living', [
        [0, 'Clássico — multidões estatísticas e pessoas acompanhadas'],
        [1, 'População Viva — cada habitante é um indivíduo'],
      ]),
      livingHint,
      detailField,
      perCountryField,
      qualityField,
      maxTotalField,
    );
    // Options that only make sense with some choices are shown with them.
    const sync = (): void => {
      const living = state.living === 1;
      detailField.classList.toggle('hidden', living);
      perCountryField.classList.toggle('hidden', !living);
      qualityField.classList.toggle('hidden', !living);
      maxTotalField.classList.toggle('hidden', !living);
      livingHint.classList.toggle('hidden', !living);
      countriesField.classList.toggle('hidden', state.start < 0);
      groupsField.classList.toggle('hidden', state.start >= 0);
      intro.classList.toggle('hidden', state.start >= 0);
    };
    form.addEventListener('change', sync);
    form.addEventListener('input', sync);
    sync();



    const card = h(
      'div',
      { class: 'card' },
      h('h2', null, 'Novo mundo'),
      intro,
      form,
      h('div', { class: 'actions' }, createBtn, h('button', { class: 'btn', onclick: () => importInput.click() }, 'Abrir arquivo de salvamento…'), importInput),
      progress,
      errorEl,
      savesEl,
    );
    const brand = h(
      'div',
      { class: 'brand' },
      h('div', { class: 'tag' }, 'Simulador de mundos e civilizações'),
      h('h1', null, 'WORLD', h('br'), 'SIMULATOR'),
      h('p', null, 'Um simulador de deus: gere um planeta com geologia, clima e biomas reais, crie os primeiros humanos e acompanhe — ou altere — a história deles, das barracas às metrópoles, das aldeias às nações.'),
      h('div', { class: 'version' }, `Versão ${VERSION}`),
    );
    this.menuEl = h('div', { class: 'menu' }, h('div', { class: 'menu-inner' }, brand, card));
    root.appendChild(this.menuEl);

    const setBusy = (busy: boolean): void => {
      createBtn.disabled = busy;
      progress.classList.toggle('hidden', !busy);
    };
    const showError = (msg: string): void => {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
      setBusy(false);
    };
    const onProgress = (stage: string, f: number): void => {
      (progress.querySelector('i') as HTMLElement).style.width = `${Math.round(f * 100)}%`;
      (progress.querySelector('.stage') as HTMLElement).textContent = stage;
    };

    createBtn.addEventListener('click', () => {
      errorEl.classList.add('hidden');
      setBusy(true);
      const seedNum = /^\d+$/.test(state.seed.trim()) ? Number(state.seed.trim()) % 2147483647 : hashString(state.seed.trim() || 'mundo') % 2147483647;
      const opts: NewWorldOptions = {
        name: state.name.trim() || 'Novo Mundo',
        params: {
          seed: seedNum,
          width: state.width,
          oceanFraction: state.ocean / 100,
          continents: state.continents,
          relief: state.relief / 100,
          temperatureBias: state.temp,
          humidity: state.humidity / 100,
          islands: state.islands,
        },
        config: {
          ...DEFAULT_SIM_CONFIG,
          rules: { ...DEFAULT_SIM_CONFIG.rules },
          pace: state.pace,
          maxIndividuals: state.detail,
          living: { enabled: state.living === 1, perCountry: state.perCountry, quality: state.quality, maxTotal: state.maxTotal },
          names: { mode: state.names === 1 ? 'real' : 'auto', lists: { countries: [], cities: [], leaders: [], companies: [], clubs: [] } },
        },
        oceanWorld: state.ocean0 === 1,
        bands: 0,
        groups: state.start < 0 && state.ocean0 === 0 ? state.groups : 0,
        startEra: state.start,
        countries: state.start < 0 ? 0 : state.countries,
      };
      this.createWorld(opts, 0, onProgress).catch((e) => showError('Não foi possível criar o mundo: ' + (e as Error).message));
    });

    importInput.addEventListener('change', () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      setBusy(true);
      onProgress('Abrindo salvamento…', 0.5);
      importSave(file)
        .then((bytes) => this.loadWorld(bytes))
        .catch((e) => showError('Não foi possível abrir o arquivo: ' + (e as Error).message));
    });

    const refreshSaves = (): void => {
      void listSaves().then((saves) => {
        savesEl.textContent = '';
        if (saves.length === 0) return;
        savesEl.appendChild(h('h2', null, 'Mundos salvos'));
        for (const m of saves) {
          const del = h('button', { class: 'btn small danger' }, 'Apagar');
          confirmClick(del, 'Apagar mesmo?', () => void deleteSave(m.name).then(refreshSaves));
          savesEl.appendChild(
            h(
              'div',
              { class: 'save-row' },
              h('div', { class: 'grow' }, h('b', null, m.name), h('small', null, `Ano ${yearText(m.year)} · ${compact(m.population)} pessoas · ${m.width} × ${m.width / 2} · salvo em ${new Date(m.savedAt).toLocaleString('pt-BR')}`)),
              h('button', {
                class: 'btn small',
                onclick: () => {
                  setBusy(true);
                  onProgress('Carregando mundo…', 0.5);
                  readSave(m.name)
                    .then((bytes) => this.loadWorld(bytes))
                    .catch((e) => showError('Não foi possível carregar: ' + (e as Error).message));
                },
              }, 'Carregar'),
              del,
            ),
          );
        }
      });
    };
    refreshSaves();
  }

  // ───────────────────────────── world creation / loading ─────────────────────────────

  private async createWorld(opts: NewWorldOptions, warmupYears: number, onProgress: (stage: string, f: number) => void = () => {}): Promise<void> {
    const buffers = await generateWorldAsync(opts.params, onProgress);
    onProgress('Despertando o mundo…', 1);
    await new Promise((r) => setTimeout(r, 20));
    const world = new World(buffers);
    if (opts.oceanWorld) drownWorld(world, opts.params.seed);
    const sim = new Simulation(world, opts.config);
    if (opts.startEra >= 0 && !opts.oceanWorld) {
      onProgress('Povoando o mundo…', 0);
      await new Promise((r) => setTimeout(r, 20));
      await bootstrapEraAsync(sim, opts.startEra, opts.countries, onProgress);
      // A world that begins in a historical era shows a year of that era (only the calendar).
      const year = startYearOfEra(opts.startEra);
      if (year !== null) setCalendarYear(sim, year);
    } else {
      seedWildlife(sim);
      if (opts.bands > 0) sim.seedHumanity(opts.bands);
      if (opts.groups > 0) seedSandbox(sim, opts.groups);
    }
    for (let d = 0; d < warmupYears * 365; d++) sim.stepDay();
    this.enterGame(sim, opts.name);
  }

  private async loadWorld(bytes: Uint8Array): Promise<void> {
    await new Promise((r) => setTimeout(r, 20));
    const { sim, meta } = loadGame(bytes);
    this.enterGame(sim, meta.name);
  }

  private enterGame(sim: Simulation, name: string): void {
    // The calendar of this world (other worlds may have been created meanwhile).
    CALENDAR.offset = sim.yearOffset;
    this.teardownGame();
    this.root.textContent = '';
    this.menuEl = null;
    const map = h('canvas', { class: 'map' });
    const labels = h('canvas', { class: 'labels' });
    this.gameEl = h('div', { class: 'game' }, map, labels);
    this.root.appendChild(this.gameEl);
    try {
      const game = new Game(map, labels, sim.world, sim);
      this.game = game;
      this.hud = new Hud(game, this.gameEl, name, () => this.showMenu());
      // Open on the largest city (or the cradle of humanity).
      let first: (typeof sim.settlements)[number] = null;
      for (const s of sim.settlements) if (s && s.alive && (!first || s.population() > first.population())) first = s;
      if (first) game.camera.jumpTo(first.x, first.y, Math.max(game.camera.minZoom, first.urbanTiles > 0 ? 6 : 3.2));
      const q = new URLSearchParams(location.search);
      if (q.has('z')) game.camera.jumpTo(Number(q.get('x') ?? first?.x ?? 0), Number(q.get('y') ?? first?.y ?? 0), Number(q.get('z')));
      if (q.has('speed')) game.setSpeed(Number(q.get('speed')));
      if (q.has('layer')) game.layer = q.get('layer') as typeof game.layer;
      if (q.has('quality')) game.renderer.quality = Number(q.get('quality'));
      game.start();
      (window as unknown as { __game: Game }).__game = game;
    } catch (e) {
      this.root.textContent = '';
      this.root.appendChild(
        h('div', { class: 'menu' }, h('div', { class: 'card' }, h('h2', null, 'Não foi possível iniciar o jogo'), h('p', { class: 'error' }, (e as Error).message), h('button', { class: 'btn', onclick: () => this.showMenu() }, 'Voltar'))),
      );
      (window as unknown as { __error: string }).__error = String((e as Error).stack ?? e);
    }
  }

  private teardownGame(): void {
    this.hud?.dispose();
    this.game?.dispose();
    this.hud = null;
    this.game = null;
    this.gameEl = null;
  }
}
