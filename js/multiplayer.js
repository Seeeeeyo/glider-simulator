// Real-Time Global & Room Multiplayer Client:
//   - Connects to Cloudflare Edge Durable Objects (wss://glider-simulator.red-smoke-c05c.workers.dev/mp)
//     or local LAN WebSocket relay (ws://<host>/mp)
//   - Spawns true 3D PBR aircraft (all 16 sailplanes & GA planes) with 60–144 Hz velocity dead-reckoning,
//     quaternion attitude slerp, live control surfaces, spinning propellers & 3D floating callsign sprites
//   - Wingtip / aerobatic smoke trails (local + remote)
//   - Player-to-Player Live Aerotow (both glider-behind-tug & tug-feeling-glider + 3D catenary tow rope)
//   - Unicom 122.80 radio chat, 1-click "Join Wingman" formation teleport & synchronized 30 km XC racing
import * as THREE from '../vendor/three.module.js';
import { buildAircraft } from './aircraft.js';
import { AIRCRAFT, DEFAULT_AIRCRAFT } from './aircraft/index.js';

export const CLOUD_MP_WS = 'wss://glider-simulator.red-smoke-c05c.workers.dev/mp';
const KT = 0.514444;
const FT = 0.3048;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function defaultCallsign() {
  try {
    const saved = localStorage.getItem('glider.callsign');
    if (saved && saved.trim()) return saved.trim().slice(0, 14).toUpperCase();
  } catch {}
  const n = Math.floor(100 + Math.random() * 899);
  const cs = `HB-${n}`;
  try { localStorage.setItem('glider.callsign', cs); } catch {}
  return cs;
}

function defaultMode() {
  const qs = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  if (qs.get('mp') === 'local') return 'local';
  if (qs.get('mp') === 'off') return 'off';
  if (qs.get('mp') === 'cloud' || qs.get('room')) return 'cloud';
  try {
    const saved = localStorage.getItem('glider.mpMode');
    if (saved === 'local' || saved === 'off' || saved === 'cloud') return saved;
  } catch {}
  return 'cloud';
}

function defaultRoom() {
  const qs = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const r = qs.get('room');
  if (r && r.trim()) return r.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24) || 'GLOBAL';
  try {
    const saved = localStorage.getItem('glider.mpRoom');
    if (saved && saved.trim()) return saved.trim().toUpperCase().slice(0, 24);
  } catch {}
  return 'GLOBAL';
}

function makeNameplateSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 40;
  return { sprite, canvas, ctx, tex, lastKey: '' };
}

function drawNameplate(plate, cs, planeName, altStr, spdStr, isTug) {
  const key = `${cs}|${planeName}|${altStr}|${spdStr}|${isTug ? 1 : 0}`;
  if (plate.lastKey === key) return;
  plate.lastKey = key;

  const { ctx, canvas, tex } = plate;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Pill background
  const w = 476, h = 98, x = 18, y = 15, r = 22;
  ctx.fillStyle = 'rgba(10, 14, 21, 0.82)';
  ctx.strokeStyle = isTug ? 'rgba(62, 224, 117, 0.85)' : 'rgba(255, 91, 31, 0.80)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.stroke();

  // Top line: Callsign + Aircraft short name
  ctx.font = '800 32px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.fillStyle = isTug ? '#3ee075' : '#ff7b47';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cs, x + 22, y + 34);

  const csW = ctx.measureText(cs).width;
  ctx.font = '600 24px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#d7dbe2';
  ctx.fillText(`· ${planeName}`, x + 32 + csW, y + 35);

  // Bottom line: Altitude · Speed / Climb
  ctx.font = '700 23px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#f5f3ec';
  ctx.fillText(`${altStr}  ·  ${spdStr}`, x + 22, y + 73);

  tex.needsUpdate = true;
}

class SmokeTrail {
  constructor(world, color = 0xf4f6fa, maxPts = 75) {
    this.maxPts = maxPts;
    this.pts = []; // [{ n, e, alt }]
    this.sampleAcc = 0;
    const arr = new Float32Array(maxPts * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.line = new THREE.Line(this.geo, this.mat);
    this.line.frustumCulled = false;
    this.line.visible = false;
    world.add(this.line);
  }

  pushSample(dt, active, n, e, alt) {
    this.sampleAcc += dt;
    if (active && this.sampleAcc >= 0.08) {
      this.sampleAcc = 0;
      this.pts.push({ n, e, alt });
      if (this.pts.length > this.maxPts) this.pts.shift();
    } else if (!active && this.pts.length && this.sampleAcc >= 0.14) {
      this.sampleAcc = 0;
      this.pts.shift();
    }
  }

  render(cam) {
    const len = this.pts.length;
    if (len < 2) {
      this.line.visible = false;
      return;
    }
    const arr = this.geo.attributes.position.array;
    for (let i = 0; i < len; i++) {
      const p = this.pts[i];
      arr[i * 3] = p.e - cam.e;
      arr[i * 3 + 1] = p.alt - cam.u;
      arr[i * 3 + 2] = -(p.n - cam.n);
    }
    this.geo.setDrawRange(0, len);
    this.geo.attributes.position.needsUpdate = true;
    this.line.visible = true;
  }

  dispose(world) {
    world.remove(this.line);
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class MultiplayerClient {
  constructor(world) {
    this.world = world;
    this.headless = !world || typeof document === 'undefined';
    this.group = new THREE.Group();
    if (!this.headless) world.add(this.group);

    this.mode = defaultMode();   // 'cloud' | 'local' | 'off'
    this.room = defaultRoom();
    this.callsign = defaultCallsign();
    this.selfId = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'connected'
    this.rttMs = null;
    this.smokeOn = false;

    this.ws = null;
    this.reconnectTimer = null;
    this.sendAcc = 0;
    this.pingAcc = 0;
    this.peers = new Map();       // id -> peer object
    this.chatLog = [];            // [{ id, cs, plane, text, ts }]
    this.activeRace = null;       // room-wide XC race state
    this.raceStandings = [];
    this.raceCountdownSec = 0;

    // Towplane-side visual & physics state when towing another player's sailplane
    this.towingGliderId = null;
    this.towingGliderCs = '';
    this.towedByTugId = null;
    if (!this.headless) {
      this.localSmoke = new SmokeTrail(world, 0xfff6eb, 85);
      const ropePts = new Float32Array(21 * 3);
      this.tugRopeGeo = new THREE.BufferGeometry();
      this.tugRopeGeo.setAttribute('position', new THREE.BufferAttribute(ropePts, 3));
      this.tugRopeMat = new THREE.LineBasicMaterial({ color: 0xf5b82e, transparent: true, opacity: 0.92 });
      this.tugRopeLine = new THREE.Line(this.tugRopeGeo, this.tugRopeMat);
      this.tugRopeLine.frustumCulled = false;
      this.tugRopeLine.visible = false;
      world.add(this.tugRopeLine);
    }

    // Callbacks wired by main.js
    this.onUiChange = null;
    this.onChat = null;
    this.onToast = null;
    this.onTowEvent = null;
    this.onRaceEvent = null;

    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._fakeOut = {
      gLoad: 1, aileron: 0, elevator: 0, rudder: 0, flapPos: 0,
      rpm: 0, firing: false, onGround: false, wheelSpeed: 0, ias: 30,
    };
    this._fakeCtl = { spoiler: 0, mags: true };
  }

  get onlineCount() {
    return this.status === 'connected' ? this.peers.size + 1 : 0;
  }

  wsEndpoint(meta = {}) {
    let base;
    if (this.mode === 'local') {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      base = `${proto}//${location.host}/mp`;
    } else if (typeof location !== 'undefined' && location.hostname.endsWith('.workers.dev')) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      base = `${proto}//${location.host}/mp`;
    } else {
      base = CLOUD_MP_WS;
    }
    const u = new URL(base);
    u.searchParams.set('room', this.room);
    u.searchParams.set('cs', this.callsign);
    if (meta.plane) u.searchParams.set('plane', meta.plane);
    if (meta.apt) u.searchParams.set('apt', meta.apt);
    if (meta.aptName) u.searchParams.set('aptName', meta.aptName);
    return u.toString();
  }

  connect(meta = {}) {
    this.disconnect(false);
    if (this.mode === 'off' || typeof WebSocket === 'undefined') {
      this.status = 'disconnected';
      this._notifyUi();
      return;
    }
    this.lastMeta = meta;
    this.status = 'connecting';
    this._notifyUi();

    let ws;
    try {
      ws = new WebSocket(this.wsEndpoint(meta));
    } catch {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.status = 'connected';
      this.pingAcc = 99; // ping immediately
      this.sendHello(meta);
      this._notifyUi();
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this._handleMessage(msg);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.status = 'disconnected';
      this._clearAllPeers();
      this._notifyUi();
      if (this.mode !== 'off') this._scheduleReconnect();
    };

    ws.onerror = () => {
      // If cloud connection fails when offline on localhost, stay graceful and retry
    };
  }

  disconnect(setOff = true) {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (setOff) {
      this.mode = 'off';
      try { localStorage.setItem('glider.mpMode', 'off'); } catch {}
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try { old.close(1000, 'bye'); } catch {}
    }
    this.status = 'disconnected';
    this.selfId = null;
    this.rttMs = null;
    this._clearAllPeers();
    this._notifyUi();
  }

  setModeAndRoom(mode, room, meta = {}) {
    const cleanR = String(room || 'GLOBAL').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24) || 'GLOBAL';
    this.mode = mode;
    this.room = cleanR;
    try {
      localStorage.setItem('glider.mpMode', this.mode);
      localStorage.setItem('glider.mpRoom', this.room);
    } catch {}
    if (this.mode === 'off') this.disconnect(true);
    else this.connect(meta);
  }

  setCallsign(cs, meta = {}) {
    const clean = String(cs || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().slice(0, 14);
    if (!clean) return this.callsign;
    this.callsign = clean;
    try { localStorage.setItem('glider.callsign', clean); } catch {}
    this.sendHello(meta);
    this._notifyUi();
    return clean;
  }

  sendHello(meta = {}) {
    this.lastMeta = { ...this.lastMeta, ...meta };
    this._send({
      t: 'hello',
      cs: this.callsign,
      plane: this.lastMeta.plane || DEFAULT_AIRCRAFT,
      apt: this.lastMeta.apt || 'LSGS',
      aptName: this.lastMeta.aptName || 'Sion',
    });
  }

  sendChat(text) {
    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return false;
    return this._send({ t: 'chat', text: clean });
  }

  sendTowEvent(action, tugId, tension = 0, reason = '') {
    return this._send({
      t: 'tow',
      action,
      gliderId: this.selfId,
      tugId: tugId || '',
      tension: Math.round(tension),
      reason,
    });
  }

  startSharedRace(apt, siteName, geo, dep, waypoints) {
    if (!geo || !waypoints || !waypoints.length) return false;
    const wpsGlobal = waypoints.map((w) => ({
      name: w.name,
      lat: +geo.lat(w.n).toFixed(6),
      lon: +geo.lon(w.e).toFixed(6),
      r: w.r || 500,
    }));
    return this._send({
      t: 'race',
      action: 'start',
      apt,
      siteName,
      lat0: +geo.lat0.toFixed(6),
      lon0: +geo.lon0.toFixed(6),
      heading: dep ? +(dep.heading || 0).toFixed(4) : 0,
      waypoints: wpsGlobal,
    });
  }

  sendRaceProgress(activeIdx, distRemKm, speedKmh, finishedMs = 0) {
    return this._send({
      t: 'race',
      action: 'progress',
      activeIdx,
      distRemKm,
      speedKmh,
      finishedMs,
    });
  }

  stopSharedRace() {
    return this._send({ t: 'race', action: 'stop' });
  }

  buildInviteUrl(aptId, planeId) {
    if (typeof location === 'undefined') return '';
    const u = new URL(location.href);
    u.searchParams.set('room', this.room);
    if (aptId) u.searchParams.set('apt', aptId);
    if (planeId) u.searchParams.set('plane', planeId);
    if (this.mode === 'local') u.searchParams.set('mp', 'local');
    else u.searchParams.delete('mp');
    return u.toString();
  }

  _scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    if (this.mode === 'off') return;
    this.reconnectTimer = setTimeout(() => {
      if (this.mode !== 'off' && this.status === 'disconnected') {
        this.connect(this.lastMeta || {});
      }
    }, 2800);
  }

  _send(obj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  _handleMessage(msg) {
    switch (msg.t) {
      case 'welcome': {
        this.selfId = msg.id;
        this.chatLog = Array.isArray(msg.chat) ? msg.chat.slice(-25) : [];
        if (Array.isArray(msg.peers)) {
          for (const p of msg.peers) {
            if (p && p.id && p.id !== this.selfId) this._upsertPeer(p, p.s || null);
          }
        }
        if (msg.race && this.onRaceEvent) this.onRaceEvent('welcome', msg.race, msg.serverTs);
        this._notifyUi();
        if (this.onChat) this.onChat(this.chatLog, null);
        return;
      }

      case 'pong': {
        if (typeof msg.c === 'number') {
          this.rttMs = Math.max(1, Math.round(performance.now() - msg.c));
          this._notifyUi();
        }
        return;
      }

      case 'join': {
        if (msg.peer && msg.peer.id && msg.peer.id !== this.selfId) {
          this._upsertPeer(msg.peer, msg.peer.s || null);
          if (this.onToast) this.onToast(`${msg.peer.cs} joined ${this.room}`, `${(AIRCRAFT[msg.peer.plane] || AIRCRAFT.ask21).name} · ${msg.peer.aptName || msg.peer.apt || ''}`);
          this._notifyUi();
        }
        return;
      }

      case 'meta': {
        if (msg.id && msg.id !== this.selfId) {
          this._upsertPeer(msg, null);
          this._notifyUi();
        }
        return;
      }

      case 's': {
        if (msg.id && msg.id !== this.selfId) {
          this._upsertPeer(msg, msg);
        }
        return;
      }

      case 'leave': {
        if (msg.id) {
          const p = this.peers.get(msg.id);
          if (p) {
            this._disposePeer(p);
            this.peers.delete(msg.id);
            if (this.towingGliderId === msg.id) {
              this.towingGliderId = null;
              this.towingGliderCs = '';
            }
            if (this.towedByTugId === msg.id && this.onTowEvent) {
              this.onTowEvent({ action: 'release', tugId: msg.id, reason: `${p.cs} disconnected` });
            }
            this._notifyUi();
          }
        }
        return;
      }

      case 'chat': {
        this.chatLog.push(msg);
        if (this.chatLog.length > 35) this.chatLog.shift();
        if (this.onChat) this.onChat(this.chatLog, msg);
        return;
      }

      case 'tow': {
        if (msg.action === 'hook') {
          if (msg.tugId === this.selfId) {
            this.towingGliderId = msg.gliderId;
            this.towingGliderCs = msg.gliderCs || 'Glider';
            if (this.onToast) {
              this.onToast(`${this.towingGliderCs} hooked onto your tow rope!`, 'Advance throttle smoothly · Climb at 65–75 kt');
            }
          }
        } else if (msg.action === 'release') {
          if (this.towingGliderId === msg.gliderId || msg.tugId === this.selfId) {
            const who = this.towingGliderCs || msg.gliderCs || 'Glider';
            this.towingGliderId = null;
            this.towingGliderCs = '';
            if (this.tugRopeLine) this.tugRopeLine.visible = false;
            if (this.onToast) this.onToast(`${who} released tow`, msg.reason || 'Rope clear · Safe soaring!');
          }
          if (msg.gliderId === this.selfId && this.onTowEvent) {
            this.onTowEvent(msg);
          }
        }
        this._notifyUi();
        return;
      }

      case 'race': {
        if (msg.action === 'start' && msg.race) {
          this.activeRace = msg.race;
          this.raceStandings = Object.values(msg.race.standings || {});
          if (this.onRaceEvent) this.onRaceEvent('start', msg.race, msg.serverTs);
        } else if (msg.action === 'standings') {
          this.raceStandings = Array.isArray(msg.standings) ? msg.standings : [];
          this.raceStandings.sort((a, b) => {
            if (a.finishedMs && b.finishedMs) return a.finishedMs - b.finishedMs;
            if (a.finishedMs) return -1;
            if (b.finishedMs) return 1;
            if (b.activeIdx !== a.activeIdx) return b.activeIdx - a.activeIdx;
            return a.distRemKm - b.distRemKm;
          });
          if (this.onRaceEvent) this.onRaceEvent('standings', this.raceStandings);
        } else if (msg.action === 'stop') {
          this.activeRace = null;
          this.raceStandings = [];
          if (this.onRaceEvent) this.onRaceEvent('stop', msg);
        }
        this._notifyUi();
        return;
      }
    }
  }

  _upsertPeer(meta, st) {
    let p = this.peers.get(meta.id);
    const wantPlane = AIRCRAFT[meta.plane] ? meta.plane : DEFAULT_AIRCRAFT;
    if (!p) {
      p = {
        id: meta.id,
        cs: meta.cs || `PILOT`,
        plane: wantPlane,
        def: AIRCRAFT[wantPlane],
        apt: meta.apt || 'LSGS',
        aptName: meta.aptName || 'Sion',
        hasState: false,
        lat: 0, lon: 0, alt: 0,
        n: 0, e: 0, targetN: 0, targetE: 0, targetAlt: 0,
        vn: 0, ve: 0, vd: 0,
        roll: 0, pitch: 0, hdg: 0,
        ias: 0, vs: 0, rpm: 0, thr: 0, flp: 0, brk: 0, gr: 1,
        ail: 0, elv: 0, rud: 0, gLoad: 1, gnd: 0, smk: 0, firing: 0,
        tugId: '',
        distM: Infinity,
        quat: new THREE.Quaternion(),
        targetQuat: new THREE.Quaternion(),
        lastRxAt: performance.now(),
        aircraftObj: null,
        plate: null,
        smoke: null,
      };
      if (!this.headless) {
        this._buildPeerVisuals(p);
      }
      this.peers.set(meta.id, p);
    } else {
      if (meta.cs) p.cs = meta.cs;
      if (meta.apt) p.apt = meta.apt;
      if (meta.aptName) p.aptName = meta.aptName;
      if (wantPlane !== p.plane) {
        p.plane = wantPlane;
        p.def = AIRCRAFT[wantPlane];
        if (!this.headless) this._buildPeerVisuals(p);
      }
    }

    if (st && Number.isFinite(st.lat) && Number.isFinite(st.lon)) {
      p.lat = st.lat;
      p.lon = st.lon;
      p.targetAlt = Number.isFinite(st.alt) ? st.alt : p.targetAlt;
      p.vn = st.vn || 0;
      p.ve = st.ve || 0;
      p.vd = st.vd || 0;
      p.roll = st.r || 0;
      p.pitch = st.p || 0;
      p.hdg = st.h || 0;
      p.ias = st.ias || 0;
      p.vs = st.vs || 0;
      p.rpm = st.rpm || 0;
      p.thr = st.thr || 0;
      p.flp = st.flp || 0;
      p.brk = st.brk || 0;
      p.gr = st.gr ?? 1;
      p.ail = st.ail || 0;
      p.elv = st.elv || 0;
      p.rud = st.rud || 0;
      p.gLoad = st.gLoad ?? 1;
      p.gnd = st.gnd ? 1 : 0;
      p.smk = st.smk ? 1 : 0;
      p.firing = st.firing ? 1 : 0;
      p.tugId = st.tugId || '';
      p.lastRxAt = performance.now();

      this._euler.set(p.pitch, -p.hdg, -p.roll);
      p.targetQuat.setFromEuler(this._euler);
      if (!p.hasState) {
        p.alt = p.targetAlt;
        p.quat.copy(p.targetQuat);
        p.needsSnapLocal = true;
        p.hasState = true;
      }
    }
  }

  _buildPeerVisuals(p) {
    if (p.aircraftObj) {
      this.group.remove(p.aircraftObj.group);
      p.aircraftObj.dispose();
    }
    p.aircraftObj = buildAircraft(p.def);
    p.aircraftObj.group.visible = false;
    this.group.add(p.aircraftObj.group);

    if (!p.plate) {
      p.plate = makeNameplateSprite();
      p.plate.sprite.visible = false;
      this.group.add(p.plate.sprite);
    }
    if (!p.smoke) {
      p.smoke = new SmokeTrail(this.world, 0xf2f6ff, 75);
    }
  }

  _disposePeer(p) {
    if (p.aircraftObj) {
      this.group.remove(p.aircraftObj.group);
      p.aircraftObj.dispose();
    }
    if (p.plate) {
      this.group.remove(p.plate.sprite);
      p.plate.tex.dispose();
      p.plate.sprite.material.dispose();
    }
    if (p.smoke) {
      p.smoke.dispose(this.world);
    }
  }

  _clearAllPeers() {
    for (const p of this.peers.values()) this._disposePeer(p);
    this.peers.clear();
    this.towingGliderId = null;
    this.towingGliderCs = '';
    if (this.tugRopeLine) this.tugRopeLine.visible = false;
  }

  _notifyUi() {
    if (this.onUiChange) this.onUiChange();
  }

  // Optional 240 Hz aft tow-hook load on a powered tug player when towing a real glider player
  applyTugHookForce(fm) {
    if (!this.towingGliderId) return null;
    const gl = this.peers.get(this.towingGliderId);
    if (!gl || !gl.hasState) return null;
    const tailBack = 4.5;
    const tn = fm.pos[0] - Math.cos(fm.out.heading) * tailBack;
    const te = fm.pos[1] - Math.sin(fm.out.heading) * tailBack;
    const tAlt = -fm.pos[2];
    const dn = gl.n - tn, de = gl.e - te, dd = (-gl.alt) - (-tAlt);
    const dist = Math.hypot(dn, de, dd) || 1e-6;
    const stretch = dist - 48;
    if (stretch <= 0 || dist > 250) return null;
    const T = clamp(900 * stretch, 0, 1650); // gentle physical drag so glider load is felt without stalling tug
    return {
      fn: (dn / dist) * T,
      fe: (de / dist) * T,
      fd: (dd / dist) * T * 0.35,
      rx: -3.8, ry: 0, rz: 0,
      mx: 0, my: 0, mz: 0,
    };
  }

  // Main per-frame update (transmits at 12 Hz, interpolates remote 3D aircraft at 60–144 Hz, feeds FLARM traffic)
  update(dt, ctx) {
    const { fm, geo, cam, S, night = 0, illum = 1, time = 0, skyLife = null } = ctx;
    if (!geo || !fm) return;

    // Local wingtip/aerobatic smoke trail
    if (this.localSmoke) {
      const o = fm.out;
      const aft = 3.2;
      const sn = fm.pos[0] - Math.cos(o.heading) * aft;
      const se = fm.pos[1] - Math.sin(o.heading) * aft;
      const sAlt = -fm.pos[2];
      this.localSmoke.pushSample(dt, this.smokeOn && S.mode === 'fly', sn, se, sAlt);
      this.localSmoke.render(cam);
    }

    if (this.status === 'connected') {
      // Heartbeat & RTT measurement every 4s
      this.pingAcc += dt;
      if (this.pingAcc >= 4.0) {
        this.pingAcc = 0;
        this._send({ t: 'ping', c: performance.now() });
      }

      // Broadcast own 6-DOF state at 12 Hz (~83 ms)
      this.sendAcc += dt;
      if (this.sendAcc >= 0.083) {
        this.sendAcc = 0;
        const o = fm.out, c = fm.ctl;
        this._send({
          t: 's',
          cs: this.callsign,
          plane: S.aircraftId,
          apt: S.airport ? S.airport.id : 'LSGS',
          aptName: S.airport ? S.airport.name : 'Sion',
          lat: +geo.lat(fm.pos[0]).toFixed(6),
          lon: +geo.lon(fm.pos[1]).toFixed(6),
          alt: +(-fm.pos[2]).toFixed(2),
          vn: +fm.vel[0].toFixed(2),
          ve: +fm.vel[1].toFixed(2),
          vd: +fm.vel[2].toFixed(2),
          r: +o.roll.toFixed(4),
          p: +o.pitch.toFixed(4),
          h: +o.heading.toFixed(4),
          ias: +o.ias.toFixed(1),
          vs: +o.vs.toFixed(2),
          rpm: Math.round(o.rpm || 0),
          thr: +(c.throttle || 0).toFixed(2),
          flp: +(o.flapPos || 0).toFixed(2),
          brk: +(c.spoiler || 0).toFixed(2),
          gr: +(fm.gearPos ?? 1).toFixed(2),
          ail: +(o.aileron || c.roll || 0).toFixed(2),
          elv: +(o.elevator || c.pitch || 0).toFixed(2),
          rud: +(o.rudder || c.yaw || 0).toFixed(2),
          gLoad: +(o.gLoad ?? 1).toFixed(2),
          gnd: o.onGround ? 1 : 0,
          smk: this.smokeOn ? 1 : 0,
          firing: o.firing ? 1 : 0,
          tugId: this.towedByTugId || '',
        });
      }
    }

    const myN = fm.pos[0], myE = fm.pos[1], myAlt = -fm.pos[2];
    const metric = S.units !== 'imperial';
    const now = performance.now();

    for (const p of this.peers.values()) {
      if (!p.hasState) continue;

      const loc = geo.toLocal(p.lat, p.lon);
      p.targetN = loc.n;
      p.targetE = loc.e;

      const jump = Math.hypot(p.targetN - p.n, p.targetE - p.e, p.targetAlt - p.alt);
      if (p.needsSnapLocal || jump > 450) {
        p.n = p.targetN;
        p.e = p.targetE;
        p.alt = p.targetAlt;
        p.quat.copy(p.targetQuat);
        p.needsSnapLocal = false;
      } else {
        // Extrapolate along velocity for up to 1.2s after last packet, plus smooth correction toward target
        const ageS = (now - p.lastRxAt) / 1000;
        const extrap = ageS < 1.2 ? 1 : 0;
        const k = Math.min(1, dt * 7.5);
        p.n += p.vn * dt * extrap + (p.targetN + p.vn * Math.min(ageS, 0.25) - p.n) * k;
        p.e += p.ve * dt * extrap + (p.targetE + p.ve * Math.min(ageS, 0.25) - p.e) * k;
        p.alt += (-p.vd) * dt * extrap + (p.targetAlt - p.vd * Math.min(ageS, 0.25) - p.alt) * k;
        p.quat.slerp(p.targetQuat, Math.min(1, dt * 10));
      }

      const dH = Math.hypot(p.e - myE, p.n - myN);
      const dV = p.alt - myAlt;
      p.distM = Math.hypot(dH, dV);

      const dx = p.e - cam.e, dy = p.alt - cam.u, dz = -(p.n - cam.n);
      const distCam = Math.hypot(dx, dy, dz);
      const vis = distCam < 24000;

      if (p.aircraftObj) {
        p.aircraftObj.group.visible = vis;
        if (vis) {
          p.aircraftObj.group.position.set(dx, dy, dz);
          p.aircraftObj.group.quaternion.copy(p.quat);
          const fo = this._fakeOut, fc = this._fakeCtl;
          fo.gLoad = p.gLoad;
          fo.aileron = p.ail;
          fo.elevator = p.elv;
          fo.rudder = p.rud;
          fo.flapPos = p.flp;
          fo.rpm = p.rpm;
          fo.firing = !!p.firing;
          fo.onGround = !!p.gnd;
          fo.wheelSpeed = p.gnd ? p.ias : 0;
          fo.ias = p.ias;
          fc.spoiler = p.brk;
          fc.mags = !!p.firing;
          p.aircraftObj.update(fo, fc, dt, time, night, illum, p.gr);
        }
      }

      if (p.plate) {
        p.plate.sprite.visible = vis && distCam > 4 && distCam < 18000;
        if (p.plate.sprite.visible) {
          const shortName = p.def.name.replace(/^Schleicher |^Schempp-Hirth |^Jonker |^Piper |^Cessna |^Diamond |^Cirrus |^Robin |^Dassault /, '');
          const altStr = metric ? `${Math.round(p.alt)} m` : `${Math.round(p.alt / FT)} ft`;
          const spdStr = p.def.engine
            ? (metric ? `${Math.round(p.ias * 3.6)} km/h` : `${Math.round(p.ias / KT)} kt`)
            : `${p.vs >= 0 ? '+' : ''}${p.vs.toFixed(1)} m/s`;
          drawNameplate(p.plate, p.cs, shortName, altStr, spdStr, !!p.def.engine);

          const liftY = clamp(2.8 + distCam * 0.018, 2.8, 42);
          p.plate.sprite.position.set(dx, dy + liftY, dz);
          const sc = clamp(distCam * 0.055, 2.4, 95);
          p.plate.sprite.scale.set(sc * 3.6, sc * 0.9, 1);
        }
      }

      if (p.smoke) {
        const aft = 3.2;
        const sn = p.n - Math.cos(p.hdg) * aft;
        const se = p.e - Math.sin(p.hdg) * aft;
        p.smoke.pushSample(dt, !!p.smk, sn, se, p.alt);
        p.smoke.render(cam);
      }

      // Inject into cockpit MFD moving-map & FLARM collision radar!
      if (skyLife && dH < 25000) {
        const isOurTug = p.id === this.towedByTugId || p.id === this.towingGliderId;
        const threat = !isOurTug && !p.gnd && !fm.out.onGround && dH < 480 && Math.abs(dV) < 130
          ? (dH < 220 && Math.abs(dV) < 60 ? 2 : 1)
          : 0;
        skyLife.traffic.push({
          id: p.cs,
          e: p.e,
          n: p.n,
          alt: p.alt,
          hdg: p.hdg,
          dH,
          dV,
          threat,
          isPlayer: true,
        });
        if (threat > 0 && (!skyLife.flarmAlert || threat > skyLife.flarmAlert.level || dH < skyLife.flarmAlert.dist)) {
          skyLife.flarmAlert = { id: p.cs, dist: Math.round(dH), dAlt: Math.round(dV), level: threat };
        }
      }
    }

    // Draw 3D tow rope behind us when WE are the towplane towing a remote glider player!
    if (this.tugRopeLine) {
      const gl = this.towingGliderId ? this.peers.get(this.towingGliderId) : null;
      if (gl && gl.hasState && Math.hypot(gl.n - myN, gl.e - myE) < 220) {
        const tailBack = 4.4;
        const a = {
          n: myN - Math.cos(fm.out.heading) * tailBack,
          e: myE - Math.sin(fm.out.heading) * tailBack,
          alt: myAlt + Math.sin(fm.out.pitch) * tailBack + 0.1,
        };
        const noseFwd = 2.4;
        const b = {
          n: gl.n + Math.cos(gl.hdg) * noseFwd,
          e: gl.e + Math.sin(gl.hdg) * noseFwd,
          alt: gl.alt + 0.1,
        };
        const dist = Math.hypot(a.n - b.n, a.e - b.e, a.alt - b.alt);
        const sag = Math.min(5.0, Math.sqrt(Math.max(0, 48 - dist) * 1.4));
        const arr = this.tugRopeGeo.attributes.position.array;
        for (let i = 0; i <= 20; i++) {
          const f = i / 20;
          const rn = b.n + (a.n - b.n) * f;
          const re = b.e + (a.e - b.e) * f;
          const rAlt = b.alt + (a.alt - b.alt) * f - 4 * f * (1 - f) * sag;
          arr[i * 3] = re - cam.e;
          arr[i * 3 + 1] = rAlt - cam.u;
          arr[i * 3 + 2] = -(rn - cam.n);
        }
        this.tugRopeGeo.attributes.position.needsUpdate = true;
        this.tugRopeLine.visible = true;
      } else {
        this.tugRopeLine.visible = false;
      }
    }
  }
}
