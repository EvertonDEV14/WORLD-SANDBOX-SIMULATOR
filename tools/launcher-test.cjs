/**
 * End-to-end test of the packaged desktop launcher (Linux build):
 * starts Jogar/Linux/WorldSimulator, opens the game it serves in Chromium, checks that a world
 * starts, closes the window and verifies that the launcher exits by itself.
 *   node tools/launcher-test.cjs [screenshot.png]
 */
const { spawn } = require('child_process');
const { chromium } = require('playwright');

(async () => {
  const shot = process.argv[2] || 'launcher-test.png';
  const env = { ...process.env, PATH: '/usr/bin:/bin', XDG_DATA_HOME: require('os').tmpdir() + '/ws-launcher-test' };
  const proc = spawn('Jogar/Linux/WorldSimulator', [], { env });
  let exited = null;
  proc.on('exit', (code) => (exited = code));
  let out = '';
  proc.stdout.on('data', (d) => (out += d));
  proc.stderr.on('data', (d) => (out += d));
  await new Promise((r) => setTimeout(r, 1500));
  const m = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(out);
  if (!m) throw new Error('launcher did not report its address:\n' + out);
  const url = m[0];
  console.log('launcher serving at', url);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + '?auto=1&seed=4242&w=1024&era=10&speed=0');
  await page.waitForFunction(() => window.__game || window.__error, null, { timeout: 300000 });
  const info = await page.evaluate(() => {
    const g = window.__game;
    return g ? { year: g.sim.year, countries: g.sim.polities.filter((p) => p.alive && p.stage >= 3).length, pop: Math.round(g.sim.totalPopulation()) } : { error: window.__error };
  });
  console.log('game:', JSON.stringify(info));
  await page.evaluate(() => window.__game && window.__game.stop());
  await page.screenshot({ path: shot });
  // Leaving the page is what closing the window does (the page says goodbye to the launcher).
  await page.goto('about:blank');
  await page.close();
  await browser.close();
  const t0 = Date.now();
  while (exited === null && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 250));
  console.log(exited === null ? 'FAIL: launcher still running after the window closed' : `launcher exited by itself after ${((Date.now() - t0) / 1000).toFixed(1)} s (code ${exited})`);
  if (errors.length) console.log('page errors:', errors.join('\n'));
  if (exited === null) proc.kill();
  process.exit(exited === null || info.error || errors.length ? 1 : 0);
})();
