// Coupled ILS Approach, Pattern Entry, Crosswind De-Crab, Closed-Loop Flare & Rollout
// for all 21 aircraft (7 Sailplanes, 9 Small Piston Props & Taildraggers, 5 Fighter Jets).
// Pure math & 240 Hz flight-control laws — no DOM or Three.js dependencies.

import { KT, D2R } from './fdm.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrapPi = (a) => {
  let r = (a + Math.PI) % TAU;
  if (r < 0) r += TAU;
  return r - Math.PI;
};
const wrap2Pi = (a) => ((a % TAU) + TAU) % TAU;

export function runwayAimDist(dep) {
  return Math.min(250, Math.max(85, (dep.length || 1000) * 0.22));
}

export function computeIlsDeviation(fm, dep) {
  if (!fm || !dep) return { valid: false };
  const o = fm.out, def = fm.def;
  const powered = !!(def.engine && (o.firing || o.rpm > (def.engine.jet ? 40 : 450)) && !(fm.fx && fm.fx.engineFail));
  const gsDeg = powered ? 3.0 : 3.6;
  const aim = runwayAimDist(dep);
  const L = Math.max(dep.length || 1000, 1);
  const aimElev = dep.elev + ((dep.farElev ?? dep.elev) - dep.elev) * (aim / L);

  const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
  const rx = uy, ry = -ux; // right of runway centerline in (east, north)
  const de = fm.pos[1] - dep.e, dn = fm.pos[0] - dep.n;
  const along = de * ux + dn * uy; // < 0 before threshold, 0 at threshold, +aim at touchdown zone
  const cross = de * rx + dn * ry; // > 0 right of centerline

  const distToAim = Math.max(25, aim - along);
  const gsAlt = aimElev + distToAim * Math.tan(gsDeg * D2R);
  const altErr = gsAlt - o.alt; // > 0 means aircraft is below glideslope (glidepath above aircraft)

  // Localizer aerial sits 300 m beyond the far runway end; needle positive = centerline is to your right
  const locDist = Math.max(250, (L + 300) - along);
  const locDeg = Math.atan2(-cross, locDist) / D2R;
  const locDots = clamp(locDeg / 0.5, -5, 5);

  // Glideslope aerial sits at aimpoint; needle positive = glidepath is above you
  const actualDeg = Math.atan2(o.alt - aimElev, distToAim) / D2R;
  const gsErrDeg = gsDeg - actualDeg;
  const gsDots = clamp(gsErrDeg / 0.14, -5, 5);

  const latAngle = Math.abs(Math.atan2(cross, Math.max(80, -along)));
  const valid = along < L + 120 && along > -22000 && (along > -250 || latAngle < 42 * D2R);

  return {
    valid,
    rwy: dep.id,
    heading: dep.heading,
    ux, uy, rx, ry,
    aim, aimElev,
    along, cross,
    distM: Math.max(0, -along),
    distToAim,
    gsDeg, gsAlt, altErr,
    locDots, gsDots,
  };
}

export class AutoLand {
  constructor() {
    this.active = false;
    this.phase = 'OFF'; // 'OFF' | 'PATTERN' | 'FINAL' | 'FLARE' | 'ROLLOUT'
    this.dep = null;
    this.thetaI = 0;
    this.elevI = 0;
    this.rollI = 0;
    this.rudI = 0;
    this.thrI = 0;
    this.spoilI = 0;
    this.rolloutT = 0;
    this.tdVs = 0;
    this.lowEnergyWarned = false;
    this.onPhaseChange = null;
    this.onComplete = null;
    this.onLowEnergy = null;
  }

  _setPhase(next) {
    if (this.phase === next) return;
    this.phase = next;
    if (this.onPhaseChange) this.onPhaseChange(next, this.dep);
  }

  engage(fm, dep) {
    if (!fm || !dep) return { ok: false, reason: 'No active runway' };
    const o = fm.out;
    if (o.onGround && o.gs < 2.5) {
      return { ok: false, reason: 'Take off first or select Final launch' };
    }
    this.dep = dep;
    this.active = true;
    this.thetaI = o.pitch;
    this.elevI = fm.ctl.pitch;
    this.rollI = 0;
    this.rudI = 0;
    this.thrI = fm.ctl.throttle;
    this.spoilI = fm.ctl.spoiler || 0;
    this.rolloutT = 0;
    this.tdVs = 0;
    this.lowEnergyWarned = false;
    fm.ctl.park = false;

    const ils = computeIlsDeviation(fm, dep);
    const def = fm.def;
    const isJet = !!(def.engine && def.engine.jet);
    const powered = !!(def.engine && !(fm.fx && fm.fx.engineFail));
    const hWheel = o.agl - def.gear.rest;

    if (o.onGround) {
      this.phase = 'ROLLOUT';
    } else if (ils.along > -220 && ils.along < dep.length * 0.65 && Math.abs(ils.cross) < 35 && hWheel < (isJet ? 8.0 : 5.5)) {
      this.phase = 'FLARE';
    } else if (this._canCaptureFinal(fm, ils, powered, isJet)) {
      this.phase = 'FINAL';
    } else {
      this.phase = 'PATTERN';
    }
    return { ok: true, phase: this.phase, rwy: dep.id, distM: Math.hypot(fm.pos[1] - dep.e, fm.pos[0] - dep.n) };
  }

  disengage(fm) {
    if (!this.active) return;
    this.active = false;
    this.phase = 'OFF';
    if (!fm) return;
    const o = fm.out, c = fm.ctl, C = fm.def.controls;
    if (!o.onGround && C && C.trim) {
      const p = c.pitch;
      const travel = p >= 0 ? C.elevUp : C.elevDown;
      c.trim = clamp(c.trim + (p * travel) / C.trim, -1, 1);
      c.pitch = 0;
      c.roll = 0;
      c.yaw = 0;
      c.brakeL = 0;
      c.brakeR = 0;
    }
  }

  _canCaptureFinal(fm, ils, powered, isJet) {
    if (ils.along > -50) return false;
    const latLimit = Math.max(95, -ils.along * 0.42);
    if (Math.abs(ils.cross) > latLimit) return false;
    const hdgErr = Math.abs(wrapPi(fm.out.heading - ils.heading));
    if (hdgErr > 72 * D2R) return false;
    const excessAlt = fm.out.alt - ils.gsAlt;
    const maxExcess = powered
      ? Math.max(isJet ? 420 : 260, -ils.along * (isJet ? 0.075 : 0.065))
      : Math.max(190, -ils.along * 0.085);
    return excessAlt < maxExcess;
  }

  step(dt, fm, terrainHeightAt = null) {
    if (!this.active || !fm || !this.dep) return;
    if (fm.crashed) {
      this.active = false;
      this.phase = 'OFF';
      return;
    }

    const o = fm.out, c = fm.ctl, w = fm.w, def = fm.def, dep = this.dep;
    const hasEngine = !!def.engine;
    const powered = !!(hasEngine && (o.firing || o.rpm > (def.engine.jet ? 38 : 420)) && !(fm.fx && fm.fx.engineFail));
    const isJet = !!(powered && def.engine.jet);
    const tail = !!(def.gear && def.gear.tailwheel);
    const Lnd = (def.handbook && def.handbook.landing) || {};

    const vApp = Lnd.kias ? Lnd.kias * KT : (hasEngine ? def.limits.vs0 * 1.32 * KT : 94 / 3.6);
    const vPattern = isJet ? vApp * 1.28 : vApp * 1.20;
    const vfe = ((def.limits && def.limits.vfe) ? def.limits.vfe : def.limits.vs1 * 1.85) * KT;
    const flapLand = def.wing.flap ? (Lnd.flaps ?? 1.0) : 0;

    const ils = computeIlsDeviation(fm, dep);
    const hWheel = o.agl - def.gear.rest;

    // ---- Phase transitions
    if (o.onGround) {
      if (this.phase !== 'ROLLOUT') {
        this.tdVs = o.touchdownVs || Math.max(0, fm.vel[2]);
        this.rolloutT = 0;
        this._setPhase('ROLLOUT');
      }
    } else if (this.phase === 'ROLLOUT') {
      // Bounced slightly: stay gentle in flare if significant bounce
      if (hWheel > 1.2) this._setPhase('FLARE');
    } else {
      const flareH = isJet ? 13.5 : (hasEngine ? 5.8 : 4.6);
      if ((this.phase === 'FINAL' || this.phase === 'FLARE') && ils.along > (isJet ? -420 : -260) && hWheel <= flareH) {
        this._setPhase('FLARE');
      } else if (this.phase === 'PATTERN' && this._canCaptureFinal(fm, ils, powered, isJet)) {
        this.spoilI = c.spoiler || 0.35;
        this._setPhase('FINAL');
      } else if ((this.phase === 'FINAL' || this.phase === 'FLARE') && ils.along > dep.length * 0.62 && hWheel > 14 && powered) {
        // Missed approach / balked landing: climb back into pattern for clean re-intercept
        this._setPhase('PATTERN');
      }
    }

    // Sailplane / dead-stick low-energy check (once per approach)
    if (!powered && !o.onGround && !this.lowEnergyWarned && this.phase !== 'FLARE') {
      const homeDist = Math.hypot(fm.pos[1] - dep.e, fm.pos[0] - dep.n);
      const bestLd = (def.polar && def.polar.ldMax) ? def.polar.ldMax : (hasEngine ? 9.5 : 34);
      const minNeed = homeDist / (bestLd * 0.92);
      if (o.alt < dep.elev + minNeed - 45 && homeDist > 900) {
        this.lowEnergyWarned = true;
        if (this.onLowEnergy) this.onLowEnergy(dep);
      }
    }

    // =========================================================================
    // PHASE 4: ROLLOUT (Aerodynamic braking, centerline tracking, full stop)
    // =========================================================================
    if (this.phase === 'ROLLOUT') {
      this.rolloutT += dt;
      c.gear = 1;
      if (!hasEngine) {
        c.spoiler = 1.0;
        c.throttle = 1.0; // sailplane airbrake handle full aft
        if (def.wing.flap) c.flaps = def.wing.flap.min ?? 0; // dump flap camber lift & nose-down moment
      } else if (isJet) {
        c.throttle = 0;
        c.spoiler = Math.min(1, (c.spoiler || 0) + 2.2 * dt); // deploy dorsal speedbrake on rollout
      } else {
        c.throttle = 0;
        c.spoiler = 0;
        if (o.gs < vApp * 0.72) c.flaps = 0; // dump flap lift onto main wheels
      }

      // Pitch: taildraggers & monowheel sailplanes hold aft stick; tricycle gear lowers nosewheel smoothly
      if (tail) {
        c.pitch = clamp(0.68 - 0.4 * w[1], 0.25, 0.92);
      } else if (hasEngine) {
        const pe = def.gear.restPitch - o.pitch;
        c.pitch = clamp(2.4 * pe - 0.85 * w[1], -0.35, 0.35);
      } else {
        c.pitch = clamp(0.46 - 0.55 * w[1], 0.15, 0.75);
      }

      // Keep wings level against crosswind (full into-wind stick authority for monowheel sailplanes)
      this.rollI = clamp(this.rollI - (hasEngine ? 1.8 : 5.0) * o.roll * dt, -0.95, 0.95);
      c.roll = clamp(-(hasEngine ? 3.4 : 9.0) * o.roll - (hasEngine ? 0.7 : 1.15) * w[0] + this.rollI, -1, 1);

      // Steer along runway centerline
      const look = Math.max(22, o.gs * 2.8);
      const cut = clamp(Math.atan2(-ils.cross, look), -18 * D2R, 18 * D2R);
      const hdgCmd = wrap2Pi(ils.heading + cut);
      const he = wrapPi(hdgCmd - o.heading);
      this.rudI = clamp(this.rudI + (hasEngine ? 1.2 : 2.8) * he * dt, -0.75, 0.75);
      c.yaw = clamp((!hasEngine ? 5.2 : (tail ? 3.8 : 2.8)) * he - (tail ? 1.45 : 0.95) * w[2] + this.rudI, -1, 1);

      // Progressive braking with taildragger anti-nose-over & sailplane monowheel load protection
      const maxBrk = !hasEngine ? 0.62 : (tail ? 0.56 : (isJet ? 0.88 : 0.78));
      let brk = clamp(this.rolloutT / 1.0, 0.18, 1.0) * maxBrk;
      if (tail && o.pitch < def.gear.restPitch * 0.62) {
        brk *= clamp(o.pitch / Math.max(0.04, def.gear.restPitch * 0.62), 0, 1);
      } else if (!hasEngine && o.pitch < -0.032) {
        brk *= 0.40;
      }
      c.brakeL = brk;
      c.brakeR = brk;

      if (o.gs < 0.35 && this.rolloutT > 0.8) {
        c.brakeL = 0;
        c.brakeR = 0;
        c.park = true;
        c.pitch = 0;
        c.roll = 0;
        c.yaw = 0;
        if (isJet) c.spoiler = 0;
        if (!hasEngine) { c.spoiler = 0; c.throttle = 0; }
        const doneRwy = dep.id;
        const doneVs = this.tdVs;
        this.active = false;
        this.phase = 'OFF';
        if (this.onComplete) this.onComplete({ rwy: doneRwy, tdVs: doneVs });
      }
      return;
    }

    c.brakeL = 0;
    c.brakeR = 0;
    c.park = false;

    // =========================================================================
    // PHASE 1: PATTERN (Teardrop / Base Entry to Final Approach Gate)
    // =========================================================================
    if (this.phase === 'PATTERN') {
      const gateBack = isJet ? 5400 : (hasEngine ? 3100 : 2600);
      const rTurn = clamp((o.tas * o.tas) / (9.81 * Math.tan(24 * D2R)), 340, isJet ? 2200 : 880);
      let wpE, wpN;
      if (ils.along > -gateBack * 0.65) {
        // Aircraft is abeam/downwind or too close & high: fly offset downwind leg to turn smoothly outside gate
        const side = Math.abs(ils.cross) > 120 ? Math.sign(ils.cross) : 1;
        const offsetCross = side * Math.max(Math.abs(ils.cross), rTurn * 1.45);
        wpE = dep.e - ils.ux * (gateBack + rTurn * 0.5) + ils.rx * offsetCross;
        wpN = dep.n - ils.uy * (gateBack + rTurn * 0.5) + ils.ry * offsetCross;
      } else {
        // Outbound beyond gate: steer smoothly onto extended centerline
        const targetAlong = Math.min(-750, ils.along + clamp(Math.abs(ils.cross) * 1.7 + 1000, 1000, 3400));
        wpE = dep.e + ils.ux * targetAlong;
        wpN = dep.n + ils.uy * targetAlong;
      }

      const brgToWp = wrap2Pi(Math.atan2(wpE - fm.pos[1], wpN - fm.pos[0]));
      let gateAlt = ils.aimElev + (gateBack + ils.aim) * Math.tan(ils.gsDeg * D2R);
      if (terrainHeightAt) {
        const se1 = fm.pos[1] + Math.sin(o.heading) * 1200, sn1 = fm.pos[0] + Math.cos(o.heading) * 1200;
        const se2 = fm.pos[1] + Math.sin(o.heading) * 2500, sn2 = fm.pos[0] + Math.cos(o.heading) * 2500;
        const tMax = Math.max(terrainHeightAt(fm.pos[1], fm.pos[0]), terrainHeightAt(se1, sn1), terrainHeightAt(se2, sn2));
        if (Number.isFinite(tMax)) gateAlt = Math.max(gateAlt, tMax + (isJet ? 360 : 230));
      }

      const distGate = Math.hypot(wpE - fm.pos[1], wpN - fm.pos[0]);
      if (o.ias < Math.min(vfe * 0.95, isJet ? 225 * KT : vfe * 0.95) && distGate < 8500) {
        c.gear = 1;
        if (def.wing.flap) c.flaps = Math.max(c.flaps, Math.min(0.5, flapLand));
      }

      this._flyLateralTrack(dt, fm, brgToWp, 26 * D2R);
      if (powered) {
        const vsCmd = clamp(0.18 * (gateAlt - o.alt), isJet ? -16 : -6.5, isJet ? 16 : 5.5);
        this._flyPitchVs(dt, fm, vsCmd, isJet ? 0.28 : 0.24);
        this._flyAutoThrottle(dt, fm, vPattern, vsCmd, isJet);
      } else {
        const vBest = ((def.polar && def.polar.vBestKmh) ? def.polar.vBestKmh / 3.6 : vPattern);
        this._flyPitchSpeed(dt, fm, vBest);
        const excess = o.alt - (gateAlt + distGate / 26);
        const wantSp = excess > 45 ? clamp((excess - 45) * 0.012, 0, 0.85) : 0;
        c.spoiler += clamp(wantSp - (c.spoiler || 0), -1.2 * dt, 1.2 * dt);
        if (!hasEngine) c.throttle = c.spoiler;
      }
      return;
    }

    // =========================================================================
    // PHASE 2: FINAL (Coupled Localizer + Glideslope + Crosswind Crab)
    // =========================================================================
    c.gear = 1;
    if (def.wing.flap) {
      if (o.ias < vfe * 0.88 && ils.along > -5800) c.flaps = flapLand;
      else if (o.ias < vfe * 0.96) c.flaps = Math.max(c.flaps, Math.min(0.5, flapLand));
    }

    if (this.phase === 'FINAL') {
      const tauLat = clamp(ils.distToAim / Math.max(o.gs, 18) * 0.36, 3.6, 9.2);
      const cutAngle = clamp(Math.atan2(-ils.cross, Math.max(130, o.gs * tauLat)), -35 * D2R, 35 * D2R);
      const vCross = fm.vel[1] * ils.rx + fm.vel[0] * ils.ry;
      const vCrossCmd = Math.max(o.gs, 16) * Math.sin(cutAngle);
      const windCross = vCross - o.tas * Math.sin(wrapPi(o.heading - ils.heading));
      const sinCrab = clamp((vCrossCmd - windCross) / Math.max(o.tas, 16), -0.65, 0.65);
      const hdgCmd = wrap2Pi(ils.heading + Math.asin(sinCrab));

      const maxBank = (hWheel < 24 ? 12 : 24) * D2R;
      this._flyLateralHeading(dt, fm, hdgCmd, maxBank);

      const vTarget = clamp(vApp + Math.max(0, (-ils.along - 2400) * 0.004), vApp, vPattern);
      const vsNom = -Math.max(o.gs, vApp * 0.82) * Math.tan(ils.gsDeg * D2R);

      if (powered) {
        const vsCmd = clamp(vsNom + 0.25 * ils.altErr, isJet ? -13 : -7.5, 3.5);
        this._flyPitchVs(dt, fm, vsCmd, isJet ? 0.28 : 0.24);
        this._flyAutoThrottle(dt, fm, vTarget, vsCmd, isJet);
      } else {
        this._flyPitchSpeed(dt, fm, vTarget);
        const highErr = -ils.altErr; // > 0 when above glideslope
        if (highErr < -18) {
          c.spoiler = Math.max(0, (c.spoiler || 0) - 1.5 * dt);
        } else {
          this.spoilI = clamp(this.spoilI + 0.012 * highErr * dt, 0, 1);
          const spCmd = clamp(this.spoilI + 0.034 * highErr + 0.14 * (o.vs - vsNom), 0, 1);
          c.spoiler += clamp(spCmd - (c.spoiler || 0), -1.5 * dt, 1.5 * dt);
        }
        if (!hasEngine) c.throttle = c.spoiler;
      }
      return;
    }

    // =========================================================================
    // PHASE 3: FLARE (Exponential Sink Decay, Throttle Retard & Crosswind De-Crab)
    // =========================================================================
    if (this.phase === 'FLARE') {
      const h = Math.max(0, hWheel);
      const vsCmd = -clamp((isJet ? 0.55 : 0.42) + (isJet ? 0.23 : 0.34) * h, 0.38, 3.8);
      const maxPitch = tail
        ? def.gear.restPitch + 0.025
        : (isJet ? Math.max(13.8, Lnd.flarePitch ?? 13.8) * D2R : 11.2 * D2R);

      const vsErr = vsCmd - o.vs;
      const vGain = clamp((isJet ? 76 : 55) / Math.max(o.tas, 18), isJet ? 0.58 : 0.35, 1.25);
      this.thetaI = clamp(this.thetaI + (isJet ? 0.032 : 0.024) * vGain * vsErr * dt, -0.08, maxPitch);
      const thetaCmd = clamp(this.thetaI + (isJet ? 0.048 : 0.038) * vGain * vsErr, -0.08, maxPitch);
      const pe = thetaCmd - o.pitch;
      this.elevI = clamp(this.elevI + 1.5 * pe * dt, -0.9, 0.95);
      c.pitch = clamp(4.8 * pe - 1.05 * w[1] + this.elevI, -1, 1);

      if (powered) {
        if (isJet) {
          if (h > 2.4) {
            this._flyAutoThrottle(dt, fm, vApp, vsCmd, true);
          } else {
            const thrCeil = clamp((h - 0.15) / 2.25, 0, 1) * Math.min(this.thrI, 0.62);
            c.throttle = Math.min(c.throttle, thrCeil);
            c.spoiler = 0;
          }
        } else if (h < 4.6) {
          c.throttle = Math.max(0, c.throttle - 0.65 * dt);
        }
      } else {
        const minFlSp = Math.max(c.spoiler || 0, 0.52);
        c.spoiler += clamp(minFlSp - (c.spoiler || 0), -1.4 * dt, 1.4 * dt);
        if (!hasEngine) c.throttle = c.spoiler;
      }

      // Lateral: track centerline & smoothly de-crab below 2.8 m wheel height
      const vCross = fm.vel[1] * ils.rx + fm.vel[0] * ils.ry;
      const vCrossCmd = clamp(-ils.cross * 0.38, -5.0, 5.0);
      const decrab = clamp(1 - h / 2.8, 0, 1);

      if (decrab < 0.05) {
        const windCross = vCross - o.tas * Math.sin(wrapPi(o.heading - ils.heading));
        const sinCrab = clamp((vCrossCmd - windCross) / Math.max(o.tas, 16), -0.45, 0.45);
        this._flyLateralHeading(dt, fm, wrap2Pi(ils.heading + Math.asin(sinCrab)), 9 * D2R);
      } else {
        // Align nose with runway centerline via rudder while holding gentle wing-low against drift
        const bankCmd = clamp(-0.045 * (vCross - vCrossCmd), -5.5 * D2R, 5.5 * D2R);
        const be = bankCmd - o.roll;
        this.rollI = clamp(this.rollI + 0.5 * be * dt, -0.4, 0.4);
        c.roll = clamp(2.4 * be - 0.55 * w[0] + this.rollI, -1, 1);

        const hdgErrRwy = wrapPi(ils.heading - o.heading);
        c.yaw = clamp(decrab * (2.6 * hdgErrRwy - 0.85 * w[2]) + (1 - decrab) * (2.8 * o.beta - 0.4 * w[2]), -1, 1);
      }
    }
  }

  _flyPitchVs(dt, fm, vsCmd, maxThetaUp) {
    const o = fm.out, c = fm.ctl, w = fm.w;
    const vGain = clamp(68 / Math.max(o.tas, 22), 0.25, 1.15);
    const err = vsCmd - o.vs;
    this.thetaI = clamp(this.thetaI + 0.010 * vGain * err * dt, -0.22, maxThetaUp);
    const thetaCmd = clamp(this.thetaI + 0.020 * vGain * err, -0.22, maxThetaUp);
    const pe = thetaCmd - o.pitch;
    this.elevI = clamp(this.elevI + 1.3 * pe * dt, -0.95, 0.95);
    c.pitch = clamp(4.2 * pe - 0.95 * w[1] + this.elevI, -1, 1);
  }

  _flyPitchSpeed(dt, fm, iasTarget) {
    const o = fm.out, c = fm.ctl, w = fm.w;
    const err = o.ias - iasTarget; // fast -> pitch up
    this.thetaI = clamp(this.thetaI + 0.0055 * err * dt, -0.26, 0.24);
    const thetaCmd = clamp(this.thetaI + 0.016 * err, -0.26, 0.24);
    const pe = thetaCmd - o.pitch;
    this.elevI = clamp(this.elevI + 1.25 * pe * dt, -0.95, 0.95);
    c.pitch = clamp(4.0 * pe - 0.9 * w[1] + this.elevI, -1, 1);
  }

  _flyAutoThrottle(dt, fm, iasTarget, vsCmd, isJet) {
    const o = fm.out, c = fm.ctl;
    const maxThr = isJet ? 0.82 : 1.0;
    const spdErr = iasTarget - o.ias;
    this.thrI = clamp(this.thrI + (isJet ? 0.014 : 0.022) * spdErr * dt, 0, maxThr);
    c.throttle = clamp(this.thrI + (isJet ? 0.040 : 0.052) * spdErr + 0.012 * vsCmd, 0, maxThr);
    if (isJet) {
      const wantSb = o.ias > iasTarget + 6 ? clamp((o.ias - iasTarget - 4) * 0.10, 0, 0.9) : 0;
      c.spoiler += clamp(wantSb - (c.spoiler || 0), -1.8 * dt, 1.8 * dt);
    } else {
      c.spoiler = 0;
    }
  }

  _flyLateralTrack(dt, fm, targetBrg, maxBank) {
    const o = fm.out;
    const drift = o.gs > 8 ? wrapPi(o.track - o.heading) : 0;
    const hdgCmd = wrap2Pi(targetBrg - clamp(drift, -28 * D2R, 28 * D2R));
    this._flyLateralHeading(dt, fm, hdgCmd, maxBank);
  }

  _flyLateralHeading(dt, fm, hdgCmd, maxBank) {
    const o = fm.out, c = fm.ctl, w = fm.w;
    const he = wrapPi(hdgCmd - o.heading);
    const bankCmd = clamp(1.55 * he, -maxBank, maxBank);
    const be = bankCmd - o.roll;
    this.rollI = clamp(this.rollI + 0.5 * be * dt, -0.5, 0.5);
    c.roll = clamp(2.3 * be - 0.52 * w[0] + this.rollI, -1, 1);
    this.rudI = clamp(this.rudI + 2.5 * o.beta * dt, -1, 1);
    c.yaw = clamp(3.0 * o.beta + this.rudI - 0.4 * w[2], -1, 1);
  }
}
