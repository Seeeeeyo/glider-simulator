// End-to-end Multiplayer & Live Cloudflare Edge Durable Object verification suite:
//   1. Two real WebSocket clients connecting to wss://glider-simulator.red-smoke-c05c.workers.dev/mp
//   2. 6-DOF WGS-84 state sync -> local Geo dead-reckoning & FLARM radar injection
//   3. Live Player-to-Player Aerotow 240 Hz rope physics & weak-link / release signaling
//   4. Unicom 122.80 chat broadcast + SQLite history persistence on late join
//   5. Synchronized 30 km XC Race start, split-time standings & stop
import { FlightModel, stillAir } from '../js/fdm.js';
import { Geo } from '../js/geo.js';
import { LaunchSystem } from '../js/soaring.js';
import { XcTask } from '../js/xc-task.js';
import { MultiplayerClient, CLOUD_MP_WS } from '../js/multiplayer.js';
import ASK21 from '../js/aircraft/ask21.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` · ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? ` · ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectRawWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      const idx = waiters.findIndex((w) => w.pred(m));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(m);
      } else {
        inbox.push(m);
      }
    };
    ws.onerror = (e) => reject(e);
    ws.waitFor = (pred, timeoutMs = 6000) => {
      const hitIdx = inbox.findIndex(pred);
      if (hitIdx >= 0) return Promise.resolve(inbox.splice(hitIdx, 1)[0]);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('WS timeout waiting for packet')), timeoutMs);
        waiters.push({ pred, resolve: res, timer });
      });
    };
    ws.onopen = () => resolve(ws);
  });
}

const room = `TEST-${Date.now().toString(36).toUpperCase()}`;
const urlA = `${CLOUD_MP_WS}?room=${room}&cs=HB-TUG&plane=dr400&apt=LSGS&aptName=Sion`;
const urlB = `${CLOUD_MP_WS}?room=${room}&cs=HB-GLD&plane=ask21&apt=LSGS&aptName=Sion`;

// ---- 1. Connect two live clients to Cloudflare Edge Durable Object
const wsA = await connectRawWs(urlA);
const welA = await wsA.waitFor((m) => m.t === 'welcome');
check('Pilot A receives welcome from Cloudflare Durable Object', !!welA.id && welA.room === room, `id=${welA.id}, room=${welA.room}`);

const wsB = await connectRawWs(urlB);
const [welB, joinOnA] = await Promise.all([
  wsB.waitFor((m) => m.t === 'welcome'),
  wsA.waitFor((m) => m.t === 'join' && m.peer?.cs === 'HB-GLD'),
]);
check('Pilot B sees Pilot A in initial peers & Pilot A receives live join event', welB.peers.length === 1 && welB.peers[0].cs === 'HB-TUG' && !!joinOnA, `peers=${welB.peers.length}`);

// ---- 2. Ping / Pong RTT
const t0 = performance.now();
wsA.send(JSON.stringify({ t: 'ping', c: t0 }));
const pong = await wsA.waitFor((m) => m.t === 'pong');
const rtt = Math.round(performance.now() - pong.c);
check('Ping/Pong round-trip succeeds on edge WebSocket', pong.c === t0 && rtt >= 0 && rtt < 3000, `RTT = ${rtt} ms`);

// ---- 3. 6-DOF State Sync -> MultiplayerClient Dead-Reckoning & FLARM Threat
const geo = new Geo(46.2196, 7.3267); // Sion LSGS
const mpClient = new MultiplayerClient(null); // headless client
mpClient.selfId = welB.id;
const tugLat = geo.lat(140); // 140 m north of glider -> within 220 m FLARM Level 2!
const tugLon = geo.lon(20);
wsA.send(JSON.stringify({
  t: 's', cs: 'HB-TUG', plane: 'dr400', apt: 'LSGS', aptName: 'Sion',
  lat: tugLat, lon: tugLon, alt: 1210, vn: 32, ve: 0, vd: -2.2,
  r: 0.05, p: 0.08, h: 0, ias: 33, vs: 2.2, rpm: 2450, thr: 0.85, firing: 1, smk: 1,
}));
const rxState = await wsB.waitFor((m) => m.t === 's' && m.id === welA.id);
check('6-DOF WGS-84 state relays across room', Math.abs(rxState.lat - tugLat) < 1e-5 && rxState.rpm === 2450, `rpm=${rxState.rpm}, alt=${rxState.alt}m`);

mpClient._handleMessage(rxState);
const fmGlider = new FlightModel(ASK21, stillAir);
fmGlider.reset({ n: 0, e: 0, alt: 1200, heading: 0, speed: 28 });
const fakeSkyLife = { traffic: [], flarmAlert: null };
mpClient.update(1 / 60, {
  fm: fmGlider,
  geo,
  cam: { e: 0, n: 0, u: 1200 },
  S: { mode: 'fly', aircraftId: 'ask21', airport: { id: 'LSGS', name: 'Sion' }, units: 'metric' },
  skyLife: fakeSkyLife,
});
const peerTug = mpClient.peers.get(welA.id);
check('MultiplayerClient maps WGS-84 peer into local ENU meters', Math.abs(peerTug.n - 140) < 2.0 && Math.abs(peerTug.e - 20) < 2.0, `n=${peerTug.n.toFixed(1)}m, e=${peerTug.e.toFixed(1)}m`);
check('Nearby player injects into MFD traffic & triggers FLARM Level 2 alert', fakeSkyLife.traffic.length === 1 && fakeSkyLife.traffic[0].isPlayer && fakeSkyLife.flarmAlert?.level === 2, `dist=${fakeSkyLife.flarmAlert?.dist}m`);

// ---- 4. Live Player-to-Player Aerotow Physics (240 Hz rope pull)
const launch = new LaunchSystem(null);
fmGlider.reset({ n: peerTug.n - 57.0, e: peerTug.e, alt: 1208, heading: 0, speed: 30 }); // 57.0 m behind tug CG -> ~1.9 m rope stretch!
launch.setupPlayerAerotow(peerTug, fmGlider);
for (let i = 0; i < 12; i++) fmGlider.step(1 / 240);
check('Player-to-player aerotow generates real 240 Hz tow-rope tension', launch.attached && launch.mode === 'mp_aerotow' && launch.tension > 400, `T = ${Math.round(launch.tension)} N`);

wsB.send(JSON.stringify({ t: 'tow', action: 'hook', tugId: welA.id }));
const towHookRx = await wsA.waitFor((m) => m.t === 'tow' && m.action === 'hook');
check('Towplane receives live aerotow hook notification', towHookRx.tugId === welA.id && towHookRx.gliderCs === 'HB-GLD');

// ---- 5. Unicom 122.80 Chat + SQLite Persistence on New Join
wsB.send(JSON.stringify({ t: 'chat', text: 'Climbing +3.4 m/s over Sion ridge!' }));
const chatRx = await wsA.waitFor((m) => m.t === 'chat' && m.cs === 'HB-GLD');
check('Unicom 122.80 chat broadcasts to all pilots in room', chatRx.text.includes('+3.4 m/s'));

const wsC = await connectRawWs(`${CLOUD_MP_WS}?room=${room}&cs=N172SP&plane=c172s&apt=LSGS`);
const welC = await wsC.waitFor((m) => m.t === 'welcome');
check('Late-joining Pilot C receives persisted SQLite Unicom chat log', Array.isArray(welC.chat) && welC.chat.some((c) => c.text.includes('+3.4 m/s')), `history=${welC.chat.length}`);

// ---- 6. Synchronized 30 km XC Race & Standings
wsA.send(JSON.stringify({
  t: 'race', action: 'start', apt: 'LSGS', siteName: 'Sion', lat0: 46.2196, lon0: 7.3267, heading: 0.4,
  waypoints: [
    { name: 'TP1 Ridge', lat: 46.29, lon: 7.38, r: 500 },
    { name: 'TP2 Valley', lat: 46.24, lon: 7.49, r: 500 },
    { name: 'Sion Finish', lat: 46.2196, lon: 7.3267, r: 650 },
  ],
}));
const raceStart = await wsB.waitFor((m) => m.t === 'race' && m.action === 'start');
const xc = new XcTask({ add() {} });
xc.loadSharedRace(raceStart.race, geo, 0);
check('Shared XC race loads global turnpoints into local 3D cylinders', xc.enabled && xc.waypoints.length === 3, `totalDist=${(xc.totalDistM / 1000).toFixed(1)} km`);

wsB.send(JSON.stringify({ t: 'race', action: 'progress', activeIdx: 1, distRemKm: 18.4, speedKmh: 136 }));
const raceStand = await wsA.waitFor((m) => m.t === 'race' && m.action === 'standings');
check('Shared XC race ranks live pilot split times', raceStand.standings.length === 1 && raceStand.standings[0].speedKmh === 136, `leader=${raceStand.standings[0].cs}`);

wsA.close();
wsB.close();
wsC.close();
await sleep(150);

console.log(`\nMultiplayer & Cloudflare Edge suite: ${passed}/${passed + failed} checks passed.`);
if (failed > 0) process.exit(1);
