import { hash32 } from '../core/rng';
import { NAME_STYLES, composeName } from './names';

/**
 * Professional footballers, stored column by column (like People) so that tens of thousands of
 * them cost little memory, little time and little space in a save. A player is a slot; his `uid`
 * never changes and is how transfers, records and the interface refer to him.
 */

export const Pos = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;
export const POS_NAMES = ['Goleiro', 'Defensor', 'Meio-campista', 'Atacante'];
export const POS_SHORT = ['GOL', 'DEF', 'MEI', 'ATA'];

type Col = Int32Array | Int16Array | Uint8Array | Uint16Array | Float32Array;
const FIELDS: Record<string, new (n: number) => Col> = {
  uid: Int32Array,
  alive: Uint8Array,
  /** Country of birth (national team). */
  nat: Int16Array,
  /** Club id, or −1 (free agent / retired). */
  club: Int32Array,
  born: Int32Array,
  pos: Uint8Array,
  /** Ability 0…100 and the ability he can reach. */
  skill: Float32Array,
  pot: Uint8Array,
  /** Market value and yearly wage (Int$), end of contract (day). */
  value: Float32Array,
  wage: Float32Array,
  contract: Int32Array,
  /** Goals this season, in his career, caps and goals for his country. */
  goals: Uint16Array,
  career: Uint16Array,
  caps: Uint16Array,
  natGoals: Uint16Array,
  /** Naming style (names.ts) and the day he joined his club. */
  style: Uint8Array,
  since: Int32Array,
};

export class Players {
  cap = 0;
  hi = 0;
  count = 0;
  nextUid = 1;
  uid = new Int32Array(0);
  alive = new Uint8Array(0);
  nat = new Int16Array(0);
  club = new Int32Array(0);
  born = new Int32Array(0);
  pos = new Uint8Array(0);
  skill = new Float32Array(0);
  pot = new Uint8Array(0);
  value = new Float32Array(0);
  wage = new Float32Array(0);
  contract = new Int32Array(0);
  goals = new Uint16Array(0);
  career = new Uint16Array(0);
  caps = new Uint16Array(0);
  natGoals = new Uint16Array(0);
  style = new Uint8Array(0);
  since = new Int32Array(0);
  private free: number[] = [];
  private index = new Map<number, number>();

  private grow(n: number): void {
    const self = this as unknown as Record<string, Col>;
    for (const [name, Ctor] of Object.entries(FIELDS)) {
      const next = new Ctor(n);
      next.set(self[name].subarray(0, this.hi) as never);
      self[name] = next;
    }
    this.cap = n;
  }

  add(): number {
    let i = this.free.pop();
    if (i === undefined) {
      if (this.hi >= this.cap) this.grow(Math.max(256, this.cap * 2));
      i = this.hi++;
    }
    const u = this.nextUid++;
    this.uid[i] = u;
    this.alive[i] = 1;
    this.club[i] = -1;
    this.goals[i] = 0;
    this.career[i] = 0;
    this.caps[i] = 0;
    this.natGoals[i] = 0;
    this.index.set(u, i);
    this.count++;
    return i;
  }

  remove(i: number): void {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this.club[i] = -1;
    this.index.delete(this.uid[i]);
    this.free.push(i);
    this.count--;
  }

  slotOf(uid: number): number {
    return this.index.get(uid) ?? -1;
  }

  /** Full name, derived from his uid and naming style (never stored). */
  name(i: number): string {
    const style = NAME_STYLES[this.style[i] % NAME_STYLES.length];
    const u = this.uid[i];
    return composeName(style, hash32(u * 7 + 1) % 9973, hash32(u * 13 + 5) % 9967, false);
  }

  /** Columns for the save file. */
  serialize(): Record<string, unknown> {
    const self = this as unknown as Record<string, Col>;
    const cols: Record<string, Col> = {};
    for (const name of Object.keys(FIELDS)) cols[name] = self[name].slice(0, this.hi);
    return { hi: this.hi, count: this.count, nextUid: this.nextUid, cols, free: Int32Array.from(this.free) };
  }

  static restore(d: { hi: number; count: number; nextUid: number; cols: Record<string, Col>; free?: Int32Array } | null | undefined): Players {
    const p = new Players();
    if (!d) return p;
    p.grow(Math.max(256, d.hi));
    const self = p as unknown as Record<string, Col>;
    for (const name of Object.keys(FIELDS)) {
      const src = d.cols[name];
      if (src) self[name].set(src as never);
    }
    p.hi = d.hi;
    p.nextUid = d.nextUid;
    p.count = 0;
    for (let i = 0; i < p.hi; i++) {
      if (!p.alive[i]) continue;
      p.index.set(p.uid[i], i);
      p.count++;
    }
    // The free slots in the same order, so a loaded world reuses them exactly like the original.
    p.free = d.free ? Array.from(d.free) : [];
    if (!d.free) for (let i = 0; i < p.hi; i++) if (!p.alive[i]) p.free.push(i);
    return p;
  }
}
