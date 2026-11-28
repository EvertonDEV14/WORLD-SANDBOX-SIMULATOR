import type { Simulation } from './Simulation';

/**
 * How the world names its countries, cities, people, companies and clubs.
 *
 * - "Aleatórios": names coined in the sound of each culture (the default).
 * - "Reais": real country and city names of the culture each people resembles (Brasil and
 *   Lisboa for a Lusitanian people, Japão and Quioto for a Japanese one…). Clubs and companies
 *   are named after those real cities; real company brands are not used, so that the fictional
 *   events of the simulation (bankruptcies, scandals) are never pinned on real firms — the player
 *   can still type any name in a list or rename anything.
 * - "Lista do jogador": names typed by the player are used first, in order, for each kind of
 *   thing; when a list runs out, the world goes back to its own names.
 * Renaming by hand (the rename buttons) works in every mode.
 */

export type NameKind = 'countries' | 'cities' | 'leaders' | 'companies' | 'clubs';

export interface NamingConfig {
  mode: 'auto' | 'real' | 'list';
  lists: Record<NameKind, string[]>;
}

export const DEFAULT_NAMING: NamingConfig = { mode: 'auto', lists: { countries: [], cities: [], leaders: [], companies: [], clubs: [] } };

/** Real countries and cities by name style (names.ts keys). */
const REAL: Record<string, { countries: string[]; cities: string[] }> = {
  lusitano: { countries: ['Portugal', 'Brasil', 'Angola', 'Moçambique', 'Cabo Verde'], cities: ['Lisboa', 'Porto', 'Coimbra', 'Braga', 'Évora', 'Faro', 'São Paulo', 'Rio de Janeiro', 'Salvador', 'Recife', 'Belém', 'Manaus', 'Curitiba', 'Fortaleza', 'Luanda', 'Maputo', 'Aveiro', 'Viseu', 'Santos', 'Olinda'] },
  castelhano: { countries: ['Espanha', 'México', 'Argentina', 'Colômbia', 'Chile', 'Peru', 'Venezuela', 'Uruguai'], cities: ['Madri', 'Barcelona', 'Sevilha', 'Valência', 'Toledo', 'Granada', 'Salamanca', 'Buenos Aires', 'Córdoba', 'Bogotá', 'Medellín', 'Lima', 'Santiago', 'Montevidéu', 'Caracas', 'Guadalajara', 'Monterrey', 'Cartagena', 'Valparaíso', 'Rosário'] },
  anglo: { countries: ['Inglaterra', 'Estados Unidos', 'Canadá', 'Austrália', 'Escócia', 'Irlanda', 'Nova Zelândia'], cities: ['Londres', 'Manchester', 'Liverpool', 'Bristol', 'Oxford', 'York', 'Birmingham', 'Nova York', 'Boston', 'Chicago', 'Filadélfia', 'Toronto', 'Sydney', 'Melbourne', 'Edimburgo', 'Dublin', 'Glasgow', 'Leeds', 'Auckland', 'Seattle'] },
  germanico: { countries: ['Alemanha', 'Áustria', 'Suíça', 'Países Baixos', 'Bélgica', 'Luxemburgo'], cities: ['Berlim', 'Munique', 'Hamburgo', 'Colônia', 'Frankfurt', 'Viena', 'Zurique', 'Berna', 'Amsterdã', 'Roterdã', 'Bruxelas', 'Dresden', 'Leipzig', 'Stuttgart', 'Salzburgo', 'Bremen', 'Hanôver', 'Nuremberg', 'Genebra', 'Antuérpia'] },
  eslavo: { countries: ['Rússia', 'Polônia', 'Ucrânia', 'Tchéquia', 'Sérvia', 'Croácia', 'Bulgária', 'Eslováquia'], cities: ['Moscou', 'São Petersburgo', 'Varsóvia', 'Cracóvia', 'Kiev', 'Praga', 'Belgrado', 'Zagreb', 'Sófia', 'Bratislava', 'Novosibirsk', 'Kazan', 'Odessa', 'Lviv', 'Gdansk', 'Brno', 'Minsk', 'Liubliana', 'Kharkiv', 'Wroclaw'] },
  nordico: { countries: ['Suécia', 'Noruega', 'Dinamarca', 'Finlândia', 'Islândia'], cities: ['Estocolmo', 'Oslo', 'Copenhague', 'Helsinque', 'Reiquiavique', 'Gotemburgo', 'Bergen', 'Aarhus', 'Malmö', 'Uppsala', 'Trondheim', 'Tampere', 'Odense', 'Turku', 'Stavanger'] },
  arabe: { countries: ['Egito', 'Marrocos', 'Arábia Saudita', 'Iraque', 'Síria', 'Argélia', 'Tunísia', 'Jordânia'], cities: ['Cairo', 'Alexandria', 'Bagdá', 'Damasco', 'Riad', 'Meca', 'Medina', 'Marraquexe', 'Fez', 'Casablanca', 'Argel', 'Túnis', 'Amã', 'Alepo', 'Basra', 'Jidá', 'Rabat', 'Luxor', 'Mossul', 'Orã'] },
  persa: { countries: ['Irã', 'Afeganistão', 'Tajiquistão'], cities: ['Teerã', 'Isfahan', 'Shiraz', 'Tabriz', 'Mashhad', 'Cabul', 'Herat', 'Duchambé', 'Yazd', 'Kerman', 'Qom', 'Hamadã', 'Kandahar', 'Bukhara', 'Samarcanda'] },
  indiano: { countries: ['Índia', 'Bangladesh', 'Nepal', 'Sri Lanka', 'Paquistão'], cities: ['Délhi', 'Mumbai', 'Calcutá', 'Chennai', 'Bangalore', 'Hyderabad', 'Jaipur', 'Agra', 'Varanasi', 'Lucknow', 'Pune', 'Ahmedabad', 'Daca', 'Catmandu', 'Colombo', 'Lahore', 'Carachi', 'Goa', 'Mysore', 'Amritsar'] },
  chines: { countries: ['China', 'Taiwan', 'Singapura', 'Mongólia'], cities: ['Pequim', 'Xangai', 'Cantão', 'Shenzhen', 'Chengdu', 'Xian', 'Nanquim', 'Wuhan', 'Hangzhou', 'Tianjin', 'Chongqing', 'Harbin', 'Taipé', 'Suzhou', 'Kunming', 'Dalian', 'Qingdao', 'Lhasa', 'Macau', 'Ulan Bator'] },
  japones: { countries: ['Japão'], cities: ['Tóquio', 'Quioto', 'Osaka', 'Nagoia', 'Sapporo', 'Kobe', 'Yokohama', 'Hiroshima', 'Nagasaki', 'Fukuoka', 'Sendai', 'Nara', 'Kanazawa', 'Okinawa', 'Kagoshima'] },
  coreano: { countries: ['Coreia do Sul', 'Coreia do Norte'], cities: ['Seul', 'Busan', 'Incheon', 'Daegu', 'Gwangju', 'Daejeon', 'Ulsan', 'Pyongyang', 'Gyeongju', 'Jeonju', 'Suwon', 'Kaesong'] },
  ioruba: { countries: ['Nigéria', 'Gana', 'Benin', 'Senegal', 'Costa do Marfim', 'Mali'], cities: ['Lagos', 'Ibadan', 'Abuja', 'Kano', 'Acra', 'Kumasi', 'Porto Novo', 'Cotonou', 'Dacar', 'Abidjan', 'Bamako', 'Tombuctu', 'Ifé', 'Oyo', 'Benin City'] },
  banto: { countries: ['Quênia', 'Tanzânia', 'Congo', 'Uganda', 'Zâmbia', 'Zimbábue', 'África do Sul', 'Ruanda'], cities: ['Nairóbi', 'Mombaça', 'Dar es Salaam', 'Kinshasa', 'Kampala', 'Lusaka', 'Harare', 'Joanesburgo', 'Durban', 'Kigali', 'Zanzibar', 'Lubumbashi', 'Bulawayo', 'Arusha', 'Pretória'] },
  andino: { countries: ['Peru', 'Bolívia', 'Equador', 'Guatemala', 'Paraguai'], cities: ['Cusco', 'Lima', 'La Paz', 'Quito', 'Sucre', 'Arequipa', 'Cuenca', 'Cochabamba', 'Potosí', 'Assunção', 'Machu Picchu', 'Oruro', 'Guayaquil', 'Trujillo', 'Puno'] },
  polinesio: { countries: ['Samoa', 'Tonga', 'Taiti', 'Havaí', 'Fiji'], cities: ['Apia', "Nuku'alofa", 'Papeete', 'Honolulu', 'Suva', 'Hilo', 'Bora Bora', 'Rarotonga', 'Pago Pago', 'Moorea'] },
  helenico: { countries: ['Grécia', 'Chipre'], cities: ['Atenas', 'Tessalônica', 'Esparta', 'Corinto', 'Delfos', 'Rodes', 'Creta', 'Patras', 'Nicósia', 'Olímpia', 'Tebas', 'Larissa', 'Heraklion', 'Argos', 'Micenas'] },
  turquico: { countries: ['Turquia', 'Azerbaijão', 'Cazaquistão', 'Uzbequistão', 'Turcomenistão', 'Quirguistão'], cities: ['Istambul', 'Ancara', 'Esmirna', 'Bursa', 'Antália', 'Baku', 'Almaty', 'Astana', 'Tashkent', 'Samarcanda', 'Bishkek', 'Ashgabat', 'Konya', 'Trabzon', 'Adana'] },
};

/** All names given out so far (no repeats). */
function used(sim: Simulation): Set<string> {
  const s = sim as unknown as { namesUsedSet?: Set<string> };
  if (!s.namesUsedSet) {
    s.namesUsedSet = new Set(sim.namesUsed);
  }
  return s.namesUsedSet;
}

function take(sim: Simulation, name: string): string {
  used(sim).add(name);
  sim.namesUsed.push(name);
  if (sim.namesUsed.length > 5000) sim.namesUsed.shift();
  return name;
}

/**
 * A name for a new thing, by the player's naming mode, or null to let the world coin its own.
 * `styleKey` is the culture's name style (names.ts).
 */
export function chosenName(sim: Simulation, kind: NameKind, styleKey: string): string | null {
  const cfg = sim.config.names;
  if (!cfg || cfg.mode === 'auto') return null;
  const u = used(sim);
  if (cfg.mode === 'list') {
    const list = cfg.lists[kind] ?? [];
    for (const n of list) {
      const t = n.trim();
      if (t && !u.has(t)) return take(sim, t);
    }
    return null;
  }
  // Real names: of the culture first, then of any culture.
  if (kind === 'countries' || kind === 'cities') {
    const own = REAL[styleKey]?.[kind] ?? [];
    for (const n of own) if (!u.has(n)) return take(sim, n);
    for (const key in REAL) for (const n of REAL[key][kind]) if (!u.has(n)) return take(sim, n);
  }
  return null;
}

/** A leader's name from the player's list (list mode), or null. */
export function leaderName(sim: Simulation): string | null {
  const cfg = sim.config.names;
  if (!cfg || cfg.mode !== 'list') return null;
  return chosenName(sim, 'leaders', '');
}

/** Parses a list typed by the player (one name per line, or separated by commas). */
export function parseNames(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t.length <= 60)
    .slice(0, 500);
}
