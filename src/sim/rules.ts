/**
 * World rules: what the player allows the world to do. Every rule is read by the system it
 * governs (wars, famine, ageing, elections…) — switching one off really removes that force.
 */
export interface WorldRules {
  /** Countries may declare wars. */
  wars: boolean;
  /** 0 pacific … 1 normal … 2 belligerent: how readily rulers choose war. */
  aggression: number;
  /** Hunger can kill. */
  famine: boolean;
  /** People die of old age. */
  aging: boolean;
  /** Multiplier on all mortality (0.25 … 2). */
  mortality: number;
  /** Multiplier on births (0.25 … 2). */
  fertility: number;
  /** Spontaneous events: crises, scandals, accidents, assassinations, discoveries. */
  randomEvents: boolean;
  /** Multiplier on natural disasters (0 = none … 3). */
  disasters: number;
  /** Epidemics can start on their own. */
  epidemics: boolean;
  /** Years between elections in democracies. */
  electionYears: number;
  /** Economic cycles: recessions, crises, bankruptcies. */
  economicCrises: boolean;
  /** Protests, revolts, coups and secessions. */
  revolts: boolean;
  /** Industrial emissions slowly warm the planet. */
  climateChange: boolean;
  /** Multiplier on the speed of technological change. */
  techSpeed: number;
  /** Most people a single city may hold (0 = no limit); beyond it, people found new towns nearby. */
  maxCityPop: number;
}

export const DEFAULT_RULES: WorldRules = {
  wars: true,
  aggression: 1,
  famine: true,
  aging: true,
  mortality: 1,
  fertility: 1,
  randomEvents: true,
  disasters: 1,
  epidemics: true,
  electionYears: 4,
  economicCrises: true,
  revolts: true,
  climateChange: true,
  techSpeed: 1,
  maxCityPop: 100000,
};

export interface RuleDef {
  key: keyof WorldRules;
  label: string;
  hint: string;
  kind: 'bool' | 'range';
  min?: number;
  max?: number;
  step?: number;
  format?: (v: number) => string;
}

const mult = (v: number): string => (v === 0 ? 'desligado' : `${Math.round(v * 100)}%`);

export const RULE_DEFS: RuleDef[] = [
  { key: 'wars', label: 'Guerras', hint: 'Países podem declarar guerra uns aos outros.', kind: 'bool' },
  { key: 'aggression', label: 'Temperamento das nações', hint: 'Quão facilmente os governantes escolhem a guerra.', kind: 'range', min: 0, max: 2, step: 0.1, format: (v) => (v < 0.5 ? 'pacífico' : v > 1.4 ? 'belicoso' : 'normal') },
  { key: 'famine', label: 'Fome', hint: 'A falta de comida pode matar.', kind: 'bool' },
  { key: 'aging', label: 'Envelhecimento', hint: 'As pessoas morrem de velhice.', kind: 'bool' },
  { key: 'mortality', label: 'Mortalidade', hint: 'Multiplica o risco de morte por doenças e acidentes.', kind: 'range', min: 0.25, max: 2, step: 0.05, format: mult },
  { key: 'fertility', label: 'Crescimento populacional', hint: 'Multiplica a natalidade.', kind: 'range', min: 0.25, max: 2, step: 0.05, format: mult },
  { key: 'epidemics', label: 'Epidemias espontâneas', hint: 'Doenças surgem sozinhas em cidades aglomeradas.', kind: 'bool' },
  { key: 'disasters', label: 'Desastres naturais', hint: 'Frequência de terremotos, erupções, tempestades, incêndios e enchentes.', kind: 'range', min: 0, max: 3, step: 0.25, format: mult },
  { key: 'randomEvents', label: 'Eventos aleatórios', hint: 'Escândalos, acidentes, atentados, assassinatos e descobertas.', kind: 'bool' },
  { key: 'economicCrises', label: 'Crises econômicas', hint: 'Recessões, falências e crises da dívida.', kind: 'bool' },
  { key: 'revolts', label: 'Revoltas e golpes', hint: 'Protestos, revoluções, golpes de Estado e independências.', kind: 'bool' },
  { key: 'electionYears', label: 'Intervalo entre eleições', hint: 'Anos entre eleições nas democracias.', kind: 'range', min: 2, max: 8, step: 1, format: (v) => `${v} anos` },
  { key: 'techSpeed', label: 'Desenvolvimento tecnológico', hint: 'Velocidade das descobertas.', kind: 'range', min: 0.25, max: 4, step: 0.25, format: mult },
  { key: 'climateChange', label: 'Mudança climática', hint: 'Emissões industriais aquecem o planeta aos poucos.', kind: 'bool' },
  { key: 'maxCityPop', label: 'População máxima por cidade', hint: 'Acima do limite, parte do povo funda cidades vizinhas e a cidade deixa de receber migrantes.', kind: 'range', min: 25000, max: 1000000, step: 25000, format: (v) => (v === 0 || v >= 1000000 ? 'sem limite' : `${Math.round(v / 1000)} mil`) },
];

/** The population limit of a city in force (Infinity when there is none). */
export function cityCap(rules: WorldRules): number {
  return rules.maxCityPop > 0 && rules.maxCityPop < 1000000 ? rules.maxCityPop : Infinity;
}

export const RULE_PRESETS: { name: string; hint: string; rules: Partial<WorldRules> }[] = [
  { name: 'Mundo pacífico', hint: 'Sem guerras, revoltas nem catástrofes frequentes.', rules: { wars: false, aggression: 0.2, revolts: false, disasters: 0.4, randomEvents: false } },
  { name: 'Padrão', hint: 'O mundo como ele é.', rules: { ...DEFAULT_RULES } },
  { name: 'Mundo caótico', hint: 'Guerras, revoltas e desastres frequentes.', rules: { wars: true, aggression: 1.8, revolts: true, disasters: 2.5, randomEvents: true, economicCrises: true } },
  { name: 'Foco na economia', hint: 'Paz, progresso rápido e ciclos econômicos.', rules: { wars: false, aggression: 0.3, techSpeed: 2, economicCrises: true, disasters: 0.5 } },
];
