/** Shared constants of the simulation. Plain const objects (no TS enums) so they erase cleanly. */

export const Sex = { FEMALE: 0, MALE: 1 } as const;

// ───────────── occupations ─────────────

export const Job = {
  NONE: 0,
  FORAGER: 1,
  HUNTER: 2,
  FISHER: 3,
  FARMER: 4,
  HERDER: 5,
  WOODCUTTER: 6,
  MINER: 7,
  BUILDER: 8,
  ARTISAN: 9,
  SMITH: 10,
  HEALER: 11,
  LEADER: 12,
  SCHOLAR: 13,
  // Professions of complex and modern societies.
  WORKER: 14,
  MERCHANT: 15,
  DRIVER: 16,
  TEACHER: 17,
  DOCTOR: 18,
  ENGINEER: 19,
  SCIENTIST: 20,
  POLICE: 21,
  SOLDIER: 22,
  BUSINESS: 23,
  POLITICIAN: 24,
  CLERK: 25,
  ARTIST: 26,
  PROGRAMMER: 27,
  STUDENT: 28,
  RETIRED: 29,
  UNEMPLOYED: 30,
} as const;
export const JOB_COUNT = 31;

/** [masculine, feminine] */
export const JOB_NAMES: [string, string][] = [
  ['Sem ocupação', 'Sem ocupação'],
  ['Coletor', 'Coletora'],
  ['Caçador', 'Caçadora'],
  ['Pescador', 'Pescadora'],
  ['Agricultor', 'Agricultora'],
  ['Pastor', 'Pastora'],
  ['Lenhador', 'Lenhadora'],
  ['Mineiro', 'Mineira'],
  ['Construtor', 'Construtora'],
  ['Artesão', 'Artesã'],
  ['Metalurgista', 'Metalurgista'],
  ['Curandeiro', 'Curandeira'],
  ['Líder', 'Líder'],
  ['Escriba', 'Escriba'],
  ['Operário', 'Operária'],
  ['Comerciante', 'Comerciante'],
  ['Motorista', 'Motorista'],
  ['Professor', 'Professora'],
  ['Médico', 'Médica'],
  ['Engenheiro', 'Engenheira'],
  ['Cientista', 'Cientista'],
  ['Policial', 'Policial'],
  ['Soldado', 'Soldado'],
  ['Empresário', 'Empresária'],
  ['Político', 'Política'],
  ['Funcionário público', 'Funcionária pública'],
  ['Artista', 'Artista'],
  ['Programador', 'Programadora'],
  ['Estudante', 'Estudante'],
  ['Aposentado', 'Aposentada'],
  ['Desempregado', 'Desempregada'],
];

/** Pre-modern names of professions that change with the times: [era threshold, masculine, feminine]. */
export const JOB_ERA_NAMES: Partial<Record<number, [number, string, string][]>> = {
  11: [[9, 'Médico', 'Médica']], // healer
  13: [[8, 'Erudito', 'Erudita'], [9, 'Cientista', 'Cientista']], // scholar
  22: [[0, 'Guerreiro', 'Guerreira'], [7, 'Soldado', 'Soldado']], // soldier
  14: [[0, 'Trabalhador', 'Trabalhadora'], [9, 'Operário', 'Operária']], // worker
  16: [[0, 'Carroceiro', 'Carroceira'], [10, 'Motorista', 'Motorista']], // driver
  21: [[0, 'Guarda', 'Guarda'], [9, 'Policial', 'Policial']], // police
  25: [[0, 'Escrivão', 'Escrivã'], [9, 'Funcionário público', 'Funcionária pública']], // clerk
  23: [[0, 'Mercador', 'Mercadora'], [9, 'Empresário', 'Empresária']], // business
};

export function jobName(job: number, female: boolean, era: number): string {
  const variants = JOB_ERA_NAMES[job];
  let name = JOB_NAMES[job][female ? 1 : 0];
  if (variants) for (const [from, m, f] of variants) if (era >= from) name = female ? f : m;
  return name;
}

/** Jobs that need schooling: minimum education level (0 none, 1 basic, 2 secondary, 3 higher). */
export const JOB_EDUCATION = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 3, 3, 3, 1, 0, 1, 1, 1, 0, 3, 0, 0, 0];

/** Jobs that are part of the food supply (counted as agriculture in the national accounts). */
export function isFoodJob(j: number): boolean {
  return j === Job.FORAGER || j === Job.HUNTER || j === Job.FISHER || j === Job.FARMER || j === Job.HERDER;
}

// ───────────── skills ─────────────

export const Skill = {
  FORAGE: 0,
  HUNT: 1,
  FISH: 2,
  FARM: 3,
  HERD: 4,
  CRAFT: 5,
  BUILD: 6,
  LEAD: 7,
  LORE: 8,
  LABOR: 9,
} as const;
export const SKILL_COUNT = 10;
export const SKILL_NAMES = ['Coleta', 'Caça', 'Pesca', 'Agricultura', 'Pastoreio', 'Ofícios', 'Construção', 'Liderança', 'Saber', 'Trabalho braçal'];

/** Skill exercised by each job. */
export const JOB_SKILL = [
  Skill.LABOR, Skill.FORAGE, Skill.HUNT, Skill.FISH, Skill.FARM, Skill.HERD, Skill.LABOR,
  Skill.LABOR, Skill.BUILD, Skill.CRAFT, Skill.CRAFT, Skill.LORE, Skill.LEAD, Skill.LORE,
  // worker, merchant, driver, teacher, doctor, engineer, scientist, police, soldier
  Skill.LABOR, Skill.CRAFT, Skill.LABOR, Skill.LORE, Skill.LORE, Skill.BUILD, Skill.LORE, Skill.LABOR, Skill.HUNT,
  // business, politician, clerk, artist, programmer, student, retired, unemployed
  Skill.LEAD, Skill.LEAD, Skill.LORE, Skill.CRAFT, Skill.LORE, Skill.LORE, Skill.LABOR, Skill.LABOR,
];

// ───────────── personality ─────────────

export const Trait = {
  AMBITION: 0,
  OPENNESS: 1,
  ALTRUISM: 2,
  COURAGE: 3,
  INTELLECT: 4,
  IMPULSE: 5,
  AGGRESSION: 6,
  DILIGENCE: 7,
  SOCIABILITY: 8,
  FAITH: 9,
} as const;
export const TRAIT_COUNT = 10;

/** [positive pole (m, f), negative pole (m, f), axis name] */
export const TRAIT_LABELS: { pos: [string, string]; neg: [string, string]; axis: string }[] = [
  { pos: ['Ambicioso', 'Ambiciosa'], neg: ['Acomodado', 'Acomodada'], axis: 'Ambição' },
  { pos: ['Liberal', 'Liberal'], neg: ['Conservador', 'Conservadora'], axis: 'Abertura ao novo' },
  { pos: ['Generoso', 'Generosa'], neg: ['Egoísta', 'Egoísta'], axis: 'Generosidade' },
  { pos: ['Corajoso', 'Corajosa'], neg: ['Medroso', 'Medrosa'], axis: 'Coragem' },
  { pos: ['Inteligente', 'Inteligente'], neg: ['Simplório', 'Simplória'], axis: 'Inteligência' },
  { pos: ['Impulsivo', 'Impulsiva'], neg: ['Ponderado', 'Ponderada'], axis: 'Impulsividade' },
  { pos: ['Agressivo', 'Agressiva'], neg: ['Pacífico', 'Pacífica'], axis: 'Agressividade' },
  { pos: ['Trabalhador', 'Trabalhadora'], neg: ['Preguiçoso', 'Preguiçosa'], axis: 'Disposição' },
  { pos: ['Sociável', 'Sociável'], neg: ['Reservado', 'Reservada'], axis: 'Sociabilidade' },
  { pos: ['Devoto', 'Devota'], neg: ['Cético', 'Cética'], axis: 'Espiritualidade' },
];

// ───────────── life goals ─────────────

export const Goal = {
  NONE: 0,
  SURVIVE: 1,
  FAMILY: 2,
  PROVIDE: 3,
  MASTERY: 4,
  LEAD: 5,
  EXPLORE: 6,
  WEALTH: 7,
  WISDOM: 8,
  PROTECT: 9,
  REST: 10,
} as const;
export const GOAL_NAMES = [
  'Crescer e aprender',
  'Sobreviver',
  'Formar uma família',
  'Sustentar a família',
  'Dominar seu ofício',
  'Liderar seu povo',
  'Conhecer novas terras',
  'Prosperar',
  'Buscar conhecimento',
  'Proteger os seus',
  'Descansar e aconselhar',
];

// ───────────── memories ─────────────

export const Mem = {
  NONE: 0,
  CHILD_BORN: 1,
  PARENT_DIED: 2,
  SPOUSE_DIED: 3,
  CHILD_DIED: 4,
  MARRIED: 5,
  MOVED: 6,
  FOUNDED: 7,
  JOB_CHANGED: 8,
  BECAME_LEADER: 9,
  FAMINE: 10,
  DISASTER: 11,
  DISCOVERY: 12,
  FRIEND_MADE: 13,
  FRIEND_DIED: 14,
  EPIDEMIC: 15,
  NEW_HOME: 16,
  LOST_HOME: 17,
  SIBLING_DIED: 18,
  ARRIVED: 19,
  LOST_JOB: 20,
  HIRED: 21,
  GRADUATED: 22,
  ELECTED: 23,
  WAR: 24,
  REFUGEE: 25,
  FOUNDED_COMPANY: 26,
  RETIRED: 27,
  APPOINTED: 28,
} as const;
export const MEM_SLOTS = 10;

// ───────────── causes of death ─────────────

export const Death = {
  UNKNOWN: 0,
  OLD_AGE: 1,
  ILLNESS: 2,
  STARVATION: 3,
  INFANT: 4,
  CHILDBIRTH: 5,
  EXPOSURE: 6,
  EPIDEMIC: 7,
  ACCIDENT: 8,
  EARTHQUAKE: 9,
  ERUPTION: 10,
  METEOR: 11,
  FIRE: 12,
  FLOOD: 13,
  STORM: 14,
  DIVINE: 15,
  WAR: 16,
  ASSASSINATION: 17,
  ATTACK: 18,
} as const;
export const DEATH_NAMES = [
  'causa desconhecida',
  'velhice',
  'doença',
  'fome',
  'mortalidade infantil',
  'complicações no parto',
  'frio e exposição',
  'epidemia',
  'acidente',
  'terremoto',
  'erupção vulcânica',
  'impacto de meteoro',
  'incêndio',
  'inundação',
  'tempestade',
  'intervenção divina',
  'guerra',
  'assassinato',
  'atentado',
];

// ───────────── goods ─────────────

export const Good = {
  WOOD: 0,
  STONE: 1,
  CLAY: 2,
  HIDES: 3,
  CLOTH: 4,
  TOOLS: 5,
  POTTERY: 6,
  COPPER: 7,
  TIN: 8,
  BRONZE: 9,
  IRON: 10,
  GOLD: 11,
  SILVER: 12,
  SALT: 13,
} as const;
export const GOOD_COUNT = 14;
export const GOOD_NAMES = ['Madeira', 'Pedra', 'Argila', 'Peles', 'Tecidos', 'Ferramentas', 'Cerâmica', 'Cobre', 'Estanho', 'Bronze', 'Ferro', 'Ouro', 'Prata', 'Sal'];

// ───────────── buildings ─────────────

export const Building = {
  SHELTER: 0,
  HUT: 1,
  HOUSE: 2,
  STONE_HOUSE: 3,
  GRANARY: 4,
  WORKSHOP: 5,
  KILN: 6,
  SMITHY: 7,
  SHRINE: 8,
  HALL: 9,
  PALISADE: 10,
  WELL: 11,
  CORRAL: 12,
  DOCK: 13,
  /** Organises the extraction of the town's deposits (one per town). */
  MINE_CENTER: 14,
  /** Grinds grain into flour. */
  MILL: 15,
  /** Bakes flour into bread. */
  BAKERY: 16,
  /** Slaughters and cuts meat; salts and smokes it. */
  BUTCHER: 17,
  /** Stalls where food and goods change hands. */
  MARKET: 18,
  /** Stores food and goods. */
  WAREHOUSE: 19,
  /** Turns milk into cheese and butter. */
  DAIRY: 20,
} as const;
export const BUILDING_COUNT = 21;

export interface BuildingDef {
  id: number;
  name: string;
  /** People housed (dwellings only). */
  housing: number;
  /** Builder-months of work. */
  work: number;
  wood: number;
  stone: number;
  clay: number;
  hides: number;
}

export const BUILDINGS: BuildingDef[] = [
  { id: 0, name: 'Abrigo', housing: 5, work: 0.25, wood: 1, stone: 0, clay: 0, hides: 1 },
  { id: 1, name: 'Cabana', housing: 6, work: 1.2, wood: 5, stone: 0, clay: 1, hides: 0 },
  { id: 2, name: 'Casa', housing: 7, work: 3, wood: 10, stone: 2, clay: 4, hides: 0 },
  { id: 3, name: 'Casa de pedra', housing: 8, work: 6, wood: 6, stone: 14, clay: 2, hides: 0 },
  { id: 4, name: 'Celeiro', housing: 0, work: 5, wood: 12, stone: 4, clay: 4, hides: 0 },
  { id: 5, name: 'Oficina', housing: 0, work: 4, wood: 10, stone: 3, clay: 0, hides: 0 },
  { id: 6, name: 'Forno de cerâmica', housing: 0, work: 3, wood: 2, stone: 6, clay: 8, hides: 0 },
  { id: 7, name: 'Forja', housing: 0, work: 6, wood: 6, stone: 10, clay: 6, hides: 0 },
  { id: 8, name: 'Santuário', housing: 0, work: 8, wood: 10, stone: 10, clay: 0, hides: 0 },
  { id: 9, name: 'Casa do chefe', housing: 10, work: 12, wood: 24, stone: 10, clay: 4, hides: 0 },
  { id: 10, name: 'Paliçada', housing: 0, work: 14, wood: 40, stone: 0, clay: 0, hides: 0 },
  { id: 11, name: 'Poço', housing: 0, work: 4, wood: 2, stone: 8, clay: 0, hides: 0 },
  { id: 12, name: 'Curral', housing: 0, work: 3, wood: 12, stone: 0, clay: 0, hides: 0 },
  { id: 13, name: 'Cais', housing: 0, work: 6, wood: 20, stone: 2, clay: 0, hides: 0 },
  { id: 14, name: 'Centro de mineração', housing: 0, work: 6, wood: 14, stone: 8, clay: 0, hides: 0 },
  { id: 15, name: 'Moinho', housing: 0, work: 5, wood: 14, stone: 6, clay: 0, hides: 0 },
  { id: 16, name: 'Padaria', housing: 0, work: 3, wood: 6, stone: 6, clay: 6, hides: 0 },
  { id: 17, name: 'Açougue', housing: 0, work: 3, wood: 8, stone: 4, clay: 2, hides: 0 },
  { id: 18, name: 'Mercado', housing: 0, work: 3, wood: 12, stone: 2, clay: 0, hides: 0 },
  { id: 19, name: 'Armazém', housing: 0, work: 5, wood: 16, stone: 6, clay: 0, hides: 0 },
  { id: 20, name: 'Queijaria', housing: 0, work: 3, wood: 8, stone: 4, clay: 4, hides: 0 },
];

// ───────────── settlement size classes ─────────────

export const SETTLEMENT_CLASSES = ['Acampamento nômade', 'Aldeia', 'Vilarejo', 'Povoado', 'Cidade pequena', 'Cidade média', 'Metrópole', 'Megacidade'];

/** Size class index (see SETTLEMENT_CLASSES). */
export function settlementClassIndex(pop: number, nomadic: boolean): number {
  if (nomadic) return 0;
  if (pop < 250) return 1;
  if (pop < 1000) return 2;
  if (pop < 5000) return 3;
  if (pop < 50000) return 4;
  if (pop < 500000) return 5;
  if (pop < 5000000) return 6;
  return 7;
}

export function settlementClass(pop: number, nomadic: boolean): string {
  return SETTLEMENT_CLASSES[settlementClassIndex(pop, nomadic)];
}

/** Age bands of the aggregate population model: 5-year cohorts, last one open-ended. */
export const COHORTS = 16;
export const COHORT_YEARS = 5;
