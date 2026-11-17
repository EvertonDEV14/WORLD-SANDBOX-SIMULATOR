import { hashString } from '../core/rng';
import { seedWildlife } from '../sim/animals';
import { START_ERAS, bootstrapEraAsync } from '../sim/bootstrap';
import { loadGame } from '../sim/save';
import { DEFAULT_SIM_CONFIG, Simulation, type SimConfig } from '../sim/Simulation';
import { compact, confirmClick, h, num } from '../ui/dom';
import { Hud } from '../ui/Hud';
import { DEFAULT_WORLD_PARAMS, World, type WorldParams } from '../world/World';
import { generateWorldAsync } from '../world/gen/client';
import { Game } from './Game';
import { deleteSave, importSave, listSaves, readSave } from './storage';

export const VERSION = '1.0.0';

interface NewWorldOptions {
  name: string;
  params: WorldParams;
  config: SimConfig;
  bands: number;
  /** −1: humanity starts as bands of foragers; otherwise the era the world begins in. */
  startEra: number;
  /** Countries to create when starting in a later era (0 = automatic). */
  countries: number;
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
          params: { ...DEFAULT_WORLD_PARAMS, seed: n('seed', 777), width: n('w', 1024) },
          config: { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, pace: n('pace', 1) },
          bands: n('bands', 8),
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
      bands: 12,
      pace: 1,
      detail: 16000,
      era: 11,
      countries: 0,
      mode: 'era' as 'zero' | 'era',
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

    const zeroBtn = h('button', { class: 'mode' }, h('b', null, 'Civilização do Zero'), h('span', null, 'A humanidade começa na Idade da Pedra e precisa descobrir tudo: ferramentas, fogo, agricultura, metais.'));
    const eraBtn = h('button', { class: 'mode' }, h('b', null, 'Mundo Moderno / outras épocas'), h('span', null, 'Países, cidades, governos, empresas e economias já formados — da Antiguidade ao mundo atual.'));
    const eraSelect = h('select');
    for (const e of START_ERAS) if (e.id >= 0) eraSelect.appendChild(h('option', { value: e.id }, `${e.name} — ${e.hint}`));
    eraSelect.value = String(state.era);
    eraSelect.addEventListener('change', () => (state.era = Number(eraSelect.value)));
    const eraField = field('Época inicial', eraSelect);
    const countriesField = range('Países', 'countries', 0, 40, 1, (v) => (v === 0 ? 'automático' : String(v)));
    const modes = h('div', { class: 'modes' }, eraBtn, zeroBtn);
    const bandsField = range('Primeiros grupos humanos', 'bands', 0, 30, 1, (v) => (v === 0 ? 'nenhum (planeta vazio)' : `${v} bandos`));
    const setMode = (m: 'zero' | 'era'): void => {
      state.mode = m;
      zeroBtn.classList.toggle('active', m === 'zero');
      eraBtn.classList.toggle('active', m === 'era');
      eraField.classList.toggle('hidden', m !== 'era');
      countriesField.classList.toggle('hidden', m !== 'era');
      bandsField.classList.toggle('hidden', m !== 'zero');
    };
    zeroBtn.addEventListener('click', () => setMode('zero'));
    eraBtn.addEventListener('click', () => setMode('era'));

    const form = h(
      'div',
      { class: 'form' },
      eraField,
      countriesField,
      field('Nome do mundo', nameInput),
      field('Semente', seedInput),
      select('Tamanho do planeta', 'width', [
        [1024, 'Pequeno — 1.024 × 512'],
        [2048, 'Grande — 2.048 × 1.024'],
        [4096, 'Gigante — 4.096 × 2.048 (exige boa GPU e memória)'],
      ]),
      range('Continentes', 'continents', 2, 12, 1, (v) => String(v)),
      range('Oceanos', 'ocean', 45, 85, 1, (v) => `${v}%`),
      range('Relevo', 'relief', 60, 150, 5, (v) => (v < 85 ? 'suave' : v > 120 ? 'acidentado' : 'equilibrado')),
      range('Temperatura global', 'temp', -8, 8, 1, (v) => (v === 0 ? 'como a Terra' : `${v > 0 ? '+' : ''}${v} °C`)),
      range('Umidade global', 'humidity', 60, 150, 5, (v) => `${v}%`),
      bandsField,
      select('Ritmo do progresso', 'pace', [
        [0.5, 'Lento (mais realista)'],
        [1, 'Normal'],
        [2, 'Rápido'],
        [4, 'Muito rápido'],
      ]),
      select('Pessoas simuladas individualmente', 'detail', [
        [8000, 'Até 8 mil (computadores modestos)'],
        [16000, 'Até 16 mil'],
        [30000, 'Até 30 mil (computadores rápidos)'],
      ]),
    );



    const card = h(
      'div',
      { class: 'card' },
      h('h2', null, 'Novo mundo'),
      modes,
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
      h('p', null, 'Gere um planeta com geologia, clima e biomas reais. Comece com os primeiros humanos ou com um mundo moderno de países, metrópoles, empresas e eleições — e acompanhe, ou altere, a história.'),
      h('div', { class: 'version' }, `Versão ${VERSION}`),
    );
    this.menuEl = h('div', { class: 'menu' }, h('div', { class: 'menu-inner' }, brand, card));
    root.appendChild(this.menuEl);
    setMode(state.mode);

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
        },
        config: { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, pace: state.pace, maxIndividuals: state.detail },
        bands: state.bands,
        startEra: state.mode === 'era' ? state.era : -1,
        countries: state.countries,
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
              h('div', { class: 'grow' }, h('b', null, m.name), h('small', null, `Ano ${num(m.year)} · ${compact(m.population)} pessoas · ${m.width} × ${m.width / 2} · salvo em ${new Date(m.savedAt).toLocaleString('pt-BR')}`)),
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
    const sim = new Simulation(world, opts.config);
    if (opts.startEra >= 0) {
      onProgress('Povoando o mundo…', 0);
      await new Promise((r) => setTimeout(r, 20));
      await bootstrapEraAsync(sim, opts.startEra, opts.countries, onProgress);
    } else {
      seedWildlife(sim);
      if (opts.bands > 0) sim.seedHumanity(opts.bands);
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
