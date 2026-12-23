// Soaring physics & operations:
//   1. Convective thermal field (drifting plumes, core + sink ring, spanwise wing-lift roll shear, cloud-base caps)
//   2. Visual 3D thermal cumulus markers & optional soaring hawks / training rings
//   3. Physics-based Aerotow (AI Robin DR400 tug + catenary/elastic 50 m rope + propwash wake + weak link)
//   4. Physics-based Winch Launch (1,050 m drum + constant-power governor + belly CG hook + automatic 69° back-release)
//   5. Netto / Total-Energy / MacCready Speed-to-Fly XC glide computer
import * as THREE from '../vendor/three.module.js';
import { buildAircraft } from './aircraft.js';
import { TOWPLANE } from './aircraft/index.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const G = 9.80665;

function hash2(ix, iy) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const THERMAL_PRESETS = {
  off:     { label: 'Still',   scale: 0.0 },
  weak:    { label: 'Gentle',  scale: 0.65 },
  classic: { label: 'Classic', scale: 1.20 },
  booming: { label: 'Booming', scale: 1.85 },
};

export class ThermalField {
  constructor() {
    this.mode = 'classic';
    this.cell = 2400;          // one primary thermal cell every ~2.4 km
    this.sunDir = { e: 0.3, n: -0.4, u: 0.85 };
  }

  setSun(lightDir) {
    if (!lightDir) return;
    this.sunDir.e = lightDir.x;
    this.sunDir.u = lightDir.y;
    this.sunDir.n = -lightDir.z;
  }

  get scale() {
    return (THERMAL_PRESETS[this.mode] || THERMAL_PRESETS.classic).scale;
  }

  // Deterministic drifting thermal inside grid cell (ci, cj)
  plumeAtCell(ci, cj, time, driftN, driftE, baseStrength, topAlt, groundElev) {
    const h0 = hash2(ci, cj);
    if (h0 < 0.24) return null; // ~76% of cells host an active cycle
    const h1 = hash2(ci + 91, cj - 37);
    const h2 = hash2(ci - 53, cj + 113);
    const cycle = 780 + 420 * h2; // 13-20 min thermal lifecycle
    const phase = ((time / cycle) + h0 * 3.7) % 1;
    // lifecycle envelope: builds quickly, sustains, then dissipates
    const life = phase < 0.14 ? phase / 0.14 : phase > 0.84 ? (1 - phase) / 0.16 : 1.0;
    if (life <= 0.04) return null;

    const margin = 380;
    const baseN = (ci + 0.5) * this.cell + (h1 - 0.5) * (this.cell - 2 * margin) + driftN;
    const baseE = (cj + 0.5) * this.cell + (h2 - 0.5) * (this.cell - 2 * margin) + driftE;
    const radius = 145 + 95 * hash2(ci + 17, cj + 29);
    const wCore = baseStrength * (0.72 + 0.68 * hash2(ci - 19, cj + 71)) * life;
    return { n: baseN, e: baseE, radius, wCore, topAlt, groundElev, phase, seed: h0 };
  }

  // Drift and lean shared by every query. Both hang off the airfield elevation, never the
  // ground under the glider: a plume must stay put when the terrain below the wing changes.
  _drift(air, time) {
    const datum = air.elev || 0;
    const mw = air.meanWind(datum + 450);
    const driftT = time % 36000;
    return { datum, n: mw.n * driftT * 0.55, e: mw.e * driftT * 0.55, leanN: mw.n * 0.16, leanE: mw.e * 0.16 };
  }

  // Sample vertical air velocity (+ up, m/s) at world (n, e, alt)
  sample(n, e, alt, gh, air, time) {
    const scale = this.scale;
    if (scale <= 0.001 || !air || !air.w) return 0;
    const w = air.w;
    const conv = Math.max(0.35, w.convective || 0.8);
    const baseStrength = 2.6 * conv * scale;
    const agl = alt - gh;
    if (agl < 25) return 0;

    // Convective top: cloud base (or at least 1,400 m above airfield on blue-thermal days)
    const low = w.clouds && w.clouds.low;
    const topAlt = Math.max(gh + 950, low && low.cover > 0.08 ? low.base + 80 : air.elev + 1850);
    if (alt > topAlt + 160) return 0;

    // Vertical envelope: smooth ramp off the ground, full strength through mid-layer,
    // cloud-base suck in the upper 240 m under active Cu, then soft cap at cloud base
    const lowRamp = clamp((agl - 25) / 140, 0, 1);
    const topMargin = (topAlt - alt) / 220;
    const highRamp = topMargin >= 1 ? 1 : topMargin <= -0.5 ? 0 : clamp((topMargin + 0.5) / 1.5, 0, 1);
    const cloudSuck = low && low.cover > 0.08 && alt > topAlt - 260 && alt < topAlt + 20
      ? 1 + 0.24 * Math.sin(clamp((alt - (topAlt - 260)) / 280, 0, 1) * Math.PI)
      : 1;
    // Terrain sun-slope trigger: sun-facing mountain faces generate stronger thermals than shaded slopes
    let sunSlopeBoost = 1.0;
    if (air.terrain && this.sunDir.u > 0.08) {
      const s = 140;
      const dhdn = (air.terrain.heightAt(e, n + s) - air.terrain.heightAt(e, n - s)) / (2 * s);
      const dhde = (air.terrain.heightAt(e + s, n) - air.terrain.heightAt(e - s, n)) / (2 * s);
      const il = 1 / Math.hypot(dhde, 1, dhdn);
      const ins = (-dhde * this.sunDir.e + this.sunDir.u - dhdn * this.sunDir.n) * il;
      sunSlopeBoost = clamp(0.72 + 0.65 * Math.max(0, ins), 0.68, 1.38);
    }
    const env = lowRamp * (3 - 2 * lowRamp) * highRamp * cloudSuck * sunSlopeBoost;
    if (env <= 0.001) return 0;

    // Plume drift with lower-boundary-layer wind + altitude wind lean
    const dr = this._drift(air, time);
    const rise = Math.max(0, alt - dr.datum);
    const driftN = dr.n + dr.leanN * rise;
    const driftE = dr.e + dr.leanE * rise;

    const ci0 = Math.floor((n - driftN) / this.cell);
    const cj0 = Math.floor((e - driftE) / this.cell);

    let lift = 0;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const p = this.plumeAtCell(ci0 + di, cj0 + dj, time, driftN, driftE, baseStrength, topAlt, gh);
        if (!p) continue;
        const dn = n - p.n, de = e - p.e;
        const r2 = dn * dn + de * de;
        const R = p.radius;
        if (r2 > (R * 2.15) ** 2) continue;
        const x2 = r2 / (R * R);
        // Classic thermal profile: smooth buoyant core + surrounding compensating sink ring
        const profile = (1 - 0.88 * x2) * Math.exp(-0.92 * x2);
        lift += p.wCore * profile * env;
      }
    }
    return clamp(lift, -2.8, 8.5);
  }

  // Spanwise thermal gradient -> induces realistic wing-lifting roll when brushing a thermal edge
  rollShear(n, e, alt, gh, air, time, rightN, rightE, span = 17) {
    if (this.scale <= 0.001) return 0;
    const d = span * 0.38;
    const wR = this.sample(n + rightN * d, e + rightE * d, alt, gh, air, time);
    const wL = this.sample(n - rightN * d, e - rightE * d, alt, gh, air, time);
    // Right wing in stronger updraft (wR > wL) rolls aircraft left (negative p), so wind.gp < 0 or > 0:
    // In fdm.js: lw = w + p * ry => with p = wb[0] - gp, right wing (ry > 0) sees -gp * ry downward velocity,
    // meaning +gp gives upward air on right wing -> rolls left!
    return clamp((wR - wL) / (2 * d) * 0.85, -0.35, 0.35);
  }

  // Active thermals near (n, e) for 3D cumulus markers (topN/topE) and XC moving map at gliderAlt (coreN/coreE)
  nearby(n, e, air, time, range = 9500, gliderAlt = null) {
    const out = [];
    if (this.scale <= 0.001 || !air || !air.w) return out;
    const w = air.w;
    const conv = Math.max(0.35, w.convective || 0.8);
    const baseStrength = 2.6 * conv * this.scale;
    const gh = air.elev || 0;
    const low = w.clouds && w.clouds.low;
    const topAlt = Math.max(gh + 950, low && low.cover > 0.08 ? low.base + 80 : gh + 1850);
    const { datum, n: driftN, e: driftE, leanN, leanE } = this._drift(air, time);
    const cells = Math.ceil(range / this.cell);
    const ci0 = Math.floor((n - driftN) / this.cell);
    const cj0 = Math.floor((e - driftE) / this.cell);
    for (let di = -cells; di <= cells; di++) {
      for (let dj = -cells; dj <= cells; dj++) {
        const p = this.plumeAtCell(ci0 + di, cj0 + dj, time, driftN, driftE, baseStrength, topAlt, gh);
        if (!p) continue;
        const ground = air.terrain ? air.terrain.heightAt(p.e, p.n) : gh;
        const riseTop = topAlt - datum;
        const topN = p.n + leanN * riseTop;
        const topE = p.e + leanE * riseTop;
        const riseNow = gliderAlt != null ? Math.max(0, gliderAlt - datum) : riseTop * 0.5;
        const coreN = p.n + leanN * riseNow;
        const coreE = p.e + leanE * riseNow;
        const dist = Math.hypot(coreN - n, coreE - e);
        if (dist <= range) {
          out.push({ ...p, ground, topAlt: Math.max(topAlt, ground + 650), topN, topE, coreN, coreE, leanN, leanE, datum, dist });
        }
      }
    }
    out.sort((a, b) => a.dist - b.dist);
    return out;
  }
}

// Soft 3D cumulus puffs at the top of thermals + optional soaring thermal markers (circling hawks & rising rings)
function puffTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 58, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.42, 'rgba(246,248,252,0.52)');
  g.addColorStop(0.78, 'rgba(215,224,235,0.14)');
  g.addColorStop(1, 'rgba(210,220,232,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export class ThermalVisuals {
  constructor(world) {
    this.group = new THREE.Group();
    world.add(this.group);
    this.showHelpers = false; // pilot-toggleable training thermal markers ('M' or UI button)
    this.helperGroup = new THREE.Group();
    this.group.add(this.helperGroup);
    const ringGeo = new THREE.RingGeometry(0.95, 1.0, 48);
    ringGeo.rotateX(-Math.PI / 2);
    // Preserve world render-target alpha channel (which stores raymarch scene depth in Pipeline!)
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x165c38,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.rings = [];
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(ringGeo, this.ringMat);
      m.visible = false;
      this.helperGroup.add(m);
      this.rings.push(m);
    }
  }

  update(cam, thermals, time) {
    this.helperGroup.visible = this.showHelpers;
    if (!this.showHelpers) return;
    let ri = 0;
    const maxH = Math.min(thermals.length, 8);
    for (let i = 0; i < maxH; i++) {
      const th = thermals[i];
      const spanH = Math.max(300, th.topAlt - th.ground - 120);
      for (let k = 0; k < 3 && ri < this.rings.length; k++) {
        const m = this.rings[ri++];
        const frac = ((time * 0.045 + k / 3 + th.seed) % 1);
        const agl = 90 + frac * spanH;
        const rise = Math.max(0, th.ground + agl - th.datum);
        const rn = th.n + th.leanN * rise;
        const re = th.e + th.leanE * rise;
        m.position.set(re - cam.e, th.ground + agl - cam.u, -(rn - cam.n));
        m.scale.setScalar(th.radius * (0.55 + 0.15 * Math.sin(frac * Math.PI)));
        m.visible = true;
      }
    }
    for (; ri < this.rings.length; ri++) this.rings[ri].visible = false;
  }
}

// Physics-based Aerotow & Winch Launch + 3D Towplane, Winch Vehicle & Tow Rope
export class LaunchSystem {
  constructor(world = null) {
    this.world = world;
    this.headless = !world || typeof document === 'undefined';
    this.mode = 'none';        // 'none' | 'aerotow' | 'mp_aerotow' | 'winch'
    this.playerTug = null;
    this.attached = false;
    this.tension = 0;          // N
    this.ropeLen = 48;         // m
    this.wireAngle = 0;        // deg above horizon (for winch)
    this.status = '';
    this.releasedReason = '';
    this.onRelease = null;     // callback(reason)

    this.tug = {
      n: 0, e: 0, alt: 0, vn: 0, ve: 0, vd: 0,
      hdg: 0, pitch: 0, roll: 0, speed: 0, rpm: 2450,
      peelOff: false, peelTime: 0, baseHdg: 0, signaled: false,
    };
    this.winch = { n: 0, e: 0, alt: 0, ropeLen: 1050, drumSpeed: 0, time: 0 };

    // 3D AI Robin DR400 towplane, Winch truck & Tow rope (created when running in browser)
    this.tugModel = this.headless ? null : buildAircraft(TOWPLANE);
    if (this.tugModel) {
      this.tugModel.group.visible = false;
      world.add(this.tugModel.group);
    }

    this.winchGroup = new THREE.Group();
    if (!this.headless) {
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.7, 4.8), new THREE.MeshStandardMaterial({ color: 0xd97a1e, roughness: 0.55 }));
      body.position.y = 0.95;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.1, 16), new THREE.MeshStandardMaterial({ color: 0x2a2d32, metalness: 0.6, roughness: 0.4 }));
      drum.rotation.z = Math.PI / 2; drum.position.set(0, 1.35, -1.2);
      this.winchGroup.add(body, drum);
      this.winchGroup.visible = false;
      world.add(this.winchGroup);
    }

    this.SEG = 20;
    const ropePts = new Float32Array((this.SEG + 1) * 3);
    this.ropeGeo = new THREE.BufferGeometry();
    this.ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropePts, 3));
    this.ropeMat = new THREE.LineBasicMaterial({ color: 0xf5b82e, linewidth: 2, transparent: true, opacity: 0.92 });
    this.ropeLine = new THREE.Line(this.ropeGeo, this.ropeMat);
    this.ropeLine.frustumCulled = false;
    this.ropeLine.visible = false;
    if (!this.headless) world.add(this.ropeLine);
  }

  setupAerotow(dep, air, fm) {
    this.clear();
    this.mode = 'aerotow';
    this.attached = true;
    this.ropeLen = 48;
    const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
    const glN = fm.pos[0], glE = fm.pos[1];
    const tugDist = this.ropeLen + 2.4;
    const tn = glN + uy * tugDist, te = glE + ux * tugDist;
    const gh = air.ground(tn, te);
    Object.assign(this.tug, {
      n: tn, e: te, alt: gh + 0.68, vn: 0, ve: 0, vd: 0,
      hdg: dep.heading, baseHdg: dep.heading, pitch: 0.02, roll: 0, speed: 0, rpm: 1050,
      peelOff: false, peelTime: 0, signaled: false, depElev: dep.elev, time: 0,
    });
    fm.ctl.park = false;
    fm.hookStep = (m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33) =>
      this._stepAerotowHook(m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33);
    this.status = 'Aerotow · All out';
  }

  setupPlayerAerotow(peer, fm) {
    this.clear();
    this.mode = 'mp_aerotow';
    this.playerTug = peer;
    this.attached = true;
    this.ropeLen = 48;
    Object.assign(this.tug, {
      n: peer.n, e: peer.e, alt: peer.alt,
      vn: peer.vn || 0, ve: peer.ve || 0, vd: peer.vd || 0,
      hdg: peer.hdg || 0, pitch: peer.pitch || 0, roll: peer.roll || 0,
      rpm: peer.rpm || 2200, peelOff: false, hookGrace: 3.5,
    });
    fm.ctl.park = false;
    fm.hookStep = (m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33) =>
      this._stepAerotowHook(m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33);
    this.status = `Tow (${peer.cs}) · Hooked`;
  }

  setupWinch(dep, air, fm) {
    this.clear();
    this.mode = 'winch';
    this.attached = true;
    const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
    const span = Math.max(880, Math.min(1150, dep.length * 0.88));
    const wn = fm.pos[0] + uy * span, we = fm.pos[1] + ux * span;
    const wAlt = air.ground(wn, we);
    Object.assign(this.winch, {
      n: wn, e: we, alt: wAlt + 1.2, hdg: dep.heading,
      ropeLen: span - 0.4, drumSpeed: 0, time: 0,
    });
    fm.ctl.park = false;
    fm.hookStep = (m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33) =>
      this._stepWinchHook(m, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33);
    this.status = 'Winch · Taking up slack';
  }

  clear(fm = null) {
    this.mode = 'none';
    this.playerTug = null;
    this.attached = false;
    this.tension = 0;
    this.wireAngle = 0;
    this.status = '';
    if (this.tugModel) this.tugModel.group.visible = false;
    this.winchGroup.visible = false;
    this.ropeLine.visible = false;
    if (fm) fm.hookStep = null;
  }

  release(fm, reason = 'Tow released') {
    if (!this.attached) return false;
    this.attached = false;
    this.tension = 0;
    this.releasedReason = reason;
    this.status = '';
    if (fm) fm.hookStep = null;
    if (this.mode === 'aerotow') {
      this.tug.peelOff = true;
      this.tug.peelTime = 0;
    }
    this.ropeLine.visible = false;
    if (this.onRelease) this.onRelease(reason);
    return true;
  }

  // Advance AI towplane at frame dt
  update(dt, air, fm, cam) {
    if (this.mode === 'aerotow') {
      const t = this.tug;
      t.time += dt;
      const gh = air.ground(t.n, t.e);
      const agl = t.alt - gh;
      if (t.peelOff) {
        t.peelTime += dt;
        t.roll += (-(32 * Math.PI / 180) - t.roll) * Math.min(1, dt * 1.8);
        t.hdg = (t.hdg - 0.16 * dt + 2 * Math.PI) % (2 * Math.PI);
        t.speed += (42 - t.speed) * Math.min(1, dt * 0.8);
        t.vd += (2.8 - t.vd) * Math.min(1, dt * 1.2); // diving left turn away from glider
        t.pitch = -0.07;
        t.rpm = 2150;
        if (t.peelTime > 22) { this.clear(fm); return; }
      } else {
        // Takeoff roll -> rotation at 29 m/s -> climb at 33.5 m/s (120 km/h)
        t.rpm += (2580 - t.rpm) * Math.min(1, dt * 1.4);
        const targetSpd = t.time < 1.0 ? 6 : 33.5;
        const accel = t.speed < 28 ? 3.2 : 1.4;
        t.speed = Math.min(targetSpd, t.speed + accel * dt);

        // Gentle climbing S-turns once safely above 160 m AGL
        let wantBank = 0;
        if (agl > 160) {
          const weave = Math.sin((t.time - 18) * 0.045) * (16 * Math.PI / 180);
          wantBank = weave;
        }
        // At 780 m AGL rock wings gently to signal release altitude!
        const aglDep = t.alt - t.depElev;
        if (aglDep > 780 && this.attached) {
          if (!t.signaled) {
            t.signaled = true;
            if (this.onRelease) this.onRelease('Towplane rocking wings · Pull Tow Release!');
          }
          wantBank = Math.sin(t.time * 4.2) * (24 * Math.PI / 180);
        }
        t.roll += (wantBank - t.roll) * Math.min(1, dt * 2.5);
        t.hdg = (t.hdg + (G * Math.tan(t.roll) / Math.max(t.speed, 15)) * dt + 2 * Math.PI) % (2 * Math.PI);

        if (t.speed < 27.5 && agl < 2.0) {
          t.alt = gh + 0.68;
          t.vd = 0;
          t.pitch = 0.02;
        } else {
          const climbRate = clamp((t.speed - 26.5) * 0.48, 0, 3.25);
          t.vd += (-climbRate - t.vd) * Math.min(1, dt * 1.5);
          t.alt = Math.max(gh + 0.68, t.alt - t.vd * dt);
          t.pitch = 0.095;
        }
      }
      const mw = air.meanWind(t.alt);
      t.vn = Math.cos(t.hdg) * t.speed + (agl > 3 ? mw.n : 0);
      t.ve = Math.sin(t.hdg) * t.speed + (agl > 3 ? mw.e : 0);
      t.n += t.vn * dt;
      t.e += t.ve * dt;

      // Position 3D DR400 towplane in world scene
      if (this.tugModel) {
        const g = this.tugModel.group;
        g.visible = true;
        g.position.set(t.e - cam.e, t.alt - cam.u, -(t.n - cam.n));
        g.rotation.order = 'YXZ';
        g.rotation.set(t.pitch, -t.hdg, -t.roll);
        this.tugModel.update(
          { rpm: t.rpm, flapPos: 0.2, elevator: -0.05, rudder: 0, onGround: agl < 1.0, wheelSpeed: t.speed },
          { roll: t.roll, yaw: 0 }, dt, performance.now() / 1000, 0, 1, 1
        );
      }

      if (this.attached && fm) {
        this._drawRope(cam, this._tugTailWorld(), this._hookWorld(fm, fm.def.hooks ? fm.def.hooks.nose : [2.5, 0, 0.12]), this.ropeLen);
        this.status = `Aerotow · ${Math.round((this.tension / 100)) / 10} kN`;
      }
    } else if (this.mode === 'mp_aerotow') {
      if (this.tugModel) this.tugModel.group.visible = false;
      const p = this.playerTug;
      if (this.attached && p && p.hasState && fm) {
        Object.assign(this.tug, {
          n: p.n, e: p.e, alt: p.alt,
          vn: p.vn || 0, ve: p.ve || 0, vd: p.vd || 0,
          hdg: p.hdg || 0, pitch: p.pitch || 0, roll: p.roll || 0,
          rpm: p.rpm || 2100,
        });
        this._drawRope(cam, this._tugTailWorld(), this._hookWorld(fm, fm.def.hooks ? fm.def.hooks.nose : [2.5, 0, 0.12]), this.ropeLen);
        this.status = `Tow ${p.cs} · ${(this.tension / 1000).toFixed(1)} kN`;
      } else {
        this.ropeLine.visible = false;
      }
    } else if (this.mode === 'winch') {
      const w = this.winch;
      w.alt = air.ground(w.n, w.e) + 1.1;
      this.winchGroup.visible = true;
      this.winchGroup.position.set(w.e - cam.e, w.alt - 1.1 - cam.u, -(w.n - cam.n));
      this.winchGroup.rotation.y = -w.hdg;
      if (this.attached && fm) {
        const anchor = { n: w.n, e: w.e, alt: w.alt };
        const hook = this._hookWorld(fm, fm.def.hooks ? fm.def.hooks.belly : [0.22, 0, 0.56]);
        this._drawRope(cam, anchor, hook, w.ropeLen);
        this.status = `Winch · ${Math.round(this.wireAngle)}° wire · ${(this.tension / 1000).toFixed(1)} kN`;
      } else {
        this.ropeLine.visible = false;
      }
    }
  }

  _tugTailWorld() {
    const t = this.tug;
    const back = 4.6;
    return {
      n: t.n - Math.cos(t.hdg) * back,
      e: t.e - Math.sin(t.hdg) * back,
      alt: t.alt + Math.sin(t.pitch) * back + 0.12,
    };
  }

  _hookWorld(fm, r) {
    const [qw, qx, qy, qz] = fm.q;
    const r11 = 1 - 2 * (qy * qy + qz * qz), r12 = 2 * (qx * qy - qw * qz), r13 = 2 * (qx * qz + qw * qy);
    const r21 = 2 * (qx * qy + qw * qz), r22 = 1 - 2 * (qx * qx + qz * qz), r23 = 2 * (qy * qz - qw * qx);
    const r31 = 2 * (qx * qz - qw * qy), r32 = 2 * (qy * qz + qw * qx), r33 = 1 - 2 * (qx * qx + qy * qy);
    const on = r11 * r[0] + r12 * r[1] + r13 * r[2];
    const oe = r21 * r[0] + r22 * r[1] + r23 * r[2];
    const od = r31 * r[0] + r32 * r[1] + r33 * r[2];
    return { n: fm.pos[0] + on, e: fm.pos[1] + oe, alt: -fm.pos[2] - od };
  }

  _drawRope(cam, a, b, nomLen) {
    const pos = this.ropeGeo.attributes.position.array;
    const dist = Math.hypot(a.n - b.n, a.e - b.e, a.alt - b.alt);
    const slack = Math.max(0, nomLen - dist);
    const sag = Math.min(6.0, Math.sqrt(slack * 1.4));
    for (let i = 0; i <= this.SEG; i++) {
      const f = i / this.SEG;
      const n = b.n + (a.n - b.n) * f;
      const e = b.e + (a.e - b.e) * f;
      const alt = b.alt + (a.alt - b.alt) * f - 4 * f * (1 - f) * sag;
      pos[i * 3] = e - cam.e;
      pos[i * 3 + 1] = alt - cam.u;
      pos[i * 3 + 2] = -(n - cam.n);
    }
    this.ropeGeo.attributes.position.needsUpdate = true;
    this.ropeMat.color.setHex(this.mode === 'winch' ? 0xd0d6de : this.tension > 4500 ? 0xff5b1f : 0xf5b82e);
    this.ropeLine.visible = true;
  }

  // 240 Hz Aerotow rope force + wing-runner stabilization
  _stepAerotowHook(fm, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33) {
    if (!this.attached) return null;
    if (this.mode === 'mp_aerotow' && this.playerTug) {
      const p = this.playerTug;
      this.tug.n = p.n; this.tug.e = p.e; this.tug.alt = p.alt;
      this.tug.vn = p.vn || 0; this.tug.ve = p.ve || 0; this.tug.vd = p.vd || 0;
      this.tug.hdg = p.hdg || 0; this.tug.pitch = p.pitch || 0;
      if (this.tug.hookGrace > 0) this.tug.hookGrace = Math.max(0, this.tug.hookGrace - dt);
    }
    const r = fm.def.hooks ? fm.def.hooks.nose : [2.52, 0, 0.12];
    const rx = r[0], ry = r[1], rz = r[2], wb = fm.w;
    const on = r11 * rx + r12 * ry + r13 * rz;
    const oe = r21 * rx + r22 * ry + r23 * rz;
    const od = r31 * rx + r32 * ry + r33 * rz;
    const hn = fm.pos[0] + on, he = fm.pos[1] + oe, hd = fm.pos[2] + od;

    const bx = wb[1] * rz - wb[2] * ry, by = wb[2] * rx - wb[0] * rz, bz = wb[0] * ry - wb[1] * rx;
    const hvn = fm.vel[0] + r11 * bx + r12 * by + r13 * bz;
    const hve = fm.vel[1] + r21 * bx + r22 * by + r23 * bz;
    const hvd = fm.vel[2] + r31 * bx + r32 * by + r33 * bz;

    const tail = this._tugTailWorld();
    const tn = tail.n, te = tail.e, td = -tail.alt;
    const dn = tn - hn, de = te - he, dd = td - hd;
    const dist = Math.hypot(dn, de, dd) || 1e-6;
    const un = dn / dist, ue = de / dist, ud = dd / dist;

    let T = 0;
    const stretch = dist - this.ropeLen;
    if (stretch > 0) {
      const relV = (this.tug.vn - hvn) * un + (this.tug.ve - hve) * ue + (this.tug.vd - hvd) * ud;
      if (this.mode === 'mp_aerotow') {
        T = Math.max(0, 1450 * stretch + 580 * relV);
        if (this.tug.hookGrace > 0) T = Math.min(T, 4200);
        if (T > 18000 && stretch > 18) {
          this.release(fm, 'Tow rope weak link broke!');
          return null;
        }
        T = Math.min(T, 6500);
      } else {
        T = Math.max(0, 2600 * stretch + 950 * relV);
        if (T > 8200) {
          this.release(fm, 'Tow rope weak link broke!');
          return null;
        }
      }
    }
    this.tension = T;

    // Wing-runner holds the wingtip level during initial ground roll until ailerons bite
    let mx = 0;
    if (onGround && fm.out.ias < 13) {
      const runner = 1 - clamp((fm.out.ias - 6) / 7, 0, 1);
      mx = (-3800 * fm.out.roll - 1400 * wb[0]) * runner;
    }

    // Slight propwash wake buffet if flying directly behind tug's propeller disc
    if (!onGround && dist > 15) {
      const tugAltDiff = (-hd) - tail.alt;
      if (Math.abs(tugAltDiff + 1.2) < 1.8) {
        mx += Math.sin(fm.time * 29) * 160;
      }
    }

    return { fn: un * T, fe: ue * T, fd: ud * T, rx, ry, rz, mx, my: 0, mz: 0 };
  }

  // 240 Hz Winch cable & drum governor + automatic back-release
  _stepWinchHook(fm, dt, onGround, r11, r12, r13, r21, r22, r23, r31, r32, r33) {
    if (!this.attached) return null;
    const w = this.winch;
    w.time += dt;
    const r = fm.def.hooks ? fm.def.hooks.belly : [0.22, 0, 0.56];
    const rx = r[0], ry = r[1], rz = r[2], wb = fm.w;
    const on = r11 * rx + r12 * ry + r13 * rz;
    const oe = r21 * rx + r22 * ry + r23 * rz;
    const od = r31 * rx + r32 * ry + r33 * rz;
    const hn = fm.pos[0] + on, he = fm.pos[1] + oe, hd = fm.pos[2] + od;

    const bx = wb[1] * rz - wb[2] * ry, by = wb[2] * rx - wb[0] * rz, bz = wb[0] * ry - wb[1] * rx;
    const hvn = fm.vel[0] + r11 * bx + r12 * by + r13 * bz;
    const hve = fm.vel[1] + r21 * bx + r22 * by + r23 * bz;
    const hvd = fm.vel[2] + r31 * bx + r32 * by + r33 * bz;

    const dn = w.n - hn, de = w.e - he, dd = (-w.alt) - hd;
    const horiz = Math.hypot(dn, de);
    const dist = Math.hypot(horiz, dd) || 1;
    const un = dn / dist, ue = de / dist, ud = dd / dist;

    const wireAng = Math.atan2(-dd, horiz) * 180 / Math.PI; // glider elevation angle seen from winch
    this.wireAngle = Math.max(0, wireAng);

    // Automatic mechanical back-release at ~69 deg wire angle (or too close)
    if (this.wireAngle >= 69 || horiz < 95) {
      this.release(fm, `Winch automatic release · ${Math.round(fm.out.agl)} m AGL`);
      return null;
    }

    // Constant-power winch drum governor: smooth ramp over first 2.0 s, then maintains ~31 m/s IAS (~112 km/h)
    const ramp = clamp(w.time / 2.0, 0.12, 1);
    const maxPull = fm.mass * G * 1.02 * ramp;
    const targetIas = 30.5; // 110 km/h optimal ASK 21 / Ventus winch climb speed
    const angleDerate = Math.cos(clamp(this.wireAngle, 0, 68) * Math.PI / 180 * 0.55);
    const vTarget = (targetIas + clamp((targetIas - fm.out.ias) * 0.85, -8, 8)) * angleDerate;
    w.drumSpeed += (vTarget * ramp - w.drumSpeed) * Math.min(1, dt * 2.2);
    w.ropeLen = Math.max(80, w.ropeLen - w.drumSpeed * dt);

    const stretch = dist - w.ropeLen;
    const vAlong = -(hvn * un + hve * ue + hvd * ud); // speed glider moves away from winch
    let T = 0;
    if (stretch > -0.5) {
      T = clamp(1800 * Math.max(0, stretch) + 650 * (w.drumSpeed + vAlong), 0, maxPull);
      // Keep rope length synced so elastic stretch doesn't wind up unboundedly if pilot pitches steep
      if (stretch > maxPull / 1800) w.ropeLen = dist - maxPull / 1800;
    }
    this.tension = T;

    // Wing-runner keeps wings level on initial acceleration roll
    let mx = 0;
    if (onGround && fm.out.ias < 14) {
      const runner = 1 - clamp((fm.out.ias - 6) / 8, 0, 1);
      mx = (-4200 * fm.out.roll - 1500 * wb[0]) * runner;
    }

    return { fn: un * T, fe: ue * T, fd: ud * T, rx, ry, rz, mx, my: 0, mz: 0 };
  }
}

// MacCready optimum for the polar in polarSink(), as a multiple of best-glide speed. Minimising
// (sink + MC - airmass) / V gives x^3 - 1/x = (MC - airmass) / (sink at best glide).
// Floored just above minimum-sink speed: slower than that only costs height and stall margin.
export function speedToFlyRatio(load) {
  let x = Math.max(1, Math.cbrt(Math.max(0, load)));
  for (let i = 0; i < 6; i++) x = Math.max(0.5, x - (x * x * x - 1 / x - load) / (3 * x * x + 1 / (x * x)));
  return clamp(x, 0.82, 2);
}

// Sailplane polar & XC glide computer (Total Energy, Netto, MacCready Speed-to-Fly, 20s Thermal Averager, Trail)
export class GlideComputer {
  constructor() {
    this.mc = 1.5;             // MacCready setting in m/s (0.0 .. 5.0)
    this.te = 0;               // Total-Energy compensated climb rate (m/s)
    this.netto = 0;            // Air-mass vertical velocity (m/s)
    this.avg = 0;              // 20-second thermal averager (m/s)
    this.stf = 25;             // MacCready Speed-to-Fly (m/s IAS)
    this.ldInst = 0;           // Instantaneous glide ratio over ground
    this.altGain = 0;
    this.minAlt = null;
    this.maxAlt = 0;
    this.distKm = 0;
    this.trail = [];           // [{ e, n, te }] ring buffer for cockpit XC map
    this._lastV = null;
    this._dvdt = 0;
    this._trailT = 0;
    this._lastN = null;
    this._lastE = null;
  }

  reset() {
    this.te = 0; this.netto = 0; this.avg = 0; this.ldInst = 0;
    this.altGain = 0; this.minAlt = null; this.maxAlt = 0; this.distKm = 0;
    this.trail.length = 0;
    this._lastV = null; this._dvdt = 0; this._trailT = 0;
    this._lastN = null; this._lastE = null;
  }

  reproject(previous, next) {
    for (const fix of this.trail) previous.reproject(fix, next);
    if (this._lastN === null) return;
    const last = { e: this._lastE, n: this._lastN };
    previous.reproject(last, next);
    this._lastE = last.e;
    this._lastN = last.n;
  }

  // Height above destination after a clean glide at the indicated speed-to-fly.
  arrivalHeight(fm, east, north, elevation, wind) {
    const distance = Math.hypot(east, north);
    const height = fm.out.alt - elevation;
    if (!distance) return height;
    const densityFactor = Math.sqrt(1.225 / fm.out.rho);
    const tas = this.stf * densityFactor;
    const along = (wind.e * east + wind.n * north) / distance;
    const cross = (wind.e * north - wind.n * east) / distance;
    if (Math.abs(cross) > tas) return null;
    const groundSpeed = along + Math.sqrt(tas * tas - cross * cross);
    if (groundSpeed <= 0) return null;
    const sink = this.polarSink(fm.def, this.stf, fm.mass) * densityFactor;
    return height - distance * sink / groundSpeed;
  }

  // Approximate sailplane polar sink (positive m/s downward) at IAS (m/s) and load factor g
  polarSink(def, ias, mass, gLoad = 1) {
    const p = (def && def.polar) || { vBestKmh: 90, ldMax: 34, minSink: 0.65 };
    const massRatio = Math.sqrt(mass / (p.refMass || (def ? def.mass.max * 0.88 : 520)));
    const vBest = (p.vBestKmh / 3.6) * massRatio;
    const sinkAtBest = vBest / p.ldMax;
    const v = Math.max(14, ias);
    const g = clamp(Math.abs(gLoad), 0.5, 3.0);
    // Quadratic sailplane polar: w_s(V) = a V^3 + b / V, calibrated to (vBest, sinkAtBest)
    const x = v / vBest;
    const baseSink = 0.5 * sinkAtBest * (x * x * x + (g * g) / x);
    return clamp(baseSink, 0.35, 8.0);
  }

  update(dt, fm, ind) {
    if (dt <= 0) return;
    const o = fm.out;
    const V = o.tas || (ind && ind.ias) || 0;
    if (this._lastV !== null) {
      const raw = (V - this._lastV) / dt;
      this._dvdt += Math.min(1, dt / 1.15) * (raw - this._dvdt);
    }
    this._lastV = V;

    const vsRaw = ind ? ind.vsInd : o.vsInd;
    const teRaw = vsRaw + (V / G) * this._dvdt;
    this.te += Math.min(1, dt / 0.45) * (teRaw - this.te);
    this.avg += Math.min(1, dt / 20.0) * (this.te - this.avg);

    // The polar is written in indicated airspeed: true sink grows as the air thins
    const densityFactor = Math.sqrt(1.225 / (o.rho || 1.225));
    const sink = this.polarSink(fm.def, o.ias, o.mass || 520, o.gLoad) * densityFactor;
    const spoilerSink = (fm.ctl.spoiler || 0) * 3.8;
    this.netto = this.te + sink + spoilerSink;

    // MacCready Speed-to-Fly: faster in sink and high MC, slower in lift
    const p = (fm.def && fm.def.polar) || { vBestKmh: 90, ldMax: 34 };
    const refMass = p.refMass || fm.def.mass.max * 0.88;
    const vBest = p.vBestKmh / 3.6 * Math.sqrt(fm.mass / refMass);
    const vMax = fm.def.limits ? fm.def.limits.vne * 0.5144 * 0.9 : vBest * 2;
    const want = vBest * speedToFlyRatio((this.mc - this.netto) / (vBest / p.ldMax * densityFactor));
    this.stf += Math.min(1, dt / 1.2) * (Math.min(want, vMax) - this.stf);

    if (o.vs < -0.15 && o.gs > 8) {
      const ld = o.gs / (-o.vs);
      this.ldInst += Math.min(1, dt / 1.8) * (clamp(ld, 0, 99) - this.ldInst);
    } else {
      this.ldInst += Math.min(1, dt / 1.8) * (p.ldMax - this.ldInst);
    }

    if (!o.onGround) {
      if (this.minAlt === null || o.alt < this.minAlt) this.minAlt = o.alt;
      if (o.alt > this.maxAlt) this.maxAlt = o.alt;
      this.altGain = Math.max(this.altGain, o.alt - this.minAlt);
      if (this._lastN !== null) {
        this.distKm += Math.hypot(fm.pos[0] - this._lastN, fm.pos[1] - this._lastE) / 1000;
      }
      this._lastN = fm.pos[0];
      this._lastE = fm.pos[1];
    }

    this._trailT += dt;
    if (this._trailT >= 1.2 && !o.onGround) {
      this._trailT = 0;
      this.trail.push({ n: fm.pos[0], e: fm.pos[1], te: this.te });
      if (this.trail.length > 180) this.trail.shift();
    }
  }
}
