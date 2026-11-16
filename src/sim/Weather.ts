import { Simplex } from '../core/noise';
import type { World } from '../world/World';
import { DAYS_PER_YEAR } from './Clock';

/**
 * Weather as departures from the climate normals.
 *
 * Normals (what a place gets in an average year) come from the atmospheric model run at world
 * generation. On top of them every region has good and bad years: a slowly evolving space–time
 * noise field gives multi-month wet and dry spells and warm or cold seasons, shared by neighbouring
 * regions — so droughts are regional, as in reality. Discrete anomalies (a drought or cold wave
 * unleashed by the player, volcanic winters) are layered on top.
 */
export interface Anomaly {
  kind: 'drought' | 'rain' | 'cold' | 'heat';
  x: number;
  y: number;
  radius: number;
  /** 0..1 strength at the centre. */
  strength: number;
  start: number;
  end: number;
}

export class Weather {
  private noiseRain: Simplex;
  private noiseTemp: Simplex;
  anomalies: Anomaly[] = [];
  /** Global temperature offset (°C) that decays over time: volcanic winters, divine nudges. */
  globalTemp = 0;

  constructor(private world: World) {
    this.noiseRain = new Simplex(world.params.seed + 31337);
    this.noiseTemp = new Simplex(world.params.seed + 31338);
  }

  private wrapCoords(x: number): [number, number] {
    const a = (x / this.world.w) * Math.PI * 2;
    const r = this.world.w / (Math.PI * 2) / 150;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  /** Multiplier on the normal precipitation of the current month (≈0.3–1.9). */
  rainFactor(x: number, y: number, day: number): number {
    const [cx, cz] = this.wrapCoords(x);
    const t = day / DAYS_PER_YEAR;
    // Two time scales: season-to-season weather and multi-year wet/dry regimes.
    const fast = this.noiseRain.noise3(cx + t * 1.9, y / 150, cz - t * 1.3);
    const slow = this.noiseRain.noise3(cx * 0.5 + 40, y / 300 + t * 0.21, cz * 0.5);
    let f = Math.exp(0.55 * fast + 0.42 * slow);
    for (const a of this.anomalies) {
      if (day < a.start || day > a.end || (a.kind !== 'drought' && a.kind !== 'rain')) continue;
      const d = this.world.dist(x, y, a.x, a.y);
      if (d > a.radius) continue;
      const k = a.strength * (1 - (d / a.radius) * (d / a.radius));
      f *= a.kind === 'drought' ? 1 - 0.92 * k : 1 + 2.2 * k;
    }
    return f;
  }

  /** Temperature departure from normal in °C. */
  tempAnomaly(x: number, y: number, day: number): number {
    const [cx, cz] = this.wrapCoords(x);
    const t = day / DAYS_PER_YEAR;
    let v = 1.6 * this.noiseTemp.noise3(cx + t * 1.5, y / 170, cz + t * 0.9) + 0.9 * this.noiseTemp.noise3(cx * 0.4, y / 400 + t * 0.13, cz * 0.4 + 9);
    v += this.globalTemp;
    for (const a of this.anomalies) {
      if (day < a.start || day > a.end || (a.kind !== 'cold' && a.kind !== 'heat')) continue;
      const d = this.world.dist(x, y, a.x, a.y);
      if (d > a.radius) continue;
      const k = a.strength * (1 - (d / a.radius) * (d / a.radius));
      v += a.kind === 'cold' ? -9 * k : 8 * k;
    }
    return v;
  }

  /** Housekeeping once a month. */
  update(day: number): void {
    if (this.anomalies.length > 0) this.anomalies = this.anomalies.filter((a) => a.end >= day);
    this.globalTemp *= 0.965;
    if (Math.abs(this.globalTemp) < 0.01) this.globalTemp = 0;
  }
}
