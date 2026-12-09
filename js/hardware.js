// Unified Hardware Telemetry & Force-Feel Bridge:
//   1. BroadcastChannel('glider-panel') -> zero-latency local panel window
//   2. POST /telemetry -> panel_server.py SSE relay to iPad behind the 3D-printed bezel + optional --pico serial
//   3. Direct Browser WebSerial (navigator.serial) -> talks straight to the Pico's 2nd USB CDC port ("F <q> <trim>\n" at 20 Hz)
//   4. Polls /status from panel_server.py to display the live iPad Wi-Fi URL & relay health in the cockpit drawer

export class HardwareBridge {
  constructor() {
    this.channel = null;
    try { this.channel = new BroadcastChannel('glider-panel'); } catch (e) {}
    this.netAvailable = true;
    this.netBusy = false;
    this.serverStatus = { active: false, panelUrl: '', picoPort: null, picoConnected: false, clients: 0 };

    // Direct WebSerial connection to Pico Force-Feel CDC port
    this.serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;
    this.serialPort = null;
    this.serialWriter = null;
    this.serialConnected = false;
    this.serialError = '';

    this.lastSend = 0;
    this.lastSerial = 0;
    this.lastPayload = null;

    this._pollServerStatus();
    setInterval(() => this._pollServerStatus(), 5000);
  }

  async _pollServerStatus() {
    try {
      const res = await fetch('/status', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      this.serverStatus = { active: true, ...j };
      this.netAvailable = true;
    } catch (e) {
      // Running on a plain static server (e.g. python3 -m http.server) without panel_server.py
      this.serverStatus.active = false;
    }
  }

  async connectSerial() {
    if (!this.serialSupported) {
      this.serialError = 'WebSerial requires Chrome or Edge (or run panel_server.py --pico)';
      return false;
    }
    try {
      if (this.serialConnected) {
        await this.disconnectSerial();
        return false;
      }
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      this.serialPort = port;
      this.serialWriter = port.writable.getWriter();
      this.serialConnected = true;
      this.serialError = '';
      port.addEventListener('disconnect', () => { this.disconnectSerial(); });
      return true;
    } catch (err) {
      this.serialError = err && err.message ? err.message : 'Serial port not opened';
      return false;
    }
  }

  async disconnectSerial() {
    try {
      if (this.serialWriter) { this.serialWriter.releaseLock(); this.serialWriter = null; }
      if (this.serialPort) { await this.serialPort.close(); this.serialPort = null; }
    } catch (e) {}
    this.serialConnected = false;
  }

  // Called every animation frame; throttles panel telemetry to 30 Hz and Pico force-feel to 20 Hz
  tick(nowMs, state) {
    if (nowMs - this.lastSend < 32) return;
    this.lastSend = nowMs;

    const { fm, systems, glide, launch, activeFlight, units } = state;
    if (!fm || !systems) return;
    const ind = systems.ind, o = fm.out;

    // Force-feel stiffness q (0..1): dynamic pressure relative to Vne (77.8 m/s = 280 km/h),
    // dropping to 0 when paused, in menu, or crashed so the stick goes limp as specified in Build Guide §7!
    const vneMs = (fm.def.limits.vne || 151) * 0.514444;
    let q = 0;
    if (activeFlight && !fm.crashed) {
      q = Math.min(1, Math.pow((ind.ias || 0) / vneMs, 2));
      if (o.stallWarn > 0.25 && !o.onGround) {
        // Subtle aerodynamic pre-stall stick buffet felt through the tension servo!
        q = Math.max(0.04, q + Math.sin(nowMs * 0.055) * 0.06 * o.stallWarn);
      }
    }
    const trim = fm.ctl ? fm.ctl.trim : 0;

    const msg = {
      ias: ind.ias || 0,
      alt: ind.altInd || 0,
      vs: ind.vsInd || 0,
      te: glide ? glide.te : (ind.vsInd || 0),
      netto: glide ? glide.netto : 0,
      avg: glide ? glide.avg : 0,
      stf: glide ? glide.stf : 0,
      mc: glide ? glide.mc : 1.5,
      ld: glide ? glide.ldInst : 34,
      qnh: Math.round((fm.kollsman || 101325) / 100),
      hdg: ind.compass ?? o.heading ?? 0,
      slip: ind.slip || 0,
      turnRate: ind.turnRate || 0,
      g: o.az ? -o.az / 9.80665 : 1,
      q: Number(q.toFixed(4)),
      trim: Number(trim.toFixed(4)),
      spoiler: Number((fm.ctl.spoiler || 0).toFixed(3)),
      launch: launch && launch.attached ? launch.mode : 'free',
      units: units || 'metric',
    };
    this.lastPayload = msg;

    if (this.channel) {
      try { this.channel.postMessage(msg); } catch (e) {}
    }

    if (this.netAvailable && !this.netBusy) {
      this.netBusy = true;
      fetch('/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      })
        .then((r) => {
          this.netBusy = false;
          if (r.status === 404 || r.status === 405 || r.status === 501) this.netAvailable = false;
        })
        .catch(() => { this.netBusy = false; });
    }

    if (this.serialConnected && this.serialWriter && nowMs - this.lastSerial >= 48) {
      this.lastSerial = nowMs;
      const line = `F ${q.toFixed(3)} ${trim.toFixed(3)}\n`;
      this.serialWriter.write(new TextEncoder().encode(line)).catch(() => { this.disconnectSerial(); });
    }
  }
}
