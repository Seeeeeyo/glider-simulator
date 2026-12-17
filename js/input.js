// Keyboard, mouse-look, standard gamepads, and native Raspberry Pi Pico 2
// Glider Cockpit Controller (6x 16-bit HID axes + 16 buttons, firmware v0.6):
//   Axis 0 (X)   -> Roll
//   Axis 1 (Y)   -> Pitch
//   Axis 2 (Z)   -> Rudder pedals (disables keyboard auto-rudder when pedals are present)
//   Axis 3 (Rx)  -> Schempp-Hirth Airbrake (+1 closed .. -1 fully aft)
//   Axis 4 (Ry)  -> Progressive Wheel Brake (squeezing the TPU bumper in last 12% of pull)
//   Button 1 [0] -> Wheel-brake zone active
//   Button 2 [1] -> Stick Spring-Trim Paddle (GP10): hold & relax stick to trim hands-off
//   Button 3 [2] -> Tow Release T-Knob (GP11): releases aerotow or winch cable
//   Button 4 [3] -> Landing Gear / View toggle (GP12)
//   Button 5 [4] -> Audio Variometer / Water Ballast (GP13)
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function loadCfg() {
  try {
    const raw = JSON.parse(localStorage.getItem('glider.inputCfg') || 'null');
    if (raw && typeof raw === 'object') return raw;
  } catch (e) {}
  return {};
}

export class Input {
  constructor(el) {
    this.keys = new Set();
    this.pressed = [];
    this.look = { yaw: 0, pitch: 0 };
    this.zoom = 0;
    this.dragging = false;
    this.yoke = { pitch: 0, roll: 0, yaw: 0 };
    const saved = loadCfg();
    this.cfg = {
      deadzone: saved.deadzone ?? 0.025,
      assistMode: saved.assistMode ?? 'auto', // 'auto' (off with pedals, on for keyboard) | 'on' | 'off'
      invertRoll: !!saved.invertRoll,
      invertPitch: !!saved.invertPitch,
      invertYaw: !!saved.invertYaw,
      invertAirbrake: !!saved.invertAirbrake,
    };
    this.bias = 0;
    this.enabled = false;
    this.padState = {
      connected: false, id: '', axesCount: 0, hasPedals: false, hasAirbrake: false,
      roll: 0, pitch: 0, yaw: 0, airbrake: null, wheelBrake: 0,
      buttons: [false, false, false, false, false],
      rawAxes: [],
    };
    this._prevBtns = [false, false, false, false, false];
    this._gearDownAt = 0;
    this.events = []; // hardware switch events: 'towRelease' | 'gear' | 'gearUp' | 'gearDown' | 'aux'
    this.trimHeld = false;
    this._trimCapture = null;

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.metaKey || e.ctrlKey) return;
      if (!e.repeat) this.pressed.push(e.code);
      this.keys.add(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('focusin', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) this.keys.clear();
    });
    window.addEventListener('blur', () => this.keys.clear());
    el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; this.dragging = true; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointerup', () => { this.dragging = false; });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.look.yaw = clamp(this.look.yaw - e.movementX * 0.0042, -2.5, 2.5);
      this.look.pitch = clamp(this.look.pitch - e.movementY * 0.0042, -1.35, 1.35);
    });
    el.addEventListener('dblclick', () => { this.look.yaw = 0; this.look.pitch = 0; this.zoom = 0; });
    el.addEventListener('wheel', (e) => { this.zoom = clamp(this.zoom + e.deltaY * 0.0012, -1, 1); e.preventDefault(); }, { passive: false });
  }

  saveConfig() {
    try { localStorage.setItem('glider.inputCfg', JSON.stringify(this.cfg)); } catch (e) {}
  }

  take() { const p = this.pressed; this.pressed = []; return p; }
  takeHardwareEvents() { const ev = this.events; this.events = []; return ev; }

  get autoCoordActive() {
    if (this.cfg.assistMode === 'on') return true;
    if (this.cfg.assistMode === 'off') return false;
    // 'auto': disable keyboard turn assists as soon as a 3+ axis joystick / Pico pedals are connected
    return !this.padState.hasPedals;
  }

  apply(dt, fm, apOn, autoLandOn = false) {
    const k = this.keys, c = fm.ctl, o = fm.out, C = fm.def.controls;
    const pad = this.pollGamepad();
    const assist = this.autoCoordActive;

    const q = Math.max(0.22, Math.min(1, Math.pow(31 / Math.max(o.ias, 1), 1.5)));
    const move = (cur, target, up, down) => {
      const rate = (Math.abs(target) > Math.abs(cur) || target * cur < 0 ? up : down) * dt;
      return cur + clamp(target - cur, -rate, rate);
    };
    let pitchKey = (k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0);
    if (this.cfg.invertPitch) pitchKey = -pitchKey;
    const rollKey = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    const yawKey = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const y = this.yoke;
    y.pitch = move(y.pitch, pitchKey * q, 1.55, 3.0);
    y.roll = move(y.roll, rollKey * Math.max(q, 0.45), 2.6, 4.0);
    y.yaw = move(y.yaw, yawKey, 2.3, 3.6);

    this.manual = pitchKey !== 0 || rollKey !== 0 || Math.abs(pad.pitch) > 0.06 || Math.abs(pad.roll) > 0.06;
    if (autoLandOn) {
      this.trimHeld = false;
      this._trimCapture = null;
      return;
    }

    // Stick Spring-Trim Paddle (Pico Button 2 / GP10, or keyboard Tab):
    // Hold paddle at desired attitude and relax the stick back to neutral -> elevator stays trimmed!
    const trimPaddle = pad.buttons[1] || k.has('Tab');
    const elevScale = ((y.pitch + pad.pitch) >= 0 ? C.elevUp : C.elevDown) / C.trim;
    if (trimPaddle) {
      if (!this.trimHeld) {
        this._trimCapture = c.trim + (y.pitch + pad.pitch + this.bias) * elevScale;
        this.bias = 0;
      }
      this.trimHeld = true;
      c.trim = clamp(this._trimCapture - (y.pitch + pad.pitch) * elevScale, -1, 1);
    } else {
      this.trimHeld = false;
      this._trimCapture = null;
    }

    if (!apOn) {
      c.pitch = clamp(y.pitch + pad.pitch + this.bias, -1, 1);
      if (assist && !o.onGround && rollKey === 0 && Math.abs(pad.roll) < 0.05) {
        this.ailI = clamp((this.ailI || 0) - 0.5 * fm.w[0] * dt, -0.3, 0.3);
      } else {
        this.ailI = 0;
      }
      c.roll = clamp(y.roll + pad.roll + (assist && !o.onGround ? this.ailI || 0 : 0), -1, 1);

      let yaw = y.yaw + pad.yaw;
      if (assist && !o.onGround && yawKey === 0 && Math.abs(pad.yaw) < 0.05) {
        this.rudI = clamp((this.rudI || 0) + 1.6 * o.beta * dt, -0.6, 0.6);
        yaw += clamp(2.2 * o.beta - 0.25 * fm.w[2] + this.rudI, -0.8, 0.8);
      } else {
        this.rudI = 0;
      }
      c.yaw = clamp(yaw, -1, 1);
    } else if (o.onGround) {
      c.yaw = clamp(y.yaw + pad.yaw, -1, 1);
    }

    const powered = !!fm.def.engine;
    const isJet = !!(fm.def.engine && fm.def.engine.jet);
    if (powered) {
      // Powered aircraft: W = increase throttle (push forward), S = reduce throttle (pull toward idle).
      // Physical Pico lever (Axis 3): pushing forward (pad.airbrake = 0) -> 100% power; pulling aft -> idle!
      if (pad.airbrake !== null) {
        c.throttle = 1 - pad.airbrake;
      }
      if (k.has('KeyW')) c.throttle = clamp(c.throttle + 0.55 * dt, 0, 1);
      if (k.has('KeyS')) c.throttle = clamp(c.throttle - 0.55 * dt, 0, 1);
      if (isJet) {
        const wantSb = this.jetSpeedbrake ? 1 : 0;
        c.spoiler += clamp(wantSb - c.spoiler, -1.8 * dt, 1.8 * dt);
      } else {
        c.spoiler = 0;
        // Piston Mixture Vernier (; = lean, ' = rich) & Constant-Speed Prop RPM Governor (, = lower RPM, = = max RPM)
        if (k.has('Quote')) c.mixture = clamp((c.mixture ?? 1) + 0.35 * dt, 0, 1);
        if (k.has('Semicolon')) c.mixture = clamp((c.mixture ?? 1) - 0.35 * dt, 0, 1);
        if (fm.def.prop && fm.def.prop.governor) {
          if (k.has('Equal')) c.prop = clamp((c.prop ?? 1) + 0.40 * dt, 0, 1);
          if (k.has('Comma')) c.prop = clamp((c.prop ?? 1) - 0.40 * dt, 0, 1);
        }
      }
      if (c.throttle > 0.14) c.park = false;
    } else {
      // Sailplane Schempp-Hirth Airbrake: Pico Axis 3 (0 = closed, 1 = full aft) or W / S keys
      if (pad.airbrake !== null) {
        c.throttle = pad.airbrake;
      }
      if (k.has('KeyS')) c.throttle = clamp(c.throttle + 0.55 * dt, 0, 1); // S = pull airbrake aft (more brake)
      if (k.has('KeyW')) c.throttle = clamp(c.throttle - 0.55 * dt, 0, 1); // W = push airbrake forward (close)
      c.spoiler = c.throttle;
    }

    // Fine trim nudge keys (Shift + [ / ] rotates VOR OBS course in main.js)
    const shiftHeld = k.has('ShiftLeft') || k.has('ShiftRight');
    if ((!shiftHeld && k.has('BracketRight')) || k.has('KeyK')) c.trim = clamp(c.trim + 0.14 * dt, -1, 1);
    if ((!shiftHeld && k.has('BracketLeft')) || k.has('KeyI')) c.trim = clamp(c.trim - 0.14 * dt, -1, 1);

    // Progressive Wheel Brake: Pico Axis 4 (TPU bumper zone) or Button 1 or Space/Period
    const keyBrake = k.has('Period') || (k.has('Space') && o.onGround) ? 1 : 0;
    const brake = Math.max(keyBrake, pad.wheelBrake);
    c.brakeL = brake;
    c.brakeR = brake;
  }

  pollGamepad() {
    const st = this.padState;
    const dzVal = this.cfg.deadzone;
    const dz = (v) => {
      if (!Number.isFinite(v) || Math.abs(v) <= dzVal) return 0;
      return (v - Math.sign(v) * dzVal) / (1 - dzVal);
    };

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let active = null;
    for (const g of pads) {
      if (g && g.connected && g.axes.length >= 2) {
        active = g;
        // Prefer the Pico CircuitPython HID joystick if multiple gamepads are plugged in
        if (/circuitpython|pico|rp2350|rp2040|glider/i.test(g.id)) break;
      }
    }

    if (!active) {
      st.connected = false; st.id = ''; st.axesCount = 0; st.hasPedals = false; st.hasAirbrake = false;
      st.roll = 0; st.pitch = 0; st.yaw = 0; st.airbrake = null; st.wheelBrake = 0;
      st.buttons.fill(false); st.rawAxes = [];
      this._prevBtns.fill(false);
      return st;
    }

    st.connected = true;
    st.id = active.id || 'USB Flight Controller';
    st.axesCount = active.axes.length;
    st.rawAxes = active.axes.slice(0, 6);
    st.hasPedals = active.axes.length >= 3 && active.mapping !== 'standard';
    st.hasAirbrake = active.axes.length >= 4 && active.mapping !== 'standard';

    let roll = dz(active.axes[0]);
    let pitch = dz(active.axes[1]);
    let yaw = st.hasPedals ? dz(active.axes[2]) : 0;
    if (this.cfg.invertRoll) roll = -roll;
    if (this.cfg.invertPitch) pitch = -pitch;
    if (this.cfg.invertYaw) yaw = -yaw;
    st.roll = roll; st.pitch = pitch; st.yaw = yaw;

    if (st.hasAirbrake) {
      // Pico firmware: +1 = closed, -1 = fully aft
      let rawAb = clamp((1 - active.axes[3]) * 0.5, 0, 1);
      if (this.cfg.invertAirbrake) rawAb = 1 - rawAb;
      st.airbrake = rawAb < 0.015 ? 0 : rawAb;
    } else {
      st.airbrake = null;
    }

    // Pico Axis 4 = progressive TPU wheel brake (-1 = off .. +1 = full squeeze); fallback to Button 1
    let wb = 0;
    const hasBrakeAxis = active.mapping !== 'standard' && Number.isFinite(active.axes[4]);
    if (hasBrakeAxis) {
      wb = clamp((active.axes[4] + 1) * 0.5, 0, 1);
      if (wb < 0.03) wb = 0;
    }
    const b = (idx) => !!(active.buttons[idx] && (active.buttons[idx].pressed || active.buttons[idx].value > 0.5));
    const btns = [b(0), b(1), b(2), b(3), b(4)];
    if (!hasBrakeAxis && btns[0]) wb = active.buttons[0].value || 1;
    st.wheelBrake = wb;

    // Detect switch edges (Button 3 = Tow Release, Button 4 = 2-pos Gear Lever or Tap, Button 5 = Aux)
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (btns[2] && !this._prevBtns[2]) this.events.push('towRelease');
    if (btns[3] && !this._prevBtns[3]) {
      this._gearDownAt = nowMs;
      this.events.push('gear');
    } else if (!btns[3] && this._prevBtns[3] && this._gearDownAt > 0 && (nowMs - this._gearDownAt) > 600) {
      // Physical 2-position landing gear lever moved back forward to GEAR DOWN detent
      this.events.push('gearDown');
    }
    if (btns[4] && !this._prevBtns[4]) this.events.push('aux');
    for (let i = 0; i < 5; i++) {
      st.buttons[i] = btns[i];
      this._prevBtns[i] = btns[i];
    }
    return st;
  }
}
