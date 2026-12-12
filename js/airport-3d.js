// Instant Pre-Baked 3D Home Valleys + Procedural 3D Airport Architecture:
//   1. Loads pre-baked static 3D valley `.glb` packs (e.g. `assets/sion_valley.glb` for LSGS)
//      on Frame 1 with zero network tile wait, handing off cleanly once fine tiles stream in.
//   2. Generates realistic 3D Airport Infrastructure at EVERY runway worldwide:
//      - Barrel-vaulted & corrugated gable 3D Aircraft Hangars + concrete apron
//      - 3D Airfield Control Tower with tinted observation cab & rotating green/white beacon
//      - Sailplane trailer line along the staging strip
//      - Optical 4-box PAPI (3.0° Precision Approach Path Indicator: real White/Red glidepath angles)
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader, DRACOLoader } from '../vendor/tiles-3d.module.js';
import { atmoUniforms, ATMO_GLSL } from './atmo.js';
import { cloudUniforms, CLOUD_COVER_GLSL } from './clouds.js';

const D2R = Math.PI / 180;

const PREBAKED_VALLEYS = {
  LSGS: 'assets/sion_valley.glb',
};

const WORLD_OBJ_VERT = /* glsl */`
varying vec3 vRel;
varying vec3 vN;
varying vec3 vColor;
varying float vAlt;
uniform float uOriginElev;
#ifdef USE_COLOR
#endif
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vRel = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vAlt = uOriginElev + position.y;
  #ifdef USE_COLOR
    vColor = color.rgb;
  #else
    vColor = vec3(1.0);
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WORLD_OBJ_FRAG = /* glsl */`
precision highp float;
uniform vec3 uTint;
uniform vec2 uCamXZ;
varying vec3 vRel;
varying vec3 vN;
varying vec3 vColor;
varying float vAlt;
${ATMO_GLSL}
${CLOUD_COVER_GLSL}
void main() {
  float dist = length(vRel);
  vec3 dir = vRel / max(dist, 1e-3);
  vec3 n = normalize(vN);
  float ndl = max(dot(n, uLightDir), 0.0);
  float skyVis = mix(0.60, 1.0, clamp(0.5 + 0.5 * n.y, 0.0, 1.0));
  vec2 xz = vRel.xz + uCamXZ;
  float up = max(uLightDir.y, 0.06);
  vec2 sp = xz + uLightDir.xz * ((uLow.x + uLow.y) * 0.5 - vAlt) / up;
  float shade = 1.0 - 0.76 * cloudCover(sp, uLow.z) * step(vAlt, uLow.x);
  shade *= 1.0 - 0.52 * cloudCover(sp * 0.37 + 9000.0, uMid.z);
  vec3 albedo = vColor * uTint;
  vec3 col = albedo * (uSunLight * ndl * shade * 1.12 + uAmbient * skyVis);
  col = applyHaze(col, dir, dist, vAlt);
  gl_FragColor = vec4(col, dist * 0.001);
}`;

let sharedLoader = null;
function getValleyLoader() {
  if (sharedLoader) return sharedLoader;
  sharedLoader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath(new URL('../vendor/draco/', import.meta.url).href);
  draco.setDecoderConfig({ type: 'wasm' });
  sharedLoader.setDRACOLoader(draco);
  return sharedLoader;
}

function makeWorldMat(hexColor, useVertexColors = false) {
  return new THREE.ShaderMaterial({
    vertexShader: WORLD_OBJ_VERT,
    fragmentShader: WORLD_OBJ_FRAG,
    vertexColors: useVertexColors,
    uniforms: {
      uTint: { value: new THREE.Color(hexColor) },
      uCamXZ: { value: new THREE.Vector2() },
      uOriginElev: { value: 0 },
      ...atmoUniforms,
      ...cloudUniforms,
    },
    side: THREE.FrontSide,
    blending: THREE.NoBlending,
  });
}

export class WorldEnhancer3D {
  constructor(world) {
    this.world = world;
    this.headless = !world || typeof document === 'undefined';

    this.valleyGroup = new THREE.Group();
    this.airfieldGroup = new THREE.Group();
    this.papiGroup = new THREE.Group();
    if (!this.headless) {
      world.add(this.valleyGroup, this.airfieldGroup, this.papiGroup);
    }

    this.camXZ = new THREE.Vector2();
    this.valleyMats = [];
    this.airfieldMats = [];
    this.currentAptId = '';
    this.airfieldAnchor = null; // { e, n, h, hdg }
    this.papiBoxes = [];        // [{ e, n, h, hdg, threshDeg, sprite }]
    this.beaconLight = null;
    this._t = 0;
  }

  _clearGroup(grp) {
    while (grp.children.length) {
      const ch = grp.children.pop();
      ch.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }
  }

  setAirport(airport, runways, terrain) {
    if (this.headless) return;
    this._clearGroup(this.valleyGroup);
    this._clearGroup(this.airfieldGroup);
    this._clearGroup(this.papiGroup);
    this.valleyMats.length = 0;
    this.airfieldMats.length = 0;
    this.papiBoxes.length = 0;
    this.beaconLight = null;
    this.airfieldAnchor = null;

    if (!airport) return;
    const id = String(airport.id || '').toUpperCase();
    this.currentAptId = id;

    // 1. Load Instant Pre-Baked 3D Valley GLB if available for this airfield (e.g. Sion LSGS)
    const valleyUrl = PREBAKED_VALLEYS[id];
    if (valleyUrl) {
      getValleyLoader().load(valleyUrl, (gltf) => {
        if (this.currentAptId !== id) return;
        const root = gltf.scene;
        root.traverse((obj) => {
          if (!obj.isMesh) return;
          const hasCol = !!(obj.geometry && obj.geometry.attributes && obj.geometry.attributes.color);
          const mat = makeWorldMat(hasCol ? 0xffffff : 0x857c70, hasCol);
          mat.uniforms.uCamXZ.value = this.camXZ;
          mat.uniforms.uOriginElev.value = 0; // baked vertices already store true MSL Y
          obj.material = mat;
          obj.frustumCulled = false;
          this.valleyMats.push(mat);
        });
        this.valleyGroup.add(root);
      }, undefined, () => {});
    }

    // 2. Build Procedural 3D Airport Hangars, Control Tower, Trailers & Optical PAPI beside primary paved runway
    if (!runways || !runways.length || airport.freeFlight) return;
    const rwy = runways[0];
    const dx = rwy.e1 - rwy.e0, dy = rwy.n1 - rwy.n0;
    const L = Math.hypot(dx, dy) || 1;
    if (L < 380) return;
    const ux = dx / L, uy = dy / L;
    const hdg = Math.atan2(ux, uy);
    const rx = uy, ry = -ux; // right of runway 0->1

    const elev = rwy.elev0 ?? airport.elev ?? 0;
    const apronAlong = L * 0.48;
    const apronSide = Math.max(76, (rwy.width || 30) * 0.5 + 62);
    const ae = rwy.e0 + ux * apronAlong + rx * apronSide;
    const an = rwy.n0 + uy * apronAlong + ry * apronSide;
    const ah = terrain ? terrain.heightAt(ae, an) : elev;

    this.airfieldAnchor = { e: ae, n: an, h: Number.isFinite(ah) && ah > -400 ? ah : elev, hdg };
    this._buildAirfieldCompound(hdg, this.airfieldAnchor.h);

    // 3. Build 4-Box Optical PAPI (3.0° glideslope: 2.5°, 2.83°, 3.17°, 3.5°) on BOTH runway ends!
    this._buildPapiForEnd(rwy.e0, rwy.n0, ux, uy, rwy.elev0 ?? elev, rwy.width || 30);
    this._buildPapiForEnd(rwy.e1, rwy.n1, -ux, -uy, rwy.elev1 ?? elev, rwy.width || 30);
  }

  _regMat(hex) {
    const m = makeWorldMat(hex, false);
    m.uniforms.uCamXZ.value = this.camXZ;
    this.airfieldMats.push(m);
    return m;
  }

  _buildAirfieldCompound(hdg, baseElev) {
    const root = new THREE.Group();
    root.rotation.y = -hdg;

    const concreteMat = this._regMat(0x52565c);
    const hangarWallMat = this._regMat(0xd6d9de);
    const hangarRoofMat = this._regMat(0x3a4b5e);
    const doorDarkMat = this._regMat(0x1b1e24);
    const accentStripeMat = this._regMat(0xc84b28);
    const glassCabMat = this._regMat(0x1a3348);
    const trailerMat = this._regMat(0xf1f2f4);

    // Concrete Apron Pad
    const apron = new THREE.Mesh(new THREE.BoxGeometry(62, 0.22, 138), concreteMat);
    apron.position.set(16, 0.05, 0);
    root.add(apron);

    // 2 Large Arch-Roofed Sailplane / GA Hangars facing runway (-X side faces runway)
    for (const zOff of [-38, 8]) {
      const hGrp = new THREE.Group();
      hGrp.position.set(22, 0, zOff);

      const body = new THREE.Mesh(new THREE.BoxGeometry(24, 6.2, 30), hangarWallMat);
      body.position.y = 3.1;
      hGrp.add(body);

      // Barrel-vaulted arch roof
      const arch = new THREE.Mesh(new THREE.CylinderGeometry(15.2, 15.2, 24.4, 18, 1, false, 0, Math.PI), hangarRoofMat);
      arch.rotation.z = Math.PI / 2;
      arch.rotation.y = Math.PI / 2;
      arch.scale.set(1, 0.24, 1);
      arch.position.y = 6.15;
      hGrp.add(arch);

      // Open dark hangar bay facing apron/runway (-X)
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5.0, 23.5), doorDarkMat);
      door.position.set(-12.05, 2.5, 0);
      hGrp.add(door);

      // Aviation orange fascia band
      const band = new THREE.Mesh(new THREE.BoxGeometry(24.3, 0.45, 30.3), accentStripeMat);
      band.position.y = 5.95;
      hGrp.add(band);

      root.add(hGrp);
    }

    // Airfield Control Tower + Rotating Aerodrome Beacon
    const twr = new THREE.Group();
    twr.position.set(24, 0, 44);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.4, 13.5, 8), hangarWallMat);
    shaft.position.y = 6.75;
    const walkway = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.2, 0.55, 8), concreteMat);
    walkway.position.y = 13.6;
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 3.4, 3.1, 8), glassCabMat);
    cab.position.y = 15.4;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(4.3, 1.1, 8), hangarRoofMat);
    cap.position.y = 17.45;
    twr.add(shaft, walkway, cab, cap);

    const bcnMat = new THREE.SpriteMaterial({
      color: 0x45ff88,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const bcn = new THREE.Sprite(bcnMat);
    bcn.position.set(0, 18.6, 0);
    bcn.scale.setScalar(3.2);
    twr.add(bcn);
    this.beaconLight = bcn;
    root.add(twr);

    // 5 White Sailplane Trailers parked neatly beside the grass glider strip
    for (let i = 0; i < 5; i++) {
      const tr = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 1.75), trailerMat);
      tr.position.set(8, 0.85, -62 - i * 4.2);
      root.add(tr);
    }

    for (const m of this.airfieldMats) m.uniforms.uOriginElev.value = baseElev;
    this.airfieldGroup.add(root);
  }

  _buildPapiForEnd(e0, n0, ux, uy, elev, width) {
    const aimDist = 310;
    const rx = uy, ry = -ux; // right vector; PAPI sits on LEFT side (-rx, -ry)
    const thresholds = [3.50, 3.17, 2.83, 2.50]; // inner -> outer (2 white + 2 red = exact 3.0°!)
    for (let i = 0; i < 4; i++) {
      const latOff = width * 0.5 + 15 + i * 9;
      const pe = e0 + ux * aimDist - rx * latOff;
      const pn = n0 + uy * aimDist - ry * latOff;
      const spMat = new THREE.SpriteMaterial({
        color: 0xff3322,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(spMat);
      this.papiGroup.add(sp);
      this.papiBoxes.push({ e: pe, n: pn, h: elev + 0.9, ux, uy, threshDeg: thresholds[i], sprite: sp });
    }
  }

  update(dt, cam, terrain, showGoogle3d, night = 0) {
    if (this.headless) return;
    this._t += dt;
    this.camXZ.set(cam.e, -cam.n);

    // 1. Pre-baked valley renders instantly on Frame 1 before streaming tiles arrive, then hands off cleanly with zero z-fighting
    if (this.valleyGroup.children.length) {
      const streamingReady = showGoogle3d || (terrain && terrain.tileCount >= 6);
      this.valleyGroup.visible = !streamingReady;
      if (this.valleyGroup.visible) {
        this.valleyGroup.position.set(-cam.e, -cam.u - 16, cam.n);
      }
    }

    // 2. Procedural 3D Hangars & Control Tower (active whenever Google 3D photogrammetry isn't replacing buildings)
    if (this.airfieldAnchor && this.airfieldGroup.children.length) {
      const a = this.airfieldAnchor;
      const dist = Math.hypot(a.e - cam.e, a.n - cam.n);
      this.airfieldGroup.visible = !showGoogle3d && dist < 14000;
      if (this.airfieldGroup.visible) {
        if (terrain && terrain.levelAt(a.e, a.n) >= 12) {
          a.h = terrain.heightAt(a.e, a.n);
          for (const m of this.airfieldMats) m.uniforms.uOriginElev.value = a.h;
        }
        this.airfieldGroup.position.set(a.e - cam.e, a.h - cam.u, -(a.n - cam.n));
        if (this.beaconLight) {
          const pulse = Math.max(0, Math.sin(this._t * 3.2));
          const isWhite = Math.sin(this._t * 1.6) > 0;
          this.beaconLight.material.color.setHex(isWhite ? 0xffffff : 0x35ff7a);
          this.beaconLight.material.opacity = (0.25 + 0.75 * night) * (0.15 + 0.85 * Math.pow(pulse, 4));
          const bScale = 2.4 + 4.5 * night;
          this.beaconLight.scale.setScalar(bScale);
        }
      }
    }

    // 3. Optical 4-Box PAPI Glide-Slope Lights (active in ALL imagery modes within 6.5 km on approach side!)
    for (let i = 0; i < this.papiBoxes.length; i++) {
      const p = this.papiBoxes[i];
      // Vector from PAPI box back toward approaching aircraft (approach side is -ux, -uy)
      const de = cam.e - p.e, dn = cam.n - p.n, du = cam.u - p.h;
      const approachDist = -(de * p.ux + dn * p.uy);
      const crossDist = Math.abs(-de * p.uy + dn * p.ux);
      if (approachDist < 40 || approachDist > 6800 || crossDist > approachDist * 0.48 + 60) {
        p.sprite.visible = false;
        continue;
      }
      if (terrain && !showGoogle3d) p.h = terrain.heightAt(p.e, p.n) + 0.9;
      p.sprite.visible = true;
      p.sprite.position.set(p.e - cam.e, p.h - cam.u, -(p.n - cam.n));
      const angleDeg = Math.atan2(du, approachDist) / D2R;
      const white = angleDeg >= p.threshDeg;
      p.sprite.material.color.setHex(white ? 0xfff6e5 : 0xff2618);
      const sz = THREE.MathUtils.clamp(approachDist * 0.0055, 1.3, 12.0) * (1 + 0.5 * night);
      p.sprite.scale.setScalar(sz);
    }
  }
}
