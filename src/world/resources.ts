/**
 * Mineral deposits and domesticable species.
 *
 * Deposits are stored per tile (type + richness). Species are not stored per tile: their presence is
 * a pure function of climate plus a per-species "native range" mask, so every world gets its own
 * geography of domestication (some regions have wheat and cattle, others have neither).
 */

export const Deposit = {
  NONE: 0,
  IRON: 1,
  COPPER: 2,
  TIN: 3,
  GOLD: 4,
  SILVER: 5,
  COAL: 6,
  OIL: 7,
  GAS: 8,
  BAUXITE: 9,
  URANIUM: 10,
  LITHIUM: 11,
  NICKEL: 12,
  DIAMOND: 13,
  GEMS: 14,
  LIMESTONE: 15,
  SALT: 16,
  CLAY: 17,
} as const;

export interface DepositDef {
  id: number;
  key: string;
  name: string;
  color: [number, number, number];
  /** Relative abundance of ore fields (higher → more tiles). */
  abundance: number;
  /** Short symbol for map markers. */
  symbol: string;
}

export const DEPOSITS: DepositDef[] = [
  { id: 0, key: 'none', name: 'Nenhum', color: [0, 0, 0], abundance: 0, symbol: '' },
  { id: 1, key: 'iron', name: 'Ferro', color: [168, 82, 60], abundance: 1.0, symbol: 'Fe' },
  { id: 2, key: 'copper', name: 'Cobre', color: [206, 122, 62], abundance: 0.55, symbol: 'Cu' },
  { id: 3, key: 'tin', name: 'Estanho', color: [172, 180, 190], abundance: 0.3, symbol: 'Sn' },
  { id: 4, key: 'gold', name: 'Ouro', color: [236, 196, 64], abundance: 0.22, symbol: 'Au' },
  { id: 5, key: 'silver', name: 'Prata', color: [214, 218, 226], abundance: 0.26, symbol: 'Ag' },
  { id: 6, key: 'coal', name: 'Carvão mineral', color: [54, 54, 60], abundance: 0.9, symbol: 'C' },
  { id: 7, key: 'oil', name: 'Petróleo', color: [28, 24, 30], abundance: 0.6, symbol: 'Pe' },
  { id: 8, key: 'gas', name: 'Gás natural', color: [120, 176, 214], abundance: 0.5, symbol: 'Gn' },
  { id: 9, key: 'bauxite', name: 'Bauxita', color: [196, 104, 84], abundance: 0.45, symbol: 'Al' },
  { id: 10, key: 'uranium', name: 'Urânio', color: [130, 214, 84], abundance: 0.16, symbol: 'U' },
  { id: 11, key: 'lithium', name: 'Lítio', color: [206, 168, 220], abundance: 0.16, symbol: 'Li' },
  { id: 12, key: 'nickel', name: 'Níquel', color: [142, 168, 142], abundance: 0.3, symbol: 'Ni' },
  { id: 13, key: 'diamond', name: 'Diamantes', color: [170, 236, 240], abundance: 0.1, symbol: 'Di' },
  { id: 14, key: 'gems', name: 'Pedras preciosas', color: [200, 84, 168], abundance: 0.16, symbol: 'Pp' },
  { id: 15, key: 'limestone', name: 'Calcário', color: [212, 206, 186], abundance: 0.9, symbol: 'Ca' },
  { id: 16, key: 'salt', name: 'Sal', color: [240, 236, 228], abundance: 0.4, symbol: 'Sa' },
  { id: 17, key: 'clay', name: 'Argila', color: [178, 124, 92], abundance: 0.9, symbol: 'Ar' },
];

export const DEPOSIT_COUNT = DEPOSITS.length;

// ───────────────────────────── Crops ─────────────────────────────

export const FoodGroup = {
  GRAIN: 0,
  TUBER: 1,
  VEGETABLE: 2,
  FRUIT: 3,
  MEAT: 4,
  FISH: 5,
  DAIRY: 6,
  EGGS: 7,
} as const;

export const FOOD_GROUP_NAMES = ['Cereais', 'Tubérculos', 'Verduras e legumes', 'Frutas', 'Carnes', 'Peixes', 'Leite e derivados', 'Ovos'];
export const FOOD_GROUP_COUNT = 8;
/** Fraction of a stored food group lost per month without storage technology. */
export const FOOD_SPOILAGE = [0.03, 0.06, 0.3, 0.3, 0.38, 0.38, 0.5, 0.35];

export interface CropDef {
  id: number;
  key: string;
  name: string;
  group: number;
  /** Rations per fully cultivated tile per year under ideal conditions with neolithic tools. */
  yield: number;
  /** Temperature window (annual mean °C): [min, optLo, optHi, max]. */
  temp: [number, number, number, number];
  /** Precipitation window (mm/year): [min, optLo, optHi, max]. */
  rain: [number, number, number, number];
  /** True when the crop is not eaten (fibre). */
  fibre?: boolean;
  /** Fraction of tiles in suitable climate that host the wild ancestor. */
  nativeShare: number;
}

export const CROPS: CropDef[] = [
  { id: 0, key: 'wheat', name: 'Trigo', group: FoodGroup.GRAIN, yield: 1150, temp: [3, 9, 19, 24], rain: [280, 420, 900, 1300], nativeShare: 0.16 },
  { id: 1, key: 'rice', name: 'Arroz', group: FoodGroup.GRAIN, yield: 1700, temp: [15, 20, 28, 32], rain: [850, 1150, 2600, 4200], nativeShare: 0.16 },
  { id: 2, key: 'maize', name: 'Milho', group: FoodGroup.GRAIN, yield: 1500, temp: [11, 17, 26, 30], rain: [450, 650, 1500, 2200], nativeShare: 0.13 },
  { id: 3, key: 'potato', name: 'Batata', group: FoodGroup.TUBER, yield: 1500, temp: [1, 6, 15, 20], rain: [350, 500, 1300, 2000], nativeShare: 0.12 },
  { id: 4, key: 'cassava', name: 'Mandioca', group: FoodGroup.TUBER, yield: 1400, temp: [18, 22, 28, 32], rain: [550, 900, 2200, 3600], nativeShare: 0.16 },
  { id: 5, key: 'vegetables', name: 'Verduras e legumes', group: FoodGroup.VEGETABLE, yield: 760, temp: [3, 9, 26, 31], rain: [330, 500, 2200, 3600], nativeShare: 0.4 },
  { id: 6, key: 'apple', name: 'Maçãs', group: FoodGroup.FRUIT, yield: 640, temp: [3, 7, 14, 18], rain: [450, 600, 1200, 1700], nativeShare: 0.3 },
  { id: 7, key: 'grape', name: 'Uvas', group: FoodGroup.FRUIT, yield: 620, temp: [8, 12, 19, 23], rain: [280, 400, 850, 1200], nativeShare: 0.3 },
  { id: 8, key: 'orange', name: 'Laranjas', group: FoodGroup.FRUIT, yield: 700, temp: [13, 17, 25, 29], rain: [450, 700, 1700, 2600], nativeShare: 0.3 },
  { id: 9, key: 'banana', name: 'Bananas', group: FoodGroup.FRUIT, yield: 900, temp: [19, 23, 29, 33], rain: [950, 1300, 3200, 5000], nativeShare: 0.35 },
  { id: 10, key: 'cotton', name: 'Algodão', group: FoodGroup.GRAIN, yield: 0, temp: [15, 20, 29, 33], rain: [400, 600, 1400, 2000], fibre: true, nativeShare: 0.2 },
  { id: 11, key: 'sugarcane', name: 'Cana-de-açúcar', group: FoodGroup.GRAIN, yield: 900, temp: [18, 22, 29, 33], rain: [950, 1300, 2800, 4500], nativeShare: 0.18 },
];

export const CROP_COUNT = CROPS.length;

// ───────────────────────────── Livestock ─────────────────────────────

export interface AnimalDef {
  id: number;
  key: string;
  name: string;
  temp: [number, number, number, number];
  rain: [number, number, number, number];
  /** Rations of meat per head-year at sustainable off-take. */
  meat: number;
  dairy: number;
  eggs: number;
  /** Pasture units one head consumes. */
  graze: number;
  /** Provides traction (plough, cart) once the relevant technology exists. */
  draft: boolean;
  nativeShare: number;
}

export const ANIMALS: AnimalDef[] = [
  { id: 0, key: 'cattle', name: 'Gado bovino', temp: [-4, 4, 24, 30], rain: [300, 500, 2200, 3500], meat: 1.5, dairy: 2.4, eggs: 0, graze: 1, draft: true, nativeShare: 0.18 },
  { id: 1, key: 'sheep', name: 'Ovelhas', temp: [-6, 2, 20, 26], rain: [150, 280, 1200, 2000], meat: 0.45, dairy: 0.35, eggs: 0, graze: 0.2, draft: false, nativeShare: 0.18 },
  { id: 2, key: 'goat', name: 'Cabras', temp: [-2, 6, 27, 32], rain: [100, 200, 1300, 2200], meat: 0.4, dairy: 0.45, eggs: 0, graze: 0.18, draft: false, nativeShare: 0.2 },
  { id: 3, key: 'pig', name: 'Porcos', temp: [0, 7, 26, 31], rain: [450, 650, 2800, 4500], meat: 0.9, dairy: 0, eggs: 0, graze: 0.12, draft: false, nativeShare: 0.22 },
  { id: 4, key: 'chicken', name: 'Galinhas', temp: [6, 14, 29, 33], rain: [500, 800, 3000, 5000], meat: 0.05, dairy: 0, eggs: 0.14, graze: 0.01, draft: false, nativeShare: 0.2 },
  { id: 5, key: 'horse', name: 'Cavalos', temp: [-10, -2, 18, 24], rain: [180, 280, 900, 1500], meat: 1.0, dairy: 0.3, eggs: 0, graze: 0.9, draft: true, nativeShare: 0.16 },
];

export const ANIMAL_COUNT = ANIMALS.length;

/** Trapezoidal suitability in [0,1] for a value against [min, optLo, optHi, max]. */
export function trapezoid(v: number, w: readonly [number, number, number, number]): number {
  if (v <= w[0] || v >= w[3]) return 0;
  if (v < w[1]) return (v - w[0]) / (w[1] - w[0]);
  if (v > w[2]) return (w[3] - v) / (w[3] - w[2]);
  return 1;
}

/** Climatic suitability of a crop (0..1). `water` adds effective rainfall from irrigation/rivers. */
export function cropSuitability(crop: CropDef, tMean: number, precip: number, extraWater = 0): number {
  const t = trapezoid(tMean, crop.temp);
  if (t <= 0) return 0;
  const r = trapezoid(precip + extraWater, crop.rain);
  return t * r;
}

export function animalSuitability(a: AnimalDef, tMean: number, precip: number): number {
  return trapezoid(tMean, a.temp) * trapezoid(precip, a.rain);
}
