// Frame pipeline, all in linear HDR (tuned for high-end RTX 4090 / Apple Silicon GPUs):
//   1. the world (sky + 3D photogrammetry / terrain), writing view distance into alpha
//   2. clouds, raymarched at high resolution up to that distance
//   3. composite, then the aircraft and cockpit drawn on top with up to 8x MSAA
//   4. exposure, ACES filmic tone curve, FidelityFX Contrast-Adaptive Sharpening (CAS), display encoding
import * as THREE from '../vendor/three.module.js';
import { QUAD_VERT } from './clouds.js';

const COMPOSITE = /* glsl */`
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uCloud;
uniform vec2 uTexel;
uniform vec2 uCloudSize;
varying vec2 vUv;

vec4 safeTap4(vec4 v) {
  return vec4(
    v.r >= 0.0 && v.r < 65000.0 ? v.r : 0.0,
    v.g >= 0.0 && v.g < 65000.0 ? v.g : 0.0,
    v.b >= 0.0 && v.b < 65000.0 ? v.b : 0.0,
    v.a >= 0.0 && v.a <= 1.0 ? v.a : 1.0
  );
}

void main() {
  vec4 sceneCenter = texture2D(uScene, vUv);
  vec3 s = vec3(
    sceneCenter.r >= 0.0 && sceneCenter.r < 65000.0 ? sceneCenter.r : 0.0,
    sceneCenter.g >= 0.0 && sceneCenter.g < 65000.0 ? sceneCenter.g : 0.0,
    sceneCenter.b >= 0.0 && sceneCenter.b < 65000.0 ? sceneCenter.b : 0.0
  );
  float d0 = sceneCenter.a >= 0.0 && sceneCenter.a < 65000.0 ? sceneCenter.a : 9000.0;
  float deadzone = 0.14 * d0 + 0.02;
  float invThr = 1.0 / max(0.16 * d0, 0.08);

  // Exact-texel-center 3x3 quadratic B-spline joint bilateral upsampler:
  // C1-smooth across open sky (eliminating raymarch dither before CAS sharpening) while
  // rejecting cross-silhouette taps so Alpine mountain ridges stay 100 % halo-free.
  vec2 p = vUv * uCloudSize - 0.5;
  vec2 i0 = floor(p + 0.5);
  vec2 f = p - i0;
  vec3 wx = vec3(0.5 * (0.5 - f.x) * (0.5 - f.x), 0.75 - f.x * f.x, 0.5 * (0.5 + f.x) * (0.5 + f.x));
  vec3 wy = vec3(0.5 * (0.5 - f.y) * (0.5 - f.y), 0.75 - f.y * f.y, 0.5 * (0.5 + f.y) * (0.5 + f.y));

  vec4 acc = vec4(0.0);
  float wSum = 0.0;
  vec4 bestTap = vec4(0.0, 0.0, 0.0, 1.0);
  float bestErr = 1e20;

  for (int dy = -1; dy <= 1; dy++) {
    float sy = dy == -1 ? wy.x : (dy == 0 ? wy.y : wy.z);
    for (int dx = -1; dx <= 1; dx++) {
      float sx = dx == -1 ? wx.x : (dx == 0 ? wx.y : wx.z);
      vec2 uvTap = (i0 + vec2(float(dx), float(dy)) + 0.5) * uTexel;
      float rawD = texture2D(uScene, uvTap).a;
      float dtap = rawD >= 0.0 && rawD < 65000.0 ? rawD : d0;
      vec4 ctap = safeTap4(texture2D(uCloud, uvTap));
      float err = abs(dtap - d0);
      if (err < bestErr) { bestErr = err; bestTap = ctap; }
      float rel = max(0.0, err - deadzone) * invThr;
      float wd = exp(-rel * rel);
      float w = sx * sy * wd;
      acc += ctap * w;
      wSum += w;
    }
  }

  vec4 c = wSum > 1e-4 ? (acc / wSum) : bestTap;
  gl_FragColor = vec4(s * c.a + c.rgb, 1.0);
}`;

const FINAL = /* glsl */`
precision highp float;
uniform sampler2D uTex;
uniform float uExposure;
uniform float uFade;
uniform float uGrey;
uniform float uCloudFog;
uniform float uSunGlare;
uniform float uSharpness;
uniform vec2 uInvRes;
varying vec2 vUv;

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

vec3 toneSample(vec2 uv) {
  vec3 raw = texture2D(uTex, uv).rgb;
  vec3 c = vec3(
    raw.r >= 0.0 && raw.r < 65000.0 ? raw.r : 0.0,
    raw.g >= 0.0 && raw.g < 65000.0 ? raw.g : 0.0,
    raw.b >= 0.0 && raw.b < 65000.0 ? raw.b : 0.0
  ) * uExposure;
  return aces(c * 0.82);
}

void main() {
  vec3 e = toneSample(vUv);
  vec3 c = e;

  // AMD FidelityFX-style Contrast-Adaptive Sharpening (CAS): halo-free micro-contrast recovery
  if (uSharpness > 0.01) {
    vec3 b = toneSample(vUv + vec2(0.0, -uInvRes.y));
    vec3 d = toneSample(vUv + vec2(-uInvRes.x, 0.0));
    vec3 f = toneSample(vUv + vec2(uInvRes.x, 0.0));
    vec3 h = toneSample(vUv + vec2(0.0, uInvRes.y));
    vec3 mnRGB = min(min(min(d, e), min(f, b)), h);
    vec3 mxRGB = max(max(max(d, e), max(f, b)), h);
    vec3 amp = sqrt(clamp(min(mnRGB, 1.0 - mxRGB) / max(mxRGB, 1e-4), 0.0, 1.0));
    vec3 w = -amp * mix(0.0, 0.19, uSharpness);
    c = clamp((e + (b + d + f + h) * w) / (1.0 + 4.0 * w), 0.0, 1.0);
  }

  vec2 q = vUv - 0.5;
  c *= 1.0 - 0.24 * dot(q, q);
  // Subtle curved plexiglass sun glare & faint canopy micro-scratches when looking toward sun
  if (uSunGlare > 0.005) {
    float radial = exp(-dot(q, q) * 3.8);
    float scratch = pow(max(1e-6, sin((vUv.x * 46.0 + vUv.y * 19.0)) * sin((vUv.x * 13.0 - vUv.y * 37.0))), 8.0);
    c = clamp(c + vec3(1.0, 0.94, 0.84) * uSunGlare * (0.24 * radial + 0.10 * scratch), 0.0, 1.0);
  }
  // Progressive cumulus cloud-entry whiteout (IMC)
  if (uCloudFog > 0.005) {
    c = mix(c, vec3(0.84, 0.87, 0.91), clamp(uCloudFog, 0.0, 0.94));
  }
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uGrey);
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(c * uFade + (n - 0.5) / 255.0, 1.0);
}`;

export class Pipeline {
  constructor(renderer, clouds) {
    this.r = renderer;
    this.clouds = clouds;
    renderer.autoClear = false;
    const maxSamples = Math.min(4, (renderer.capabilities && renderer.capabilities.maxSamples) || 4);
    const hdr = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    // rtScene keeps samples: 0 so linear scene depth in alpha never blends sky (9000 km) with mountain silhouettes
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, { ...hdr, depthBuffer: true });
    this.rtCloud = new THREE.WebGLRenderTarget(4, 4, { ...hdr, depthBuffer: false });
    this.rtComp = new THREE.WebGLRenderTarget(4, 4, { ...hdr, depthBuffer: true, samples: maxSamples });
    this.msaaSamples = this.maxSamples = maxSamples;
    this._lockMsaaRenderbuffer();
    this.composite = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: COMPOSITE, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: {
        uScene: { value: this.rtScene.texture },
        uCloud: { value: this.rtCloud.texture },
        uTexel: { value: new THREE.Vector2() },
        uCloudSize: { value: new THREE.Vector2(4, 4) },
      },
    });
    this.final = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: FINAL, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: {
        uTex: { value: this.rtComp.texture },
        uExposure: { value: 1 },
        uFade: { value: 1 },
        uGrey: { value: 0 },
        uCloudFog: { value: 0 },
        uSunGlare: { value: 0 },
        uSharpness: { value: 0.68 },
        uInvRes: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      },
    });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quad = new THREE.Mesh(quadGeo, this.composite);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Drawn first inside the near MSAA pass (after shadowMap completes) so rtComp resolves once with zero mid-pass FBO switches
    this.backdrop = new THREE.Mesh(quadGeo, this.composite);
    this.backdrop.frustumCulled = false;
    this.backdrop.matrixAutoUpdate = false;
    this.backdrop.renderOrder = -10000;

    this.cloudScale = 0.72;
    this._w = 4;
    this._h = 4;
  }
  _lockMsaaRenderbuffer() {
    // Force persistent WebGL2 multisample renderbuffers instead of transient EXT_multisampled_render_to_texture,
    // which discards tile color attachments on mid-frame flushes (shadow maps, canvas gauge uploads) on Metal/TBDR GPUs.
    if (this.r.properties && this.msaaSamples > 0) {
      this.r.properties.get(this.rtComp).__useRenderToTexture = false;
    }
  }
  setSamples(n) {
    const samples = Math.min(n, this.maxSamples);
    if (samples === this.msaaSamples) return;
    this.msaaSamples = this.rtComp.samples = samples;
    this.rtComp.dispose();
    this._lockMsaaRenderbuffer();
  }
  setQuality({ cloudScale = 0.72, sharpness = 0.68 } = {}) {
    this.cloudScale = cloudScale;
    this.final.uniforms.uSharpness.value = sharpness;
    if (this._w > 4 && this._h > 4) this.setSize(this._w, this._h);
  }
  setSize(w, h) {
    this._w = w;
    this._h = h;
    this.rtScene.setSize(w, h);
    this.rtComp.setSize(w, h);
    this._lockMsaaRenderbuffer();
    this.final.uniforms.uInvRes.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    const cw = Math.max(2, Math.round(w * this.cloudScale)), ch = Math.max(2, Math.round(h * this.cloudScale));
    this.rtCloud.setSize(cw, ch);
    this.composite.uniforms.uTexel.value.set(1 / cw, 1 / ch);
    this.composite.uniforms.uCloudSize.value.set(cw, ch);
  }
  render(world, worldCam, near, nearCam, exposure, fade = 1, grey = 0, cloudFog = 0, sunGlare = 0) {
    const r = this.r;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(world, worldCam);

    this.clouds.uniforms.uScene.value = this.rtScene.texture;
    this.quad.material = this.clouds.material;
    r.setRenderTarget(this.rtCloud);
    r.render(this.quadScene, this.quadCam);

    r.setRenderTarget(this.rtComp);
    near.add(this.backdrop);
    try {
      r.autoClear = true;
      r.render(near, nearCam);
    } finally {
      r.autoClear = false;
      near.remove(this.backdrop);
    }

    this.final.uniforms.uExposure.value = Number.isFinite(exposure) && exposure > 0 ? exposure : 1;
    this.final.uniforms.uFade.value = Number.isFinite(fade) && fade > 0 ? fade : 1;
    this.final.uniforms.uGrey.value = Number.isFinite(grey) ? grey : 0;
    this.final.uniforms.uCloudFog.value = Number.isFinite(cloudFog) ? cloudFog : 0;
    this.final.uniforms.uSunGlare.value = Number.isFinite(sunGlare) ? sunGlare : 0;
    this.quad.material = this.final;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
