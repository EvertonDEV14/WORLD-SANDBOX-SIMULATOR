import { hashFloat } from '../core/rng';
import { DAYS_PER_YEAR } from '../sim/Clock';
import { PFlag } from '../sim/People';
import { RANKINGS, netWorth, ranking } from '../sim/rankings';
import type { Simulation } from '../sim/Simulation';
import { eraOf } from '../sim/tech';
import { Sex, jobName } from '../sim/types';
import { AgeClass, HAIR_COLORS, Mat, Outfit, SKIN_TONES, buildPixelAtlas, outfitFor } from '../render/pixelart';
import { outfitColors } from '../app/Movers';
import { esc } from './dom';
import { flagSvg } from './flags';

/**
 * The rankings window: the world's people ordered by wealth, strength, influence, intellect, age,
 * political power, leadership, business, exploration, war and property — each with a pixel-art
 * portrait (the same figure the map shows), and a button that finds them on the map.
 */

const portraits = new Map<string, string>();

/** Pixel-art portrait of a person (data URL), drawn from the sprite atlas with their colours. */
export function portraitUrl(sim: Simulation, i: number): string {
  if (typeof document === 'undefined') return '';
  const p = sim.people;
  const age = (sim.day - p.birthDay[i]) / DAYS_PER_YEAR;
  const female = p.sex[i] === Sex.FEMALE;
  const s = sim.settlements[p.settlement[i]];
  const era = s ? eraOf(s.tech) : 0;
  const ageClass = age < 13 ? AgeClass.CHILD : age >= 64 ? AgeClass.ELDER : female ? AgeClass.WOMAN : AgeClass.MAN;
  const outfit = age < 6 ? (era <= 2 ? Outfit.PRIMITIVE : era >= 10 ? Outfit.CASUAL : Outfit.TUNIC) : outfitFor(p.job[i], era, (p.flags[i] & PFlag.RULER) !== 0, female);
  const uid = p.uid[i];
  const key = `${uid}:${ageClass}:${outfit}:${age >= 58 ? 1 : 0}`;
  const hit = portraits.get(key);
  if (hit) return hit;
  const atlas = buildPixelAtlas();
  const body = atlas.rects.get(`body:${ageClass}:${outfit}:0`);
  const hair = atlas.rects.get(`hair:${ageClass === AgeClass.CHILD ? 0 : 1}:${p.look[i * 4 + 2] & 7}`);
  if (!body) return '';
  const [c1, c2] = outfitColors(outfit, hashFloat(uid, 1, 81), hashFloat(uid, 2, 81));
  const skin = SKIN_TONES[p.look[i * 4] & 7];
  const hc = age >= 72 ? HAIR_COLORS[7] : age >= 58 ? HAIR_COLORS[6] : HAIR_COLORS[p.look[i * 4 + 1] & 7];
  const W = body.w;
  const H = body.h;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(W, H);
  const lin = (v: number): number => Math.pow(v / 255, 2.2);
  const out = (v: number): number => Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
  const paint = (r: { x: number; y: number; w: number; h: number }): void => {
    for (let y = 0; y < r.h && y < H; y++) {
      for (let x = 0; x < r.w && x < W; x++) {
        const o = ((r.y + y) * 512 + r.x + x) * 4;
        if (atlas.material[o + 3] === 0) continue;
        const mat = atlas.material[o];
        const shade = (atlas.material[o + 1] * 255) / 200 / 255;
        let col: [number, number, number];
        if (mat === Mat.SKIN) col = [skin[0], skin[1], skin[2]];
        else if (mat === Mat.HAIR) col = [hc[0], hc[1], hc[2]];
        else if (mat === Mat.PRIMARY) col = [c1[0] * 255, c1[1] * 255, c1[2] * 255];
        else if (mat === Mat.SECONDARY) col = [c2[0] * 255, c2[1] * 255, c2[2] * 255];
        else col = [atlas.color[o], atlas.color[o + 1], atlas.color[o + 2]];
        const d = (y * W + x) * 4;
        const k = mat === Mat.FIXED || mat === Mat.EMISSIVE ? 1 : shade;
        img.data[d] = out(lin(col[0]) * k);
        img.data[d + 1] = out(lin(col[1]) * k);
        img.data[d + 2] = out(lin(col[2]) * k);
        img.data[d + 3] = 255;
      }
    }
  };
  paint(body);
  if (hair) paint(hair);
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  portraits.set(key, url);
  if (portraits.size > 3000) portraits.clear();
  return url;
}

export function rankingsWindowHtml(sim: Simulation, filter: string): { tabs: string[]; html: string } {
  const m = /^rank:([a-z]+)$/.exec(filter);
  const id = m && RANKINGS.some((r) => r.id === m[1]) ? m[1] : RANKINGS[0].id;
  const def = RANKINGS.find((r) => r.id === id)!;
  const p = sim.people;
  let html = `<div class="chips">${RANKINGS.map((r) => `<button class="chip${r.id === id ? ' on' : ''}" data-win-filter="rank:${r.id}">${esc(r.label)}</button>`).join('')}</div>`;
  html += `<p class="note">${esc(def.desc)} A lista muda com o mundo: é recalculada a cada dia.</p>`;
  const rows = ranking(sim, id, 50);
  if (rows.length === 0) return { tabs: [], html: html + '<p class="note">Ninguém se encaixa neste ranking por enquanto.</p>' };
  // Net worth of everyone listed (same estimate as the wealth ranking).
  const avg = new Map<number, number>();
  const sum = new Map<number, [number, number]>();
  for (let i = 0; i < p.hi; i++) {
    if (!p.alive[i]) continue;
    const s = sim.settlements[p.settlement[i]];
    const c = s ? s.polity : -1;
    const a = sum.get(c) ?? [0, 0];
    a[0] += p.wealth[i];
    a[1]++;
    sum.set(c, a);
  }
  for (const [k, [w, n]] of sum) avg.set(k, w / Math.max(1, n));
  const equity = new Map<number, number>();
  for (const c of sim.companies) {
    if (!c.alive || c.state) continue;
    if (c.ceo) equity.set(c.ceo, (equity.get(c.ceo) ?? 0) + c.marketValue * 0.03);
    if (c.founder) equity.set(c.founder, (equity.get(c.founder) ?? 0) + c.marketValue * 0.2);
  }
  const money = (v: number): string => (v >= 1e9 ? `Int$ ${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi` : v >= 1e6 ? `Int$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : `Int$ ${Math.round(v / 1e3).toLocaleString('pt-BR')} mil`);
  const extra = def.metric !== 'Patrimônio';
  html += `<table class="tbl rank"><tr><th>#</th><th></th><th>Nome</th><th class="r">Idade</th><th>País</th><th>Cidade</th><th>Profissão</th><th class="r">Patrimônio</th>${extra ? `<th class="r">${esc(def.metric)}</th>` : ''}<th></th></tr>`;
  rows.forEach((r, k) => {
    const i = r.slot;
    if (!p.alive[i] || p.uid[i] !== r.uid) return;
    const s = sim.settlements[p.settlement[i]];
    const pol = s ? sim.polities[s.polity] : null;
    const age = Math.floor((sim.day - p.birthDay[i]) / DAYS_PER_YEAR);
    const era = s ? eraOf(s.tech) : 0;
    const job = jobName(p.job[i], p.sex[i] === Sex.FEMALE, era);
    const worth = netWorth(sim, i, avg, equity);
    const img = portraitUrl(sim, i);
    html += `<tr><td>${k + 1}</td><td>${img ? `<img class="portrait" src="${img}" alt="">` : ''}</td><td><a class="link" data-person="${r.uid}">${esc(sim.personName(i))}</a></td><td class="r">${age}</td><td>${pol ? `<a class="link" data-polity="${pol.id}">${flagSvg(pol.flag, 16, 11)} ${esc(pol.name)}</a>` : '—'}</td><td>${s ? `<a class="link" data-settlement="${s.id}">${esc(s.name)}</a>` : '—'}</td><td>${esc(job)}</td><td class="r">${money(worth)}</td>${extra ? `<td class="r">${esc(r.text)}</td>` : ''}<td><button class="btn tiny" data-person="${r.uid}" data-locate="1">Localizar</button></td></tr>`;
  });
  html += '</table>';
  return { tabs: [], html };
}
