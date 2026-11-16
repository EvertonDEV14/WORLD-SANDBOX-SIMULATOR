/**
 * Development tool: opens the game in headless Chromium and saves a screenshot.
 *   node tools/shot.cjs <out.png> "<query string>" [width] [height] [waitMs] [js to evaluate before the shot]
 */
const { chromium } = require('playwright');

(async () => {
  const [out, query = '', w = '1280', h = '720', wait = '600', script = ''] = process.argv.slice(2);
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  const url = `${process.env.WS_URL || 'http://localhost:5173'}/?${query}`;
  await page.goto(url);
  if (query.includes('auto')) {
    try {
      await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 240000 });
    } catch (e) {
      logs.push('timeout waiting for game');
    }
  }
  await page.waitForTimeout(Number(wait));
  if (script) {
    try {
      const r = await page.evaluate(script);
      if (r !== undefined) console.log('eval:', JSON.stringify(r));
    } catch (e) {
      logs.push('eval error: ' + e.message);
    }
    await page.waitForTimeout(500);
  }
  // Freeze the render loop so the software rasteriser is idle while the page is captured.
  await page.evaluate(() => { if (window.__game) window.__game.stop(); });
  await page.waitForTimeout(150);
  const err = await page.evaluate(() => window.__error || null);
  if (err) logs.push('APP ERROR: ' + err);
  await page.screenshot({ path: out, timeout: 120000 });
  for (const l of logs) console.log(l);
  await browser.close();
})();
