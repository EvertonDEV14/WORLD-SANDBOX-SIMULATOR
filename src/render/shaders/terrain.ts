/**
 * Terrain shader: turns the planet's data layers into a satellite-like image.
 *
 * One full-screen pass. Every pixel is shaded from continuous fields (elevation, temperature,
 * rainfall, tree cover, land use) rather than from per-tile colours, so there are no visible tiles:
 * relief is lit and casts shadows, water has depth, forests resolve into individual crowns when
 * zoomed in, snow lines and foliage follow the seasons, and night falls with the sun.
 */

import { CITY_GLSL } from './city';

export const TERRAIN_VS = /* glsl */ `#version 300 es
in vec2 aPos;
uniform vec2 uHalf;
out vec2 vRel;
void main() {
  vRel = vec2(aPos.x, -aPos.y) * uHalf;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export function terrainFS(quality: number): string {
  return /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
#define QUALITY ${quality}

in vec2 vRel;
out vec4 fragColor;

uniform vec2 uCenter;
uniform vec2 uWorld;
uniform float uZoom;        // device pixels per tile
uniform float uTime;
uniform float uDayFrac;     // time of day at longitude 0 (0 = midnight)
uniform float uDecl;        // solar declination (radians)
uniform float uSunMix;      // 1 = astronomical sun with day/night, 0 = fixed cartographic light
uniform float uWarmN;       // seasonal phase of the northern hemisphere (-1 winter .. 1 summer)
uniform float uSpringN;     // +1 while the north is warming, -1 while cooling
uniform int uMode;
uniform float uOverlayAlpha;
uniform vec4 uCursor;       // x, y, radius (tiles), alpha
uniform vec4 uSelect;
uniform float uCloud;
uniform float uSnow;        // 1 normal snow, 0.5 reduced (colder needed), 0 none
uniform float uBorders;
uniform float uCityLight;
uniform vec3 uBiomeColors[20];

uniform sampler2D uHeight;
uniform sampler2D uClimate;
uniform sampler2D uCover;
uniform sampler2D uLanduse;
uniform sampler2D uRiver;
uniform sampler2D uNoise;
uniform sampler2D uCanopy;
uniform sampler2D uLut;
uniform sampler2D uOverlay;
uniform sampler2D uPalette;
uniform usampler2D uOwner;

const vec2 DIRS[8] = vec2[8](vec2(1.,0.), vec2(1.,1.), vec2(0.,1.), vec2(-1.,1.), vec2(-1.,0.), vec2(-1.,-1.), vec2(0.,-1.), vec2(1.,-1.));

vec3 lin(vec3 c) { return c * c; }                       // cheap sRGB → linear
vec3 srgb(float r, float g, float b) { return lin(vec3(r, g, b) / 255.0); }

ivec2 wrapI(ivec2 c) {
  int W = int(uWorld.x);
  int H = int(uWorld.y);
  c.x = ((c.x % W) + W) % W;
  c.y = clamp(c.y, 0, H - 1);
  return c;
}

vec4 bsW(float t) {
  float t2 = t * t, t3 = t2 * t;
  return vec4(1.0 - 3.0 * t + 3.0 * t2 - t3, 4.0 - 6.0 * t2 + 3.0 * t3, 1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3, t3) / 6.0;
}
vec4 bsD(float t) {
  float t2 = t * t;
  return vec4(-3.0 + 6.0 * t - 3.0 * t2, -12.0 * t + 9.0 * t2, 3.0 + 6.0 * t - 9.0 * t2, 3.0 * t2) / 6.0;
}

float hLin(vec2 p) { return texture(uHeight, p / uWorld).r; }

// Height (m) and gradient (m per tile) with a bicubic B-spline: smooth relief at any zoom.
vec3 heightGrad(vec2 p) {
#if QUALITY >= 1
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 b = ivec2(floor(q));
  vec4 wx = bsW(f.x), wy = bsW(f.y), dx = bsD(f.x), dy = bsD(f.y);
  float h = 0.0, gx = 0.0, gy = 0.0;
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      float v = texelFetch(uHeight, wrapI(b + ivec2(i - 1, j - 1)), 0).r;
      h += v * wx[i] * wy[j];
      gx += v * dx[i] * wy[j];
      gy += v * wx[i] * dy[j];
    }
  }
  return vec3(h, gx, gy);
#else
  float e = 0.75;
  float h = hLin(p);
  return vec3(h, (hLin(p + vec2(e, 0.)) - hLin(p - vec2(e, 0.))) / (2. * e), (hLin(p + vec2(0., e)) - hLin(p - vec2(0., e))) / (2. * e));
#endif
}

vec4 nz(vec2 p, float scale) { return texture(uNoise, p * scale); }

vec2 hash22(vec2 c) {
  vec3 p3 = fract(vec3(c.xyx) * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash12(vec2 c) {
  vec3 p3 = fract(vec3(c.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 tileCenter(vec2 c) {
  vec2 cw = vec2(wrapI(ivec2(c)));
  return c + 0.5 + (hash22(cw) - 0.5) * 0.62;
}

float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// River coverage (x) and relative size (y) from per-tile flow direction + discharge.
vec2 riverAt(vec2 p, float px) {
  vec2 base = floor(p);
  float cov = 0.0;
  float big = 0.0;
  float sMin = clamp(104.0 - 36.0 * log2(max(uZoom, 0.25)), 0.0, 150.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = base + vec2(float(i), float(j));
      vec4 r = texelFetch(uRiver, wrapI(ivec2(c)), 0);
      float size = r.g * 255.0;
      if (size < 0.5) continue;
      int d = int(r.r * 255.0 + 0.5);
      if (d > 7) continue;
      float vis = smoothstep(sMin, sMin + 26.0, size);
      if (vis <= 0.0) continue;
      vec2 a = tileCenter(c);
      vec2 b = tileCenter(c + DIRS[d]);
      float dist = sdSeg(p, a, b);
      float w = min(0.42, 0.034 * exp2(size * 0.0173));
      w = max(w, 0.6 * px);
      w = min(w, 0.9);
      float cv = (1.0 - smoothstep(w - 0.7 * px, w + 0.7 * px, dist)) * vis;
      if (cv > cov) { cov = cv; big = size / 255.0; }
    }
  }
  return vec2(cov, big);
}

vec4 ownerColor(vec2 p) {
  uint id = texelFetch(uOwner, wrapI(ivec2(floor(p))), 0).r;
  if (id == 0u) return vec4(0.0);
  return texelFetch(uPalette, ivec2(int(id & 255u), int(id >> 8u)), 0);
}
${CITY_GLSL}

float cloudField(vec2 p, float humid) {
  vec2 wind = vec2(uTime * 0.9, uTime * 0.3);
  vec2 q = p + wind;
  // Swirl the lookup so cloud bands curl like real weather systems.
  vec4 w = nz(q, 1.0 / 210.0);
  vec2 qq = q + (vec2(w.r, w.a) - 0.5) * 70.0;
  float sys = nz(qq, 1.0 / 300.0).r;
  float bank = nz(qq + 40.0, 1.0 / 90.0).a;
  float cell = nz(qq * 1.07 + wind * 0.4, 1.0 / 23.0).r;
  float fine = nz(qq, 1.0 / 6.1).a;
  float c = sys * 0.45 + bank * 0.30 + cell * 0.17 + fine * 0.08;
  float th = mix(0.60, 0.49, humid);
  return smoothstep(th, th + 0.22, c);
}

vec3 ramp(float t, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e) {
  t = clamp(t, 0.0, 1.0) * 4.0;
  if (t < 1.0) return mix(a, b, t);
  if (t < 2.0) return mix(b, c, t - 1.0);
  if (t < 3.0) return mix(c, d, t - 2.0);
  return mix(d, e, t - 3.0);
}

void main() {
  vec2 p = uCenter + vRel;
  if (p.y < 0.0 || p.y > uWorld.y) {
    fragColor = vec4(0.012, 0.016, 0.026, 1.0);
    return;
  }
  vec2 uv = p / uWorld;
  float px = 1.0 / uZoom;
  float detail = smoothstep(10.0, 34.0, uZoom);
  float north = p.y < uWorld.y * 0.5 ? 1.0 : -1.0;
  float warm = uWarmN * north;
  float spring = uSpringN * north;

  // ── sun: either the real one (day/night sweeps across the planet) or a fixed north-west light ──
  float lon = uv.x * 6.2831853;
  float lat = (0.5 - uv.y) * 3.14159265;
  float hourA = 6.2831853 * (uDayFrac - 0.5) + lon;
  vec3 Lreal = vec3(-cos(uDecl) * sin(hourA), -(cos(lat) * sin(uDecl) - sin(lat) * cos(uDecl) * cos(hourA)), sin(lat) * sin(uDecl) + cos(lat) * cos(uDecl) * cos(hourA));
  vec3 uSun = normalize(mix(vec3(-0.50, -0.62, 0.60), Lreal, uSunMix));
  float sunUp = mix(0.6, Lreal.z, uSunMix);
  float dayAmt = smoothstep(-0.10, 0.12, sunUp);
  float uNight = 1.0 - dayAmt;
  vec3 uSunColor = mix(vec3(1.30, 0.60, 0.26), vec3(1.14, 1.07, 0.96), smoothstep(0.0, 0.34, sunUp)) * smoothstep(-0.02, 0.08, sunUp);
  vec3 uAmbient = mix(vec3(0.030, 0.044, 0.085), vec3(0.33, 0.40, 0.50), dayAmt);

  // ── fields ──
  vec3 hg = heightGrad(p);
  float h = hg.x;
  vec2 grad = hg.yz;
  float slope = length(grad);
  vec4 n1 = nz(p, 1.0 / 9.3);
  vec4 n2 = nz(p, 0.57);
  vec4 n3 = nz(p, 3.3);
  vec4 n4 = nz(p, 15.0);
  vec4 nW = nz(p, 0.37);
  // Data layers are looked up through a small organic warp so tile edges never show as straight lines.
  vec2 w1 = vec2(nW.r, nW.a) - 0.5;
  vec2 uvw = (p + w1 * 1.7 + (vec2(n3.r, n3.a) - 0.5) * 0.3) / uWorld;
  vec4 clim = texture(uClimate, uvw);
  vec4 cov = texture(uCover, uvw);
  vec4 lu = texture(uLanduse, uv);

  float T = clim.r * 80.0 - 40.0;
  float amp = clim.b * 32.0;
  float Tnow = T + amp * warm;
  float P = clim.g * clim.g * 5000.0;
  float seasonP = clim.a * 2.0 - 1.0;
  float wetNow = max(0.05, 1.0 + 0.95 * seasonP * warm);

  // ── coverage of land vs water for this pixel ──
  float landCov = clamp(h / max(slope * px, 0.02) + 0.5, 0.0, 1.0);
  float lake = smoothstep(0.40, 0.60, cov.b + (n3.r - 0.5) * 0.12);
  vec2 pw = p + w1 * 0.6;
  vec2 riv = riverAt(pw, px);
  float river = riv.x * landCov * (1.0 - lake);

  // ── surface normal ──
  float exag = mix(3.4, 1.7, smoothstep(1.0, 40.0, uZoom));
  float rough = clamp(slope / 420.0, 0.0, 1.0);
  // Fractal micro-relief at every scale; mip-mapping removes whatever is finer than a pixel.
  float amp0 = 60.0 + 900.0 * rough;
  vec2 dn = (n1.gb - 0.5) * amp0 * 1.1
          + (n2.gb - 0.5) * amp0 * 0.8
          + (n3.gb - 0.5) * amp0 * 0.5
          + (n4.gb - 0.5) * amp0 * 0.3 * detail;
  vec2 g2 = grad + dn * smoothstep(0.0, 6.0, h);
  vec3 N = normalize(vec3(-g2 * (exag / 1000.0), 1.0));

  // ── ground colour ──
  float gDry = clim.g * sqrt(mix(1.0, wetNow, 0.55));
  vec3 ground = lin(texture(uLut, vec2(clim.r, gDry)).rgb);
  // Dormant vegetation in the cold season.
  float dormant = (1.0 - smoothstep(1.0, 9.0, Tnow)) * smoothstep(-6.0, 6.0, T);
  ground = mix(ground, ground * vec3(1.06, 0.96, 0.8) + vec3(0.012, 0.008, 0.0), dormant * 0.6);
  ground *= 0.84 + 0.32 * n1.a;
  ground *= 0.92 + 0.16 * n3.a;

  // Rock on steep faces and above the tree line.
  float Twarm = T + amp;
  float rocky = smoothstep(230.0, 620.0, slope + (n2.r - 0.5) * 260.0);
  rocky = max(rocky, smoothstep(10.5, 6.0, Twarm) * smoothstep(900.0, 1600.0, h) * 0.75);
  vec3 rock = mix(srgb(126., 118., 108.), srgb(164., 140., 112.), smoothstep(500.0, 150.0, P));
  rock *= 0.78 + 0.44 * n3.r;
  ground = mix(ground, rock, rocky);

  // Marsh: darker, waterlogged.
  float marsh = cov.a;
  ground = mix(ground, srgb(58., 78., 56.) * (0.8 + 0.4 * n3.a), marsh * 0.75);

  // Beaches.
  float shoreDist = h / max(slope, 9.0);
  float beach = (1.0 - smoothstep(0.03, 0.22 + 0.1 * n2.r, shoreDist)) * smoothstep(1.0, 6.0, Tnow + 6.0) * (1.0 - marsh) * (1.0 - rocky);
  ground = mix(ground, srgb(214., 198., 160.) * (0.92 + 0.16 * n4.r), beach * 0.9);

  // ── land use ──
  float burnt = lu.b;
  float farm = lu.r;
  float urban = lu.g;
  float Fraw = cov.r * (1.0 - burnt) * (1.0 - urban);
  // Woodland is patchy: resolve the cover fraction into stands and clearings as we approach.
  // Detail is added to the stand outlines only once it is larger than a few pixels.
  float wB = 0.8 * smoothstep(12.0, 44.0, uZoom);
  float wC = 0.45 * smoothstep(34.0, 96.0, uZoom);
  float patchN = (n1.a + n2.r * wB + n3.a * wC) / (1.0 + wB + wC);
  patchN = 0.5 + (patchN - 0.5) * (1.0 + 0.5 * wB);
  float pthr = 0.5 + (0.5 - Fraw) * 0.66;
  float stands = smoothstep(pthr - 0.045, pthr + 0.045, patchN);
  float F = mix(Fraw, stands, 0.62 * smoothstep(2.0, 7.0, uZoom));
  if (farm > 0.01) {
    mat2 rot = mat2(0.9563, -0.2924, 0.2924, 0.9563);
    vec2 pf = rot * (p + w1 * 0.35) * 6.0;
    vec2 cell = floor(pf);
    vec2 fc = fract(pf);
    float hsh = hash12(cell);
    float hsh2 = hash12(cell + 71.3);
    // Crop calendar: bare soil → green growth → golden before harvest → stubble.
    float grow = smoothstep(-0.35, 0.35, warm) * smoothstep(0.0, 8.0, Tnow);
    float ripe = smoothstep(0.55, 0.95, warm) * (spring < 0.0 ? 1.0 : 0.35);
    vec3 soil = srgb(132., 108., 78.) * (0.85 + 0.3 * hsh2);
    vec3 green = mix(srgb(96., 134., 58.), srgb(138., 156., 70.), hsh2);
    vec3 gold = mix(srgb(196., 172., 92.), srgb(176., 150., 84.), hsh2);
    vec3 crop = mix(soil, green, grow);
    crop = mix(crop, gold, ripe * step(0.3, hsh2));
    crop = mix(crop, soil, step(0.86, hsh2) * 0.8);                // fallow plots
    crop *= 0.94 + 0.12 * n4.a;
    float edge = min(min(fc.x, 1.0 - fc.x), min(fc.y, 1.0 - fc.y));
    float hedge = 1.0 - smoothstep(0.02, 0.07, edge);
    float cultivated = step(hsh, farm * 1.15);
    vec3 fieldCol = mix(crop, crop * 0.62, hedge * 0.7);
    vec3 farCol = mix(soil, mix(green, gold, ripe * 0.7), grow) * 0.95;
    float fd = smoothstep(5.0, 16.0, uZoom);
    float amount = mix(farm, cultivated, fd);
    ground = mix(ground, mix(farCol, fieldCol, fd), amount * (1.0 - rocky));
    F *= 1.0 - amount;
  }
  float cityShade = 0.0;
  float cityGlow = 0.0;
  float cityCov = 0.0;
  if (urban > 0.01) {
    vec3 earth = srgb(150., 134., 110.) * (0.88 + 0.24 * n4.a);
    vec4 city = cityAt(p, px, T, uSun, cityShade, cityGlow);
    cityCov = city.a * landCov;
    // Villages (no urban fabric) keep the trampled earth look; towns get streets and roofs.
    ground = mix(ground, earth, clamp(urban * 1.2, 0.0, 1.0) * 0.85 * (1.0 - city.a));
    ground = mix(ground, city.rgb, city.a);
    F *= 1.0 - city.a * (int(urbanAt(p).r * 255.0 + 0.5) == D_PARK ? 0.3 : 0.92);
  }
  // Mines are drawn as small pixel-art pits, shafts and wells on their deposits (app/Movers.ts).
  // Roads and railways cut through fields and forests.
  vec4 rd = roadsAt(p, px);
  if (rd.x > 0.0) {
    float era = mod(urbanAt(p).a * 255.0 + 0.5, 16.0);
    vec3 rc = roadColor(rd.y, era) * (0.94 + 0.12 * n4.r);
    // Lane markings on highways when close.
    ground = mix(ground, rc, rd.x);
    F *= 1.0 - rd.x;
  }
  if (rd.z > 0.0) {
    vec3 railCol = mix(srgb(88., 76., 66.), srgb(52., 46., 44.), rd.w * smoothstep(0.08, 0.02, px));
    ground = mix(ground, railCol, rd.z);
    F *= 1.0 - rd.z;
  }
  if (burnt > 0.01) {
    ground = mix(ground, srgb(40., 36., 32.) * (0.8 + 0.5 * n3.r), burnt * 0.9);
  }

  // ── snow on the ground (trees stand above it) ──
  float snowShift = (1.0 - uSnow) * 9.0;
  float snowAmt = (1.0 - smoothstep(-3.6 - snowShift, 0.8 - snowShift, Tnow + (n1.r - 0.5) * 2.6)) * step(0.01, uSnow);
  float sthr = 0.5 + (0.5 - snowAmt) * 0.92;
  float sedge = mix(0.22, 0.05, detail);
  float snow = smoothstep(sthr - sedge, sthr + sedge, n2.r * 0.6 + n3.r * 0.4);
  snow *= 1.0 - 0.55 * rocky * smoothstep(380.0, 800.0, slope);
  vec3 snowCol = srgb(238., 243., 250.) * (0.93 + 0.1 * n3.r);
  // Old glacier ice shows a faint blue.
  snowCol = mix(snowCol, srgb(206., 226., 240.), smoothstep(-2.0, -14.0, Twarm) * 0.5 * n2.a);
  ground = mix(ground, snowCol, snow * (1.0 - urban * 0.3));

  // ── trees ──
  float conifer = 1.0 - smoothstep(1.0, 7.0, T + (n1.r - 0.5) * 3.0);
  float tropical = smoothstep(17.0, 23.0, T);
  vec3 leaf = mix(srgb(62., 96., 46.), srgb(40., 82., 38.), tropical);
  leaf = mix(leaf, srgb(86., 100., 54.), smoothstep(900.0, 420.0, P) * 0.7);       // dry, olive foliage
  leaf = mix(leaf, srgb(38., 60., 42.), conifer);
  // Deciduous cycle where winters are cold.
  float decid = (1.0 - conifer) * (1.0 - smoothstep(13.0, 17.0, T)) * smoothstep(6.0, 12.0, amp);
  float autumn = decid * smoothstep(15.0, 9.0, Tnow) * smoothstep(1.0, 5.0, Tnow) * (spring < 0.0 ? 1.0 : 0.0);
  float bare = decid * (1.0 - smoothstep(1.5, 7.0, Tnow));
  float springFlush = decid * (spring > 0.0 ? 1.0 : 0.0) * smoothstep(5.0, 9.0, Tnow) * (1.0 - smoothstep(11.0, 15.0, Tnow));
  leaf = mix(leaf, mix(srgb(168., 112., 44.), srgb(150., 70., 36.), n2.a), autumn * 0.85);
  leaf = mix(leaf, srgb(110., 150., 62.), springFlush * 0.5);
  leaf = mix(leaf, srgb(88., 80., 70.), bare * 0.85);
  // Snow dusts evergreen crowns; bare branches hold little.
  leaf = mix(leaf, snowCol, snow * mix(0.42, 0.12, bare));
  float canopyOpacity = 1.0 - bare * 0.5;

  vec3 landCol;
  {
    // Far view: the forest is a tint.
    vec3 farC = mix(ground, leaf * (0.82 + 0.3 * n2.a), clamp(F * 1.05, 0.0, 1.0) * canopyOpacity * 0.94);
    landCol = farC;
#if QUALITY >= 1
    if (detail > 0.0 && F > 0.015) {
      // Near view: individual crowns, thinned to match the stand density.
      mat2 rc = mat2(0.866, -0.5, 0.5, 0.866);
      vec2 pc = rc * p;
      vec4 can = texture(uCanopy, pc);
      vec2 sunOff = uSun.xy * 0.03;
      vec4 canS = texture(uCanopy, pc + rc * sunOff);
      float useCon = step(0.5, conifer + (n2.r - 0.5) * 0.5);
      float hgt = mix(can.r, can.b, useCon);
      float id = mix(can.g, can.a, useCon);
      float hgtS = mix(canS.r, canS.b, useCon);
      float idS = mix(canS.g, canS.a, useCon);
      float keep = clamp(F * 1.25, 0.0, 1.0);
      float crown = step(id, keep) * smoothstep(0.02, 0.16, hgt);
      float crownS = step(idS, keep) * smoothstep(0.02, 0.16, hgtS);
      // Crowns are lit on the sun side and shade the ground behind them.
      float lit = 0.72 + 0.5 * hgt + 0.6 * (hgt - hgtS * crownS);
      vec3 tree = leaf * clamp(lit, 0.35, 1.5) * (0.82 + 0.36 * id);
      vec3 gnd = ground * (1.0 - 0.42 * crownS * (1.0 - crown));
      vec3 nearC = mix(gnd, tree, crown * canopyOpacity);
      landCol = mix(farC, nearC, detail);
    }
#endif
  }

  // ── water ──
  float depth = max(0.0, -h);
  vec3 sea = mix(srgb(74., 150., 152.), srgb(34., 98., 140.), smoothstep(0.0, 110.0, depth));
  sea = mix(sea, srgb(15., 48., 96.), smoothstep(80.0, 2400.0, depth));
  sea = mix(sea, srgb(8., 28., 64.), smoothstep(2000.0, 6500.0, depth));
  sea = mix(sea, sea * vec3(0.72, 0.85, 0.95) + vec3(0.004, 0.006, 0.01), smoothstep(12.0, 0.0, T));   // cold seas are greyer
  vec3 fresh = mix(srgb(56., 104., 118.), srgb(26., 66., 96.), lake);
  vec3 rivCol = mix(srgb(70., 112., 124.), srgb(86., 104., 96.), riv.y);                                  // big lowland rivers carry silt
  float waterCov = max(1.0 - landCov, max(lake, river));
  vec3 waterCol = sea;
  float frozen = 0.0;
  if (landCov > 0.5) {
    waterCol = mix(rivCol, fresh, step(river, lake));
    // Lakes and rivers freeze over in deep winter.
    frozen = 1.0 - smoothstep(-5.0, -1.5, Tnow + (n2.r - 0.5) * 2.0);
  }
  // Waves.
  vec2 wv = (nz(p + vec2(uTime * 0.05, uTime * 0.02), 2.1).gb - 0.5) + (nz(p - vec2(uTime * 0.03, uTime * 0.045), 5.7).gb - 0.5) * 0.8
          + (nz(p + vec2(-uTime * 0.02, uTime * 0.06), 17.0).gb - 0.5) * 0.6 * detail;
  float waveAmt = mix(0.3, 1.0, detail);
  vec3 Nw = normalize(vec3(wv * 1.5 * waveAmt, 1.0));
  // Large slow swell tints the open sea so it never reads as a flat fill.
  float swell = nz(p + vec2(uTime * 0.02, 0.0), 0.11).r * 0.6 + nz(p, 0.9).a * 0.4;
  sea *= 0.9 + 0.2 * swell;
  // Surf along sea shores.
  float sd = -shoreDist;
  float surf = 0.0;
  if (landCov < 0.9 && lake < 0.5) {
    float band = 1.0 - smoothstep(0.0, 0.16, sd);
    surf = band * (0.45 + 0.55 * sin(sd * 70.0 - uTime * 1.4 + n3.r * 9.0)) * smoothstep(0.42, 0.62, n3.a + band * 0.3);
    surf = clamp(surf, 0.0, 1.0) * smoothstep(-4.0, 2.0, Tnow) * smoothstep(3.0, 14.0, uZoom);
  }
  // Sea ice.
  float seaIce = (1.0 - smoothstep(-3.5 - snowShift, -0.8 - snowShift, Tnow + (n1.r - 0.5) * 3.0)) * step(landCov, 0.5) * step(0.01, uSnow);
  float floes = smoothstep(0.34, 0.5, n2.r + seaIce * 0.35) * seaIce;

  // ── lighting ──
  vec3 L = uSun;
  float shadow = 1.0;
#if QUALITY >= 1
  if (L.z > 0.02) {
    vec2 dir = normalize(L.xy + vec2(1e-5));
    float tanE = L.z / max(length(L.xy), 1e-3);
    float M = 1000.0 / exag;
    float h0 = max(h, 0.0) + 2.0;
    float t = max(0.4, 1.3 * px);
#if QUALITY >= 2
    const int STEPS = 14;
#else
    const int STEPS = 8;
#endif
    for (int i = 0; i < STEPS; i++) {
      float hs = hLin(p + dir * t);
      float ray = h0 + t * tanE * M;
      shadow = min(shadow, clamp((ray - hs) / (t * 90.0) + 1.0, 0.0, 1.0));
      t *= 1.5;
    }
  }
#endif
  float ndl = max(dot(N, L), 0.0);
  float sunVis = smoothstep(0.0, 0.12, L.z);
  vec3 light = uAmbient * (0.62 + 0.38 * N.z) + uSunColor * ndl * shadow * sunVis;

  light *= 1.0 - 0.45 * cityShade * sunVis;
  vec3 col = landCol * light;

  // Water shading: diffuse colour + sun glitter + sky reflection.
  float ndlW = max(dot(Nw, L), 0.0);
  vec3 wl = uAmbient * 1.0 + uSunColor * (0.35 + 0.75 * ndlW) * shadow * sunVis;
  vec3 R = reflect(-L, Nw);
  float spec = pow(max(R.z, 0.0), 60.0) * 2.2 * sunVis * shadow * waveAmt;
  vec3 wcol = waterCol * wl + uSunColor * spec;
  wcol = mix(wcol, srgb(236., 242., 246.) * light, surf * 0.85);
  wcol = mix(wcol, srgb(232., 240., 248.) * light, floes);
  wcol = mix(wcol, srgb(214., 226., 236.) * (0.92 + 0.12 * n3.r) * light, frozen * 0.9);
  col = mix(col, wcol, waterCov);
  // Bridges: roads and rails carried over rivers, lakes and straits.
  if (waterCov > 0.05 && (rd.x > 0.0 || rd.z > 0.0)) {
    float cov = max(rd.x, rd.z);
    vec3 deck = srgb(150., 148., 142.) * (uAmbient * 0.9 + uSunColor * 0.8 * sunVis);
    // Darker railings along the edges of the deck, and its shadow on the water.
    float rail = smoothstep(0.08, 0.3, cov) * (1.0 - smoothstep(0.45, 0.8, cov));
    deck = mix(deck, deck * 0.5, rail * 0.8);
    col = mix(col, col * 0.62, (1.0 - smoothstep(0.0, 0.25, cov)) * step(0.001, cov) * waterCov);
    col = mix(col, deck, smoothstep(0.08, 0.35, cov) * waterCov);
  }

  // Lava glows by itself.
  if (lu.a > 0.01) {
    float crust = smoothstep(0.35, 0.7, n3.r + (1.0 - lu.a) * 0.5);
    vec3 lava = mix(vec3(1.6, 0.42, 0.05), vec3(0.03, 0.02, 0.02), crust * 0.85);
    col = mix(col, lava, lu.a * landCov);
  }

  // ── clouds ──
#if QUALITY >= 2
  float cloudFade = uCloud * (1.0 - smoothstep(9.0, 26.0, uZoom));
  if (cloudFade > 0.001 && uMode == 0) {
    float humid = clim.g;
    float cs = cloudField(p + L.xy * 2.2, humid);
    col *= 1.0 - 0.42 * cs * cloudFade * sunVis;
    float c = cloudField(p, humid);
    vec3 cc = (uAmbient * 1.25 + uSunColor * 0.85 * sunVis) * (0.9 - 0.25 * c);
    col = mix(col, cc, c * 0.8 * cloudFade);
  }
#endif

  // ── night lights of settlements ──
  if (uNight > 0.01 && urban > 0.01) {
    float sparkle = 0.55 + 0.9 * n4.r * n3.a;
    float lamps = cityCov > 0.0 ? cityGlow : urban;
    col += vec3(1.0, 0.66, 0.3) * lamps * uCityLight * uNight * sparkle * landCov * (cityCov > 0.0 ? 1.4 : 1.0);
  }
  if (uNight > 0.01 && rd.x > 0.0 && rd.y >= 3.0) col += vec3(1.0, 0.7, 0.35) * rd.x * 0.25 * uNight * uCityLight;

  // ── data layers ──
  if (uMode != 0) {
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    vec3 base = mix(vec3(lum), col, 0.15) * 1.15 + 0.01;
    vec3 layer = vec3(0.0);
    float a = uOverlayAlpha;
    bool isWater = waterCov > 0.5 && river < 0.5;
    if (uMode == 1) {
      int b = int(texelFetch(uCover, wrapI(ivec2(floor(p))), 0).g * 255.0 + 0.5);
      layer = lin(uBiomeColors[clamp(b, 0, 19)]);
    } else if (uMode == 2) {
      layer = ramp((Tnow + 30.0) / 62.0, srgb(70., 40., 150.), srgb(60., 140., 220.), srgb(120., 200., 120.), srgb(240., 210., 70.), srgb(210., 50., 40.));
      if (isWater) a *= 0.35;
    } else if (uMode == 3) {
      layer = ramp(sqrt(P / 3600.0), srgb(214., 180., 120.), srgb(200., 210., 130.), srgb(90., 180., 110.), srgb(40., 120., 190.), srgb(40., 40., 150.));
      if (isWater) a *= 0.25;
    } else if (uMode == 4) {
      if (h >= 0.0) layer = ramp(sqrt(h / 5200.0), srgb(84., 140., 84.), srgb(180., 196., 120.), srgb(190., 150., 96.), srgb(140., 100., 80.), srgb(245., 245., 245.));
      else layer = ramp(sqrt(-h / 7000.0), srgb(150., 205., 230.), srgb(90., 160., 215.), srgb(50., 110., 190.), srgb(28., 70., 150.), srgb(14., 30., 90.));
      layer *= 0.55 + 0.75 * (0.35 + 0.65 * ndl * shadow);
    } else if (uMode == 5) {
      vec4 oc = ownerColor(pw);
      layer = lin(oc.rgb);
      a *= oc.a * 0.75;
    } else if (uMode == 6) {
      vec4 ov = texture(uOverlay, uv);
      layer = lin(ov.rgb);
      a *= ov.a;
    } else if (uMode == 7) {
      vec4 m = texelFetch(uMinerals, wrapI(ivec2(floor(p))), 0) * 255.0 + 0.5;
      int dep = int(m.r);
      if (dep > 0 && dep < 18) {
        layer = lin(uDepositColors[dep] / 255.0);
        int fl = int(m.b);
        a *= ((fl & 2) != 0 ? 0.95 : 0.55) * (0.45 + 0.55 * m.g / 255.0);
        // Mined tiles get a hatch.
        if ((fl & 4) != 0) layer *= 0.75 + 0.5 * step(0.5, fract((p.x + p.y) * 4.0));
      } else {
        a = 0.0;
      }
    }
    col = mix(base, layer * (0.45 + 0.55 * lum * 3.0 + 0.25), a);
  }

  // ── political borders ──
  if (uBorders > 0.001) {
    vec4 c0 = ownerColor(pw);
    float d = max(0.07, 1.25 * px);
    float edge = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 o = (k == 0 ? vec2(d, 0.) : k == 1 ? vec2(-d, 0.) : k == 2 ? vec2(0., d) : vec2(0., -d));
      vec4 cn = ownerColor(pw + o);
      vec3 df = abs(cn.rgb - c0.rgb);
      if (df.r + df.g + df.b > 0.004 || abs(cn.a - c0.a) > 0.5) edge = 1.0;
    }
    // Frontiers are drawn on land only: a coastline is already a visible limit.
    edge *= 1.0 - waterCov;
    // Province frontiers: thin, inside a country only, once zoomed in a little.
    float pedge = 0.0;
    if (c0.a > 0.5 && edge < 0.5 && uZoom > 1.6) {
      vec4 p0 = provColor(pw);
      for (int k = 0; k < 4; k++) {
        vec2 o = (k == 0 ? vec2(d, 0.) : k == 1 ? vec2(-d, 0.) : k == 2 ? vec2(0., d) : vec2(0., -d));
        vec4 pn = provColor(pw + o);
        vec3 df = abs(pn.rgb - p0.rgb);
        if (pn.a > 0.5 && p0.a > 0.5 && df.r + df.g + df.b > 0.004) pedge = 1.0;
      }
      pedge *= (1.0 - waterCov) * smoothstep(1.6, 5.0, uZoom) * step(0.5, fract((p.x + p.y) * 2.0));
    }
    if (c0.a > 0.5) {
      vec3 bc = lin(c0.rgb);
      // Seen from afar, countries are coloured like a political map; close up only a tint remains.
      float fill = mix(0.34, 0.09, smoothstep(1.2, 7.0, uZoom));
      col = mix(col, bc * 0.85 + 0.03, fill * uBorders * (1.0 - waterCov));
      col = mix(col, bc * 1.15 + 0.05, edge * 0.85 * uBorders);
      col = mix(col, vec3(0.92, 0.92, 0.88), pedge * 0.45 * uBorders);
    } else if (edge > 0.0) {
      col = mix(col, vec3(0.9), 0.5 * uBorders);
    }
  }

  // ── god cursor and selection ring ──
  if (uCursor.w > 0.0) {
    vec2 dc = p - uCursor.xy;
    dc.x -= uWorld.x * round(dc.x / uWorld.x);
    float dist = length(dc);
    float ring = 1.0 - smoothstep(0.0, 1.6 * px, abs(dist - uCursor.z));
    float fill = (1.0 - smoothstep(uCursor.z - px, uCursor.z, dist)) * 0.07;
    col = mix(col, vec3(1.0, 0.96, 0.82), (ring * 0.9 + fill) * uCursor.w);
  }
  if (uSelect.w > 0.0) {
    vec2 dc = p - uSelect.xy;
    dc.x -= uWorld.x * round(dc.x / uWorld.x);
    float dist = length(dc);
    float pulse = 0.75 + 0.25 * sin(uTime * 3.0);
    float ring = 1.0 - smoothstep(0.0, 1.8 * px, abs(dist - uSelect.z));
    col = mix(col, vec3(1.0, 0.86, 0.35), ring * pulse * uSelect.w);
  }

  // Thin atmosphere when seen from far away.
  float far = 1.0 - smoothstep(0.8, 5.0, uZoom);
  col = mix(col, col * 0.94 + vec3(0.010, 0.016, 0.03), far * 0.6);

  // Tone map and encode.
  col = col / (1.0 + col * 0.35);
  col = pow(col, vec3(1.0 / 2.1));
  fragColor = vec4(col, 1.0);
}
`;
}
