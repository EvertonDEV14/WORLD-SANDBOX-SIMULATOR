/**
 * Packs the production build (dist/) into one self-contained HTML fragment: styles and script
 * inlined, no external requests. Used to publish a playable page on hosts that take a single file.
 *   npm run build && node tools/singlefile.mjs <out.html>
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const out = process.argv[2] ?? 'dist/world-simulator.html';
// --local: a file opened from the user's own disk (downloads and file export work there).
const local = process.argv.includes('--local');
const assets = readdirSync('dist/assets');
const css = readFileSync('dist/assets/' + assets.find((f) => f.endsWith('.css')), 'utf8');
let js = readFileSync('dist/assets/' + assets.find((f) => f.endsWith('.js')), 'utf8');
// A literal closing tag inside the script would end the inline block early.
js = js.replace(/<\/script/gi, '<\\/script');

const html = `${local ? '<!doctype html>\n<html lang="pt-BR">\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' : ''}<title>World Simulator</title>
<meta name="theme-color" content="#0b0f14">
<style>
${css}
</style>
<div id="app"></div>
${local ? '' : '<script>window.__WS_SANDBOX = true;</script>'}
<script type="module">
${js}
</script>
`;
writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} KB)`);
