/** Chronicle of the world: everything noteworthy that happens, with where and when. */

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
  | 'culture';

export interface SimEvent {
  id: number;
  day: number;
  kind: EventKind;
  text: string;
  x: number;
  y: number;
  /** 0 = local detail, 1 = notable, 2 = important, 3 = historic. */
  importance: number;
  settlement: number;
  person: number;
}

const MAX_EVENTS = 4000;

export class EventLog {
  list: SimEvent[] = [];
  nextId = 1;
  /** Bumped on every addition so the UI knows when to refresh. */
  version = 0;

  add(day: number, kind: EventKind, text: string, x: number, y: number, importance: number, settlement = 0, person = 0): SimEvent {
    const ev: SimEvent = { id: this.nextId++, day, kind, text, x, y, importance, settlement, person };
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
  recent(count: number, minImportance = 0): SimEvent[] {
    const out: SimEvent[] = [];
    for (let i = this.list.length - 1; i >= 0 && out.length < count; i--) {
      if (this.list[i].importance >= minImportance) out.push(this.list[i]);
    }
    return out;
  }
}
