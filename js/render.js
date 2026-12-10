// Frame pipeline, all in linear HDR (tuned for high-end RTX 4090 / Apple Silicon GPUs):
//   1. the world (sky + 3D photogrammetry / terrain), writing view distance into alpha
//   2. clouds, raymarched at high resolution up to that distance
//   3. composite, then the aircraft and cockpit drawn on top with up to 8x MSAA
//   4. exposure, ACES filmic tone curve, FidelityFX Contrast-Adaptive Sharpening (CAS), display encoding
import * as THREE from '../vendor/three.module.js';
import { QUAD_VERT } from './clouds.js';

const COMPOSITE = /* glsl */`
precision highp float;
uniform sampler2D uScene; uniform sampler2D uCloud; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 s = texture2D(uScene, vUv).rgb;
  // 3x3 tent filter smooths the raymarch dither across cloud texels
  vec4 c = texture2D(uCloud, vUv) * 0.25;
  c += (texture2D(uCloud, vUv + vec2(uTexel.x, 0.0)) + texture2D(uCloud, vUv - vec2(uTexel.x, 0.0))
      + texture2D(uCloud, vUv + vec2(0.0, uTexel.y)) + texture2D(uCloud, vUv - vec2(0.0, uTexel.y))) * 0.125;
  c += (texture2D(uCloud, vUv + uTexel) + texture2D(uCloud, vUv - uTexel)
      + texture2D(uCloud, vUv + vec2(uTexel.x, -uTexel.y)) + texture2D(uCloud, vUv + vec2(-uTexel.x, uTexel.y))) * 0.0625;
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
  vec3 c = max(texture2D(uTex, uv).rgb, 0.0) * uExposure;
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
    float scratch = pow(max(0.0, sin((vUv.x * 46.0 + vUv.y * 19.0)) * sin((vUv.x * 13.0 - vUv.y * 37.0))), 8.0);
    c = clamp(c + vec3(1.0, 0.94, 0.84) * uSunGlare * (0.24 * radial + 0.10 * scratch), 0.0, 1.0);
  }
  // Progressive cumulus cloud-entry whiteout (IMC)
  if (uCloudFog > 0.005) {
    c = mix(c, vec3(0.84, 0.87, 0.91), clamp(uCloudFog, 0.0, 0.94));
  }
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uGrey);
  c = pow(c, vec3(1.0 / 2.2));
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
    this.msaaSamples = maxSamples;
    this.composite = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: COMPOSITE, depthTest: false, depthWrite: false,
      uniforms: { uScene: { value: this.rtScene.texture }, uCloud: { value: this.rtCloud.texture }, uTexel: { value: new THREE.Vector2() } },
    });
    this.final = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: FINAL, depthTest: false, depthWrite: false,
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
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.composite);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.cloudScale = 0.72;
    this._w = 4;
    this._h = 4;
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
    this.final.uniforms.uInvRes.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    const cw = Math.max(2, Math.round(w * this.cloudScale)), ch = Math.max(2, Math.round(h * this.cloudScale));
    this.rtCloud.setSize(cw, ch);
    this.composite.uniforms.uTexel.value.set(1.5 / cw, 1.5 / ch);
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

    this.quad.material = this.composite;
    r.setRenderTarget(this.rtComp);
    r.clear();
    r.render(this.quadScene, this.quadCam);
    r.clearDepth();
    r.render(near, nearCam);

    this.final.uniforms.uExposure.value = exposure;
    this.final.uniforms.uFade.value = fade;
    this.final.uniforms.uGrey.value = grey;
    this.final.uniforms.uCloudFog.value = cloudFog;
    this.final.uniforms.uSunGlare.value = sunGlare;
    this.quad.material = this.final;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
