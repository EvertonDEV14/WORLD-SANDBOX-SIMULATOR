/**
 * Development tool: opens the game in headless Chromium and saves screenshots.
 *   node tools/shot.cjs <out.png> "<query string>" [width] [height] [waitMs]
 */
const { chromium } = require('playwright');

(async () => {
  const [out, query = '', w = '1280', h = '720', wait = '300'] = process.argv.slice(2);
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  const url = `${process.env.WS_URL || 'http://localhost:5173'}/?${query}`;
  await page.goto(url);
  try {
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 120000 });
  } catch (e) {
    logs.push('timeout waiting for ready');
  }
  const err = await page.evaluate(() => window.__error || null);
  if (err) logs.push('APP ERROR: ' + err);
  await page.waitForTimeout(Number(wait));
  await page.screenshot({ path: out });
  for (const l of logs) console.log(l);
  await browser.close();
})();
