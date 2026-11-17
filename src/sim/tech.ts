/**
 * Technology: what a community knows how to do.
 *
 * Knowledge is held per settlement. A technology becomes researchable only when its prerequisites
 * are known, and it advances only as fast as local conditions justify it: nobody domesticates
 * wheat where no wild wheat grows, nobody smelts copper without ore and kilns, nobody builds steam
 * engines without coal. Neighbours — above all, other cities of the same country — teach what they
 * know far faster than it can be invented, so knowledge spreads along borders and trade routes and
 * every country develops at its own speed.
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
  // Antiquity → Middle Ages
  COINAGE: 23,
  LAW: 24,
  FEUDALISM: 25,
  WATERMILL: 26,
  CROP_ROTATION: 27,
  UNIVERSITY: 28,
  CASTLES: 29,
  // Age of Discovery
  PRINTING: 30,
  NAVIGATION: 31,
  GUNPOWDER: 32,
  BANKING: 33,
  SCIENCE: 34,
  // Industrial era
  STEAM: 35,
  INDUSTRY: 36,
  RAILWAY: 37,
  STEEL: 38,
  VACCINES: 39,
  DEMOCRACY: 40,
  FERTILIZERS: 41,
  TELEGRAPH: 42,
  // Contemporary era
  ELECTRICITY: 43,
  COMBUSTION: 44,
  AVIATION: 45,
  RADIO: 46,
  ANTIBIOTICS: 47,
  MECHANIZATION: 48,
  SKYSCRAPERS: 49,
  // Modern era
  NUCLEAR: 50,
  COMPUTERS: 51,
  INTERNET: 52,
  SPACEFLIGHT: 53,
  GREEN_REVOLUTION: 54,
  RENEWABLES: 55,
  HIGH_SPEED_RAIL: 56,
  MOBILE: 57,
  AI: 58,
} as const;
export const TECH_COUNT = 59;

export const Era = {
  PALEOLITHIC: 0,
  MESOLITHIC: 1,
  NEOLITHIC: 2,
  COPPER: 3,
  BRONZE: 4,
  IRON: 5,
  ANTIQUITY: 6,
  MEDIEVAL: 7,
  DISCOVERY: 8,
  INDUSTRIAL: 9,
  CONTEMPORARY: 10,
  MODERN: 11,
} as const;
export const ERA_COUNT = 12;

export const ERA_NAMES = [
  'Paleolítico',
  'Mesolítico',
  'Neolítico',
  'Idade do Cobre',
  'Idade do Bronze',
  'Idade do Ferro',
  'Antiguidade',
  'Idade Média',
  'Era dos Descobrimentos',
  'Era Industrial',
  'Era Contemporânea',
  'Era Moderna',
];

/** The broad historical periods the eras belong to. */
export const ERA_PERIOD = ['Era primitiva', 'Era primitiva', 'Era tribal', 'Antiguidade', 'Antiguidade', 'Antiguidade', 'Antiguidade', 'Idade Média', 'Era dos descobrimentos', 'Era industrial', 'Era contemporânea', 'Era moderna'];

/** Eras that exist in the design but whose systems are not implemented yet. */
export const FUTURE_ERAS = ['Futuro tecnológico (colonização espacial, cidades futuristas)'];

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
  // ── Antiquity and Middle Ages ──
  t(T.COINAGE, 'Moeda cunhada', 20000000, [T.WRITING, T.COPPER], 6, 'Economia', 'Moeda própria e mercados: cidades passam a comprar comida das aldeias.'),
  t(T.LAW, 'Leis e administração', 24000000, [T.WRITING, T.CALENDAR], 6, 'Governo', 'Códigos de leis, impostos e funcionários: Estados maiores e mais estáveis.'),
  t(T.FEUDALISM, 'Administração territorial', 50000000, [T.LAW, T.IRON], 7, 'Governo', 'Províncias, governadores e fronteiras: o reino passa a controlar todo o seu território.'),
  t(T.WATERMILL, 'Moinhos d’água e de vento', 45000000, [T.WHEEL, T.MASONRY, T.IRON], 7, 'Energia', 'Moagem e serrarias movidas a água e vento.'),
  t(T.CROP_ROTATION, 'Rotação de culturas', 55000000, [T.PLOUGH, T.CALENDAR], 7, 'Agricultura', 'Três campos em rodízio: colheitas um quarto maiores.'),
  t(T.UNIVERSITY, 'Universidades', 70000000, [T.LAW, T.WRITING], 7, 'Educação', 'Escolas superiores multiplicam o saber e formam médicos e juristas.'),
  t(T.CASTLES, 'Castelos e fortificações', 40000000, [T.MASONRY, T.IRON, T.LAW], 7, 'Militar', 'Muralhas de pedra que resistem a cercos.'),
  // ── Age of Discovery ──
  t(T.PRINTING, 'Imprensa', 160000000, [T.UNIVERSITY, T.WATERMILL], 8, 'Comunicação', 'Livros baratos: alfabetização e ciência se espalham depressa.'),
  t(T.NAVIGATION, 'Navegação oceânica', 180000000, [T.SAILING, T.UNIVERSITY], 8, 'Transportes', 'Caravelas e bússolas: travessia de oceanos e rotas comerciais distantes.'),
  t(T.GUNPOWDER, 'Pólvora', 150000000, [T.CASTLES, T.UNIVERSITY], 8, 'Militar', 'Armas de fogo e canhões mudam a guerra.'),
  t(T.BANKING, 'Bancos e companhias por ações', 200000000, [T.COINAGE, T.PRINTING], 8, 'Economia', 'Crédito e sociedades por ações: surgem as primeiras empresas.'),
  t(T.SCIENCE, 'Método científico', 260000000, [T.PRINTING, T.UNIVERSITY], 8, 'Ciência', 'Experimentos e matemática aceleram todas as descobertas.'),
  // ── Industrial era ──
  t(T.STEAM, 'Máquina a vapor', 600000000, [T.SCIENCE, T.IRON], 9, 'Energia', 'Força do carvão: bombas, teares e locomotivas.'),
  t(T.INDUSTRY, 'Fábricas e indústria', 700000000, [T.STEAM, T.BANKING], 9, 'Indústria', 'Produção em massa: operários, fábricas e êxodo rural.'),
  t(T.RAILWAY, 'Ferrovias', 800000000, [T.STEAM, T.STEEL], 9, 'Transportes', 'Trens ligam as cidades; mercadorias e pessoas viajam depressa.'),
  t(T.STEEL, 'Aço industrial', 650000000, [T.STEAM, T.IRON], 9, 'Metalurgia', 'Aço barato para trilhos, pontes, navios e máquinas.'),
  t(T.VACCINES, 'Vacinas e saneamento', 700000000, [T.SCIENCE], 9, 'Medicina', 'Vacinas, esgotos e água limpa derrubam a mortalidade infantil.'),
  t(T.DEMOCRACY, 'Democracia constitucional', 500000000, [T.PRINTING, T.LAW], 9, 'Governo', 'Constituições, partidos e eleições.'),
  t(T.FERTILIZERS, 'Adubos químicos', 900000000, [T.SCIENCE, T.INDUSTRY], 9, 'Agricultura', 'Fertilizantes dobram as colheitas.'),
  t(T.TELEGRAPH, 'Telégrafo', 650000000, [T.SCIENCE, T.STEEL], 9, 'Comunicação', 'Notícias atravessam continentes em minutos.'),
  // ── Contemporary era ──
  t(T.ELECTRICITY, 'Eletricidade', 2200000000, [T.TELEGRAPH, T.STEAM], 10, 'Energia', 'Usinas e redes elétricas: luz, motores e indústria moderna.'),
  t(T.COMBUSTION, 'Motor a combustão', 2400000000, [T.STEEL, T.INDUSTRY], 10, 'Transportes', 'Carros, caminhões, ônibus e motocicletas; o petróleo vira riqueza.'),
  t(T.AVIATION, 'Aviação', 3000000000, [T.COMBUSTION, T.ELECTRICITY], 10, 'Transportes', 'Aviões e aeroportos ligam o mundo.'),
  t(T.RADIO, 'Rádio e telefone', 2600000000, [T.ELECTRICITY], 10, 'Comunicação', 'Rádio, telefone e televisão.'),
  t(T.ANTIBIOTICS, 'Antibióticos', 2800000000, [T.VACCINES, T.ELECTRICITY], 10, 'Medicina', 'Infecções deixam de matar; a expectativa de vida dispara.'),
  t(T.MECHANIZATION, 'Mecanização agrícola', 2600000000, [T.COMBUSTION, T.FERTILIZERS], 10, 'Agricultura', 'Tratores e colheitadeiras: poucos agricultores alimentam muitos.'),
  t(T.SKYSCRAPERS, 'Concreto armado e arranha-céus', 2500000000, [T.STEEL, T.ELECTRICITY], 10, 'Construção', 'Elevadores e concreto: cidades crescem para o alto.'),
  // ── Modern era ──
  t(T.NUCLEAR, 'Energia nuclear', 7000000000, [T.ELECTRICITY, T.SCIENCE, T.RADIO], 11, 'Energia', 'Usinas nucleares; exige urânio.'),
  t(T.COMPUTERS, 'Computadores', 8000000000, [T.ELECTRICITY, T.RADIO], 11, 'Computação', 'Máquinas que calculam: nasce a indústria de tecnologia.'),
  t(T.INTERNET, 'Internet', 10000000000, [T.COMPUTERS], 11, 'Computação', 'O mundo conectado: comércio, informação e serviços digitais.'),
  t(T.SPACEFLIGHT, 'Foguetes e satélites', 12000000000, [T.COMPUTERS, T.AVIATION], 11, 'Exploração espacial', 'Satélites, centros de lançamento e missões espaciais.'),
  t(T.GREEN_REVOLUTION, 'Revolução verde', 9000000000, [T.MECHANIZATION, T.ANTIBIOTICS], 11, 'Agricultura', 'Sementes melhoradas: a fome recua no mundo todo.'),
  t(T.RENEWABLES, 'Energias renováveis', 12000000000, [T.ELECTRICITY, T.COMPUTERS], 11, 'Energia', 'Energia solar e eólica.'),
  t(T.HIGH_SPEED_RAIL, 'Trem de alta velocidade', 11000000000, [T.RAILWAY, T.COMPUTERS], 11, 'Transportes', 'Trens a 300 km/h entre as grandes cidades.'),
  t(T.MOBILE, 'Telefonia móvel', 11000000000, [T.COMPUTERS, T.RADIO], 11, 'Comunicação', 'Celulares e smartphones.'),
  t(T.AI, 'Inteligência artificial', 25000000000, [T.INTERNET], 11, 'Computação', 'Máquinas que aprendem: a fronteira do conhecimento.'),
];

/** Era implied by a set of known technologies. */
export function eraOf(known: Uint8Array): number {
  if (known[T.COMPUTERS]) return Era.MODERN;
  if (known[T.ELECTRICITY] || known[T.COMBUSTION]) return Era.CONTEMPORARY;
  if (known[T.STEAM]) return Era.INDUSTRIAL;
  if (known[T.PRINTING] || known[T.NAVIGATION] || known[T.GUNPOWDER]) return Era.DISCOVERY;
  if (known[T.FEUDALISM] || known[T.CASTLES] || known[T.UNIVERSITY]) return Era.MEDIEVAL;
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
  if (known[T.MECHANIZATION]) return 4;
  if (known[T.STEEL]) return 2.6;
  if (known[T.IRON] && hasIron) return known[T.WATERMILL] ? 1.95 : 1.75;
  if (known[T.BRONZE] && hasCopper && hasTin) return 1.45;
  if (known[T.COPPER] && hasCopper) return 1.25;
  if (known[T.POLISHED_STONE]) return 1.15;
  if (known[T.STONE_TOOLS]) return 1;
  return 0.7;
}

export function toolTierName(tier: number): string {
  if (tier >= 4) return 'Máquinas';
  if (tier >= 2.6) return 'Aço';
  if (tier >= 1.75) return 'Ferro';
  if (tier >= 1.45) return 'Bronze';
  if (tier >= 1.25) return 'Cobre';
  if (tier >= 1.15) return 'Pedra polida';
  if (tier >= 1) return 'Pedra lascada';
  return 'Mãos e paus';
}

/** Multiplier on the harvest from agricultural technology (on top of the crop's natural yield). */
export function farmYieldFactor(k: Uint8Array): number {
  let f = 1;
  if (k[T.CALENDAR]) f *= 1.1;
  if (k[T.CROP_ROTATION]) f *= 1.25;
  if (k[T.FERTILIZERS]) f *= 1.9;
  if (k[T.MECHANIZATION]) f *= 1.25;
  if (k[T.GREEN_REVOLUTION]) f *= 1.7;
  return f;
}

/** Labour (worker-equivalents) needed to cultivate one tile, before tool quality. */
export function farmLaborPerTile(k: Uint8Array, draft: boolean): number {
  let w = 40;
  if (draft) w /= 2;
  if (k[T.CROP_ROTATION]) w *= 0.9;
  if (k[T.STEAM]) w *= 0.8;
  if (k[T.MECHANIZATION]) w /= 9;
  if (k[T.GREEN_REVOLUTION]) w *= 0.8;
  return w;
}

/** Multiplier on research speed from institutions of knowledge. */
export function researchFactor(k: Uint8Array): number {
  let f = 1;
  if (k[T.LANGUAGE]) f *= 1.5;
  if (k[T.WRITING]) f *= 1.6;
  if (k[T.UNIVERSITY]) f *= 1.4;
  if (k[T.PRINTING]) f *= 1.7;
  if (k[T.SCIENCE]) f *= 2;
  if (k[T.TELEGRAPH]) f *= 1.1;
  if (k[T.COMPUTERS]) f *= 1.8;
  if (k[T.INTERNET]) f *= 1.5;
  if (k[T.AI]) f *= 1.5;
  return f;
}

/** Military technology level (strength per soldier). */
export function militaryTech(k: Uint8Array): number {
  if (k[T.COMPUTERS]) return 22;
  if (k[T.AVIATION]) return 14;
  if (k[T.COMBUSTION]) return 9;
  if (k[T.STEEL]) return 5.5;
  if (k[T.GUNPOWDER]) return 3;
  if (k[T.IRON]) return 1.6;
  if (k[T.BRONZE]) return 1.3;
  if (k[T.COPPER]) return 1.15;
  return 1;
}

/** Defensive multiplier of a settlement's fortifications. */
export function fortFactor(k: Uint8Array, palisade: boolean): number {
  if (k[T.STEEL]) return 1.3;
  if (k[T.GUNPOWDER]) return k[T.CASTLES] ? 1.5 : 1.3;
  if (k[T.CASTLES]) return 2.4;
  if (palisade) return 1.5;
  return 1;
}

/** Labour productivity of non-farm work (international dollars per worker-year). */
export const ERA_PRODUCTIVITY = [250, 300, 380, 450, 520, 600, 800, 1000, 1600, 5000, 30000, 95000];

/** Tiles of open water a group can cross with the boats it knows how to build. */
export function waterReachOf(k: Uint8Array): number {
  if (k[T.AVIATION]) return 400;
  if (k[T.NAVIGATION]) return 220;
  if (k[T.SAILING]) return 60;
  if (k[T.RAFTS]) return 7;
  return 1;
}
