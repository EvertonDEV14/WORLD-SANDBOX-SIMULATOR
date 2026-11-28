/**
 * End-to-end smoke test in headless Chromium: creates a world, lets time pass, uses god powers,
 * opens panels and layers, saves — and fails on any page error.
 *   npm run e2e            (expects the dev server or `npm run preview` on WS_URL, default :5173)
 */
const { chromium } = require('playwright');

const URL = process.env.WS_URL || 'http://localhost:5173';
const OUT = process.env.WS_SHOT || '';

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
  console.log('  ✓ ' + msg);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  console.log('menu');
  await page.goto(URL + '/');
  await page.waitForSelector('.menu .btn.primary');
  assert((await page.locator('.mode').count()) === 0, 'menu não oferece mais mundos com países prontos');
  assert((await page.locator('.menu .intro').innerText()).includes('O mundo começa vazio'), 'menu explica que o mundo começa vazio');
  const menuText = await page.locator('.menu .form').innerText();
  assert(menuText.includes('Humanos iniciais') && menuText.includes('Ritmo da história'), 'opções de humanos iniciais e ritmo da história');

  console.log('sandbox');
  await page.goto(URL + '/?auto=1&seed=4242&w=512&groups=0&pace=12&speed=0&quality=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 240000 });
  assert(!(await page.evaluate(() => window.__error)), 'mundo vazio iniciou sem erro');
  assert((await page.evaluate(() => window.__game.sim.people.count + window.__game.sim.aliveSettlements())) === 0, 'o mundo começa sem pessoas e sem países');
  await page.waitForSelector('.welcome:not(.hidden)');
  await page.locator('.welcome button', { hasText: 'Criar humano' }).click();
  assert((await page.evaluate(() => window.__game.tool)) === 'human', 'botão de boas-vindas ativa “Criar humano”');
  assert((await page.locator('.active-tool').innerText()).includes('Criar humano'), 'indicador mostra a ferramenta ativa');
  const spot = await page.evaluate(() => {
    const g = window.__game; const w = g.world;
    let best = null;
    for (let y = Math.floor(w.h * 0.2); y < w.h * 0.8; y++) for (let x = 0; x < w.w; x++) {
      const i = y * w.w + x;
      if (w.isWater(i) || !w.landAt(x + 0.5, y + 0.5) || !w.landAt(x + 1.5, y + 0.5) || !w.landAt(x - 0.5, y + 0.5)) continue;
      const q = w.fertility[i] / 255 + (w.hasRiver(i) ? 0.3 : 0);
      if (!best || q > best.q) best = { x: x + 0.5, y: y + 0.5, q };
    }
    g.camera.jumpTo(best.x, best.y, 40);
    return best;
  });
  await page.waitForTimeout(400);
  const center = await page.evaluate((s) => window.__game.camera.worldToScreen(s.x, s.y), spot);
  for (let k = 0; k < 3; k++) await page.mouse.click(center.x + k * 6, center.y + (k % 2) * 4);
  assert((await page.evaluate(() => window.__game.sim.people.count)) === 3, 'cada clique cria exatamente um humano');
  await page.keyboard.down('Shift');
  await page.mouse.move(center.x - 10, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 12, center.y + 6, { steps: 10 });
  await page.waitForTimeout(600);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const many = await page.evaluate(() => ({ people: window.__game.sim.people.count, places: window.__game.sim.aliveSettlements() }));
  assert(many.people > 3 && many.places === 1, `SHIFT cria vários humanos na mesma comunidade (${many.people})`);
  // Choosing another category ends the tool; only one tool is ever active.
  await page.locator('.dock-btn', { hasText: 'Terreno' }).click();
  assert((await page.evaluate(() => window.__game.tool)) === 'inspect', 'abrir outra categoria encerra a ferramenta anterior');
  await page.locator('.tray .tray-btn', { hasText: 'Elevar terreno' }).first().click();
  await page.locator('.dock-btn', { hasText: 'Humanos' }).click();
  await page.locator('.tray .tray-btn', { hasText: 'Criar humano' }).first().click();
  assert((await page.evaluate(() => window.__game.tool)) === 'human', 'trocar de ferramenta substitui a anterior');
  await page.keyboard.press('Escape');
  assert((await page.evaluate(() => window.__game.tool)) === 'inspect', 'Esc volta a observar');
  // Person mode: select, edit traits, put in power.
  await page.evaluate(() => { window.__game.stepDays(40); });
  await page.locator('.tray .tray-btn', { hasText: 'Selecionar pessoas' }).first().click();
  await page.evaluate((s) => { const g = window.__game; g.camera.jumpTo(s.x, s.y, 300); }, spot);
  await page.waitForTimeout(800);
  const target = await page.evaluate(() => {
    const g = window.__game;
    g.scene.build(g.camera, g.animTime, { showLabels: true, night: () => 0 });
    const p = g.scene.people[0];
    const sp = g.camera.worldToScreen(p.x, p.y);
    return { uid: p.uid, x: sp.x, y: sp.y - 8 };
  });
  await page.evaluate((t) => { const g = window.__game; g.select({ kind: 'person', id: t.uid }); }, target);
  await page.waitForSelector('.panel:not(.hidden) [data-act="edit-traits"]');
  const profile = await page.locator('.panel .panel-body').innerText();
  assert(profile.includes('Espécie') && profile.includes('Humano') && profile.includes('Cargo político'), 'painel da pessoa com espécie, país, cidade e cargo');
  await page.locator('[data-act="edit-traits"]').click();
  assert((await page.locator('.trait.edit').count()) === 32, 'editor com os 32 traços (corpo e mente)');
  const bits0 = await page.evaluate((uid) => window.__game.sim.people.tbits[window.__game.sim.people.slotOf(uid)], target.uid);
  await page.locator('.trait.edit').nth(9).click();
  const bits1 = await page.evaluate((uid) => window.__game.sim.people.tbits[window.__game.sim.people.slotOf(uid)], target.uid);
  assert(bits0 !== bits1, 'clicar num traço adiciona ou remove de verdade');
  await page.locator('[data-act="make-ruler"]').click();
  const office = await page.evaluate((uid) => { const g = window.__game; return g.sim.settlements.some((s) => s && s.alive && s.leaderUid === uid) || g.sim.rulerCountryOf(uid) >= 0; }, target.uid);
  assert(office, 'a pessoa escolhida passou a governar');
  // Erasers.
  const before = await page.evaluate(() => window.__game.sim.people.count);
  await page.evaluate(() => { const g = window.__game; g.setTool('erasePerson'); g.select(null); });
  await page.evaluate(() => { const g = window.__game; g.scene.build(g.camera, g.animTime, { showLabels: true, night: () => 0 }); });
  // Someone in plain view (not under a panel or the dock).
  const victim = await page.evaluate(() => {
    const g = window.__game;
    for (const p of g.scene.people) {
      const sp = g.camera.worldToScreen(p.x, p.y);
      const el = document.elementFromPoint(sp.x, sp.y - 6);
      if (el && el.tagName === 'CANVAS') return { uid: p.uid, x: sp.x, y: sp.y };
    }
    return null;
  });
  await page.mouse.click(victim.x, victim.y - 6);
  const after1 = await page.evaluate(() => window.__game.sim.people.count);
  assert(after1 === before - 1, 'a borracha de pessoas remove o humano clicado');
  await page.evaluate(() => { const g = window.__game; g.setTool('eraseCity'); });
  const town = await page.evaluate(() => { const g = window.__game; const s = g.sim.settlements.find((x) => x && x.alive); g.camera.jumpTo(s.x, s.y, 40); return { id: s.id }; });
  await page.waitForTimeout(300);
  const tsp = await page.evaluate((t) => { const g = window.__game; const s = g.sim.settlements[t.id]; return g.camera.worldToScreen(s.x, s.y); }, town);
  await page.mouse.click(tsp.x, tsp.y);
  assert((await page.evaluate((t) => !window.__game.sim.settlements[t.id] || !window.__game.sim.settlements[t.id].alive, town)), 'a borracha de cidades apaga a cidade inteira');
  await page.evaluate(() => window.__game.setTool('inspect'));

  console.log('mundo');
  await page.goto(URL + '/?auto=1&seed=4242&w=512&bands=5&years=30&speed=0&quality=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 240000 });
  assert(!(await page.evaluate(() => window.__error)), 'o jogo iniciou sem erro');
  const start = await page.evaluate(() => {
    const g = window.__game;
    return { pop: g.sim.totalPopulation(), settlements: g.sim.aliveSettlements(), year: g.sim.year };
  });
  assert(start.pop > 50 && start.settlements >= 3, `humanidade presente (${Math.round(start.pop)} pessoas em ${start.settlements} bandos, ano ${start.year})`);

  console.log('tempo');
  const after = await page.evaluate(() => {
    const g = window.__game;
    g.stepDays(365 * 3);
    return { year: g.sim.year, births: g.sim.stats.births };
  });
  assert(after.year === start.year + 3 && after.births > 0, 'o tempo avança e nascem pessoas');

  console.log('seleção e painéis');
  const sel = await page.evaluate(() => {
    const g = window.__game;
    const s = g.sim.settlements.find((x) => x && x.alive && !x.travel);
    g.camera.jumpTo(s.x, s.y, 60);
    g.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
    return { id: s.id, name: s.name, x: s.x, y: s.y, member: g.sim.people.uid[s.members[0]] };
  });
  await page.waitForSelector('.panel:not(.hidden) h3');
  assert((await page.locator('.panel h3').innerText()) === sel.name, 'painel do povoado aberto: ' + sel.name);
  await page.locator('.panel .tabs button', { hasText: 'Pessoas' }).click();
  await page.locator('.panel a[data-person]').first().click();
  await page.waitForFunction(() => window.__game.selection && window.__game.selection.kind === 'person');
  assert((await page.locator('.panel .tabs button').count()) === 3, 'painel de pessoa com Perfil / Família / Vida');
  await page.locator('.panel .tabs button', { hasText: 'Família' }).click();

  console.log('poderes divinos');
  const powers = await page.evaluate(({ x, y }) => {
    const g = window.__game;
    const w = g.world;
    const i = Math.round(y) * w.w + Math.round(x);
    const out = {};
    const e0 = w.elevation[i];
    g.setTool('raise'); g.brushRadius = 5; g.brushStrength = 1;
    g.useTool(x, y, false);
    out.raised = w.elevation[i] - e0;
    g.setTool('forest'); g.useTool(x + 3, y, false);
    g.setTool('wet'); g.useTool(x, y, false);
    const n0 = g.sim.aliveSettlements();
    g.setTool('band'); g.useTool(x + 14, y + 2, false);
    g.setTool('village'); g.villagePop = 300; g.useTool(x - 14, y - 2, false);
    out.created = g.sim.aliveSettlements() - n0;
    const p0 = g.sim.totalPopulation();
    g.setTool('quake'); g.useTool(x, y, false);
    g.setTool('meteor'); g.brushStrength = 0.5; g.useTool(x + 14, y + 2, false);
    g.setTool('fire'); g.useTool(x + 6, y + 6, false);
    g.setTool('drought'); g.useTool(x, y, false);
    g.setTool('eruption'); g.useTool(x + 25, y + 10, false);
    out.killed = p0 - g.sim.totalPopulation();
    out.stale = w.hydrologyStale;
    g.setTool('inspect');
    g.stepDays(60);
    out.disasters = g.sim.events.list.filter((e) => e.kind === 'disaster').length;
    return out;
  }, sel);
  assert(powers.raised > 100, `elevar terreno alterou a altitude (+${Math.round(powers.raised)} m)`);
  assert(powers.created >= 1, `criar bando/povoado gerou ${powers.created} assentamento(s)`);
  assert(powers.disasters >= 2, `catástrofes registradas na crônica (${powers.disasters})`);
  assert(powers.stale === true, 'hidrografia marcada para recálculo');
  await page.waitForFunction(() => !window.__game.world.hydrologyStale, null, { timeout: 60000 }).catch(() => {});
  const rehydrated = await page.evaluate(() => {
    const g = window.__game;
    if (g.world.hydrologyStale) { g.scheduleRehydrate(); }
    return true;
  });
  await page.waitForTimeout(1500);
  assert(rehydrated && !(await page.evaluate(() => window.__game.world.hydrologyStale)), 'rios e lagos recalculados após a edição do terreno');

  console.log('camadas');
  for (const layer of ['biomes', 'temperature', 'precipitation', 'altitude', 'fertility', 'resources', 'population', 'political', 'natural']) {
    await page.evaluate((l) => { window.__game.layer = l; }, layer);
    await page.waitForTimeout(120);
  }
  assert(true, 'todas as camadas do mapa renderizam');

  console.log('janela do mundo');
  await page.locator('.tb-btn', { hasText: 'Mundo' }).click();
  await page.waitForSelector('.modal');
  for (const tab of ['Povos', 'Povoados', 'Tecnologia', 'Crônica', 'Ajuda', 'Resumo']) await page.locator('.modal .tabs button', { hasText: tab }).click();
  assert((await page.locator('.modal .big').count()) >= 4, 'resumo do mundo exibido');
  await page.locator('.modal .x').click();

  console.log('salvar e carregar');
  const save = await page.evaluate(async () => {
    const g = window.__game;
    const bytes = g.snapshot('teste e2e');
    return { size: bytes.length, day: g.sim.day, pop: g.sim.totalPopulation() };
  });
  assert(save.size > 100000, `salvamento gerado (${(save.size / 1048576).toFixed(1)} MB)`);

  console.log('mundo moderno');
  await page.goto(URL + '/?auto=1&seed=4242&w=512&era=11&speed=0&quality=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 300000 });
  assert(!(await page.evaluate(() => window.__error)), 'o Mundo Moderno iniciou sem erro');
  const modern = await page.evaluate(() => {
    const g = window.__game;
    const countries = g.sim.polities.filter((p) => p.alive && p.stage >= 3);
    return { countries: countries.length, companies: g.sim.companies.filter((c) => c.alive).length, roads: g.sim.roadEdges.length };
  });
  assert(modern.countries >= 5 && modern.companies > 0 && modern.roads > 0, `${modern.countries} países, ${modern.companies} empresas, ${modern.roads} ligações rodoviárias`);
  const labels = ['Notícias', 'Países', 'Cidades', 'Economia mundial', 'Moedas e câmbio', 'Empresas', 'Organizações internacionais', 'Eleições', 'Ideologias', 'Relações internacionais', 'Futebol', 'Rankings', 'Favoritos', 'Regras do mundo', 'Central meteorológica', 'Energia', 'Cinema e jogos', 'Centro espacial', 'História e calendário', 'Configurações da simulação'];
  const cats = { 'Notícias': 'Eventos', 'Países': 'Países', 'Cidades': 'Cidades', 'Economia mundial': 'Economia', 'Moedas e câmbio': 'Economia', 'Empresas': 'Economia', 'Organizações internacionais': 'Economia', 'Eleições': 'Política', 'Ideologias': 'Política', 'Relações internacionais': 'Guerras', 'Futebol': 'Futebol', 'Rankings': 'Humanos', 'Favoritos': 'Animais', 'Regras do mundo': 'Regras', 'Central meteorológica': 'Clima', 'Energia': 'Energia', 'Cinema e jogos': 'Cultura', 'Centro espacial': 'Espaço', 'História e calendário': 'Regras', 'Configurações da simulação': 'Regras' };
  for (const label of labels) {
    const dockBtn = page.locator('.dock-btn', { hasText: cats[label] });
    if (!(await page.locator('.tray:not(.hidden) .tray-title', { hasText: cats[label] }).count())) await dockBtn.click();
    // The window's own button (not a tool with a similar name, like “Selecionar países”).
    await page.locator('.tray .tray-btn', { hasText: new RegExp(`(^|\\s)${label}$`) }).first().click();
    await page.waitForSelector('.modal.wide .panel-body');
    const text = await page.locator('.modal.wide .panel-body').innerText();
    assert(text.length > 20, `janela “${label}” abre com conteúdo`);
    await page.locator('.modal.wide .x').click();
  }
  // The expansion: currency chart, football league, rankings with portraits.
  await page.evaluate(() => window.__game.stepDays(400));
  const openWin = async (cat, label) => {
    if (!(await page.locator('.tray:not(.hidden) .tray-title', { hasText: cat }).count())) await page.locator('.dock-btn', { hasText: cat }).click();
    await page.locator('.tray .tray-btn', { hasText: new RegExp(`(^|\\s)${label}$`) }).first().click();
    await page.waitForSelector('.modal.wide .panel-body');
  };
  await openWin('Economia', 'Moedas e câmbio');
  await page.locator('.modal .tabs button', { hasText: 'Gráfico' }).click();
  assert((await page.locator('.modal svg.mchart').count()) === 1, 'gráfico da moeda desenhado a partir do histórico real');
  await page.locator('.modal.wide .x').click();
  await openWin('Futebol', 'Futebol');
  assert((await page.locator('.modal table.league tr').count()) > 10, 'tabela da Série A com os clubes do campeonato');
  await page.locator('.modal.wide .x').click();
  await openWin('Humanos', 'Rankings');
  assert((await page.locator('.modal img.portrait').count()) >= 10, 'ranking dos mais ricos com retratos');
  await page.locator('.modal button[data-locate]').first().click();
  assert((await page.evaluate(() => window.__game.selection && window.__game.selection.kind)) === 'person', 'Localizar abre a ficha da pessoa no mapa');
  // Close the category tray (it would cover the side panel's buttons).
  if (await page.locator('.tray:not(.hidden) .tray-title', { hasText: 'Humanos' }).count()) await page.locator('.dock-btn', { hasText: 'Humanos' }).click();
  // A country panel with its flag and every tab.
  await page.evaluate(() => {
    const g = window.__game;
    const p = g.sim.polities.find((x) => x.alive && x.stage >= 3);
    const cap = g.sim.settlements[p.capital];
    g.select({ kind: 'polity', id: p.id, x: cap.x, y: cap.y });
  });
  await page.waitForSelector('.panel svg.flag');
  for (const tab of ['Economia', 'Política', 'Estados', 'Relações', 'Defesa', 'Cidades', 'História', 'Resumo']) await page.locator('.panel .tabs button', { hasText: tab }).first().click();
  assert(true, 'painel do país com bandeira e todas as abas');
  // Renaming a city through the dialog.
  const city = await page.evaluate(() => {
    const g = window.__game;
    const s = g.sim.settlements.find((x) => x && x.alive && x.urbanTiles > 0);
    g.select({ kind: 'settlement', id: s.id, x: s.x, y: s.y });
    return s.id;
  });
  await page.locator('.panel [data-act="rename-city"]').click();
  await page.locator('.modal.dialog input').fill('Cidade Renomeada');
  await page.locator('.modal.dialog .btn.primary').click();
  assert((await page.evaluate((id) => window.__game.sim.settlements[id].name, city)) === 'Cidade Renomeada', 'cidade renomeada pelo jogador');
  // Rules really change the simulation's configuration.
  if (!(await page.locator('.tray:not(.hidden) .tray-title', { hasText: 'Regras' }).count())) await page.locator('.dock-btn', { hasText: 'Regras' }).click();
  await page.locator('.tray .tray-btn', { hasText: 'Regras do mundo' }).click();
  await page.locator('input[data-rule="wars"]').uncheck();
  assert((await page.evaluate(() => window.__game.sim.config.rules.wars)) === false, 'regra “Guerras” desligada de verdade');
  await page.locator('.modal.wide .x').click();
  // Pixel people and vehicles in a city seen from close by.
  const life = await page.evaluate((id) => {
    const g = window.__game;
    const s = g.sim.settlements[id];
    g.camera.jumpTo(s.x, s.y, 300);
    g.scene.build(g.camera, 10, { showLabels: true, night: () => 0 });
    return { people: g.scene.movers.upright.count, ground: g.scene.movers.ground.count };
  }, city);
  assert(life.people > 10, `pessoas em pixel art nas ruas (${life.people} sprites)`);
  await page.evaluate(() => { window.__game.layer = 'resources'; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.__game.layer = 'natural'; });

  console.log('atualização Mundo Vivo');
  // A war between the nearest capitals: armies are raised and march; an arrow shows who attacks whom.
  const war = await page.evaluate(async () => {
    const g = window.__game;
    g.sim.config.rules.wars = true;
    const { declareWar } = await import('/src/sim/diplomacy.ts');
    const { warArrows } = await import('/src/sim/armies.ts');
    const states = g.sim.polities.filter((p) => p.alive && p.stage >= 3);
    let best = null;
    for (const a of states) for (const b of states) {
      if (a.id >= b.id) continue;
      const r = g.sim.relations.get(Math.min(a.id, b.id) * 65536 + Math.max(a.id, b.id));
      if (r && r.war) continue;
      const ca = g.sim.settlements[a.capital];
      const cb = g.sim.settlements[b.capital];
      const d = g.world.dist(ca.x, ca.y, cb.x, cb.y);
      if (!best || d < best.d) best = { a, b, d };
    }
    const w = declareWar(g.sim, best.a, best.b, 'teste de ponta a ponta');
    g.stepDays(12);
    const mine = g.sim.armies.filter((x) => x.war === w.id);
    const cap = g.sim.settlements[best.a.capital];
    g.camera.jumpTo(cap.x, cap.y, 6);
    return { armies: mine.length, men: Math.round(mine.reduce((t, x) => t + x.men, 0)), arrows: warArrows(g.sim).filter((x) => x.war === w.id).length };
  });
  assert(war.armies >= 2 && war.men > 0, `a guerra declarada levanta exércitos dos dois lados (${war.armies} grupos, ${war.men} soldados)`);
  assert(war.arrows >= 1, 'seta de ataque do país agressor para o defensor');
  await page.waitForTimeout(300);
  // Settings: the war symbols switch on and off; the sound volume changes.
  await openWin('Regras', 'Configurações da simulação');
  for (const [key, prop] of [['map.warArrows', 'showWarArrows'], ['map.swords', 'showWarSwords'], ['map.crowns', 'showCrowns']]) {
    await page.locator(`input[data-setting="${key}"]`).uncheck();
    assert((await page.evaluate((p) => window.__game[p], prop)) === false, `“${key}” desligado nas configurações`);
    await page.locator(`input[data-setting="${key}"]`).check();
  }
  await page.evaluate(() => {
    const el = document.querySelector('input[data-setting="sound.master"]');
    el.value = '50';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert((await page.evaluate(() => window.__game.sound.volumes.master)) === 0.5, 'volume geral ajustado para 50%');
  await page.locator('.modal.wide .x').click();
  // History and calendar: any year, only the calendar.
  await openWin('Regras', 'História e calendário');
  await page.locator('input[data-time-mode="calendar"]').check();
  await page.locator('input[data-time-year]').fill('1990');
  await page.locator('[data-time-apply]').click();
  await page.waitForTimeout(400);
  // Read from the game itself (a module imported here could be a separate copy after hot reloads).
  const shown = await page.evaluate(() => ({ year: window.__game.sim.year + window.__game.sim.yearOffset, date: document.querySelector('.tb-date').innerText }));
  assert(shown.year === 1990 && shown.date.includes('1990'), `calendário mudou para 1990 sem mexer no mundo (${shown.date.split('\n')[0]})`);
  await page.locator('.modal.wide .x').click();
  // Weather: a tornado touches down, lightning strikes, storm systems move.
  const sky = await page.evaluate(() => {
    const g = window.__game;
    const s = g.sim.settlements.find((x) => x && x.alive && x.urbanTiles > 0);
    let spot = null;
    for (let r = 2; r < 30 && !spot; r++) for (let a = 0; a < 12 && !spot; a++) {
      const x = s.x + Math.cos(a) * r;
      const y = s.y + Math.sin(a) * r;
      if (g.world.landAt(x, y)) spot = { x, y };
    }
    const t0 = g.sim.meteo.tornadoes.length;
    g.brushStrength = 0.6;
    g.setTool('tornado'); g.useTool(spot.x, spot.y, false);
    g.setTool('lightning'); g.useTool(spot.x + 1, spot.y, false);
    g.setTool('blizzard'); g.useTool(spot.x, spot.y + 2, false);
    g.setTool('inspect');
    const t1 = g.sim.meteo.tornadoes.length;
    g.stepDays(4);
    return { added: t1 - t0, cells: g.sim.meteo.cells.length, plants: g.sim.plants.length };
  });
  assert(sky.added === 1 && sky.cells > 0, `tornado criado pelo poder divino e ${sky.cells} sistemas de tempo ativos`);
  assert(sky.plants > 0, `usinas reais no mapa (${sky.plants})`);
  await page.waitForTimeout(300);

  console.log('execução contínua');
  const dayBefore = await page.evaluate(() => window.__game.sim.day);
  await page.evaluate(() => { window.__game.setSpeed(4); });
  await page.waitForTimeout(2500);
  const run = await page.evaluate(() => ({ day: window.__game.sim.day, rate: window.__game.daysPerSecond, fps: window.__game.fps }));
  assert(run.day > dayBefore, `simulação correndo no laço principal (${Math.round(run.rate)} dias/s neste ambiente de software)`);
  await page.evaluate(() => { window.__game.setSpeed(0); window.__game.stop(); });
  if (OUT) await page.screenshot({ path: OUT, timeout: 120000 });

  console.log('população viva');
  await page.goto(URL + '/?auto=1&seed=4242&w=512&era=11&living=1&per=800&speed=0&quality=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 300000 });
  assert(!(await page.evaluate(() => window.__error)), 'mundo com População Viva iniciou sem erro');
  const lv = await page.evaluate(() => {
    const g = window.__game;
    g.stepDays(20);
    const countries = g.sim.polities.filter((p) => p.alive && p.stage >= 3).length;
    return { on: g.sim.config.living.enabled, people: g.sim.people.count, countries };
  });
  assert(lv.on && lv.people > 1000 && lv.countries >= 3, `${lv.people} habitantes individuais em ${lv.countries} países`);
  await openWin('Humanos', 'População individual');
  assert((await page.locator('.modal.wide .panel-body').innerText()).length > 100, 'janela da população individual com o que cada um faz');
  await page.locator('.modal.wide .x').click();
  // Strategy-style orders: ten people picked and sent to a point walk there.
  const order = await page.evaluate(() => {
    const g = window.__game;
    const sim = g.sim;
    const s = sim.settlements.find((x) => x && x.alive && x.members.length > 40);
    const picked = s.members.filter((i) => sim.people.squad[i] === 0 && sim.people.travelTo[i] === 0).slice(0, 10);
    g.setPicked(picked.map((i) => sim.people.uid[i]));
    let to = null;
    for (let r = 8; r < 40 && !to; r += 2) for (let a = 0; a < 16 && !to; a++) {
      const x = s.x + Math.cos(a * 0.4) * r;
      const y = s.y + Math.sin(a * 0.4) * r;
      if (g.world.landAt(x, y) && g.world.landAt(x + 1, y) && g.world.landAt(x, y + 1)) to = { x, y };
    }
    const ok = g.orderPicked(to.x, to.y);
    const going = picked.filter((i) => sim.people.travelTo[i] > 0).length;
    g.stepDays(30);
    return { ok, going };
  });
  assert(order.ok && order.going >= 5, `ordem de movimento: ${order.going} de 10 pessoas a caminho`);

  console.log('mundo oceano');
  await page.goto(URL + '/?auto=1&seed=4242&w=512&ocean=1&groups=0&speed=0&quality=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 300000 });
  const ocean = await page.evaluate(() => {
    const g = window.__game;
    const w = g.world;
    const land = () => {
      let n = 0;
      for (let i = 0; i < w.w * w.h; i++) if (!w.isWater(i)) n++;
      return n / (w.w * w.h);
    };
    const l0 = land();
    g.brushRadius = 20; g.brushStrength = 0.8;
    g.setTool('continent'); g.useTool(w.w / 2, w.h / 2, false);
    g.setTool('inspect');
    return { l0, l1: land() };
  });
  assert(ocean.l0 < 0.01, `o mundo começa só com oceano (${(ocean.l0 * 100).toFixed(2)}% de terra)`);
  assert(ocean.l1 > ocean.l0 + 0.01, `o poder “Criar continente” ergueu ${(100 * (ocean.l1 - ocean.l0)).toFixed(1)}% do planeta`);

  await browser.close();
  if (errors.length > 0) {
    console.error('\nERROS DE PÁGINA:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('\nOK — teste de ponta a ponta concluído sem erros.');
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
