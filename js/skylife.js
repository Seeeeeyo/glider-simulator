// Living Sky & Airport Environment:
//   1. AI Soaring Glider Gaggles circling in active thermals + FLARM collision radar
//   2. Alpine Soaring Birds (hawks/eagles) riding the strongest thermal cores
//   3. 3D Animated Runway Windsock reacting to live wind direction, speed & gusts
//   4. FAI-compliant .IGC Flight Recorder (1 Hz B-records, one-click export)
import * as THREE from '../vendor/three.module.js';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function makeAiGliderMesh(tipColor) {
  const g = new THREE.Group();
  const white = new THREE.MeshBasicMaterial({ color: 0xf7f8fa });
  const canopyMat = new THREE.MeshBasicMaterial({ color: 0x1d2b3a });
  const accent = new THREE.MeshBasicMaterial({ color: tipColor });

  // Sleek tapered fuselage (aligned with -Z nose forward)
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 6.8, 8), white);
  fuse.rotation.x = Math.PI / 2;
  fuse.scale.set(0.85, 1.0, 1.0);
  g.add(fuse);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.30, 8, 6), white);
  nose.scale.set(0.88, 0.92, 2.4);
  nose.position.set(0, -0.02, -3.2);
  g.add(nose);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), canopyMat);
  canopy.scale.set(0.82, 0.72, 2.2);
  canopy.position.set(0, 0.14, -1.9);
  g.add(canopy);

  // 17.5 m high-aspect sailplane wing with gentle dihedral
  for (const sd of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.10, 0.72), white);
    wing.position.set(sd * 4.3, 0.22, -0.5);
    wing.rotation.z = sd * 0.055;
    wing.rotation.y = -sd * 0.02;
    g.add(wing);

    // High-visibility painted wingtip + winglet
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.09, 0.48), accent);
    tip.position.set(sd * 8.65, 0.46, -0.42);
    tip.rotation.z = sd * 0.055;
    g.add(tip);

    const wl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.34), accent);
    wl.position.set(sd * 9.05, 0.66, -0.36);
    wl.rotation.z = -sd * 0.18;
    g.add(wl);
  }

  // Swept T-tail
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.25, 0.85), white);
  fin.position.set(0, 0.65, 3.15);
  fin.rotation.x = -0.22;
  g.add(fin);

  const stab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.07, 0.44), white);
  stab.position.set(0, 1.24, 3.35);
  g.add(stab);

  return g;
}

function makeBirdMesh() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x1c1a18, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.75, 5), mat);
  body.rotation.x = -Math.PI / 2;
  g.add(body);

  const wingL = new THREE.Group();
  const wMeshL = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.34), mat);
  wMeshL.rotation.x = -Math.PI / 2;
  wMeshL.position.set(-0.52, 0, 0);
  wingL.add(wMeshL);

  const wingR = new THREE.Group();
  const wMeshR = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.34), mat);
  wMeshR.rotation.x = -Math.PI / 2;
  wMeshR.position.set(0.52, 0, 0);
  wingR.add(wMeshR);

  g.add(wingL, wingR);
  g.userData = { wingL, wingR };
  return g;
}

function makeWindsock() {
  const root = new THREE.Group();
  const poleMat = new THREE.MeshBasicMaterial({ color: 0xd8dce0 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 6.2, 8), poleMat);
  pole.position.y = 3.1;
  root.add(pole);

  const swivel = new THREE.Group();
  swivel.position.y = 6.05;
  root.add(swivel);

  // 5 alternating international-orange & white fabric rings
  const segs = [];
  const orange = new THREE.MeshBasicMaterial({ color: 0xf05223, side: THREE.DoubleSide });
  const white = new THREE.MeshBasicMaterial({ color: 0xf4f5f7, side: THREE.DoubleSide });
  let parent = swivel;
  for (let i = 0; i < 5; i++) {
    const pivot = new THREE.Group();
    if (i > 0) pivot.position.z = 0.56;
    const r0 = 0.36 - i * 0.045;
    const r1 = 0.36 - (i + 1) * 0.045;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 0.58, 10, 1, true), i % 2 === 0 ? orange : white);
    cyl.rotation.x = Math.PI / 2;
    cyl.position.z = 0.29;
    pivot.add(cyl);
    parent.add(pivot);
    segs.push(pivot);
    parent = pivot;
  }
  root.userData = { swivel, segs };
  return root;
}

const TIP_COLORS = [0xe83b2c, 0x2277e8, 0xf29f1d, 0x1ea85c, 0xc938a8, 0x1ca3c7];
const CALLSIGNS = ['HB-3412', 'D-8194', 'F-CJLA', 'OE-5620', 'HB-2907', 'D-K402'];

export class SkyLife {
  constructor(worldScene) {
    this.group = new THREE.Group();
    worldScene.add(this.group);

    this.gliders = [];
    for (let i = 0; i < 6; i++) {
      const mesh = makeAiGliderMesh(TIP_COLORS[i % TIP_COLORS.length]);
      mesh.visible = false;
      this.group.add(mesh);
      this.gliders.push({
        id: CALLSIGNS[i],
        mesh,
        e: 0, n: 0, alt: 0, hdg: 0, roll: 0, pitch: 0,
        phase: i * 1.13,
        dir: i % 2 === 0 ? 1 : -1, // clockwise or counter-clockwise thermal turn
        radius: 105 + (i % 3) * 28,
        speed: 25 + (i % 3) * 1.6,
        altOffset: -180 + i * 85,
        visible: false,
      });
    }

    this.birds = [];
    for (let i = 0; i < 12; i++) {
      const mesh = makeBirdMesh();
      mesh.visible = false;
      this.group.add(mesh);
      this.birds.push({
        mesh,
        thermalIdx: Math.floor(i / 4),
        phase: (i % 4) * (Math.PI / 2) + i * 0.37,
        radius: 36 + (i % 4) * 14,
        altOff: -90 + (i % 4) * 48,
        dir: i % 2 === 0 ? 1 : -1,
      });
    }

    this.windsock = makeWindsock();
    this.windsock.visible = false;
    this.group.add(this.windsock);
    this.sockPos = null;

    this.traffic = [];      // exported to cockpit XC map & HUD
    this.flarmAlert = null; // closest threatening glider (< 480 m, ±130 m alt)
    this.livePlanes = [];   // real-world aircraft from OpenSky Network (dead-reckoned between polls)
    this._liveMeshes = [];
    for (let i = 0; i < 8; i++) {
      const m = makeAiGliderMesh(0x30c8ff);
      m.visible = false;
      this.group.add(m);
      this._liveMeshes.push(m);
    }
    this._livePollT = 0;
    this._liveBusy = false;
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._t = 0;
  }

  async _pollOpenSky(geo) {
    if (!geo || this._liveBusy) return;
    this._liveBusy = true;
    try {
      const d = 0.35;
      const url = `https://opensky-network.org/api/states/all?lamin=${(geo.lat0 - d).toFixed(3)}&lamax=${(geo.lat0 + d).toFixed(3)}&lomin=${(geo.lon0 - d).toFixed(3)}&lomax=${(geo.lon0 + d).toFixed(3)}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const j = await res.json();
      const list = [];
      for (const s of j.states || []) {
        const lon = s[5], lat = s[6], alt = s[13] ?? s[7], spd = s[9] || 35, hdgDeg = s[10] || 0;
        const onGnd = s[8];
        if (onGnd || lat == null || lon == null || alt == null || alt > 8500) continue;
        const n = (lat - geo.lat0) * 111320;
        const e = (lon - geo.lon0) * 111320 * Math.cos(geo.lat0 * D2R);
        list.push({
          id: String(s[1] || s[0] || 'LIVE').trim() || 'LIVE',
          e, n, alt, spd, hdg: hdgDeg * D2R,
        });
        if (list.length >= 8) break;
      }
      this.livePlanes = list;
    } catch (err) {
      // silent fallback when offline or OpenSky anonymous rate-limit reached
    } finally {
      this._liveBusy = false;
    }
  }

  setRunway(dep, terrain) {
    if (!dep) { this.sockPos = null; this.windsock.visible = false; return; }
    // Place windsock 48 m to the right of the departure threshold
    const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
    const rx = uy, ry = -ux;
    const se = dep.e + ux * 95 + rx * 48;
    const sn = dep.n + uy * 95 + ry * 48;
    const sh = terrain ? terrain.heightAt(se, sn) : dep.elev;
    this.sockPos = { e: se, n: sn, h: sh };
    this.windsock.visible = true;
  }

  update(dt, cam, fm, thermals, air, terrain, geo = null) {
    this._t += dt;
    this.traffic.length = 0;
    this.flarmAlert = null;
    if (geo) {
      this._livePollT -= dt;
      if (this._livePollT <= 0) {
        this._livePollT = 28;
        this._pollOpenSky(geo);
      }
    }

    const myE = fm ? fm.pos[1] : cam.e;
    const myN = fm ? fm.pos[0] : cam.n;
    const myAlt = fm ? -fm.pos[2] : cam.u;

    // 1. Update 3D Runway Windsock
    if (this.sockPos && air && air.w) {
      const sp = this.sockPos;
      if (terrain) sp.h = terrain.heightAt(sp.e, sp.n);
      this.windsock.position.set(sp.e - cam.e, sp.h - cam.u, -(sp.n - cam.n));
      const mw = air.meanWind(sp.h + 8);
      const spd = mw.spd;
      // Blowing toward downwind direction (e = mw.e, n = mw.n -> world +x = e, -z = n)
      const windToHdg = Math.atan2(mw.e, mw.n);
      const gustOsc = Math.sin(this._t * 3.1) * 0.08 + Math.sin(this._t * 7.3) * 0.04;
      const { swivel, segs } = this.windsock.userData;
      // Local +Z of sock points downwind when rotated by PI - windToHdg around Y
      swivel.rotation.y = Math.PI - windToHdg + gustOsc;
      // Inflate sock proportionally to wind speed (0 kt = drooping 72 deg down, 15+ kt = nearly horizontal)
      const fill = clamp(spd / 7.5, 0, 1);
      const droop = (1 - fill) * 1.15;
      for (let i = 0; i < segs.length; i++) {
        const wave = Math.sin(this._t * (5.5 + spd * 0.9) - i * 0.85) * (0.04 + 0.05 * fill);
        segs[i].rotation.x = (i === 0 ? droop : droop * 0.16) + wave;
        segs[i].rotation.y = Math.cos(this._t * (4.2 + spd * 0.7) - i * 0.9) * (0.05 + 0.04 * fill);
      }
    }

    // 2. Update AI Soaring Glider Gaggles & FLARM Radar
    const thList = thermals || [];
    let bestThreatScore = Infinity;

    for (let i = 0; i < this.gliders.length; i++) {
      const g = this.gliders[i];
      const th = thList.length ? thList[i % thList.length] : null;
      if (!th) {
        g.mesh.visible = false;
        g.visible = false;
        continue;
      }

      const omega = (g.speed / g.radius) * g.dir;
      g.phase += omega * dt;

      const cx = th.coreE ?? th.topE;
      const cn = th.coreN ?? th.topN;
      const ge = cx + Math.cos(g.phase) * g.radius;
      const gn = cn + Math.sin(g.phase) * g.radius;

      // Climb inside thermal and gracefully cycle between mid-layer and cloud base
      const minAlt = Math.max((th.groundElev || 500) + 280, (terrain ? terrain.heightAt(ge, gn) : 500) + 220);
      const maxAlt = Math.max(minAlt + 350, (th.topAlt || 2400) - 90);
      const spanAlt = Math.max(200, maxAlt - minAlt);
      const climbFrac = (((this._t * 0.0045) + (i * 0.19)) % 1);
      const gAlt = minAlt + climbFrac * spanAlt;

      // Heading tangent to circular orbit (dE = -R sin(p) * omega, dN = R cos(p) * omega)
      const vE = -Math.sin(g.phase) * g.dir;
      const vN = Math.cos(g.phase) * g.dir;
      g.hdg = (Math.atan2(vE, vN) + Math.PI * 2) % (Math.PI * 2);
      g.roll = g.dir * 0.56; // ~32 deg coordinated thermal bank
      g.pitch = 0.04;
      g.e = ge; g.n = gn; g.alt = gAlt;

      const dx = ge - cam.e, dy = gAlt - cam.u, dz = -(gn - cam.n);
      const distCam = Math.hypot(dx, dy, dz);
      g.mesh.visible = distCam < 14000;
      g.visible = g.mesh.visible;
      if (g.mesh.visible) {
        g.mesh.position.set(dx, dy, dz);
        this._euler.set(g.pitch, -g.hdg, -g.roll);
        g.mesh.quaternion.setFromEuler(this._euler);
      }

      const dH = Math.hypot(ge - myE, gn - myN);
      const dV = gAlt - myAlt;
      const d3 = Math.hypot(dH, dV);
      const threat = dH < 480 && Math.abs(dV) < 130 ? (dH < 220 && Math.abs(dV) < 60 ? 2 : 1) : 0;

      this.traffic.push({ id: g.id, e: ge, n: gn, alt: gAlt, hdg: g.hdg, dH, dV, threat });
      if (threat > 0 && d3 < bestThreatScore) {
        bestThreatScore = d3;
        this.flarmAlert = { id: g.id, dist: Math.round(dH), dAlt: Math.round(dV), level: threat };
      }
    }

    // 3. Update Soaring Birds in the strongest 3 thermals
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      const th = thList.length ? thList[b.thermalIdx % thList.length] : null;
      if (!th) { b.mesh.visible = false; continue; }

      b.phase += (0.34 * b.dir) * dt;
      const cx = th.coreE ?? th.topE;
      const cn = th.coreN ?? th.topN;
      const be = cx + Math.cos(b.phase) * b.radius;
      const bn = cn + Math.sin(b.phase) * b.radius;
      const bAlt = clamp(myAlt + b.altOff, (th.groundElev || 400) + 120, (th.topAlt || 2400) - 80);

      const dx = be - cam.e, dy = bAlt - cam.u, dz = -(bn - cam.n);
      const dCam = Math.hypot(dx, dy, dz);
      b.mesh.visible = dCam < 3800;
      if (b.mesh.visible) {
        b.mesh.position.set(dx, dy, dz);
        const hdg = Math.atan2(-Math.sin(b.phase) * b.dir, Math.cos(b.phase) * b.dir);
        this._euler.set(0.03, -hdg, -b.dir * 0.48);
        b.mesh.quaternion.setFromEuler(this._euler);
        // Occasional gentle wingbeat between soaring glides
        const beat = Math.max(0, Math.sin(this._t * 1.1 + i * 1.7) - 0.65) * 3.0;
        const flap = Math.sin(this._t * 11 + i) * 0.35 * beat + 0.08;
        b.mesh.userData.wingL.rotation.z = -flap;
        b.mesh.userData.wingR.rotation.z = flap;
      }
    }

    // 4. Dead-reckon & display real-world live OpenSky aircraft
    for (let i = 0; i < this._liveMeshes.length; i++) {
      const m = this._liveMeshes[i];
      const p = this.livePlanes[i];
      if (!p) { m.visible = false; continue; }
      p.e += Math.sin(p.hdg) * p.spd * dt;
      p.n += Math.cos(p.hdg) * p.spd * dt;
      const dx = p.e - cam.e, dy = p.alt - cam.u, dz = -(p.n - cam.n);
      const dCam = Math.hypot(dx, dy, dz);
      m.visible = dCam < 24000;
      if (m.visible) {
        m.position.set(dx, dy, dz);
        this._euler.set(0, -p.hdg, 0);
        m.quaternion.setFromEuler(this._euler);
      }
      const dH = Math.hypot(p.e - myE, p.n - myN);
      const dV = p.alt - myAlt;
      const threat = dH < 600 && Math.abs(dV) < 160 ? 1 : 0;
      this.traffic.push({ id: p.id, e: p.e, n: p.n, alt: p.alt, hdg: p.hdg, dH, dV, threat, live: true });
    }
  }

  dispose() {
    this.group.traverse((m) => {
      if (m.geometry) m.geometry.dispose();
      if (m.material) m.material.dispose();
    });
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}

// FAI-compliant .IGC Flight Logger (records 1 Hz B-records & downloads standard .igc file)
export class IgcLogger {
  constructor() {
    this.records = [];
    this.acc = 0;
    this.meta = { pilot: 'Cayley Pilot', glider: 'ASK 21', site: 'LSGS', date: new Date() };
  }

  reset(meta = {}) {
    this.records.length = 0;
    this.acc = 0;
    this.meta = { ...this.meta, ...meta, date: new Date() };
  }

  _fmtCoord(deg, isLat) {
    const abs = Math.abs(deg);
    const d = Math.floor(abs);
    const m = Math.round((abs - d) * 60000);
    const dStr = String(d).padStart(isLat ? 2 : 3, '0');
    const mStr = String(Math.min(59999, m)).padStart(5, '0');
    const hem = isLat ? (deg >= 0 ? 'N' : 'S') : (deg >= 0 ? 'E' : 'W');
    return `${dStr}${mStr}${hem}`;
  }

  tick(dt, geo, fm, simDate) {
    if (!geo || !fm) return;
    this.acc += dt;
    if (this.acc < 1.0) return;
    this.acc -= 1.0;
    const d = simDate || new Date();
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    const lat = geo.lat(fm.pos[0]);
    const lon = geo.lon(fm.pos[1]);
    const alt = Math.max(0, Math.min(99999, Math.round(-fm.pos[2])));
    const aStr = String(alt).padStart(5, '0');
    this.records.push(`B${hh}${mm}${ss}${this._fmtCoord(lat, true)}${this._fmtCoord(lon, false)}A${aStr}${aStr}`);
  }

  download() {
    if (this.records.length < 2) return false;
    const d = this.meta.date || new Date();
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yy = String(d.getUTCFullYear()).slice(-2);
    const lines = [
      'AXCG001CAYLEY GLIDER SIMULATOR',
      `HFDTE${dd}${mo}${yy}`,
      `HFPLTPILOTINCHARGE:${this.meta.pilot}`,
      `HFGTYGLIDERTYPE:${this.meta.glider}`,
      `HFSITSITE:${this.meta.site}`,
      ...this.records,
    ];
    const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `glider-${this.meta.site}-${yy}${mo}${dd}.igc`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  }
}
