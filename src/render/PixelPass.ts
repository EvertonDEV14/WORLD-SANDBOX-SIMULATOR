import type { Camera } from './Camera';
import { createProgram, createTexture, type GL, type Program } from './gl';
import { ATLAS, buildPixelAtlas, type Rect } from './pixelart';

/**
 * Pixel-art sprites: people, animals and vehicles.
 *
 * Instanced quads sampling the procedural atlas with nearest filtering, so pixels stay crisp at
 * any zoom. People and animals stand upright on the map (anchored at the feet, facing the
 * viewer); vehicles, trains, ships and planes are seen from above and turn with their heading.
 * Per-instance colours paint skin, hair, clothes, coats and car paint.
 */

/** Floats per instance (7 × vec4). */
export const PIXEL_STRIDE = 28;

export const PixFlag = { FLIP: 1, UPRIGHT: 2, LIGHTS: 4, SHADOW: 8, SILHOUETTE: 16 } as const;

export class PixelBuffer {
  data = new Float32Array(1024 * PIXEL_STRIDE);
  count = 0;

  clear(): void {
    this.count = 0;
  }

  private slot(): number {
    if ((this.count + 1) * PIXEL_STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    return this.count++ * PIXEL_STRIDE;
  }

  /**
   * Adds a sprite. `size` is the world height (tiles) of the cell; colours are 0..1 sRGB triplets.
   */
  push(
    x: number, y: number, size: number, rot: number, rect: Rect, hair: Rect | null, flags: number, alpha: number,
    primary: readonly number[], secondary: readonly number[], hairCol: readonly number[], skin: readonly number[],
  ): void {
    const d = this.data;
    const o = this.slot();
    d[o] = x; d[o + 1] = y; d[o + 2] = size; d[o + 3] = rot;
    d[o + 4] = rect.x; d[o + 5] = rect.y; d[o + 6] = rect.w; d[o + 7] = rect.h;
    if (hair) {
      d[o + 8] = hair.x; d[o + 9] = hair.y; d[o + 10] = hair.w; d[o + 11] = hair.h;
    } else {
      d[o + 8] = 0; d[o + 9] = 0; d[o + 10] = 0; d[o + 11] = 0;
    }
    d[o + 12] = primary[0]; d[o + 13] = primary[1]; d[o + 14] = primary[2]; d[o + 15] = alpha;
    d[o + 16] = secondary[0]; d[o + 17] = secondary[1]; d[o + 18] = secondary[2]; d[o + 19] = flags;
    d[o + 20] = hairCol[0]; d[o + 21] = hairCol[1]; d[o + 22] = hairCol[2]; d[o + 23] = 0;
    d[o + 24] = skin[0]; d[o + 25] = skin[1]; d[o + 26] = skin[2]; d[o + 27] = 0;
  }

  /** A soft oval shadow on the ground (w × h tiles). */
  shadow(x: number, y: number, w: number, h: number, alpha: number): void {
    const d = this.data;
    const o = this.slot();
    d.fill(0, o, o + PIXEL_STRIDE);
    d[o] = x; d[o + 1] = y; d[o + 2] = h; d[o + 3] = 0;
    d[o + 6] = 0; d[o + 7] = w / Math.max(1e-6, h);
    d[o + 15] = alpha;
  }
}

const VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iPos;     // x, y, size, rot
layout(location = 2) in vec4 iRect;
layout(location = 3) in vec4 iRect2;
layout(location = 4) in vec4 iCol1;    // primary, alpha
layout(location = 5) in vec4 iCol2;    // secondary, flags
layout(location = 6) in vec4 iCol3;    // hair
layout(location = 7) in vec4 iCol4;    // skin

uniform vec2 uCenter;
uniform vec2 uHalf;
uniform vec2 uWorld;

out vec2 vUV;          // 0..1 inside the cell
flat out vec4 vRect;
flat out vec4 vRect2;
flat out vec4 vCol1;
flat out vec4 vCol2;
flat out vec3 vCol3;
flat out vec3 vCol4;
flat out float vShadow;
flat out float vSilhouette;

void main() {
  float dx = iPos.x - uCenter.x;
  dx -= uWorld.x * round(dx / uWorld.x);
  vec2 rel = vec2(dx, iPos.y - uCenter.y);
  float flags = iCol2.w;
  bool upright = mod(floor(flags / 2.0), 2.0) > 0.5;
  bool flip = mod(flags, 2.0) > 0.5;
  vSilhouette = mod(floor(flags / 16.0), 2.0);
  vShadow = iRect.z == 0.0 ? 1.0 : 0.0;
  float aspect = iRect.z == 0.0 ? iRect.w : iRect.z / max(iRect.w, 1.0);
  float h = iPos.z;
  float w = h * aspect;
  vec2 corner = aCorner; // -1..1
  vec2 local;
  if (upright && vShadow < 0.5) {
    local = vec2(corner.x * 0.5 * w, (corner.y * 0.5 - 0.5) * h);
    // Upright sprites turn about their foot (tools swing about the hand that holds them).
    if (iPos.w != 0.0) {
      float c = cos(iPos.w), s = sin(iPos.w);
      local = vec2(c * local.x - s * local.y, s * local.x + c * local.y);
    }
  } else {
    vec2 q = vec2(corner.x * 0.5 * w, corner.y * 0.5 * h);
    float c = cos(iPos.w), s = sin(iPos.w);
    local = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  }
  vec2 ndc = (rel + local) / uHalf;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vec2 uv = corner * 0.5 + 0.5;
  if (flip) uv.x = 1.0 - uv.x;
  vUV = uv;
  vRect = iRect;
  vRect2 = iRect2;
  vCol1 = iCol1;
  vCol2 = iCol2;
  vCol3 = iCol3.rgb;
  vCol4 = iCol4.rgb;
}
`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
flat in vec4 vRect;
flat in vec4 vRect2;
flat in vec4 vCol1;
flat in vec4 vCol2;
flat in vec3 vCol3;
flat in vec3 vCol4;
flat in float vShadow;
flat in float vSilhouette;
uniform sampler2D uColor;
uniform sampler2D uMat;
uniform vec3 uLight;
uniform float uNight;
out vec4 fragColor;

vec3 lin(vec3 c) { return c * c; }

void main() {
  if (vShadow > 0.5) {
    vec2 q = vUV * 2.0 - 1.0;
    float a = (1.0 - smoothstep(0.55, 1.0, length(q))) * 0.35 * vCol1.a;
    fragColor = vec4(0.0, 0.0, 0.0, a);
    return;
  }
  float atlas = ${ATLAS}.0;
  vec2 texel = vec2(vRect.x + floor(vUV.x * vRect.z), vRect.y + floor(vUV.y * vRect.w));
  texel = clamp(texel, vRect.xy, vRect.xy + vRect.zw - 1.0);
  vec4 m = texelFetch(uMat, ivec2(texel), 0);
  vec4 c = texelFetch(uColor, ivec2(texel), 0);
  if (vRect2.z > 0.0) {
    vec2 t2 = vec2(vRect2.x + floor(vUV.x * vRect2.z), vRect2.y + floor(vUV.y * vRect2.w));
    vec4 m2 = texelFetch(uMat, ivec2(t2), 0);
    if (m2.a > 0.5) {
      m = m2;
      c = texelFetch(uColor, ivec2(t2), 0);
    }
  }
  if (m.a < 0.5) discard;
  if (vSilhouette > 0.5) {
    fragColor = vec4(0.0, 0.0, 0.0, vCol1.a);
    return;
  }
  int mat = int(m.r * 255.0 + 0.5);
  float shade = m.g * 255.0 / 200.0;
  vec3 col;
  bool emissive = false;
  if (mat == 1) col = lin(vCol4) * shade;
  else if (mat == 2) col = lin(vCol3) * shade;
  else if (mat == 3) col = lin(vCol1.rgb) * shade;
  else if (mat == 4) col = lin(vCol2.rgb) * shade;
  else if (mat == 5) { col = lin(c.rgb); emissive = true; }
  else col = lin(c.rgb);
  vec3 lit = emissive ? col * mix(0.9, 2.2, uNight) : col * uLight;
  lit = lit / (1.0 + lit * 0.35);
  fragColor = vec4(pow(lit, vec3(1.0 / 2.1)), vCol1.a);
}
`;

export class PixelPass {
  private prog: Program;
  private vao: WebGLVertexArrayObject;
  private buf: WebGLBuffer;
  private capacity = 0;
  private colorTex: WebGLTexture;
  private matTex: WebGLTexture;

  constructor(private gl: GL) {
    this.prog = createProgram(gl, VS, FS);
    const atlas = buildPixelAtlas();
    const opts = { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE };
    this.colorTex = createTexture(gl, ATLAS, ATLAS, atlas.color, opts);
    this.matTex = createTexture(gl, ATLAS, ATLAS, atlas.material, opts);
    const vao = gl.createVertexArray();
    const quad = gl.createBuffer();
    const inst = gl.createBuffer();
    if (!vao || !quad || !inst) throw new Error('GL buffer allocation failed');
    this.vao = vao;
    this.buf = inst;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    const stride = PIXEL_STRIDE * 4;
    for (let a = 0; a < 7; a++) {
      gl.enableVertexAttribArray(1 + a);
      gl.vertexAttribPointer(1 + a, 4, gl.FLOAT, false, stride, a * 16);
      gl.vertexAttribDivisor(1 + a, 1);
    }
    gl.bindVertexArray(null);
  }

  draw(cam: Camera, worldW: number, light: [number, number, number], night: number, batches: PixelBuffer[]): void {
    const gl = this.gl;
    const u = this.prog.uniforms;
    gl.useProgram(this.prog.program);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(u.uCenter, cam.x, cam.y);
    gl.uniform2f(u.uHalf, cam.halfW(), cam.halfH());
    gl.uniform2f(u.uWorld, worldW, worldW / 2);
    gl.uniform3f(u.uLight, light[0], light[1], light[2]);
    gl.uniform1f(u.uNight, night);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(u.uColor, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    gl.uniform1i(u.uMat, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    for (const b of batches) {
      if (b.count === 0) continue;
      const bytes = b.count * PIXEL_STRIDE * 4;
      if (bytes > this.capacity) {
        this.capacity = Math.max(bytes, this.capacity * 2, 1 << 16);
        gl.bufferData(gl.ARRAY_BUFFER, this.capacity, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data, 0, b.count * PIXEL_STRIDE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    }
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
  }
}
