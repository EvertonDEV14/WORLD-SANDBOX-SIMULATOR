/**
 * Biome catalogue. Only real terrestrial ecosystems are represented.
 *
 * Food figures are expressed in "rations": one ration feeds one adult for one month.
 * `plants` / `game` are the sustainable wild yield of one tile over a full year, which is what
 * limits hunter-gatherer density (≈0.05–0.3 people per tile, in line with ethnographic ranges).
 */

export const Biome = {
  OCEAN: 0,
  SHELF: 1,
  LAKE: 2,
  ICE: 3,
  TUNDRA: 4,
  TAIGA: 5,
  TEMPERATE_FOREST: 6,
  PRAIRIE: 7,
  STEPPE: 8,
  COLD_DESERT: 9,
  HOT_DESERT: 10,
  MEDITERRANEAN: 11,
  CHAPARRAL: 12,
  SUBTROPICAL_FOREST: 13,
  TROPICAL_RAINFOREST: 14,
  TROPICAL_SEASONAL: 15,
  SAVANNA: 16,
  ALPINE: 17,
  WETLAND: 18,
  MANGROVE: 19,
} as const;

export type BiomeId = (typeof Biome)[keyof typeof Biome];

export interface BiomeDef {
  id: number;
  key: string;
  name: string;
  /** Flat colour used by the "biomes" map layer (sRGB 0-255). */
  color: [number, number, number];
  /** Typical tree canopy cover, 0..1. */
  forest: number;
  /** Wild edible plants, rations per tile per year. */
  plants: number;
  /** Huntable game, rations per tile per year. */
  game: number;
  /** Baseline soil fertility 0..1 before local modifiers. */
  fertility: number;
  /** Grazing capacity for herds (livestock units per tile). */
  pasture: number;
  water: boolean;
  description: string;
}

function def(
  id: number,
  key: string,
  name: string,
  color: [number, number, number],
  forest: number,
  plants: number,
  game: number,
  fertility: number,
  pasture: number,
  description: string,
  water = false,
): BiomeDef {
  return { id, key, name, color, forest, plants, game, fertility, pasture, water, description };
}

export const BIOMES: BiomeDef[] = [
  def(0, 'ocean', 'Oceano', [22, 48, 92], 0, 0, 0, 0, 0, 'Mar aberto e profundo.', true),
  def(1, 'shelf', 'Plataforma continental', [44, 92, 138], 0, 0, 0, 0, 0, 'Águas costeiras rasas, ricas em peixes.', true),
  def(2, 'lake', 'Lago', [58, 110, 150], 0, 0, 0, 0, 0, 'Água doce interior.', true),
  def(3, 'ice', 'Calota de gelo', [232, 240, 246], 0, 0, 0.05, 0, 0, 'Gelo permanente; praticamente inabitável.'),
  def(4, 'tundra', 'Tundra', [146, 150, 122], 0.02, 0.15, 0.9, 0.12, 0.25, 'Frio extremo, vegetação rasteira, solo congelado em parte do ano.'),
  def(5, 'taiga', 'Taiga', [58, 92, 72], 0.78, 0.5, 0.9, 0.28, 0.15, 'Grandes florestas de coníferas, invernos rigorosos e verões curtos.'),
  def(6, 'temperate_forest', 'Floresta temperada', [70, 124, 62], 0.8, 1.8, 1.6, 0.66, 0.35, 'Florestas de folhas largas com quatro estações bem definidas.'),
  def(7, 'prairie', 'Pradaria', [150, 172, 88], 0.06, 1.0, 2.4, 0.86, 1.0, 'Campos de gramíneas com solos profundos e muito férteis.'),
  def(8, 'steppe', 'Estepe', [188, 178, 112], 0.02, 0.6, 1.5, 0.5, 0.75, 'Campos semiáridos de gramíneas baixas.'),
  def(9, 'cold_desert', 'Deserto frio', [176, 164, 140], 0, 0.1, 0.25, 0.1, 0.15, 'Região árida com invernos gelados.'),
  def(10, 'hot_desert', 'Deserto quente', [222, 196, 142], 0, 0.08, 0.15, 0.08, 0.08, 'Pouquíssima chuva e grande variação térmica; vida concentrada em oásis e rios.'),
  def(11, 'mediterranean', 'Vegetação mediterrânea', [136, 148, 84], 0.34, 2.0, 1.4, 0.6, 0.6, 'Verões secos e invernos amenos e chuvosos.'),
  def(12, 'chaparral', 'Chaparral', [164, 150, 98], 0.14, 1.1, 1.0, 0.4, 0.5, 'Matagal denso e resistente à seca e ao fogo.'),
  def(13, 'subtropical_forest', 'Floresta subtropical', [58, 132, 76], 0.84, 2.0, 1.5, 0.64, 0.3, 'Florestas úmidas de verões quentes e invernos suaves.'),
  def(14, 'tropical_rainforest', 'Floresta tropical', [24, 96, 46], 0.96, 1.6, 1.0, 0.42, 0.1, 'Vegetação densa, chuvas frequentes e enorme biodiversidade.'),
  def(15, 'tropical_seasonal', 'Floresta tropical sazonal', [86, 138, 58], 0.7, 2.0, 1.5, 0.58, 0.35, 'Floresta tropical com estação seca marcada.'),
  def(16, 'savanna', 'Savana', [190, 176, 86], 0.16, 1.5, 2.6, 0.5, 0.9, 'Campos tropicais com árvores esparsas e grandes manadas.'),
  def(17, 'alpine', 'Região alpina', [150, 146, 140], 0.02, 0.15, 0.4, 0.1, 0.3, 'Alta montanha acima da linha das árvores.'),
  def(18, 'wetland', 'Pântano', [72, 104, 84], 0.42, 2.2, 1.6, 0.7, 0.2, 'Terras alagadas, muito produtivas e de difícil ocupação.'),
  def(19, 'mangrove', 'Manguezal', [44, 104, 88], 0.72, 1.4, 0.8, 0.3, 0.05, 'Floresta costeira tropical entre a terra e o mar.'),
];

export const BIOME_COUNT = BIOMES.length;

export function isWaterBiome(b: number): boolean {
  return b <= Biome.LAKE;
}

/**
 * Köppen-inspired classification from climate normals.
 *
 * @param tMean  annual mean temperature (°C)
 * @param tAmp   half the annual range, so warmest month ≈ tMean+tAmp and coldest ≈ tMean−tAmp
 * @param precip annual precipitation (mm)
 * @param season precipitation seasonality in [-1,1]; >0 means rain concentrated in the warm half
 * @param elev   elevation above sea level (m)
 */
export function classifyBiome(tMean: number, tAmp: number, precip: number, season: number, elev: number): number {
  const tWarm = tMean + tAmp;
  const tCold = tMean - tAmp;
  if (tWarm < 0.5) return Biome.ICE;
  if (tWarm < 9.5) {
    // Cold because of altitude rather than latitude → alpine zone.
    return tWarm + elev * 0.0065 >= 12 && elev > 1100 ? Biome.ALPINE : Biome.TUNDRA;
  }
  // Köppen aridity threshold (mm): more rain is needed where it falls in the hot season.
  const summerShare = 0.5 + 0.5 * season;
  const pth = 20 * tMean + (summerShare >= 0.7 ? 280 : summerShare >= 0.3 ? 140 : 0);
  if (precip < pth * 0.5 || precip < 110) return tMean >= 17 ? Biome.HOT_DESERT : Biome.COLD_DESERT;
  if (precip < pth) return tMean >= 18 ? Biome.SAVANNA : Biome.STEPPE;

  if (tCold >= 17.5) {
    if (precip >= 1900 || (precip >= 1500 && Math.abs(season) < 0.45)) return Biome.TROPICAL_RAINFOREST;
    if (precip >= 1050) return Biome.TROPICAL_SEASONAL;
    return Biome.SAVANNA;
  }
  if (tCold > -3) {
    // Temperate (Köppen C).
    if (season < -0.3 && precip < 1000) return precip >= 480 ? Biome.MEDITERRANEAN : Biome.CHAPARRAL;
    if (precip < pth * 1.45) return tMean >= 15 ? Biome.CHAPARRAL : Biome.PRAIRIE;
    if (tWarm >= 22 && tMean >= 14.5) return Biome.SUBTROPICAL_FOREST;
    return Biome.TEMPERATE_FOREST;
  }
  // Continental (Köppen D).
  if (tWarm >= 18.5 || tMean >= 3.5) {
    if (precip < pth * 1.5 + 60) return Biome.PRAIRIE;
    return Biome.TEMPERATE_FOREST;
  }
  return Biome.TAIGA;
}
