import { polityDisplayName } from '../sim/country';
import { officeOf, isNation } from '../sim/sandbox';
import type { Simulation } from '../sim/Simulation';
import { T, TRAITS, TRAIT_DEF_COUNT, hasTrait } from '../sim/traits';
import { esc, meter } from './dom';
import { MATERIAL_COLORS, describeGear, weaponOf } from '../sim/equipment';

/**
 * The trait editor of the person panel: pixel-art icons for the 32 traits (body and mind), the
 * person's country, town and office, and the god actions that put a person in power.
 */

// 8×8 pixel icons: a = main colour, b = accent, k = dark outline, . = empty.
const PIX: Record<number, string> = {
  [T.STRONG]: '........ .aa..aa. .aa..aa. .aabbaa. .aabbaa. .aa..aa. .aa..aa. ........',
  [T.WEAK]: '......ab .....aba ....aba. ...aba.. ..aba... .aba.... .b...... b.......',
  [T.HEALTHY]: '........ .aa..aa. abaaaaaa aaaaaaaa .aaaaaa. ..aaaa.. ...aa... ........',
  [T.FRAGILE]: '........ .aa..aa. aaab.aaa aaa.baaa .aab.aa. ..a.ba.. ...aa... ........',
  [T.LONG_LIVED]: '.kkkkkk. ..abba.. ..abba.. ...ab... ...ab... ..a..a.. ..abba.. .kkkkkk.',
  [T.IMMUNE]: '.aaaaaa. .abbbba. .abaaba. .abaaba. .abbbba. ..abba.. ...aa... ........',
  [T.FERTILE]: '...aa... ..abba.. .aabbaa. ..abba.. ...aa... ...k.... ..kk.k.. ....kk..',
  [T.STERILE]: '..aaaa.. .a....a. a....aba a...ab.a a.ab...a aba....a .a....a. ..aaaa..',
  [T.FAST]: '....aa.. ...aa... ..aa.... .abbbba. ....aa.. ...aa... ..aa.... .a......',
  [T.ATTRACTIVE]: '...aa... ...ab... aaaabaaa .aabbaa. ..abba.. .aa..aa. .a....a. ........',
  [T.TALL]: '...aa... ..abba.. .abbbba. aaabbaaa ..abba.. ..abba.. ..abba.. ..aaaa..',
  [T.HARDY]: '...a.... .a.a.a.. ..aba... aabbbaa. ..aba... .a.a.a.. ...a.... ........',
  [T.CLEVER]: '..aaaa.. .abbbba. .abbbba. .abbbba. ..abba.. ...aa... ..kkkk.. ...kk...',
  [T.DIM]: '........ ..aaa... .abbba.. aabbbbaa abbbbbba aaaaaaaa ........ ........',
  [T.HARDWORKING]: '.aaaa... .abbaa.. .aaaa... ...k.... ...k.... ...k.... ...k.... ...k....',
  [T.LAZY]: 'aaaaa... ...a.... ..a..... .a...... aaaaa... ....bbb. .....b.. ....bbb.',
  [T.BRAVE]: '......ba .....ba. ....ba.. .k.ba... ..kba... ..kk.... .k..k... k.......',
  [T.COWARD]: '...a.... ...a.... ..aba... ..aba... .abbba.. .abbba.. ..aaa... ........',
  [T.AGGRESSIVE]: '...a.... ..aa..a. ..aba.a. .abbaaa. .abbbba. .abbbba. ..abba.. ...aa...',
  [T.PEACEFUL]: '.....aaa ...aabba ..abbbba .abbbba. .abbba.. .aaaa... .k...... k.......',
  [T.AMBITIOUS]: '....aaaa ......aa .....a.a ....a... .a.a.... aba..... .a...... ........',
  [T.KIND]: '........ .aa.aa.. abaaaaa. .aaaaa.. ..aaa... k..a...k kk.....k .kkkkkk.',
  [T.CRUEL]: '......kk .....kak ....kak. ...kak.. .bkak... ..bk.... .b..b... b.......',
  [T.CHARISMATIC]: '.aaaaaa. abbbbbba ab.bb.ba abbbbbba .aaaaaa. ..aa.... .aa..... ........',
  [T.LEADER]: '........ a..a..a. aa.a.aa. aaabaaa. abababa. aaaaaaa. kkkkkkk. ........',
  [T.WISE]: '.aaaaaa. abbbbbba ab.kk.ba abbbbbba ab.kk.ba abbbbbba .aaaaaa. ........',
  [T.GREEDY]: '..aaaa.. .abbbba. abbaabba abbaabba abbaabba abbaabba .abbbba. ..aaaa..',
  [T.GENEROUS]: '..a..a.. ...aa... bbbabbbb bbbabbbb .bbabbb. .bbabbb. .bbabbb. .bbabbb.',
  [T.MAD]: '.aaaaaa. a......a a.aaaa.a a.a..a.a a.a.aa.a a.a....a a.aaaaaa ........',
  [T.DEVOUT]: '...b.... ..bab... ...b.... ..aaa... ..aaa... ..aaa... ..aaa... .kkkkk..',
  [T.CURIOUS]: '.aaaa... abbbba.. abbbba.. abbbba.. .aaaak.. .....kk. ......kk .......k',
  [T.SHY]: '..aaa... .aa..... aa...... aa...... aa...... .aa..... ..aaa... ........',
};

const icons = new Map<number, string>();

/** Data URL of a trait's pixel icon (drawn once). */
export function traitIcon(t: number): string {
  const hit = icons.get(t);
  if (hit) return hit;
  const def = TRAITS[t];
  const rows = (PIX[t] ?? '').split(' ');
  const c = document.createElement('canvas');
  c.width = 10;
  c.height = 10;
  const ctx = c.getContext('2d');
  let url = '';
  if (ctx) {
    for (let y = 0; y < 8; y++) {
      const row = rows[y] ?? '';
      for (let x = 0; x < 8; x++) {
        const ch = row[x];
        if (!ch || ch === '.') continue;
        ctx.fillStyle = ch === 'a' ? def.color[0] : ch === 'b' ? def.color[1] : '#1c1610';
        ctx.fillRect(x + 1, y + 1, 1, 1);
      }
    }
    url = c.toDataURL();
  }
  icons.set(t, url);
  return url;
}

function iconHtml(t: number, on: boolean, editable: boolean): string {
  const def = TRAITS[t];
  const tip = `${def.name} — ${def.effect}${editable ? (on ? ' (clique para remover)' : ' (clique para adicionar)') : ''}`;
  const attrs = editable ? ` data-act="trait" data-id="${t}"` : '';
  return `<button class="trait${on ? ' on' : ''}${editable ? ' edit' : ''}" title="${esc(tip)}"${attrs}><img src="${traitIcon(t)}" alt=""><span>${esc(def.name)}</span></button>`;
}

/** Top of a living person's profile: species, country, town, office, traits and god actions. */
export function personGodHtml(sim: Simulation, uid: number, editing: boolean): string {
  const p = sim.people;
  const i = p.slotOf(uid);
  if (i < 0) return '';
  const s = sim.settlements[p.settlement[i]];
  const pol = s ? sim.polities[s.polity] : null;
  const nation = pol && pol.alive && isNation(sim, pol);
  const office = officeOf(sim, uid);
  const health = p.health[i];
  const rows: [string, string][] = [
    ['Espécie', 'Humano'],
    ['País', pol && pol.alive ? `<a class="link" data-polity="${pol.id}">${esc(polityDisplayName(pol))}</a>${nation ? '' : ' <span class="note">(comunidade, ainda não é nação)</span>'}` : 'Sem país'],
    ['Cidade', s ? `<a class="link" data-settlement="${s.id}">${esc(s.name)}</a>` : '—'],
    ['Cargo político', office ? `<b>${esc(office)}</b>` : 'Nenhum'],
    ['Saúde', `${health}%${meter(health / 100)}`],
  ];
  const gear = describeGear(p, i);
  const w = weaponOf(p, i);
  const swatch = (tier: number): string => (tier > 0 ? `<i class="swatch" style="background:rgb(${MATERIAL_COLORS[tier].join(',')})"></i>` : '');
  rows.push(['Ferramenta', swatch(p.gear[i * 3]) + esc(gear.tool)], ['Arma', swatch(w.tier) + esc(gear.weapon)], ['Armadura', esc(gear.armor)]);
  let html = '<dl class="kv">' + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('') + '</dl>';

  // Traits, WorldBox-style: body and mind.
  let body = 0;
  let mind = 0;
  for (let t = 0; t < TRAIT_DEF_COUNT; t++) {
    if (!hasTrait(p, i, t)) continue;
    if (TRAITS[t].body) body++;
    else mind++;
  }
  const bodyTotal = TRAITS.filter((d) => d.body).length;
  const mindTotal = TRAIT_DEF_COUNT - bodyTotal;
  html += `<div class="sec trait-head">Traços <button class="btn small${editing ? ' active' : ''}" data-act="edit-traits">${editing ? 'Concluir edição' : 'Editar traços'}</button></div>`;
  for (const isBody of [true, false]) {
    const list = TRAITS.filter((d) => d.body === isBody);
    const owned = list.filter((d) => hasTrait(p, i, d.id));
    html += `<div class="trait-group"><small>${isBody ? 'Corpo' : 'Mente'} ${isBody ? body : mind}/${isBody ? bodyTotal : mindTotal}</small><div class="traits${editing ? ' editing' : ''}">`;
    if (editing) html += list.map((d) => iconHtml(d.id, hasTrait(p, i, d.id), true)).join('');
    else html += owned.length > 0 ? owned.map((d) => iconHtml(d.id, true, false)).join('') : '<span class="note">Nenhum traço marcante.</span>';
    html += '</div></div>';
  }
  if (editing) html += '<p class="note">Cada traço muda de verdade o comportamento: trabalho, saúde, filhos, amizades, liderança e, no governo, as decisões do país. Traços opostos se substituem.</p>';

  // Power: make this person the head of any country.
  const options: string[] = [];
  const seen = new Set<number>();
  if (pol && pol.alive) {
    options.push(`<option value="${pol.id}">${esc(polityDisplayName(pol))}</option>`);
    seen.add(pol.id);
  }
  const nations = sim.polities.filter((o) => o.alive && !seen.has(o.id) && isNation(sim, o));
  nations.sort((a, b) => b.settlements.length - a.settlements.length);
  for (const o of nations.slice(0, 80)) options.push(`<option value="${o.id}">${esc(polityDisplayName(o))}</option>`);
  html += '<div class="sec">Poder</div>';
  if (options.length > 0) {
    html += `<div class="actions ruler-actions"><select data-act="ruler-target">${options.join('')}</select><button class="btn small" data-act="make-ruler">Tornar governante</button>`;
    if (office) html += `<button class="btn small danger" data-act="remove-ruler">Remover do cargo</button>`;
    html += '</div>';
  } else html += '<p class="note">Ainda não há países no mundo.</p>';
  return html;
}
