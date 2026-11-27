import { DAYS_PER_YEAR } from './Clock';
import { MEM_SLOTS, SKILL_COUNT, TRAIT_COUNT } from './types';

/**
 * Individuals, stored as a struct-of-arrays.
 *
 * Every person is a slot index into parallel typed arrays: cache-friendly to iterate, cheap to
 * serialise, and with no per-person garbage. People refer to each other by `uid` (stable for the
 * whole history of a world), never by slot, because slots are recycled when someone dies.
 */

export const PFlag = {
  NOTABLE: 1,
  LEADER: 2,
  FAVORITE: 4,
  FROM_CROWD: 8,
  /** Head of state or government. */
  RULER: 16,
  /** Holds or seeks public office (party member). */
  POLITICAL: 32,
  /** Drafted into an army for a war (goes back to a civilian trade at peace). */
  DRAFTED: 64,
} as const;

type TA = Uint8Array | Int8Array | Uint16Array | Int32Array | Uint32Array | Float32Array;
type TACtor = { new (n: number): TA };

/** name → [constructor, values per person] */
const FIELDS: Record<string, [TACtor, number]> = {
  uid: [Uint32Array, 1],
  alive: [Uint8Array, 1],
  sex: [Uint8Array, 1],
  birthDay: [Int32Array, 1],
  given: [Uint16Array, 1],
  family: [Uint16Array, 1],
  culture: [Uint16Array, 1],
  father: [Uint32Array, 1],
  mother: [Uint32Array, 1],
  spouse: [Uint32Array, 1],
  settlement: [Int32Array, 1],
  birthPlace: [Int32Array, 1],
  household: [Int32Array, 1],
  memberIdx: [Int32Array, 1],
  job: [Uint8Array, 1],
  jobSince: [Int32Array, 1],
  skills: [Uint8Array, SKILL_COUNT],
  traits: [Int8Array, TRAIT_COUNT],
  health: [Uint8Array, 1],
  nutrition: [Uint8Array, 1],
  mood: [Uint8Array, 1],
  grief: [Uint8Array, 1],
  wealth: [Float32Array, 1],
  goal: [Uint8Array, 1],
  pregnantUntil: [Int32Array, 1],
  pregFather: [Uint32Array, 1],
  lastBirth: [Int32Array, 1],
  childCount: [Uint8Array, 1],
  friends: [Uint32Array, 3],
  memType: [Uint8Array, MEM_SLOTS],
  memDay: [Int32Array, MEM_SLOTS],
  memRef: [Uint32Array, MEM_SLOTS],
  memHead: [Uint8Array, 1],
  flags: [Uint8Array, 1],
  /** Company id + 1 of the employer (0 = none). */
  employer: [Int32Array, 1],
  /** Schooling: 0 none, 1 basic, 2 secondary, 3 higher. */
  edu: [Uint8Array, 1],
  /** Appearance: skin tone, hair colour, hair style, build. */
  look: [Uint8Array, 4],
  /** Characteristics (traits.ts), one bit each. */
  tbits: [Uint32Array, 1],
  /** Equipment: tool material, weapon (kind << 4 | material), armour (see equipment.ts). */
  gear: [Uint8Array, 3],
  // ── living population (living.ts): needs, the plan of the day, places, journeys, relations ──
  /** Needs 0 (satisfied) … 100 (urgent): food, rest, company, safety, leisure. */
  needs: [Uint8Array, 5],
  /** Activity being done now (see Act in living.ts). */
  act: [Uint8Array, 1],
  /** Plan of the day: up to 8 activities, each with its start (quarter-hour 0…95) and place. */
  planA: [Uint8Array, 8],
  planH: [Uint8Array, 8],
  planX: [Float32Array, 8],
  planY: [Float32Array, 8],
  planN: [Uint8Array, 1],
  /** Where the person lives and works (map coordinates; 0,0 = not assigned yet). */
  homeXY: [Float32Array, 2],
  workXY: [Float32Array, 2],
  /** A journey: destination settlement id + 1 (0 = none), start point, departure and arrival days, kind. */
  travelTo: [Int32Array, 1],
  travelXY: [Float32Array, 2],
  travelStart: [Int32Array, 1],
  travelEnd: [Int32Array, 1],
  travelKind: [Uint8Array, 1],
  fledFrom: [Int32Array, 1],
  /** Somebody this person cannot stand (uid, 0 = nobody). */
  rival: [Uint32Array, 1],
  /** Army group the person marches with (id + 1, 0 = none). */
  squad: [Int32Array, 1],
  /** Last day the person made up their mind (planned a day). */
  thinkDay: [Int32Array, 1],
};

/** Minimal record kept for the dead so family trees and chronicles still resolve names. */
export interface DeadRecord {
  given: number;
  family: number;
  culture: number;
  sex: number;
  birthDay: number;
  deathDay: number;
  cause: number;
  father: number;
  mother: number;
  place: number;
  flags: number;
}

export class People {
  cap = 0;
  /** Highest slot ever used + 1. */
  hi = 0;
  count = 0;
  nextUid = 1;
  nextHousehold = 1;

  uid!: Uint32Array;
  alive!: Uint8Array;
  sex!: Uint8Array;
  birthDay!: Int32Array;
  given!: Uint16Array;
  family!: Uint16Array;
  culture!: Uint16Array;
  father!: Uint32Array;
  mother!: Uint32Array;
  spouse!: Uint32Array;
  settlement!: Int32Array;
  birthPlace!: Int32Array;
  household!: Int32Array;
  memberIdx!: Int32Array;
  job!: Uint8Array;
  jobSince!: Int32Array;
  skills!: Uint8Array;
  traits!: Int8Array;
  health!: Uint8Array;
  nutrition!: Uint8Array;
  mood!: Uint8Array;
  grief!: Uint8Array;
  wealth!: Float32Array;
  goal!: Uint8Array;
  pregnantUntil!: Int32Array;
  pregFather!: Uint32Array;
  lastBirth!: Int32Array;
  childCount!: Uint8Array;
  friends!: Uint32Array;
  memType!: Uint8Array;
  memDay!: Int32Array;
  memRef!: Uint32Array;
  memHead!: Uint8Array;
  flags!: Uint8Array;
  employer!: Int32Array;
  edu!: Uint8Array;
  look!: Uint8Array;
  tbits!: Uint32Array;
  gear!: Uint8Array;
  needs!: Uint8Array;
  act!: Uint8Array;
  planA!: Uint8Array;
  planH!: Uint8Array;
  planX!: Float32Array;
  planY!: Float32Array;
  planN!: Uint8Array;
  homeXY!: Float32Array;
  workXY!: Float32Array;
  travelTo!: Int32Array;
  travelXY!: Float32Array;
  travelStart!: Int32Array;
  travelEnd!: Int32Array;
  travelKind!: Uint8Array;
  /** Living mode: town (id + 1) the person fled from, to go back when it is safe again. */
  fledFrom!: Int32Array;
  rival!: Uint32Array;
  squad!: Int32Array;
  thinkDay!: Int32Array;

  private freeList: number[] = [];
  private uidToSlot = new Map<number, number>();
  /** [array, values per person] for every field, cached for fast slot clearing. */
  private columns: [TA, number][] = [];
  dead = new Map<number, DeadRecord>();

  constructor(capacity = 4096) {
    this.resize(capacity);
  }

  private resize(cap: number): void {
    const self = this as unknown as Record<string, TA>;
    for (const [name, [Ctor, per]] of Object.entries(FIELDS)) {
      const next = new Ctor(cap * per);
      const prev = self[name];
      if (prev) next.set(prev.subarray(0, Math.min(prev.length, next.length)));
      self[name] = next;
    }
    this.columns = Object.entries(FIELDS).map(([name, [, per]]) => [self[name], per] as [TA, number]);
    this.cap = cap;
  }

  /** Reserves a slot (zeroed) and assigns a fresh uid. */
  alloc(): number {
    let slot: number;
    if (this.freeList.length > 0) slot = this.freeList.pop() as number;
    else {
      if (this.hi >= this.cap) this.resize(Math.max(1024, this.cap * 2));
      slot = this.hi++;
    }
    const cols = this.columns;
    for (let c = 0; c < cols.length; c++) {
      const arr = cols[c][0];
      const per = cols[c][1];
      if (per === 1) arr[slot] = 0;
      else arr.fill(0, slot * per, slot * per + per);
    }
    const uid = this.nextUid++;
    this.uid[slot] = uid;
    this.alive[slot] = 1;
    this.settlement[slot] = -1;
    this.birthPlace[slot] = -1;
    this.memberIdx[slot] = -1;
    this.uidToSlot.set(uid, slot);
    this.count++;
    return slot;
  }

  /** Releases a slot. The caller is responsible for archiving the person first if needed. */
  release(slot: number): void {
    if (!this.alive[slot]) return;
    this.uidToSlot.delete(this.uid[slot]);
    this.alive[slot] = 0;
    this.freeList.push(slot);
    this.count--;
  }

  /** Slot of a living person, or -1. */
  slotOf(uid: number): number {
    if (uid === 0) return -1;
    const s = this.uidToSlot.get(uid);
    return s === undefined ? -1 : s;
  }

  ageYears(slot: number, day: number): number {
    return (day - this.birthDay[slot]) / DAYS_PER_YEAR;
  }

  trait(slot: number, t: number): number {
    return this.traits[slot * TRAIT_COUNT + t];
  }

  skill(slot: number, s: number): number {
    return this.skills[slot * SKILL_COUNT + s];
  }

  addSkill(slot: number, s: number, amount: number): void {
    const i = slot * SKILL_COUNT + s;
    const v = this.skills[i] + amount;
    this.skills[i] = v > 100 ? 100 : v;
  }

  /** Records a life event in the person's ring of memories. */
  remember(slot: number, type: number, day: number, ref: number): void {
    const head = this.memHead[slot];
    const i = slot * MEM_SLOTS + head;
    this.memType[i] = type;
    this.memDay[i] = day;
    this.memRef[i] = ref >>> 0;
    this.memHead[slot] = (head + 1) % MEM_SLOTS;
  }

  /** Memories newest first: [type, day, ref][]. */
  memories(slot: number): [number, number, number][] {
    const out: [number, number, number][] = [];
    const head = this.memHead[slot];
    for (let k = 1; k <= MEM_SLOTS; k++) {
      const i = slot * MEM_SLOTS + ((head - k + MEM_SLOTS * 2) % MEM_SLOTS);
      if (this.memType[i] !== 0) out.push([this.memType[i], this.memDay[i], this.memRef[i]]);
    }
    return out;
  }

  addFriend(slot: number, uid: number): boolean {
    const b = slot * 3;
    for (let k = 0; k < 3; k++) if (this.friends[b + k] === uid) return false;
    for (let k = 0; k < 3; k++) {
      if (this.friends[b + k] === 0) {
        this.friends[b + k] = uid;
        return true;
      }
    }
    return false;
  }

  removeFriend(slot: number, uid: number): void {
    const b = slot * 3;
    for (let k = 0; k < 3; k++) if (this.friends[b + k] === uid) this.friends[b + k] = 0;
  }

  /** Moves a dying person's essentials to the archive. */
  archive(slot: number, day: number, cause: number): void {
    this.dead.set(this.uid[slot], {
      given: this.given[slot],
      family: this.family[slot],
      culture: this.culture[slot],
      sex: this.sex[slot],
      birthDay: this.birthDay[slot],
      deathDay: day,
      cause,
      father: this.father[slot],
      mother: this.mother[slot],
      place: this.settlement[slot],
      flags: this.flags[slot],
    });
  }

  /**
   * Drops archived dead that nobody alive is related to (parents, grandparents, spouses) and that
   * are not notable. Keeps memory bounded over millennia.
   */
  pruneArchive(): void {
    if (this.dead.size < 2000) return;
    const keep = new Set<number>();
    const mark = (uid: number, depth: number): void => {
      if (uid === 0) return;
      const d = this.dead.get(uid);
      if (!d) return;
      keep.add(uid);
      if (depth > 0) {
        mark(d.father, depth - 1);
        mark(d.mother, depth - 1);
      }
    };
    for (let s = 0; s < this.hi; s++) {
      if (!this.alive[s]) continue;
      mark(this.father[s], 2);
      mark(this.mother[s], 2);
      mark(this.spouse[s], 0);
      const mb = s * MEM_SLOTS;
      for (let k = 0; k < MEM_SLOTS; k++) if (this.memType[mb + k] !== 0) mark(this.memRef[mb + k], 0);
    }
    for (const [uid, d] of this.dead) {
      if (!keep.has(uid) && (d.flags & PFlag.NOTABLE) === 0) this.dead.delete(uid);
    }
  }

  // ───────────── persistence ─────────────

  serialize(): { meta: Record<string, number>; arrays: Record<string, TA>; free: number[]; dead: [number, DeadRecord][] } {
    const arrays: Record<string, TA> = {};
    const self = this as unknown as Record<string, TA>;
    for (const [name, [, per]] of Object.entries(FIELDS)) arrays[name] = self[name].subarray(0, this.hi * per);
    return {
      meta: { hi: this.hi, count: this.count, nextUid: this.nextUid, nextHousehold: this.nextHousehold },
      arrays,
      free: this.freeList.slice(),
      dead: Array.from(this.dead.entries()),
    };
  }

  static deserialize(data: ReturnType<People['serialize']>): People {
    const p = new People(Math.max(1024, data.meta.hi + 1024));
    const self = p as unknown as Record<string, TA>;
    for (const name of Object.keys(FIELDS)) {
      const src = data.arrays[name];
      if (src) self[name].set(src);
    }
    p.hi = data.meta.hi;
    p.count = data.meta.count;
    p.nextUid = data.meta.nextUid;
    p.nextHousehold = data.meta.nextHousehold;
    p.freeList = data.free.slice();
    p.dead = new Map(data.dead);
    for (let s = 0; s < p.hi; s++) if (p.alive[s]) p.uidToSlot.set(p.uid[s], s);
    return p;
  }

  static fieldNames(): string[] {
    return Object.keys(FIELDS);
  }

  static fieldCtor(name: string): TACtor {
    return FIELDS[name][0];
  }
}
