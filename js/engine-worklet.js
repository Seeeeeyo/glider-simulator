// Every sound is synthesised here, sample by sample, from the physics:
// laminar & turbulent canopy airflow, Schempp-Hirth airbrake roar, electronic
// Total-Energy audio variometer, tow-release latch clunk, wheel rumble, stall
// buffet/reed, rain, and (for AI towplane fly-bys) 4-cylinder engine & prop.
class SVF {
  constructor() { this.low = 0; this.band = 0; }
  run(x, f, q) {
    this.low += f * this.band;
    const high = x - this.low - q * this.band;
    this.band += f * high;
    return this.band;
  }
}

class FlightSound extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = {
      rpm: 0, load: 0, firing: 0, speed: 0, interior: 1, roll: 0, stall: 0, flap: 0,
      rain: 0, starter: 0, doppler: 1, turb: 0, distance: 1, scrape: 0,
      cylinders: 4, blades: 2, jet: 0, afterburner: 0,
      spoiler: 0, te: 0, varioOn: 1, stfMode: 0, stfErr: 0, circling: 0, slip: 0, gStress: 0, flarm: 0,
    };
    this.s = { ...this.p };
    this.port.onmessage = (e) => {
      if (e.data.touch) { this.chirp = Math.min(1, e.data.touch); this.thump = Math.min(1, e.data.touch * 1.2); }
      else if (e.data.clunk) { this.latch = Math.min(1.2, e.data.clunk); this.thump = Math.max(this.thump, 0.75 * e.data.clunk); }
      else {
        if (e.data.afterburner > 0.08 && this.p.afterburner <= 0.08) {
          this.thump = Math.max(this.thump, 0.95);
        }
        Object.assign(this.p, e.data);
      }
    };
    this.crank = 0; this.cyl = 0; this.exc = 0;
    this.cylAmp = [1.0, 0.84, 0.95, 0.78, 0.91, 0.86];
    this.r1 = new SVF(); this.r2 = new SVF(); this.r3 = new SVF(); this.mech = new SVF();
    this.windL = new SVF(); this.windR = new SVF(); this.brkF = new SVF();
    this.rumble = new SVF(); this.gnd = new SVF(); this.chirpF = new SVF(); this.latchF = new SVF();
    this.lpL = 0; this.lpR = 0; this.lp2L = 0; this.lp2R = 0;
    this.horn = 0; this.flapPh = 0; this.startPh = 0; this.thumpPh = 0;
    this.chirp = 0; this.thump = 0; this.latch = 0; this.rainLp = 0; this.slow = 0; this.bump = 0;
    this.hornEnv = 0; this.flapEnv = 0;
    this.varioPh = 0; this.varioCadence = 0; this.varioEnv = 0;
    this.flarmPh = 0; this.flarmCad = 0; this.creakEnv = 0;
    this.jetPh1 = 0; this.jetPh2 = 0;
    this.jetLow = new SVF(); this.jetMid = new SVF(); this.jetAb = new SVF();
  }
  process(_, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0];
    const sr = sampleRate, p = this.p, s = this.s, n = L.length;
    const rpm0 = s.rpm;
    for (const k in p) s[k] += (p[k] - s[k]) * 0.2;
    const TWO_PI = Math.PI * 2;
    const pulseDecay = Math.exp(-1 / (sr * 0.0035));
    const fz = (hz) => 2 * Math.sin(Math.PI * Math.min(hz, sr * 0.22) / sr);
    const f1 = fz(92 * s.doppler), f2 = fz(215 * s.doppler), f3 = fz(470 * s.doppler), fm = fz(1400);
    const V = s.speed;
    const slipBoost = 1 + Math.min(0.65, s.slip * 2.8);
    const fw = fz((240 + 13.5 * V) * (1 + Math.min(0.35, s.slip * 1.4))), fbrk = fz(185 + 6 * V), frum = fz(105), fg = fz(70), fc = fz(1150), flat = fz(1850);
    const windGain = Math.min(1.35, (V / 58) * (V / 58)) * (0.22 + 0.16 * (1 - s.interior)) * slipBoost;
    const spoilerGain = s.spoiler * Math.min(1.4, (V / 34) * (V / 34)) * 0.26;
    const cut = 1 - Math.exp(-TWO_PI * (1650 + 6500 * (1 - s.interior)) / sr);
    const rpmN = Math.min(1.2, s.rpm / 2700);
    const propAmp = Math.pow(rpmN, 2.3) * (0.20 + 0.25 * (1 - s.interior));
    const beta = 0.3 + 1.9 * rpmN * rpmN;
    const engGain = (0.55 + 0.45 * s.load) * (0.5 + 0.5 * Math.min(1, s.rpm / 800));
    const fire = s.firing > 0.5 ? 0.35 + 0.65 * s.load : 0.10;
    const isJet = s.jet > 0.5;
    const fJetLow = fz(135 * s.doppler), fJetMid = fz(480 * s.doppler), fJetAb = fz(78 * s.doppler);
    const jetN1 = Math.min(1.08, Math.max(0, s.rpm / 100));
    const jetFanHz = (420 + 1880 * jetN1) * s.doppler;
    const jetCoreGain = Math.pow(Math.max(0, (s.rpm - 18) / 82), 1.7) * (0.28 + 0.42 * s.load) * (0.65 + 0.45 * (1 - s.interior));
    const jetWhineGain = Math.sin(Math.min(1, jetN1) * Math.PI * 0.82) * (0.045 + 0.035 * (1 - s.interior)) * (s.rpm > 12 ? 1 : 0);
    const abLevel = Math.max(0, s.afterburner);

    const dist = s.distance;

    // Electronic Total-Energy variometer OR MacCready Speed-to-Fly (STF) audio
    const climb = s.te;
    const vActive = s.varioOn > 0.5 && s.interior > 0.5;
    const useStf = vActive && s.stfMode > 0.5 && s.circling < 0.5 && climb < 0.8;
    let vFreq = 600, vRate = 0, vWant = 0;
    if (useStf) {
      if (s.stfErr > 2.2) {
        // Flying faster than MacCready speed -> slow down (high crisp pulse)
        const e = Math.min(s.stfErr - 2.2, 12);
        vFreq = 720 + 38 * e;
        vRate = 2.0 + 0.35 * e;
      } else if (s.stfErr < -2.2) {
        // Flying slower than MacCready speed -> push forward / speed up (low steady tone)
        const e = Math.min(-s.stfErr - 2.2, 12);
        vFreq = Math.max(210, 355 - 12 * e);
        vWant = 1;
      }
    } else if (vActive && climb > 0.16) {
      const c = Math.min(climb, 6.5);
      vFreq = 560 + 132 * c;
      vRate = 1.7 + 0.92 * c;   // pulses per second
    } else if (vActive && climb < -1.85) {
      const sk = Math.min(-climb, 7.0);
      vFreq = Math.max(195, 380 - 26 * sk);
      vWant = 1;
    }

    for (let i = 0; i < n; i++) {
      const rpm = rpm0 + (s.rpm - rpm0) * (i / n);
      const w1 = Math.random() * 2 - 1, w2 = Math.random() * 2 - 1;
      // ---- engine: low-bypass afterburning turbofan OR 4-/6-cylinder piston & prop
      let core = 0;
      if (isJet) {
        if (rpm > 5) {
          this.jetPh1 = (this.jetPh1 + jetFanHz / sr) % 1;
          this.jetPh2 = (this.jetPh2 + (jetFanHz * 1.618) / sr) % 1;
          const whine = (Math.sin(this.jetPh1 * TWO_PI) * 0.72 + Math.sin(this.jetPh1 * TWO_PI * 2) * 0.20 + Math.sin(this.jetPh2 * TWO_PI) * 0.16) * jetWhineGain;
          const roar = (this.jetLow.run(w1, fJetLow, 0.55) * 1.15 + this.jetMid.run(w2, fJetMid, 0.70) * 0.68) * jetCoreGain;
          let abSig = 0;
          if (abLevel > 0.01) {
            const sub = this.jetAb.run(w1 + w2 * 0.5, fJetAb, 0.42);
            const crackle = Math.tanh((w1 * w2 * 3.8) * (1 + abLevel * 2.2)) * 0.24;
            abSig = (sub * 1.35 + crackle * (0.45 + 0.55 * (1 - s.interior))) * abLevel * 0.62;
          }
          core = whine + roar + abSig;
        }
        if (s.starter > 0.2) {
          this.startPh = (this.startPh + (320 + 12 * rpm) / sr) % 1;
          core += Math.sin(this.startPh * TWO_PI) * 0.05 * s.starter;
        }
      } else {
        const nCyl = s.cylinders >= 5 ? 6 : 4;
        const pulsesPerRev = nCyl * 0.5;
        const nBlades = s.blades >= 2.5 ? 3 : 2;
        if (rpm > 5) {
          const before = Math.floor(this.crank * pulsesPerRev);
          this.crank += (rpm / 60 / sr) * s.doppler;
          if (Math.floor(this.crank * pulsesPerRev) !== before) {
            this.cyl = (this.cyl + 1) % nCyl;
            this.exc += this.cylAmp[this.cyl] * fire * (0.9 + 0.2 * Math.random());
          }
          if (this.crank > 1024) this.crank -= 1024;
          this.exc *= pulseDecay;
          const e = this.exc;
          const eng = (this.r1.run(e, f1, 0.35) * 0.95 + this.r2.run(e, f2, 0.28) * 0.55 + this.r3.run(e, f3, 0.4) * 0.28) * engGain;
          const bp = this.crank * nBlades * TWO_PI;
          const prop = Math.sin(bp + beta * Math.sin(bp)) * propAmp * (1 + 0.08 * Math.sin(this.crank * Math.PI));
          const mech = this.mech.run(w1, fm, 0.9) * 0.035 * rpmN;
          core = eng * 0.42 + prop + mech;
        }
        if (s.starter > 0.2) {
          this.startPh = (this.startPh + (195 + 0.14 * rpm) / sr) % 1;
          core += (Math.sin(this.startPh * TWO_PI) * 0.65 + Math.sin(this.startPh * TWO_PI * 3) * 0.35) * 0.09 * s.starter;
        }
      }
      // ---- airflow & Schempp-Hirth airbrake roar
      this.slow += (w2 - this.slow) * 0.0008;
      const gust = 1 + s.turb * this.slow * 22;
      const brk = spoilerGain > 0.001 ? this.brkF.run(w1 + w2, fbrk, 0.85) * spoilerGain : 0;
      const aL = this.windL.run(w1, fw, 1.3) * windGain * gust + brk;
      const aR = this.windR.run(w2, fw, 1.3) * windGain * gust + brk;
      this.rumble.run(w1 + w2, frum, 1.2);
      const low = this.rumble.low * (0.012 * Math.min(1.5, (V / 55) * (V / 55)) + spoilerGain * 0.18);
      // ---- wheels on the ground
      this.gnd.run(w2, fg, 0.9);
      if (s.roll > 0.5 && Math.random() < s.roll * 0.00014) this.bump = 0.6 + Math.random() * 0.5;
      this.bump *= 0.9993;
      let ground = this.gnd.low * 0.055 * Math.min(1, s.roll / 26) * (1 + this.bump * 3) + s.scrape * this.chirpF.band * 0.2;
      // ---- touchdown & mechanical tow-release clunk
      const ch = this.chirpF.run(w1, fc, 0.5);
      if (this.chirp > 0.001) { ground += ch * this.chirp * 0.5; this.chirp *= 0.99965; }
      if (this.latch > 0.001) {
        const snap = this.latchF.run(w1, flat, 0.25);
        ground += snap * this.latch * 0.85;
        this.latch *= 0.9965;
      }
      if (this.thump > 0.001) { this.thumpPh += 62 / sr; ground += Math.sin(this.thumpPh * TWO_PI) * this.thump * 0.6; this.thump *= 0.99955; } else this.thumpPh = 0;
      // ---- pre-stall buffet / reed warning
      this.hornEnv += ((s.stall > 0.05 ? 1 : 0) - this.hornEnv) * 0.002;
      let horn = 0;
      if (this.hornEnv > 0.002) {
        this.horn += (520 + 210 * s.stall) / sr;
        const h = Math.sin(this.horn * TWO_PI);
        horn = Math.tanh(h * 3.2 + Math.sin(this.horn * TWO_PI * 2) * 1.2) * 0.055 * this.hornEnv;
      }
      // ---- flap detent click/motor
      this.flapEnv += ((s.flap > 0.5 ? 1 : 0) - this.flapEnv) * 0.0015;
      let flap = 0;
      if (this.flapEnv > 0.002) { this.flapPh += 173 / sr; flap = (((this.flapPh * 2) % 1) - 0.5 + Math.sin(this.flapPh * TWO_PI) * 0.6) * 0.02 * this.flapEnv; }
      // ---- electronic Total-Energy variometer
      if (vRate > 0) {
        this.varioCadence = (this.varioCadence + vRate / sr) % 1;
        vWant = this.varioCadence < 0.48 ? 1 : 0;
      }
      this.varioEnv += (vWant - this.varioEnv) * 0.008; // smooth click-free 5ms attack/release
      let varioSig = 0;
      if (this.varioEnv > 0.002) {
        this.varioPh = (this.varioPh + vFreq / sr) % 1;
        varioSig = (Math.sin(this.varioPh * TWO_PI) * 0.82 + Math.sin(this.varioPh * TWO_PI * 2) * 0.18) * 0.055 * this.varioEnv;
      }
      // ---- FLARM traffic proximity chirp (urgent double-beep when level >= 1)
      let flarmSig = 0;
      if (s.flarm > 0.5 && s.interior > 0.5) {
        const rate = s.flarm > 1.5 ? 5.5 : 2.2;
        this.flarmCad = (this.flarmCad + rate / sr) % 1;
        if (this.flarmCad < 0.22) {
          this.flarmPh = (this.flarmPh + (s.flarm > 1.5 ? 1680 : 1280) / sr) % 1;
          flarmSig = Math.sin(this.flarmPh * TWO_PI) * 0.055;
        }
      }
      // ---- subtle fiberglass spar creak (sailplanes) or high-G LEX vortex buffet (jets)
      this.creakEnv += ((s.gStress > 0.15 ? s.gStress : 0) - this.creakEnv) * 0.002;
      const creak = this.creakEnv > 0.01
        ? (isJet ? this.rumble.low * Math.min(1.2, this.creakEnv * 0.14) : Math.sin((this.varioPh * 0.35 + this.slow * 14) * TWO_PI) * this.rumble.low * this.creakEnv * 0.28)
        : 0;
      // ---- rain on canopy
      this.rainLp += (w1 - this.rainLp) * 0.35;
      const rain = (w1 - this.rainLp) * s.rain * 0.10;
      // cabin filter
      const xl = (core + aL + low + ground + creak) * dist, xr = (core + aR + low + ground + creak) * dist;
      this.lpL += (xl - this.lpL) * cut; this.lp2L += (this.lpL - this.lp2L) * cut;
      this.lpR += (xr - this.lpR) * cut; this.lp2R += (this.lpR - this.lp2R) * cut;
      L[i] = Math.tanh((this.lp2L + horn + flap + rain + varioSig + flarmSig) * 1.5) * 0.62;
      R[i] = Math.tanh((this.lp2R + horn + flap + rain + varioSig + flarmSig) * 1.5) * 0.62;
    }
    return true;
  }
}
registerProcessor('flight-sound', FlightSound);
