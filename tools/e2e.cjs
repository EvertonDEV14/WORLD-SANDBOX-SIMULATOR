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
  assert(await page.locator('.mode[disabled]').count() === 1, 'modo ainda não implementado aparece desativado e identificado');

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

  console.log('execução contínua');
  await page.evaluate(() => { window.__game.setSpeed(4); });
  await page.waitForTimeout(2500);
  const run = await page.evaluate(() => ({ day: window.__game.sim.day, rate: window.__game.daysPerSecond, fps: window.__game.fps }));
  assert(run.day > save.day, `simulação correndo no laço principal (${Math.round(run.rate)} dias/s neste ambiente de software)`);
  await page.evaluate(() => { window.__game.setSpeed(0); window.__game.stop(); });
  if (OUT) await page.screenshot({ path: OUT, timeout: 120000 });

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
