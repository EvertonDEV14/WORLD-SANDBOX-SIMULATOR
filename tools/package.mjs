/**
 * Builds the ready-to-play applications in Jogar/ (Portuguese: "Play"):
 *
 *   Jogar/Windows/WorldSimulator.exe         Windows 10/11 (64 bits)
 *   Jogar/macOS/World Simulator.app          macOS (Apple Silicon and Intel)
 *   Jogar/Linux/WorldSimulator               Linux (64 bits)
 *   Jogar/Navegador/WorldSimulator.html      any computer: open in Chrome, Edge or Firefox
 *   Jogar/LEIA-ME.txt                        instructions
 *
 * Each executable is a small Go program with the whole game embedded: it serves the files on
 * 127.0.0.1 and opens them in an app window of the installed browser. Requires Node (for the web
 * build) and Go (cross-compiles every platform without extra tools). Run with:
 *   npm run package
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const root = process.cwd();
const dist = join(root, 'dist');
const launcher = join(root, 'launcher');
const out = join(root, 'Jogar');
if (!existsSync(join(dist, 'index.html'))) throw new Error('Rode "npm run build" antes (dist/ não existe).');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

// ── 1. web files inside the launcher ──
rmSync(join(launcher, 'web'), { recursive: true, force: true });
cpSync(dist, join(launcher, 'web'), { recursive: true });
// Single-file copies are not needed inside the executables.
for (const f of readdirSync(join(launcher, 'web'))) if (f.endsWith('.html') && f !== 'index.html') rmSync(join(launcher, 'web', f));

// ── 2. icon (a small planet), as PNG, ICO and ICNS ──
const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c >>> 0;
}
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'ascii');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const hash = (x, y) => {
    let h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
    h ^= h >>> 13;
    return ((Math.imul(h, 1274126177) >>> 0) % 1000) / 1000;
  };
  const noise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const s = (t) => t * t * (3 - 2 * t);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * s(fx) + (c - a) * s(fy) + (a - b - c + d) * s(fx) * s(fy);
  };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const r = Math.hypot(u, v);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      if (r > 0.94) {
        raw[o + 3] = 0;
        continue;
      }
      const z = Math.sqrt(Math.max(0, 1 - (r / 0.94) ** 2));
      const lx = u / 0.94, ly = v / 0.94;
      // Continents from noise on the sphere.
      const nx = lx / (z + 0.6) * 3.2 + 7, ny = ly / (z + 0.6) * 3.2 + 3;
      const n = noise(nx, ny) * 0.6 + noise(nx * 2.1, ny * 2.1) * 0.3 + noise(nx * 4.3, ny * 4.3) * 0.1;
      const land = n > 0.52;
      let col = land ? (Math.abs(ly) > 0.78 ? [236, 240, 244] : n > 0.66 ? [150, 128, 92] : [74, 132, 70]) : [32, 94, 156];
      const light = Math.max(0.18, 0.35 + 0.75 * (-0.45 * lx - 0.55 * ly + 0.7 * z));
      col = col.map((c) => Math.min(255, c * light));
      // Atmosphere rim.
      const rim = Math.pow(1 - z, 3);
      col = col.map((c, k) => c + ([120, 180, 255][k] - c) * rim * 0.6);
      const edge = Math.min(1, (0.94 - r) * size * 0.5);
      raw[o] = col[0];
      raw[o + 1] = col[1];
      raw[o + 2] = col[2];
      raw[o + 3] = Math.round(255 * edge);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const sizes = [16, 32, 48, 256];
const pngs = sizes.map(png);
const icoHead = Buffer.alloc(6 + 16 * sizes.length);
icoHead.writeUInt16LE(0, 0);
icoHead.writeUInt16LE(1, 2);
icoHead.writeUInt16LE(sizes.length, 4);
let offset = icoHead.length;
sizes.forEach((s, k) => {
  const e = 6 + 16 * k;
  icoHead[e] = s >= 256 ? 0 : s;
  icoHead[e + 1] = s >= 256 ? 0 : s;
  icoHead.writeUInt16LE(1, e + 4);
  icoHead.writeUInt16LE(32, e + 6);
  icoHead.writeUInt32LE(pngs[k].length, e + 8);
  icoHead.writeUInt32LE(offset, e + 12);
  offset += pngs[k].length;
});
const ico = Buffer.concat([icoHead, ...pngs]);
const icnsEntry = (type, data) => {
  const h = Buffer.alloc(8);
  h.write(type, 0, 'ascii');
  h.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([h, data]);
};
const icnsBody = Buffer.concat([icnsEntry('ic07', png(128)), icnsEntry('ic08', pngs[3]), icnsEntry('ic09', png(512))]);
const icnsHead = Buffer.alloc(8);
icnsHead.write('icns', 0, 'ascii');
icnsHead.writeUInt32BE(8 + icnsBody.length, 4);
const icns = Buffer.concat([icnsHead, icnsBody]);
writeFileSync(join(launcher, 'web', 'icon.png'), pngs[3]);


// ── 3. executables ──
const go = (goos, goarch, file, extra = []) => {
  execFileSync('go', ['build', '-trimpath', '-ldflags', ['-s', '-w', ...extra].join(' '), '-o', file, '.'], {
    cwd: launcher,
    stdio: 'inherit',
    env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' },
  });
};
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'Windows'), { recursive: true });
mkdirSync(join(out, 'Linux'), { recursive: true });
mkdirSync(join(out, 'Navegador'), { recursive: true });
go('windows', 'amd64', join(out, 'Windows', 'WorldSimulator.exe'), ['-H=windowsgui']);
go('linux', 'amd64', join(out, 'Linux', 'WorldSimulator'));
chmodSync(join(out, 'Linux', 'WorldSimulator'), 0o755);
const app = join(out, 'macOS', 'World Simulator.app', 'Contents');
mkdirSync(join(app, 'MacOS'), { recursive: true });
mkdirSync(join(app, 'Resources'), { recursive: true });
go('darwin', 'arm64', join(app, 'MacOS', 'WorldSimulator-arm64'));
go('darwin', 'amd64', join(app, 'MacOS', 'WorldSimulator-amd64'));
writeFileSync(
  join(app, 'MacOS', 'WorldSimulator'),
  '#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nif [ "$(uname -m)" = "arm64" ]; then exec "$DIR/WorldSimulator-arm64" "$@"; else exec "$DIR/WorldSimulator-amd64" "$@"; fi\n',
);
for (const f of ['WorldSimulator', 'WorldSimulator-arm64', 'WorldSimulator-amd64']) chmodSync(join(app, 'MacOS', f), 0o755);
writeFileSync(join(app, 'Resources', 'icon.icns'), icns);
writeFileSync(
  join(app, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>World Simulator</string>
  <key>CFBundleDisplayName</key><string>World Simulator</string>
  <key>CFBundleIdentifier</key><string>app.worldsimulator.launcher</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleExecutable</key><string>WorldSimulator</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`,
);
writeFileSync(join(out, 'Windows', 'WorldSimulator.ico'), ico);

// ── 4. single-file version for any browser ──
execFileSync('node', [join(root, 'tools', 'singlefile.mjs'), join(out, 'Navegador', 'WorldSimulator.html'), '--local'], { stdio: 'inherit' });

// ── 5. instructions ──
writeFileSync(
  join(out, 'LEIA-ME.txt'),
  `WORLD SIMULATOR ${version}
${'='.repeat(17 + version.length)}

COMO JOGAR (sem instalar nada)

  Windows:  abra a pasta "Windows" e dê dois cliques em WorldSimulator.exe
  macOS:    abra a pasta "macOS" e dê dois cliques em "World Simulator"
  Linux:    abra a pasta "Linux" e execute WorldSimulator
  Qualquer computador: abra "Navegador/WorldSimulator.html" no Chrome, Edge ou Firefox

O jogo abre em uma janela própria. Para sair, basta fechar a janela.
Os mundos salvos ficam guardados neste computador.

PRIMEIRA VEZ

  Windows: o SmartScreen pode avisar que o aplicativo é desconhecido (ele não tem assinatura
  digital paga). Clique em "Mais informações" e depois em "Executar assim mesmo".

  macOS: se aparecer "não pode ser aberto porque é de um desenvolvedor não identificado",
  clique com o botão direito (ou Control+clique) no aplicativo e escolha "Abrir", depois
  "Abrir" novamente. Em versões novas: Ajustes do Sistema > Privacidade e Segurança >
  "Abrir Mesmo Assim".

  Linux: se o arquivo não executar, dê permissão: botão direito > Propriedades > Permitir
  executar como programa (ou, no terminal, chmod +x WorldSimulator).

REQUISITOS

  Um navegador moderno instalado (Microsoft Edge já vem no Windows 10 e 11; no macOS e no
  Linux, Chrome, Edge, Brave ou Chromium abrem o jogo em janela própria; sem eles, o jogo abre
  no navegador padrão). Placa de vídeo com suporte a WebGL 2 (praticamente todas desde 2014).
  4 GB de memória; 8 GB recomendados para planetas grandes.

COMO FUNCIONA

  O executável contém o jogo inteiro. Ao ser aberto, ele serve os arquivos do jogo somente para
  este computador (endereço 127.0.0.1, sem acesso à internet) e abre a janela. Nada é instalado
  e nada é baixado. Registro de execução: pasta WorldSimulator nos dados de aplicativos do
  usuário (launcher.log).
`,
);

const size = (p) => {
  const st = statSync(p);
  if (st.isFile()) return st.size;
  return readdirSync(p).reduce((a, f) => a + size(join(p, f)), 0);
};
for (const p of ['Windows', 'macOS', 'Linux', 'Navegador']) console.log(`${p.padEnd(10)} ${(size(join(out, p)) / 1048576).toFixed(1)} MB`);
console.log('Pronto: pasta Jogar/');
