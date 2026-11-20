/**
 * GLSL for everything people build on the land: city neighbourhoods, roads, railways, bridges,
 * mines and the frontiers of provinces. Included by the terrain shader.
 *
 * Cities come from the urban layer (one texel per km²: district, density, wealth, era of
 * construction). Seen from far away a neighbourhood is a tint; closer, it resolves into a street
 * grid whose blocks hold buildings — terracotta roofs in a medieval centre, houses with gardens in
 * the suburbs, slabs of flats, glass towers casting long shadows in the financial centre, sheds and
 * containers by the port, tin roofs in the favelas — all derived from the data, nothing painted.
 */
export const CITY_GLSL = /* glsl */ `
uniform sampler2D uUrban;      // district, density, wealth, style (era | walled)
uniform sampler2D uRoads;      // road bits, road class, rail bits, rail class
uniform sampler2D uMinerals;   // deposit type, richness, tile flags
uniform sampler2D uProvPalette;
uniform vec3 uDepositColors[18];

const int D_NONE = 0, D_OLD = 1, D_RLOW = 2, D_RMID = 3, D_RHIGH = 4, D_COM = 5, D_CBD = 6, D_IND = 7, D_PORT = 8, D_AIR = 9, D_PARK = 10, D_SLUM = 11, D_CIVIC = 12, D_DEG = 13;

vec4 urbanAt(vec2 p) { return texelFetch(uUrban, wrapI(ivec2(floor(p))), 0); }

// Share of built-up land around p, interpolated between tile centres: 1 deep inside a town,
// falling off across the tiles at its edge. Thresholded with noise it gives towns an irregular
// fringe of houses, yards and fields instead of the straight edges of the tiles.
float urbanMask(vec2 p) {
  vec2 q = p - 0.5;
  vec2 b = floor(q) + 0.5;
  vec2 f = fract(q);
  float m00 = step(0.002, urbanAt(b).r);
  float m10 = step(0.002, urbanAt(b + vec2(1.0, 0.0)).r);
  float m01 = step(0.002, urbanAt(b + vec2(0.0, 1.0)).r);
  float m11 = step(0.002, urbanAt(b + vec2(1.0, 1.0)).r);
  return mix(mix(m00, m10, f.x), mix(m01, m11, f.x), f.y);
}

float blockSize(int d) {
  if (d == D_OLD) return 0.07;
  if (d == D_RLOW) return 0.11;
  if (d == D_RMID) return 0.09;
  if (d == D_RHIGH) return 0.12;
  if (d == D_COM) return 0.12;
  if (d == D_CBD) return 0.13;
  if (d == D_IND) return 0.2;
  if (d == D_PORT) return 0.18;
  if (d == D_SLUM) return 0.05;
  if (d == D_CIVIC) return 0.17;
  if (d == D_DEG) return 0.1;
  return 0.12;
}

// Building of the lot covering q: x = height (tiles, 0 = open ground), y = lot hash, z = 1 on a street,
// w = bevel (+1 on the edges facing north-west, −1 facing south-east, 0 inside the roof).
vec4 lotAt(vec2 q, vec4 u) {
  int d = int(u.r * 255.0 + 0.5);
  if (d == D_NONE || d == D_PARK || d == D_AIR) return vec4(0.0);
  float dens = u.g;
  float B = blockSize(d);
  vec2 qq = q;
  if (d == D_OLD || d == D_SLUM) qq += (texture(uNoise, q * 0.21).ga - 0.5) * B * 1.6;   // organic old streets
  vec2 g = qq / B;
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float sw = d == D_SLUM ? 0.1 : d == D_OLD ? 0.14 : d == D_IND || d == D_PORT ? 0.1 : 0.17;
  // Avenues every few blocks.
  float swx = sw * (mod(cell.x, 5.0) == 0.0 && d != D_SLUM ? 1.8 : 1.0);
  float swy = sw * (mod(cell.y, 4.0) == 0.0 && d != D_SLUM ? 1.8 : 1.0);
  if (f.x < swx || f.y < swy) return vec4(0.0, 0.0, 1.0, 0.0);
  vec2 inner = vec2((f.x - swx) / (1.0 - swx), (f.y - swy) / (1.0 - swy));
  // Lots per block.
  vec2 nl = d == D_RLOW ? vec2(2.0, 2.0) : d == D_RMID ? vec2(3.0, 2.0) : d == D_OLD ? vec2(2.0, 3.0) : d == D_SLUM ? vec2(3.0, 3.0)
          : d == D_CBD ? vec2(1.0 + step(0.5, hash12(cell)), 1.0) : d == D_RHIGH ? vec2(2.0, 1.0) : d == D_COM ? vec2(2.0, 2.0)
          : d == D_IND || d == D_PORT ? vec2(1.0, 2.0) : vec2(2.0, 1.0);
  vec2 lg = inner * nl;
  vec2 lc = floor(lg);
  vec2 lf = fract(lg);
  float id = hash12(cell * 7.13 + lc * 1.37 + vec2(floor(q.x), floor(q.y)) * 0.011);
  // Empty lots (gardens, parking, courtyards) become rarer with density.
  float fill = d == D_OLD || d == D_SLUM ? 0.96 : clamp(0.35 + dens * 0.8, 0.0, 0.95);
  if (id > fill) return vec4(0.0, id, 0.0, 0.0);
  float m = d == D_RLOW ? 0.22 : d == D_OLD || d == D_SLUM ? 0.04 : d == D_CBD ? 0.12 : 0.1;
  // Footprints vary from lot to lot.
  float mx = m + 0.12 * hash12(cell + lc * 5.3 + 0.1) * (d == D_OLD || d == D_SLUM ? 0.3 : 1.0);
  float my = m + 0.12 * hash12(cell + lc * 2.9 + 0.4) * (d == D_OLD || d == D_SLUM ? 0.3 : 1.0);
  if (lf.x < mx || lf.x > 1.0 - mx * 0.7 || lf.y < my || lf.y > 1.0 - my * 0.7) return vec4(0.0, id, 0.0, 0.0);
  // Courtyards in big blocks of flats and in old towns.
  if ((d == D_RHIGH || d == D_OLD) && abs(lf.x - 0.5) < 0.16 && abs(lf.y - 0.5) < 0.16 && hash12(cell + 9.1) < 0.6) return vec4(0.0, id, 0.0, 0.0);
  float ex = (lf.x - mx) / (1.0 - 1.7 * mx);
  float ey = (lf.y - my) / (1.0 - 1.7 * my);
  float bev = (ex < 0.07 || ey < 0.07) ? 1.0 : (ex > 0.93 || ey > 0.93) ? -1.0 : 0.0;
  float h;
  float r = hash12(cell + lc * 3.1 + 0.7);
  if (d == D_CBD) h = 0.05 + 0.22 * r * r * (0.5 + dens);
  else if (d == D_RHIGH) h = 0.025 + 0.035 * r;
  else if (d == D_COM) h = 0.008 + 0.03 * r * dens;
  else if (d == D_RMID) h = 0.007 + 0.006 * r;
  else if (d == D_IND || d == D_PORT) h = 0.008 + 0.006 * r;
  else if (d == D_CIVIC) h = 0.01 + 0.012 * r;
  else if (d == D_OLD) h = 0.006 + 0.008 * r;
  else if (d == D_SLUM) h = 0.003;
  else if (d == D_DEG) h = 0.004 * r;
  else h = 0.005 + 0.002 * r;
  return vec4(h, id, 0.0, bev);
}

// Roof colour of a building in a district (linear RGB).
vec3 roofColor(int d, float id, float wealth, float era, float T) {
  float v = hash12(vec2(id * 91.7, 3.1));
  if (d == D_OLD || era < 8.5) {
    vec3 terracotta = mix(srgb(164., 84., 56.), srgb(188., 112., 72.), v);
    vec3 slate = mix(srgb(84., 86., 96.), srgb(110., 108., 112.), v);
    vec3 thatch = mix(srgb(150., 128., 88.), srgb(170., 146., 100.), v);
    vec3 c = T < 6.0 ? slate : terracotta;
    if (era < 6.5) c = mix(thatch, c, 0.4);
    return c;
  }
  if (d == D_CBD) {
    vec3 glass = mix(srgb(52., 78., 100.), srgb(96., 128., 150.), v);
    return mix(glass, srgb(196., 196., 190.), step(0.78, v));
  }
  if (d == D_SLUM) {
    vec3 tin = mix(srgb(150., 148., 140.), srgb(128., 96., 74.), step(0.55, v));
    return mix(tin, srgb(60., 98., 150.), step(0.93, v));
  }
  if (d == D_IND) return mix(mix(srgb(176., 178., 180.), srgb(142., 104., 78.), step(0.7, v)), srgb(110., 128., 148.), step(0.9, v));
  if (d == D_PORT) {
    float k = floor(v * 5.0);
    return k < 1.0 ? srgb(176., 60., 48.) : k < 2.0 ? srgb(46., 92., 160.) : k < 3.0 ? srgb(70., 140., 80.) : k < 4.0 ? srgb(214., 132., 40.) : srgb(150., 150., 150.);
  }
  if (d == D_COM) return mix(srgb(206., 206., 200.), srgb(170., 172., 176.), v);
  if (d == D_CIVIC) return mix(srgb(214., 204., 184.), srgb(180., 170., 156.), v);
  if (d == D_RHIGH) return mix(srgb(184., 184., 178.), srgb(156., 150., 144.), v);
  if (d == D_DEG) return mix(srgb(96., 88., 80.), srgb(70., 64., 58.), v);
  // Houses: a mix of tile, grey and dark roofs; richer suburbs are tidier.
  vec3 a = srgb(168., 92., 66.);
  vec3 b = srgb(120., 118., 120.);
  vec3 c = srgb(80., 74., 72.);
  vec3 e = srgb(198., 184., 156.);
  vec3 col = v < 0.35 ? a : v < 0.6 ? b : v < 0.8 ? c : e;
  return mix(col * 0.9, col * 1.05, wealth);
}

// Average look of a district from afar.
vec3 districtFar(int d, float dens, float wealth, float era, float T) {
  if (d == D_PARK) return srgb(78., 116., 64.);
  if (d == D_AIR) return srgb(150., 152., 150.);
  vec3 street = era >= 9.5 ? srgb(96., 96., 100.) : era >= 7.0 ? srgb(128., 118., 104.) : srgb(150., 130., 100.);
  vec3 roof = roofColor(d, 0.37, wealth, era, T);
  float built = d == D_RLOW ? 0.35 : d == D_SLUM || d == D_OLD ? 0.82 : 0.6;
  vec3 green = srgb(98., 122., 76.);
  vec3 c = mix(street, roof, built);
  if (d == D_RLOW) c = mix(c, green, 0.3 * (0.5 + wealth));
  return c;
}

// City ground at p (unlit). Returns colour and coverage; writes the shadow factor and light emission.
vec4 cityAt(vec2 p, float px, float T, vec3 L, out float shade, out float glow) {
  shade = 0.0;
  glow = 0.0;
  vec4 u = urbanAt(p);
  int d = int(u.r * 255.0 + 0.5);
  if (d == D_NONE) return vec4(0.0);
  // Organic outline: the edge of town frays into gardens and fields.
  // The mask is 0.5 on the boundary between a town tile and open land, so the threshold sits above
  // it: the fringe eats into the outer part of the edge tiles, never into the heart of town.
  float thr = 0.62 + 0.34 * (texture(uNoise, p * 0.83).g - 0.5) + 0.14 * (texture(uNoise, p * 3.7).r - 0.5);
  float cover = d == D_AIR ? 1.0 : smoothstep(thr - 0.035, thr + 0.035, urbanMask(p));
  if (cover <= 0.0) return vec4(0.0);
  float dens = u.g;
  float wealth = u.b;
  float era = mod(u.a * 255.0 + 0.5, 16.0);
  era = floor(era);
  vec3 far = districtFar(d, dens, wealth, era, T);
  vec2 tc = floor(p);
  far *= 0.9 + 0.2 * hash12(tc + 3.7);
  far = mix(far, far * 0.82, smoothstep(0.55, 0.9, texture(uNoise, p * 1.3).r) * 0.6);
  float B = blockSize(d);
  float nearAmt = 1.0 - smoothstep(B * 0.05, B * 0.16, px);
  vec3 col = far;
  vec3 street = era >= 9.5 ? srgb(92., 92., 96.) : era >= 7.0 ? srgb(124., 114., 100.) : srgb(146., 124., 94.);
  float streetMask = 0.0;
  if (nearAmt > 0.0) {
    vec3 near;
    vec2 f = fract(p);
    if (d == D_PARK) {
      near = srgb(84., 128., 66.) * (0.85 + 0.3 * texture(uNoise, p * 3.0).r);
      float path = 1.0 - smoothstep(0.004, 0.004 + px, abs(sin(p.x * 18.0 + sin(p.y * 7.0) * 1.5)) * 0.03);
      near = mix(near, srgb(196., 180., 150.), path * 0.7);
    } else if (d == D_AIR) {
      near = srgb(118., 132., 96.);                           // grass between runways
      float runway = 1.0 - smoothstep(0.035, 0.035 + px, abs(f.y - 0.5));
      float taxi = 1.0 - smoothstep(0.012, 0.012 + px, abs(f.y - 0.36));
      float apron = step(f.y, 0.3) * step(0.15, f.y);
      near = mix(near, srgb(176., 176., 172.), apron);
      near = mix(near, srgb(64., 64., 68.), max(runway, taxi));
      float marks = runway * step(abs(f.y - 0.5), 0.003) * step(0.5, fract(p.x * 25.0));
      near = mix(near, srgb(240., 240., 236.), marks);
      float terminal = step(abs(f.y - 0.22), 0.05) * step(abs(f.x - 0.5), 0.25);
      near = mix(near, srgb(200., 204., 208.), terminal);
      shade = 0.0;
    } else {
      vec4 lot = lotAt(p, u);
      if (lot.z > 0.5) {
        near = street;
        streetMask = 1.0;
        // Pavements along the blocks, zebra crossings near the corners.
        vec2 gq = p / B;
        vec2 fq = fract(gq);
        float sw2 = d == D_SLUM ? 0.1 : d == D_OLD ? 0.14 : 0.17;
        float edgeD = min(abs(fq.x - sw2), abs(fq.y - sw2));
        if (era >= 9.0) near = mix(near, srgb(150., 148., 142.), (1.0 - smoothstep(0.012, 0.02, edgeD)) * 0.8);
      } else if (lot.x <= 0.0) {
        // Gardens in the suburbs, paved yards downtown.
        vec3 yard = d == D_RLOW || d == D_CIVIC ? srgb(92., 130., 70.) : d == D_SLUM ? srgb(120., 100., 80.) : srgb(150., 148., 144.);
        near = yard * (0.85 + 0.3 * texture(uNoise, p * 6.0).a);
      } else {
        near = roofColor(d, lot.y, wealth, era, T) * (0.9 + 0.2 * texture(uNoise, p * 9.0).r);
        // Lit and shaded roof edges give the buildings volume.
        near *= lot.w > 0.5 ? 1.16 : lot.w < -0.5 ? 0.78 : 1.0;
        // Rooftop details: skylights, HVAC units, ridges.
        float det = step(0.93, texture(uNoise, p * 31.0).r);
        near *= 1.0 - 0.25 * det;
        if (d == D_CBD) {
          // Glass glints in the sun.
          float g = pow(max(0.0, sin((p.x + p.y) * 140.0 + lot.y * 40.0)), 12.0);
          near += vec3(0.12) * g * step(0.0, L.z);
        }
      }
      // Shadows of taller neighbours (march towards the sun).
      if (L.z > 0.02) {
        vec2 dir = normalize(L.xy + vec2(1e-5));
        float tanE = L.z / max(length(L.xy), 1e-3);
        float base = max(lot.x, 0.0);
        float t = 0.006;
        for (int i = 0; i < 6; i++) {
          vec2 q = p + dir * t;
          vec4 o = lotAt(q, urbanAt(q));
          if (o.x - base > t * tanE) { shade = 1.0; break; }
          t *= 1.75;
        }
      }
      // City lights: lamps along streets, windows of the denser blocks.
      glow = streetMask * (era >= 9.0 ? 0.9 : era >= 7.0 ? 0.35 : 0.15) + (lot.x > 0.0 ? 0.35 * step(0.55, fract(lot.y * 13.7)) * dens : 0.0);
    }
    col = mix(far, near, nearAmt);
  } else {
    glow = 0.3 + 0.7 * dens;
  }
  glow *= (0.4 + 0.6 * wealth) * (era >= 9.0 ? 1.0 : 0.35) * cover;
  if (d == D_SLUM) glow *= 0.5;
  if (d == D_PARK) glow *= 0.1;
  return vec4(col, cover);
}

// ── roads and railways ──

// x: road coverage, y: road class (1..4), z: rail coverage, w: rail ties pattern
vec4 roadsAt(vec2 p, float px) {
  vec2 base = floor(p);
  float road = 0.0, cls = 0.0, rail = 0.0, ties = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = base + vec2(float(i), float(j));
      vec4 r = texelFetch(uRoads, wrapI(ivec2(c)), 0) * 255.0 + 0.5;
      int rb = int(r.r);
      int rr = int(r.b);
      if (rb == 0 && rr == 0) continue;
      vec2 a = c + 0.5;
      float rc = floor(r.g);
      float wr = rc >= 4.0 ? 0.026 : rc >= 3.0 ? 0.016 : rc >= 2.0 ? 0.012 : 0.008;
      // Minor roads fade out when seen from far away; highways stay as thin lines.
      float visR = rc >= 4.0 ? 1.0 : rc >= 3.0 ? smoothstep(0.6, 0.25, px) : rc >= 2.0 ? smoothstep(0.35, 0.12, px) : smoothstep(0.2, 0.08, px);
      float wR = max(wr, 0.55 * px);
      float rail2 = floor(r.a);
      float wl = rail2 >= 2.0 ? 0.014 : 0.01;
      float visL = rail2 >= 2.0 ? 1.0 : smoothstep(0.5, 0.18, px);
      float wL = max(wl, 0.5 * px);
      for (int k = 0; k < 8; k++) {
        bool hasR = (rb & (1 << k)) != 0;
        bool hasL = (rr & (1 << k)) != 0;
        if (!hasR && !hasL) continue;
        vec2 b = a + DIRS[k] * 0.5;
        float dist = sdSeg(p, a, b);
        if (hasR) {
          float cv = (1.0 - smoothstep(wR - 0.6 * px, wR + 0.6 * px, dist)) * visR;
          if (cv > road) { road = cv; cls = rc; }
        }
        if (hasL) {
          // Rails run beside the road on the same corridor.
          vec2 off = normalize(vec2(-DIRS[k].y, DIRS[k].x)) * (hasR ? wR + wL * 1.6 : 0.0);
          float dl = sdSeg(p, a + off, b + off);
          float cv = (1.0 - smoothstep(wL - 0.6 * px, wL + 0.6 * px, dl)) * visL;
          if (cv > rail) {
            rail = cv;
            vec2 ab = normalize(b - a);
            ties = step(0.5, fract(dot(p - a, ab) * 90.0));
          }
        }
      }
    }
  }
  return vec4(road, cls, rail, ties);
}

vec3 roadColor(float cls, float era) {
  if (cls >= 4.0) return srgb(58., 58., 62.);
  if (cls >= 3.0) return srgb(78., 78., 82.);
  if (cls >= 2.0) return srgb(168., 152., 124.);
  return srgb(150., 124., 92.);
}

// ── mines ──

// Open pit or oil field on a mined tile: x = coverage, rgb in return colour.
vec4 mineAt(vec2 p, float px) {
  vec4 m = texelFetch(uMinerals, wrapI(ivec2(floor(p))), 0) * 255.0 + 0.5;
  int dep = int(m.r);
  int flags = int(m.b);
  if (dep == 0 || (flags & 4) == 0) return vec4(0.0);
  vec2 c = floor(p) + 0.5 + (hash22(floor(p) + 17.0) - 0.5) * 0.3;
  float r = length(p - c);
  float R = 0.18 + 0.12 * (m.g / 255.0);
  vec3 tint = lin(uDepositColors[clamp(dep, 0, 17)] / 255.0);
  if (dep == 7 || dep == 8) {
    // Oil and gas: a cleared pad with wells.
    float pad = 1.0 - smoothstep(R - px, R + px, r);
    vec3 col = mix(srgb(150., 140., 120.), srgb(60., 54., 50.), step(0.8, fract(r * 18.0)));
    return vec4(col, pad * 0.9);
  }
  float pit = 1.0 - smoothstep(R - px, R + px, r);
  float terrace = 0.75 + 0.25 * step(0.5, fract(r * 40.0));
  vec3 rock = mix(srgb(150., 140., 128.), tint, 0.55) * terrace * mix(0.7, 1.0, r / R);
  // Water at the bottom of deep pits.
  rock = mix(rock, srgb(60., 110., 120.), (1.0 - smoothstep(0.0, R * 0.25, r)) * 0.8);
  return vec4(rock, pit);
}

vec4 provColor(vec2 p) {
  uint id = texelFetch(uOwner, wrapI(ivec2(floor(p))), 0).r;
  if (id == 0u) return vec4(0.0);
  return texelFetch(uProvPalette, ivec2(int(id & 255u), int(id >> 8u)), 0);
}
`;
