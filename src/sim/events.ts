/**
 * Chronicle and news of the world: everything noteworthy that happens, with where, when and who.
 * Every entry is produced by a simulation system at the moment the thing actually happens —
 * the news center only shows what the world did.
 */

export type EventKind =
  | 'birth'
  | 'death'
  | 'found'
  | 'move'
  | 'tech'
  | 'disaster'
  | 'leader'
  | 'famine'
  | 'epidemic'
  | 'polity'
  | 'build'
  | 'god'
  | 'ruin'
  | 'weather'
  | 'culture'
  | 'election'
  | 'war'
  | 'peace'
  | 'diplomacy'
  | 'economy'
  | 'company'
  | 'revolt'
  | 'crime'
  | 'discovery'
  | 'law'
  | 'record'
  | 'sport';

export type NewsCategory = 'politica' | 'economia' | 'empresas' | 'esportes' | 'guerra' | 'desastres' | 'sociedade' | 'ciencia' | 'tecnologia' | 'meteorologia' | 'espaco' | 'natureza' | 'mundo';

export const NEWS_CATEGORIES: { id: NewsCategory; label: string }[] = [
  { id: 'mundo', label: 'Mundo' },
  { id: 'politica', label: 'Política' },
  { id: 'guerra', label: 'Guerras' },
  { id: 'economia', label: 'Economia' },
  { id: 'empresas', label: 'Empresas' },
  { id: 'tecnologia', label: 'Tecnologia' },
  { id: 'ciencia', label: 'Ciência' },
  { id: 'esportes', label: 'Esportes' },
  { id: 'meteorologia', label: 'Meteorologia' },
  { id: 'desastres', label: 'Desastres' },
  { id: 'sociedade', label: 'Sociedade' },
  { id: 'espaco', label: 'Exploração espacial' },
  { id: 'natureza', label: 'Natureza' },
];

const KIND_CATEGORY: Record<EventKind, NewsCategory> = {
  birth: 'sociedade',
  death: 'sociedade',
  found: 'mundo',
  move: 'sociedade',
  tech: 'tecnologia',
  disaster: 'desastres',
  leader: 'politica',
  famine: 'sociedade',
  epidemic: 'sociedade',
  polity: 'politica',
  build: 'sociedade',
  god: 'mundo',
  ruin: 'mundo',
  weather: 'meteorologia',
  culture: 'sociedade',
  election: 'politica',
  war: 'guerra',
  peace: 'guerra',
  diplomacy: 'guerra',
  economy: 'economia',
  company: 'empresas',
  revolt: 'politica',
  crime: 'sociedade',
  discovery: 'economia',
  law: 'politica',
  record: 'mundo',
  sport: 'esportes',
};

export interface ElectionCandidate {
  name: string;
  uid: number;
  party: string;
  color: [number, number, number];
  pct: number;
}

/** Structured payload for news that carry a table (elections). */
export interface ElectionData {
  type: 'election';
  country: number;
  office: string;
  candidates: ElectionCandidate[];
  turnout: number;
  runoff: ElectionCandidate[] | null;
  seats: { party: string; color: [number, number, number]; seats: number }[];
}

export interface SimEvent {
  id: number;
  day: number;
  /** Time of day (minutes since midnight, local time of the place). */
  minute: number;
  kind: EventKind;
  category: NewsCategory;
  /** Short headline; when empty the text doubles as headline. */
  headline: string;
  text: string;
  x: number;
  y: number;
  /** 0 = local detail, 1 = notable, 2 = important, 3 = historic. */
  importance: number;
  settlement: number;
  person: number;
  country: number;
  company: number;
  data: ElectionData | null;
}

export interface NewsOptions {
  headline?: string;
  country?: number;
  company?: number;
  person?: number;
  settlement?: number;
  data?: ElectionData;
  category?: NewsCategory;
  /** Time of day when known (minutes); otherwise a plausible hour is derived from the event. */
  minute?: number;
}

/** A plausible time for news without a known hour: mostly in the waking hours. */
export function newsMinute(id: number, day: number): number {
  const h = (Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(day, 0xc2b2ae35)) >>> 0;
  return 6 * 60 + (h % (17 * 60));
}

/** "14:35". */
export function formatMinute(m: number): string {
  const v = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}

const MAX_EVENTS = 5000;

export class EventLog {
  list: SimEvent[] = [];
  nextId = 1;
  /** Bumped on every addition so the UI knows when to refresh. */
  version = 0;

  add(day: number, kind: EventKind, text: string, x: number, y: number, importance: number, settlement = 0, person = 0): SimEvent {
    return this.news(day, kind, text, x, y, importance, { settlement, person });
  }

  /** Adds an entry with a headline and the entities involved. */
  news(day: number, kind: EventKind, text: string, x: number, y: number, importance: number, o: NewsOptions = {}): SimEvent {
    const id = this.nextId++;
    const ev: SimEvent = {
      id,
      day,
      minute: o.minute ?? newsMinute(id, day),
      kind,
      category: o.category ?? KIND_CATEGORY[kind] ?? 'mundo',
      headline: o.headline ?? '',
      text,
      x,
      y,
      importance,
      settlement: o.settlement ?? 0,
      person: o.person ?? 0,
      country: o.country ?? -1,
      company: o.company ?? -1,
      data: o.data ?? null,
    };
    this.list.push(ev);
    this.version++;
    if (this.list.length > MAX_EVENTS) this.trim();
    return ev;
  }

  /** Forgets the least important old entries first; historic events are kept. */
  private trim(): void {
    const keepFrom = this.list.length - MAX_EVENTS * 0.5;
    this.list = this.list.filter((e, i) => i >= keepFrom || e.importance >= 2);
    if (this.list.length > MAX_EVENTS) this.list = this.list.filter((e, i) => i >= keepFrom || e.importance >= 3);
  }

  /** Most recent events at or above an importance level, newest first. */
  recent(count: number, minImportance = 0, category: NewsCategory | null = null): SimEvent[] {
    const out: SimEvent[] = [];
    for (let i = this.list.length - 1; i >= 0 && out.length < count; i--) {
      const e = this.list[i];
      if (e.importance >= minImportance && (!category || e.category === category)) out.push(e);
    }
    return out;
  }

  /** Brings entries saved by older versions up to the current shape. */
  static migrate(list: Partial<SimEvent>[]): SimEvent[] {
    return list.map((e) => ({
      id: e.id ?? 0,
      day: e.day ?? 0,
      minute: e.minute ?? newsMinute(e.id ?? 0, e.day ?? 0),
      kind: (e.kind ?? 'god') as EventKind,
      category: e.category ?? KIND_CATEGORY[(e.kind ?? 'god') as EventKind] ?? 'mundo',
      headline: e.headline ?? '',
      text: e.text ?? '',
      x: e.x ?? 0,
      y: e.y ?? 0,
      importance: e.importance ?? 0,
      settlement: e.settlement ?? 0,
      person: e.person ?? 0,
      country: e.country ?? -1,
      company: e.company ?? -1,
      data: e.data ?? null,
    }));
  }
}
