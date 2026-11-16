import type { Camera } from './Camera';
import { createProgram, type GL, type Program } from './gl';
import type { FrameParams } from './Renderer';

/**
 * Instanced sprite pass: buildings, people, fires and effects.
 *
 * Nothing is textured from image files. Each sprite is a quad whose fragment shader draws a
 * top-down shape (thatched hut, gabled house, flat adobe roof, person…) with signed distance
 * functions, lit by the same sun as the terrain and casting a small shadow.
 */

export const Sprite = {
  PERSON: 0,
  HUT: 1,
  TENT: 2,
  HOUSE: 3,
  ADOBE: 4,
  STONE_HOUSE: 5,
  HALL: 6,
  GRANARY: 7,
  FIRE: 8,
  RING: 10,
  SMOKE: 11,
  BOAT: 13,
  WALL: 14,
  RUIN: 15,
  ANIMAL: 16,
  GLOW: 17,
} as const;

/** Floats per instance: x, y, size, rotation, kind, seed, height, param, r, g, b, a. */
export const SPRITE_STRIDE = 12;

export interface SpriteBatch {
  data: Float32Array;
  count: number;
  additive?: boolean;
}

/** Growable instance buffer with a tiny push API. */
export class SpriteBuffer implements SpriteBatch {
  data: Float32Array;
  count = 0;
  additive: boolean;

  constructor(capacity = 1024, additive = false) {
    this.data = new Float32Array(capacity * SPRITE_STRIDE);
    this.additive = additive;
  }

  clear(): void {
    this.count = 0;
  }

  push(
    x: number, y: number, size: number, rot: number, kind: number, seed: number, height: number, param: number,
    r: number, g: number, b: number, a: number,
  ): void {
    if ((this.count + 1) * SPRITE_STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const d = this.data;
    const o = this.count * SPRITE_STRIDE;
    d[o] = x; d[o + 1] = y; d[o + 2] = size; d[o + 3] = rot;
    d[o + 4] = kind; d[o + 5] = seed; d[o + 6] = height; d[o + 7] = param;
    d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = a;
    this.count++;
  }
}

const VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosSizeRot;
layout(location = 2) in vec4 aKind;       // kind, seed, height, param
layout(location = 3) in vec4 aColor;

uniform vec2 uCenter;
uniform vec2 uHalf;
uniform vec2 uWorld;
uniform float uZoom;
uniform float uDayFrac;
uniform float uDecl;
uniform float uSunMix;

out vec2 vLocal;
out vec4 vColor;
flat out vec4 vKind;
out vec3 vSunL;          // sun direction in the sprite's local frame
flat out vec3 vSunColor;
flat out vec3 vAmbient;
flat out float vNight;
flat out float vPx;      // one device pixel in local units

const float EXT = 1.9;

void main() {
  float dx = aPosSizeRot.x - uCenter.x;
  dx -= uWorld.x * round(dx / uWorld.x);
  vec2 rel = vec2(dx, aPosSizeRot.y - uCenter.y);
  float size = aPosSizeRot.z;
  float c = cos(aPosSizeRot.w), s = sin(aPosSizeRot.w);
  vec2 local = aCorner * EXT;
  vec2 offs = vec2(c * local.x - s * local.y, s * local.x + c * local.y) * size;
  vec2 ndc = (rel + offs) / uHalf;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);

  vec2 uv = aPosSizeRot.xy / uWorld;
  float lon = uv.x * 6.2831853;
  float lat = (0.5 - uv.y) * 3.14159265;
  float hourA = 6.2831853 * (uDayFrac - 0.5) + lon;
  vec3 Lreal = vec3(-cos(uDecl) * sin(hourA), -(cos(lat) * sin(uDecl) - sin(lat) * cos(uDecl) * cos(hourA)), sin(lat) * sin(uDecl) + cos(lat) * cos(uDecl) * cos(hourA));
  vec3 L = normalize(mix(vec3(-0.50, -0.62, 0.60), Lreal, uSunMix));
  float sunUp = mix(0.6, Lreal.z, uSunMix);
  float dayAmt = smoothstep(-0.10, 0.12, sunUp);
  vNight = 1.0 - dayAmt;
  vSunColor = mix(vec3(1.30, 0.60, 0.26), vec3(1.14, 1.07, 0.96), smoothstep(0.0, 0.34, sunUp)) * smoothstep(-0.02, 0.08, sunUp);
  vAmbient = mix(vec3(0.030, 0.044, 0.085), vec3(0.33, 0.40, 0.50), dayAmt);
  // Rotate the horizontal sun direction into the sprite frame.
  vSunL = vec3(c * L.x + s * L.y, -s * L.x + c * L.y, L.z);

  vLocal = local;
  vColor = aColor;
  vKind = aKind;
  vPx = 1.0 / max(size * uZoom, 0.001);
}
`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;
flat in vec4 vKind;
in vec3 vSunL;
flat in vec3 vSunColor;
flat in vec3 vAmbient;
flat in float vNight;
flat in float vPx;
uniform float uTime;
out vec4 fragColor;

float sdBox(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
vec3 lin(vec3 c) { return c * c; }

// Footprint distance for each building kind (negative inside).
float footprint(int kind, vec2 q) {
  if (kind == 1 || kind == 7) return length(q) - 0.8;
  if (kind == 2) return sdBox(q, vec2(0.85, 0.5)) - 0.05;
  if (kind == 3) return sdBox(q, vec2(0.92, 0.6));
  if (kind == 4) return sdBox(q, vec2(0.84, 0.7));
  if (kind == 5) return sdBox(q, vec2(0.92, 0.66));
  if (kind == 6) return sdBox(q, vec2(0.98, 0.62));
  if (kind == 14) return sdBox(q, vec2(1.0, 0.16));
  if (kind == 15) return max(sdBox(q, vec2(0.9, 0.62)), -sdBox(q, vec2(0.66, 0.4)));
  return length(q) - 0.6;
}

void main() {
  int kind = int(vKind.x + 0.5);
  float seed = vKind.y;
  float height = vKind.z;
  vec2 q = vLocal;
  float aa = vPx * 1.1;
  vec3 L = normalize(vSunL);
  float sunVis = smoothstep(0.0, 0.12, L.z);
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  if (kind == 8 || kind == 17) {
    // Fire / glow: additive.
    float r = length(q);
    float flick = kind == 8 ? 0.8 + 0.2 * sin(uTime * 9.0 + seed * 40.0) * sin(uTime * 5.3 + seed * 7.0) : 1.0;
    float core = exp(-r * r * 9.0) * 1.2;
    float halo = exp(-r * r * 1.6) * 0.35 * mix(0.25, 1.0, vNight);
    fragColor = vec4(lin(vColor.rgb) * (core + halo) * flick * vColor.a, 1.0);
    return;
  }
  if (kind == 10) {
    // Expanding shock ring; param = normalised radius 0..1.
    float r = length(q) / 1.9;
    float band = 1.0 - smoothstep(0.0, 0.05 + aa, abs(r - vKind.w));
    fragColor = vec4(lin(vColor.rgb), band * vColor.a * (1.0 - vKind.w));
    return;
  }
  if (kind == 11) {
    float r = length(q);
    float n = 0.75 + 0.25 * sin(q.x * 5.0 + seed * 30.0 + uTime * 0.6) * sin(q.y * 4.0 - seed * 11.0);
    float a = exp(-r * r * 1.8) * n;
    vec3 c = lin(vColor.rgb) * (vAmbient * 1.6 + vSunColor * 0.6 * sunVis);
    fragColor = vec4(c / (1.0 + c * 0.35), a * vColor.a);
    return;
  }

  // ── solid objects ──
  float d = footprint(kind, q);
  vec3 n = vec3(0.0, 0.0, 1.0);
  vec3 base = lin(vColor.rgb);
  float tex = 1.0;
  if (kind == 0) {
    // Person: a small body with a lighter head, seen from above.
    float body = length(q * vec2(1.0, 1.35)) - 0.5;
    float head = length(q) - 0.22;
    d = body;
    base = mix(base, lin(vec3(0.82, 0.64, 0.5)) * (0.55 + 0.6 * hash1(seed)), 1.0 - smoothstep(-aa, aa, head));
    n = normalize(vec3(q * 0.9, 1.0));
  } else if (kind == 16) {
    float body = length(q * vec2(0.8, 1.5)) - 0.55;
    d = body;
    n = normalize(vec3(q * 0.8, 1.0));
  } else if (kind == 1) {
    float r = length(q);
    n = normalize(vec3(q / max(r, 0.001) * 0.85, 1.0));
    float ang = atan(q.y, q.x);
    tex = 0.86 + 0.14 * sin(ang * 22.0 + seed * 9.0) + 0.06 * sin(r * 30.0);
    tex *= mix(0.45, 1.0, smoothstep(0.04, 0.16, r));          // smoke hole
  } else if (kind == 7) {
    float r = length(q);
    n = normalize(vec3(q / max(r, 0.001) * 0.5, 1.0));
    tex = 0.9 + 0.1 * sin(r * 26.0);
  } else if (kind == 2) {
    n = normalize(vec3(0.0, sign(q.y) * 0.95, 1.0));
    tex = 0.9 + 0.1 * sin(q.x * 14.0 + seed * 5.0);
    tex *= mix(0.7, 1.0, smoothstep(0.0, 0.06, abs(q.y)));
  } else if (kind == 3) {
    n = normalize(vec3(0.0, sign(q.y) * 0.9, 1.0));
    tex = 0.9 + 0.1 * sin(q.y * 34.0) + 0.05 * sin(q.x * 9.0 + seed * 3.0);
    tex *= mix(0.72, 1.0, smoothstep(0.0, 0.05, abs(q.y)));    // ridge line
  } else if (kind == 4) {
    // Flat adobe roof with a parapet and a darker inner terrace.
    float inner = sdBox(q, vec2(0.7, 0.56));
    tex = mix(0.84, 1.04, smoothstep(-0.02, 0.04, inner));
    tex *= 0.96 + 0.06 * hash1(seed + floor(q.x * 3.0));
  } else if (kind == 5 || kind == 6) {
    // Hipped roof: four slopes.
    vec2 b = kind == 5 ? vec2(0.92, 0.66) : vec2(0.98, 0.62);
    vec2 a = abs(q) / b;
    if (a.x - 0.35 > a.y) n = normalize(vec3(sign(q.x) * 0.9, 0.0, 1.0));
    else n = normalize(vec3(0.0, sign(q.y) * 0.9, 1.0));
    tex = 0.92 + 0.08 * sin(q.y * 40.0) * sin(q.x * 40.0);
    if (kind == 6) {
      float rim = sdBox(q, b * 0.86);
      tex *= mix(1.0, 1.18, smoothstep(-0.02, 0.03, rim));     // lighter eaves / platform
    }
  } else if (kind == 14) {
    tex = 0.9 + 0.1 * sin(q.x * 30.0);
  } else if (kind == 15) {
    tex = 0.8 + 0.3 * hash1(seed + floor(q.x * 5.0) + floor(q.y * 5.0) * 7.0);
  }

  float inside = 1.0 - smoothstep(-aa, aa, d);
  float ndl = max(dot(n, L), 0.0);
  vec3 light = vAmbient * (0.7 + 0.3 * n.z) + vSunColor * ndl * sunVis;
  col = base * tex * light;
  // Dark outline keeps small shapes readable.
  col *= mix(1.0, 0.55, smoothstep(-0.14, 0.0, d) * (kind == 0 || kind == 16 ? 0.8 : 0.55));
  alpha = inside;

  // Cast shadow: the same footprint displaced away from the sun.
  if (sunVis > 0.0 && height > 0.0) {
    float len = clamp(height * 0.55 / max(L.z, 0.22), 0.0, 0.85);
    float ds = kind == 0 || kind == 16 ? length((q + L.xy * len) * vec2(1.0, 1.35)) - 0.5 : footprint(kind, q + L.xy * len);
    float sh = (1.0 - smoothstep(-aa * 1.5, aa * 3.0 + 0.06, ds)) * 0.46 * sunVis;
    col = mix(vec3(0.0), col, alpha / max(alpha + sh * (1.0 - alpha), 0.0001));
    alpha = alpha + sh * (1.0 - alpha);
  }
  col = col / (1.0 + col * 0.35);
  col = pow(col, vec3(1.0 / 2.1));
  fragColor = vec4(col, alpha * vColor.a);
}
`;

export class SpritePass {
  private prog: Program;
  private vao: WebGLVertexArrayObject;
  private instanceBuf: WebGLBuffer;
  private capacity = 0;

  constructor(private gl: GL) {
    this.prog = createProgram(gl, VS, FS);
    const vao = gl.createVertexArray();
    const quad = gl.createBuffer();
    const inst = gl.createBuffer();
    if (!vao || !quad || !inst) throw new Error('GL buffer allocation failed');
    this.vao = vao;
    this.instanceBuf = inst;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    const stride = SPRITE_STRIDE * 4;
    for (let a = 0; a < 3; a++) {
      gl.enableVertexAttribArray(1 + a);
      gl.vertexAttribPointer(1 + a, 4, gl.FLOAT, false, stride, a * 16);
      gl.vertexAttribDivisor(1 + a, 1);
    }
    gl.bindVertexArray(null);
  }

  draw(cam: Camera, worldW: number, f: FrameParams, batches: SpriteBatch[]): void {
    const gl = this.gl;
    const u = this.prog.uniforms;
    gl.useProgram(this.prog.program);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    const pixelRatio = gl.drawingBufferWidth / cam.viewW;
    gl.uniform2f(u.uCenter, cam.x, cam.y);
    gl.uniform2f(u.uHalf, cam.halfW(), cam.halfH());
    gl.uniform2f(u.uWorld, worldW, worldW / 2);
    gl.uniform1f(u.uZoom, cam.zoom * pixelRatio);
    gl.uniform1f(u.uTime, f.time % 3600);
    gl.uniform1f(u.uDayFrac, f.dayFraction);
    gl.uniform1f(u.uDecl, 0.4091 * Math.sin((f.yearFraction - 0.2192) * Math.PI * 2));
    gl.uniform1f(u.uSunMix, f.sunMix);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuf);
    for (const b of batches) {
      if (b.count === 0) continue;
      const bytes = b.count * SPRITE_STRIDE * 4;
      if (bytes > this.capacity) {
        this.capacity = Math.max(bytes, this.capacity * 2, 1 << 16);
        gl.bufferData(gl.ARRAY_BUFFER, this.capacity, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data, 0, b.count * SPRITE_STRIDE);
      if (b.additive) gl.blendFunc(gl.ONE, gl.ONE);
      else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}
