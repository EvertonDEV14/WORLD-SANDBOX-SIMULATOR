import { DEPOSITS, Deposit } from '../world/resources';
/**
 * Pixel art, drawn by code.
 *
 * Every sprite of people, animals and vehicles is painted here into two 512×512 atlases at start-up
 * (no image files): a colour atlas with the fixed colours (eyes, shoes, glass, tools…) and a
 * material atlas telling the shader which pixels take a per-instance colour — skin, hair,
 * clothes, an animal's coat, a car's paint. One sprite therefore serves every skin tone, hair
 * colour, uniform and paint job.
 */

export const ATLAS = 512;
export const CELL = 16;

/** Materials (R channel of the material atlas). 0 = fixed colour from the colour atlas. */
export const Mat = { FIXED: 0, SKIN: 1, HAIR: 2, PRIMARY: 3, SECONDARY: 4, EMISSIVE: 5 } as const;

/** Outfits: what people wear, by occupation and era. */
export const Outfit = {
  PRIMITIVE: 0,
  TUNIC: 1,
  FARMER: 2,
  WORKER: 3,
  BUILDER: 4,
  DOCTOR: 5,
  TEACHER: 6,
  POLICE: 7,
  SOLDIER: 8,
  SUIT: 9,
  SCIENTIST: 10,
  STUDENT: 11,
  DRIVER: 12,
  MERCHANT: 13,
  CASUAL: 14,
  ELDER: 15,
  NOBLE: 16,
  ARMOR: 17,
} as const;
export const OUTFIT_COUNT = 18;
export const FRAMES = 3;
/** Age classes of human sprites. */
export const AgeClass = { CHILD: 0, MAN: 1, WOMAN: 2, ELDER: 3 } as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PixelAtlas {
  color: Uint8Array;
  material: Uint8Array;
  /** Cell rectangles (atlas pixels) by sprite name. */
  rects: Map<string, Rect>;
}

type RGB = [number, number, number];

const SHOE: RGB = [52, 40, 32];
const EYE: RGB = [24, 22, 26];
const WHITE: RGB = [236, 236, 230];
const WOOD: RGB = [120, 84, 50];
const METAL: RGB = [150, 154, 160];
const GLASS: RGB = [120, 170, 205];
const DARK: RGB = [40, 40, 44];
const RED: RGB = [200, 40, 36];
const YELLOW: RGB = [236, 196, 48];
const GOLD: RGB = [232, 188, 60];

class Painter {
  color = new Uint8Array(ATLAS * ATLAS * 4);
  material = new Uint8Array(ATLAS * ATLAS * 4);
  rects = new Map<string, Rect>();
  private nextX = 0;
  private nextY = 0;
  private rowH = 0;
  ox = 0;
  oy = 0;
  flip = false;
  w = CELL;

  /** Rows of the atlas used so far. */
  used(): number {
    return this.nextY + this.rowH;
  }

  /** Reserves a w×h cell and makes it the drawing target. */
  begin(name: string, w = CELL, h = CELL): void {
    if (this.nextX + w > ATLAS) {
      this.nextX = 0;
      this.nextY += this.rowH;
      this.rowH = 0;
    }
    this.ox = this.nextX;
    this.oy = this.nextY;
    this.w = w;
    this.rects.set(name, { x: this.nextX, y: this.nextY, w, h });
    this.nextX += w;
    this.rowH = Math.max(this.rowH, h);
  }

  /** Paints a pixel with a material (shade 0..255, 200 = base) or a fixed colour. */
  px(x: number, y: number, mat: number, shade = 200, rgb: RGB = [0, 0, 0]): void {
    if (x < 0 || y < 0 || x >= this.w) return;
    const ax = this.ox + (this.flip ? this.w - 1 - x : x);
    const ay = this.oy + y;
    if (ax >= ATLAS || ay >= ATLAS) return;
    const o = (ay * ATLAS + ax) * 4;
    this.material[o] = mat;
    this.material[o + 1] = shade;
    this.material[o + 3] = 255;
    this.color[o] = rgb[0];
    this.color[o + 1] = rgb[1];
    this.color[o + 2] = rgb[2];
    this.color[o + 3] = 255;
  }

  rect(x: number, y: number, w: number, h: number, mat: number, shade = 200, rgb?: RGB): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, mat, shade, rgb);
  }

  fixed(x: number, y: number, rgb: RGB): void {
    this.px(x, y, Mat.FIXED, 200, rgb);
  }

  fixedRect(x: number, y: number, w: number, h: number, rgb: RGB): void {
    this.rect(x, y, w, h, Mat.FIXED, 200, rgb);
  }

  clear(x: number, y: number): void {
    const ax = this.ox + (this.flip ? this.w - 1 - x : x);
    const ay = this.oy + y;
    const o = (ay * ATLAS + ax) * 4;
    this.material[o + 3] = 0;
    this.color[o + 3] = 0;
  }
}

// ───────────────────────────── people ─────────────────────────────

interface BodyGeo {
  /** Top row of the head. */
  head: number;
  headW: number;
  torso: number;
  torsoH: number;
  legs: number;
  legH: number;
  left: number;
  width: number;
}

function geometry(age: number): BodyGeo {
  if (age === AgeClass.CHILD) return { head: 5, headW: 4, torso: 9, torsoH: 3, legs: 12, legH: 3, left: 5, width: 6 };
  return { head: 1, headW: 5, torso: 6, torsoH: 5, legs: 11, legH: 4, left: 4, width: 8 };
}

/** One human body (without hair) in an outfit and walking frame. */
function drawBody(P: Painter, age: number, outfit: number, frame: number): void {
  const g = geometry(age);
  const female = age === AgeClass.WOMAN;
  const cx = 7; // centre column (between 7 and 8)
  const hx = age === AgeClass.CHILD ? 6 : 5;
  // ── head ──
  P.rect(hx, g.head, g.headW, g.head + 4 - g.head + (age === AgeClass.CHILD ? 0 : 0), Mat.SKIN, 205);
  P.rect(hx, g.head + 3, g.headW, 1, Mat.SKIN, 185);
  P.fixed(hx + 1, g.head + 2, EYE);
  P.fixed(hx + g.headW - 2, g.head + 2, EYE);
  // neck
  P.px(cx, g.torso - 1 + (age === AgeClass.CHILD ? 0 : 0), Mat.SKIN, 170);
  // ── torso and arms ──
  const tL = g.left + 1;
  const tW = g.width - 2;
  const top = (shade: number): void => P.rect(tL, g.torso, tW, g.torsoH, Mat.PRIMARY, shade);
  top(200);
  P.rect(tL, g.torso + g.torsoH - 1, tW, 1, Mat.PRIMARY, 170);
  // Arms swing with the walk.
  const swing = frame === 1 ? 1 : frame === 2 ? -1 : 0;
  const armH = g.torsoH - 1;
  P.rect(g.left, g.torso + 1 + Math.max(0, swing), 1, armH, Mat.PRIMARY, 175);
  P.rect(g.left + g.width - 1, g.torso + 1 + Math.max(0, -swing), 1, armH, Mat.PRIMARY, 175);
  P.px(g.left, g.torso + 1 + armH + Math.max(0, swing), Mat.SKIN, 190);
  P.px(g.left + g.width - 1, g.torso + 1 + armH + Math.max(0, -swing), Mat.SKIN, 190);
  // ── legs ──
  const lH = g.legH;
  const lLeg = frame === 1 ? lH - 1 : lH;
  const rLeg = frame === 2 ? lH - 1 : lH;
  const legL = cx - 2;
  const legR = cx + 1;
  const bottomMat = outfit === Outfit.PRIMITIVE ? Mat.SKIN : Mat.SECONDARY;
  P.rect(legL, g.legs, 2, lLeg, bottomMat, 195);
  P.rect(legR, g.legs, 2, rLeg, bottomMat, 180);
  // Shoes.
  const shoe = outfit === Outfit.PRIMITIVE ? null : SHOE;
  if (shoe) {
    P.fixedRect(legL, g.legs + lLeg, 2, 1, shoe);
    P.fixedRect(legR, g.legs + rLeg, 2, 1, shoe);
  } else {
    P.rect(legL, g.legs + lLeg, 2, 1, Mat.SKIN, 160);
    P.rect(legR, g.legs + rLeg, 2, 1, Mat.SKIN, 160);
  }
  // Skirts and long garments.
  if ((female && (outfit === Outfit.TEACHER || outfit === Outfit.CASUAL || outfit === Outfit.ELDER || outfit === Outfit.MERCHANT)) || outfit === Outfit.TUNIC || outfit === Outfit.NOBLE) {
    const mat = outfit === Outfit.TUNIC || outfit === Outfit.NOBLE ? Mat.PRIMARY : Mat.SECONDARY;
    P.rect(tL - (outfit === Outfit.NOBLE ? 1 : 0), g.legs, tW + (outfit === Outfit.NOBLE ? 2 : 0), outfit === Outfit.NOBLE ? lH : 2, mat, 185);
  }

  // ── outfit details ──
  const t = g.torso;
  switch (outfit) {
    case Outfit.PRIMITIVE:
      // Fur wrap: uneven lower edge, one bare shoulder.
      P.px(tL, t, Mat.SKIN, 190);
      P.px(tL + tW - 1, t + g.torsoH - 1, Mat.PRIMARY, 150);
      P.rect(tL, g.legs, tW, 1, Mat.PRIMARY, 160);
      break;
    case Outfit.TUNIC:
      P.rect(tL, t + 2, tW, 1, Mat.FIXED, 200, WOOD); // belt
      break;
    case Outfit.FARMER:
      // Straw hat, overall bib.
      P.fixedRect(hxHat(age) - 1, g.head - 1, g.headW + 2, 1, [214, 186, 110]);
      P.fixedRect(hxHat(age), g.head - 2, g.headW, 1, [196, 168, 96]);
      P.rect(cx - 1, t + 1, 3, g.torsoH - 1, Mat.SECONDARY, 190);
      break;
    case Outfit.WORKER:
      P.rect(cx - 1, t + 1, 3, g.torsoH - 1, Mat.SECONDARY, 190);
      P.fixedRect(hxHat(age), g.head - 1, g.headW, 1, [70, 90, 130]);
      break;
    case Outfit.BUILDER:
      P.fixedRect(hxHat(age), g.head - 1, g.headW, 2, YELLOW);
      P.fixedRect(tL, t + 1, tW, 1, [236, 120, 40]);
      P.fixedRect(tL, t + 3, tW, 1, [236, 120, 40]);
      break;
    case Outfit.DOCTOR:
    case Outfit.SCIENTIST:
      // White coat open over the clothes.
      P.fixedRect(tL, t, 2, g.torsoH + 2, WHITE);
      P.fixedRect(tL + tW - 2, t, 2, g.torsoH + 2, WHITE);
      P.fixedRect(g.left, t + 1, 1, g.torsoH - 1, WHITE);
      P.fixedRect(g.left + g.width - 1, t + 1, 1, g.torsoH - 1, WHITE);
      if (outfit === Outfit.DOCTOR) P.fixed(cx, t + 2, [70, 160, 140]);
      else {
        P.fixed(hx + 1, g.head + 2, [180, 200, 220]);
        P.fixed(hx + g.headW - 2, g.head + 2, [180, 200, 220]);
      }
      break;
    case Outfit.TEACHER:
      P.fixed(cx - 1, t, [236, 236, 230]);
      P.fixed(cx + 1, t, [236, 236, 230]);
      break;
    case Outfit.POLICE:
      P.fixedRect(hxHat(age), g.head - 1, g.headW, 1, [30, 40, 70]);
      P.fixed(hxHat(age) + 2, g.head - 1, GOLD);
      P.fixed(tL + 1, t + 1, GOLD);
      P.rect(tL, t + 3, tW, 1, Mat.FIXED, 200, DARK);
      break;
    case Outfit.SOLDIER:
      P.fixedRect(hxHat(age) - 1, g.head - 1, g.headW + 2, 2, [86, 96, 64]);
      P.fixed(tL + 2, t + 1, [70, 80, 52]);
      P.fixed(tL + 4, t + 3, [70, 80, 52]);
      P.rect(tL, t + 3, tW, 1, Mat.FIXED, 200, [60, 50, 40]);
      break;
    case Outfit.ARMOR:
      P.fixedRect(hxHat(age) - 1, g.head - 1, g.headW + 2, 2, METAL);
      P.fixedRect(tL, t, tW, g.torsoH - 1, METAL);
      P.fixed(cx, t + 1, [200, 200, 205]);
      P.fixedRect(g.left + g.width, t, 1, g.torsoH + 3, [190, 190, 196]); // spear
      break;
    case Outfit.SUIT:
      // Shirt and tie.
      P.fixedRect(cx - 1, t, 3, 2, WHITE);
      P.fixed(cx, t, RED);
      P.fixed(cx, t + 1, RED);
      P.fixed(cx, t + 2, [150, 30, 30]);
      break;
    case Outfit.STUDENT:
      P.fixedRect(g.left + g.width - 1, t, 1, g.torsoH, [60, 110, 170]); // backpack strap
      P.fixed(cx, t + 1, WHITE);
      break;
    case Outfit.DRIVER:
      P.fixedRect(hxHat(age), g.head - 1, g.headW, 1, [50, 50, 60]);
      P.fixedRect(hxHat(age) + g.headW, g.head, 1, 1, [50, 50, 60]);
      break;
    case Outfit.MERCHANT:
      P.fixedRect(tL + 1, t + 1, tW - 2, g.torsoH + 1, [230, 226, 210]); // apron
      break;
    case Outfit.CASUAL:
      P.fixed(cx, t + 1, [240, 240, 236]);
      break;
    case Outfit.ELDER:
      if (age === AgeClass.ELDER) P.fixedRect(g.left + g.width, t + 2, 1, g.torsoH + g.legH, WOOD); // cane
      break;
    case Outfit.NOBLE:
      P.fixedRect(hxHat(age), g.head - 2, g.headW, 1, GOLD);
      P.fixed(hxHat(age), g.head - 3, GOLD);
      P.fixed(hxHat(age) + 2, g.head - 3, GOLD);
      P.fixed(hxHat(age) + g.headW - 1, g.head - 3, GOLD);
      P.fixed(cx, t + 1, GOLD);
      break;
  }
}

function hxHat(age: number): number {
  return age === AgeClass.CHILD ? 6 : 5;
}

/** Hair styles: 0 short, 1 buzz, 2 bald, 3 spiky, 4 long, 5 bun, 6 ponytail, 7 curly. */
function drawHair(P: Painter, age: number, style: number): void {
  const g = geometry(age);
  const hx = age === AgeClass.CHILD ? 6 : 5;
  const w = g.headW;
  const top = g.head;
  switch (style) {
    case 0:
      P.rect(hx, top, w, 1, Mat.HAIR, 200);
      P.px(hx, top + 1, Mat.HAIR, 180);
      P.px(hx + w - 1, top + 1, Mat.HAIR, 180);
      break;
    case 1:
      P.rect(hx, top, w, 1, Mat.HAIR, 170);
      break;
    case 2:
      P.px(hx, top + 1, Mat.HAIR, 170);
      P.px(hx + w - 1, top + 1, Mat.HAIR, 170);
      break;
    case 3:
      P.rect(hx, top, w, 1, Mat.HAIR, 200);
      for (let i = 0; i < w; i += 2) P.px(hx + i, top - 1, Mat.HAIR, 220);
      P.px(hx, top + 1, Mat.HAIR, 180);
      break;
    case 4:
      P.rect(hx - 1, top, w + 2, 1, Mat.HAIR, 205);
      P.rect(hx - 1, top + 1, 1, 6, Mat.HAIR, 185);
      P.rect(hx + w, top + 1, 1, 6, Mat.HAIR, 185);
      P.px(hx, top + 1, Mat.HAIR, 195);
      break;
    case 5:
      P.rect(hx, top, w, 1, Mat.HAIR, 205);
      P.rect(hx + 1, top - 2, w - 2, 2, Mat.HAIR, 215);
      P.px(hx, top + 1, Mat.HAIR, 185);
      P.px(hx + w - 1, top + 1, Mat.HAIR, 185);
      break;
    case 6:
      P.rect(hx, top, w, 1, Mat.HAIR, 205);
      P.px(hx + w - 1, top + 1, Mat.HAIR, 190);
      P.rect(hx + w, top + 1, 1, 4, Mat.HAIR, 180);
      break;
    default:
      P.rect(hx - 1, top - 1, w + 2, 2, Mat.HAIR, 200);
      P.px(hx - 1, top + 1, Mat.HAIR, 180);
      P.px(hx + w, top + 1, Mat.HAIR, 180);
      P.px(hx + 1, top - 2, Mat.HAIR, 220);
      P.px(hx + 3, top - 2, Mat.HAIR, 220);
      break;
  }
}

// ───────────────────────────── animals (side view, facing left) ─────────────────────────────

type AnimalDraw = (P: Painter, frame: number) => void;

function legs(P: Painter, xs: number[], y: number, h: number, frame: number, mat: number = Mat.SECONDARY): void {
  xs.forEach((x, k) => {
    const lift = frame === 1 && k % 2 === 0 ? 1 : frame === 2 && k % 2 === 1 ? 1 : 0;
    P.rect(x, y, 1, h - lift, mat, 160);
  });
}

const ANIMAL_ART: AnimalDraw[] = [
  // 0 cow
  (P, f) => {
    P.rect(3, 6, 10, 5, Mat.PRIMARY, 200);
    P.rect(4, 7, 3, 2, Mat.SECONDARY, 200);
    P.rect(9, 8, 2, 2, Mat.SECONDARY, 200);
    P.rect(0, 5, 4, 3, Mat.PRIMARY, 190);
    P.fixed(0, 7, [230, 170, 160]);
    P.fixed(1, 5, EYE);
    P.fixed(2, 4, WHITE);
    P.fixed(3, 4, WHITE);
    legs(P, [4, 6, 10, 12], 11, 4, f, Mat.PRIMARY);
    P.px(13, 6, Mat.PRIMARY, 160);
    P.px(14, 7, Mat.SECONDARY, 160);
  },
  // 1 pig
  (P, f) => {
    P.rect(4, 8, 8, 4, Mat.PRIMARY, 205);
    P.rect(5, 7, 6, 1, Mat.PRIMARY, 220);
    P.rect(2, 8, 3, 3, Mat.PRIMARY, 195);
    P.fixedRect(1, 9, 1, 2, [200, 120, 120]);
    P.fixed(3, 8, EYE);
    legs(P, [5, 7, 9, 11], 12, 3, f, Mat.PRIMARY);
    P.px(12, 8, Mat.PRIMARY, 180);
  },
  // 2 chicken
  (P, f) => {
    P.rect(6, 9, 5, 4, Mat.PRIMARY, 205);
    P.rect(5, 7, 3, 3, Mat.PRIMARY, 215);
    P.fixed(5, 6, RED);
    P.fixed(6, 6, RED);
    P.fixed(4, 8, [230, 170, 40]);
    P.fixed(6, 8, EYE);
    P.rect(10, 8, 2, 2, Mat.SECONDARY, 190);
    legs(P, [7, 9], 13, 2, f, Mat.FIXED);
    P.fixed(7, 13, [230, 170, 40]);
    P.fixed(9, 13, [230, 170, 40]);
  },
  // 3 sheep
  (P, f) => {
    P.rect(4, 7, 9, 5, Mat.PRIMARY, 215);
    P.rect(5, 6, 7, 1, Mat.PRIMARY, 230);
    P.rect(1, 7, 3, 3, Mat.SECONDARY, 150);
    P.fixed(2, 8, EYE);
    legs(P, [5, 7, 10, 12], 12, 3, f);
  },
  // 4 horse
  (P, f) => {
    P.rect(4, 6, 9, 4, Mat.PRIMARY, 200);
    P.rect(2, 2, 3, 5, Mat.PRIMARY, 195);
    P.rect(0, 2, 3, 2, Mat.PRIMARY, 190);
    P.fixed(1, 2, EYE);
    P.rect(4, 2, 1, 4, Mat.SECONDARY, 150);
    legs(P, [5, 7, 10, 12], 10, 5, f, Mat.PRIMARY);
    P.rect(13, 6, 1, 4, Mat.SECONDARY, 150);
  },
  // 5 goat
  (P, f) => {
    P.rect(4, 7, 8, 4, Mat.PRIMARY, 205);
    P.rect(2, 5, 3, 3, Mat.PRIMARY, 200);
    P.fixed(3, 4, [150, 130, 100]);
    P.fixed(4, 3, [150, 130, 100]);
    P.fixed(2, 8, Mat.SECONDARY === 4 ? [200, 196, 186] : WHITE);
    P.fixed(3, 6, EYE);
    legs(P, [5, 7, 9, 11], 11, 4, f, Mat.PRIMARY);
  },
  // 6 dog
  (P, f) => {
    P.rect(4, 8, 7, 3, Mat.PRIMARY, 200);
    P.rect(2, 6, 3, 3, Mat.PRIMARY, 205);
    P.px(3, 5, Mat.SECONDARY, 170);
    P.fixed(1, 8, EYE);
    P.fixed(3, 7, EYE);
    legs(P, [5, 6, 9, 10], 11, 3, f, Mat.PRIMARY);
    P.px(11, 7, Mat.PRIMARY, 190);
    P.px(12, 6, Mat.PRIMARY, 190);
  },
  // 7 cat
  (P, f) => {
    P.rect(5, 9, 6, 3, Mat.PRIMARY, 205);
    P.rect(3, 7, 3, 3, Mat.PRIMARY, 210);
    P.px(3, 6, Mat.PRIMARY, 190);
    P.px(5, 6, Mat.PRIMARY, 190);
    P.fixed(4, 8, [120, 200, 80]);
    legs(P, [6, 7, 9, 10], 12, 2, f, Mat.PRIMARY);
    P.rect(11, 6, 1, 3, Mat.PRIMARY, 180);
  },
  // 8 deer
  (P, f) => {
    P.rect(4, 7, 8, 4, Mat.PRIMARY, 200);
    P.rect(2, 4, 3, 4, Mat.PRIMARY, 195);
    P.fixed(2, 5, EYE);
    P.fixedRect(2, 1, 1, 3, [150, 120, 80]);
    P.fixedRect(4, 1, 1, 3, [150, 120, 80]);
    P.fixed(1, 1, [150, 120, 80]);
    P.fixed(5, 1, [150, 120, 80]);
    P.rect(5, 10, 6, 1, Mat.SECONDARY, 220);
    legs(P, [5, 7, 10, 11], 11, 4, f, Mat.PRIMARY);
  },
  // 9 boar
  (P, f) => {
    P.rect(4, 7, 8, 5, Mat.PRIMARY, 190);
    P.rect(5, 6, 6, 1, Mat.SECONDARY, 170);
    P.rect(1, 8, 4, 3, Mat.PRIMARY, 185);
    P.fixed(1, 10, WHITE);
    P.fixed(3, 8, EYE);
    legs(P, [5, 7, 9, 11], 12, 3, f, Mat.PRIMARY);
  },
  // 10 rabbit
  (P, f) => {
    P.rect(6, 10, 5, 3, Mat.PRIMARY, 205);
    P.rect(4, 9, 3, 3, Mat.PRIMARY, 210);
    P.rect(5, 6, 1, 3, Mat.PRIMARY, 200);
    P.rect(6, 6, 1, 3, Mat.PRIMARY, 185);
    P.fixed(4, 10, EYE);
    P.px(11, 10, Mat.SECONDARY, 230);
    legs(P, [7, 10], 13, 1 + (f === 1 ? 1 : 0), 0, Mat.PRIMARY);
  },
  // 11 bison
  (P, f) => {
    P.rect(5, 5, 9, 6, Mat.PRIMARY, 185);
    P.rect(4, 4, 5, 3, Mat.SECONDARY, 160);
    P.rect(1, 6, 4, 4, Mat.SECONDARY, 165);
    P.fixed(2, 7, EYE);
    P.fixed(1, 5, [210, 200, 180]);
    legs(P, [6, 8, 11, 13], 11, 4, f, Mat.SECONDARY);
  },
  // 12 antelope
  (P, f) => {
    P.rect(5, 7, 7, 3, Mat.PRIMARY, 205);
    P.rect(5, 9, 7, 1, Mat.SECONDARY, 230);
    P.rect(3, 4, 2, 4, Mat.PRIMARY, 200);
    P.fixed(3, 5, EYE);
    P.fixed(3, 2, DARK);
    P.fixed(4, 1, DARK);
    P.fixed(3, 3, DARK);
    legs(P, [6, 7, 10, 11], 10, 5, f, Mat.PRIMARY);
  },
  // 13 reindeer
  (P, f) => {
    P.rect(4, 7, 8, 4, Mat.PRIMARY, 200);
    P.rect(4, 10, 8, 1, Mat.SECONDARY, 225);
    P.rect(2, 4, 3, 4, Mat.PRIMARY, 195);
    P.fixed(2, 5, EYE);
    P.fixedRect(1, 1, 1, 3, [190, 170, 140]);
    P.fixedRect(4, 1, 1, 3, [190, 170, 140]);
    P.fixed(0, 1, [190, 170, 140]);
    P.fixed(5, 0, [190, 170, 140]);
    legs(P, [5, 7, 10, 11], 11, 4, f, Mat.PRIMARY);
  },
  // 14 elephant
  (P, f) => {
    P.rect(3, 3, 12, 8, Mat.PRIMARY, 200);
    P.rect(1, 4, 3, 5, Mat.PRIMARY, 190);
    P.rect(0, 8, 1, 4, Mat.PRIMARY, 180);
    P.rect(4, 4, 3, 4, Mat.PRIMARY, 175);
    P.fixed(2, 5, EYE);
    P.fixed(1, 9, WHITE);
    legs(P, [4, 6, 11, 13], 11, 4, f, Mat.PRIMARY);
    P.rect(5, 11, 1, 4 - (f === 1 ? 1 : 0), Mat.PRIMARY, 170);
    P.rect(12, 11, 1, 4 - (f === 2 ? 1 : 0), Mat.PRIMARY, 170);
  },
  // 15 camel
  (P, f) => {
    P.rect(4, 7, 9, 3, Mat.PRIMARY, 200);
    P.rect(6, 5, 4, 2, Mat.PRIMARY, 215);
    P.rect(2, 3, 2, 5, Mat.PRIMARY, 195);
    P.rect(0, 3, 3, 2, Mat.PRIMARY, 195);
    P.fixed(1, 3, EYE);
    legs(P, [5, 6, 11, 12], 10, 5, f, Mat.PRIMARY);
  },
  // 16 wolf
  (P, f) => {
    P.rect(4, 8, 8, 3, Mat.PRIMARY, 200);
    P.rect(4, 10, 8, 1, Mat.SECONDARY, 225);
    P.rect(1, 7, 4, 3, Mat.PRIMARY, 205);
    P.px(2, 6, Mat.PRIMARY, 190);
    P.px(4, 6, Mat.PRIMARY, 190);
    P.fixed(2, 8, [220, 200, 80]);
    P.fixed(0, 9, DARK);
    legs(P, [5, 6, 10, 11], 11, 3, f, Mat.PRIMARY);
    P.rect(12, 8, 2, 1, Mat.PRIMARY, 180);
    P.px(13, 9, Mat.PRIMARY, 170);
  },
  // 17 bear
  (P, f) => {
    P.rect(3, 6, 10, 6, Mat.PRIMARY, 195);
    P.rect(4, 5, 7, 1, Mat.PRIMARY, 210);
    P.rect(0, 7, 4, 4, Mat.PRIMARY, 200);
    P.px(1, 6, Mat.PRIMARY, 180);
    P.fixed(1, 8, EYE);
    P.fixed(0, 9, DARK);
    legs(P, [4, 6, 10, 12], 12, 3, f, Mat.PRIMARY);
  },
  // 18 fox
  (P, f) => {
    P.rect(5, 9, 6, 3, Mat.PRIMARY, 205);
    P.rect(5, 11, 6, 1, Mat.FIXED, 200, WHITE);
    P.rect(2, 8, 4, 3, Mat.PRIMARY, 210);
    P.px(3, 7, Mat.PRIMARY, 190);
    P.px(5, 7, Mat.PRIMARY, 190);
    P.fixed(3, 9, EYE);
    P.fixed(1, 10, DARK);
    legs(P, [6, 7, 9, 10], 12, 2, f, Mat.FIXED);
    P.rect(11, 9, 3, 2, Mat.PRIMARY, 195);
    P.fixed(14, 9, WHITE);
  },
  // 19 lion
  (P, f) => {
    P.rect(5, 7, 9, 4, Mat.PRIMARY, 205);
    P.rect(1, 5, 5, 6, Mat.SECONDARY, 175);
    P.rect(2, 6, 3, 4, Mat.PRIMARY, 210);
    P.fixed(2, 7, EYE);
    P.fixed(1, 9, DARK);
    legs(P, [6, 8, 11, 13], 11, 4, f, Mat.PRIMARY);
    P.rect(14, 6, 1, 3, Mat.PRIMARY, 180);
    P.px(15, 5, Mat.SECONDARY, 160);
  },
];

// ───────────────────────────── vehicles (top view, facing +x) ─────────────────────────────

function drawCar(P: Painter): void {
  P.rect(2, 5, 12, 6, Mat.PRIMARY, 200);
  P.rect(3, 4, 10, 1, Mat.PRIMARY, 185);
  P.rect(3, 11, 10, 1, Mat.PRIMARY, 170);
  P.fixedRect(9, 5, 2, 6, GLASS);
  P.fixedRect(4, 5, 2, 6, [90, 130, 160]);
  P.rect(6, 5, 3, 6, Mat.PRIMARY, 225);
  P.px(13, 5, Mat.EMISSIVE, 200, [255, 240, 190]);
  P.px(13, 10, Mat.EMISSIVE, 200, [255, 240, 190]);
  P.px(2, 5, Mat.EMISSIVE, 200, [220, 40, 30]);
  P.px(2, 10, Mat.EMISSIVE, 200, [220, 40, 30]);
}

function drawTruck(P: Painter): void {
  P.rect(0, 4, 11, 8, Mat.SECONDARY, 200);
  P.rect(0, 4, 11, 1, Mat.SECONDARY, 225);
  P.rect(12, 5, 4, 6, Mat.PRIMARY, 200);
  P.fixedRect(14, 5, 1, 6, GLASS);
  P.px(15, 5, Mat.EMISSIVE, 200, [255, 240, 190]);
  P.px(15, 10, Mat.EMISSIVE, 200, [255, 240, 190]);
}

function drawBus(P: Painter): void {
  P.rect(0, 4, 16, 8, Mat.PRIMARY, 200);
  P.fixedRect(1, 4, 14, 1, GLASS);
  P.fixedRect(1, 11, 14, 1, GLASS);
  P.fixedRect(14, 5, 1, 6, GLASS);
  P.rect(3, 6, 10, 4, Mat.PRIMARY, 225);
  P.px(15, 5, Mat.EMISSIVE, 200, [255, 240, 190]);
  P.px(15, 10, Mat.EMISSIVE, 200, [255, 240, 190]);
}

function drawMoto(P: Painter): void {
  P.fixedRect(4, 7, 8, 2, DARK);
  P.rect(6, 6, 4, 4, Mat.PRIMARY, 200);
  P.rect(5, 7, 2, 2, Mat.SECONDARY, 200); // rider
  P.px(12, 7, Mat.EMISSIVE, 200, [255, 240, 190]);
}

function drawCart(P: Painter): void {
  P.fixedRect(1, 4, 8, 8, WOOD);
  P.fixedRect(2, 5, 6, 6, [150, 110, 70]);
  P.fixedRect(9, 7, 2, 1, WOOD);
  P.fixedRect(9, 8, 2, 1, WOOD);
  P.rect(11, 6, 4, 4, Mat.PRIMARY, 200); // horse
  P.px(15, 7, Mat.PRIMARY, 180);
  P.px(15, 8, Mat.PRIMARY, 180);
}

function drawLoco(P: Painter, steam: boolean): void {
  P.rect(0, 5, 16, 6, Mat.PRIMARY, 200);
  P.rect(0, 5, 16, 1, Mat.PRIMARY, 225);
  if (steam) {
    P.fixedRect(11, 7, 2, 2, DARK);
    P.fixedRect(2, 6, 4, 4, [60, 56, 54]);
  } else {
    P.fixedRect(13, 6, 2, 4, GLASS);
    P.rect(4, 7, 7, 2, Mat.SECONDARY, 200);
  }
  P.px(15, 6, Mat.EMISSIVE, 200, [255, 240, 190]);
  P.px(15, 9, Mat.EMISSIVE, 200, [255, 240, 190]);
}

function drawWagon(P: Painter): void {
  P.rect(0, 5, 15, 6, Mat.SECONDARY, 200);
  P.rect(0, 5, 15, 1, Mat.SECONDARY, 225);
  for (let x = 2; x < 14; x += 3) P.fixed(x, 7, [0, 0, 0].map((v) => v + 40) as RGB);
}

function drawHighSpeed(P: Painter, head: boolean): void {
  P.fixedRect(0, 5, 16, 6, [232, 234, 236]);
  P.rect(0, 9, 16, 1, Mat.PRIMARY, 200);
  if (head) {
    P.clear(15, 5);
    P.clear(15, 10);
    P.fixedRect(12, 6, 2, 4, GLASS);
  } else for (let x = 1; x < 15; x += 3) P.fixedRect(x, 6, 2, 1, GLASS);
}

function drawJet(P: Painter): void {
  // 32×32 cell: fuselage along x, swept wings, tail.
  P.rect(3, 15, 26, 3, Mat.PRIMARY, 215);
  P.rect(29, 16, 2, 1, Mat.PRIMARY, 190);
  P.rect(5, 16, 22, 1, Mat.SECONDARY, 200);
  for (let k = 0; k < 9; k++) {
    P.rect(14 - Math.floor(k * 0.5), 14 - k, 4, 1, Mat.PRIMARY, 200);
    P.rect(14 - Math.floor(k * 0.5), 18 + k, 4, 1, Mat.PRIMARY, 185);
  }
  for (let k = 0; k < 4; k++) {
    P.rect(3, 14 - k, 3, 1, Mat.PRIMARY, 200);
    P.rect(3, 18 + k, 3, 1, Mat.PRIMARY, 185);
  }
  P.fixedRect(26, 15, 2, 3, GLASS);
  P.px(11, 6, Mat.EMISSIVE, 200, [255, 60, 60]);
  P.px(11, 26, Mat.EMISSIVE, 200, [60, 255, 90]);
}

function drawProp(P: Painter): void {
  P.rect(3, 7, 11, 2, Mat.PRIMARY, 210);
  P.rect(7, 2, 3, 12, Mat.PRIMARY, 195);
  P.rect(3, 5, 2, 6, Mat.PRIMARY, 190);
  P.fixedRect(14, 5, 1, 6, [80, 80, 80]);
  P.fixed(11, 7, GLASS);
}

function drawCargoShip(P: Painter): void {
  // 32×16: hull, containers, bridge.
  P.fixedRect(1, 4, 28, 8, [60, 64, 72]);
  P.clear(1, 4);
  P.clear(1, 11);
  for (let x = 30; x < 32; x++) for (let y = 6; y < 10; y++) P.fixed(x - 1, y, [60, 64, 72]);
  const cols: RGB[] = [[176, 60, 48], [46, 92, 160], [70, 140, 80], [214, 132, 40], [150, 150, 150]];
  for (let x = 5; x < 24; x += 3) for (let y = 5; y < 11; y += 2) P.fixedRect(x, y, 2, 1, cols[(x * 7 + y * 3) % cols.length]);
  P.fixedRect(3, 5, 2, 6, WHITE);
  P.rect(25, 5, 3, 6, Mat.PRIMARY, 200);
}

function drawFerry(P: Painter): void {
  P.fixedRect(2, 4, 26, 8, [238, 238, 236]);
  P.clear(2, 4);
  P.clear(2, 11);
  P.fixedRect(28, 6, 2, 4, [238, 238, 236]);
  P.rect(5, 6, 18, 4, Mat.PRIMARY, 210);
  for (let x = 6; x < 22; x += 2) P.fixed(x, 5, GLASS);
  P.fixedRect(11, 7, 3, 2, [200, 60, 50]);
}

function drawSailboat(P: Painter): void {
  P.fixedRect(3, 6, 10, 4, WOOD);
  P.fixedRect(13, 7, 2, 2, WOOD);
  P.fixedRect(6, 2, 1, 12, [90, 70, 50]);
  P.rect(7, 3, 2, 10, Mat.PRIMARY, 220);
}

function drawCanoe(P: Painter): void {
  P.fixedRect(4, 7, 9, 2, WOOD);
  P.fixed(13, 7, WOOD);
  P.rect(7, 6, 2, 1, Mat.SKIN, 200);
  P.fixedRect(9, 5, 1, 6, [150, 120, 80]);
}

function drawFishingBoat(P: Painter): void {
  P.fixedRect(3, 5, 10, 6, [200, 60, 48]);
  P.fixedRect(13, 6, 2, 4, [200, 60, 48]);
  P.fixedRect(4, 6, 8, 4, [230, 226, 214]);
  P.fixedRect(9, 6, 2, 4, [90, 90, 96]);
  P.fixedRect(4, 7, 1, 2, [60, 60, 60]);
}

function drawRocket(P: Painter): void {
  P.fixedRect(6, 1, 4, 13, [236, 236, 236]);
  P.fixedRect(7, 0, 2, 1, [236, 236, 236]);
  P.fixedRect(4, 11, 2, 4, [200, 40, 36]);
  P.fixedRect(10, 11, 2, 4, [200, 40, 36]);
  P.fixed(7, 4, DARK);
}

let cached: PixelAtlas | null = null;

/** Builds (once) the atlas of every pixel-art sprite. */
// ───────────────────────────── tools, loads and props ─────────────────────────────

const STEEL: RGB = [168, 172, 180];
const STEEL_D: RGB = [112, 116, 124];
const WOOD_L: RGB = [196, 156, 104];
const WOOD_D: RGB = [92, 62, 36];

const TOOL_ART: [string, (P: Painter) => void][] = [
  ['tool:axe', (P) => {
    P.fixedRect(8, 4, 1, 12, WOOD);
    P.rect(9, 3, 3, 4, Mat.PRIMARY, 210);
    P.rect(12, 4, 1, 2, Mat.PRIMARY, 230);
    P.rect(9, 3, 1, 4, Mat.PRIMARY, 150);
  }],
  ['tool:hoe', (P) => {
    P.fixedRect(8, 3, 1, 13, WOOD);
    P.rect(4, 3, 4, 2, Mat.PRIMARY, 210);
    P.px(4, 5, Mat.PRIMARY, 150);
  }],
  ['tool:pick', (P) => {
    P.fixedRect(8, 5, 1, 11, WOOD);
    P.rect(4, 4, 9, 1, Mat.PRIMARY, 210);
    P.px(3, 5, Mat.PRIMARY, 150);
    P.px(13, 5, Mat.PRIMARY, 150);
  }],
  ['tool:hammer', (P) => {
    P.fixedRect(8, 8, 1, 8, WOOD);
    P.rect(6, 5, 5, 3, Mat.PRIMARY, 210);
    P.rect(6, 7, 5, 1, Mat.PRIMARY, 150);
  }],
  ['tool:rod', (P) => {
    P.fixedRect(8, 1, 1, 15, [150, 112, 64]);
    P.fixedRect(9, 1, 1, 9, [226, 226, 220]);
    P.fixed(9, 10, RED);
  }],
  ['tool:spear', (P) => {
    P.fixedRect(8, 2, 1, 14, WOOD);
    P.px(8, 0, Mat.PRIMARY, 230);
    P.rect(7, 1, 3, 1, Mat.PRIMARY, 200);
  }],
  ['tool:staff', (P) => {
    P.fixedRect(8, 2, 1, 14, WOOD_D);
    P.fixed(9, 1, WOOD_D);
    P.fixed(10, 2, WOOD_D);
  }],
  ['tool:sword', (P) => {
    P.rect(8, 2, 1, 10, Mat.PRIMARY, 220);
    P.px(8, 1, Mat.PRIMARY, 160);
    P.fixedRect(6, 12, 5, 1, GOLD);
    P.fixedRect(8, 13, 1, 3, WOOD_D);
  }],
  ['tool:bow', (P) => {
    for (let y = 2; y < 15; y++) P.fixed(9 + Math.round(Math.sin(((y - 2) / 12) * Math.PI) * 2), y, WOOD);
    P.fixedRect(8, 2, 1, 13, [226, 222, 210]);
  }],
  ['gear:helmet', (P) => {
    // Sits on the head of a 16×16 body (rows 0–2).
    P.rect(5, 0, 6, 2, Mat.PRIMARY, 215);
    P.rect(4, 2, 8, 1, Mat.PRIMARY, 170);
    P.px(7, 0, Mat.PRIMARY, 245);
  }],
  ['gear:shield', (P) => {
    for (let y = 6; y < 14; y++) {
      const half = y < 12 ? 3 : 14 - y;
      for (let x = 8 - half; x <= 8 + half - 1; x++) P.px(x, y, Mat.PRIMARY, x === 8 - half || x === 8 + half - 1 ? 150 : 210);
    }
    P.fixedRect(7, 8, 2, 3, GOLD);
  }],
  ['tool:rifle', (P) => {
    P.fixedRect(8, 1, 1, 10, DARK);
    P.fixedRect(7, 10, 2, 6, [112, 76, 42]);
  }],
  ['tool:basket', (P) => {
    P.fixedRect(5, 10, 7, 5, [178, 136, 74]);
    P.fixedRect(5, 12, 7, 1, [140, 104, 56]);
    P.fixedRect(6, 8, 1, 2, [140, 104, 56]);
    P.fixedRect(10, 8, 1, 2, [140, 104, 56]);
    P.fixedRect(7, 7, 3, 1, [140, 104, 56]);
    P.fixed(7, 10, [190, 40, 60]);
    P.fixed(9, 10, [120, 170, 60]);
  }],
  ['tool:torch', (P) => {
    P.fixedRect(8, 6, 1, 10, WOOD);
    P.fixedRect(7, 3, 3, 3, [250, 170, 40]);
    P.fixed(8, 2, [255, 230, 120]);
  }],
  ['log', (P) => {
    P.fixedRect(2, 12, 12, 3, WOOD);
    P.fixedRect(2, 12, 12, 1, WOOD_L);
    P.fixedRect(2, 12, 1, 3, WOOD_L);
    P.fixedRect(13, 12, 1, 3, [214, 176, 124]);
  }],
  ['woodpile', (P) => {
    for (let k = 0; k < 3; k++) {
      P.fixedRect(2 + k * 4, 13, 4, 3, WOOD);
      P.fixed(3 + k * 4, 14, WOOD_L);
    }
    for (let k = 0; k < 2; k++) {
      P.fixedRect(4 + k * 4, 10, 4, 3, WOOD_D);
      P.fixed(5 + k * 4, 11, WOOD_L);
    }
    P.fixedRect(6, 7, 4, 3, WOOD);
    P.fixed(7, 8, WOOD_L);
  }],
  ['stump', (P) => {
    P.fixedRect(6, 12, 4, 3, [112, 80, 50]);
    P.fixedRect(6, 11, 4, 1, WOOD_L);
    P.fixed(7, 11, [170, 130, 84]);
    P.fixed(5, 14, [96, 68, 42]);
    P.fixed(10, 14, [96, 68, 42]);
  }],
  ['scaffold', (P) => {
    P.fixedRect(4, 11, 8, 5, [150, 146, 136]);
    P.fixedRect(4, 13, 8, 1, [120, 116, 108]);
    P.fixedRect(2, 3, 1, 13, WOOD);
    P.fixedRect(13, 3, 1, 13, WOOD);
    P.fixedRect(2, 6, 12, 1, WOOD_L);
    P.fixedRect(2, 10, 12, 1, WOOD_L);
    for (let k = 0; k < 4; k++) P.fixed(3 + k * 3, 9 - k, WOOD_D);
  }],
  ['bubble', (P) => {
    P.fixedRect(3, 2, 10, 7, WHITE);
    P.fixedRect(2, 3, 12, 5, WHITE);
    P.fixed(5, 9, WHITE);
    P.fixed(4, 10, WHITE);
    for (let k = 0; k < 3; k++) P.fixed(5 + k * 3, 5, [60, 60, 70]);
  }],
];

// ───────────────────────────── minerals and mines ─────────────────────────────

const ROCK_L: RGB = [158, 156, 150];
const ROCK_M: RGB = [124, 122, 120];
const ROCK_D: RGB = [86, 84, 86];
const ROCK_O: RGB = [52, 50, 54];

function shade(c: RGB, k: number): RGB {
  return [Math.min(255, Math.round(c[0] * k)), Math.min(255, Math.round(c[1] * k)), Math.min(255, Math.round(c[2] * k))];
}

/** A rock with its outline; rows from the bottom of the cell. */
function rock(P: Painter, x0: number, w: number, h: number, body: RGB = ROCK_M): void {
  const bottom = 15;
  for (let r = 0; r < h; r++) {
    const y = bottom - r;
    const inset = r === h - 1 ? 2 : r === h - 2 ? 1 : 0;
    for (let x = x0 + inset; x < x0 + w - inset; x++) {
      const edge = x === x0 + inset || x === x0 + w - inset - 1 || r === h - 1;
      const lightSide = x < x0 + w / 2 && r > h / 2;
      P.fixed(x, y, edge ? ROCK_O : lightSide ? shade(body, 1.22) : r < 2 ? shade(body, 0.75) : body);
    }
  }
}

/** A mineral as it shows on the surface: ore in grey rock, crystals, coal, salt, clay, an oil seep. */
function drawOre(P: Painter, dep: number, color: [number, number, number], v: number): void {
  const c: RGB = [color[0], color[1], color[2]];
  const hi = shade(c, 1.35);
  if (dep === Deposit.OIL || dep === Deposit.GAS) {
    // A dark seep (oil) or a pale vent (gas) in the ground.
    const pool: RGB = dep === Deposit.OIL ? [26, 22, 28] : [150, 186, 200];
    for (let x = 3; x < 13; x++) P.fixed(x, 14, pool);
    for (let x = 4; x < 12; x++) P.fixed(x, 13, pool);
    for (let x = 4; x < 12; x++) P.fixed(x, 15, shade(pool, 0.8));
    P.fixed(6, 13, dep === Deposit.OIL ? [80, 70, 110] : [230, 246, 250]);
    if (dep === Deposit.GAS) for (let k = 0; k < 3; k++) P.fixed(7 + k, 10 - k * 2, [200, 220, 230]);
    return;
  }
  if (dep === Deposit.CLAY) {
    for (let r = 0; r < 4; r++) for (let x = 3 + r; x < 13 - r; x++) P.fixed(x, 15 - r, r === 3 ? hi : shade(c, 0.9 + r * 0.05));
    if (v) P.fixed(9, 13, shade(c, 0.6));
    return;
  }
  if (dep === Deposit.SALT || dep === Deposit.LIMESTONE) {
    // Pale blocks and cubes.
    const base = dep === Deposit.SALT ? ([232, 230, 222] as RGB) : ([206, 198, 176] as RGB);
    P.fixedRect(3, 12, 4, 4, base);
    P.fixedRect(8, 11, 5, 5, shade(base, 0.92));
    P.fixedRect(3, 12, 4, 1, shade(base, 1.08));
    P.fixedRect(8, 11, 5, 1, shade(base, 1.08));
    P.fixedRect(6, 13, 1, 3, ROCK_O);
    if (v) P.fixedRect(5, 9, 3, 3, shade(base, 1.04));
    return;
  }
  if (dep === Deposit.COAL) {
    rock(P, 3, 10, 6, [52, 52, 58]);
    P.fixed(6, 12, [96, 96, 108]);
    P.fixed(9, 11, [96, 96, 108]);
    if (v) rock(P, 10, 5, 3, [46, 46, 52]);
    return;
  }
  if (dep === Deposit.DIAMOND || dep === Deposit.GEMS) {
    // Crystals sprouting from a rock.
    rock(P, 2, 11, 4);
    const crys = (x: number, h: number): void => {
      for (let r = 0; r < h; r++) {
        const y = 11 - r;
        P.fixed(x, y, r === h - 1 ? hi : c);
        P.fixed(x + 1, y, r === h - 1 ? c : shade(c, 0.72));
      }
      P.fixed(x, 11 - h, hi);
    };
    crys(4, v ? 5 : 6);
    crys(7, v ? 7 : 4);
    if (!v) crys(10, 3);
    return;
  }
  // Metal ores: grey rock with specks of the metal.
  rock(P, 3, 10, v ? 6 : 7);
  const spots = v ? [[5, 12], [8, 11], [10, 13], [6, 14]] : [[5, 11], [7, 13], [9, 10], [10, 12], [8, 14]];
  for (const [x, y] of spots) {
    P.fixed(x, y, c);
    P.fixed(x + 1, y, shade(c, 0.75));
    P.fixed(x, y - 1, hi);
  }
  if (v) rock(P, 11, 4, 3, ROCK_D);
}

/** A mine shaft: a timber frame over a dark entrance, a heap of spoil and a cart of ore. */
function drawShaft(P: Painter): void {
  for (let r = 0; r < 3; r++) for (let x = 1 + r; x < 15 - r; x++) P.fixed(x, 15 - r, [120, 100, 76]);
  P.fixedRect(5, 9, 6, 5, [24, 20, 22]);
  P.fixedRect(4, 7, 1, 7, WOOD);
  P.fixedRect(11, 7, 1, 7, WOOD);
  P.fixedRect(3, 7, 10, 1, WOOD_D);
  P.fixedRect(6, 11, 4, 1, [70, 60, 50]);
  P.fixedRect(12, 12, 3, 2, [90, 92, 98]);
  P.fixed(12, 11, [168, 120, 70]);
  P.fixed(13, 11, [190, 180, 160]);
}

/** An oil well: a pumpjack on its pad. */
function drawPumpjack(P: Painter): void {
  P.fixedRect(2, 14, 12, 2, [128, 122, 112]);
  P.fixedRect(4, 9, 2, 5, DARK);
  P.fixedRect(3, 8, 9, 1, [196, 150, 40]);
  P.fixedRect(11, 8, 2, 3, [196, 150, 40]);
  P.fixedRect(12, 11, 1, 3, DARK);
  P.fixedRect(7, 11, 3, 3, [90, 90, 96]);
}

/** An open pit: terraces stepping down to the ore. */
function drawPit(P: Painter): void {
  const cols: RGB[] = [[150, 128, 98], [128, 108, 84], [104, 88, 70], [80, 68, 58]];
  for (let k = 0; k < 4; k++) {
    const w = 28 - k * 6;
    const h = 8 - k * 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (x - w / 2 + 0.5) / (w / 2);
      const dy = (y - h / 2 + 0.5) / (h / 2);
      if (dx * dx + dy * dy <= 1) P.fixed(16 - w / 2 + x, 15 - (8 - h) / 2 - (h - 1) + y, cols[k]);
    }
  }
  P.fixedRect(20, 8, 4, 2, [196, 150, 40]);
  P.fixed(21, 10, DARK);
  P.fixed(23, 10, DARK);
}

/** The mining centre: offices and a headframe whose wheel lowers the cages. */
function drawMiningCenter(P: Painter): void {
  // Building.
  P.fixedRect(2, 20, 16, 11, [150, 120, 96]);
  P.fixedRect(1, 18, 18, 2, [110, 70, 52]);
  for (let k = 0; k < 3; k++) P.fixedRect(4 + k * 5, 23, 3, 3, [60, 80, 100]);
  P.fixedRect(8, 27, 3, 4, [70, 50, 36]);
  // Headframe.
  for (let y = 6; y < 31; y++) {
    const off = Math.floor((31 - y) / 6);
    P.fixed(21 + off, y, WOOD_D);
    P.fixed(29 - off, y, WOOD_D);
  }
  for (let y = 10; y < 31; y += 5) P.fixedRect(22, y, 7, 1, WOOD);
  P.fixedRect(22, 4, 7, 2, [70, 70, 76]);
  P.fixed(25, 3, [150, 150, 156]);
  P.fixedRect(24, 2, 3, 1, [150, 150, 156]);
  P.fixedRect(19, 29, 4, 2, [90, 92, 98]);
  P.fixed(20, 28, [168, 120, 70]);
}

// ───────────────────────────── buildings ─────────────────────────────

const WALL_L: RGB = [214, 196, 160];
const WALL_W: RGB = [236, 232, 222];
const ROOF_R: RGB = [170, 70, 52];
const ROOF_B: RGB = [112, 84, 60];
const WIN: RGB = [70, 92, 116];
const DOOR: RGB = [92, 62, 40];

/** A simple house body with a pitched roof; bottom at row 31. */
function house(P: Painter, x: number, w: number, h: number, wall: RGB, roof: RGB, roofH = 5): void {
  const y0 = 32 - h;
  P.fixedRect(x, y0, w, h, wall);
  P.fixedRect(x, y0, w, 1, shade(wall, 0.85));
  for (let r = 0; r < roofH; r++) P.fixedRect(x - 1 + r, y0 - 1 - r, w + 2 - 2 * r, 1, r === roofH - 1 ? shade(roof, 1.15) : roof);
  P.fixedRect(x + Math.floor(w / 2) - 1, 32 - 5, 3, 5, DOOR);
}

/** A flat-roofed block (modern buildings). */
function block(P: Painter, x: number, w: number, h: number, wall: RGB, win: RGB = WIN, rows = 3): void {
  const y0 = 32 - h;
  P.fixedRect(x, y0, w, h, wall);
  P.fixedRect(x, y0, w, 1, shade(wall, 0.75));
  for (let r = 0; r < rows; r++) for (let c = 0; c < Math.floor((w - 2) / 3); c++) P.fixedRect(x + 1 + c * 3, y0 + 2 + r * 4, 2, 2, win);
}

function sign(P: Painter, x: number, y: number, c: RGB): void {
  P.fixedRect(x, y, 5, 4, [236, 226, 196]);
  P.fixedRect(x + 1, y + 1, 3, 2, c);
}

const BUILDING_ART: [string, (P: Painter) => void][] = [
  ['b:bakery', (P) => {
    house(P, 6, 18, 12, WALL_L, ROOF_R);
    P.fixedRect(20, 10, 3, 8, [120, 110, 104]);
    P.fixedRect(19, 6, 5, 3, [200, 200, 200]);
    sign(P, 9, 21, [200, 150, 70]);
    P.fixedRect(16, 24, 3, 3, [250, 190, 90]);
  }],
  ['b:butcher', (P) => {
    house(P, 6, 18, 12, WALL_W, ROOF_B);
    sign(P, 9, 21, [180, 50, 50]);
    P.fixedRect(17, 22, 1, 4, [80, 80, 80]);
    P.fixedRect(16, 25, 3, 3, [190, 70, 70]);
  }],
  ['b:dairy', (P) => {
    house(P, 4, 22, 13, [176, 64, 48], [120, 46, 36], 6);
    P.fixedRect(10, 21, 10, 1, WALL_W);
    P.fixedRect(10, 21, 1, 10, WALL_W);
    P.fixedRect(19, 21, 1, 10, WALL_W);
    for (const x of [27, 29]) {
      P.fixedRect(x, 26, 2, 6, [210, 214, 218]);
      P.fixedRect(x, 25, 2, 1, [160, 164, 170]);
    }
  }],
  ['b:market', (P) => {
    const cols: RGB[] = [[200, 60, 50], [60, 120, 190], [230, 180, 50]];
    for (let k = 0; k < 3; k++) {
      const x = 2 + k * 10;
      P.fixedRect(x, 22, 9, 2, cols[k]);
      for (let i = 0; i < 9; i += 2) P.fixed(x + i, 23, WALL_W);
      P.fixedRect(x, 24, 1, 8, WOOD);
      P.fixedRect(x + 8, 24, 1, 8, WOOD);
      P.fixedRect(x + 1, 28, 7, 3, [150, 112, 70]);
      P.fixed(x + 2, 27, [200, 60, 60]);
      P.fixed(x + 4, 27, [120, 180, 60]);
      P.fixed(x + 6, 27, [240, 200, 80]);
    }
  }],
  ['b:warehouse', (P) => {
    P.fixedRect(2, 18, 28, 14, [150, 120, 88]);
    for (let x = 2; x < 30; x += 3) P.fixedRect(x, 18, 1, 14, [128, 100, 72]);
    for (let r = 0; r < 4; r++) P.fixedRect(1 + r, 17 - r, 30 - 2 * r, 1, ROOF_B);
    P.fixedRect(12, 23, 8, 9, [96, 70, 48]);
  }],
  ['b:mill:0', (P) => drawWindmill(P, 0)],
  ['b:mill:1', (P) => drawWindmill(P, 1)],
  ['lm:supermarket', (P) => {
    block(P, 1, 30, 14, [226, 226, 220], [120, 160, 190], 1);
    P.fixedRect(1, 18, 30, 3, [210, 60, 50]);
    P.fixedRect(10, 25, 12, 7, [150, 200, 220]);
    P.fixedRect(4, 19, 6, 1, WALL_W);
  }],
  ['lm:factory', (P) => {
    for (let k = 0; k < 4; k++) for (let r = 0; r < 4; r++) P.fixedRect(2 + k * 6 + r, 18 - r, 6 - r, 1, [150, 150, 156]);
    P.fixedRect(2, 18, 24, 14, [140, 120, 104]);
    for (let k = 0; k < 4; k++) P.fixedRect(4 + k * 6, 22, 3, 3, WIN);
    P.fixedRect(26, 6, 3, 26, [150, 80, 60]);
    P.fixedRect(25, 3, 5, 3, [190, 190, 190]);
  }],
  ['lm:steel', (P) => {
    P.fixedRect(1, 20, 18, 12, [96, 90, 88]);
    P.fixedRect(4, 8, 6, 24, [70, 66, 66]);
    P.fixedRect(5, 6, 4, 2, [240, 140, 40]);
    P.fixedRect(12, 12, 4, 20, [84, 80, 80]);
    P.fixedRect(20, 16, 10, 16, [110, 104, 100]);
    P.fixedRect(22, 26, 6, 3, [250, 150, 50]);
    P.fixedRect(4, 3, 6, 3, [170, 170, 170]);
  }],
  ['lm:foodplant', (P) => {
    for (const x of [2, 8]) {
      P.fixedRect(x, 10, 5, 22, [214, 210, 200]);
      for (let r = 0; r < 3; r++) P.fixedRect(x + r, 9 - r, 5 - 2 * r, 1, [180, 176, 168]);
    }
    block(P, 14, 17, 15, [220, 214, 196], WIN, 2);
    P.fixedRect(16, 18, 13, 2, [80, 150, 80]);
  }],
  ['lm:distribution', (P) => {
    P.fixedRect(1, 16, 30, 16, [200, 200, 196]);
    P.fixedRect(1, 16, 30, 2, [150, 150, 150]);
    for (let k = 0; k < 5; k++) P.fixedRect(3 + k * 6, 25, 4, 7, [96, 104, 116]);
    P.fixedRect(4, 20, 10, 2, [60, 110, 180]);
  }],
  ['lm:school', (P) => {
    house(P, 3, 26, 14, [214, 170, 120], [150, 60, 50], 6);
    for (let k = 0; k < 4; k++) P.fixedRect(5 + k * 6, 22, 3, 3, WIN);
    P.fixedRect(15, 6, 1, 8, [80, 80, 80]);
    P.fixedRect(16, 6, 5, 3, [60, 120, 200]);
  }],
  ['lm:hospital', (P) => {
    block(P, 3, 26, 22, WALL_W, [120, 170, 200], 4);
    P.fixedRect(13, 3, 6, 6, [255, 255, 255]);
    P.fixedRect(15, 3, 2, 6, [210, 40, 40]);
    P.fixedRect(13, 5, 6, 2, [210, 40, 40]);
  }],
  ['lm:university', (P) => {
    P.fixedRect(3, 16, 26, 16, [220, 210, 186]);
    for (let k = 0; k < 6; k++) P.fixedRect(5 + k * 4, 19, 2, 13, [236, 230, 214]);
    for (let r = 0; r < 4; r++) P.fixedRect(3 + r * 3, 15 - r, 26 - r * 6, 1, [190, 180, 160]);
    for (let r = 0; r < 4; r++) P.fixedRect(12 + r, 8 - r, 8 - 2 * r, 1, [90, 130, 120]);
  }],
  ['lm:temple', (P) => {
    house(P, 6, 20, 16, [222, 214, 196], [120, 110, 100], 5);
    P.fixedRect(13, 4, 6, 12, [222, 214, 196]);
    for (let r = 0; r < 4; r++) P.fixedRect(13 + r, 3 - r + 1, 6 - 2 * r, 1, [120, 110, 100]);
    P.fixedRect(15, 0, 2, 2, [230, 190, 60]);
    P.fixedRect(15, 8, 2, 3, [200, 120, 70]);
  }],
  ['lm:palace', (P) => {
    block(P, 2, 28, 15, [232, 226, 210], WIN, 2);
    for (let r = 0; r < 6; r++) P.fixedRect(11 + Math.floor(r / 2), 16 - r, 10 - 2 * Math.floor(r / 2), 1, [110, 140, 170]);
    P.fixedRect(15, 6, 1, 4, [80, 80, 80]);
    P.fixedRect(16, 6, 4, 2, [200, 40, 40]);
  }],
  ['lm:station', (P) => {
    P.fixedRect(1, 20, 30, 12, [176, 150, 120]);
    for (let r = 0; r < 6; r++) P.fixedRect(1 + r, 19 - r, 30 - 2 * r, 1, [96, 104, 112]);
    for (let k = 0; k < 6; k++) P.fixedRect(3 + k * 5, 24, 3, 8, [90, 70, 50]);
    P.fixedRect(14, 10, 4, 4, WALL_W);
    P.fixed(15, 11, DARK);
  }],
  ['lm:mall', (P) => {
    block(P, 1, 30, 17, [196, 206, 214], [110, 150, 180], 2);
    P.fixedRect(1, 22, 30, 2, [230, 140, 40]);
    P.fixedRect(12, 25, 8, 7, [150, 200, 220]);
  }],
  ['lm:crane', (P) => {
    P.fixedRect(6, 6, 2, 26, [220, 160, 40]);
    P.fixedRect(2, 6, 28, 2, [220, 160, 40]);
    P.fixedRect(22, 8, 1, 10, [80, 80, 80]);
    P.fixedRect(20, 18, 5, 3, [60, 110, 180]);
    const box: RGB[] = [[190, 60, 50], [60, 120, 190], [60, 150, 80], [220, 150, 40]];
    for (let k = 0; k < 4; k++) P.fixedRect(12 + (k % 2) * 8, 24 + Math.floor(k / 2) * 4, 7, 3, box[k]);
  }],
];


// ── company headquarters (one look per sector) and facilities ──
const CO_GLASS: RGB = [120, 176, 206];
const GLASS_D: RGB = [80, 128, 160];
const CO_STEEL: RGB = [128, 132, 140];
const CONCRETE: RGB = [196, 192, 184];

function glassGrid(P: Painter, x: number, y: number, w: number, h: number, c1: RGB, c2: RGB): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) P.fixed(x + i, y + j, (i + j) % 4 === 0 ? c2 : (j % 3 === 2 ? shade(c1, 0.85) : c1));
}

function logo(P: Painter, x: number, y: number, c: RGB): void {
  P.fixedRect(x, y, 6, 4, [246, 244, 236]);
  P.fixedRect(x + 1, y + 1, 4, 2, c);
}

const COMPANY_ART: [string, (P: Painter) => void][] = [
  ['hq:0', (P) => {
    // Food: factory with silos and the brand on the front.
    for (const x of [2, 8]) {
      P.fixedRect(x, 8, 5, 24, [226, 222, 212]);
      for (let r = 0; r < 3; r++) P.fixedRect(x + r, 7 - r, 5 - 2 * r, 1, [190, 186, 176]);
      P.fixedRect(x, 14, 5, 1, [180, 176, 166]);
    }
    block(P, 13, 18, 16, [232, 214, 170], WIN, 2);
    P.fixedRect(13, 16, 18, 2, [200, 60, 40]);
    logo(P, 19, 9, [220, 170, 40]);
    P.fixedRect(16, 26, 5, 6, DOOR);
  }],
  ['hq:1', (P) => {
    // Clothing: textile mill with a saw-tooth roof and a shop window.
    P.fixedRect(1, 18, 30, 14, [190, 120, 110]);
    for (let k = 0; k < 5; k++) for (let r = 0; r < 4; r++) P.fixedRect(1 + k * 6, 17 - r, 6 - r, 1, k % 2 ? [150, 150, 160] : [170, 170, 180]);
    P.fixedRect(4, 23, 14, 8, [170, 210, 230]);
    const cl: RGB[] = [[220, 80, 140], [70, 120, 210], [240, 200, 60]];
    for (let k = 0; k < 3; k++) P.fixedRect(6 + k * 4, 25, 2, 5, cl[k]);
    for (let k = 0; k < 3; k++) P.fixedRect(21 + k * 3, 22, 2, 2, WIN);
  }],
  ['hq:2', (P) => {
    // Construction: cement plant, conveyor and a yellow crane.
    P.fixedRect(3, 10, 7, 22, CONCRETE);
    P.fixedRect(3, 10, 7, 2, shade(CONCRETE, 0.8));
    P.fixedRect(10, 16, 12, 2, CO_STEEL);
    block(P, 14, 16, 12, [210, 200, 186], WIN, 2);
    P.fixedRect(26, 2, 2, 30, [230, 170, 40]);
    P.fixedRect(16, 2, 15, 2, [230, 170, 40]);
    P.fixedRect(18, 4, 1, 5, DARK);
    P.fixedRect(17, 9, 3, 2, [150, 150, 150]);
  }],
  ['hq:3', (P) => {
    // Transport: a terminal with an arched roof and a lorry at the dock.
    P.fixedRect(1, 16, 30, 16, [180, 190, 200]);
    for (let x = 0; x < 30; x++) {
      const h = Math.round(4 * Math.sin((x / 29) * Math.PI));
      P.fixedRect(1 + x, 15 - h, 1, h + 1, [70, 110, 170]);
    }
    for (let k = 0; k < 4; k++) P.fixedRect(3 + k * 7, 22, 5, 10, [90, 96, 106]);
    P.fixedRect(4, 26, 9, 5, [230, 230, 236]);
    P.fixedRect(13, 27, 4, 4, [200, 60, 50]);
    P.fixed(6, 31, DARK);
    P.fixed(14, 31, DARK);
  }],
  ['hq:4', (P) => {
    // Mining: a headframe over the shaft, offices and a heap of ore.
    for (let y = 4; y < 32; y++) {
      const off = Math.floor((y - 4) / 4);
      P.fixed(6 + Math.max(0, 3 - off), y, CO_STEEL);
      P.fixed(14 - Math.max(0, 3 - off), y, CO_STEEL);
    }
    P.fixedRect(6, 4, 9, 2, [90, 90, 96]);
    P.fixedRect(8, 1, 5, 3, [70, 70, 76]);
    P.fixed(10, 2, [220, 200, 120]);
    block(P, 17, 13, 13, [200, 186, 160], WIN, 2);
    for (let r = 0; r < 4; r++) P.fixedRect(1 + r, 28 + r, 9 - r * 2, 1, [110, 92, 70]);
  }],
  ['hq:5', (P) => {
    // Finance: a tall commercial tower with columns at the entrance and a golden crown.
    P.fixedRect(9, 2, 14, 30, [214, 210, 200]);
    glassGrid(P, 10, 4, 12, 20, [150, 170, 190], [110, 130, 150]);
    P.fixedRect(9, 2, 14, 2, [210, 176, 70]);
    P.fixedRect(12, 0, 8, 2, [210, 176, 70]);
    P.fixedRect(4, 25, 24, 7, [228, 224, 214]);
    for (let k = 0; k < 6; k++) P.fixedRect(5 + k * 4, 26, 2, 6, [240, 236, 226]);
    P.fixedRect(4, 24, 24, 1, [180, 170, 150]);
  }],
  ['hq:6', (P) => {
    // Energy: a refinery with towers, a flare and a spherical tank.
    P.fixedRect(3, 6, 3, 26, CO_STEEL);
    P.fixedRect(3, 3, 3, 3, [250, 160, 40]);
    P.fixed(4, 2, [255, 220, 120]);
    P.fixedRect(8, 12, 4, 20, [170, 174, 180]);
    P.fixedRect(8, 16, 4, 1, [200, 60, 50]);
    for (let y = 0; y < 8; y++) {
      const half = Math.round(Math.sqrt(16 - (y - 3.5) ** 2));
      P.fixedRect(17 - half, 22 + y, half * 2, 1, [224, 224, 228]);
    }
    block(P, 22, 9, 12, [206, 200, 190], WIN, 2);
    P.fixedRect(12, 18, 10, 1, CO_STEEL);
  }],
  ['hq:7', (P) => {
    // Automobiles: a long assembly hall, chimneys and a car on the roof sign.
    P.fixedRect(1, 18, 30, 14, [176, 170, 164]);
    for (let k = 0; k < 5; k++) for (let r = 0; r < 3; r++) P.fixedRect(1 + k * 6, 17 - r, 6 - r * 2, 1, [140, 146, 156]);
    P.fixedRect(25, 6, 3, 12, [140, 70, 50]);
    P.fixedRect(20, 9, 3, 9, [140, 70, 50]);
    P.fixedRect(4, 9, 11, 4, [200, 40, 40]);
    P.fixedRect(6, 7, 6, 2, [200, 40, 40]);
    P.fixed(5, 13, DARK);
    P.fixed(13, 13, DARK);
    for (let k = 0; k < 4; k++) P.fixedRect(3 + k * 7, 23, 4, 3, WIN);
    P.fixedRect(12, 26, 8, 6, [96, 100, 108]);
  }],
  ['hq:8', (P) => {
    // Telecom: offices and a lattice antenna with red lights.
    block(P, 2, 16, 20, [204, 214, 222], GLASS_D, 4);
    for (let y = 1; y < 32; y++) {
      const half = Math.floor((y - 1) / 8);
      P.fixed(24 - half, y, CO_STEEL);
      P.fixed(25 + half, y, CO_STEEL);
      if (y % 4 === 0) P.fixedRect(24 - half, y, 2 + half * 2, 1, CO_STEEL);
    }
    P.fixed(24, 0, [240, 40, 40]);
    P.fixed(25, 0, [240, 40, 40]);
    P.fixedRect(20, 8, 3, 2, [230, 230, 236]);
    logo(P, 6, 8, [60, 160, 220]);
  }],
  ['hq:9', (P) => {
    // Health: a white laboratory with a cross and a glass wing.
    block(P, 2, 18, 18, [240, 242, 244], [150, 200, 220], 3);
    P.fixedRect(8, 4, 6, 6, [255, 255, 255]);
    P.fixedRect(10, 4, 2, 6, [40, 170, 120]);
    P.fixedRect(8, 6, 6, 2, [40, 170, 120]);
    P.fixedRect(20, 20, 11, 12, CO_GLASS);
    glassGrid(P, 21, 21, 9, 10, CO_GLASS, GLASS_D);
    P.fixedRect(9, 27, 4, 5, [120, 180, 200]);
  }],
  ['hq:10', (P) => {
    // Entertainment: a studio with a dome, a big screen and a star.
    for (let y = 0; y < 8; y++) {
      const half = Math.round(Math.sqrt(64 - (8 - y) ** 2));
      P.fixedRect(16 - half, 12 + y, half * 2, 1, [230, 226, 236]);
    }
    P.fixedRect(4, 20, 24, 12, [120, 80, 150]);
    P.fixedRect(7, 22, 18, 7, [40, 40, 60]);
    P.fixedRect(8, 23, 16, 5, [90, 170, 230]);
    P.fixedRect(14, 5, 4, 4, [250, 210, 60]);
    P.fixed(16, 3, [250, 210, 60]);
    P.fixed(13, 7, [250, 210, 60]);
    P.fixed(18, 7, [250, 210, 60]);
  }],
  ['hq:11', (P) => {
    // Technology: a slim glass tower beside a low glass campus.
    P.fixedRect(11, 1, 10, 31, GLASS_D);
    glassGrid(P, 12, 2, 8, 29, CO_GLASS, GLASS_D);
    P.fixedRect(13, 0, 6, 1, [70, 200, 160]);
    P.fixedRect(1, 22, 10, 10, [200, 210, 220]);
    glassGrid(P, 2, 23, 8, 8, CO_GLASS, GLASS_D);
    P.fixedRect(21, 20, 10, 12, [200, 210, 220]);
    glassGrid(P, 22, 21, 8, 10, CO_GLASS, GLASS_D);
    P.fixedRect(14, 4, 4, 3, [70, 200, 160]);
  }],
  ['co:office', (P) => {
    block(P, 8, 16, 22, [214, 218, 224], GLASS_D, 4);
    P.fixedRect(8, 10, 16, 1, [150, 156, 166]);
    P.fixedRect(13, 26, 6, 6, [120, 170, 200]);
  }],
  ['co:refinery', (P) => {
    P.fixedRect(4, 8, 3, 24, CO_STEEL);
    P.fixedRect(4, 5, 3, 3, [250, 160, 40]);
    P.fixedRect(10, 14, 5, 18, [176, 180, 186]);
    for (const x of [18, 25]) {
      P.fixedRect(x, 22, 6, 10, [226, 226, 230]);
      P.fixedRect(x, 21, 6, 1, [180, 180, 186]);
    }
    P.fixedRect(7, 18, 11, 1, CO_STEEL);
  }],
  ['co:lab', (P) => {
    block(P, 3, 26, 14, [236, 240, 244], [140, 196, 216], 2);
    P.fixedRect(12, 10, 8, 8, [236, 240, 244]);
    for (let y = 0; y < 4; y++) P.fixedRect(13 + y, 9 - y, 6 - 2 * y, 1, [196, 206, 216]);
    P.fixedRect(14, 12, 4, 3, [90, 180, 150]);
  }],
];

/** A football stadium in three-quarter view: stands in the club's colours, the pitch, floodlights. */
function drawStadium(P: Painter): void {
  const cx = 15.5;
  const cy = 21;
  for (let y = 8; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const dx = (x - cx) / 15.5;
      const dy = (y - cy) / 10.5;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      const ix = (x - cx) / 10;
      const iy = (y - cy) / 5.5;
      const inner = ix * ix + iy * iy;
      if (inner <= 1) {
        let c: RGB = Math.floor((x + 1) / 3) % 2 === 0 ? [74, 156, 72] : [62, 140, 62];
        const ring = Math.hypot((x - cx) / 2.6, (y - cy) / 1.6);
        if (Math.abs(x - cx) < 0.6 || inner > 0.84 || Math.abs(ring - 1) < 0.22) c = [236, 240, 232];
        P.fixed(x, y, c);
      } else {
        const shadeV = 150 + Math.round((70 * (y - 8)) / 24);
        P.px(x, y, d > 0.92 ? Mat.SECONDARY : Mat.PRIMARY, y % 2 === 0 ? shadeV : shadeV - 20);
      }
    }
  }
  for (const x of [2, 29]) {
    P.fixedRect(x, 3, 1, 14, [120, 124, 130]);
    P.rect(x - 1, 1, 3, 2, Mat.EMISSIVE, 230, [255, 250, 220]);
  }
}

function drawWindmill(P: Painter, frame: number): void {
  // Tower.
  for (let y = 12; y < 32; y++) {
    const half = 4 + Math.floor((y - 12) / 7);
    P.fixedRect(16 - half, y, half * 2, 1, y % 5 === 0 ? [200, 190, 170] : [222, 214, 196]);
  }
  for (let r = 0; r < 4; r++) P.fixedRect(12 + r, 12 - r, 8 - 2 * r, 1, ROOF_B);
  P.fixedRect(14, 26, 4, 6, DOOR);
  // Sails turning.
  const cx = 16;
  const cy = 11;
  const a0 = frame === 0 ? 0 : Math.PI / 4;
  for (let k = 0; k < 4; k++) {
    const a = a0 + (k * Math.PI) / 2;
    for (let r = 1; r <= 10; r++) {
      const x = Math.round(cx + Math.cos(a) * r);
      const y = Math.round(cy + Math.sin(a) * r);
      P.fixed(x, y, WOOD_D);
      if (r > 3) {
        const px = Math.round(cx + Math.cos(a) * r - Math.sin(a) * 1.5);
        const py = Math.round(cy + Math.sin(a) * r + Math.cos(a) * 1.5);
        P.fixed(px, py, WALL_W);
      }
    }
  }
}

// ───────────────────────────── electricity ─────────────────────────────

function drawLamp(P: Painter): void {
  P.fixedRect(7, 4, 1, 12, [60, 62, 68]);
  P.fixedRect(7, 3, 4, 1, [60, 62, 68]);
  P.fixedRect(9, 4, 3, 2, [250, 236, 170]);
  P.fixedRect(6, 15, 3, 1, [50, 50, 56]);
}

function drawThermalPlant(P: Painter): void {
  P.fixedRect(2, 18, 20, 13, [140, 132, 124]);
  P.fixedRect(2, 17, 20, 1, [96, 90, 86]);
  for (let k = 0; k < 4; k++) P.fixedRect(4 + k * 4, 22, 2, 4, [70, 84, 100]);
  for (const x of [23, 27]) {
    P.fixedRect(x, 6, 3, 25, [176, 168, 160]);
    P.fixedRect(x, 8, 3, 1, [190, 60, 50]);
    P.fixedRect(x, 12, 3, 1, [190, 60, 50]);
  }
  // Smoke.
  const smoke: RGB = [196, 196, 196];
  P.fixedRect(22, 3, 4, 2, smoke);
  P.fixedRect(24, 1, 5, 2, shade(smoke, 0.9));
  P.fixedRect(27, 3, 3, 2, smoke);
}

function drawNuclearPlant(P: Painter): void {
  // Cooling tower: a waisted cylinder with steam.
  for (let y = 8; y < 31; y++) {
    const t = (y - 8) / 22;
    const half = Math.round(6 - 2.4 * Math.sin(t * Math.PI * 0.9));
    for (let x = 12 - half; x <= 12 + half; x++) P.fixed(x, y, x < 12 - half + 2 ? [220, 218, 212] : [190, 188, 182]);
  }
  P.fixedRect(5, 5, 14, 3, [236, 240, 244]);
  P.fixedRect(8, 2, 9, 3, [226, 232, 238]);
  // Reactor dome and building.
  P.fixedRect(20, 22, 10, 9, [150, 154, 160]);
  for (let y = 0; y < 5; y++) for (let x = 21 + y; x < 29 - y; x++) P.fixed(x, 21 - y, [176, 180, 186]);
  P.fixedRect(22, 26, 2, 3, [70, 84, 100]);
}

function drawDam(P: Painter): void {
  P.fixedRect(0, 4, 32, 9, [168, 164, 156]);
  P.fixedRect(0, 4, 32, 1, [196, 192, 186]);
  for (let k = 0; k < 4; k++) P.fixedRect(4 + k * 7, 8, 3, 5, [110, 150, 190]);
  P.fixedRect(0, 13, 32, 3, [150, 196, 220]);
}

function drawWindTurbine(P: Painter, frame: number): void {
  P.fixedRect(7, 10, 2, 22, [232, 234, 236]);
  P.fixedRect(6, 8, 4, 3, [214, 216, 220]);
  const hub = [8, 9];
  const blades = frame === 0 ? [[0, -1], [-1, 1], [1, 1]] : [[1, -1], [-1, 0], [0, 1]];
  for (const [dx, dy] of blades) for (let k = 1; k <= 7; k++) P.fixed(hub[0] + Math.round(dx * k * 0.95), hub[1] + Math.round(dy * k * 0.95), [244, 246, 248]);
}

/** A swimmer: head and arms above the water, a ring of ripples. */
function drawSwimmer(P: Painter, frame: number): void {
  P.rect(6, 8, 4, 3, Mat.SKIN, 205);
  P.rect(6, 7, 4, 1, Mat.HAIR, 200);
  P.fixed(7, 9, EYE);
  P.fixed(9, 9, EYE);
  // Arms reach out in turn.
  if (frame === 0) {
    P.rect(3, 9, 3, 1, Mat.SKIN, 185);
    P.rect(10, 11, 2, 1, Mat.SKIN, 170);
  } else {
    P.rect(10, 9, 3, 1, Mat.SKIN, 185);
    P.rect(4, 11, 2, 1, Mat.SKIN, 170);
  }
  P.fixedRect(3, 12, 10, 1, [210, 236, 246]);
  P.fixed(2, 13, [180, 220, 236]);
  P.fixed(13, 13, [180, 220, 236]);
  P.fixedRect(5, 11, 6, 1, [150, 200, 226]);
}

/** Wood chips flying off a tree being felled. */
function drawChips(P: Painter, frame: number): void {
  const pts = frame === 0 ? [[5, 9], [8, 6], [11, 10], [7, 12]] : [[4, 7], [9, 4], [12, 8], [6, 11]];
  for (const [x, y] of pts) P.fixed(x, y, WOOD_L);
}

export function buildPixelAtlas(): PixelAtlas {
  if (cached) return cached;
  const P = new Painter();
  // People: body per age class, outfit and frame; hair per head size and style.
  for (let age = 0; age < 4; age++) {
    for (let o = 0; o < OUTFIT_COUNT; o++) {
      for (let f = 0; f < FRAMES; f++) {
        P.begin(`body:${age}:${o}:${f}`);
        drawBody(P, age, o, f);
      }
    }
  }
  for (let head = 0; head < 2; head++) {
    for (let st = 0; st < 8; st++) {
      P.begin(`hair:${head}:${st}`);
      drawHair(P, head === 0 ? AgeClass.CHILD : AgeClass.MAN, st);
    }
  }
  // Animals: two frames each.
  for (let a = 0; a < ANIMAL_ART.length; a++) {
    for (let f = 0; f < 2; f++) {
      P.begin(`animal:${a}:${f}`);
      ANIMAL_ART[a](P, f === 0 ? 0 : 1 + (a % 2));
    }
  }
  // Vehicles.
  P.begin('car');
  drawCar(P);
  P.begin('truck');
  drawTruck(P);
  P.begin('bus');
  drawBus(P);
  P.begin('moto');
  drawMoto(P);
  P.begin('cart');
  drawCart(P);
  P.begin('loco_steam');
  drawLoco(P, true);
  P.begin('loco');
  drawLoco(P, false);
  P.begin('wagon');
  drawWagon(P);
  P.begin('hsr_head');
  drawHighSpeed(P, true);
  P.begin('hsr_car');
  drawHighSpeed(P, false);
  P.begin('prop');
  drawProp(P);
  P.begin('sailboat');
  drawSailboat(P);
  P.begin('canoe');
  drawCanoe(P);
  P.begin('fishing');
  drawFishingBoat(P);
  P.begin('rocket');
  drawRocket(P);
  P.begin('jet', 32, 32);
  drawJet(P);
  P.begin('cargo', 32, 16);
  drawCargoShip(P);
  P.begin('ferry', 32, 16);
  drawFerry(P);
  // Tools held in the hand (grip at the bottom centre), things carried, and props on the ground.
  for (const [name, draw] of TOOL_ART) {
    P.begin(name);
    draw(P);
  }
  // Minerals on the ground, two shapes each, and the works that extract them.
  for (const d of DEPOSITS) {
    if (d.id === 0) continue;
    for (let v = 0; v < 2; v++) {
      P.begin(`ore:${d.id}:${v}`);
      drawOre(P, d.id, d.color, v);
    }
  }
  P.begin('mine:shaft');
  drawShaft(P);
  P.begin('mine:well');
  drawPumpjack(P);
  P.begin('mine:pit', 32, 16);
  drawPit(P);
  P.begin('mine:center', 32, 32);
  drawMiningCenter(P);
  // Buildings of the food trades (villages) and the landmarks of towns.
  for (const [name, draw] of BUILDING_ART) {
    P.begin(name, 32, 32);
    draw(P);
  }
  P.begin('stadium', 32, 32);
  drawStadium(P);
  // Company headquarters (by sector) and facilities.
  for (const [name, draw] of COMPANY_ART) {
    P.begin(name, 32, 32);
    draw(P);
  }
  // Selection ring under a picked person (flat on the ground).
  P.begin('sel', 16, 8);
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 8; y++) {
      const dx = (x - 7.5) / 7.5;
      const dy = (y - 3.5) / 3.5;
      const d = dx * dx + dy * dy;
      if (d <= 1 && d >= 0.45) P.fixed(x, y, d > 0.8 ? [150, 110, 20] : [250, 206, 70]);
    }
  }
  // Electricity: street lamps and power plants.
  P.begin('lamp');
  drawLamp(P);
  P.begin('plant:thermal', 32, 32);
  drawThermalPlant(P);
  P.begin('plant:nuclear', 32, 32);
  drawNuclearPlant(P);
  P.begin('plant:hydro', 32, 16);
  drawDam(P);
  for (let f = 0; f < 2; f++) {
    P.begin(`plant:wind:${f}`, 16, 32);
    drawWindTurbine(P, f);
  }
  for (let f = 0; f < 2; f++) {
    P.begin(`swim:${f}`);
    drawSwimmer(P, f);
    P.begin(`chips:${f}`);
    drawChips(P, f);
  }
  if (P.used() > ATLAS) throw new Error(`Atlas de pixel art cheio (${P.used()} > ${ATLAS} linhas)`);
  cached = { color: P.color, material: P.material, rects: P.rects };
  return cached;
}

/** Outfit of a person, from occupation, sex, age, era and role. */
export function outfitFor(job: number, era: number, ruler: boolean, female: boolean): number {
  if (ruler) return era >= 9 ? Outfit.SUIT : Outfit.NOBLE;
  if (era <= 2) return Outfit.PRIMITIVE;
  // Jobs (see sim/types Job): 1 forager … 30 unemployed.
  switch (job) {
    case 4:
    case 5:
      return era >= 7 ? Outfit.FARMER : Outfit.TUNIC;
    case 1:
    case 2:
    case 3:
    case 6:
      return era >= 8 ? Outfit.WORKER : Outfit.TUNIC;
    case 7:
    case 14:
      return era >= 9 ? Outfit.WORKER : Outfit.TUNIC;
    case 8:
      return era >= 9 ? Outfit.BUILDER : Outfit.TUNIC;
    case 11:
    case 18:
      return era >= 8 ? Outfit.DOCTOR : Outfit.TUNIC;
    case 12:
      return Outfit.NOBLE;
    case 13:
    case 20:
      return era >= 9 ? Outfit.SCIENTIST : Outfit.TUNIC;
    case 17:
      return era >= 8 ? Outfit.TEACHER : Outfit.TUNIC;
    case 21:
      return era >= 8 ? Outfit.POLICE : Outfit.ARMOR;
    case 22:
      return era >= 9 ? Outfit.SOLDIER : Outfit.ARMOR;
    case 23:
    case 24:
      return era >= 9 ? Outfit.SUIT : Outfit.NOBLE;
    case 16:
      return era >= 10 ? Outfit.DRIVER : Outfit.TUNIC;
    case 15:
    case 9:
    case 10:
      return era >= 8 ? Outfit.MERCHANT : Outfit.TUNIC;
    case 28:
      return era >= 9 ? Outfit.STUDENT : Outfit.TUNIC;
    case 29:
      return Outfit.ELDER;
    case 25:
    case 19:
    case 27:
      return era >= 10 ? (female ? Outfit.TEACHER : Outfit.SUIT) : Outfit.TUNIC;
    default:
      return era >= 10 ? Outfit.CASUAL : Outfit.TUNIC;
  }
}

/** Skin tones (0 lightest … 7 darkest), sRGB. */
export const SKIN_TONES: RGB[] = [
  [246, 214, 190], [236, 196, 164], [222, 178, 140], [200, 150, 110], [172, 120, 84], [140, 94, 64], [110, 72, 50], [82, 54, 40],
];
/** Hair colours: black, dark brown, brown, light brown, blond, red, grey, white. */
export const HAIR_COLORS: RGB[] = [
  [28, 24, 24], [60, 40, 30], [96, 64, 40], [140, 100, 64], [214, 180, 110], [170, 74, 40], [150, 150, 150], [226, 226, 222],
];
