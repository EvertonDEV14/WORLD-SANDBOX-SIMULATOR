// Temporary renderer harness (replaced by the real application shell).
import { Camera } from './render/Camera';
import { Renderer } from './render/Renderer';
import { DEFAULT_WORLD_PARAMS, World } from './world/World';
import { generateWorldAsync } from './world/gen/client';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const app = document.getElementById('app')!;
app.style.cssText = 'position:fixed;inset:0;background:#0b0f14';
const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
app.appendChild(canvas);
const status = document.createElement('div');
status.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:12px monospace;background:#0008;padding:4px 8px';
app.appendChild(status);

async function main(): Promise<void> {
  const params = { ...DEFAULT_WORLD_PARAMS, seed: num('seed', 777), width: num('w', 1024) };
  const t0 = performance.now();
  const buffers = await generateWorldAsync(params, (stage, f) => (status.textContent = `${stage} ${(f * 100).toFixed(0)}%`));
  const world = new World(buffers);
  const renderer = new Renderer(canvas);
  renderer.quality = num('quality', 2);
  renderer.setWorld(world);
  const cam = new Camera(world.w, world.h);
  const resize = (): void => {
    cam.setViewport(canvas.clientWidth, canvas.clientHeight);
    renderer.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
  };
  resize();
  addEventListener('resize', resize);
  cam.fit();
  if (q.has('z')) cam.jumpTo(num('x', world.w / 2), num('y', world.h / 2), num('z', 1));
  const find = q.get('find');
  if (find) {
    // Dev helper: jump to the first tile matching a description.
    const want: Record<string, (i: number) => boolean> = {
      forest: (i) => world.forest(i) > 0.8 && world.elevation[i] > 50 && world.tempMean(i) > 8 && world.tempMean(i) < 18,
      jungle: (i) => world.forest(i) > 0.9 && world.tempMean(i) > 23,
      taiga: (i) => world.forest(i) > 0.7 && world.tempMean(i) < 2,
      mountain: (i) => world.elevation[i] > 2600,
      river: (i) => world.river[i * 2 + 1] > 110 && world.tempMean(i) > 8,
      desert: (i) => world.precip(i) < 120 && world.tempMean(i) > 20 && world.elevation[i] > 0,
      coast: (i) => world.elevation[i] > 2 && world.elevation[i] < 30 && world.coastal(i) && world.tempMean(i) > 12,
      savanna: (i) => world.biome(i) === 16,
      volcano: (i) => world.volcanoes.some((v) => v.y * world.w + v.x === i),
    };
    const fn = want[find];
    const skip = num('skip', 0);
    let found = 0;
    for (let k = 0; k < world.n && fn; k++) {
      const i = (k * 7919) % world.n;
      if (fn(i) && found++ >= skip) {
        cam.jumpTo(i % world.w, Math.floor(i / world.w), num('z', 20));
        break;
      }
    }
  }
  let drag: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => (drag = { x: e.clientX, y: e.clientY }));
  addEventListener('pointerup', () => (drag = null));
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    cam.pan(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  let last = performance.now();
  let frames = 0;
  const loop = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    cam.update(dt);
    renderer.render(cam, {
      time: now / 1000,
      dayFraction: num('day', 0.5),
      yearFraction: num('year', 0.55),
      sunMix: num('sun', 0),
      mode: num('mode', 0),
      overlayAlpha: 0.8,
      cursor: null,
      select: null,
      clouds: num('clouds', 1),
      borders: 0,
      cityLight: 0.5,
    });
    frames++;
    if (frames === 3) {
      status.textContent = `ok ${(performance.now() - t0).toFixed(0)}ms zoom=${cam.zoom.toFixed(2)} frame=${(dt * 1000).toFixed(0)}ms`;
      (window as unknown as { __ready: boolean }).__ready = true;
      if (q.has('freeze')) return;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
main().catch((e) => {
  status.textContent = 'ERRO: ' + (e as Error).message;
  (window as unknown as { __error: string }).__error = String((e as Error).stack ?? e);
  console.error(e);
});
