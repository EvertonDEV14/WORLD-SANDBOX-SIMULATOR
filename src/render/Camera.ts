import { clamp, mod } from '../core/math';

/**
 * Top-down camera over the cylindrical world.
 * `x`,`y` are the tile coordinates at the centre of the screen and `zoom` is CSS pixels per tile.
 * The view wraps east–west and is clamped at the poles.
 */
export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  viewW = 1;
  viewH = 1;
  minZoom = 0.5;
  maxZoom = 640;

  private targetZoom = 1;
  private anchor: { sx: number; sy: number; wx: number; wy: number } | null = null;
  private flyTo: { x: number; y: number; zoom: number } | null = null;
  private vx = 0;
  private vy = 0;

  constructor(
    public worldW: number,
    public worldH: number,
  ) {
    this.x = worldW / 2;
    this.y = worldH / 2;
  }

  setWorld(w: number, h: number): void {
    this.worldW = w;
    this.worldH = h;
    this.setViewport(this.viewW, this.viewH);
  }

  setViewport(w: number, h: number): void {
    this.viewW = Math.max(1, w);
    this.viewH = Math.max(1, h);
    this.minZoom = Math.max(this.viewH / this.worldH, this.viewW / this.worldW);
    this.zoom = clamp(this.zoom, this.minZoom, this.maxZoom);
    this.targetZoom = clamp(this.targetZoom, this.minZoom, this.maxZoom);
    this.clampPosition();
  }

  fit(): void {
    this.zoom = this.targetZoom = this.minZoom;
    this.x = this.worldW / 2;
    this.y = this.worldH / 2;
    this.anchor = null;
    this.flyTo = null;
  }

  private clampPosition(): void {
    const half = this.viewH / (2 * this.zoom);
    if (half * 2 >= this.worldH) this.y = this.worldH / 2;
    else this.y = clamp(this.y, half, this.worldH - half);
    this.x = mod(this.x, this.worldW);
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: mod(this.x + (sx - this.viewW / 2) / this.zoom, this.worldW),
      y: this.y + (sy - this.viewH / 2) / this.zoom,
    };
  }

  /** Screen position of a world point, using the wrapped copy closest to the screen centre. */
  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    let dx = wx - this.x;
    dx -= this.worldW * Math.round(dx / this.worldW);
    return { x: this.viewW / 2 + dx * this.zoom, y: this.viewH / 2 + (wy - this.y) * this.zoom };
  }

  /** Signed horizontal offset from the camera centre (wrapped). */
  relX(wx: number): number {
    let dx = wx - this.x;
    dx -= this.worldW * Math.round(dx / this.worldW);
    return dx;
  }

  /** Half-extent of the view in tiles. */
  halfW(): number {
    return this.viewW / (2 * this.zoom);
  }
  halfH(): number {
    return this.viewH / (2 * this.zoom);
  }

  isVisible(wx: number, wy: number, margin = 0): boolean {
    return Math.abs(this.relX(wx)) <= this.halfW() + margin && Math.abs(wy - this.y) <= this.halfH() + margin;
  }

  pan(dxPx: number, dyPx: number): void {
    this.x -= dxPx / this.zoom;
    this.y -= dyPx / this.zoom;
    this.anchor = null;
    this.flyTo = null;
    this.clampPosition();
  }

  /** Continuous keyboard panning: velocity in screen pixels per second. */
  setVelocity(vx: number, vy: number): void {
    this.vx = vx;
    this.vy = vy;
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const w = this.screenToWorld(sx, sy);
    this.targetZoom = clamp(this.targetZoom * factor, this.minZoom, this.maxZoom);
    this.anchor = { sx, sy, wx: w.x, wy: w.y };
    this.flyTo = null;
  }

  /** Immediate zoom change around a screen point (used by pinch gestures). */
  zoomImmediate(sx: number, sy: number, factor: number): void {
    const w = this.screenToWorld(sx, sy);
    this.zoom = this.targetZoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    this.x = w.x - (sx - this.viewW / 2) / this.zoom;
    this.y = w.y - (sy - this.viewH / 2) / this.zoom;
    this.anchor = null;
    this.clampPosition();
  }

  goTo(x: number, y: number, zoom?: number): void {
    this.flyTo = { x, y, zoom: clamp(zoom ?? this.zoom, this.minZoom, this.maxZoom) };
    this.anchor = null;
  }

  jumpTo(x: number, y: number, zoom?: number): void {
    this.x = x;
    this.y = y;
    if (zoom !== undefined) this.zoom = this.targetZoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.anchor = null;
    this.flyTo = null;
    this.clampPosition();
  }

  update(dt: number): void {
    if (this.vx !== 0 || this.vy !== 0) {
      this.x += (this.vx * dt) / this.zoom;
      this.y += (this.vy * dt) / this.zoom;
      this.anchor = null;
      this.flyTo = null;
    }
    if (this.flyTo) {
      const k = 1 - Math.exp(-dt * 5);
      let dx = this.flyTo.x - this.x;
      dx -= this.worldW * Math.round(dx / this.worldW);
      this.x += dx * k;
      this.y += (this.flyTo.y - this.y) * k;
      const lz = Math.log(this.zoom) + (Math.log(this.flyTo.zoom) - Math.log(this.zoom)) * k;
      this.zoom = this.targetZoom = Math.exp(lz);
      if (Math.abs(dx) < 0.01 && Math.abs(this.flyTo.y - this.y) < 0.01 && Math.abs(this.flyTo.zoom / this.zoom - 1) < 0.002) {
        this.flyTo = null;
      }
    } else if (Math.abs(this.targetZoom / this.zoom - 1) > 0.0005) {
      const k = 1 - Math.exp(-dt * 14);
      this.zoom = Math.exp(Math.log(this.zoom) + (Math.log(this.targetZoom) - Math.log(this.zoom)) * k);
      if (this.anchor) {
        this.x = this.anchor.wx - (this.anchor.sx - this.viewW / 2) / this.zoom;
        this.y = this.anchor.wy - (this.anchor.sy - this.viewH / 2) / this.zoom;
      }
    } else {
      this.zoom = this.targetZoom;
      this.anchor = null;
    }
    this.clampPosition();
  }
}
