// Dedicated Sailplane 3D Cockpit (ASK 21 / Ventus-2cx) + Home-Cockpit Canopy Yaw String.
//
// Built on the glider's centreline (EYE = [0, 0.64, 0.16]):
//   - Narrow contoured sailplane "mushroom" instrument binnacle for panoramic side/footwell visibility
//   - Six sailplane dials (Winter ASI with MacCready Speed-to-Fly bug, Dual TE/Avg Variometer,
//     Sailplane Altimeter with QNH, Magnetic Compass, Slip/Turn Coordinator, Peak-Memory G-Meter)
//   - High-contrast XC Moving Map & Final-Glide Computer (thermal trail, lift cores, wind vector, L/D, Netto, MC)
//   - Color-matched physical controls from the Build Guide: floor stick + green trim paddle (GP10),
//     left-wall blue Schempp-Hirth airbrake lever + TPU wheel-brake zone, green trim lever,
//     and lower-left yellow T-handle tow release knob (GP11)
//   - Physics-driven red wool Canopy Yaw String taped to the plexiglass (stays visible in Canopy-Only mode!)
import * as THREE from '../vendor/three.module.js';
import { KT, FT } from './fdm.js';

const R2D = 180 / Math.PI;
const D2R = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const S = 256, C = S / 2, HI = 2;

export const EYE = new THREE.Vector3(0, 0.64, 0.16);

const pol = (r, aDeg) => { const a = (aDeg - 90) * D2R; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
function tick(x, a, r0, r1, w, col = '#f4f4f0') {
  const [x0, y0] = pol(r0, a), [x1, y1] = pol(r1, a);
  x.strokeStyle = col; x.lineWidth = w; x.lineCap = 'butt';
  x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
}
function label(x, txt, a, r, size, col = '#f4f4f0', weight = 600) {
  const [px, py] = pol(r, a);
  x.fillStyle = col; x.font = `${weight} ${size}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(txt, px, py + 1);
}
function text(x, txt, px, py, size, col = '#cfcfca', weight = 600) {
  x.fillStyle = col; x.font = `${weight} ${size}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(txt, px, py);
}
function arc(x, a0, a1, r, w, col) {
  x.strokeStyle = col; x.lineWidth = w; x.lineCap = 'butt';
  x.beginPath(); x.arc(C, C, r, (a0 - 90) * D2R, (a1 - 90) * D2R); x.stroke();
}
function needle(x, a, len, tail, w, col = '#ffffff') {
  x.save(); x.translate(C, C); x.rotate(a * D2R);
  x.shadowColor = 'rgba(0,0,0,0.65)'; x.shadowBlur = 4; x.shadowOffsetY = 2;
  x.fillStyle = col;
  x.beginPath(); x.moveTo(-w, tail); x.lineTo(-w * 0.75, -len * 0.76); x.lineTo(0, -len); x.lineTo(w * 0.75, -len * 0.76); x.lineTo(w, tail); x.closePath(); x.fill();
  x.restore();
}
function rimBug(x, a, r, size, col) {
  x.save(); x.translate(C, C); x.rotate(a * D2R);
  x.fillStyle = col;
  x.beginPath(); x.moveTo(0, -r + size); x.lineTo(-size * 0.7, -r - size * 0.5); x.lineTo(size * 0.7, -r - size * 0.5); x.closePath(); x.fill();
  x.restore();
}
function hub(x, r = 9) { x.fillStyle = '#1d1f22'; x.beginPath(); x.arc(C, C, r, 0, 7); x.fill(); x.strokeStyle = '#3c4046'; x.lineWidth = 1.5; x.stroke(); }
function faceBase(x) {
  x.clearRect(0, 0, S, S);
  x.fillStyle = '#0a0b0d'; x.beginPath(); x.arc(C, C, C, 0, 7); x.fill();
  const g = x.createRadialGradient(C, C * 0.7, 10, C, C, C);
  g.addColorStop(0, '#181a1d'); g.addColorStop(1, '#090a0c');
  x.fillStyle = g; x.beginPath(); x.arc(C, C, C - 5, 0, 7); x.fill();
}

class Gauge {
  constructor() {
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = S * HI;
    this.x = this.canvas.getContext('2d');
    this.x.scale(HI, HI);
    this.face = document.createElement('canvas'); this.face.width = this.face.height = S * HI;
    this.fx = this.face.getContext('2d');
    this.fx.scale(HI, HI);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 16;
    this.last = null;
  }
  begin() { this.x.clearRect(0, 0, S, S); this.x.drawImage(this.face, 0, 0, S, S); return this.x; }
  end() { this.tex.needsUpdate = true; }
}

// 1. Airspeed Indicator (Sailplane Winter ASI, GA ASI, or Supersonic Fighter ASI + Mach Digital Drum)
class GliderASI extends Gauge {
  constructor(lim = { vs0: 40, vs1: 40, vno: 97, vne: 151 }, powered = false, jet = false) {
    super();
    this.lim = lim;
    this.powered = powered;
    this.jet = jet;
    this.units = null;
  }
  buildFace(units) {
    this.units = units;
    const metric = units !== 'imperial';
    const k = metric ? KT * 3.6 : 1;
    const vneScaled = (this.lim.vne || 151) * k;
    const vmin = this.jet ? (metric ? 100 : 60) : (metric ? 40 : 20);
    const vmax = this.jet
      ? (metric ? 1600 : 900)
      : metric
        ? (vneScaled > 310 ? 420 : 300)
        : (vneScaled > 165 ? 230 : 160);
    const step = this.jet
      ? (metric ? 100 : 50)
      : metric ? (vmax > 320 ? 20 : 10) : (vmax > 170 ? 10 : 5);
    const lab = this.jet
      ? (metric ? 300 : 150)
      : metric ? (vmax > 320 ? 60 : 40) : (vmax > 170 ? 30 : 20);
    const ang = (v) => -160 + ((Math.max(vmin, Math.min(vmax, v)) - vmin) / (vmax - vmin)) * 320;
    this.ang = ang; this.spdScale = metric ? 3.6 : 1 / KT;
    const x = this.fx; faceBase(x);
    if (this.lim.vfe && this.lim.vfe > this.lim.vs0 + 2) arc(x, ang(this.lim.vs0 * k), ang(this.lim.vfe * k), 100, 6, '#f1f1ec');
    arc(x, ang(this.lim.vs1 * k), ang(this.lim.vno * k), 108, 7, '#2fa24a');
    arc(x, ang(this.lim.vno * k), ang(this.lim.vne * k), 108, 7, '#e0b020');
    tick(x, ang(this.lim.vne * k), 92, 115, 4.5, '#e03a2e');
    const vRef = (this.lim.vs0 || 42) * 1.3 * k;
    rimBug(x, ang(vRef), 102, 7, '#f0c020');
    for (let v = vmin; v <= vmax; v += step) tick(x, ang(v), (v - vmin) % lab === 0 ? 95 : 103, 113, (v - vmin) % lab === 0 ? 2.6 : 1.5);
    for (let v = vmin; v <= vmax; v += lab) label(x, v, ang(v), 75, this.jet ? 14 : 17);
    text(x, 'AIRSPEED', C, C - (this.jet ? 44 : 32), 10, '#9aa0a8', 600);
    text(x, metric ? 'km/h' : 'KNOTS', C, C + 38, 12, '#d0d4da', 600);
    if (this.jet) {
      x.fillStyle = '#070809'; x.fillRect(C - 34, C - 34, 68, 20);
      x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C - 34, C - 34, 68, 20);
    }
    this.last = null;
  }
  draw(iasMs, stfMs, units = 'metric', mach = 0) {
    if (this.units !== units) this.buildFace(units);
    const v = iasMs * this.spdScale, stf = (stfMs || 0) * this.spdScale;
    const mKey = this.jet ? Math.round((mach || 0) * 100) * 50000 : 0;
    const key = Math.round(v * (this.jet ? 1 : 3)) + (this.powered ? 0 : Math.round(stf) * 2000) + mKey;
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    if (this.jet) {
      const mVal = Math.max(0, mach || 0);
      text(x, `M ${mVal.toFixed(2)}`, C, C - 24, 12.5, mVal >= 1.0 ? '#ff7b29' : '#4be374', 700);
    } else if (!this.powered && stfMs > 5) {
      rimBug(x, this.ang(stf), 113, 8, '#ff5b1f'); // MacCready Speed-to-Fly command bug
    }
    needle(x, this.ang(v), 97, 18, 4.2);
    hub(x); this.end();
  }
}

// 2. Dual Total-Energy Variometer (Sailplanes) or Vertical Speed Indicator (Powered GA & Fighter Jets)
class GliderVario extends Gauge {
  constructor(powered = false, jet = false) { super(); this.powered = powered; this.jet = jet; this.units = null; }
  buildFace(units) {
    this.units = units;
    const metric = units !== 'imperial';
    if (this.powered) {
      // Powered VSI: GA +-10 m/s (+-20 x100 fpm) or Fighter Jet +-100 m/s (+-200 x100 fpm)
      const vmax = this.jet ? (metric ? 100 : 200) : (metric ? 10 : 20);
      const step = this.jet ? (metric ? 10 : 20) : (metric ? 1 : 2);
      const lab = this.jet ? (metric ? 20 : 50) : (metric ? 2 : 5);
      const ang = (v) => -90 + (Math.max(-vmax, Math.min(vmax, v)) / vmax) * 155;
      this.ang = ang;
      this.vsScale = metric ? 1 : (60 / FT) / 100; // m/s or hundreds of ft/min
      this.vmax = vmax;
      const x = this.fx; faceBase(x);
      for (let v = -vmax; v <= vmax + 1e-6; v += step) {
        const big = Math.abs(v / lab - Math.round(v / lab)) < 1e-4;
        tick(x, ang(v), big ? 95 : 103, 113, big ? 2.6 : 1.4);
        if (big) label(x, Math.abs(Math.round(v)), ang(v), 75, this.jet ? 14 : 17);
      }
      text(x, 'VERTICAL SPD', C + 8, C - 42, 9.5, '#9aa0a8');
      text(x, metric ? 'm/s' : '100 FT/MIN', C + 52, C - 18, 10, '#cfd3d8');
      text(x, 'UP', C - 14, C - 24, 10, '#46c966');
      text(x, 'DN', C - 14, C + 24, 10, '#e0584c');
      x.fillStyle = '#070809'; x.fillRect(C + 24, C - 4, 70, 24);
      x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C + 24, C - 4, 70, 24);
      this.last = null;
      return;
    }
    const vmax = metric ? 5 : 10, step = metric ? 0.5 : 1, lab = metric ? 1 : 2;
    const ang = (v) => -90 + (Math.max(-vmax, Math.min(vmax, v)) / vmax) * 150;
    this.ang = ang; this.vsScale = metric ? 1 : 1 / KT; this.vmax = vmax;
    const x = this.fx; faceBase(x);
    arc(x, ang(0.2), ang(vmax), 110, 5, 'rgba(47,162,74,0.65)');
    arc(x, ang(-vmax), ang(-1.5), 110, 5, 'rgba(224,58,46,0.55)');
    for (let v = -vmax; v <= vmax + 1e-6; v += step) {
      const big = Math.abs(v / lab - Math.round(v / lab)) < 1e-4;
      tick(x, ang(v), big ? 95 : 103, 113, big ? 2.6 : 1.4);
      if (big) label(x, Math.abs(Math.round(v)), ang(v), 76, 19);
    }
    text(x, 'TOTAL ENERGY', C + 10, C - 42, 9.5, '#9aa0a8');
    text(x, metric ? 'm/s' : 'KNOTS', C + 62, C - 18, 11.5, '#cfd3d8');
    text(x, 'UP', C - 12, C - 24, 10, '#46c966');
    text(x, 'DN', C - 12, C + 24, 10, '#e0584c');
    // Digital Netto sub-window in the clean 3-o'clock sector
    x.fillStyle = '#070809'; x.fillRect(C + 30, C - 4, 62, 24);
    x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C + 30, C - 4, 62, 24);
    this.last = null;
  }
  draw(teMs, avgMs = 0, nettoMs = 0, units = 'metric') {
    if (this.units !== units) this.buildFace(units);
    if (this.powered) {
      const metric = units !== 'imperial';
      const v = teMs * this.vsScale;
      const key = Math.round(v * 15);
      if (key === this.last) return; this.last = key;
      const x = this.begin();
      const disp = metric ? `${teMs >= 0 ? '+' : ''}${teMs.toFixed(1)}` : `${teMs >= 0 ? '+' : ''}${Math.round((teMs * 60 / FT) / 20) * 20}`;
      text(x, disp, C + 59, C + 9, 12.5, teMs > 0.4 ? '#4be374' : teMs < -1.5 ? '#f06b5e' : '#e6e8ec', 700);
      needle(x, this.ang(v), 98, 18, 4.2);
      hub(x); this.end();
      return;
    }
    const v = teMs * this.vsScale, avg = avgMs * this.vsScale, net = nettoMs * this.vsScale;
    const key = Math.round(v * 25) + Math.round(avg * 10) * 1000 + Math.round(net * 10) * 50000;
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    const netStr = (net >= 0 ? '+' : '') + net.toFixed(1);
    text(x, netStr, C + 61, C + 9, 13.5, net > 0.2 ? '#4be374' : net < -1.0 ? '#f06b5e' : '#e6e8ec', 700);
    rimBug(x, this.ang(avg), 112, 8.5, '#f5a623'); // 20s thermal averager bug
    needle(x, this.ang(v), 98, 18, 4.2);
    hub(x); this.end();
  }
}

// 3. Sailplane Altimeter (Metres or Feet + QNH hPa window)
class GliderAlt extends Gauge {
  constructor() { super(); this.units = null; }
  buildFace(units) {
    this.units = units;
    const metric = units !== 'imperial';
    this.altScale = metric ? 1 : 1 / FT;
    const x = this.fx; faceBase(x);
    for (let i = 0; i < 50; i++) tick(x, i * 7.2, i % 5 === 0 ? 95 : 103, 113, i % 5 === 0 ? 2.6 : 1.4);
    for (let i = 0; i < 10; i++) label(x, i, i * 36, 77, 21);
    text(x, 'ALTITUDE', C, C - 46, 9.5, '#9aa0a8');
    text(x, metric ? 'METRES' : 'FEET', C, C - 32, 9.5, '#cfd3d8');
    // Digital readout drum
    x.fillStyle = '#070809'; x.fillRect(C - 38, C + 24, 76, 25);
    x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C - 38, C + 24, 76, 25);
    this.last = null;
  }
  draw(altM, kollsmanPa, units = 'metric') {
    if (this.units !== units) this.buildFace(units);
    const a = altM * this.altScale;
    const hpa = Math.round((kollsmanPa || 101325) / 100);
    const key = Math.round(a) + hpa * 100000;
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    text(x, `${hpa} hPa`, C, C - 18, 10, '#9aa0a8', 600);
    text(x, `${Math.round(a / 5) * 5}`, C, C + 37, 15.5, '#ffffff', 700);
    needle(x, ((a % 10000) / 10000) * 360, 56, 12, 6.5);
    needle(x, ((a % 1000) / 1000) * 360, 98, 18, 3.5);
    hub(x); this.end();
  }
}

// 4. Magnetic Compass Rose
class GliderCompass extends Gauge {
  constructor() { super(); }
  draw(hdgRad) {
    const hdg = ((hdgRad * R2D) % 360 + 360) % 360;
    const key = Math.round(hdg * 4);
    if (key === this.last) return; this.last = key;
    const x = this.x; faceBase(x);
    x.save(); x.translate(C, C); x.rotate(-hdgRad); x.translate(-C, -C);
    const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    for (let d = 0; d < 360; d += 10) tick(x, d, d % 30 === 0 ? 93 : 102, 113, d % 30 === 0 ? 2.6 : 1.5);
    for (let d = 0; d < 360; d += 30) label(x, names[d] || d / 10, d, 72, names[d] ? 24 : 18, names[d] === 'N' ? '#ff5b1f' : '#f4f4f0', 700);
    x.restore();
    x.fillStyle = '#f5a623';
    x.beginPath(); x.moveTo(C, C - 114); x.lineTo(C - 7, C - 95); x.lineTo(C + 7, C - 95); x.closePath(); x.fill();
    x.fillStyle = '#090a0c'; x.beginPath(); x.arc(C, C, 32, 0, 7); x.fill();
    x.strokeStyle = '#34383e'; x.lineWidth = 1.5; x.stroke();
    text(x, String(Math.round(hdg) % 360).padStart(3, '0') + '°', C, C + 1, 20, '#f5a623', 700);
    this.end();
  }
}

// 5. Slip/Skid Ball + Bank/Turn Indicator
class GliderSlipTurn extends Gauge {
  constructor() {
    super();
    const x = this.fx; faceBase(x);
    for (const a of [90, 270, 112, 248]) tick(x, a, 94, 113, 3.6);
    text(x, 'L', C - 76, C + 44, 15, '#f4f4f0', 700);
    text(x, 'R', C + 76, C + 44, 15, '#f4f4f0', 700);
    text(x, 'SLIP · TURN', C, C - 58, 10.5, '#9aa0a8');
    x.strokeStyle = '#dad8ce'; x.lineWidth = 24; x.lineCap = 'round';
    x.beginPath(); x.arc(C, C - 116, 188, (90 - 17) * D2R, (90 + 17) * D2R); x.stroke();
    x.strokeStyle = '#111'; x.lineWidth = 2.4;
    for (const d of [-3.6, 3.6]) {
      const a = (90 + d) * D2R;
      x.beginPath(); x.moveTo(C + 176 * Math.cos(a), C - 116 + 176 * Math.sin(a));
      x.lineTo(C + 200 * Math.cos(a), C - 116 + 200 * Math.sin(a)); x.stroke();
    }
  }
  draw(slipRad, turnRate) {
    const rate = Math.max(-0.14, Math.min(0.14, turnRate || 0));
    const ball = Math.max(-0.27, Math.min(0.27, (slipRad || 0) * 1.65));
    const key = Math.round(rate * 2500) * 1000 + Math.round(ball * 300);
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    const a = (90 - ball * R2D) * D2R;
    x.fillStyle = '#0a0b0d'; x.beginPath(); x.arc(C + 188 * Math.cos(a), C - 116 + 188 * Math.sin(a), 10, 0, 7); x.fill();
    x.save(); x.translate(C, C - 4); x.rotate((rate * R2D / 3) * 20 * D2R);
    x.fillStyle = '#f4f4f0';
    x.fillRect(-88, -2.5, 176, 5);
    x.beginPath(); x.arc(0, 0, 10, 0, 7); x.fill();
    x.fillRect(-2, -28, 4, 25);
    x.restore();
    this.end();
  }
}

// 6. Sailplane Accelerometer (G-Meter, -3g to +6g with max/min memory pointers)
class GliderGMeter extends Gauge {
  constructor() {
    super();
    this.ang = (g) => -135 + ((Math.max(-3, Math.min(6, g)) + 3) / 9) * 270;
    const x = this.fx; faceBase(x);
    arc(x, this.ang(5.3), this.ang(6), 108, 7, '#e03a2e');
    arc(x, this.ang(-3), this.ang(-2.65), 108, 7, '#e03a2e');
    for (let g = -3; g <= 6; g += 0.5) {
      const big = g % 1 === 0;
      tick(x, this.ang(g), big ? 94 : 103, 113, big ? 2.6 : 1.5);
      if (big) label(x, g, this.ang(g), 74, 19);
    }
    text(x, 'G-LOAD', C, C + 48, 12, '#9aa0a8', 600);
    this.maxG = 1; this.minG = 1;
  }
  resetPeaks() { this.maxG = 1; this.minG = 1; this.last = null; }
  draw(gVal) {
    const g = Number.isFinite(gVal) ? gVal : 1;
    if (g > this.maxG) this.maxG = Math.min(6, g);
    if (g < this.minG) this.minG = Math.max(-3, g);
    const key = Math.round(g * 40) + Math.round(this.maxG * 20) * 1000;
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    rimBug(x, this.ang(this.maxG), 112, 7, '#f5a623');
    rimBug(x, this.ang(this.minG), 112, 7, '#6ab0ff');
    needle(x, this.ang(g), 96, 16, 4.4);
    hub(x); this.end();
  }
}

// 6b. Piston Engine RPM Tachometer OR Fighter Turbofan N1% + Afterburner Gauge + Fuel Bar
class EngineTach extends Gauge {
  constructor(rpmMax = 2700, jet = false) {
    super();
    this.rpmMax = rpmMax;
    this.jet = jet;
    if (jet) {
      const vmax = 110;
      this.ang = (n1) => -135 + (Math.max(0, Math.min(vmax, n1)) / vmax) * 270;
      const x = this.fx; faceBase(x);
      arc(x, this.ang(60), this.ang(100), 108, 7, '#2fa24a');
      arc(x, this.ang(100), this.ang(108), 108, 8, '#ff6a1a');
      for (let r = 0; r <= 110; r += 5) {
        const big = r % 20 === 0;
        tick(x, this.ang(r), big ? 94 : 103, 113, big ? 2.6 : 1.4);
        if (big) label(x, r, this.ang(r), 74, 16);
      }
      text(x, 'TURBINE N1 %', C, C - 32, 9.5, '#9aa0a8', 600);
      x.fillStyle = '#070809'; x.fillRect(C - 38, C + 26, 76, 24);
      x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C - 38, C + 26, 76, 24);
      return;
    }
    const vmax = 30; // hundreds of RPM (0..3000)
    this.ang = (r100) => -135 + (Math.max(0, Math.min(vmax, r100)) / vmax) * 270;
    const x = this.fx; faceBase(x);
    arc(x, this.ang(19), this.ang(rpmMax / 100), 108, 7, '#2fa24a');
    tick(x, this.ang(rpmMax / 100), 92, 115, 4.5, '#e03a2e');
    for (let r = 0; r <= 30; r += 1) {
      const big = r % 5 === 0;
      tick(x, this.ang(r), big ? 94 : 103, 113, big ? 2.6 : 1.4);
      if (big) label(x, r, this.ang(r), 74, 18);
    }
    text(x, 'RPM ×100', C, C - 32, 10, '#9aa0a8', 600);
    x.fillStyle = '#070809'; x.fillRect(C - 38, C + 26, 76, 24);
    x.strokeStyle = '#34383e'; x.lineWidth = 1; x.strokeRect(C - 38, C + 26, 76, 24);
  }
  resetPeaks() { this.last = null; }
  draw(rpm, fuelFrac = 1, ab = 0) {
    const r = Math.max(0, rpm || 0);
    const f = clamp(fuelFrac ?? 1, 0, 1);
    const abOn = this.jet && ab > 0.04;
    const key = Math.round(r * (this.jet ? 2 : 0.1)) + Math.round(f * 50) * 1000 + (abOn ? 90000 : 0);
    if (key === this.last) return; this.last = key;
    const x = this.begin();
    if (this.jet) {
      text(x, abOn ? `AB ${Math.round(r)}%` : `${r.toFixed(0)}%`, C, C + 39, 13.5, abOn ? '#ff7b29' : '#ffffff', 700);
      x.fillStyle = '#1b2028'; x.fillRect(C - 34, C + 56, 68, 6);
      x.fillStyle = f < 0.18 ? '#f05448' : '#3ee075';
      x.fillRect(C - 34, C + 56, Math.round(68 * f), 6);
      needle(x, this.ang(r), 96, 16, 4.4, abOn ? '#ff8838' : '#ffffff');
      hub(x); this.end();
      return;
    }
    text(x, `${Math.round(r / 10) * 10}`, C, C + 39, 15, r > this.rpmMax + 40 ? '#f06b5e' : '#ffffff', 700);
    // Fuel quantity bar below digital RPM drum
    x.fillStyle = '#1b2028'; x.fillRect(C - 34, C + 56, 68, 6);
    x.fillStyle = f < 0.18 ? '#f05448' : '#3ee075';
    x.fillRect(C - 34, C + 56, Math.round(68 * f), 6);
    needle(x, this.ang(r / 100), 96, 16, 4.4);
    hub(x); this.end();
  }
}

// 7. Sunlight-Readable XC Glide Computer & GPS Moving Map
class XCComputer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 320 * HI; this.canvas.height = 240 * HI;
    this.x = this.canvas.getContext('2d');
    this.x.scale(HI, HI);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 16;
    this.acc = 0;
  }
  draw(dt, d) {
    this.acc += dt;
    if (this.acc < 0.12) return;
    this.acc = 0;
    const x = this.x, W = 320, H = 240;
    const metric = (d.units || 'metric') !== 'imperial';
    x.fillStyle = '#090c10'; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#232a34'; x.lineWidth = 2; x.strokeRect(1, 1, W - 2, H - 2);

    // Top telemetry ribbon: Home Airfield, Distance, Bearing, Final-Glide Arrival Height
    x.fillStyle = '#11161d'; x.fillRect(2, 2, W - 4, 40);
    x.fillStyle = '#ff5b1f'; x.font = `800 16px ${FONT}`; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(d.ident || 'HOME', 12, 22);
    const distStr = metric ? `${(d.distKm || 0).toFixed(1)} km` : `${(d.dist || 0).toFixed(1)} NM`;
    x.fillStyle = '#f4f4ee'; x.font = `700 15px ${FONT}`;
    x.fillText(`${distStr} · ${String(Math.round(d.brg || 0) % 360).padStart(3, '0')}°`, 76, 22);

    const arrM = d.arrivalM || 0;
    const arrVal = Math.round(metric ? arrM : arrM / FT);
    const arrCol = arrM >= 150 ? '#3ee075' : arrM >= 0 ? '#f5b82e' : '#f05448';
    x.fillStyle = arrCol; x.font = `800 16px ${FONT}`; x.textAlign = 'right';
    x.fillText(`${arrVal >= 0 ? '+' : ''}${arrVal} ${metric ? 'm' : 'ft'}`, W - 12, 22);

    // Moving map area (track-up)
    const mx = W / 2, my = 124, mr = 64;
    x.save();
    x.beginPath(); x.rect(4, 44, W - 8, 148); x.clip();
    // Range rings (3 km & 6 km for gliders/GA, 12 km & 24 km for supersonic fighter jets)
    const maxRangeM = d.jet ? 24000 : 6000;
    const scale = mr / maxRangeM;
    x.strokeStyle = 'rgba(244,244,238,0.10)'; x.lineWidth = 1;
    for (const rk of [maxRangeM * 0.5, maxRangeM]) { x.beginPath(); x.arc(mx, my, rk * scale, 0, 7); x.stroke(); }

    const cs = Math.cos(d.heading || 0), sn = Math.sin(d.heading || 0);
    const toMap = (de, dn) => [mx + (de * cs - dn * sn) * scale, my - (de * sn + dn * cs) * scale];

    // Nearby active thermal cores at current altitude (soft green circles)
    if (d.thermals) {
      for (let i = 0; i < Math.min(d.thermals.length, 10); i++) {
        const th = d.thermals[i];
        const [px, py] = toMap((th.coreE ?? th.topE) - d.e, (th.coreN ?? th.topN) - d.n);
        x.strokeStyle = 'rgba(62, 224, 117, 0.44)'; x.lineWidth = 1.5;
        x.beginPath(); x.arc(px, py, Math.max(4, th.radius * scale * 2.2), 0, 7); x.stroke();
      }
    }

    // FLARM AI Glider Traffic (triangles + relative altitude in meters)
    if (d.traffic) {
      x.font = 'bold 9px ui-monospace, monospace';
      x.textAlign = 'left';
      for (let i = 0; i < d.traffic.length; i++) {
        const tr = d.traffic[i];
        const [px, py] = toMap(tr.e - d.e, tr.n - d.n);
        if (px < 6 || px > W - 6 || py < 46 || py > H - 48) continue;
        const col = tr.threat >= 2 ? '#ff3b30' : tr.threat === 1 ? '#ffb300' : (tr.isPlayer ? '#ff7b47' : '#40d8ff');
        x.save();
        x.translate(px, py);
        x.rotate((tr.hdg || 0) - (d.heading || 0));
        x.fillStyle = col;
        const sz = tr.isPlayer ? 1.25 : 1.0;
        x.beginPath();
        x.moveTo(0, -6 * sz); x.lineTo(4.5 * sz, 5 * sz); x.lineTo(0, 2.5 * sz); x.lineTo(-4.5 * sz, 5 * sz);
        x.closePath(); x.fill();
        x.restore();
        const dAlt = Math.round(tr.dV || 0);
        x.fillStyle = col;
        const tag = tr.isPlayer ? `${String(tr.id || '').slice(0, 6)} ${dAlt >= 0 ? '+' : ''}${dAlt}` : `${dAlt >= 0 ? '+' : ''}${dAlt}`;
        x.fillText(tag, px + 7, py + 3);
      }
    }

    // Runways + extended approach centerline feather for active runway
    if (d.dep) {
      const featherLen = d.jet ? 9000 : 4800;
      const ux = Math.sin(d.dep.heading || 0), uy = Math.cos(d.dep.heading || 0);
      const [tx, ty] = toMap(d.dep.e - d.e, d.dep.n - d.n);
      const [fx, fy] = toMap(d.dep.e - ux * featherLen - d.e, d.dep.n - uy * featherLen - d.n);
      x.save();
      x.strokeStyle = d.autoLand ? 'rgba(56, 214, 107, 0.72)' : 'rgba(245, 243, 236, 0.32)';
      x.lineWidth = d.autoLand ? 1.8 : 1.3;
      x.setLineDash([4, 4]);
      x.beginPath(); x.moveTo(tx, ty); x.lineTo(fx, fy); x.stroke();
      x.restore();
    }
    if (d.runways) {
      x.strokeStyle = '#f4f4ee'; x.lineWidth = 2.5;
      for (const rw of d.runways) {
        const [x0, y0] = toMap(rw.e0 - d.e, rw.n0 - d.n);
        const [x1, y1] = toMap(rw.e1 - d.e, rw.n1 - d.n);
        x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      }
    }

    // Breadcrumb lift/sink trail
    if (d.trail && d.trail.length > 1) {
      for (let i = 1; i < d.trail.length; i++) {
        const p = d.trail[i];
        const [px, py] = toMap(p.e - d.e, p.n - d.n);
        x.fillStyle = p.te > 0.6 ? '#3ee075' : p.te > 0.05 ? '#f5b82e' : '#4a86c8';
        x.beginPath(); x.arc(px, py, 2.3, 0, 7); x.fill();
      }
    }

    // XC Task leg lines & turnpoint cylinders
    if (d.xcTask && d.xcTask.enabled && d.xcTask.waypoints.length) {
      const wps = d.xcTask.waypoints;
      x.strokeStyle = 'rgba(245, 184, 46, 0.72)'; x.lineWidth = 2;
      x.setLineDash([5, 4]);
      x.beginPath();
      x.moveTo(mx, my);
      for (let i = d.xcTask.activeIdx; i < wps.length; i++) {
        const [wx, wy] = toMap(wps[i].e - d.e, wps[i].n - d.n);
        x.lineTo(wx, wy);
      }
      x.stroke();
      x.setLineDash([]);
      for (let i = 0; i < wps.length; i++) {
        const [wx, wy] = toMap(wps[i].e - d.e, wps[i].n - d.n);
        const isAct = i === d.xcTask.activeIdx;
        x.strokeStyle = isAct ? '#3ee075' : 'rgba(245, 184, 46, 0.55)';
        x.lineWidth = isAct ? 2.2 : 1.3;
        x.beginPath(); x.arc(wx, wy, Math.max(6, wps[i].r * scale), 0, 7); x.stroke();
      }
    }

    // Thermal Assistant donut around glider when circling (bright green on strongest lift sector)
    if (d.thermalBins && d.circling) {
      const rIn = 22;
      for (let i = 0; i < 12; i++) {
        const lift = d.thermalBins[i];
        if (Math.abs(lift) < 0.15) continue;
        const a0 = (i / 12) * Math.PI * 2 - (d.heading || 0) - Math.PI / 2 - Math.PI / 12;
        const a1 = a0 + Math.PI / 6;
        const thick = Math.min(11, Math.abs(lift) * 3.2);
        x.strokeStyle = lift > 0 ? 'rgba(62, 224, 117, 0.78)' : 'rgba(74, 134, 200, 0.65)';
        x.lineWidth = thick;
        x.beginPath(); x.arc(mx, my, rIn + thick * 0.5, a0, a1); x.stroke();
      }
    }

    // Glider symbol at center
    x.strokeStyle = '#ff5b1f'; x.lineWidth = 2.4;
    x.beginPath(); x.moveTo(mx - 14, my + 1); x.lineTo(mx + 14, my + 1);
    x.moveTo(mx, my - 9); x.lineTo(mx, my + 10);
    x.moveTo(mx - 5, my + 10); x.lineTo(mx + 5, my + 10); x.stroke();

    // Wind vector badge (top-left of map)
    const wSpd = metric ? Math.round((d.windSpd || 0) * 3.6) : Math.round((d.windSpd || 0) / KT);
    const wRel = ((d.windFrom || 0) * D2R) - (d.heading || 0);
    x.save(); x.translate(28, 68); x.rotate(wRel);
    x.strokeStyle = '#6ec1ff'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(0, -10); x.lineTo(0, 10); x.lineTo(-4, 4); x.moveTo(0, 10); x.lineTo(4, 4); x.stroke();
    x.restore();
    x.fillStyle = '#9ccaff'; x.font = `600 11px ${FONT}`; x.textAlign = 'left';
    x.fillText(`${wSpd} ${metric ? 'km/h' : 'kt'}`, 10, 88);

    // ILS Localizer & Glideslope deviation diamonds when on approach or in Auto-Land
    const showIls = d.ils && d.ils.valid && (d.autoLand || (d.ils.distM < (d.jet ? 14000 : 7500) && d.ils.along < 400));
    if (showIls) {
      const ils = d.ils;
      // Top-right ILS / Auto-Land status tag
      x.fillStyle = d.autoLand ? '#38d66b' : '#f5f3ec';
      x.font = `700 10px ${FONT}`;
      x.textAlign = 'right';
      x.fillText(d.autoLand ? `AUTOLAND · ${d.autoLand}` : `ILS RW${ils.rwy}`, W - 10, 56);

      // Right-hand Vertical Glideslope Scale
      const gx = W - 16, gy0 = 118, gSpan = 42;
      x.fillStyle = 'rgba(11, 14, 19, 0.78)';
      x.fillRect(gx - 7, gy0 - gSpan - 6, 14, gSpan * 2 + 12);
      x.strokeStyle = '#b8b6ae'; x.lineWidth = 1.4;
      x.beginPath(); x.moveTo(gx - 6, gy0); x.lineTo(gx + 6, gy0); x.stroke();
      x.fillStyle = '#85888e';
      for (const dot of [-4, -2, 2, 4]) {
        x.beginPath(); x.arc(gx, gy0 - (dot / 5) * gSpan, 1.6, 0, 7); x.fill();
      }
      const gsY = gy0 - clamp(ils.gsDots || 0, -5, 5) / 5 * gSpan;
      const gsCol = Math.abs(ils.gsDots || 0) < 1.6 ? '#38d66b' : '#ff5b1f';
      x.fillStyle = gsCol;
      x.beginPath();
      x.moveTo(gx, gsY - 5); x.lineTo(gx + 4.5, gsY); x.lineTo(gx, gsY + 5); x.lineTo(gx - 4.5, gsY);
      x.closePath(); x.fill();

      // Bottom Horizontal Localizer Scale
      const lx0 = W / 2, ly = 182, lSpan = 52;
      x.fillStyle = 'rgba(11, 14, 19, 0.78)';
      x.fillRect(lx0 - lSpan - 6, ly - 7, lSpan * 2 + 12, 14);
      x.strokeStyle = '#b8b6ae'; x.lineWidth = 1.4;
      x.beginPath(); x.moveTo(lx0, ly - 6); x.lineTo(lx0, ly + 6); x.stroke();
      x.fillStyle = '#85888e';
      for (const dot of [-4, -2, 2, 4]) {
        x.beginPath(); x.arc(lx0 + (dot / 5) * lSpan, ly, 1.6, 0, 7); x.fill();
      }
      const locX = lx0 + clamp(ils.locDots || 0, -5, 5) / 5 * lSpan;
      const locCol = Math.abs(ils.locDots || 0) < 1.6 ? '#38d66b' : '#ff5b1f';
      x.fillStyle = locCol;
      x.beginPath();
      x.moveTo(locX, ly - 4.5); x.lineTo(locX + 5, ly); x.lineTo(locX, ly + 4.5); x.lineTo(locX - 5, ly);
      x.closePath(); x.fill();
    }
    x.restore();

    // Bottom data boxes: Fighter Jet vs Powered GA vs Sailplane
    x.fillStyle = '#11161d'; x.fillRect(2, 194, W - 4, 44);
    const cells = d.jet
      ? [
          ['N1', d.afterburner > 0.04 ? 'AB!' : `${Math.round(d.rpm || 0)}%`],
          ['MACH', `${(d.mach || 0).toFixed(2)}`],
          ['G', `${(d.gLoad ?? 1).toFixed(1)}G`],
          ['FUEL', `${((d.fuelKg || 0) / 1000).toFixed(1)}t`],
        ]
      : d.powered
        ? [
            ['RPM', `${Math.round((d.rpm || 0) / 10) * 10}`],
            ['THR', `${Math.round((d.throttle || 0) * 100)}%`],
            ['GS', `${Math.round(metric ? (d.gsMs || 0) * 3.6 : d.gs || 0)}`],
            ['FUEL', metric ? `${Math.round((d.fuelKg || 0) / 0.72)}L` : `${((d.fuelKg || 0) / 0.72 / 3.785).toFixed(0)}g`],
          ]
        : [
            ['L/D', `${Math.round(d.ld || 0)}`],
            ['MC', `${(d.mc || 0).toFixed(1)}`],
            ['GS', `${Math.round(metric ? (d.gsMs || 0) * 3.6 : d.gs || 0)}`],
            ['CFG', d.cfgLabel || 'CLEAN'],
          ];
    cells.forEach(([k, val], i) => {
      const cx = 40 + i * 80;
      x.fillStyle = '#7e8794'; x.font = `600 10px ${FONT}`; x.textAlign = 'center';
      x.fillText(k, cx, 205);
      x.fillStyle = '#f4f4ee'; x.font = `700 15px ${FONT}`;
      x.fillText(val, cx, 224);
    });

    this.tex.needsUpdate = true;
  }
}

export function buildCockpit(def = null) {
  const lim = def ? def.limits : undefined;
  const powered = !!(def && def.engine);
  const isJet = !!(powered && def.engine.jet);
  const useYoke = powered && def.cockpit && def.cockpit.controls === 'yoke';
  const useSidestick = def && def.cockpit && def.cockpit.controls === 'sidestick';
  const group = new THREE.Group();
  const interior = new THREE.Group();    // hidden in Canopy-Only Home-Cockpit mode!
  const canopyOverlay = new THREE.Group(); // stays visible in BOTH 3D Cockpit & Canopy-Only modes (Yaw String!)
  group.add(interior, canopyOverlay);

  const binnacleMat = new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.88 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.94 });
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: 0.45 });
  const tubMat = new THREE.MeshStandardMaterial({ color: 0x3b3e42, roughness: 0.92 }); // classic German speckled grey-blue FRP tub
  const steel = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.32, metalness: 0.78 });
  const blueGripMat = new THREE.MeshStandardMaterial({ color: 0x1d74d8, roughness: 0.42 }); // Schempp-Hirth blue airbrake handle
  const greenTrimMat = new THREE.MeshStandardMaterial({ color: 0x2ca84c, roughness: 0.45 }); // Schleicher green trim lever & paddle
  const yellowTowMat = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.40 }); // Tow release yellow knob

  const PZ = -0.45; // distance ahead of origin (EYE is at z = +0.16, so panel is ~0.61 m ahead of pilot's eyes)

  // ---- Contoured Sailplane Instrument Pedestal ("Mushroom")
  const faceShape = new THREE.Shape();
  faceShape.moveTo(-0.14, 0.14);
  faceShape.lineTo(-0.185, 0.31);
  faceShape.quadraticCurveTo(-0.185, 0.455, 0, 0.465);
  faceShape.quadraticCurveTo(0.185, 0.455, 0.185, 0.31);
  faceShape.lineTo(0.14, 0.14);
  faceShape.closePath();

  const binnacleGeo = new THREE.ExtrudeGeometry(faceShape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 4 });
  binnacleGeo.translate(0, 0, PZ - 0.22);
  const binnacle = new THREE.Mesh(binnacleGeo, binnacleMat);
  binnacle.castShadow = binnacle.receiveShadow = true;
  interior.add(binnacle);

  // Pedestal stalk down to cockpit floor
  const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.52, 0.14), darkMat);
  stalk.position.set(0, -0.10, PZ - 0.08);
  interior.add(stalk);

  // Sleek cockpit side sills & composite seat tub
  for (const sd of [-1, 1]) {
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 1.55), tubMat);
    sill.position.set(sd * 0.33, 0.18, -0.05);
    sill.receiveShadow = true;
    interior.add(sill);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 1.8), darkMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.36, -0.05); floor.receiveShadow = true;
  interior.add(floor);
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.64, 0.07), tubMat);
  seatBack.position.set(0, 0.20, 0.48); seatBack.rotation.x = 0.24; seatBack.receiveShadow = true;
  interior.add(seatBack);

  // ---- Mount the 6 Sailplane Dials + XC Glide Computer on the Mushroom Face
  const mats = [];
  const mount = (gauge, px, py, r) => {
    const mat = new THREE.MeshStandardMaterial({ map: gauge.tex, emissive: 0xffffff, emissiveMap: gauge.tex, emissiveIntensity: 0, roughness: 0.32, transparent: true });
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 48), mat);
    m.position.set(px, py, PZ + 0.016);
    const bezel = new THREE.Mesh(new THREE.RingGeometry(r * 0.98, r * 1.11, 48), bezelMat);
    bezel.position.set(px, py, PZ + 0.018);
    interior.add(m, bezel);
    mats.push(mat);
    return gauge;
  };

    // Top row (80 mm primary instruments): ASI · Vario/VSI · Altimeter
    const g = {
      asi:     mount(new GliderASI(lim, powered, isJet), -0.108, 0.382, 0.044),
      vario:   mount(new GliderVario(powered, isJet),     0.000, 0.392, 0.045),
      alt:     mount(new GliderAlt(),                     0.108, 0.382, 0.044),
      // Flanking 57 mm instruments: Compass (left), Slip/Turn (bottom), Engine Tach / N1% or G-Meter (right)
      compass: mount(new GliderCompass(),                -0.118, 0.278, 0.033),
      slip:    mount(new GliderSlipTurn(),                0.000, 0.192, 0.032),
      g:       mount(powered ? new EngineTach(def.engine.rpmMax || 2700, isJet) : new GliderGMeter(), 0.118, 0.278, 0.033),
    };
    const canvasTexList = [g.asi.tex, g.vario.tex, g.alt.tex, g.compass.tex, g.slip.tex, g.g.tex];

  // Center XC Moving Map & Glide Computer Display
  const xc = new XCComputer();
  canvasTexList.push(xc.tex);
  const flushedVersions = new Int32Array(canvasTexList.length).fill(-1);
  const xcMat = new THREE.MeshStandardMaterial({ map: xc.tex, emissive: 0xffffff, emissiveMap: xc.tex, emissiveIntensity: 0.55, roughness: 0.35 });
  const xcMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.088), xcMat);
  xcMesh.position.set(0, 0.285, PZ + 0.017);
  const xcFrame = new THREE.Mesh(new THREE.BoxGeometry(0.126, 0.096, 0.008), bezelMat);
  xcFrame.position.set(0, 0.285, PZ + 0.012);
  interior.add(xcFrame, xcMesh);

  // ---- Physical Cockpit Controls (matching Selim's Build Guide Stage 1 & 2!)
  // 1. Center Control Stick + Green Spring-Trim Paddle (GP10)
  const stickPivot = new THREE.Group();
  if (isJet && useSidestick) {
    stickPivot.position.set(0.275, 0.02, -0.16);
    stickPivot.scale.setScalar(0.55);
  } else {
    stickPivot.position.set(0, -0.35, -0.10);
  }
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.42, 12), steel);
  rod.position.y = 0.21;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.016, 0.115, 14), bezelMat);
  grip.position.y = 0.45; grip.rotation.x = -0.12;
  const trimPaddle = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.034, 0.012), greenTrimMat);
  trimPaddle.position.set(0, 0.42, 0.022);
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.062, 0.05, 16), darkMat);
  boot.position.y = 0.025;
  stickPivot.add(rod, grip, trimPaddle, boot);
  stickPivot.visible = !useYoke;
  interior.add(stickPivot);

  // 1b. General Aviation Control Yoke (for Cessna 152/172/182 & Piper PA-28)
  const yokeGroup = new THREE.Group();
  yokeGroup.position.set(0, 0.215, -0.15);
  const yokeShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.30, 14), steel);
  yokeShaft.rotation.x = Math.PI / 2;
  yokeShaft.position.z = -0.14;
  const yokeWheel = new THREE.Group();
  yokeWheel.position.z = 0.02;
  const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.022, 0.020), bezelMat);
  const centerPad = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.040, 0.026), darkMat);
  yokeWheel.add(crossBar, centerPad);
  for (const sd of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.105, 12), bezelMat);
    horn.position.set(sd * 0.10, 0.036, 0.008);
    horn.rotation.z = -sd * 0.12;
    yokeWheel.add(horn);
  }
  yokeGroup.add(yokeShaft, yokeWheel);
  yokeGroup.visible = useYoke;
  interior.add(yokeGroup);

  // 2. Left-Wall Blue Schempp-Hirth Airbrake Handle (Sailplane) or Black/Red Throttle Quadrant (Powered GA)
  const airbrakeSlide = new THREE.Group();
  airbrakeSlide.position.set(-0.295, 0.14, -0.22);
  const abRail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 10), steel);
  abRail.rotation.x = Math.PI / 2;
  interior.add(abRail);
  abRail.position.set(-0.295, 0.11, -0.14);
  const abArm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.065, 0.028), steel);
  const abGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.095, 14), powered ? bezelMat : blueGripMat);
  abGrip.rotation.z = Math.PI / 2; abGrip.position.set(0.032, 0.038, 0);
  airbrakeSlide.add(abArm, abGrip);
  interior.add(airbrakeSlide);

  // Mixture vernier knob on Powered GA panel
  const mixMat = new THREE.MeshStandardMaterial({ color: 0xd93226, roughness: 0.42 });
  const mixKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.024, 16), mixMat);
  mixKnob.rotation.x = Math.PI / 2;
  mixKnob.position.set(0.095, 0.172, PZ + 0.026);
  mixKnob.visible = powered && !isJet;
  interior.add(mixKnob);

  // 3. Left-Wall Green Trim Lever
  const trimLever = new THREE.Group();
  trimLever.position.set(-0.275, 0.06, -0.08);
  const trKnob = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.032), greenTrimMat);
  trimLever.add(trKnob);
  interior.add(trimLever);

  // 4. Lower-Left Panel Yellow Tow-Release T-Knob (GP11)
  const towKnob = new THREE.Group();
  towKnob.position.set(-0.095, 0.172, PZ + 0.024);
  const towStem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.05, 10), steel);
  towStem.rotation.x = Math.PI / 2; towStem.position.z = -0.015;
  const towBall = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.014, 0.022, 18), yellowTowMat);
  towBall.rotation.x = Math.PI / 2; towBall.position.z = 0.012;
  towKnob.add(towStem, towBall);
  towKnob.visible = !powered;
  interior.add(towKnob);

  // ---- Canopy Plexiglass Red Wool Yaw String (Visible in BOTH 3D Cockpit & Canopy-Only Home Cockpit!)
  // Taped at the bottom, streaming UP and aft along the curved canopy in the airflow:
  // If the nose yaws left (right sideslip, beta > 0 -> air hits right cheek), airflow pushes the top of the yarn LEFT (-x)
  // -> pilot steps on the RIGHT rudder ("step on the head of the string / away from the tail of the string")!
  const yawAnchor = new THREE.Group();
  yawAnchor.position.set(0, EYE.y - 0.055, EYE.z - 0.56);
  yawAnchor.rotation.x = 0.42; // lies along the sloped forward canopy
  const tape = new THREE.Mesh(new THREE.PlaneGeometry(0.016, 0.009), new THREE.MeshBasicMaterial({ color: 0xeeece4, transparent: true, opacity: 0.88, side: THREE.DoubleSide }));
  yawAnchor.add(tape);

  const YAW_PTS = 9;
  const yawCoords = new Float32Array(YAW_PTS * 3);
  const yawGeo = new THREE.BufferGeometry();
  yawGeo.setAttribute('position', new THREE.BufferAttribute(yawCoords, 3));
  const yawMat = new THREE.LineBasicMaterial({ color: 0xff3b28, linewidth: 2 });
  const yawLine = new THREE.Line(yawGeo, yawMat);
  yawAnchor.add(yawLine);
  yawAnchor.visible = !powered;
  canopyOverlay.add(yawAnchor);

  let phase = 0, stringAng = 0, towPullAnim = 0;

  return {
    group, interior, canopyOverlay, gauges: g,
    // Pre-upload any dirty 2D CanvasTextures before FBO render passes start to prevent mid-pass Metal encoder flushes
    flushTextures(renderer) {
      if (!renderer || !renderer.initTexture) return;
      for (let i = 0; i < canvasTexList.length; i++) {
        const tex = canvasTexList[i];
        if (tex.version > 0 && tex.version !== flushedVersions[i]) {
          flushedVersions[i] = tex.version;
          renderer.initTexture(tex);
        }
      }
    },
    triggerTowPull() { towPullAnim = 1.0; },
    setCanopyOnly(only) {
      interior.visible = !only;
      canopyOverlay.visible = true;
    },
    update(dt, fm, d, night, exposure = 1) {
      const o = fm.out, c = fm.ctl;
      const ind = d.ind || o;
      const units = d.units || 'metric';

      // Update fluttering Canopy Yaw String at 60 Hz even in Canopy-Only mode
      // Airflow from right (beta > 0) blows yarn tip to the LEFT (-x); in zero airspeed on ground it droops slightly
      const airFlow = Math.min(1, o.ias / 12);
      const flutter = airFlow * Math.sin(performance.now() * 0.032) * (0.012 + 0.035 * (d.turb || 0));
      const targetAng = clamp(-o.beta * 2.35 * airFlow + flutter, -0.82, 0.82);
      stringAng += (targetAng - stringAng) * Math.min(1, dt * 16);
      const len = 0.105;
      for (let i = 0; i < YAW_PTS; i++) {
        const f = i / (YAW_PTS - 1);
        const bend = stringAng * Math.pow(f, 1.35);
        yawCoords[i * 3] = Math.sin(bend) * len * f;
        yawCoords[i * 3 + 1] = Math.cos(bend) * len * f;
        yawCoords[i * 3 + 2] = 0.002;
      }
      yawGeo.attributes.position.needsUpdate = true;

      if (!interior.visible) return;

      phase ^= 1;
      g.vario.draw(powered ? ind.vsInd : (d.te ?? ind.vsInd), d.varioAvg || 0, d.netto || 0, units);
      if (phase) {
        g.asi.draw(ind.ias, d.stf || 0, units, o.mach || 0);
        g.alt.draw(ind.altInd, fm.kollsman, units);
        g.compass.draw(ind.compass ?? o.heading);
      } else {
        g.slip.draw(ind.slip, ind.turnRate);
        if (powered) {
          const fuelMax = (fm.def.mass && fm.def.mass.fuelMax) || 100;
          g.g.draw(o.rpm, fm.fuel / fuelMax, o.afterburner || 0);
        } else {
          g.g.draw(o.gLoad);
        }
      }
      xc.draw(dt, d);

      const glow = 0.03 + (0.42 * night) / exposure;
      for (const m of mats) m.emissiveIntensity = glow;
      xcMat.emissiveIntensity = Math.min(0.62, 0.82 / exposure);

      // Animate physical cockpit controls (Stick or Yoke + Airbrake or Throttle)
      stickPivot.rotation.set(c.pitch * 0.28, 0, -c.roll * 0.28);
      yokeGroup.position.z = -0.15 + c.pitch * 0.045;
      yokeWheel.rotation.z = -c.roll * 0.85;
      trimPaddle.rotation.x = d.trimHeld ? -0.32 : 0;
      if (powered) {
        airbrakeSlide.position.z = -0.05 - clamp(c.throttle || 0, 0, 1) * 0.19;
      } else {
        const abTravel = clamp(c.spoiler || 0, 0, 1);
        airbrakeSlide.position.z = -0.24 + abTravel * 0.19 + (c.brakeL || 0) * 0.025;
      }
      trimLever.position.z = -0.08 + clamp(c.trim || 0, -1, 1) * 0.065;
      if (d.towPull) towPullAnim = 1.0;
      else towPullAnim = Math.max(0, towPullAnim - dt * 3.5);
      towKnob.position.z = PZ + 0.024 + towPullAnim * 0.032;
    },
  };
}
