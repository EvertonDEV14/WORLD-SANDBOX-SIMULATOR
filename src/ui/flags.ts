import type { FlagDesign } from '../sim/country';

/**
 * Country flags, drawn from their design (pattern, three colours, emblem): as SVG for the
 * interface and on a 2D canvas next to the country names on the map.
 */

const rgb = (c: readonly number[]): string => `rgb(${c[0]},${c[1]},${c[2]})`;

function emblemPath(kind: number, cx: number, cy: number, r: number): string {
  switch (kind) {
    case 1: {
      // Five-pointed star.
      let d = '';
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rr = k % 2 === 0 ? r : r * 0.42;
        d += `${k === 0 ? 'M' : 'L'}${(cx + Math.cos(a) * rr).toFixed(2)},${(cy + Math.sin(a) * rr).toFixed(2)}`;
      }
      return d + 'Z';
    }
    case 2:
      return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
    case 3: {
      let d = `M${cx - r * 0.5},${cy}a${r * 0.5},${r * 0.5} 0 1,0 ${r},0a${r * 0.5},${r * 0.5} 0 1,0 ${-r},0`;
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        const a1 = a - 0.12;
        const a2 = a + 0.12;
        d += `M${(cx + Math.cos(a1) * r * 0.62).toFixed(2)},${(cy + Math.sin(a1) * r * 0.62).toFixed(2)}L${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}L${(cx + Math.cos(a2) * r * 0.62).toFixed(2)},${(cy + Math.sin(a2) * r * 0.62).toFixed(2)}Z`;
      }
      return d;
    }
    case 4:
      return `M${cx},${cy - r}L${cx + r * 0.8},${cy}L${cx},${cy + r}L${cx - r * 0.8},${cy}Z`;
    case 5:
      return `M${cx - r * 0.25},${cy - r}h${r * 0.5}v${r * 0.75}h${r * 0.75}v${r * 0.5}h${-r * 0.75}v${r * 0.75}h${-r * 0.5}v${-r * 0.75}h${-r * 0.75}v${-r * 0.5}h${r * 0.75}Z`;
    case 6:
      return `M${cx + r * 0.3},${cy - r}a${r},${r} 0 1,0 0,${2 * r}a${r * 0.78},${r * 0.78} 0 1,1 0,${-2 * r}Z`;
    case 7:
      return `M${cx - r * 0.7},${cy + r}v${-r * 1.4}h${r * 0.35}v${r * 0.3}h${r * 0.35}v${-r * 0.3}h${r * 0.35}v${r * 0.3}h${r * 0.35}v${-r * 0.3}h${r * 0.3}v${r * 1.4}Z`;
    case 8:
      return `M${cx},${cy - r}C${cx + r},${cy - r * 0.3} ${cx + r * 0.6},${cy + r * 0.7} ${cx},${cy + r}C${cx - r * 0.6},${cy + r * 0.7} ${cx - r},${cy - r * 0.3} ${cx},${cy - r}Z`;
    default:
      return '';
  }
}

/** SVG markup of a flag (3:2). */
export function flagSvg(f: FlagDesign, w = 36, h = 24): string {
  const [a, b, c] = [rgb(f.colors[0]), rgb(f.colors[1] ?? f.colors[0]), rgb(f.colors[2] ?? f.colors[0])];
  const W = 30;
  const H = 20;
  let body = '';
  let ex = W / 2;
  let ey = H / 2;
  let er = 4.2;
  switch (f.pattern) {
    case 0:
      body = `<rect width="30" height="20" fill="${a}"/><rect y="6.67" width="30" height="6.66" fill="${b}"/><rect y="13.33" width="30" height="6.67" fill="${c}"/>`;
      break;
    case 1:
      body = `<rect width="30" height="20" fill="${a}"/><rect x="10" width="10" height="20" fill="${b}"/><rect x="20" width="10" height="20" fill="${c}"/>`;
      break;
    case 2:
      body = `<rect width="30" height="10" fill="${a}"/><rect y="10" width="30" height="10" fill="${b}"/>`;
      break;
    case 3:
      body = `<rect width="15" height="20" fill="${a}"/><rect x="15" width="15" height="20" fill="${b}"/>`;
      break;
    case 4:
      body = `<rect width="30" height="20" fill="${a}"/><rect x="8" width="4" height="20" fill="${b}"/><rect y="8" width="30" height="4" fill="${b}"/><rect x="9" width="2" height="20" fill="${c}"/><rect y="9" width="30" height="2" fill="${c}"/>`;
      ex = 22;
      er = 3;
      break;
    case 5:
      body = `<rect width="30" height="20" fill="${a}"/><rect width="13" height="10" fill="${b}"/>`;
      ex = 6.5;
      ey = 5;
      er = 3.2;
      break;
    case 6:
      body = `<rect width="30" height="20" fill="${a}"/><path d="M0,20L30,0V20Z" fill="${b}"/><path d="M0,17L25.5,0H30L0,20Z" fill="${c}"/>`;
      break;
    case 7:
      body = `<rect width="30" height="20" fill="${a}"/><circle cx="15" cy="10" r="6" fill="${b}"/>`;
      er = 3.6;
      break;
    case 8:
      body = `<rect width="30" height="20" fill="${b}"/><rect x="3" y="3" width="24" height="14" fill="${a}"/>`;
      break;
    case 9:
      body = `<rect width="30" height="20" fill="${a}"/><rect y="10" width="30" height="10" fill="${c}"/><path d="M0,0L13,10L0,20Z" fill="${b}"/>`;
      ex = 4.5;
      er = 2.8;
      break;
    case 10:
      body = `<rect width="15" height="10" fill="${a}"/><rect x="15" width="15" height="10" fill="${b}"/><rect y="10" width="15" height="10" fill="${b}"/><rect x="15" y="10" width="15" height="10" fill="${a}"/>`;
      break;
    default:
      body = `<rect width="30" height="20" fill="${a}"/>` + [2, 6, 10, 14, 18].map((y) => `<rect y="${y}" width="30" height="2" fill="${b}"/>`).join('');
      break;
  }
  const em = f.emblem > 0 ? `<path d="${emblemPath(f.emblem, ex, ey, er)}" fill="${rgb(f.emblemColor)}" fill-rule="evenodd"/>` : '';
  return `<svg class="flag" width="${w}" height="${h}" viewBox="0 0 30 20" preserveAspectRatio="none">${body}${em}<rect width="30" height="20" fill="none" stroke="rgba(0,0,0,.35)" stroke-width=".6"/></svg>`;
}

const cache = new Map<string, HTMLImageElement>();

/** A flag as an image for canvas drawing (cached per design). */
export function flagImage(f: FlagDesign): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const key = JSON.stringify(f);
  let img = cache.get(key);
  if (!img) {
    img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(flagSvg(f, 60, 40).replace('<svg class="flag"', '<svg xmlns="http://www.w3.org/2000/svg"'));
    cache.set(key, img);
    if (cache.size > 300) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}
