// Volumetric clouds. Two marched layers (low convective cumulus / stratocumulus,
// mid altocumulus / lenticular wave) and a multi-filament high cirrus sheet,
// placed and filled from the weather. Coverage comes from a 16-bit equalised
// weather field, so "40 % cloud" in the forecast is 40 % of the sky — and the
// terrain reads the same map to draw the shadows underneath.
import * as THREE from '../vendor/three.module.js';
import { atmoUniforms, ATMO_GLSL } from './atmo.js';

const toHalf = THREE.DataUtils.toHalfFloat;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function makeNoiseSamplers3D(seed, worleyCells, perlinPeriods) {
  const rand = rng(seed);
  const tables = {};
  for (const C of worleyCells) {
    const t = new Float32Array(C * C * C * 3);
    for (let i = 0; i < t.length; i++) t[i] = rand();
    tables[C] = t;
  }
  const worley = (x, y, z, C) => {
    const t = tables[C];
    const px = x * C, py = y * C, pz = z * C;
    const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
    let best = 9;
    for (let dz = -1; dz <= 1; dz++) {
      const wz = (((iz + dz) % C) + C) % C;
      for (let dy = -1; dy <= 1; dy++) {
        const wy = (((iy + dy) % C) + C) % C;
        for (let dx = -1; dx <= 1; dx++) {
          const wx = (((ix + dx) % C) + C) % C;
          const k = (wz * C * C + wy * C + wx) * 3;
          const ex = ix + dx + t[k] - px;
          const ey = iy + dy + t[k + 1] - py;
          const ez = iz + dz + t[k + 2] - pz;
          const d = ex * ex + ey * ey + ez * ez;
          if (d < best) best = d;
        }
      }
    }
    return 1 - Math.min(1, Math.sqrt(best));
  };

  const grads = {};
  for (const P of perlinPeriods) {
    const g = new Float32Array(P * P * P * 3);
    for (let i = 0; i < P * P * P; i++) {
      const th = rand() * Math.PI * 2, u = rand() * 2 - 1, s = Math.sqrt(1 - u * u);
      g[i * 3] = s * Math.cos(th); g[i * 3 + 1] = s * Math.sin(th); g[i * 3 + 2] = u;
    }
    grads[P] = g;
  }
  const perlin = (x, y, z, P) => {
    const g = grads[P];
    const px = x * P, py = y * P, pz = z * P;
    const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
    const fx = px - ix, fy = py - iy, fz = pz - iz;
    const u = fade(fx), v = fade(fy), w = fade(fz);
    const x0 = ((ix % P) + P) % P, x1 = (x0 + 1) % P;
    const y0 = ((iy % P) + P) % P, y1 = (y0 + 1) % P;
    const z0 = ((iz % P) + P) % P, z1 = (z0 + 1) % P;
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const ox = c & 1, oy = (c >> 1) & 1, oz = (c >> 2) & 1;
      const gx = ox ? x1 : x0, gy = oy ? y1 : y0, gz = oz ? z1 : z0;
      const k = (gz * P * P + gy * P + gx) * 3;
      const d = g[k] * (fx - ox) + g[k + 1] * (fy - oy) + g[k + 2] * (fz - oz);
      sum += d * (ox ? u : 1 - u) * (oy ? v : 1 - v) * (oz ? w : 1 - w);
    }
    return sum;
  };
  return { worley, perlin };
}

// 16-bit tileable 3D base cloud noise (64^3):
// R = Perlin-Worley cloud bodies, G = broad Worley turrets, B = medium Worley lobes, A = 3D curl warp.
function buildNoise3D(S = 64) {
  const { worley, perlin } = makeNoiseSamplers3D(7, [4, 5, 8, 9, 10, 16, 18, 20, 32], [4, 6, 8, 12, 16, 24]);
  const data = new Uint16Array(S * S * S * 4);
  let i = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S, v = (y + 0.5) / S, w = (z + 0.5) / S;
    const pf = clamp01(0.5 + 0.92 * (perlin(u, v, w, 4) + 0.5 * perlin(u, v, w, 8) + 0.25 * perlin(u, v, w, 16)));
    const wf = worley(u, v, w, 4) * 0.625 + worley(u, v, w, 8) * 0.25 + worley(u, v, w, 16) * 0.125;
    const pw = clamp01((pf - (1 - wf) * 0.55) / (1 - (1 - wf) * 0.35));
    const gBroad = worley(u, v, w, 5) * 0.625 + worley(u, v, w, 10) * 0.25 + worley(u, v, w, 20) * 0.125;
    const bMed = worley(u, v, w, 9) * 0.60 + worley(u, v, w, 18) * 0.28 + worley(u, v, w, 32) * 0.12;
    const aWarp = clamp01(0.5 + 0.85 * (perlin(u, v, w, 6) + 0.5 * perlin(u, v, w, 12) + 0.25 * perlin(u, v, w, 24)));
    data[i++] = toHalf(pw);
    data[i++] = toHalf(gBroad);
    data[i++] = toHalf(bMed);
    data[i++] = toHalf(aWarp);
  }
  const tex = new THREE.Data3DTexture(data, S, S, S);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.HalfFloatType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

// 16-bit tileable 3D high-frequency cauliflower detail texture (32^3):
// R = crisp cauliflower florets, G = fine edge billows & wisps, B = micro-turbulence.
function buildDetail3D(S = 32) {
  const { worley, perlin } = makeNoiseSamplers3D(43, [3, 5, 6, 10, 12, 16], [4, 8, 16]);
  const data = new Uint16Array(S * S * S * 4);
  const halfOne = toHalf(1);
  let i = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S, v = (y + 0.5) / S, w = (z + 0.5) / S;
    const r = worley(u, v, w, 3) * 0.625 + worley(u, v, w, 6) * 0.25 + worley(u, v, w, 12) * 0.125;
    const g = worley(u, v, w, 5) * 0.625 + worley(u, v, w, 10) * 0.25 + worley(u, v, w, 16) * 0.125;
    const b = clamp01(0.5 + 0.9 * (perlin(u, v, w, 4) + 0.5 * perlin(u, v, w, 8) + 0.25 * perlin(u, v, w, 16)));
    data[i++] = toHalf(r);
    data[i++] = toHalf(g);
    data[i++] = toHalf(b);
    data[i++] = halfOne;
  }
  const tex = new THREE.Data3DTexture(data, S, S, S);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.HalfFloatType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function makePerlin2D(seed, periods) {
  const rand = rng(seed);
  const grads = {};
  for (const P of periods) {
    const g = new Float32Array(P * P * 2);
    for (let i = 0; i < P * P; i++) {
      const a = rand() * Math.PI * 2;
      g[i * 2] = Math.cos(a); g[i * 2 + 1] = Math.sin(a);
    }
    grads[P] = g;
  }
  return (x, y, P) => {
    const g = grads[P];
    const px = x * P, py = y * P;
    const ix = Math.floor(px), iy = Math.floor(py);
    const fx = px - ix, fy = py - iy;
    const u = fade(fx), v = fade(fy);
    const x0 = ((ix % P) + P) % P, x1 = (x0 + 1) % P;
    const y0 = ((iy % P) + P) % P, y1 = (y0 + 1) % P;
    const k00 = (y0 * P + x0) * 2, k10 = (y0 * P + x1) * 2;
    const k01 = (y1 * P + x0) * 2, k11 = (y1 * P + x1) * 2;
    const n00 = g[k00] * fx + g[k00 + 1] * fy;
    const n10 = g[k10] * (fx - 1) + g[k10 + 1] * fy;
    const n01 = g[k01] * fx + g[k01 + 1] * (fy - 1);
    const n11 = g[k11] * (fx - 1) + g[k11 + 1] * (fy - 1);
    return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
  };
}

function equalise(field) {
  const N = field.length;
  const order = new Uint32Array(N);
  for (let i = 0; i < N; i++) order[i] = i;
  order.sort((p, q) => field[p] - field[q]);
  const out = new Float32Array(N);
  const inv = 1 / Math.max(1, N - 1);
  for (let r = 0; r < N; r++) out[order[r]] = r * inv;
  return out;
}

// 16-bit tileable 2D weather field (512^2), zero 8-bit contour steps:
// R = equalised low-cloud macro coverage (64 km tile, shared with terrain shadows & CPU liquidAt)
// G = convective turret vigor / vertical anvil potential (0..1)
// B = equalised mid-level altocumulus / lenticular wave pattern
// A = sheared fibrous cirrus filaments & mares' tails
function buildWeatherMap(S = 512) {
  const pLow = makePerlin2D(91, [3, 6, 12, 24, 48, 96]);
  const pVigor = makePerlin2D(137, [5, 10, 20, 40, 80]);
  const pMid = makePerlin2D(183, [4, 8, 16, 32, 64]);
  const pCirrus = makePerlin2D(229, [3, 6, 12, 24, 48, 96]);

  const N = S * S;
  const rawLow = new Float32Array(N);
  const rawVigor = new Float32Array(N);
  const rawMid = new Float32Array(N);
  const rawCirrus = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = y * S + x;

      // Subtle mesoscale curl warp so cumulus clusters form natural streets & arcs
      const wx = pLow(u, v, 3) * 0.055 + pLow(u + 0.31, v + 0.17, 6) * 0.024;
      const wy = pLow(u + 0.63, v + 0.41, 3) * 0.055 + pLow(u + 0.12, v + 0.79, 6) * 0.024;
      const ul = u + wx, vl = v + wy;
      rawLow[idx] = pLow(ul, vl, 6) * 1.00
        + pLow(ul, vl, 12) * 0.56
        + pLow(ul, vl, 24) * 0.30
        + pLow(ul, vl, 48) * 0.15
        + pLow(ul, vl, 96) * 0.07;

      // Turret height vigor: crisp cellular cores for towering cumulus domes
      const vg = 0.5 + 0.85 * (
        pVigor(ul, vl, 10) * 0.60
        + pVigor(ul, vl, 20) * 0.32
        + Math.abs(pVigor(ul, vl, 40)) * 0.28
        + pVigor(ul, vl, 80) * 0.12
      );
      rawVigor[idx] = clamp01(vg);

      // Mid-level altocumulus / Foehn wave bands + mackerel-sky cellularity
      const wm = pMid(u, v, 4) * 0.04;
      const waveBand = Math.sin((u * 3.0 + v * 5.0 + wm * 2.4) * Math.PI * 2) * 0.22;
      const floc = 1 - Math.abs(pMid(u + wm, v - wm, 32)) * 1.5;
      rawMid[idx] = pMid(u + wm, v - wm, 8) * 0.90
        + pMid(u + wm, v - wm, 16) * 0.48
        + waveBand
        + floc * 0.24
        + pMid(u, v, 64) * 0.12;

      // High fibrous cirrus: soft non-equalised wind-combed hair filaments (no wood-grain contours)
      const bend = pCirrus(u, v, 3) * 0.035;
      const su = u + bend;
      const sv = v + pCirrus(u + 0.41, v + 0.19, 3) * 0.025;
      const fbm = 0.5 + 0.92 * (
        pCirrus(su, sv, 6) * 0.50
        + pCirrus(su, sv * 2.0, 12) * 0.30
        + pCirrus(su * 2.0, sv * 4.0, 24) * 0.16
        + pCirrus(su * 2.0, sv * 4.0, 48) * 0.09
      );
      rawCirrus[idx] = clamp01(fbm);
    }
  }

  const eqLow = equalise(rawLow);
  const eqMid = equalise(rawMid);

  const data = new Uint16Array(N * 4);
  for (let i = 0; i < N; i++) {
    const k = i * 4;
    data[k] = toHalf(eqLow[i]);
    data[k + 1] = toHalf(clamp01(rawVigor[i] * 0.76 + eqLow[i] * 0.24));
    data[k + 2] = toHalf(eqMid[i]);
    data[k + 3] = toHalf(rawCirrus[i]);
  }

  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return { tex, lowCpu: eqLow, midCpu: eqMid, size: S };
}

// Shared with the terrain, scenery & photogrammetry shaders (cloud shadows).
export const cloudUniforms = {
  uWeatherMap: { value: null },
  uLow: { value: new THREE.Vector4(1500, 2750, 0, 0.009) },   // base m, top m, coverage 0..1, density 1/m
  uMid: { value: new THREE.Vector4(4200, 4900, 0, 0.0042) },
  uCloudOffset: { value: new THREE.Vector2() },
  uThermalMap: { value: null },                               // R: cumulus over a thermal, G: thin the random field
  uThermalRect: { value: new THREE.Vector3(0, 0, 1) },        // centre x, z and width, m
};

const TH_SIZE = 128, TH_WIDTH = 25600, TH_THIN = 0.15;
const lowEdge = (cover) => 0.115 + (0.075 - 0.115) * cover;

export const CLOUD_COVER_GLSL = /* glsl */`
uniform sampler2D uWeatherMap;
uniform vec4 uLow;
uniform vec4 uMid;
uniform vec2 uCloudOffset;
uniform sampler2D uThermalMap;
uniform vec3 uThermalRect;
float weatherNoise(vec2 xz) { return texture2D(uWeatherMap, (xz + uCloudOffset) / 64000.0).r; }
// Low cloud marks the lift: thermals raise the coverage field, the random field thins out to make room
float thermalCumulus(float n, vec2 xz, float cov) {
  vec2 uv = (xz - uThermalRect.xy) / uThermalRect.z + 0.5;
  if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return n;
  vec2 th = texture2D(uThermalMap, uv).rg;
  float lo = 1.0 - cov - mix(0.115, 0.075, cov);
  return max(n - ${TH_THIN.toFixed(3)} * th.g, lo + th.r * (1.0 - lo));
}
float cloudCover(vec2 xz, float cov) {
  float n = weatherNoise(xz);
  return step(0.002, cov) * smoothstep(1.0 - cov - 0.08, 1.0 - cov + 0.08, n);
}
float lowCloudCover(vec2 xz) {
  float n = thermalCumulus(weatherNoise(xz), xz, uLow.z);
  return step(0.002, uLow.z) * smoothstep(1.0 - uLow.z - 0.08, 1.0 - uLow.z + 0.08, n);
}
`;

const CLOUD_FRAG = /* glsl */`
precision highp float;
precision highp sampler3D;
uniform sampler2D uScene;
uniform sampler3D uNoise;
uniform sampler3D uDetail;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform vec2 uTanHalf;
uniform vec2 uCamXZ;
uniform float uTime;
uniform float uHigh;
uniform float uRain;
varying vec2 vUv;
${ATMO_GLSL}
${CLOUD_COVER_GLSL}
const float CURV = 0.5 / 6371008.8;

float remap(float v, float lo, float hi) {
  return clamp((v - lo) / max(hi - lo, 1e-4), 0.0, 1.0);
}

float stratoFactor(float cov, float mid) {
  return max(mid * 0.5, smoothstep(0.75, 0.95, cov));
}

float layerDensity(vec3 p, vec4 L, float mid, float lod) {
  float h = (p.y - L.x) / (L.y - L.x);
  if (h <= 0.0 || h >= 1.0) return 0.0;

  vec2 shear = vec2(190.0, -105.0) * (h * h) * (1.0 - 0.55 * mid);
  vec2 wxz = mix(p.xz + shear, p.xz * 0.37 + 9000.0, mid);
  vec4 wm = texture2D(uWeatherMap, (wxz + uCloudOffset) / 64000.0);

  float n = mid < 0.5 ? thermalCumulus(wm.r, p.xz, L.z) : mix(wm.r, wm.b, 0.62);
  float thr = 1.0 - L.z;
  float edgeW = mix(0.115, 0.075, L.z);
  float cov = smoothstep(thr - edgeW, thr + edgeW, n);
  if (cov <= 0.0005) return 0.0;

  float core = clamp((n - (thr - edgeW)) / max(1.0 - (thr - edgeW), 0.10), 0.0, 1.0);
  float vigor = wm.g;
  float strato = stratoFactor(L.z, mid);

  float prof;
  if (mid < 0.5) {
    // Crisp flat LCL base on soaring cumulus; undulating stratocumulus base under overcast
    float baseSoft = mix(mix(0.13, 0.035, core), 0.14, strato);
    float tall = mix(
      clamp(mix(0.22, 1.0, pow(core, 0.55) * (0.38 + 0.68 * vigor)), 0.20, 1.0),
      mix(0.46, 0.98, 0.62 * vigor + 0.38 * core),
      strato
    );
    float bot = smoothstep(0.0, baseSoft, h);
    float top = 1.0 - smoothstep(tall * 0.48, tall, h);
    float crown = 1.0 + 0.18 * (1.0 - strato) * sin(clamp(h / max(tall, 0.1), 0.0, 1.0) * 3.14159265);
    prof = clamp(bot * top * crown, 0.0, 1.0);
  } else {
    prof = smoothstep(0.0, 0.24, h) * (1.0 - smoothstep(0.44, 0.98, h));
  }

  float env = cov * prof;
  if (env <= 0.0005) return 0.0;

  vec3 pw = vec3(p.x + uCloudOffset.x + shear.x, p.y, p.z + uCloudOffset.y + shear.y);

  // Conservative single-fetch macro bound (always encloses warped billows so empty-space skip never clips cloud rims)
  float macroScale = mix(0.95, 0.44, strato);
  if (lod <= 0.01) {
    vec4 sn0 = texture(uNoise, pw / mix(1750.0, 3600.0, mid));
    float s0 = sn0.r * 0.52 + sn0.g * 0.32 + sn0.b * 0.16;
    float d0 = remap(s0, max(0.0, (1.0 - env) * macroScale - 0.16), 1.0);
    return d0 * L.w;
  }

  // Sculpted 3D convective turrets (~350-650 m lobes) with gentle curl displacement
  vec4 sn = texture(uNoise, pw / mix(2150.0, 4400.0, mid));
  vec3 warp = (vec3(sn.a, sn.g, sn.b) - 0.5) * mix(220.0, 300.0, mid);
  vec4 snW = lod > 0.25 ? texture(uNoise, (pw + warp) / mix(1750.0, 3600.0, mid)) : sn;
  float baseShape = snW.r * 0.52 + snW.g * 0.32 + snW.b * 0.16;

  // Proud Worley turrets on cumulus; cohesive rolling stratocumulus deck under high overcast
  float d = remap(baseShape, (1.0 - env) * macroScale, 1.0);
  if (d <= 0.0005) return 0.0;

  // Multi-scale cauliflower billows (~240 m) + crisp florets & silver-lined wisps (~55-130 m)
  float medW = texture(uNoise, (pw + warp * 0.45) / mix(860.0, 1650.0, mid) + vec3(0.0, -uTime * 0.0007, 0.0)).b;
  float wf = medW;
  if (lod > 0.25) {
    vec4 det = texture(uDetail, (pw + warp * 0.22) / mix(360.0, 680.0, mid) + vec3(0.0, -uTime * 0.0020, 0.0));
    float fineW = det.r * 0.58 + det.g * 0.42;
    wf = mix(medW, medW * 0.44 + fineW * 0.56, clamp((lod - 0.25) / 0.75, 0.0, 1.0));
  }

  // Wispy condensation tendrils at cloudbase (h < 0.16), crisp round cauliflower domes aloft
  float cauli = mix(wf * 0.55 + (1.0 - wf) * 0.45, 1.0 - wf, smoothstep(0.03, 0.22, h));
  float erodeStr = mix(mix(0.66, 0.38, strato), 0.46, mid);
  float erodeAmt = erodeStr * pow(clamp(1.0 - d * 0.74, 0.0, 1.0), 0.92) * mix(0.55, 1.0, lod);
  d = remap(d, cauli * erodeAmt, 1.0);

  d = pow(d, mix(0.80, 0.92, mid));
  return d * L.w;
}

// Altitude range A0..A1 along a ray over a curved Earth: alt(t) = h + dy t + CURV (1-dy^2) t^2.
vec2 altRoots(float h, float dy, float A) {
  float a = CURV * (1.0 - dy * dy), b = dy, c = h - A;
  if (a < 1e-12) { float t = -c / (abs(b) < 1e-6 ? 1e-6 : b); return vec2(t, t); }
  float disc = b * b - 4.0 * a * c;
  if (disc < 0.0) return vec2(1e20, -1e20);
  float q = -0.5 * (b + (b >= 0.0 ? 1.0 : -1.0) * sqrt(disc));
  float t1 = q / a, t2 = abs(q) > 1e-9 ? c / q : t1;
  return vec2(min(t1, t2), max(t1, t2));
}

vec2 layerSpan(float h, float dy, float A0, float A1) {
  vec2 top = altRoots(h, dy, A1);
  if (top.x > top.y) return vec2(0.0, -1.0);
  if (abs(dy) > 0.9999) {
    float ta = (A0 - h) / dy, tb = (A1 - h) / dy;
    return vec2(max(min(ta, tb), 0.0), max(ta, tb));
  }
  vec2 bot = altRoots(h, dy, A0);
  bool hasBot = bot.x <= bot.y;
  float s = max(top.x, 0.0), e = hasBot ? bot.x : top.y;
  if (e <= 0.0) { if (!hasBot) return vec2(0.0, -1.0); s = max(bot.y, 0.0); e = top.y; }
  return vec2(s, e);
}

// Normalised Henyey-Greenstein phase function (integrates to 1 over 4pi sr; isotropic = 1.0 here)
float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5);
}

void marchLayer(vec4 L, float mid, int steps, vec3 rd, float sceneDist, float tMax, float jitter, vec3 skyZen, vec3 skyHor, inout vec3 col, inout float T) {
  if (L.z <= 0.002 || T < 0.015) return;
  vec2 span = layerSpan(uCamAlt, rd.y, L.x, L.y);
  float tA = span.x, tB = min(span.y, tMax);
  if (tB <= tA || tA > 125000.0) return;

  // Phase-locked polynomial march schedule t(s) = tA + ds0*s + 0.5*dsGrow*s^2 for s = m + jitter:
  // Coarse empty-space skip advances m += 2.0 and backs up m -= 1.0 on hit, landing on the EXACT
  // same sample lattice T(m + jitter) as unskipped marching — zero phase jump across cloud rims!
  float tEnd = min(tB, tA + mix(32000.0, 20000.0, mid));
  float ds0 = mix(22.0, 28.0, mid);
  float dsGrow = mix(1.45, 1.35, mid);

  float curv = CURV * (1.0 - rd.y * rd.y);
  float c = dot(rd, uLightDir);

  // Dual-lobe droplet phase: dazzling silver-lining forward peak + bright backscatter on sunlit cumulus faces
  float p0 = mix(hg(c, -0.34), hg(c, 0.80), 0.68);
  float p1 = mix(hg(c, -0.18), hg(c, 0.42), 0.62);
  float p2 = 0.75 + 0.25 * c;

  // Cool sky-blue shadow tint + subtle ground bounce & golden-hour under-glow
  vec3 ambTop = max(uAmbient * vec3(0.88, 0.97, 1.12) * 1.25, skyZen * 1.18);
  vec3 ambBot = (uAmbient * vec3(0.68, 0.78, 0.95) * 0.48 + skyHor * 0.11)
    + uSunLight * max(uSunDir.y, 0.0) * (0.045 * (1.0 - 0.65 * L.z)) * vec3(0.95, 0.94, 0.90);
  float lowSun = (1.0 - smoothstep(0.0, 0.22, abs(uSunDir.y))) * smoothstep(-0.06, 0.04, uSunDir.y);

  float m = 0.0;
  bool inCloud = false;
  int zeroCount = 0;
  vec3 lc = vec3(0.0);
  float lT = 1.0, tm = 0.0;

  for (int i = 0; i < 104; i++) {
    if (i >= steps || lT < 0.020) break;
    float s = m + jitter;
    float t = tA + ds0 * s + 0.5 * dsGrow * s * s;
    if (t >= tEnd) break;
    float ds = ds0 + dsGrow * s;
    vec3 p = vec3(uCamXZ.x + rd.x * t, uCamAlt + rd.y * t + curv * t * t, uCamXZ.y + rd.z * t);

    if (!inCloud) {
      float dMacro = layerDensity(p, L, mid, 0.0);
      if (dMacro > 0.0) {
        inCloud = true;
        zeroCount = 0;
        m = max(0.0, m - 1.0);
        continue;
      }
      m += 2.0;
      continue;
    }

    // Nyquist-aware detail LOD + soft mist feather where clouds touch Alpine terrain slopes
    float lod = (1.0 - smoothstep(18000.0, 66000.0, t)) * (1.0 - 0.80 * smoothstep(32.0, 78.0, ds));
    float d = layerDensity(p, L, mid, lod);
    if (sceneDist < 500000.0) d *= smoothstep(0.0, 140.0, sceneDist - t);
    if (d > 0.00004) {
      zeroCount = 0;
      float tau = 0.0;
      float ls = max(28.0, (L.y - L.x) * 0.052);
      vec3 lp = p;
      for (int j = 0; j < 4; j++) {
        lp += uLightDir * ls;
        float sLod = j == 0 ? 0.45 * lod : 0.0;
        tau += layerDensity(lp, L, mid, sLod) * ls;
        ls *= 2.25;
      }

      float ms0 = exp(-tau) * p0;
      float ms1 = 0.44 * exp(-0.38 * tau) * p1;
      float ms2 = 0.16 * exp(-0.15 * tau) * p2;
      float sunScatter = ms0 + ms1 + ms2;

      float h = clamp((p.y - L.x) / (L.y - L.x), 0.0, 1.0);
      float powder = mix(1.0, 0.62 + 0.38 * (1.0 - exp(-d * ds * 3.4)), clamp(0.60 - 0.45 * c, 0.0, 1.0));
      float heightVis = mix(0.28, 1.0, smoothstep(0.02, 0.78, h));

      vec3 direct = uSunLight * (sunScatter * powder * 1.48);
      direct += uSunLight * lowSun * (1.0 - smoothstep(0.0, 0.45, h)) * exp(-0.25 * tau) * 0.65;
      vec3 ambient = mix(ambBot, ambTop, smoothstep(0.05, 0.88, h)) * (0.54 + 0.46 * heightVis);

      vec3 S = direct + ambient;
      S *= mix(vec3(1.0), vec3(0.42, 0.47, 0.56), uRain * (1.0 - 0.75 * h));

      float effDs = min(ds, tEnd - t);
      float a = 1.0 - exp(-d * effDs);
      lc += lT * a * S;
      tm += lT * a * t;
      lT *= 1.0 - a;
    } else {
      zeroCount++;
      if (zeroCount >= 2) {
        inCloud = false;
        // Align back to even m so coarse m += 2 stays strictly on the even lattice
        m = floor(m * 0.5 + 1.0) * 2.0;
        continue;
      }
    }
    m += 1.0;
  }

  float alpha = 1.0 - lT;
  if (alpha > 0.001) {
    float td = tm / alpha;
    float pAlt = max(0.0, uCamAlt + rd.y * td + curv * td * td);
    vec3 hazed = applyHaze(lc / alpha, rd, td, pAlt);
    float fade = 1.0 - smoothstep(75000.0, 125000.0, td);
    col += T * hazed * alpha * fade;
    T *= 1.0 - alpha * fade;
  }
}

void renderCirrus(vec3 rd, float sceneDist, vec3 skyZen, inout vec3 col, inout float T) {
  if (uHigh <= 0.01 || T <= 0.02) return;
  float c = dot(rd, uLightDir);
  float icePhase = 0.60 + 0.34 * hg(c, 0.74) + 0.08 * hg(c, -0.25);
  vec3 S0 = uSunLight * icePhase * 1.15 + max(uAmbient * 1.45, skyZen * 1.35);

  // Two high ice-crystal sub-layers with long wind-combed fall-streaks (cirrus fibratus)
  for (int k = 0; k < 2; k++) {
    float altC = k == 0 ? 9400.0 : 10050.0;
    if (uCamAlt >= altC - 120.0) continue;
    vec2 r = altRoots(uCamAlt, rd.y, altC);
    float t = r.y;
    if (r.x > r.y || t <= 0.0 || t >= sceneDist || t >= 220000.0) continue;

    vec2 xz = uCamXZ + rd.xz * t + uCloudOffset * (1.7 + 0.3 * float(k));
    // Soft wind-combed ice-crystal fall-streaks stretched 11:1 along the upper jet stream
    vec2 jet = vec2(xz.x * 0.86 + xz.y * 0.51, -xz.x * 0.51 + xz.y * 0.86);
    float macro = texture2D(uWeatherMap, (jet + float(k) * 23000.0) / 175000.0).r;
    float drift = (macro - 0.5) * 4200.0;
    float fib1 = texture2D(uWeatherMap, vec2(jet.x, jet.y + drift) / vec2(165000.0, 16000.0)).a;
    float fib2 = texture2D(uWeatherMap, vec2(jet.x + 27000.0, jet.y + drift * 0.6) / vec2(92000.0, 9500.0)).a;

    float patchMask = smoothstep(1.0 - uHigh * 0.88 - 0.06, 1.0 - uHigh * 0.88 + 0.36, macro);
    float wisp = pow(clamp((fib1 * 0.62 + fib2 * 0.38 - 0.30) / 0.65, 0.0, 1.0), 1.85);
    float a = patchMask * wisp * (k == 0 ? 0.38 : 0.25);
    a *= 1.0 - smoothstep(90000.0, 210000.0, t);
    if (a > 0.002) {
      vec3 hazed = applyHaze(S0, rd, t, altC);
      col += T * hazed * a;
      T *= 1.0 - a;
    }
  }
}

void main() {
  vec3 rd = normalize(uCamFwd + (vUv.x * 2.0 - 1.0) * uTanHalf.x * uCamRight + (vUv.y * 2.0 - 1.0) * uTanHalf.y * uCamUp);
  float sceneDist = texture2D(uScene, vUv).a * 1000.0;
  float tMax = min(sceneDist, 130000.0);

  // Subtle sub-step ray offset (smoothed cleanly by the depth-guided 3x3 B-spline composite filter)
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  vec3 skyZen = skyRadiance(vec3(0.0, 0.92, 0.39));
  vec3 skyHor = skyRadiance(normalize(vec3(rd.x, 0.04, rd.z)));

  vec3 col = vec3(0.0);
  float T = 1.0;
  bool lowFirst = uCamAlt < 0.5 * (uLow.y + uMid.x);
  if (lowFirst) {
    marchLayer(uLow, 0.0, 96, rd, sceneDist, tMax, jitter, skyZen, skyHor, col, T);
    marchLayer(uMid, 1.0, 48, rd, sceneDist, tMax, jitter, skyZen, skyHor, col, T);
  } else {
    marchLayer(uMid, 1.0, 52, rd, sceneDist, tMax, jitter, skyZen, skyHor, col, T);
    marchLayer(uLow, 0.0, 90, rd, sceneDist, tMax, jitter, skyZen, skyHor, col, T);
  }
  renderCirrus(rd, sceneDist, skyZen, col, T);
  gl_FragColor = vec4(col, T);
}`;

export const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Clouds {
  constructor() {
    const wm = buildWeatherMap();
    this._weatherLow = wm.lowCpu;
    this._weatherMid = wm.midCpu;
    this._weatherSize = wm.size;
    this._thermal = new Uint8Array(TH_SIZE * TH_SIZE * 2);
    const tt = new THREE.DataTexture(this._thermal, TH_SIZE, TH_SIZE, THREE.RGFormat, THREE.UnsignedByteType);
    tt.minFilter = tt.magFilter = THREE.LinearFilter;
    tt.unpackAlignment = 1;
    tt.needsUpdate = true;
    cloudUniforms.uThermalMap.value = tt;
    cloudUniforms.uWeatherMap.value = wm.tex;
    this.uniforms = {
      uScene: { value: null },
      uNoise: { value: buildNoise3D() },
      uDetail: { value: buildDetail3D() },
      uCamRight: { value: new THREE.Vector3() },
      uCamUp: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3() },
      uTanHalf: { value: new THREE.Vector2() },
      uCamXZ: { value: new THREE.Vector2() },
      uTime: { value: 0 },
      uHigh: { value: 0 },
      uRain: { value: 0 },
      ...atmoUniforms,
      ...cloudUniforms,
    };
    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: CLOUD_FRAG,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.offset = cloudUniforms.uCloudOffset.value;
  }

  // w: weather state
  setWeather(w) {
    const c = w.clouds;
    cloudUniforms.uLow.value.set(c.low.base, c.low.top, c.low.cover, c.low.density);
    cloudUniforms.uMid.value.set(c.mid.base, c.mid.top, c.mid.cover, 0.0042);
    this.uniforms.uHigh.value = c.high;
    this.uniforms.uRain.value = Math.min(1, w.precip / 4);
  }

  // Stamp a cumulus on top of every active thermal around (e, n). Blue days have no cloud
  // to give, and a closed deck hides its thermals, so both leave the field alone.
  setThermals(list, e, n) {
    const L = cloudUniforms.uLow.value, px = TH_WIDTH / TH_SIZE, half = TH_WIDTH / 2;
    const cx = Math.round(e / px) * px, cz = Math.round(-n / px) * px;
    const buf = this._thermal;
    buf.fill(0);
    cloudUniforms.uThermalRect.value.set(cx, cz, TH_WIDTH);
    if (list.length && L.z > 0.08 && L.z < 0.68) {
      for (let j = 0; j < TH_SIZE; j++) {
        for (let i = 0; i < TH_SIZE; i++) {
          const rim = Math.min(i, j, TH_SIZE - 1 - i, TH_SIZE - 1 - j) / 16;
          buf[(j * TH_SIZE + i) * 2 + 1] = 255 * Math.min(1, rim);
        }
      }
      for (const th of list) {
        const x = (th.topE - cx + half) / px - 0.5, z = (-th.topN - cz + half) / px - 0.5;
        const R = th.radius * 4.2 / px;
        const peak = Math.min(1, 0.3 + th.wCore * 0.16) * Math.min(1, th.wCore / 0.8);
        for (let j = Math.max(1, Math.ceil(z - R)); j <= Math.min(TH_SIZE - 2, z + R); j++) {
          for (let i = Math.max(1, Math.ceil(x - R)); i <= Math.min(TH_SIZE - 2, x + R); i++) {
            const q = 1 - ((i - x) ** 2 + (j - z) ** 2) / (R * R);
            if (q <= 0) continue;
            const k = (j * TH_SIZE + i) * 2;
            buf[k] = Math.max(buf[k], 255 * peak * q * Math.sqrt(q));
          }
        }
      }
    }
    cloudUniforms.uThermalMap.value.needsUpdate = true;
  }

  // CPU twin of thermalCumulus() in the shader
  _thermalCumulus(v, x, z, cover) {
    const r = cloudUniforms.uThermalRect.value;
    const fx = ((x - r.x) / r.z + 0.5) * TH_SIZE - 0.5, fz = ((z - r.y) / r.z + 0.5) * TH_SIZE - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= TH_SIZE - 1 || j >= TH_SIZE - 1) return v;
    const tx = fx - i, tz = fz - j, b = this._thermal, k = (j * TH_SIZE + i) * 2, row = TH_SIZE * 2;
    const at = (c) => ((b[k + c] * (1 - tx) + b[k + 2 + c] * tx) * (1 - tz)
      + (b[k + row + c] * (1 - tx) + b[k + row + 2 + c] * tx) * tz) / 255;
    const lo = 1 - cover - lowEdge(cover);
    return Math.max(v - TH_THIN * at(1), lo + at(0) * (1 - lo));
  }

  // How much cloud water there is at a point, 0..1, read from the same 16-bit
  // coverage field the shader draws: if you can see yourself inside the cloud,
  // this says so. Icing, cloud-entry whiteout and in-cloud turbulence use it.
  liquidAt(e, n, alt) {
    const S = this._weatherSize;
    const sample = (arr, x, z) => {
      let u = ((x + this.offset.x) / 64000) % 1, v = ((z + this.offset.y) / 64000) % 1;
      if (u < 0) u += 1;
      if (v < 0) v += 1;
      const fx = u * S - 0.5, fy = v * S - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const at = (i, j) => arr[((((j % S) + S) % S) * S + (((i % S) + S) % S))];
      return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty)
        + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
    };
    const layer = (L, x, z, isMid) => {
      if (L.z <= 0.002 || alt <= L.x || alt >= L.y) return 0;
      const thr = 1 - L.z;
      const rVal = sample(this._weatherLow, x, z);
      const nz = isMid ? rVal * 0.42 + sample(this._weatherMid, x, z) * 0.58 : this._thermalCumulus(rVal, x, z, L.z);
      const c = Math.min(1, Math.max(0, (nz - (thr - 0.08)) / 0.16));
      const h = (alt - L.x) / (L.y - L.x);
      return c * Math.min(1, h / 0.1) * Math.min(1, (1 - h) / 0.18);
    };
    const x = e, z = -n;
    return Math.max(
      layer(cloudUniforms.uLow.value, x, z, false),
      0.7 * layer(cloudUniforms.uMid.value, x * 0.37 + 9000, z * 0.37 + 9000, true),
    );
  }

  update(dt, windE, windN, camera, e, n) {
    // the deck drifts with the wind at its own level
    this.offset.x -= windE * dt;
    this.offset.y += windN * dt;
    const u = this.uniforms;
    u.uTime.value += dt;
    camera.matrixWorld.extractBasis(u.uCamRight.value, u.uCamUp.value, u.uCamFwd.value);
    u.uCamFwd.value.negate();
    const th = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    u.uTanHalf.value.set(th * camera.aspect, th);
    u.uCamXZ.value.set(e, -n);
  }
}
