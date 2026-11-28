import { BIOMES } from '../world/biomes';
import { DEPOSITS } from '../world/resources';
import type { TileLayer, World } from '../world/World';
import type { Camera } from './Camera';
import { createProgram, createTexture, updateTextureRect, type GL, type Program } from './gl';
import { TERRAIN_VS, terrainFS } from './shaders/terrain';
import { PixelPass, type PixelBuffer } from './PixelPass';
import { SpritePass, type SpriteBatch } from './SpritePass';
import { CANOPY_SIZE, LUT_SIZE, NOISE_SIZE, makeCanopyTexture, makeGroundLut, makeNoiseTexture } from './textures';

export const MapMode = {
  NATURAL: 0,
  BIOMES: 1,
  TEMPERATURE: 2,
  PRECIPITATION: 3,
  ALTITUDE: 4,
  POLITICAL: 5,
  OVERLAY: 6,
  RESOURCES: 7,
} as const;

export interface FrameParams {
  /** Real time in seconds, drives water/cloud animation. */
  time: number;
  /** Time of day at longitude 0 (0 = midnight, 0.5 = noon). */
  dayFraction: number;
  /** Fraction of the year elapsed (0 = 1 January). */
  yearFraction: number;
  /** 1 = astronomical sun with day and night, 0 = fixed cartographic light. */
  sunMix: number;
  mode: number;
  overlayAlpha: number;
  cursor: { x: number; y: number; radius: number; alpha: number } | null;
  select: { x: number; y: number; radius: number; alpha: number } | null;
  clouds: number;
  /** Snow and sea ice: 1 as the climate makes them, 0.5 reduced, 0 not drawn. */
  snow?: number;
  borders: number;
  cityLight: number;
  /** Light on pixel sprites near the camera (sRGB multiplier) and darkness 0..1. */
  pixLight?: [number, number, number];
  pixNight?: number;
}

interface LayerTex {
  tex: WebGLTexture;
  format: number;
  type: number;
}

/**
 * WebGL2 renderer. Owns the GPU copies of the world layers and draws:
 *   1. the terrain (one full-screen shader pass),
 *   2. sprites: buildings, people, effects (instanced quads).
 */
export class Renderer {
  readonly gl: GL;
  readonly sprites: SpritePass;
  readonly pixels: PixelPass;
  quality = 2;
  /** Fraction of device resolution actually rendered (lower = faster). */
  renderScale = 1;

  private world: World | null = null;
  private programs = new Map<number, Program>();
  private vao: WebGLVertexArrayObject;
  private layers = new Map<TileLayer, LayerTex>();
  private noiseTex: WebGLTexture;
  private canopyTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private overlayTex: WebGLTexture;
  private paletteTex: WebGLTexture;
  private provPaletteTex: WebGLTexture;
  /** Per-settlement data for the shaders (R: share of the place on the electric grid). */
  private cityInfoTex: WebGLTexture;
  private mineralTex: WebGLTexture | null = null;
  private mineralBuf = new Uint8Array(0);
  private biomeColors: Float32Array;
  private depositColors: Float32Array;
  private pixelRatio = 1;
  private cssW = 1;
  private cssH = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 não está disponível neste navegador.');
    this.gl = gl;

    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    if (!vao || !buf) throw new Error('GL buffer allocation failed');
    this.vao = vao;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const rgba = { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.noiseTex = createTexture(gl, NOISE_SIZE, NOISE_SIZE, makeNoiseTexture(), {
      ...rgba, filter: gl.LINEAR, mipmap: true, wrapS: gl.REPEAT, wrapT: gl.REPEAT,
    });
    this.canopyTex = createTexture(gl, CANOPY_SIZE, CANOPY_SIZE, makeCanopyTexture(), {
      ...rgba, filter: gl.LINEAR, mipmap: true, wrapS: gl.REPEAT, wrapT: gl.REPEAT,
    });
    this.lutTex = createTexture(gl, LUT_SIZE, LUT_SIZE, makeGroundLut(), {
      ...rgba, filter: gl.LINEAR, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
    });
    this.overlayTex = createTexture(gl, 1, 1, new Uint8Array(4), { ...rgba, filter: gl.LINEAR });
    this.paletteTex = createTexture(gl, 256, 256, new Uint8Array(256 * 256 * 4), {
      ...rgba, filter: gl.NEAREST, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
    });
    this.provPaletteTex = createTexture(gl, 256, 256, new Uint8Array(256 * 256 * 4), {
      ...rgba, filter: gl.NEAREST, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
    });
    this.cityInfoTex = createTexture(gl, 256, 256, new Uint8Array(256 * 256 * 4), {
      ...rgba, filter: gl.NEAREST, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
    });
    this.depositColors = new Float32Array(18 * 3);
    for (let i = 0; i < DEPOSITS.length && i < 18; i++) {
      this.depositColors[i * 3] = DEPOSITS[i].color[0];
      this.depositColors[i * 3 + 1] = DEPOSITS[i].color[1];
      this.depositColors[i * 3 + 2] = DEPOSITS[i].color[2];
    }
    this.biomeColors = new Float32Array(20 * 3);
    for (let i = 0; i < BIOMES.length && i < 20; i++) {
      this.biomeColors[i * 3] = BIOMES[i].color[0] / 255;
      this.biomeColors[i * 3 + 1] = BIOMES[i].color[1] / 255;
      this.biomeColors[i * 3 + 2] = BIOMES[i].color[2] / 255;
    }
    this.sprites = new SpritePass(gl);
    this.pixels = new PixelPass(gl);
  }

  private program(q: number): Program {
    let p = this.programs.get(q);
    if (!p) {
      p = createProgram(this.gl, TERRAIN_VS, terrainFS(q));
      this.programs.set(q, p);
    }
    return p;
  }

  /** Uploads every layer of a (new) world. */
  setWorld(world: World): void {
    const gl = this.gl;
    for (const l of this.layers.values()) gl.deleteTexture(l.tex);
    this.layers.clear();
    this.world = world;
    const { w, h } = world;
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (w > max) throw new Error(`Este mundo (${w} tiles) excede o limite de textura da GPU (${max}).`);
    const mk = (layer: TileLayer, data: ArrayBufferView, internalFormat: number, format: number, type: number, filter: number): void => {
      const tex = createTexture(gl, w, h, data, { internalFormat, format, type, filter, wrapS: gl.REPEAT, wrapT: gl.CLAMP_TO_EDGE });
      this.layers.set(layer, { tex, format, type });
    };
    mk('elevation', world.elevation, gl.R16F, gl.RED, gl.FLOAT, gl.LINEAR);
    mk('climate', world.climate, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    mk('cover', world.cover, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    mk('landuse', world.landuse, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    mk('river', world.river, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, gl.NEAREST);
    mk('owner', world.owner, gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, gl.NEAREST);
    mk('urban', world.urban, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    mk('roads', world.roads, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    // Minerals: deposit type and richness with the tile flags (discovered, mined, protected).
    if (this.mineralTex) gl.deleteTexture(this.mineralTex);
    this.mineralBuf = new Uint8Array(w * h * 4);
    this.fillMinerals(0, 0, w - 1, h - 1);
    this.mineralTex = createTexture(gl, w, h, this.mineralBuf, { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrapS: gl.REPEAT, wrapT: gl.CLAMP_TO_EDGE });
    world.takeDirty('deposit');
    // Everything is on the GPU now; clear pending dirty flags.
    for (const l of this.layers.keys()) world.takeDirty(l);
  }

  private fillMinerals(x0: number, y0: number, x1: number, y1: number): void {
    const world = this.world;
    if (!world) return;
    const b = this.mineralBuf;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * world.w + x;
        b[i * 4] = world.deposit[i * 2];
        b[i * 4 + 1] = world.deposit[i * 2 + 1];
        b[i * 4 + 2] = world.tileFlags[i];
        b[i * 4 + 3] = 255;
      }
    }
  }

  /** Uploads the regions of each layer that changed since the last call. */
  syncWorld(): void {
    const world = this.world;
    if (!world) return;
    const gl = this.gl;
    const src: Record<string, ArrayBufferView> = {
      elevation: world.elevation,
      climate: world.climate,
      cover: world.cover,
      landuse: world.landuse,
      river: world.river,
      owner: world.owner,
      urban: world.urban,
      roads: world.roads,
    };
    for (const [layer, lt] of this.layers) {
      const d = world.takeDirty(layer);
      if (!d) continue;
      updateTextureRect(gl, lt.tex, world.w, d.x0, d.y0, d.x1, d.y1, src[layer], lt.format, lt.type);
    }
    const dm = world.takeDirty('deposit');
    if (dm && this.mineralTex) {
      this.fillMinerals(Math.max(0, dm.x0), Math.max(0, dm.y0), Math.min(world.w - 1, dm.x1), Math.min(world.h - 1, dm.y1));
      updateTextureRect(gl, this.mineralTex, world.w, dm.x0, dm.y0, dm.x1, dm.y1, this.mineralBuf, gl.RGBA, gl.UNSIGNED_BYTE);
    }
  }

  /** 256×256 RGBA lookup: settlement id → colour of its province (for the dashed inner frontiers). */
  setProvincePalette(data: Uint8Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.provPaletteTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /** 256×256 RGBA lookup: settlement id → R share on the electric grid. */
  setCityInfo(data: Uint8Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.cityInfoTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /** 256×256 RGBA lookup: settlement id → colour of the polity it belongs to (alpha 255 = owned). */
  setPalette(data: Uint8Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.paletteTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /** Generic data overlay stretched over the whole world (used by CPU-built map layers). */
  setOverlay(w: number, h: number, data: Uint8Array, smooth: boolean): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const f = smooth ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.cssW = cssW;
    this.cssH = cssH;
    this.pixelRatio = Math.min(dpr, 2) * this.renderScale;
    const w = Math.max(1, Math.round(cssW * this.pixelRatio));
    const h = Math.max(1, Math.round(cssH * this.pixelRatio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(cam: Camera, f: FrameParams, batches: SpriteBatch[] = [], pixelBatches: PixelBuffer[] = []): void {
    const gl = this.gl;
    const world = this.world;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (!world) {
      gl.clearColor(0.02, 0.03, 0.05, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    this.syncWorld();
    const prog = this.program(this.quality);
    const u = prog.uniforms;
    gl.useProgram(prog.program);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);

    const devZoom = cam.zoom * this.pixelRatio;
    gl.uniform2f(u.uHalf, cam.halfW(), cam.halfH());
    gl.uniform2f(u.uCenter, cam.x, cam.y);
    gl.uniform2f(u.uWorld, world.w, world.h);
    gl.uniform1f(u.uZoom, devZoom);
    gl.uniform1f(u.uTime, f.time % 3600);
    gl.uniform1f(u.uDayFrac, f.dayFraction);
    const yearAngle = (f.yearFraction - 0.2192) * Math.PI * 2; // declination peaks ~21 June
    gl.uniform1f(u.uDecl, 0.4091 * Math.sin(yearAngle));
    gl.uniform1f(u.uSunMix, f.sunMix);
    const warm = Math.cos((f.yearFraction - 0.538) * Math.PI * 2);
    gl.uniform1f(u.uWarmN, warm);
    gl.uniform1f(u.uSpringN, -Math.sin((f.yearFraction - 0.538) * Math.PI * 2) >= 0 ? 1 : -1);
    gl.uniform1i(u.uMode, f.mode);
    gl.uniform1f(u.uOverlayAlpha, f.overlayAlpha);
    const c = f.cursor;
    gl.uniform4f(u.uCursor, c ? c.x : 0, c ? c.y : 0, c ? c.radius : 0, c ? c.alpha : 0);
    const s = f.select;
    gl.uniform4f(u.uSelect, s ? s.x : 0, s ? s.y : 0, s ? s.radius : 0, s ? s.alpha : 0);
    gl.uniform1f(u.uCloud, f.clouds);
    if (u.uSnow) gl.uniform1f(u.uSnow, f.snow ?? 1);
    gl.uniform1f(u.uBorders, f.borders);
    gl.uniform1f(u.uCityLight, f.cityLight);
    if (u.uBiomeColors) gl.uniform3fv(u.uBiomeColors, this.biomeColors);
    if (u.uDepositColors) gl.uniform3fv(u.uDepositColors, this.depositColors);

    let unit = 0;
    const bind = (name: string, tex: WebGLTexture | undefined): void => {
      if (!tex || !u[name]) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u[name], unit);
      unit++;
    };
    bind('uHeight', this.layers.get('elevation')?.tex);
    bind('uClimate', this.layers.get('climate')?.tex);
    bind('uCover', this.layers.get('cover')?.tex);
    bind('uLanduse', this.layers.get('landuse')?.tex);
    bind('uRiver', this.layers.get('river')?.tex);
    bind('uOwner', this.layers.get('owner')?.tex);
    bind('uNoise', this.noiseTex);
    bind('uCanopy', this.canopyTex);
    bind('uLut', this.lutTex);
    bind('uOverlay', this.overlayTex);
    bind('uPalette', this.paletteTex);
    bind('uProvPalette', this.provPaletteTex);
    bind('uCityInfo', this.cityInfoTex);
    bind('uUrban', this.layers.get('urban')?.tex);
    bind('uRoads', this.layers.get('roads')?.tex);
    bind('uMinerals', this.mineralTex ?? undefined);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // Solid sprites, then pixel art (vehicles, people, animals, planes), then additive lights.
    const solid = batches.filter((b) => !b.additive);
    const glow = batches.filter((b) => b.additive);
    if (solid.length > 0) this.sprites.draw(cam, world.w, f, solid);
    if (pixelBatches.length > 0) this.pixels.draw(cam, world.w, f.pixLight ?? [1, 1, 1], f.pixNight ?? 0, pixelBatches);
    if (glow.length > 0) this.sprites.draw(cam, world.w, f, glow);
    gl.activeTexture(gl.TEXTURE0);
  }
}
