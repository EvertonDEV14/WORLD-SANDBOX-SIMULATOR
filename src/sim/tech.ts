/**
 * Technology: what a community knows how to do.
 *
 * Knowledge is held per settlement. A technology becomes researchable only when its prerequisites
 * are known, and it advances only as fast as local conditions justify it: nobody domesticates
 * wheat where no wild wheat grows, nobody smelts copper without ore and kilns. Neighbours that
 * already master something teach it far faster than it can be invented.
 */

export const Tech = {
  STONE_TOOLS: 0,
  FIRE: 1,
  LANGUAGE: 2,
  CLOTHING: 3,
  SHELTER: 4,
  BOW: 5,
  FISHING: 6,
  RAFTS: 7,
  POLISHED_STONE: 8,
  POTTERY: 9,
  AGRICULTURE: 10,
  HERDING: 11,
  WEAVING: 12,
  IRRIGATION: 13,
  WHEEL: 14,
  PLOUGH: 15,
  COPPER: 16,
  BRONZE: 17,
  MASONRY: 18,
  WRITING: 19,
  SAILING: 20,
  CALENDAR: 21,
  IRON: 22,
} as const;
export const TECH_COUNT = 23;

export const Era = {
  PALEOLITHIC: 0,
  MESOLITHIC: 1,
  NEOLITHIC: 2,
  COPPER: 3,
  BRONZE: 4,
  IRON: 5,
  ANTIQUITY: 6,
} as const;

export const ERA_NAMES = [
  'Paleolítico',
  'Mesolítico',
  'Neolítico',
  'Idade do Cobre',
  'Idade do Bronze',
  'Idade do Ferro',
  'Antiguidade',
];

/** Eras that exist in the design but whose systems are not implemented yet. */
export const FUTURE_ERAS = [
  'Idade Média',
  'Renascimento',
  'Revolução Científica',
  'Revolução Industrial',
  'Idade Contemporânea',
  'Era Digital',
  'Era Moderna Avançada',
  'Futuro tecnológico',
];

export interface TechDef {
  id: number;
  name: string;
  /** Research effort in thinker-months. */
  cost: number;
  requires: number[];
  /** Era this technology belongs to (reaching it advances the settlement's era). */
  era: number;
  area: string;
  effect: string;
}

const T = Tech;
function t(id: number, name: string, cost: number, requires: number[], era: number, area: string, effect: string): TechDef {
  return { id, name, cost, requires, era, area, effect };
}

export const TECHS: TechDef[] = [
  t(T.STONE_TOOLS, 'Ferramentas de pedra lascada', 5000, [], 0, 'Engenharia', 'Caça e coleta mais produtivas; permite fabricar utensílios.'),
  t(T.FIRE, 'Domínio do fogo', 15000, [], 0, 'Energia', 'Cozinhar melhora a nutrição; aquece, protege e conserva carnes.'),
  t(T.LANGUAGE, 'Linguagem e tradição oral', 14000, [T.FIRE], 0, 'Comunicação', 'O conhecimento passa entre gerações; grupos maiores permanecem unidos.'),
  t(T.CLOTHING, 'Vestimentas de pele', 30000, [T.STONE_TOOLS], 0, 'Engenharia', 'Permite viver em climas frios.'),
  t(T.SHELTER, 'Abrigos construídos', 30000, [T.STONE_TOOLS, T.FIRE], 0, 'Construção', 'Cabanas duráveis: menos mortes por exposição e primeiros povoados fixos.'),
  t(T.FISHING, 'Pesca com anzóis e redes', 55000, [T.STONE_TOOLS], 1, 'Agricultura', 'Rios, lagos e costas passam a alimentar muito mais gente.'),
  t(T.BOW, 'Arco e flecha', 60000, [T.STONE_TOOLS, T.LANGUAGE], 1, 'Engenharia', 'A caça rende mais com menos risco.'),
  t(T.RAFTS, 'Jangadas e canoas', 90000, [T.FISHING, T.SHELTER], 1, 'Transportes', 'Pesca em águas abertas e travessia de rios e estreitos.'),
  t(T.POLISHED_STONE, 'Pedra polida', 120000, [T.BOW], 2, 'Engenharia', 'Machados e enxadas: derrubar mata, lavrar a terra, construir casas.'),
  t(T.POTTERY, 'Cerâmica', 170000, [T.FIRE, T.SHELTER], 2, 'Engenharia', 'Armazenar grãos e líquidos reduz muito as perdas de alimento.'),
  t(T.AGRICULTURE, 'Agricultura', 320000, [T.POLISHED_STONE], 2, 'Agricultura', 'Cultivo de plantas domesticadas: muito mais alimento por área.'),
  t(T.HERDING, 'Domesticação de animais', 240000, [T.BOW, T.SHELTER], 2, 'Agricultura', 'Rebanhos fornecem carne, leite, ovos, peles e tração.'),
  t(T.WEAVING, 'Tecelagem', 280000, [T.SHELTER, T.POLISHED_STONE], 2, 'Engenharia', 'Tecidos de fibras e lã; base para velas.'),
  t(T.IRRIGATION, 'Irrigação', 1400000, [T.AGRICULTURE], 2, 'Agricultura', 'Canais levam água dos rios às lavouras: colheitas em terras secas.'),
  t(T.WHEEL, 'Roda', 2400000, [T.POTTERY, T.HERDING], 3, 'Transportes', 'Carroças e torno de oleiro: transporte e ofícios mais eficientes.'),
  t(T.PLOUGH, 'Arado de tração animal', 2400000, [T.AGRICULTURE, T.HERDING], 3, 'Agricultura', 'Um lavrador cultiva o dobro da área.'),
  t(T.COPPER, 'Metalurgia do cobre', 4500000, [T.POTTERY, T.POLISHED_STONE], 3, 'Metalurgia', 'Fundição de cobre: primeiras ferramentas de metal.'),
  t(T.BRONZE, 'Bronze', 10000000, [T.COPPER], 4, 'Metalurgia', 'Liga de cobre e estanho: ferramentas duras e duráveis.'),
  t(T.MASONRY, 'Alvenaria', 3500000, [T.POLISHED_STONE, T.POTTERY], 3, 'Construção', 'Casas de pedra, muralhas e monumentos.'),
  t(T.WRITING, 'Escrita', 9000000, [T.POTTERY, T.AGRICULTURE], 4, 'Comunicação', 'Registros e administração: saber acumulado e governos maiores.'),
  t(T.SAILING, 'Navegação a vela', 6000000, [T.RAFTS, T.WEAVING], 4, 'Transportes', 'Viagens marítimas longas; colonização de costas distantes.'),
  t(T.CALENDAR, 'Calendário e astronomia', 6000000, [T.AGRICULTURE, T.LANGUAGE], 4, 'Comunicação', 'Plantio e colheita no tempo certo.'),
  t(T.IRON, 'Metalurgia do ferro', 26000000, [T.BRONZE, T.MASONRY], 5, 'Metalurgia', 'Ferro abundante: ferramentas superiores para todos.'),
];

/** Era implied by a set of known technologies. */
export function eraOf(known: Uint8Array): number {
  if (known[T.IRON] && known[T.WRITING]) return Era.ANTIQUITY;
  if (known[T.IRON]) return Era.IRON;
  if (known[T.BRONZE]) return Era.BRONZE;
  if (known[T.COPPER]) return Era.COPPER;
  if (known[T.AGRICULTURE] || known[T.HERDING]) return Era.NEOLITHIC;
  if (known[T.BOW] || known[T.FISHING]) return Era.MESOLITHIC;
  return Era.PALEOLITHIC;
}

/** Productivity multiplier of the best tools a community can make. */
export function toolTier(known: Uint8Array, hasCopper: boolean, hasTin: boolean, hasIron: boolean): number {
  if (known[T.IRON] && hasIron) return 1.75;
  if (known[T.BRONZE] && hasCopper && hasTin) return 1.45;
  if (known[T.COPPER] && hasCopper) return 1.25;
  if (known[T.POLISHED_STONE]) return 1.15;
  if (known[T.STONE_TOOLS]) return 1;
  return 0.7;
}

export function toolTierName(tier: number): string {
  if (tier >= 1.75) return 'Ferro';
  if (tier >= 1.45) return 'Bronze';
  if (tier >= 1.25) return 'Cobre';
  if (tier >= 1.15) return 'Pedra polida';
  if (tier >= 1) return 'Pedra lascada';
  return 'Mãos e paus';
}
