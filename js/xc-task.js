// Cross-Country (XC) Racing Tasks, 3D Turnpoint Cylinders & Thermal Assistant:
//   - Generates a scenic 3-turnpoint FAI triangle around any airfield or world location
//   - Renders a translucent glowing 3D cylinder in the sky at the active turnpoint
//   - Tracks turnpoint captures, elapsed task time, distance remaining & task speed (km/h)
//   - Computes a 12-sector Thermal Assistant donut showing which side of a turn has peak lift
import * as THREE from '../vendor/three.module.js';

export class XcTask {
  constructor(worldScene) {
    this.group = new THREE.Group();
    worldScene.add(this.group);

    this.enabled = false;
    this.waypoints = [];    // [{ name, e, n, r }]
    this.activeIdx = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.totalDistM = 0;
    this.completedDistM = 0;
    this.onCapture = null;

    // Thermal Assistant: 12 angular heading bins (30 deg each) holding smoothed TE lift
    this.thermalBins = new Float32Array(12);
    this.circling = false;
    this._turnAccum = 0;
    this._lastHdg = null;

    // 3D translucent turnpoint cylinder + top beacon ring
    const cylGeo = new THREE.CylinderGeometry(500, 500, 3200, 32, 1, true);
    const cylMat = new THREE.MeshBasicMaterial({
      color: 0x3ee075, transparent: true, opacity: 0.14,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.cyl = new THREE.Mesh(cylGeo, cylMat);
    this.cyl.visible = false;
    this.group.add(this.cyl);

    const ringGeo = new THREE.RingGeometry(480, 525, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6bffa3, transparent: true, opacity: 0.55,
      side: THREE.DoubleSide, depthWrite: false,
    });
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  // Build a ~30 km FAI soaring triangle oriented along the valley / departure heading
  generate(dep, siteName = 'Home') {
    if (!dep) return;
    const hdg = dep.heading || 0;
    const leg1 = 9500;
    const leg2 = 10500;
    const pt = (dist, angle) => ({
      e: dep.e + Math.sin(angle) * dist,
      n: dep.n + Math.cos(angle) * dist,
    });
    const tp1 = pt(leg1, hdg + 0.15);
    const tp2 = pt(leg2, hdg + 1.15);
    const fin = { e: dep.e, n: dep.n };
    this.waypoints = [
      { name: 'TP1 Ridge', e: tp1.e, n: tp1.n, r: 500 },
      { name: 'TP2 Valley', e: tp2.e, n: tp2.n, r: 500 },
      { name: `${siteName} Finish`, e: fin.e, n: fin.n, r: 650 },
    ];
    this.activeIdx = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.completedDistM = 0;
    this.totalDistM =
      Math.hypot(tp1.e - dep.e, tp1.n - dep.n) +
      Math.hypot(tp2.e - tp1.e, tp2.n - tp1.n) +
      Math.hypot(fin.e - tp2.e, fin.n - tp2.n);
    this.thermalBins.fill(0);
    this._turnAccum = 0;
    this._lastHdg = null;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (!this.enabled) {
      this.cyl.visible = false;
      this.ring.visible = false;
    } else if (!this.startedAt) {
      this.startedAt = performance.now();
    }
    return this.enabled;
  }

  update(dt, cam, fm, te, terrain) {
    // Update Thermal Assistant heading bins even when XC task display is off
    if (fm && !fm.out.onGround && dt > 0) {
      const hdg = fm.out.heading || 0;
      if (this._lastHdg !== null) {
        let dh = hdg - this._lastHdg;
        while (dh > Math.PI) dh -= 2 * Math.PI;
        while (dh < -Math.PI) dh += 2 * Math.PI;
        this._turnAccum += Math.abs(dh);
      }
      this._lastHdg = hdg;
      this._turnAccum = Math.max(0, this._turnAccum - 0.18 * dt);
      this.circling = Math.abs(fm.out.roll || 0) > 0.24 || this._turnAccum > 1.2;

      const bin = ((Math.floor(((hdg / (2 * Math.PI)) * 12) + 0.5) % 12) + 12) % 12;
      this.thermalBins[bin] += (te - this.thermalBins[bin]) * Math.min(1, dt * 3.5);
      // Gently decay all bins so stale lift fades out
      const decay = Math.exp(-dt / 28);
      for (let i = 0; i < 12; i++) if (i !== bin) this.thermalBins[i] *= decay;
    }

    if (!this.enabled || !this.waypoints.length || !fm) {
      this.cyl.visible = false;
      this.ring.visible = false;
      return;
    }

    if (!this.startedAt && !fm.out.onGround) this.startedAt = performance.now();

    const wp = this.waypoints[this.activeIdx];
    if (!wp) {
      this.cyl.visible = false;
      this.ring.visible = false;
      return;
    }

    const de = wp.e - fm.pos[1], dn = wp.n - fm.pos[0];
    const dist = Math.hypot(de, dn);

    if (dist <= wp.r && !this.finishedAt) {
      if (this.activeIdx < this.waypoints.length - 1) {
        this.activeIdx++;
        if (this.onCapture) this.onCapture(wp.name, this.waypoints[this.activeIdx].name, false);
      } else {
        this.finishedAt = performance.now();
        const hrs = Math.max(0.001, (this.finishedAt - (this.startedAt || this.finishedAt)) / 3600000);
        const avgKmh = Math.round((this.totalDistM / 1000) / hrs);
        if (this.onCapture) this.onCapture(wp.name, `${avgKmh} km/h task speed`, true);
      }
    }

    // Position glowing 3D turnpoint cylinder in camera-relative world coordinates
    const activeWp = this.waypoints[this.activeIdx];
    if (activeWp && !this.finishedAt) {
      const gh = terrain ? terrain.heightAt(activeWp.e, activeWp.n) : 500;
      const sx = activeWp.r / 500;
      this.cyl.scale.set(sx, 1, sx);
      this.cyl.position.set(activeWp.e - cam.e, gh + 1500 - cam.u, -(activeWp.n - cam.n));
      this.cyl.visible = true;

      this.ring.scale.set(sx, sx, 1);
      this.ring.position.set(activeWp.e - cam.e, Math.max(gh + 600, -fm.pos[2]) - cam.u, -(activeWp.n - cam.n));
      this.ring.visible = true;
    } else {
      this.cyl.visible = false;
      this.ring.visible = false;
    }
  }

  getHudSummary(fm) {
    if (!this.enabled || !this.waypoints.length || !fm) return null;
    if (this.finishedAt) {
      const hrs = Math.max(0.001, (this.finishedAt - (this.startedAt || this.finishedAt)) / 3600000);
      return { label: `Task Done · ${Math.round((this.totalDistM / 1000) / hrs)} km/h` };
    }
    const wp = this.waypoints[this.activeIdx];
    const distKm = (Math.hypot(wp.e - fm.pos[1], wp.n - fm.pos[0]) / 1000).toFixed(1);
    return { label: `${wp.name} ${distKm}km` };
  }

  dispose() {
    this.cyl.geometry.dispose();
    this.cyl.material.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
  }
}
