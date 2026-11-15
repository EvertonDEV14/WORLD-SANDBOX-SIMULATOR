import { mod } from './math';

/**
 * Low-resolution scalar field over the cylindrical world, sampled with bilinear interpolation.
 * Node (cx, cy) sits at tile (cx·step, cy·step). Used for slowly varying quantities (tectonics,
 * continental noise, climate) so the expensive maths runs on a fraction of the tiles.
 */
export class CoarseField {
  readonly cw: number;
  readonly ch: number;
  readonly data: Float32Array;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly step: number,
  ) {
    this.cw = Math.ceil(w / step);
    this.ch = Math.ceil(h / step) + 1;
    this.data = new Float32Array(this.cw * this.ch);
  }

  fill(fn: (x: number, y: number) => number): this {
    for (let cy = 0; cy < this.ch; cy++) {
      const y = Math.min(this.h - 1, cy * this.step);
      for (let cx = 0; cx < this.cw; cx++) this.data[cy * this.cw + cx] = fn(cx * this.step, y);
    }
    return this;
  }

  sample(x: number, y: number): number {
    const fx = x / this.step;
    const fy = y / this.step;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const cw = this.cw;
    const xa = x0 >= 0 && x0 < cw ? x0 : mod(x0, cw);
    const xb = xa + 1 < cw ? xa + 1 : 0;
    const ya = y0 < 0 ? 0 : y0 >= this.ch ? this.ch - 1 : y0;
    const yb = ya + 1 < this.ch ? ya + 1 : ya;
    const d = this.data;
    const a = d[ya * cw + xa];
    const b = d[ya * cw + xb];
    const c = d[yb * cw + xa];
    const e = d[yb * cw + xb];
    return (a + (b - a) * tx) * (1 - ty) + (c + (e - c) * tx) * ty;
  }
}
