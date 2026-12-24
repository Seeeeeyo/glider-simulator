import * as THREE from '../vendor/three.module.js';
import { FlightModel, Autopilot, KT, FT, D2R, stillAir } from './fdm.js';
import { Geo } from './geo.js';
import { Terrain } from './terrain.js';
import { Scenery } from './scenery.js';
import { Clouds } from './clouds.js';
import { Pipeline } from './render.js';
import { makeSky, Precipitation } from './sky.js';
import { updateAtmosphere, sunPosition } from './atmo.js';
import { Air, fetchLive, presetWeather, describe } from './weather.js';
import { buildAircraft, buildGroundShadow } from './aircraft.js';
import { buildCockpit, EYE } from './cockpit.js';
import { Sound } from './audio.js';
import { Input } from './input.js';
import { Nav, Coupler, loadNavaids } from './nav.js';
import { Systems } from './systems.js';
import { SAILPLANES, SMALL_AIRCRAFT, FIGHTER_JETS, AIRCRAFT, DEFAULT_AIRCRAFT } from './aircraft/index.js';
import { live, setImagerySource } from './config.js';
import { AIRPORTS, resolveAirport, searchWorldPlaces, layoutRunways, pickRunway, RunwayLights, loadRunwayData } from './airports.js';
import { ThermalField, ThermalVisuals, LaunchSystem, GlideComputer, THERMAL_PRESETS } from './soaring.js';
import { SkyLife, IgcLogger } from './skylife.js';
import { XcTask } from './xc-task.js';
import { isTouchDevice, FrameGovernor } from './device.js';
import { HardwareBridge } from './hardware.js';
import { GooglePhotorealisticTiles, GOOGLE_PROXY_TOKEN, getSavedGoogleKey, saveGoogleKey, isGoogleKeyCleared } from './google-tiles.js';
import { MultiplayerClient } from './multiplayer.js';
import { AirspaceMap } from './map-view.js';
import { WorldEnhancer3D } from './airport-3d.js';
import { registerWorldServiceWorker, worldCacheStats, countCachedTiles, clearAllWorldCaches } from './world-cache.js';
import { AutoLand, computeIlsDeviation } from './autoland.js';

const $ = (id) => document.getElementById(id);

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;

const world = new THREE.Scene();
const near = new THREE.Scene();
const worldCam = new THREE.PerspectiveCamera(62, 1, 1, 800000);
const nearCam = new THREE.PerspectiveCamera(62, 1, 0.06, 80);
worldCam.matrixAutoUpdate = true;

const clouds = new Clouds();
const pipeline = new Pipeline(renderer, clouds);
world.add(makeSky());
const googleTiles = new GooglePhotorealisticTiles(world, worldCam, renderer);
const groundShadow = buildGroundShadow();
world.add(groundShadow);

const showCredit = () => {
  $('imgCredit').innerHTML = googleTiles.enabled ? googleTiles.getCreditHtml() : live.source.credit;
};
showCredit();
window.addEventListener('cayley-imagery', showCredit);

let aircraft = null, cockpit = null;
const sunLight = new THREE.DirectionalLight(0xffffff, 3);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(4096, 4096);
Object.assign(sunLight.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 60 });
sunLight.shadow.camera.updateProjectionMatrix();
sunLight.shadow.bias = -0.0004; sunLight.shadow.normalBias = 0.018;
const bounce = new THREE.Color(), glassSky = new THREE.Color(), glassGlint = new THREE.Color();
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
const cabin = new THREE.PointLight(0xffffff, 0, 3.2, 1.2);
near.add(sunLight, sunLight.target, hemi);
const precip = new Precipitation();
near.add(precip.lines);

const air = new Air();
const thermals = new ThermalField();
air.thermals = thermals;
const thermalVis = new ThermalVisuals(world);
const skyLife = new SkyLife(world);
const worldEnhancer = new WorldEnhancer3D(world);
const xcTask = new XcTask(world);
const igc = new IgcLogger();
const launch = new LaunchSystem(world);
const glide = new GlideComputer();
const hw = new HardwareBridge();
const mp = new MultiplayerClient(world);
const airspaceMap = new AirspaceMap({
  container: $('airspaceMap'),
  canvas: $('airspaceMapCanvas'),
  airports: AIRPORTS,
});
const nav = new Nav();
const autoLand = new AutoLand();
let fm = null, ap = null, systems = null, coupler = null;
const sound = new Sound();
const input = new Input(canvas);

const storedUnits = (() => { try { return localStorage.getItem('units') || 'metric'; } catch (e) { return 'metric'; } })();
const touchDevice = isTouchDevice();
document.body.classList.toggle('touch-device', touchDevice);
const defaultQuality = touchDevice ? 'tablet' : 'ultra';
// Older versions saved 'ultra' for everyone at startup, so on a tablet only a preset the pilot picked counts
const storedQuality = (() => {
  try { return ((!touchDevice || localStorage.getItem('glider.qualityPicked')) && localStorage.getItem('glider.quality')) || defaultQuality; } catch (e) { return defaultQuality; }
})();

const QUALITY_PRESETS = {
  ultra: {
    label: 'Ultra · Native 60–144 FPS',
    targetWidth: 2560, maxWidth: 3840, maxHeight: 2160, maxScale: 2.0,
    cloudScale: 0.60, sharpness: 0.62, shadowSize: 2048,
    tiles: { errorTarget: 6.0, cacheBytes: Math.round(1.8 * 1024 * 1024 * 1024), dracoWorkers: 8, parseJobs: 10, downloadJobs: 32 },
  },
  high: {
    label: 'High · Crisp',
    targetWidth: 1920, maxWidth: 2560, maxHeight: 1600, maxScale: 1.5,
    cloudScale: 0.50, sharpness: 0.45, shadowSize: 2048,
    tiles: { errorTarget: 10.0, cacheBytes: Math.round(1.0 * 1024 * 1024 * 1024), dracoWorkers: 6, parseJobs: 8, downloadJobs: 26 },
  },
  balanced: {
    label: 'Balanced · Max FPS',
    targetWidth: 1600, maxWidth: 1920, maxHeight: 1200, maxScale: 1.0,
    cloudScale: 0.42, sharpness: 0.25, shadowSize: 1024,
    tiles: { errorTarget: 16.0, cacheBytes: 420 * 1024 * 1024, dracoWorkers: 4, parseJobs: 5, downloadJobs: 20 },
  },
  tablet: {
    label: 'Tablet · Smooth & Cool',
    targetWidth: 1280, maxWidth: 1600, maxHeight: 1200, maxScale: 1.25,
    cloudScale: 0.36, sharpness: 0.45, shadowSize: 1024, samples: 2, gaugeHz: 30,
    tiles: { errorTarget: 20.0, cacheBytes: 240 * 1024 * 1024, dracoWorkers: 2, parseJobs: 3, downloadJobs: 12 },
  },
};

const gpuRendererName = (() => {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || 'WebGL GPU');
  } catch (e) { return 'WebGL GPU'; }
})();
const isSoftwareGl = /SwiftShader|llvmpipe|Software/i.test(gpuRendererName);

const S = {
  mode: 'menu', view: 'orbit', cockpitView: 'cockpit', paused: false, token: 0,
  airport: null, geo: null, terrain: null, scenery: null, lights: null, runways: [], dep: null,
  aircraftId: DEFAULT_AIRCRAFT, def: null,
  weatherMode: 'fair', weather: null, timeMode: 'noon', date: new Date(), startMode: 'demo',
  autoFlight: false, autoFlightT: 0, autoHintCooldown: 0,
  units: storedUnits === 'imperial' ? 'imperial' : 'metric',
  quality: QUALITY_PRESETS[storedQuality] ? storedQuality : defaultQuality,
  dumpingBallast: false, starterT: 0,
  settled: false, hud: true, orbit: 0.55, chaseHdg: 0,
  flyby: null, lastTouch: 0, fade: 0.75, elapsed: 0, hint: false,
};

const cam = { e: 0, n: 0, u: 0 };
const H = 1 / 240;
let frames = 0;
const governor = new FrameGovernor();
let acc = 0, last = performance.now(), hudT = 0, hwUiT = 0, frameAvg = 16;
let pixelRatio = Math.max(window.devicePixelRatio || 1, 2.0);
let needsResize = true;
let pendingPixelRatio = null;
let pendingQuality = null;
let lastClientW = 0, lastClientH = 0;
let hasRenderedFrame = false;
const drawSize = new THREE.Vector2();
let activeThermals = [], thermalRefreshT = 0;

// Sailplane & General Aviation training faults
const GLIDER_FAULTS = {
  ropeBreak: { name: 'Premature tow rope break' },
  pitotBlock: { name: 'Blocked pitot tube (insect/ice)' },
  staticBlock: { name: 'Blocked static port (ASI & Vario)' },
  trimRunaway: { name: 'Jammed elevator trim' },
  spoilerJam: { name: 'Airbrake asymmetry / gust' },
};
const GA_FAULTS = {
  engineFail: { name: 'Total engine failure (practice forced landing)' },
  partialPower: { name: 'Partial power loss / rough engine' },
  magnetoFail: { name: 'Single magneto failure' },
  vacuumFail: { name: 'Vacuum pump failure (attitude gyro)' },
  alternatorFail: { name: 'Alternator failure (battery drain)' },
  pitotBlock: { name: 'Pitot tube icing / blockage' },
  flapFail: { name: 'Electric flap motor failure' },
  trimRunaway: { name: 'Elevator trim runaway' },
};
const JET_FAULTS = {
  engineFail: { name: 'Jet flameout (practice airstart with E or forced landing)' },
  magnetoFail: { name: 'Afterburner blowout (dry military thrust only)' },
  partialPower: { name: 'Compressor stall / turbine surge' },
  alternatorFail: { name: 'IDG generator failure (battery reserve)' },
  pitotBlock: { name: 'Supersonic pitot icing / blockage' },
  flapFail: { name: 'Flaperon / flap hydraulic fault' },
  trimRunaway: { name: 'Stabilator pitch trim runaway' },
};

launch.onRelease = (reason) => {
  sound.clunk(1.0);
  if (cockpit) cockpit.triggerTowPull();
  if (mp.towedByTugId) {
    mp.sendTowEvent('release', mp.towedByTugId, 0, reason);
    mp.towedByTugId = null;
  }
  toast(reason, '', 2.8);
};
xcTask.onCapture = (wpName, nextInfo, finished) => {
  sound.clunk(0.9);
  toast(finished ? `XC Task Complete!` : `Turnpoint Captured: ${wpName}`, finished ? nextInfo : `Next: ${nextInfo}`, 3.8);
  if (mp.activeRace && fm) {
    const sum = xcTask.getHudSummary(fm);
    mp.sendRaceProgress(xcTask.activeIdx, sum ? sum.remKm : 0, sum ? sum.speedKmh : 0, sum && sum.finishedMs ? sum.finishedMs : 0);
  }
};

// ------------------------------------------------------------------ UI & Controls
let toastT = 0;
function toast(msg, sub = '', hold = 2.4) {
  $('toast').innerHTML = msg + (sub ? `<small>${sub}</small>` : '');
  $('toast').classList.add('on');
  toastT = hold;
}

const GLIDER_KEYS = [
  [null, '↑ ↓ ← →', 'Stick (↓ Nose Up · ↑ Nose Down · ← → Roll)'],
  [['KeyA', 'KeyD'], 'A  D', 'Rudder pedals'],
  [['KeyS', 'KeyW'], 'S  W', 'Airbrakes out / in'],
  [['KeyZ'], 'Z', 'Toggle hands-free Auto-Flight'],
  [['KeyN'], 'N', 'Auto-Land (ILS approach & full stop)'],
  [['KeyY'], 'Y / Btn 3', 'Tow release'],
  [null, 'Tab / Btn 2', 'Hold spring-trim'],
  [['KeyI', 'KeyK'], 'I  K', 'Fine trim'],
  [['KeyF', 'KeyV'], 'F  V', 'Camber flaps'],
  [['KeyG'], 'G / Btn 4', 'Landing gear / Canopy view'],
  [['KeyB'], 'B / Btn 5', 'Dump water ballast'],
  [null, '. / Space', 'Wheel brake'],
  [['Minus', 'Equal'], '-  =', 'MacCready − / +'],
  [['Digit0'], '0', 'Audio variometer'],
  [['KeyC'], '1 2 3 4 / C', 'Cockpit · Canopy · Chase · Fly-By'],
  [['Digit5'], '5', 'Live Airspace Map (all pilots)'],
  [['KeyU'], 'U', 'Metric / Imperial'],
  [['KeyM'], 'M', 'Thermal markers'],
  [['KeyX'], 'X', 'XC Triangle racing task'],
  [['KeyO'], 'O', 'Wingtip / aerobatic smoke'],
  [['Slash'], '/', 'Multiplayer & Unicom 122.80'],
  [['KeyL'], 'L', 'Download .IGC flight log'],
  [['KeyQ'], 'Q', 'Set QNH'],
  [['KeyR'], 'R', 'Restart launch'],
  [['KeyP'], 'P', 'Pause'],
  [null, 'Esc', 'Launch menu'],
];

const GA_KEYS = [
  [null, '↑ ↓ ← →', 'Yoke / Stick (↓ Pull Up · ↑ Push Down · ← → Roll)'],
  [['KeyW', 'KeyS'], 'W  S', 'Throttle increase / decrease'],
  [['Semicolon', 'Quote'], ';  \'', 'Mixture lean / rich (altitude leaning)'],
  [['Comma', 'Equal'], ',  =', 'Constant-speed prop RPM − / +'],
  [['KeyA', 'KeyD'], 'A  D', 'Rudder pedals & nosewheel steering'],
  [['KeyF', 'KeyV'], 'F  V', 'Flaps down / up (detents)'],
  [['KeyI', 'KeyK'], 'I  K', 'Elevator trim nose down / up'],
  [null, 'Tab / Btn 2', 'Hold spring-trim'],
  [null, '. / Space / B', 'Toe brakes · B Parking brake'],
  [['KeyE'], 'E', 'Engine starter / magnetos'],
  [['Digit8', 'Minus'], '8  -', 'Pitot heat (8) · Carb heat (-)'],
  [['Digit9', 'Digit0'], '9  0', 'Sync gyro to compass (9) · Fuel tank (0)'],
  [['Digit6', 'Digit7'], '6  7  Y  \\', 'NAV1 tune (6) · VLOC/GPS (7) · Center OBS (Y) · Couple APR (\\)'],
  [['KeyZ'], 'Z', 'Toggle hands-free Auto-Flight'],
  [['KeyN'], 'N', 'Auto-Land (ILS approach & full stop)'],
  [['KeyC'], '1 2 3 4 / C', 'Cockpit · Nose · Chase · Fly-By'],
  [['Digit5'], '5', 'Live Airspace Map (all pilots)'],
  [['KeyU'], 'U', 'Metric / Imperial (km/h · m vs kt · ft)'],
  [['KeyX'], 'X', 'Cross-country GPS waypoints'],
  [['KeyO'], 'O', 'Aerobatic smoke trail'],
  [['Slash'], '/', 'Multiplayer & Unicom 122.80'],
  [['KeyL'], 'L', 'Download .IGC GPS tracklog'],
  [['KeyQ'], 'Q', 'Set altimeter QNH'],
  [['KeyR'], 'R', 'Restart flight'],
  [['KeyP'], 'P', 'Pause'],
  [null, 'Esc', 'Aircraft & world menu'],
];

const JET_KEYS = [
  [null, '↑ ↓ ← →', 'Stick / Sidestick (↓ Pull Up · ↑ Push Down · ← → Roll)'],
  [['KeyW', 'KeyS'], 'W  S', 'Throttle & Afterburner (>84% lights AB!)'],
  [['KeyA', 'KeyD'], 'A  D', 'Rudder pedals & nosewheel steering'],
  [['KeyG'], 'G / Btn 4', 'Retractable landing gear up / down'],
  [['KeyB'], 'B / Btn 5', 'Dorsal speedbrake deploy / retract'],
  [['KeyF', 'KeyV'], 'F  V', 'Combat / landing flaps'],
  [['KeyI', 'KeyK'], 'I  K', 'Pitch trim nose down / up'],
  [null, 'Tab / Btn 2', 'Hold spring-trim'],
  [null, '. / Space', 'Anti-skid wheel brakes'],
  [['KeyE'], 'E', 'Jet FADEC starter / fuel cutoff'],
  [['Digit8', 'Digit9'], '8  9  0', 'Pitot heat (8) · Sync gyro (9) · Fuel feed (0)'],
  [['Digit6', 'Digit7'], '6  7  Y  \\', 'TACAN/NAV1 (6) · VLOC/GPS (7) · Center OBS (Y) · Couple ILS (\\)'],
  [['KeyZ'], 'Z', 'Toggle hands-free Auto-Flight'],
  [['KeyN'], 'N', 'Auto-Land (ILS approach & full stop)'],
  [['KeyC'], '1 2 3 4 / C', 'Cockpit · HUD Nose · Chase · Supersonic Fly-By'],
  [['Digit5'], '5', 'Live Airspace Map (all pilots)'],
  [['KeyU'], 'U', 'Metric / Imperial (km/h · m vs kt · ft)'],
  [['KeyX'], 'X', 'Cross-country GPS waypoints'],
  [['KeyO'], 'O', 'Wingtip / aerobatic smoke'],
  [['Slash'], '/', 'Multiplayer & Unicom 122.80'],
  [['KeyL'], 'L', 'Download .IGC GPS tracklog'],
  [['KeyQ'], 'Q', 'Set altimeter QNH'],
  [['KeyR'], 'R', 'Restart flight'],
  [['KeyP'], 'P', 'Pause'],
  [null, 'Esc', 'Aircraft & world menu'],
];

let cachedKeyLayout = null;
function drawKeys(layout = cachedKeyLayout) {
  if (layout) cachedKeyLayout = layout;
  const isJet = !!(S.def && S.def.engine && S.def.engine.jet);
  const list = isJet ? JET_KEYS : (S.def && S.def.engine ? GA_KEYS : GLIDER_KEYS);
  $('keys').innerHTML = list.map(([codes, label, what]) => {
    const l = codes && cachedKeyLayout ? codes.map((c) => (cachedKeyLayout.get(c) || c.replace('Key', '')).toUpperCase()).join('  ') : label;
    return `<div class="key-item"><kbd>${l}</kbd><span>${what}</span></div>`;
  }).join('');
}
drawKeys(null);
if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then(drawKeys).catch(() => {});

function syncPopoverState() {
  if ($('planeBtn')) $('planeBtn').setAttribute('aria-expanded', String(!$('planeList').hidden));
  if ($('airportBtn')) $('airportBtn').setAttribute('aria-expanded', String(!$('airportList').hidden));
}

function fitOpenPopover() {
  for (const [btnId, listId] of [['planeBtn', 'planeList'], ['airportBtn', 'airportList']]) {
    const list = $(listId), btn = $(btnId);
    if (!list || list.hidden || !btn) continue;
    const rect = btn.getBoundingClientRect();
    const avail = Math.max(190, Math.min(460, window.innerHeight - rect.bottom - 20));
    list.style.maxHeight = `${Math.round(avail)}px`;
  }
}

function closePopovers(except = null) {
  for (const id of ['keys', 'faults', 'planeList', 'airportList']) {
    if (id !== except) $(id).hidden = true;
  }
  syncPopoverState();
}

// Track #flightBar live height so drawers, banners, popovers & narrow HUD never collide with wrapped action pills
if (typeof ResizeObserver !== 'undefined' && $('flightBar')) {
  const syncFlightBarHeight = () => {
    const h = $('flightBar').hidden ? 0 : Math.ceil($('flightBar').getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty('--flightbar-h', `${h}px`);
  };
  new ResizeObserver(syncFlightBarHeight).observe($('flightBar'));
  window.addEventListener('resize', () => { syncFlightBarHeight(); fitOpenPopover(); });
}

document.addEventListener('pointerdown', (e) => {
  if (!$('planeList').hidden && !e.target.closest('#planeBtn, #planeList')) closePopovers();
  if (!$('airportList').hidden && !e.target.closest('#airportBtn, #airportList')) closePopovers();
});

$('keysBtn').onclick = () => { const show = $('keys').hidden; closePopovers('keys'); $('keys').hidden = !show; };
$('faultsBtn').onclick = () => { const show = $('faults').hidden; closePopovers('faults'); $('faults').hidden = !show; };
$('hwBtn').onclick = () => { $('mpDrawer').hidden = true; if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); $('hwDrawer').hidden = !$('hwDrawer').hidden; closePopovers(); };
$('menuHwBtn').onclick = () => { $('mpDrawer').hidden = true; if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); $('hwDrawer').hidden = !$('hwDrawer').hidden; closePopovers(); };
$('hwClose').onclick = () => { $('hwDrawer').hidden = true; };

function syncMapBtn() {
  if ($('mapBtn')) {
    $('mapBtn').classList.toggle('pill-accent', airspaceMap.open);
    $('mapBtn').textContent = airspaceMap.open ? (airspaceMap.mini ? 'Map: Mini' : 'Map: Open') : 'Map';
  }
}

function toggleAirspaceMap(opts = {}) {
  const next = opts.force !== undefined ? !!opts.force : !airspaceMap.open;
  if (next) {
    $('hwDrawer').hidden = true;
    $('mpDrawer').hidden = true;
    closePopovers();
  }
  airspaceMap.setOpen(next, opts);
  syncMapBtn();
}

$('mapBtn').onclick = () => toggleAirspaceMap();
if ($('mpOpenMapBtn')) {
  $('mpOpenMapBtn').onclick = () => toggleAirspaceMap({ force: true, mini: false, fitAll: mp.peers.size > 0 });
}
$('mapCloseBtn').onclick = () => toggleAirspaceMap({ force: false });
$('mapFollowBtn').onclick = () => airspaceMap.centerOnSelf(true);
$('mapFitBtn').onclick = () => airspaceMap.fitAll();
$('mapMiniBtn').onclick = () => { airspaceMap.toggleMini(); syncMapBtn(); };
$('mapZoomIn').onclick = () => airspaceMap.zoomStep(1);
$('mapZoomOut').onclick = () => airspaceMap.zoomStep(-1);
$('mapLayerSeg').onclick = (e) => {
  const b = e.target.closest('button[data-layer]');
  if (b) airspaceMap.setLayer(b.dataset.layer);
};
$('mapPilotList').onclick = (e) => {
  const selfBtn = e.target.closest('button[data-map-self]');
  if (selfBtn) { airspaceMap.centerOnSelf(true); return; }
  const peerBtn = e.target.closest('button[data-map-peer]');
  if (peerBtn) airspaceMap.selectPeer(peerBtn.dataset.mapPeer, true);
};
$('mapSelectedCard').onclick = (e) => {
  const b = e.target.closest('button[data-map-act]');
  if (!b) return;
  const act = b.dataset.mapAct;
  if (act === 'deselect') { airspaceMap.selectedPeerId = null; airspaceMap._syncDomUi(); }
  else if (act === 'follow') { airspaceMap.selectPeer(b.dataset.id, true); }
  else if (act === 'wing') { toggleAirspaceMap({ force: false }); joinWingman(b.dataset.id); }
  else if (act === 'tow') { toggleAirspaceMap({ force: false }); hookBehindPeer(b.dataset.id); }
};

function toggleMpDrawer(focusChat = false) {
  const show = $('mpDrawer').hidden;
  $('hwDrawer').hidden = true;
  if (show && airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false });
  closePopovers();
  $('mpDrawer').hidden = !show;
  if (show) {
    renderMpUi();
    if (focusChat) setTimeout(() => $('mpChatInput').focus(), 20);
  }
}
$('mpBtn').onclick = () => toggleMpDrawer(false);
$('menuMpBtn').onclick = () => toggleMpDrawer(false);
$('mpClose').onclick = () => { $('mpDrawer').hidden = true; };

// Populate categorized Sailplane, Small Aircraft & Fighter Jet fleet
const compactSpec = (s) => String(s || '').replace(/Mach\s+/g, 'M');
const renderFleetGroup = (title, sub, group) => `
  <div class="fleet-sec">
    <div class="fleet-cat"><span>${title}</span><em>${sub}</em></div>
    <div class="fleet-items">
      ${Object.values(group).map((a) => `<button type="button" data-id="${a.id}"><strong>${a.name}</strong><span>${compactSpec(a.power || a.role || '')}</span></button>`).join('')}
    </div>
  </div>`;
$('planeGrid').innerHTML =
  renderFleetGroup('Fighter Jets', `${Object.keys(FIGHTER_JETS).length} supersonic jets`, FIGHTER_JETS) +
  renderFleetGroup('Small Powered Aircraft', `${Object.keys(SMALL_AIRCRAFT).length} piston props`, SMALL_AIRCRAFT) +
  renderFleetGroup('Sailplanes & Gliders', `${Object.keys(SAILPLANES).length} gliders`, SAILPLANES);
$('planeBtn').onclick = () => {
  const show = $('planeList').hidden;
  closePopovers('planeList');
  $('planeList').hidden = !show;
  syncPopoverState();
  if (show) {
    fitOpenPopover();
    const active = $('planeGrid').querySelector('button.on');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }
};
$('planeGrid').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) { closePopovers(); setAircraft(b.dataset.id); }
};

$('airportGrid').innerHTML = AIRPORTS.map((a) => `<button type="button" data-id="${a.id}"><strong>${a.name}</strong><span>${a.where}</span></button>`).join('');
$('airportBtn').onclick = () => {
  const show = $('airportList').hidden;
  closePopovers('airportList');
  $('airportList').hidden = !show;
  syncPopoverState();
  if (show) {
    fitOpenPopover();
    setTimeout(() => $('icao').focus(), 20);
  }
};
$('airportGrid').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) { closePopovers(); setAirport(b.dataset.id); }
};

// Worldwide Place / Mountain / ICAO / Lat-Lon Search
let searchTimer = null, latestPlaces = [];
$('icao').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('icao').value.trim();
  if (q.length < 2) { $('placeResults').hidden = true; return; }
  searchTimer = setTimeout(async () => {
    const res = await searchWorldPlaces(q);
    latestPlaces = res;
    if (!res.length) { $('placeResults').hidden = true; return; }
    $('placeResults').innerHTML = res.map((p, idx) =>
      `<button type="button" data-idx="${idx}"><strong>${p.name}</strong><span>${p.where}${p.elev ? ` · ${Math.round(p.elev)} m` : ''}</span></button>`
    ).join('');
    $('placeResults').hidden = false;
  }, 220);
});

$('placeResults').onclick = async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const pick = latestPlaces[Number(b.dataset.idx)];
  if (!pick) return;
  $('airportList').hidden = true;
  $('placeResults').hidden = true;
  $('icao').value = '';
  await setAirport(pick);
};

async function submitSearch() {
  const q = $('icao').value.trim();
  if (q.length < 2) return;
  const ok = await setAirport(q);
  if (ok) {
    $('airportList').hidden = true;
    $('placeResults').hidden = true;
    $('icao').value = '';
  } else {
    $('icao').value = '';
    $('icao').placeholder = 'Location not found — try peak, city, ICAO, or lat,lon';
  }
}
$('icao').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitSearch(); });
$('searchGo').onclick = submitSearch;

const WORLD_WONDERS = [
  { name: 'Half Dome · Yosemite', where: 'California · USA', lat: 37.7459, lon: -119.5332, elev: 1200, code: 'PK' },
  { name: 'Grand Canyon', where: 'Arizona · USA', lat: 36.1069, lon: -112.1129, elev: 1850, code: 'PK' },
  { name: 'Mount Fuji', where: 'Honshu · Japan', lat: 35.3606, lon: 138.7274, elev: 1500, code: 'PK' },
  { name: 'Dolomites · Cortina', where: 'Belluno · Italy', lat: 46.5405, lon: 12.1357, elev: 1224, code: 'PK' },
  { name: 'Geirangerfjord', where: 'Møre og Romsdal · Norway', lat: 62.1008, lon: 7.2059, elev: 400, code: 'PK' },
  { name: 'Fitz Roy · El Chaltén', where: 'Patagonia · Argentina', lat: -49.3314, lon: -72.8863, elev: 850, code: 'PK' },
  { name: 'Table Mountain', where: 'Cape Town · South Africa', lat: -33.9628, lon: 18.4098, elev: 350, code: 'PK' },
  { name: 'Big Sur Coast', where: 'California · USA', lat: 36.2704, lon: -121.8081, elev: 320, code: 'PK' },
  { name: 'Matterhorn · Zermatt', where: 'Valais · Switzerland', lat: 45.9766, lon: 7.6586, elev: 1620, code: 'PK' },
  { name: 'Milford Sound', where: 'Fiordland · New Zealand', lat: -44.6716, lon: 167.9256, elev: 200, code: 'PK' },
  { name: 'Machu Picchu', where: 'Andes · Peru', lat: -13.1631, lon: -72.5450, elev: 2430, code: 'PK' },
  { name: 'Pokhara · Annapurna', where: 'Himalayas · Nepal', lat: 28.2096, lon: 83.9856, elev: 827, code: 'PK' },
];
$('randomSpot').onclick = async () => {
  const pick = WORLD_WONDERS[Math.floor(Math.random() * WORLD_WONDERS.length)];
  $('airportList').hidden = true;
  await setAirport(pick);
  toast(`Teleported to ${pick.name}`, pick.where, 2.8);
};

// Sailplane, GA & Fighter Jet Fault Injection
function renderFaults(powered, isJet = false) {
  const map = isJet ? JET_FAULTS : (powered ? GA_FAULTS : GLIDER_FAULTS);
  $('faults').innerHTML = Object.entries(map).map(([k, f]) => `<button type="button" data-f="${k}">${f.name}</button>`).join('') + '<button type="button" data-f="fix">Clear all faults</button>';
}
renderFaults(false);
$('faults').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const f = b.dataset.f;
  if (f === 'fix') {
    systems.repair();
    if (S.def && S.def.engine) { fm.ctl.mags = true; S.starterT = 1.2; }
    toast('All instrument, engine & airframe faults cleared', '', 1.8);
  } else if (f === 'ropeBreak') {
    if (launch.attached) launch.release(fm, 'Simulated rope break!');
    else toast('Not on tow', 'Launch on Aerotow or Winch to practice rope breaks', 2.2);
  } else if (f === 'engineFail') {
    systems.fail('engine');
    toast('Engine Failure!', 'Pitch for best glide & pick a landing field', 3.0);
  } else if (f === 'partialPower') {
    systems.fail('partial');
    toast('Partial Power Loss', 'Rough running · Reduced climb capability', 2.6);
  } else if (f === 'magnetoFail') {
    systems.fail('magneto');
    const isJet = !!(S.def && S.def.engine && S.def.engine.jet);
    toast(isJet ? 'Afterburner Inoperative' : 'Single Magneto Failure', isJet ? 'Dry military thrust available · No reheat' : 'Slight RPM drop & roughness', 2.4);
  } else if (f === 'vacuumFail') {
    systems.fail('vacuum');
    toast('Vacuum Pump Failed', 'Attitude & heading gyros spinning down', 2.6);
  } else if (f === 'alternatorFail') {
    systems.fail('alternator');
    toast('Alternator Offline', 'Running on battery reserve', 2.4);
  } else if (f === 'flapFail') {
    systems.fail('flaps');
    toast('Flap Motor Failed', 'Plan no-flap / current-flap approach speed', 2.4);
  } else if (f === 'pitotBlock') {
    systems.fail('pitot');
    toast('Pitot tube blocked', 'ASI behaves like an altimeter', 2.2);
  } else if (f === 'staticBlock') {
    systems.fail('static');
    toast('Static system fault injected', '', 1.8);
  } else if (f === 'trimRunaway') {
    systems.fail('trim');
    toast('Elevator trim fault', 'Hold yoke/stick firmly for approach', 2.4);
  } else if (f === 'spoilerJam') {
    fm.ctl.spoiler = Math.max(0.5, fm.ctl.spoiler);
    fm.ctl.throttle = fm.ctl.spoiler;
    toast('Airbrakes deployed 50%', 'Check glide path to field', 2.2);
  }
  $('faults').hidden = true;
};

function syncImageryButtons(activeId) {
  for (const b of $('imgSeg').children) b.classList.toggle('on', b.dataset.v === activeId);
}

function activateWorldLayer(val) {
  if (val === 'google3d') {
    const userKey = getSavedGoogleKey() || $('googleKeyInput').value.trim();
    const key = userKey || GOOGLE_PROXY_TOKEN;
    if (userKey) saveGoogleKey(userKey);
    if (googleTiles.setEnabled(true, key)) {
      try { localStorage.setItem('glider.worldMode', 'google3d'); } catch (e) {}
      syncImageryButtons('google3d');
      showCredit();
      toast('Google Earth 3D Photogrammetry', userKey ? 'Streaming 3D globe · Single 3-hour session locked' : 'Streaming 3D globe via built-in cloud proxy', 2.8);
    }
    return;
  }
  googleTiles.setEnabled(false);
  try { localStorage.setItem('glider.worldMode', val); } catch (e) {}
  setImagerySource(val);
  syncImageryButtons(val);
  showCredit();
  if (S.terrain) {
    S.terrain.demOnly = false;
    S.terrain.group.visible = true;
    S.terrain.resetImagery();
  }
  if (S.scenery) S.scenery.group.visible = true;
}

googleTiles.onFallback = (errMsg) => {
  googleTiles.setEnabled(false);
  try { localStorage.setItem('glider.worldMode', live.source.id); } catch (e) {}
  syncImageryButtons(live.source.id);
  showCredit();
  if (S.terrain) {
    S.terrain.demOnly = false;
    S.terrain.group.visible = true;
    S.terrain.resetImagery();
  }
  if (S.scenery) S.scenery.group.visible = true;
  toast('Switched to Satellite HD', errMsg, 4.2);
};

// Initialize GPU quality preset BEFORE starting Google 3D Tiles session so cache & worker limits apply immediately
applyGraphicsQuality(S.quality, false);
$('qualitySel').addEventListener('change', () => applyGraphicsQuality($('qualitySel').value, true));

// Initialize Google Earth 3D (saved personal key, or built-in Cloudflare Edge proxy out of the box!)
$('googleKeyInput').value = getSavedGoogleKey();
const savedWorldMode = (() => { try { return localStorage.getItem('glider.worldMode'); } catch (e) { return null; } })();
if (!savedWorldMode || savedWorldMode === 'google3d') {
  googleTiles.setEnabled(true, getSavedGoogleKey() || GOOGLE_PROXY_TOKEN);
  syncImageryButtons('google3d');
  showCredit();
} else {
  setImagerySource(savedWorldMode);
  syncImageryButtons(live.source.id);
}

$('googleSaveBtn').onclick = () => {
  const k = saveGoogleKey($('googleKeyInput').value);
  if (!k) {
    toast('Paste a Google Maps API key first', 'Enable "Map Tiles API" in Google Cloud Console', 2.6);
    $('googleKeyInput').focus();
    return;
  }
  activateWorldLayer('google3d');
};
$('googleKeyInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('googleSaveBtn').click();
});
$('googleClearBtn').onclick = () => {
  saveGoogleKey('');
  $('googleKeyInput').value = '';
  activateWorldLayer('esri');
  toast('API key cleared', 'Using keyless Esri Satellite HD + Procedural 3D World', 2.0);
};
if ($('clearWorldCacheBtn')) {
  $('clearWorldCacheBtn').onclick = async () => {
    await clearAllWorldCaches();
    cachedDiskCounts = { g3d: 0, open: 0, total: 0 };
    toast('Disk Tile Cache Cleared', 'Cached 3D DEM, satellite & Google 3D tiles removed', 2.2);
  };
}

for (const seg of document.querySelectorAll('.seg')) {
  seg.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const k = seg.dataset.key, val = b.dataset.v;
    if (k === 'imagery') {
      activateWorldLayer(val);
      return;
    }
    for (const o of seg.children) o.classList.toggle('on', o === b);
    if (k === 'time') { S.timeMode = val; applyTime(); }
    if (k === 'weather') setWeather(val).then(place);
    if (k === 'start') { S.startMode = val; place(); }
    if (k === 'thermals') { thermals.mode = val; updateMetarLine(); }
  };
}

// Flight bar & Hardware Drawer controls
$('fly').onclick = () => startFlight();
$('towBtn').onclick = () => releaseTow();
$('autoBtn').onclick = () => setAutoFlight(!S.autoFlight);
if ($('landBtn')) $('landBtn').onclick = () => setAutoLand(!autoLand.active);
$('xcBtn').onclick = () => toggleXcTask();
$('viewBtn').onclick = () => cycleView();
$('varioBtn').onclick = () => toggleVarioAudio();

let liveRealityOn = false;
async function toggleLiveReality() {
  liveRealityOn = !liveRealityOn;
  const btn = $('liveRealBtn');
  if (btn) btn.classList.toggle('live-on', liveRealityOn);
  if (liveRealityOn) {
    S.timeMode = 'now';
    for (const o of $('timeSeg').children) o.classList.toggle('on', o.dataset.v === 'now');
    for (const o of $('wxSeg').children) o.classList.toggle('on', o.dataset.v === 'live');
    applyTime();
    await setWeather('live');
    // Match thermal strength to real local sun elevation & convective index
    const sun = S.airport ? sunPosition(S.date, S.airport.lat, S.airport.lon) : { alt: 0.4 };
    const conv = S.weather ? (S.weather.convective || 0.5) : 0.5;
    const thMode = sun.alt <= 0.05 ? 'off' : conv > 1.1 ? 'booming' : conv > 0.55 ? 'classic' : 'weak';
    thermals.mode = thMode;
    for (const o of $('thermSeg').children) o.classList.toggle('on', o.dataset.v === thMode);
    updateMetarLine();
    place();
    toast('Live Reality Active', 'Real-time weather, winds aloft, thermals & local sun at this location', 3.2);
  } else {
    S.timeMode = 'noon';
    for (const o of $('timeSeg').children) o.classList.toggle('on', o.dataset.v === 'noon');
    for (const o of $('wxSeg').children) o.classList.toggle('on', o.dataset.v === 'fair');
    thermals.mode = 'classic';
    for (const o of $('thermSeg').children) o.classList.toggle('on', o.dataset.v === 'classic');
    applyTime();
    await setWeather('fair');
    place();
    toast('Standard Soaring Preset', 'Midday · Fair Cu · Classic Thermals', 2.0);
  }
}
if ($('liveRealBtn')) $('liveRealBtn').onclick = toggleLiveReality;

$('invRoll').checked = input.cfg.invertRoll;
$('invPitch').checked = input.cfg.invertPitch;
$('invYaw').checked = input.cfg.invertYaw;
$('invAb').checked = input.cfg.invertAirbrake;
$('dzRange').value = String(input.cfg.deadzone);
$('dzVal').textContent = `${(input.cfg.deadzone * 100).toFixed(1)}%`;
$('assistSel').value = input.cfg.assistMode;

const syncInputCfg = () => {
  input.cfg.invertRoll = $('invRoll').checked;
  input.cfg.invertPitch = $('invPitch').checked;
  input.cfg.invertYaw = $('invYaw').checked;
  input.cfg.invertAirbrake = $('invAb').checked;
  input.cfg.deadzone = Number($('dzRange').value);
  $('dzVal').textContent = `${(input.cfg.deadzone * 100).toFixed(1)}%`;
  input.cfg.assistMode = $('assistSel').value;
  input.saveConfig();
};
for (const id of ['invRoll', 'invPitch', 'invYaw', 'invAb', 'dzRange', 'assistSel']) {
  $(id).addEventListener('input', syncInputCfg);
  $(id).addEventListener('change', syncInputCfg);
}

$('serialBtn').onclick = async () => {
  const ok = await hw.connectSerial();
  $('serialBtn').textContent = ok ? 'Disconnect WebSerial' : 'Connect Pico WebSerial';
  if (hw.serialError) $('serialHint').textContent = hw.serialError;
};
$('openPanelBtn').onclick = () => {
  window.open('panel/index.html', 'glider-ipad-panel', 'width=1024,height=640');
};
function setUnits(u) {
  S.units = u === 'imperial' ? 'imperial' : 'metric';
  try { localStorage.setItem('units', S.units); } catch (e) {}
  const powered = !!(S.def && S.def.engine);
  const isJet = !!(powered && S.def.engine.jet);
  $('unitsBtn').textContent = S.units === 'metric' ? 'Units: Metric (km/h · m)' : 'Units: Imperial (kt · ft)';
  $('uIas').textContent = S.units === 'metric' ? 'km/h' : 'kt';
  $('uAlt').textContent = S.units === 'metric' ? 'm' : 'ft';
  $('uVs').textContent = S.units === 'metric' ? 'm/s' : (powered ? 'fpm' : 'kt');
  if ($('uLd')) $('uLd').textContent = isJet ? 'M' : (powered ? 'rpm' : ':1');
}
setUnits(S.units);
$('unitsBtn').onclick = () => setUnits(S.units === 'metric' ? 'imperial' : 'metric');
$('helperBtn').onclick = () => toggleThermalHelpers();

function syncAutoBtn() {
  const btn = $('autoBtn');
  if (!btn) return;
  btn.textContent = S.autoFlight ? 'Auto-Flight: On' : 'Auto-Flight: Off';
  btn.classList.toggle('pill-accent', S.autoFlight);
}

const AUTOLAND_LABELS = {
  PATTERN: 'Auto-Land: Pattern',
  FINAL: 'Auto-Land: ILS Final',
  FLARE: 'Auto-Land: Flare',
  ROLLOUT: 'Auto-Land: Rollout',
};

function syncLandBtn() {
  const btn = $('landBtn');
  if (!btn) return;
  btn.textContent = autoLand.active ? (AUTOLAND_LABELS[autoLand.phase] || 'Auto-Land: On') : 'Auto-Land: Off';
  btn.classList.toggle('pill-accent', autoLand.active);
}

autoLand.onPhaseChange = (phase, dep) => {
  syncLandBtn();
  if (phase === 'FINAL' && dep) {
    toast(`ILS Runway ${dep.id} Captured`, 'Coupled localizer & glideslope · Gear & landing flaps armed', 2.4);
  }
};

autoLand.onComplete = (info) => {
  syncLandBtn();
  const powered = !!(S.def && S.def.engine);
  const vsStr = S.units === 'metric' ? `${info.tdVs.toFixed(1)} m/s` : `${Math.round(info.tdVs / FT * 60)} fpm`;
  toast(`Auto-Land Complete · Runway ${info.rwy}`, `Touchdown ${vsStr} · Full stop (${powered ? 'Press W to taxi or R to relaunch' : 'Press R to relaunch'})`, 4.0);
};

autoLand.onLowEnergy = (dep) => {
  toast(`Below Glide Path to Runway ${dep.id}`, 'Airbrakes stowed for maximum range · Prepare for off-field landing if short', 3.2);
};

function setAutoLand(on, announce = true) {
  if (!fm || !S.dep) return;
  if (on) {
    if (launch.attached) {
      if (fm.out.agl < 30) {
        if (announce) toast('Climb above 30 m AGL before Auto-Land', 'Or select Launch → Final to start on approach', 2.4);
        syncLandBtn();
        return;
      }
      launch.release(fm, 'Tow released · Engaging Auto-Land');
    }
    if (S.autoFlight) {
      S.autoFlight = false;
      syncAutoBtn();
    }
    ap.on = false;
    coupler.release();
    const w0 = S.weather ? S.weather.wind[0] : { dir: 0, spd: 0 };
    const bestRwy = S.runways && S.runways.length ? pickRunway(S.runways, w0.dir, w0.spd) : S.dep;
    if (bestRwy) {
      S.dep = bestRwy;
      nav.setPreferred(bestRwy.id);
    }
    const res = autoLand.engage(fm, S.dep);
    if (!res.ok) {
      if (announce) toast('Auto-Land Unavailable', res.reason, 2.4);
      syncLandBtn();
      return;
    }
    syncLandBtn();
    if (announce) {
      const distStr = S.units === 'metric' ? `${(res.distM / 1000).toFixed(1)} km` : `${(res.distM / 1852).toFixed(1)} NM`;
      const sub = res.phase === 'PATTERN'
        ? `Flying pattern entry to Runway ${res.rwy} (${distStr}) · Press N for manual`
        : `Coupled ILS Runway ${res.rwy} (${distStr}) · Automatic flare & braking`;
      toast(`Auto-Land Engaged · Runway ${res.rwy}`, sub, 3.2);
    }
  } else {
    autoLand.disengage(fm);
    syncLandBtn();
    if (announce) toast('Manual Control', 'Auto-Land disengaged · Aircraft trimmed for hand-flying', 2.0);
  }
}

function setAutoFlight(on, announce = true) {
  if (!fm || !ap) return;
  const powered = !!(S.def && S.def.engine);
  if (on) {
    if (autoLand.active) {
      autoLand.disengage(fm);
      syncLandBtn();
    }
    if (fm.out.onGround || launch.attached) {
      if (announce) toast('Auto-Flight is for airborne flight', powered ? 'Take off first or choose Auto Flight / Cruise Aloft' : 'Switch launch to Auto Flight or release tow aloft', 2.4);
      S.autoFlight = false;
      syncAutoBtn();
      return;
    }
    S.autoFlight = true;
    S.autoFlightT = 0;
    if (powered) {
      ap.engage('alt');
      ap.lateral = 'hdg';
      ap.alt = fm.out.alt;
      ap.heading = fm.out.heading;
      fm.ctl.throttle = Math.max(0.75, fm.ctl.throttle);
      fm.ctl.spoiler = 0;
    } else {
      const vBest = ((S.def.polar && S.def.polar.vBestKmh) ? S.def.polar.vBestKmh : 95) / 3.6;
      ap.engage('ias');
      ap.lateral = 'hdg';
      ap.ias = vBest;
      ap.heading = fm.out.heading;
      fm.ctl.throttle = 0;
      fm.ctl.spoiler = 0;
    }
    syncAutoBtn();
    if (announce) toast(powered ? 'Auto-Flight Cruise Engaged' : 'Auto-Flight Engaged', 'Hands-free scenic flight · Press 1–4 to switch views or Z to take control', 3.0);
  } else {
    S.autoFlight = false;
    ap.on = false;
    syncAutoBtn();
    if (announce) toast('Manual Control', powered ? '↓ Pull Up · ↑ Push Down · ← → Roll · W/S Throttle' : '↓ Nose Up · ↑ Nose Down · ← → Roll', 2.0);
  }
}

function maxTerrainAlong(e0, n0, hdg, dists) {
  if (!S.terrain) return -1e9;
  const se = Math.sin(hdg), cn = Math.cos(hdg);
  let hi = -1e9;
  for (let i = 0; i < dists.length; i++) {
    const h = S.terrain.heightAt(e0 + se * dists[i], n0 + cn * dists[i]);
    if (h > hi) hi = h;
  }
  return hi;
}

function updateAutoFlight(dt) {
  if (!S.autoFlight || !ap || !fm) return;
  if (fm.out.onGround || fm.crashed || launch.attached) {
    setAutoFlight(false, false);
    return;
  }
  S.autoFlightT += dt;
  const o = fm.out;
  const powered = !!(S.def && S.def.engine);
  const vBest = ((S.def.polar && S.def.polar.vBestKmh) ? S.def.polar.vBestKmh : 95) / 3.6;
  const cycle = S.autoFlightT % 84;
  let turnRate = 0;
  let targetIas = vBest;
  if (cycle < 16) {
    turnRate = 0;
  } else if (cycle < 40) {
    turnRate = powered ? 0.10 : 0.13;
  } else if (cycle < 54) {
    turnRate = 0;
  } else {
    turnRate = powered ? -0.10 : -0.14;
    targetIas = vBest * 0.94;
  }

  // Look-ahead terrain avoidance so Auto-Flight steers smoothly around mountain walls
  const isJet = !!(powered && S.def.engine.jet);
  const pe = fm.pos[1], pn = fm.pos[0], hdg = o.heading;
  const lookDists = isJet ? [1100, 2400, 4200, 6500] : (powered ? [550, 1250, 2200, 3400] : [400, 950, 1700, 2600]);
  const sideDists = isJet ? [1200, 2800, 4800] : [600, 1400, 2300];
  const minClear = isJet ? 680 : 420;
  const clearFwd = o.alt - maxTerrainAlong(pe, pn, hdg, lookDists);
  const clearLeft = o.alt - maxTerrainAlong(pe, pn, hdg - 0.75, sideDists);
  const clearRight = o.alt - maxTerrainAlong(pe, pn, hdg + 0.75, sideDists);

  if (clearFwd < minClear) {
    if (!S.autoAvoidDir) S.autoAvoidDir = clearLeft >= clearRight ? -1 : 1;
    turnRate = S.autoAvoidDir * (isJet ? 0.20 : 0.24);
    if (powered) ap.alt = Math.max(ap.alt, o.alt + (isJet ? 320 : 140) * dt);
  } else {
    S.autoAvoidDir = 0;
    if (turnRate > 0 && clearRight < minClear - 40) turnRate = clearLeft > minClear ? -0.14 : 0;
    else if (turnRate < 0 && clearLeft < minClear - 40) turnRate = clearRight > minClear ? 0.14 : 0;
  }

  ap.heading = (ap.heading + turnRate * dt + Math.PI * 2) % (Math.PI * 2);
  if (powered) {
    fm.ctl.throttle = clearFwd < minClear ? (isJet ? 0.86 : 0.92) : (isJet ? 0.66 : 0.76);
    fm.ctl.spoiler = 0;
  } else {
    ap.ias = targetIas;
    fm.ctl.throttle = 0;
    fm.ctl.spoiler = 0;
  }

  if (S.autoHintCooldown > 0) S.autoHintCooldown -= dt;
  if (input.manual && S.autoHintCooldown <= 0) {
    S.autoHintCooldown = 4.0;
    toast('Auto-Flight is steering', 'Press Z or click Auto-Flight: On to take manual control', 2.4);
  }

  // Keep long showcase flights safely aloft above the valley floor
  if (S.startMode === 'demo' && (o.agl < (powered ? 180 : 320) || (clearFwd < 180 && clearLeft < 180 && clearRight < 180)) && S.autoFlightT > 6) {
    place();
    toast('Auto-Flight Recycled Aloft', 'Fresh altitude over the valley', 2.4);
  }
}

function toggleXcTask() {
  const on = xcTask.toggle();
  const btn = $('xcBtn');
  if (btn) {
    btn.textContent = on ? 'XC Task: Active' : 'XC Task: Off';
    btn.classList.toggle('pill-accent', on);
  }
  if (on && xcTask.waypoints.length) {
    toast('30 km FAI Triangle Task Active', `Head toward ${xcTask.waypoints[xcTask.activeIdx].name} (green 3D cylinder)`, 3.2);
  } else {
    toast('XC Racing Task Hidden', '', 1.4);
  }
}

function toggleVarioAudio() {
  const mode = sound.toggleVario();
  const labels = { vario: 'Climb', stf: 'Speed-to-Fly', off: 'Off' };
  $('varioBtn').textContent = `Vario Audio: ${labels[mode] || 'Climb'}`;
  const sub = mode === 'stf' ? 'Auto-switches between Climb Vario & MacCready Speed-to-Fly tones' : '';
  toast(`Audio Variometer: ${labels[mode] || mode}`, sub, 2.0);
}
function toggleThermalHelpers() {
  thermalVis.showHelpers = !thermalVis.showHelpers;
  $('helperBtn').textContent = `Thermal Markers: ${thermalVis.showHelpers ? 'On' : 'Off'}`;
  toast(`Thermal Markers ${thermalVis.showHelpers ? 'Visible' : 'Hidden'}`, 'Rising green rings show thermal cores', 1.8);
}
function setViewMode(v) {
  S.view = v;
  if (v === 'cockpit' || v === 'canopy') S.cockpitView = v;
  S.flyby = null;
  input.look.yaw = 0; input.look.pitch = 0; input.zoom = 0;
  const labels = { cockpit: '3D Cockpit', canopy: 'Canopy-Only (iPad)', chase: 'Chase', flyby: 'Fly-By' };
  $('viewBtn').textContent = `View: ${labels[v] || '3D Cockpit'}`;
  if (cockpit) cockpit.setCanopyOnly(v === 'canopy');
}
function cycleView() {
  const order = { cockpit: 'canopy', canopy: 'chase', chase: 'flyby', flyby: 'cockpit' };
  const next = order[S.view] || 'cockpit';
  setViewMode(next);
  if (next === 'canopy') toast('Canopy-Only Mode', 'Clean forward canopy + Yaw String for physical iPad panel', 2.4);
}
function releaseTow() {
  if (launch.attached) {
    launch.release(fm, 'Tow released · Clear right!');
  } else if (mp.towingGliderId) {
    mp.sendTowEvent('release', mp.selfId, 0, `${mp.callsign} released tow`);
    mp.towingGliderId = null;
    mp.towingGliderCs = '';
    fm.hookStep = null;
    sound.clunk(0.8);
    toast('Dropped tow rope', '', 2.0);
  } else if (S.mode === 'fly' && fm.out.onGround && fm.out.gs < 2) {
    // Check if a powered multiplayer player is nearby on the ground (< 180 m) -> hook onto them!
    let nearPlayerTug = null, bestD = 180;
    for (const p of mp.peers.values()) {
      if (p.hasState && p.def && p.def.engine && !p.def.engine.jet && p.distM < bestD) {
        bestD = p.distM;
        nearPlayerTug = p;
      }
    }
    if (nearPlayerTug && !S.def.engine) {
      hookBehindPeer(nearPlayerTug.id);
      return;
    }
    // Otherwise re-hook onto AI tug or winch on the runway!
    if (S.startMode === 'winch') launch.setupWinch(S.dep, air, fm);
    else launch.setupAerotow(S.dep, air, fm);
    sound.clunk(0.8);
    toast(`Hooked on for ${launch.mode === 'winch' ? 'Winch Launch' : 'Aerotow'}`, '', 2.4);
  }
}

// ------------------------------------------------------------------ World & Weather Setup
function updateMetarLine() {
  if (!S.weather || !S.airport) return;
  const thLabel = (THERMAL_PRESETS[thermals.mode] || THERMAL_PRESETS.classic).label;
  const wxStr = (S.weather.source === 'offline' ? 'Offline preset · ' : '') + describe(S.weather, S.airport.elev);
  $('metar').textContent = `${wxStr} · Thermals: ${thLabel}`;
}

async function setAirport(query) {
  const token = ++S.token;
  const a = await resolveAirport(query);
  if (!a) return false;
  if (token !== S.token) return true;

  // If user searched a mountain peak (freeFlight), automatically switch start mode to Soaring Aloft
  if (a.freeFlight && (S.startMode === 'aerotow' || S.startMode === 'winch')) {
    S.startMode = 'air';
    for (const o of $('startSeg').children) o.classList.toggle('on', o.dataset.v === 'air');
  }

  if (S.scenery) S.scenery.dispose();
  if (S.terrain) S.terrain.dispose();
  if (S.lights) S.lights.dispose();
  S.airport = a;
  S.geo = new Geo(a.lat, a.lon);
  googleTiles.resetLocationDatum(a.lat, a.lon);
  S.runways = layoutRunways(a, S.geo);
  S.terrain = new Terrain(world, S.geo, renderer);
  S.terrain.fallbackH = a.elev;
  S.terrain.setRunways(S.runways);
  air.terrain = S.terrain;
  S.scenery = new Scenery(world, S.geo, S.terrain, renderer);
  S.lights = new RunwayLights(S.runways);
  world.add(S.lights.points);
  worldEnhancer.setAirport(a, S.runways, S.terrain);
  $('airportName').textContent = a.name;
  $('airportId').textContent = a.where || a.id;
  await setWeather(S.weatherMode);
  if (token !== S.token) return true;
  applyTime();
  place();
  mp.sendHello({ plane: S.aircraftId, apt: a.id || 'MP', aptName: a.name });
  return true;
}

// Seamless coordinate-frame recentering on ultra-long cross-country flights (>140 km from origin)
function checkCrossCountryRecenter() {
  if (!S.geo || !fm || launch.attached) return;
  if (Math.hypot(fm.pos[0], fm.pos[1]) < 140000) return;
  const newLat = S.geo.lat(fm.pos[0]);
  const newLon = S.geo.lon(fm.pos[1]);
  const previous = S.geo;
  S.geo = new Geo(newLat, newLon);
  googleTiles.resetLocationDatum(newLat, newLon);
  fm.pos[0] = 0; fm.pos[1] = 0;
  glide.reproject(previous, S.geo);
  xcTask.reproject(previous, S.geo);
  S.runways = layoutRunways(S.airport, S.geo);
  nav.recenter(S.geo, S.runways);
  const w0 = S.weather.wind[0];
  S.dep = pickRunway(S.runways, w0.dir, w0.spd);
  if (S.scenery) S.scenery.dispose();
  if (S.terrain) S.terrain.dispose();
  if (S.lights) S.lights.dispose();
  S.terrain = new Terrain(world, S.geo, renderer);
  S.terrain.fallbackH = -fm.pos[2] - 500;
  S.terrain.setRunways(S.runways);
  air.terrain = S.terrain;
  S.scenery = new Scenery(world, S.geo, S.terrain, renderer);
  S.lights = new RunwayLights(S.runways);
  world.add(S.lights.points);
  worldEnhancer.setAirport(S.airport, S.runways, S.terrain);
}

async function setWeather(mode) {
  S.weatherMode = mode;
  const a = S.airport;
  if (!a) return;
  let w;
  if (mode === 'live') {
    try { w = await fetchLive(a.lat, a.lon, a.elev); } catch (err) { w = presetWeather('fair', a.elev); w.source = 'offline'; }
  } else {
    w = presetWeather(mode, a.elev);
  }
  S.weather = w;
  air.set(w, a.elev);
  clouds.setWeather(w);
  if (fm) fm.kollsman = w.qnh * 100;
  updateMetarLine();
}

function applyTime() {
  const a = S.airport, now = new Date();
  S.elapsed = 0;
  if (!a || S.timeMode === 'now') { S.date = now; return; }
  const t0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (a.lon / 15) * 3600e3;
  let noon = t0, night = t0, hi = -9, lo = 9, dawn = null, dusk = null, prev = null;
  for (let m = 0; m <= 1440; m += 4) {
    const t = t0 + m * 60e3, alt = sunPosition(new Date(t), a.lat, a.lon).alt / D2R;
    if (alt > hi) { hi = alt; noon = t; }
    if (alt < lo) { lo = alt; night = t; }
    if (prev !== null) {
      if (prev < 3 && alt >= 3 && dawn === null) dawn = t;
      if (prev > 1.5 && alt <= 1.5) dusk = t;
    }
    prev = alt;
  }
  S.date = new Date({ noon, night, dawn: dawn ?? noon, dusk: dusk ?? noon }[S.timeMode] ?? now.getTime());
}

function syncAircraftUI(def) {
  const powered = !!(def && def.engine);
  const isJet = !!(powered && def.engine.jet);
  const startSeg = $('startSeg');
  if (startSeg) {
    if (powered && S.startMode === 'winch') S.startMode = 'aerotow';
    for (const b of startSeg.children) {
      const v = b.dataset.v;
      if (v === 'aerotow') b.textContent = powered ? 'Runway Takeoff' : 'Aerotow';
      else if (v === 'winch') b.hidden = powered;
      else if (v === 'air') b.textContent = powered ? 'Cruise Aloft' : 'Soaring Aloft';
      b.classList.toggle('on', v === S.startMode);
    }
  }
  if ($('varioBtn')) $('varioBtn').hidden = powered;
  if ($('axisAbName')) $('axisAbName').innerHTML = isJet ? 'Throttle / AB <em>GP6/7</em>' : (powered ? 'Throttle <em>GP6/7</em>' : 'Airbrake <em>GP6/7</em>');
  for (const b of $('planeGrid').querySelectorAll('button[data-id]')) {
    b.classList.toggle('on', b.dataset.id === def.id);
  }
  setUnits(S.units);
  renderFaults(powered, isJet);
  drawKeys();
}

function setAircraft(id) {
  const def = AIRCRAFT[id] || AIRCRAFT[DEFAULT_AIRCRAFT];
  S.aircraftId = def.id; S.def = def;
  if (aircraft) { near.remove(aircraft.group); aircraft.dispose(); }
  aircraft = buildAircraft(def);
  cockpit = buildCockpit(def);
  cockpit.group.position.copy(aircraft.eye).sub(cockpit.eye || EYE);
  cabin.position.set(aircraft.eye.x, aircraft.eye.y - 0.14, aircraft.eye.z + 0.08);
  aircraft.group.add(cockpit.group, cabin);
  near.add(aircraft.group);
  fm = new FlightModel(def, air);
  fm.fuel = def.engine ? (def.mass.fuel ?? (def.mass.fuelMax ? Math.round(def.mass.fuelMax * 0.75) : 60)) : 0;
  fm.ballast = def.mass.ballastMax ? Math.round(def.mass.ballastMax * 0.5) : 0;
  fm.rig = rigFor(def);
  if (S.weather) fm.kollsman = S.weather.qnh * 100;
  ap = new Autopilot(fm);
  systems = new Systems(fm);
  coupler = new Coupler(nav, ap);
  if (window.sim) Object.assign(window.sim, { fm, ap, systems, coupler, aircraft, cockpit });
  $('planeName').textContent = def.name;
  $('planeRole').textContent = def.power || def.role || '';
  syncAircraftUI(def);
  place();
  mp.sendHello({ plane: def.id, apt: S.airport ? S.airport.id : 'LSGS', aptName: S.airport ? S.airport.name : 'Sion' });
}

function rigFor(def) {
  const t = new FlightModel(def, stillAir), a = new Autopilot(t);
  const powered = !!def.engine;
  const isJet = !!(powered && def.engine.jet);
  const v = powered
    ? ((def.handbook && def.handbook.handlingKias) ? def.handbook.handlingKias * KT : def.limits.vs1 * 1.95 * KT)
    : ((def.polar && def.polar.vBestKmh) ? def.polar.vBestKmh / 3.6 : def.limits.vs1 * 1.9 * KT);
  t.fuel = powered ? (def.mass.fuel ?? (def.mass.fuelMax ? Math.round(def.mass.fuelMax * 0.75) : 60)) : 0;
  t.reset({ alt: 1000, speed: v, pitch: 0.025, running: powered, throttle: isJet ? 0.58 : (powered ? 0.62 : 0) });
  a.engage(powered ? 'alt' : 'ias');
  a.ias = v;
  const maxThr = isJet ? 0.82 : 1.0;
  for (let i = 0; i < 240 * 18; i++) {
    if (powered) {
      t.ctl.throttle = THREE.MathUtils.clamp(t.ctl.throttle + (isJet ? 0.008 : 0.012) * (v - t.out.ias) * H, 0.04, maxThr);
    }
    a.update(H);
    t.step(H);
  }
  return { roll: t.ctl.roll, yaw: t.ctl.yaw };
}

function trimTo(ias, vs, solveThrottle = true) {
  const start = [fm.pos[0], fm.pos[1], fm.pos[2]], hold = new Autopilot(fm), C = S.def.controls;
  const powered = !!(S.def && S.def.engine);
  const isJet = !!(powered && S.def.engine.jet);
  const savedThrottle = fm.ctl.throttle, savedFlaps = fm.ctl.flaps;
  fm.env = { ground: stillAir.ground, atmosphere: air.atmosphere, wind: stillAir.wind };
  if (powered) {
    hold.engage(Math.abs(vs) < 0.05 ? 'alt' : 'vs');
    hold.vs = vs;
  } else {
    hold.engage('ias'); hold.ias = ias;
  }
  const maxThr = isJet ? 0.82 : 1.0;
  let thrI = fm.ctl.throttle;
  for (let i = 0; i < 240 * 18; i++) {
    if (powered && solveThrottle && ias > 0) {
      const eSpd = ias - fm.out.ias;
      thrI = THREE.MathUtils.clamp(thrI + (isJet ? 0.006 : 0.008) * eSpd * H, 0.03, maxThr);
      fm.ctl.throttle = THREE.MathUtils.clamp(thrI + (isJet ? 0.024 : 0.032) * eSpd, 0.03, maxThr);
    }
    hold.update(H);
    fm.step(H);
  }
  const p = fm.ctl.pitch, travel = p > 0 ? C.elevUp : C.elevDown, want = fm.ctl.trim + p * travel / C.trim;
  fm.ctl.trim = THREE.MathUtils.clamp(want, -1, 1);
  input.bias = (want - fm.ctl.trim) * C.trim / travel;
  fm.ctl.pitch = fm.ctl.roll = fm.ctl.yaw = 0;
  if (powered && solveThrottle && ias > 0) fm.ctl.throttle = thrI;
  else if (!solveThrottle) fm.ctl.throttle = savedThrottle;
  fm.ctl.flaps = savedFlaps;
  fm.pos[0] = start[0]; fm.pos[1] = start[1]; fm.pos[2] = start[2];
  const wind = air.meanWind(-fm.pos[2]);
  fm.vel[0] += wind.n; fm.vel[1] += wind.e;
  air.out.n = wind.n; air.out.e = wind.e; air.out.d = 0; air.out.gu = air.out.gv = air.out.gw = air.out.gp = air.out.gq = air.out.gr = 0;
  fm.env = air;
}

function place() {
  if (!S.airport || !S.weather || !fm) return;
  if (mp.towedByTugId) {
    mp.sendTowEvent('release', mp.towedByTugId, 0, 'Reset');
    mp.towedByTugId = null;
  }
  launch.clear(fm);
  glide.reset();
  S.dumpingBallast = false;
  S.starterT = 0;
  if (cockpit && cockpit.gauges.g && cockpit.gauges.g.resetPeaks) cockpit.gauges.g.resetPeaks();

  const w0 = S.weather.wind[0];
  const dep = pickRunway(S.runways, w0.dir, w0.spd);
  S.dep = dep;
  skyLife.setRunway(dep, S.terrain);
  xcTask.generate(dep, S.airport ? S.airport.name : 'Home');
  igc.reset({ glider: S.def ? S.def.name : 'ASK 21', site: S.airport ? S.airport.id : 'LSGS' });
  nav.setAirport(S.airport, S.runways, S.geo, dep.id);
  coupler.release();
  const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
  ap.on = false;
  autoLand.active = false;
  autoLand.phase = 'OFF';
  S.autoFlight = false;
  S.autoFlightT = 0;
  syncAutoBtn();
  syncLandBtn();
  input.bias = 0;
  input.jetSpeedbrake = false;
  const def = S.def;
  const powered = !!(def && def.engine);
  fm.fuel = powered ? (def.mass.fuel ?? (def.mass.fuelMax ? Math.round(def.mass.fuelMax * 0.75) : 60)) : 0;
  fm.payload = def.mass.payload;
  fm.ballast = def.mass.ballastMax ? Math.round(def.mass.ballastMax * 0.5) : 0;

  const Lnd = (def.handbook && def.handbook.landing) || {};
  const vCruise = powered
    ? ((def.handbook && def.handbook.handlingKias) ? def.handbook.handlingKias * KT : def.limits.vs1 * 1.9 * KT)
    : ((def.polar && def.polar.vBestKmh) ? def.polar.vBestKmh : 95) / 3.6;
  const vApp = Lnd.kias ? Lnd.kias * KT : (powered ? def.limits.vs0 * 1.32 * KT : 94 / 3.6);
  air.hold = null;

  if (S.mode === 'menu') {
    // On the launch screen, orbit the aircraft staged on the runway (or on final / aloft)
    if (S.startMode === 'aerotow' || S.startMode === 'winch') {
      const back = Math.min(powered ? 26 : 48, dep.length * 0.06);
      const se = dep.e + ux * back, sn = dep.n + uy * back;
      const th = S.terrain ? S.terrain.heightAt(se, sn) : NaN;
      air.hold = Number.isFinite(th) && th > -400 ? th : dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
      fm.reset({ n: sn, e: se, heading: dep.heading, running: powered, throttle: 0 });
      if (!powered) {
        if (S.startMode === 'aerotow') launch.setupAerotow(dep, air, fm);
        else launch.setupWinch(dep, air, fm);
        fm.hookStep = null; // hold stationary until pilot clicks Launch!
      }
    } else if (S.startMode === 'final') {
      const d = 1400, gsDeg = powered ? 3.0 : 3.6;
      const aim = Math.min(260, dep.length * 0.25);
      const se = dep.e - ux * d, sn = dep.n - uy * d;
      const gh = S.terrain ? S.terrain.heightAt(se, sn) : dep.elev;
      const alt = Math.max(gh + 90, dep.elev + (d + aim) * Math.tan(gsDeg * D2R));
      fm.reset({ n: sn, e: se, alt, heading: dep.heading, speed: vApp, pitch: (Lnd.approachPitch ?? (powered ? 1.5 : -2.0)) * D2R, running: powered, throttle: powered ? (Lnd.throttle ?? 0.30) : 0.35 });
      if (def.wing.flap) { const fl = Lnd.flaps ?? (def.engine && def.engine.jet ? 1.0 : 0.67); fm.ctl.flaps = fl; fm.flapPos = fl; }
    } else {
      const d = 1500, gh = S.terrain.heightAt(dep.e, dep.n);
      let alt = Math.max(dep.elev + 850, gh + 750);
      const low = S.weather.clouds.low;
      if (low.cover > 0.68 && alt > low.base - 90 && alt < low.top + 80 && low.base - 140 > gh + 220) alt = low.base - 140;
      fm.reset({ n: dep.n - uy * d, e: dep.e - ux * d, alt, heading: dep.heading, speed: vCruise, pitch: 0.02, running: powered, throttle: powered ? 0.75 : 0 });
    }
  } else if (S.startMode === 'aerotow') {
    const back = Math.min(powered ? 26 : 48, dep.length * 0.06);
    const se = dep.e + ux * back, sn = dep.n + uy * back;
    const th = S.terrain ? S.terrain.heightAt(se, sn) : NaN;
    air.hold = Number.isFinite(th) && th > -400 ? th : dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
    if (powered) {
      fm.reset({ n: sn, e: se, heading: dep.heading, running: true, throttle: 0 });
      fm.ctl.park = false;
      const toFlap = (def.handbook && def.handbook.takeoff && def.handbook.takeoff.flaps) || 0;
      fm.ctl.flaps = toFlap; fm.flapPos = toFlap;
      fm.ctl.trim = 0.06;
    } else {
      fm.reset({ n: sn, e: se, heading: dep.heading });
      fm.ctl.trim = 0.08;
      launch.setupAerotow(dep, air, fm);
    }
  } else if (S.startMode === 'winch') {
    const back = Math.min(40, dep.length * 0.05);
    air.hold = dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
    fm.reset({ n: dep.n + uy * back, e: dep.e + ux * back, heading: dep.heading });
    fm.ctl.trim = 0.14;
    launch.setupWinch(dep, air, fm);
  } else if (S.startMode === 'final') {
    const isJet = !!(powered && def.engine.jet);
    const aim = Math.min(260, Math.max(90, dep.length * 0.22));
    const aimElev = dep.elev + (dep.farElev - dep.elev) * (aim / Math.max(dep.length, 1));
    if (powered) {
      const gsDeg = 3.0;
      const d = isJet ? 4200 : 2850;
      const se = dep.e - ux * d, sn = dep.n - uy * d;
      const terrClear = S.terrain ? Math.max(S.terrain.heightAt(se, sn), maxTerrainAlong(se, sn, dep.heading, [700, 1500, 2300])) : dep.elev;
      const alt = Math.max(aimElev + (d + aim) * Math.tan(gsDeg * D2R), terrClear + 85);
      const initThr = Lnd.throttle ?? (isJet ? 0.46 : 0.26);
      const initPitch = (Lnd.approachPitch ?? (isJet ? 5.0 : 0.5)) * D2R;
      fm.reset({ n: sn, e: se, alt, heading: dep.heading, speed: vApp / Math.sqrt(air.atmosphere(alt).rho / 1.225), pitch: initPitch, running: true, throttle: initThr });
      if (def.wing.flap) {
        const fl = Lnd.flaps ?? (isJet ? 1.0 : 0.67);
        fm.ctl.flaps = fl; fm.flapPos = fl;
      }
      const tasApp = vApp / Math.sqrt(air.atmosphere(alt).rho / 1.225);
      trimTo(vApp, -tasApp * Math.tan(gsDeg * D2R), true);
    } else {
      const gsDeg = 3.6;
      const d = 2850;
      const se = dep.e - ux * d, sn = dep.n - uy * d;
      const terrClear = S.terrain ? Math.max(S.terrain.heightAt(se, sn), maxTerrainAlong(se, sn, dep.heading, [700, 1500, 2300])) : dep.elev;
      const alt = Math.max(aimElev + (d + aim) * Math.tan(gsDeg * D2R), terrClear + 85);
      fm.reset({ n: sn, e: se, alt, heading: dep.heading, speed: vApp / Math.sqrt(air.atmosphere(alt).rho / 1.225), pitch: -0.03, throttle: 0.38 });
      if (def.wing.flap) {
        const fl = Lnd.flaps ?? 1.0;
        fm.ctl.flaps = fl; fm.flapPos = fl;
      }
      fm.ctl.spoiler = 0.38;
      trimTo(vApp, 0, false);
      fm.ctl.throttle = 0.38; fm.ctl.spoiler = 0.38;
    }
  } else {
    // Cruise / Soaring Aloft / Auto-Flight Demo: high AGL clear of surrounding Alpine ridges
    const d = 2200;
    const se = dep.e - ux * d, sn = dep.n - uy * d;
    const gh = Math.max(
      S.terrain.heightAt(se, sn),
      maxTerrainAlong(se, sn, dep.heading, [800, 1800, 3000]),
    );
    const isJet = !!(powered && def.engine.jet);
    const cruiseThr = isJet ? 0.66 : (powered ? 0.76 : 0);
    const aglTarget = S.startMode === 'demo' ? (isJet ? 1350 : (powered ? 920 : 1450)) : (isJet ? 1150 : (powered ? 780 : 950));
    let alt = Math.max(dep.elev + aglTarget, gh + (S.startMode === 'demo' ? (isJet ? 1050 : (powered ? 720 : 1050)) : (isJet ? 900 : (powered ? 620 : 820))));
    const low = S.weather.clouds.low;
    if (low.cover > 0.68 && alt > low.base - 90 && alt < low.top + 80 && low.base - 150 > gh + 280) alt = low.base - 150;
    fm.reset({ n: sn, e: se, alt, heading: dep.heading, speed: vCruise / Math.sqrt(air.atmosphere(alt).rho / 1.225), pitch: 0.02, running: powered, throttle: cruiseThr });
    if (def.gear && def.gear.retractable) { fm.ctl.gear = 0; fm.gearPos = 0; }
    trimTo(vCruise, 0, powered);
    if (!powered) fm.ctl.throttle = 0;
    fm.ctl.spoiler = 0;
    if (S.startMode === 'demo' && S.mode === 'fly') setAutoFlight(true, false);
  }

  systems.reset();
  fm.kollsman = S.weather.qnh * 100;
  S.settled = false; S.placedAt = performance.now(); S.flyby = null; S.chaseHdg = dep.heading;
  S.lastTouch = fm.touchdowns;
  input.yoke.pitch = input.yoke.roll = input.yoke.yaw = 0;
  acc = 0;
}

async function startFlight() {
  if (!S.airport) return;
  closePopovers();
  $('hwDrawer').hidden = true;
  $('mpDrawer').hidden = true;
  await sound.start();
  S.mode = 'fly';
  S.paused = false;
  place();
  setViewMode(S.cockpitView || 'cockpit');
  $('menu').classList.add('gone');
  document.body.classList.add('flying');
  $('hud').hidden = !S.hud;
  $('flightBar').hidden = false;

  if (!S.hint) {
    S.hint = true;
    $('keys').hidden = false;
    setTimeout(() => { $('keys').hidden = true; }, 7500);
  }
  const powered = !!(S.def && S.def.engine);
  if (S.startMode === 'demo') {
    toast(powered ? `Auto-Flight Scenic Cruise · ${S.def.name}` : 'Auto-Flight Scenic Soaring', 'Hands-free flight · Press 1–4 to switch cameras (Cockpit, Nose, Chase, Fly-By) or Z for manual', 4.8);
  } else if (S.startMode === 'aerotow') {
    if (powered) {
      const isJet = !!S.def.engine.jet;
      const vrKt = (S.def.handbook && S.def.handbook.takeoff && S.def.handbook.takeoff.vr) || Math.round(S.def.limits.vs1 * 1.15);
      const vrStr = S.units === 'metric' ? `${Math.round(vrKt * 1.852)} km/h` : `${vrKt} kt`;
      toast(`Runway ${S.dep.id} · Ready for Takeoff`, isJet ? `Hold W for Afterburner · Rotate at ${vrStr} · Press G for Gear Up` : `Hold W for full throttle · Rotate smoothly at ${vrStr}`, 4.8);
    } else {
      toast(`Aerotow · Runway ${S.dep.id}`, 'Follow the Robin DR400 · Press Y or Tow Release knob at altitude', 4.5);
    }
  } else if (S.startMode === 'winch') {
    toast(`Winch Launch · Runway ${S.dep.id}`, 'Rotate smoothly at 90 km/h into a 45° wire climb', 4.5);
  } else if (S.startMode === 'air') {
    toast(powered ? `${S.def.name} · Cruise Aloft` : 'Soaring Aloft', powered ? 'W / S adjusts throttle · F / V flaps · I / K elevator trim' : 'Watch the red Yaw String & listen to the Total-Energy Vario', 3.8);
  } else if (S.startMode === 'final') {
    const Lnd = (S.def.handbook && S.def.handbook.landing) || {};
    const vKt = Lnd.kias || Math.round(powered ? S.def.limits.vs0 * 1.32 : 51);
    const vStr = S.units === 'metric' ? `${Math.round(vKt * 1.852)} km/h` : `${vKt} kt`;
    toast(`Final Approach · Runway ${S.dep.id}`, `Stabilized at ${vStr} on PAPI glidepath · Press N for hands-free Auto-Land`, 4.6);
  }
}

function toMenu() {
  S.mode = 'menu'; S.view = 'orbit';
  $('menu').classList.remove('gone');
  document.body.classList.remove('flying');
  $('hud').hidden = true;
  $('flightBar').hidden = true;
  toggleAirspaceMap({ force: false });
  closePopovers();
  sound.setLevel(0);
  place();
}

function stepFlap(dir) {
  const flap = S.def.wing.flap;
  if (!flap || !flap.detents) { toast(`Clean wing (no flaps on ${S.def.name})`, '', 1.4); return; }
  const det = flap.detents;
  // Map current c.flaps (from flap.min .. 1) to nearest detent index
  const fMin = flap.min ?? 0;
  const toVal = (idx) => fMin + (idx / (det.length - 1)) * (1 - fMin);
  let bestIdx = 0, bestDiff = 99;
  for (let i = 0; i < det.length; i++) {
    const df = Math.abs(fm.ctl.flaps - toVal(i));
    if (df < bestDiff) { bestDiff = df; bestIdx = i; }
  }
  const nextIdx = Math.max(0, Math.min(det.length - 1, bestIdx + dir));
  fm.ctl.flaps = toVal(nextIdx);
  const deg = det[nextIdx];
  toast(`Flap ${deg > 0 ? '+' : ''}${deg}°`, deg < 0 ? 'High-speed reflex' : deg > 0 ? 'Thermalling / Landing' : 'Neutral cruise', 1.5);
}

function toggleGearOrView() {
  if (S.def.gear && S.def.gear.retractable) {
    fm.ctl.gear = fm.ctl.gear > 0.5 ? 0 : 1;
    sound.clunk(0.6);
    toast(fm.ctl.gear > 0.5 ? 'Landing Gear Down' : 'Landing Gear Retracted', '', 1.6);
  } else {
    setViewMode(S.view === 'cockpit' ? 'canopy' : 'cockpit');
    toast(S.view === 'canopy' ? 'Canopy-Only Mode' : '3D Cockpit Mode', '', 1.5);
  }
}

function toggleBallastOrAux() {
  if (S.def && S.def.engine && S.def.engine.jet) {
    input.jetSpeedbrake = !input.jetSpeedbrake;
    sound.clunk(0.5);
    toast(input.jetSpeedbrake ? 'Speedbrake Deployed' : 'Speedbrake Retracted', input.jetSpeedbrake ? 'High-drag deceleration active' : 'Clean supersonic profile', 1.6);
  } else if (S.def && S.def.engine) {
    fm.ctl.park = !fm.ctl.park;
    sound.clunk(0.45);
    toast(fm.ctl.park ? 'Parking Brake Set' : 'Parking Brake Released', '', 1.4);
  } else if (S.def.mass && S.def.mass.ballastMax > 0 && fm.ballast > 0) {
    S.dumpingBallast = !S.dumpingBallast;
    toast(S.dumpingBallast ? 'Dumping Water Ballast' : 'Ballast Valves Closed', `${Math.round(fm.ballast)} kg remaining`, 1.8);
  } else {
    toggleVarioAudio();
  }
}

function toggleSmoke() {
  mp.smokeOn = !mp.smokeOn;
  const lbl = `Smoke: ${mp.smokeOn ? 'On' : 'Off'}`;
  if ($('smokeBtn')) {
    $('smokeBtn').textContent = lbl;
    $('smokeBtn').classList.toggle('pill-accent', mp.smokeOn);
  }
  if ($('mpDrawerSmokeBtn')) $('mpDrawerSmokeBtn').textContent = `Smoke Trail (O): ${mp.smokeOn ? 'On' : 'Off'}`;
  toast(mp.smokeOn ? 'Wingtip / Aerobatic Smoke ON' : 'Smoke Trail Off', mp.smokeOn ? 'Visible to all multiplayer pilots in sky' : '', 1.6);
}
if ($('smokeBtn')) $('smokeBtn').onclick = toggleSmoke;
if ($('mpDrawerSmokeBtn')) $('mpDrawerSmokeBtn').onclick = toggleSmoke;

// ------------------------------------------------------------------ Multiplayer UI, Wingman Join, Live Aerotow & Unicom
let unicomBannerT = 0, mpRosterUiT = 0, raceReportT = 0;

function escHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showUnicomBanner(msg) {
  const el = $('unicomBanner');
  if (!el) return;
  el.innerHTML = `<b>122.80 · ${escHtml(msg.cs)}</b>${escHtml(msg.text)}`;
  el.hidden = false;
  unicomBannerT = 5.5;
}

function renderMpChat() {
  const box = $('mpChatList');
  if (!box) return;
  if (!mp.chatLog.length) {
    box.innerHTML = `<div class="mp-chat-empty">Unicom 122.80 quiet — transmit to say hello or coordinate aerotow!</div>`;
    return;
  }
  box.innerHTML = mp.chatLog.map((m) => {
    const isSelf = m.id && m.id === mp.selfId;
    return `<div class="mp-chat-msg${isSelf ? ' self' : ''}"><b>${escHtml(m.cs)}:</b><span>${escHtml(m.text)}</span></div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function renderMpUi() {
  const online = mp.status === 'connected';
  const count = online ? mp.peers.size + 1 : 0;
  const modeLbl = mp.mode === 'off' ? 'Solo' : mp.mode === 'local' ? 'LAN' : 'Online';

  if ($('mpBtn')) {
    $('mpBtn').textContent = mp.mode === 'off' ? 'Multiplayer: Off' : online ? `${mp.room}: ${count}` : 'Connecting…';
    $('mpBtn').classList.toggle('mp-off', !online);
  }
  if ($('menuMpBtn')) {
    $('menuMpBtn').textContent = mp.mode === 'off' ? 'Multiplayer: Off' : online ? `${mp.room} · ${count}` : 'Connecting…';
    $('menuMpBtn').classList.toggle('live-on', online);
  }

  for (const b of $('mpModeSeg').children) b.classList.toggle('on', b.dataset.m === mp.mode);
  if (document.activeElement !== $('mpCallsign')) $('mpCallsign').value = mp.callsign;
  if (document.activeElement !== $('mpRoomInput')) $('mpRoomInput').value = mp.room;

  const badge = $('mpStatusBadge');
  if (mp.mode === 'off') {
    badge.textContent = 'Offline Solo';
    badge.className = 'status-pill';
  } else if (online) {
    badge.textContent = `${modeLbl} · ${mp.room}`;
    badge.className = 'status-pill ok';
  } else {
    badge.textContent = 'Connecting…';
    badge.className = 'status-pill';
  }

  $('mpCountText').textContent = String(online ? count : 0);
  $('mpPingText').textContent = online && mp.rttMs !== null ? `${mp.rttMs} ms RTT` : (mp.mode === 'off' ? 'Disconnected' : ' Handshaking…');

  // Race UI
  const rBadge = $('mpRaceBadge');
  if (mp.activeRace) {
    rBadge.textContent = `Active · ${mp.activeRace.siteName}`;
    rBadge.className = 'status-pill ok';
    $('mpStopRaceBtn').hidden = false;
    $('mpRaceBoard').hidden = false;
    if (mp.raceStandings.length) {
      $('mpRaceBoard').innerHTML = mp.raceStandings.map((r, idx) => {
        const stat = r.finishedMs ? `FIN · ${r.speedKmh} km/h` : `TP${r.activeIdx + 1} · ${r.distRemKm} km rem · ${r.speedKmh} km/h`;
        return `<div class="mp-race-row"><b>#${idx + 1} ${escHtml(r.cs)}</b><span>${stat}</span></div>`;
      }).join('');
    } else {
      $('mpRaceBoard').innerHTML = `<div class="mp-chat-empty">Fly through Turnpoint 1 cylinder to post split times!</div>`;
    }
  } else {
    rBadge.textContent = 'Idle';
    rBadge.className = 'status-pill';
    $('mpStopRaceBtn').hidden = true;
    $('mpRaceBoard').hidden = true;
  }

  // Live Pilot Roster
  const list = $('mpPeerList');
  if (!online) {
    list.innerHTML = `<div class="mp-chat-empty">${mp.mode === 'off' ? 'Select Global Online or Local LAN above to fly with other pilots.' : 'Connecting to airspace room…'}</div>`;
    return;
  }
  const metric = S.units !== 'imperial';
  const cards = [];
  const selfPlane = S.def ? S.def.name : 'ASK 21';
  const selfApt = S.airport ? S.airport.id : 'LSGS';
  cards.push(`
    <div class="mp-peer-card self">
      <div class="mp-peer-info">
        <strong>${escHtml(mp.callsign)} (You)</strong>
        <small>${escHtml(selfPlane)} · ${escHtml(selfApt)}</small>
      </div>
      <span class="status-pill ok">Live</span>
    </div>`);

  for (const p of mp.peers.values()) {
    const distStr = Number.isFinite(p.distM)
      ? (p.distM < 1000 ? `${Math.round(p.distM)} m` : `${(p.distM / 1000).toFixed(1)} km`)
      : (p.aptName || p.apt || 'Online');
    const altStr = p.hasState ? (metric ? ` · ${Math.round(p.alt)} m` : ` · ${Math.round(p.alt / FT)} ft`) : '';
    const canTowBehind = !!(p.def && p.def.engine && !p.def.engine.jet);
    cards.push(`
      <div class="mp-peer-card">
        <div class="mp-peer-info">
          <strong>${escHtml(p.cs)}</strong>
          <small>${escHtml(p.def.name)} · ${escHtml(p.apt || '')} · ${distStr}${altStr}</small>
        </div>
        <div class="mp-peer-btns">
          <button type="button" class="mp-mini-btn" data-act="wing" data-id="${escHtml(p.id)}">Join Wing</button>
          ${canTowBehind ? `<button type="button" class="mp-mini-btn tow" data-act="tow" data-id="${escHtml(p.id)}">Tow Behind</button>` : ''}
        </div>
      </div>`);
  }
  if (mp.peers.size === 0) {
    cards.push(`<div class="mp-chat-empty">Share your Room Invite Link to fly formation, aerotow, or race together!</div>`);
  }
  list.innerHTML = cards.join('');
}

async function joinWingman(peerId) {
  const p = mp.peers.get(peerId);
  if (!p) return;
  if (!p.hasState) {
    if (p.apt) await setAirport(p.apt);
    toast(`Moved to ${p.cs}'s airfield`, p.aptName || p.apt, 2.5);
    return;
  }
  if (!S.geo || Math.hypot(p.e - fm.pos[1], p.n - fm.pos[0]) > 32000) {
    await setAirport({
      id: p.apt || 'WING',
      name: p.aptName || `${p.cs} Airspace`,
      where: 'Multiplayer Formation',
      lat: p.lat,
      lon: p.lon,
      elev: Math.max(0, p.alt - 700),
      code: 'PK',
    });
  }
  const loc = S.geo.toLocal(p.lat, p.lon);
  p.n = loc.n; p.e = loc.e; p.alt = p.targetAlt;
  if (S.mode !== 'fly') await startFlight();
  launch.clear(fm);
  setAutoFlight(false, false);
  setAutoLand(false, false);

  const powered = !!(S.def && S.def.engine);
  const hdg = p.hdg || 0;
  // 85 m off right-rear 45° echelon wingtip
  const back = 60, right = 60;
  const wn = p.n - Math.cos(hdg) * back - Math.sin(hdg) * right;
  const we = p.e - Math.sin(hdg) * back + Math.cos(hdg) * right;
  const gh = S.terrain ? S.terrain.heightAt(we, wn) : 0;
  const wAlt = Math.max(gh + 80, p.alt + 8);
  const spd = Math.max(powered ? 36 : 25, p.ias || 30);

  fm.reset({ n: wn, e: we, alt: wAlt, heading: hdg, speed: spd, pitch: 0.02, running: powered, throttle: powered ? 0.74 : 0 });
  if (S.def.gear && S.def.gear.retractable) { fm.ctl.gear = 0; fm.gearPos = 0; }
  $('mpDrawer').hidden = true;
  toast(`Formed up on ${p.cs}'s right wing`, `${p.def.name} · 85 m echelon`, 3.2);
}

async function hookBehindPeer(peerId) {
  const p = mp.peers.get(peerId);
  if (!p || !p.hasState) {
    toast('Tug telemetry not ready yet', 'Wait a moment for position sync', 2.0);
    return;
  }
  if (S.def && S.def.engine) {
    setAircraft('ask21');
  }
  if (!S.geo || Math.hypot(p.e - fm.pos[1], p.n - fm.pos[0]) > 32000) {
    await setAirport(p.apt || `${p.lat},${p.lon}`);
  }
  const loc = S.geo.toLocal(p.lat, p.lon);
  p.n = loc.n; p.e = loc.e; p.alt = p.targetAlt;
  if (S.mode !== 'fly') await startFlight();

  const hdg = p.hdg || 0;
  const tugGh = S.terrain ? S.terrain.heightAt(p.e, p.n) : 0;
  const onGnd = p.gnd || p.alt - tugGh < 8;
  const distBack = onGnd ? 53.5 : 55.2;
  const gn = p.n - Math.cos(hdg) * distBack;
  const ge = p.e - Math.sin(hdg) * distBack;
  const gh = S.terrain ? S.terrain.heightAt(ge, gn) : tugGh;

  if (onGnd) {
    air.hold = gh;
    fm.reset({ n: gn, e: ge, heading: hdg, running: false, throttle: 0 });
    fm.ctl.trim = 0.08;
  } else {
    const tugSpd = Math.hypot(p.vn || 0, p.ve || 0) || Math.max(26, p.ias || 32);
    fm.reset({ n: gn, e: ge, alt: Math.max(gh + 20, p.alt - 0.5), heading: hdg, speed: tugSpd, pitch: 0.03, throttle: 0 });
    if (p.vn || p.ve) {
      fm.vel[0] = p.vn;
      fm.vel[1] = p.ve;
      fm.vel[2] = p.vd || 0;
    }
  }
  launch.setupPlayerAerotow(p, fm);
  mp.towedByTugId = p.id;
  mp.sendTowEvent('hook', p.id, 0);
  sound.clunk(0.9);
  $('mpDrawer').hidden = true;
  toast(`Hooked on Live Aerotow behind ${p.cs}!`, `Follow ${p.def.name} · Press Y to release tow`, 4.2);
}

$('mpModeSeg').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const mode = b.dataset.m;
  mp.setModeAndRoom(mode, $('mpRoomInput').value || mp.room, {
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
  renderMpUi();
};

$('mpCallsign').addEventListener('change', () => {
  $('mpCallsign').value = mp.setCallsign($('mpCallsign').value, {
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
});

$('mpJoinRoomBtn').onclick = () => {
  const nextMode = mp.mode === 'off' ? 'cloud' : mp.mode;
  mp.setModeAndRoom(nextMode, $('mpRoomInput').value || 'GLOBAL', {
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
  toast(`Joining Room ${mp.room}`, nextMode === 'local' ? 'Local LAN Relay' : 'Global Edge Airspace', 2.2);
};
$('mpRoomInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('mpJoinRoomBtn').click(); });

$('mpPrivateBtn').onclick = () => {
  const code = `${(S.airport ? S.airport.id : 'SKY').slice(0, 4).toUpperCase()}-${Math.floor(10 + Math.random() * 89)}`;
  $('mpRoomInput').value = code;
  const nextMode = mp.mode === 'off' ? 'cloud' : mp.mode;
  mp.setModeAndRoom(nextMode, code, {
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
  toast(`Created Private Room ${code}`, 'Click "Copy Invite Link" to invite friends', 2.8);
};

$('mpGlobalBtn').onclick = () => {
  $('mpRoomInput').value = 'GLOBAL';
  mp.setModeAndRoom(mp.mode === 'off' ? 'cloud' : mp.mode, 'GLOBAL', {
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
  toast('Joined GLOBAL Airspace', '', 1.8);
};

$('mpInviteBtn').onclick = async () => {
  const link = mp.buildInviteUrl(S.airport ? S.airport.id : 'LSGS', S.aircraftId);
  try {
    await navigator.clipboard.writeText(link);
    toast('Invite Link Copied!', `Room ${mp.room} · Share URL with your wingman`, 2.8);
  } catch {
    toast('Share Room URL', link, 4.2);
  }
};

$('mpPeerList').onclick = (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  if (b.dataset.act === 'wing') joinWingman(b.dataset.id);
  else if (b.dataset.act === 'tow') hookBehindPeer(b.dataset.id);
};

$('mpStartRaceBtn').onclick = () => {
  if (mp.status !== 'connected') {
    toast('Connect to Multiplayer first', 'Switch to Global Online or Local LAN to host a shared race', 2.4);
    return;
  }
  if (!xcTask.waypoints.length && S.dep) xcTask.generate(S.dep, S.airport ? S.airport.name : 'Home');
  mp.startSharedRace(
    S.airport ? S.airport.id : 'LSGS',
    S.airport ? S.airport.name : 'Sion',
    S.geo,
    S.dep,
    xcTask.waypoints,
  );
};
$('mpStopRaceBtn').onclick = () => mp.stopSharedRace();

function submitMpChat() {
  const inp = $('mpChatInput');
  const txt = inp.value.trim();
  if (!txt) return;
  if (mp.sendChat(txt)) inp.value = '';
  else toast('Radio Offline', 'Connect to Global Online or Local LAN to transmit', 2.0);
}
$('mpChatSendBtn').onclick = submitMpChat;
$('mpChatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); submitMpChat(); }
  else if (e.key === 'Escape') { e.currentTarget.blur(); $('mpDrawer').hidden = true; }
});
$('mpQuickRow').onclick = (e) => {
  const b = e.target.closest('button[data-q]');
  if (b) mp.sendChat(b.dataset.q);
};

mp.onToast = (m, sub) => toast(m, sub, 2.8);
mp.onUiChange = () => renderMpUi();
mp.onChat = (log, latest) => {
  renderMpChat();
  if (latest && latest.id !== mp.selfId && $('mpDrawer').hidden) showUnicomBanner(latest);
};
mp.onTowEvent = (msg) => {
  if (msg.action === 'release' && launch.attached && launch.mode === 'mp_aerotow') {
    mp.towedByTugId = null;
    launch.release(fm, msg.reason || 'Tow released');
  }
};
mp.onRaceEvent = (kind, data, serverTs) => {
  if ((kind === 'start' || kind === 'welcome') && data && S.geo) {
    const delay = serverTs && data.goAt ? Math.max(0, data.goAt - serverTs) : 0;
    xcTask.loadSharedRace(data, S.geo, delay);
    if ($('xcBtn')) {
      $('xcBtn').textContent = 'XC Task: Active';
      $('xcBtn').classList.add('pill-accent');
    }
    if (kind === 'start') {
      toast(`Shared 30 km XC Race · ${data.siteName}`, `Hosted by ${data.hostCs} · Gate opens in 5s!`, 4.0);
    }
  } else if (kind === 'stop') {
    toast('Shared XC Race Ended', data && data.byCs ? `Stopped by ${data.byCs}` : '', 2.0);
  }
  renderMpUi();
};
renderMpChat();
renderMpUi();

function handleKeys() {
  for (const ev of input.takeHardwareEvents()) {
    if (S.mode !== 'fly') continue;
    if (ev === 'towRelease') releaseTow();
    if (ev === 'gear') toggleGearOrView();
    if (ev === 'gearDown' && S.def.gear && S.def.gear.retractable && fm.ctl.gear < 0.5) {
      fm.ctl.gear = 1;
      sound.clunk(0.6);
      toast('Landing Gear Down', '', 1.6);
    }
    if (ev === 'aux') toggleBallastOrAux();
  }

  for (const code of input.take()) {
    if (S.mode !== 'fly') { if (code === 'Enter' && document.activeElement !== $('icao')) startFlight(); continue; }
    switch (code) {
      case 'KeyC': cycleView(); break;
      case 'Digit1': if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); setViewMode('cockpit'); break;
      case 'Digit2': if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); setViewMode('canopy'); break;
      case 'Digit3': if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); setViewMode('chase'); break;
      case 'Digit4': if (airspaceMap.open && !airspaceMap.mini) toggleAirspaceMap({ force: false }); setViewMode('flyby'); break;
      case 'Digit5':
      case 'KeyJ':
        toggleAirspaceMap();
        break;
      case 'Digit6': {
        const dir = (input.keys.has('ShiftLeft') || input.keys.has('ShiftRight')) ? -1 : 1;
        toast('NAV 1', nav.stepNav(dir), 2.0);
        break;
      }
      case 'Digit7': {
        const shift = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight');
        toast(shift ? (nav.stepDirect() || 'GPS Direct') : (nav.toggleSource() || 'CDI Source'), '', 1.6);
        break;
      }
      case 'Digit8':
        systems.sw.pitotHeat = !systems.sw.pitotHeat;
        sound.clunk(0.35);
        toast(systems.sw.pitotHeat ? 'Pitot Heat ON' : 'Pitot Heat OFF', systems.sw.pitotHeat ? 'Anti-ice protection active' : '', 1.4);
        break;
      case 'Digit9':
        systems.syncHeading();
        toast('Directional Gyro Synced', 'Aligned to magnetic compass', 1.5);
        break;
      case 'Digit0':
        if (S.def && S.def.engine) {
          systems.sw.tank = { both: 'left', left: 'right', right: 'both' }[systems.sw.tank] || 'both';
          sound.clunk(0.4);
          toast(`Fuel Selector: ${systems.sw.tank.toUpperCase()}`, '', 1.4);
        } else {
          toggleVarioAudio();
        }
        break;
      case 'Backquote': {
        const dir = (input.keys.has('ShiftLeft') || input.keys.has('ShiftRight')) ? -1 : 1;
        toast('ADF', nav.stepAdf(dir), 2.0);
        break;
      }
      case 'Backslash': {
        const mode = nav.out && nav.out.cdi && nav.out.cdi.gsValid ? 'apr' : 'nav';
        const msg = coupler.toggle(mode);
        toast(msg || 'Autopilot Coupler', ap.on ? 'Arrow keys adjust target altitude' : '', 2.0);
        break;
      }
      case 'KeyY':
        if (!S.def.engine) {
          releaseTow();
        } else {
          const r = nav.centreObs();
          toast(r == null ? 'NAV1 No Signal' : `OBS Centered · ${String(Math.round(r) % 360).padStart(3, '0')}°`, '', 1.5);
        }
        break;
      case 'KeyE':
        if (S.def && S.def.engine) {
          const isJet = !!S.def.engine.jet;
          if (fm.out.firing && fm.rpm > (isJet ? 40 : 450) && S.starterT <= 0) {
            fm.ctl.mags = false;
            systems.sw.magnetos = 0;
            toast(isJet ? 'Fuel Cutoff · Turbine Spooling Down' : 'Magnetos OFF', 'Press E to engage starter & ignition', 2.0);
          } else {
            fm.ctl.mags = true;
            systems.sw.magnetos = 3;
            S.starterT = isJet ? 2.8 : 1.6;
            toast(isJet ? 'FADEC Starter Engaged' : 'Starter Engaged', isJet ? 'Spooling N1 & lighting turbine…' : 'Magnetos BOTH · Cranking engine…', 1.8);
          }
        }
        break;
      case 'Space': if (launch.attached && !fm.out.onGround) releaseTow(); break;
      case 'KeyF': stepFlap(1); break;
      case 'KeyV': stepFlap(-1); break;
      case 'KeyG': toggleGearOrView(); break;
      case 'KeyB': toggleBallastOrAux(); break;
      case 'KeyM': toggleThermalHelpers(); break;
      case 'KeyX': toggleXcTask(); break;
      case 'KeyO': toggleSmoke(); break;
      case 'Slash': toggleMpDrawer(true); break;
      case 'Enter': toggleMpDrawer(true); break;
      case 'KeyL':
        if (igc.download()) toast('IGC Flight Log Downloaded', `${igc.records.length} GPS fixes saved (.igc)`, 2.4);
        else toast('Fly a few seconds first', 'IGC recorder logs 1 Hz fixes while flying', 2.0);
        break;
      case 'KeyU': setUnits(S.units === 'metric' ? 'imperial' : 'metric'); toast(`Units: ${S.units === 'metric' ? 'Metric (km/h · m)' : 'Imperial (kt · ft)'}`, '', 1.4); break;
      case 'Minus':
        if (S.def && S.def.engine) {
          if (S.def.engine.carb) {
            systems.sw.carbHeat = !systems.sw.carbHeat;
            sound.clunk(0.4);
            toast(systems.sw.carbHeat ? 'Carburetor Heat ON' : 'Carburetor Heat OFF', systems.sw.carbHeat ? 'Melting induction ice' : 'Cold ram air', 1.6);
          } else {
            toast('Fuel-Injected Engine', 'No carburetor ice risk — use 8 for Pitot Heat', 1.6);
          }
        } else {
          glide.mc = Math.max(0, Math.round((glide.mc - 0.5) * 10) / 10);
          toast(`MacCready ${glide.mc.toFixed(1)} m/s`, '', 1.4);
        }
        break;
      case 'Equal':
        if (!S.def || !S.def.engine) {
          glide.mc = Math.min(5, Math.round((glide.mc + 0.5) * 10) / 10);
          toast(`MacCready ${glide.mc.toFixed(1)} m/s`, '', 1.4);
        }
        break;
      case 'KeyQ': fm.kollsman = S.weather.qnh * 100; toast('Altimeter set to QNH', `${Math.round(S.weather.qnh)} hPa`, 1.6); break;
      case 'KeyZ': setAutoFlight(!S.autoFlight); break;
      case 'KeyN': setAutoLand(!autoLand.active); break;
      case 'KeyT': S.elapsed += 3600; toast(new Date(S.date.getTime() + S.elapsed * 1000).toUTCString().slice(17, 22) + ' UTC', '', 1.2); break;
      case 'KeyH': S.hud = !S.hud; $('hud').hidden = !S.hud; break;
      case 'KeyR': place(); toast('Flight restarted', '', 1.4); break;
      case 'KeyP': S.paused = !S.paused; toast(S.paused ? 'Paused' : 'Flying', '', S.paused ? 1e6 : 1); break;
      case 'Escape':
        if (airspaceMap.open) { toggleAirspaceMap({ force: false }); break; }
        if (!$('mpDrawer').hidden) { $('mpDrawer').hidden = true; break; }
        if (!$('hwDrawer').hidden) { $('hwDrawer').hidden = true; break; }
        toMenu();
        break;
    }
  }
}

// ------------------------------------------------------------------ Camera & Attitude
const acQuat = new THREE.Quaternion(), acMat4 = new THREE.Matrix4();
const qVx = new THREE.Vector3(), qVy = new THREE.Vector3(), qVz = new THREE.Vector3();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const lookQ = new THREE.Quaternion();
const headLag = new THREE.Vector3();
const tmp = new THREE.Vector3();

// Build visual quaternion directly from the 6-DOF body quaternion (fm.q) so loops,
// vertical climbs, and inverted rolls never hit Euler gimbal lock.
function aircraftAttitude() {
  const [qw, qx, qy, qz] = fm.q;
  const r11 = 1 - 2 * (qy * qy + qz * qz), r12 = 2 * (qx * qy - qw * qz), r13 = 2 * (qx * qz + qw * qy);
  const r21 = 2 * (qx * qy + qw * qz), r22 = 1 - 2 * (qx * qx + qz * qz), r23 = 2 * (qy * qz - qw * qx);
  const r31 = 2 * (qx * qz - qw * qy), r32 = 2 * (qy * qz + qw * qx), r33 = 1 - 2 * (qx * qx + qy * qy);
  // model X = body right, Y = body up, Z = body aft; scene = (east, up, -north)
  qVx.set(r22, -r32, -r12);
  qVy.set(-r23, r33, r13);
  qVz.set(-r21, r31, r11);
  acMat4.makeBasis(qVx, qVy, qVz);
  acQuat.setFromRotationMatrix(acMat4);
  aircraft.group.quaternion.copy(acQuat);
}

function updateCamera(dt) {
  const o = fm.out;
  let fov;
  const inCanopy = S.view === 'cockpit' || S.view === 'canopy';
  if (aircraft.setInsideView) aircraft.setInsideView(inCanopy, S.view === 'canopy');
  else {
    for (const m of aircraft.exterior) m.visible = S.view !== 'canopy';
    aircraft.lining.visible = S.view === 'cockpit';
  }
  if (inCanopy) {
    const gz = (o.gLoad - 1) * -0.012, gx = o.ay * -0.0025;
    headLag.x += (gx - headLag.x) * Math.min(1, dt * 8);
    headLag.y += (gz - headLag.y) * Math.min(1, dt * 8);
    const buzz = o.stallWarn * 0.0018;
    tmp.copy(aircraft.eye).add(headLag);
    tmp.x += (Math.random() - 0.5) * buzz;
    tmp.y += (Math.random() - 0.5) * buzz;
    tmp.x += Math.sin(input.look.yaw) * -0.07; tmp.z += (1 - Math.cos(input.look.yaw)) * 0.05;
    nearCam.position.copy(tmp).applyQuaternion(acQuat);
    // In Canopy-Only mode (for physical iPad bezel), look straight ahead (-0.04 rad); in 3D Cockpit tilt slightly (-0.15 rad) to include the mushroom gauges
    const baseTilt = S.view === 'canopy' ? -0.04 : -0.15;
    euler.set(input.look.pitch + baseTilt, input.look.yaw, 0);
    lookQ.setFromEuler(euler);
    nearCam.quaternion.copy(acQuat).multiply(lookQ);
    fov = (S.view === 'canopy' ? 68 : 62) + input.zoom * 28;
    nearCam.near = 0.06; nearCam.far = 80;
  } else if (S.view === 'flyby') {
    const pe = fm.pos[1], pn = fm.pos[0], pu = -fm.pos[2];
    let f = S.flyby;
    const far = f ? Math.hypot(f.e - pe, f.n - pn, f.u - pu) : 0;
    if (!f || far > 1100 || (f.passed && far > 420)) {
      const sp = Math.max(o.gs, 8), hd = o.gs > 3 ? o.track : o.heading;
      const side = Math.random() < 0.5 ? -1 : 1;
      const e = pe + Math.sin(hd) * sp * 4.5 + Math.cos(hd) * side * (22 + Math.random() * 40);
      const n = pn + Math.cos(hd) * sp * 4.5 - Math.sin(hd) * side * (22 + Math.random() * 40);
      const g = S.terrain.heightAt(e, n);
      f = S.flyby = { e, n, u: Math.max(g + 1.7, pu - 6 + Math.random() * 14), passed: false, d: 1e9 };
    }
    if (far < f.d) f.d = far; else if (far > f.d + 20) f.passed = true;
    nearCam.position.set(f.e - pe, f.u - pu, -(f.n - pn));
    nearCam.up.set(0, 1, 0);
    nearCam.lookAt(0, 0, 0);
    const dist = nearCam.position.length();
    fov = THREE.MathUtils.clamp(2 * Math.atan(18 / dist) / D2R, 6, 55);
    nearCam.near = Math.max(0.5, dist * 0.3); nearCam.far = dist + 90;
  } else {
    let az, el, radius;
    if (S.view === 'orbit') {
      S.orbit += dt * 0.06;
      az = o.heading + Math.PI + S.orbit + input.look.yaw;
      el = 0.18 + input.look.pitch * 0.5;
      radius = 16.5;
    } else {
      const target = o.gs > 5 ? o.track : o.heading;
      let d = target - S.chaseHdg; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      S.chaseHdg += d * Math.min(1, dt * 2.2);
      az = S.chaseHdg + Math.PI + input.look.yaw;
      el = 0.20 + input.look.pitch * 0.8;
      radius = 19 + input.zoom * 10;
    }
    el = THREE.MathUtils.clamp(el, -0.35, 1.4);
    nearCam.position.set(Math.sin(az) * Math.cos(el) * radius, Math.sin(el) * radius + 0.8, -Math.cos(az) * Math.cos(el) * radius);
    const g = S.terrain ? S.terrain.heightAt(fm.pos[1] + nearCam.position.x, fm.pos[0] - nearCam.position.z) : 0;
    const minY = g + 1.0 - (-fm.pos[2]);
    if (nearCam.position.y < minY) nearCam.position.y = minY;
    nearCam.up.set(0, 1, 0);
    nearCam.lookAt(0, 0.6, 0);
    fov = S.view === 'orbit' ? 40 : 54;
    nearCam.near = 0.5; nearCam.far = 400;
  }
  cam.e = fm.pos[1] + nearCam.position.x;
  cam.u = -fm.pos[2] + nearCam.position.y;
  cam.n = fm.pos[0] - nearCam.position.z;
  const groundAtCam = S.terrain ? S.terrain.heightAt(cam.e, cam.n) : -1e9;
  if (cam.u < groundAtCam + 0.65) {
    const lift = groundAtCam + 0.65 - cam.u;
    cam.u += lift;
    nearCam.position.y += lift;
  }
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  for (const c of [nearCam, worldCam]) { c.fov = fov; c.aspect = aspect; }
  const agl = S.terrain ? cam.u - groundAtCam : 100;
  worldCam.near = THREE.MathUtils.clamp(agl * 0.25, 0.7, 250);
  worldCam.quaternion.copy(nearCam.quaternion);
  worldCam.position.set(0, 0, 0);
  nearCam.updateProjectionMatrix(); worldCam.updateProjectionMatrix();
  nearCam.updateMatrixWorld(); worldCam.updateMatrixWorld();
}

function computeQualityScale(q, w, h) {
  const dpr = Math.min(window.devicePixelRatio || 1, q.maxScale);
  if (isSoftwareGl) return Math.min(dpr, 1.0);
  const cap = Math.min(q.maxWidth / Math.max(w, 1), q.maxHeight / Math.max(h, 1), q.maxScale);
  return Math.max(1.0, Math.min(dpr, cap));
}

function governedRatio(w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight)) {
  const base = computeQualityScale(QUALITY_PRESETS[S.quality] || QUALITY_PRESETS.ultra, w, h);
  return Math.max(Math.min(base, 0.6), base * governor.level);
}

function applyGraphicsQuality(id, announce = false) {
  const key = QUALITY_PRESETS[id] ? id : defaultQuality;
  S.quality = key;
  if (announce) { try { localStorage.setItem('glider.quality', key); localStorage.setItem('glider.qualityPicked', '1'); } catch (e) {} }
  governor.reset();
  const q = QUALITY_PRESETS[key];
  if ($('qualitySel')) $('qualitySel').value = key;

  googleTiles.setQualityProfile(isSoftwareGl ? { ...q.tiles, errorTarget: Math.max(8.0, q.tiles.errorTarget) } : q.tiles);
  pendingQuality = {
    cloudScale: isSoftwareGl ? 0.45 : q.cloudScale,
    sharpness: q.sharpness,
    shadowSize: isSoftwareGl ? 2048 : q.shadowSize,
    samples: q.samples ?? 4,
  };
  pendingPixelRatio = null;
  needsResize = true;
  if (!hasRenderedFrame) syncViewportSize();

  if (announce) {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    const pr = computeQualityScale(q, w, h);
    toast(q.label, `${Math.floor(w * pr)}×${Math.floor(h * pr)} internal · ${pipeline.msaaSamples}x MSAA · 3D LOD ${q.tiles.errorTarget}px`, 2.6);
  }
}

// Defer WebGL drawing-buffer reallocations to the start of frame() right before pipeline.render(),
// because setting canvas.width/height outside or after render() clears the backbuffer to black.
function resize() {
  pendingPixelRatio = null;
  needsResize = true;
  if (!hasRenderedFrame) syncViewportSize();
}

function syncViewportSize() {
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  const sizeChanged = w !== lastClientW || h !== lastClientH;
  if (!needsResize && !sizeChanged && pendingPixelRatio === null && !pendingQuality) return;

  if (pendingQuality) {
    pipeline.cloudScale = pendingQuality.cloudScale;
    pipeline.final.uniforms.uSharpness.value = pendingQuality.sharpness;
    pipeline.setSamples(pendingQuality.samples);
    if (sunLight.shadow.mapSize.x !== pendingQuality.shadowSize) {
      sunLight.shadow.mapSize.set(pendingQuality.shadowSize, pendingQuality.shadowSize);
      if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
    }
    pendingQuality = null;
  }

  if (needsResize || sizeChanged) {
    pixelRatio = governedRatio(w, h);
  } else if (pendingPixelRatio !== null) {
    pixelRatio = pendingPixelRatio;
  }
  needsResize = false;
  pendingPixelRatio = null;
  lastClientW = w;
  lastClientH = h;

  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  const v = renderer.getDrawingBufferSize(drawSize);
  pipeline.setSize(v.x, v.y);
  googleTiles.onResize();
  if ($('gpuInfoText')) {
    const shortGpu = gpuRendererName.replace(/^ANGLE \([^,]+,\s*/, '').replace(/\).*/, '').slice(0, 32);
    $('gpuInfoText').textContent = `${v.x}×${v.y} · ${pipeline.msaaSamples}x MSAA · ${shortGpu}`;
  }
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ HUD & Live Hardware Diagnostics
function updateHud(dt) {
  $('towBtn').hidden = !launch.attached;
  hudT -= dt; if (hudT > 0) return; hudT = 0.09;
  const o = fm.out, c = fm.ctl, ind = systems.ind;
  const powered = !!(S.def && S.def.engine);
  const isJet = !!(powered && S.def.engine.jet);
  const metric = S.units !== 'imperial';
  $('hIas').textContent = Math.round(ind.ias * (metric ? 3.6 : 1 / KT));
  $('hAlt').textContent = Math.round(ind.altInd * (metric ? 1 : 1 / FT));
  const hTe = $('hTe');
  if (powered) {
    const vsRaw = ind.vsInd ?? o.vsInd ?? o.vs;
    if (metric) {
      hTe.textContent = (vsRaw >= 0 ? '+' : '') + vsRaw.toFixed(1);
    } else {
      const fpm = Math.round(vsRaw / FT * 60);
      hTe.textContent = (fpm >= 0 ? '+' : '') + fpm;
    }
    hTe.className = vsRaw > 0.6 ? 'climb' : vsRaw < -2.0 ? 'sink' : '';
    $('hLd').textContent = isJet ? (o.mach || 0).toFixed(2) : Math.round(o.rpm);
  } else {
    const teDisp = glide.te * (metric ? 1 : 1 / KT);
    hTe.textContent = (teDisp >= 0 ? '+' : '') + teDisp.toFixed(1);
    hTe.className = glide.te > 0.25 ? 'climb' : glide.te < -1.4 ? 'sink' : '';
    $('hLd').textContent = Math.round(glide.ldInst);
  }
  $('hHdg').textContent = String(Math.round((ind.compass ?? o.heading) / D2R + 360) % 360).padStart(3, '0');

  const bits = [];
  if (autoLand.active && S.dep) {
    const ilsHud = computeIlsDeviation(fm, S.dep);
    const dStr = metric ? `${(ilsHud.distM / 1000).toFixed(1)}km` : `${(ilsHud.distM / 1852).toFixed(1)}NM`;
    bits.push(`<em>Auto-Land RW${S.dep.id} · ${autoLand.phase}${autoLand.phase === 'ROLLOUT' ? '' : ` · ${dStr}`}</em>`);
  } else if (S.autoFlight) {
    bits.push('<em>Auto-Flight</em>');
  }
  if (mp.status === 'connected') bits.push(`<em>${mp.room} · ${mp.peers.size + 1} online</em>`);
  if (mp.towingGliderCs) bits.push(`<i>Towing ${escHtml(mp.towingGliderCs)}</i>`);
  const xcHud = xcTask.getHudSummary(fm);
  if (xcHud) bits.push(`<em>${xcHud.label}</em>`);
  if (skyLife.flarmAlert) {
    const fl = skyLife.flarmAlert;
    bits.push(`<i>FLARM ${fl.id} ${fl.dist}m ${fl.dAlt >= 0 ? '+' : ''}${fl.dAlt}m</i>`);
  }
  if (launch.attached) bits.push(`<i>${launch.status}</i>`);
  const aglVal = Math.round(Math.max(0, o.agl) * (metric ? 1 : 1 / FT));
  bits.push(`AGL ${aglVal}${metric ? 'm' : 'ft'}`);
  if (powered) {
    if (isJet) {
      bits.push(o.afterburner > 0.04 ? `<em>AB ${Math.round(o.afterburner * 100)}%</em>` : `<em>N1 ${Math.round(o.rpm)}%</em>`);
      bits.push(`${(o.gLoad ?? 1).toFixed(1)}G`);
      if (c.spoiler > 0.04) bits.push(`<i>SpdBrk ${Math.round(c.spoiler * 100)}%</i>`);
    } else {
      bits.push(`<em>THR ${Math.round(c.throttle * 100)}%</em>`);
      if (c.mixture < 0.96) bits.push(`Mix ${Math.round(c.mixture * 100)}%`);
      if (S.def.prop && S.def.prop.governor && c.prop < 0.98) bits.push(`Prop ${Math.round(c.prop * 100)}%`);
      if (systems.sw.carbHeat) bits.push('<em>CarbHeat</em>');
    }
    if (systems.sw.pitotHeat) bits.push('PitotHeat');
    else if (systems.pitotIce >= 0.5) bits.push('<i>PITOT ICE (8)</i>');
    if (systems.sw.tank && systems.sw.tank !== 'both') bits.push(`Tank ${systems.sw.tank.toUpperCase()}`);
    if (S.def.wing.flap && o.flapPos > 0.03) {
      const fMax = S.def.wing.flap.max ?? (S.def.wing.flap.detents ? S.def.wing.flap.detents[S.def.wing.flap.detents.length - 1] : 30);
      bits.push(`Flaps ${Math.round(o.flapPos * fMax)}°`);
    }
    bits.push(`Fuel ${Math.round(fm.fuel)}kg`);
    if (!o.firing && o.rpm < (isJet ? 25 : 300)) bits.push('<i>Engine Stopped (E)</i>');
  } else {
    if (Math.abs(air.totalLift) > 0.25 && !o.onGround) {
      const kind = [['Thermal', air.thermalLift], ['Ridge', air.ridgeLift], ['Wave', air.waveLift]]
        .reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      bits.push(air.totalLift > 0 ? `<em>${kind} +${air.totalLift.toFixed(1)} m/s</em>` : `Sink ${air.totalLift.toFixed(1)} m/s`);
    }
    if (c.spoiler > 0.02) bits.push(`<i>Airbrake ${Math.round(c.spoiler * 100)}%</i>`);
  }
  if (c.brakeL > 0.05) bits.push(`<i>Wheel Brake ${Math.round(c.brakeL * 100)}%</i>`);
  bits.push(`Trim ${c.trim >= 0 ? '+' : ''}${Math.round(c.trim * 100)}%${input.trimHeld ? ' [SET]' : ''}`);
  if (!powered) bits.push(`MC ${glide.mc.toFixed(1)}`);
  if (S.def.gear && S.def.gear.retractable) bits.push(fm.gearPos > 0.5 ? 'Gear Dn' : 'Gear Up');
  if (!powered && fm.ballast > 1) bits.push(`Ballast ${Math.round(fm.ballast)}kg${S.dumpingBallast ? ' [DUMP]' : ''}`);
  if (o.stallWarn > 0.3) bits.push('<i>Stall Buffet</i>');
  const fps = Math.round(1000 / Math.max(1, frameAvg));
  bits.push(`${fps} FPS`);
  $('hState').innerHTML = bits.join(' · ');
}

let cachedDiskCounts = { g3d: 0, open: 0, total: 0 }, cachePollT = 0;

function updateHardwareDrawer(dt) {
  if ($('hwDrawer').hidden) return;
  hwUiT -= dt; if (hwUiT > 0) return; hwUiT = 0.05;
  const st = input.pollGamepad();
  const badge = $('padBadge');
  if (st.connected) {
    badge.textContent = st.hasAirbrake ? 'Pico Cockpit Active' : 'Joystick Active';
    badge.className = 'status-pill ok';
    $('padName').textContent = `${st.id} · ${st.axesCount} axes · Auto-rudder ${input.autoCoordActive ? 'ON' : 'OFF (True Pedals)'}`;
  } else {
    badge.textContent = 'Keyboard & Mouse';
    badge.className = 'status-pill';
    $('padName').textContent = 'Plug in Raspberry Pi Pico 2 or USB Joystick and move any axis.';
  }

  const setCenterBar = (id, v) => {
    const el = $(id);
    const pct = Math.min(50, Math.abs(v) * 50);
    el.style.left = v >= 0 ? '50%' : `${50 - pct}%`;
    el.style.width = `${pct}%`;
  };
  const rVal = st.connected ? st.roll : (fm ? fm.ctl.roll : 0);
  const pVal = st.connected ? st.pitch : (fm ? fm.ctl.pitch : 0);
  const yVal = st.connected ? st.yaw : (fm ? fm.ctl.yaw : 0);
  const abVal = st.airbrake !== null
    ? ((S.def && S.def.engine) ? 1 - st.airbrake : st.airbrake)
    : (fm ? ((S.def && S.def.engine) ? fm.ctl.throttle : fm.ctl.spoiler) : 0);
  const wbVal = st.connected ? st.wheelBrake : (fm ? fm.ctl.brakeL : 0);

  setCenterBar('barRoll', rVal);
  setCenterBar('barPitch', pVal);
  setCenterBar('barYaw', yVal);
  $('barAb').style.width = `${Math.round(abVal * 100)}%`;
  $('barWb').style.width = `${Math.round(wbVal * 100)}%`;
  $('valWb').textContent = `${Math.round(wbVal * 100)}%`;

  for (let i = 0; i < 5; i++) $('bInd' + i).classList.toggle('active', !!st.buttons[i]);

  const q = hw.lastPayload ? hw.lastPayload.q : 0;
  $('barFeel').style.width = `${Math.round(q * 100)}%`;
  $('valFeel').textContent = `${Math.round(q * 100)}%`;
  const fBadge = $('feelBadge');
  if (hw.serialConnected) { fBadge.textContent = 'WebSerial Live'; fBadge.className = 'status-pill ok'; }
  else if (hw.serverStatus.picoConnected) { fBadge.textContent = `Relay (${hw.serverStatus.picoPort})`; fBadge.className = 'status-pill ok'; }
  else { fBadge.textContent = 'Standby'; fBadge.className = 'status-pill'; }

  const pBadge = $('panelBadge');
  if (hw.serverStatus.active) {
    pBadge.textContent = hw.serverStatus.clients > 0 ? `${hw.serverStatus.clients} iPad Connected` : 'Wi-Fi Relay Ready';
    pBadge.className = hw.serverStatus.clients > 0 ? 'status-pill ok' : 'status-pill';
    $('panelUrlText').textContent = `Open on iPad Safari: ${hw.serverStatus.panelUrl}`;
  }

  const gBadge = $('googleBadge');
  if (googleTiles.enabled) {
    const live3d = googleTiles.hasVisibleTiles;
    const sessLbl = worldCacheStats.sessionReused ? 'Reused 3h Session' : `Session #${googleTiles.rootSessionsUsed}`;
    gBadge.textContent = live3d ? `Streaming 3D · ${sessLbl}` : 'Connecting 3D…';
    gBadge.className = live3d ? 'status-pill ok' : 'status-pill';
    $('googleQuotaInfo').textContent = `${googleTiles.rootSessionsUsed} new root session(s) used this visit — 3h session + SSD cache persists across page reloads.`;
  } else if (googleTiles.status === 'error') {
    gBadge.textContent = 'Key / API Error';
    gBadge.className = 'status-pill';
    $('googleQuotaInfo').textContent = googleTiles.errorMsg;
  } else {
    gBadge.textContent = 'Procedural 3D + Satellite HD';
    gBadge.className = 'status-pill ok';
  }

  cachePollT -= dt;
  if (cachePollT <= 0 && $('worldCacheInfo')) {
    cachePollT = 1.5;
    countCachedTiles().then((c) => {
      cachedDiskCounts = c;
      const hits = worldCacheStats.g3dHits + worldCacheStats.openHits;
      if ($('worldCacheInfo')) $('worldCacheInfo').textContent = `SSD Cache: ${c.total} tiles stored · ${hits} instant disk hits`;
    }).catch(() => {});
  }
}

// ------------------------------------------------------------------ Main Simulation Loop
const RECORD = new URLSearchParams(location.search).has('record');
if (RECORD) document.body.classList.add('record');
function tick(now) { requestAnimationFrame(tick); if (!RECORD) frame(now); }

function isOnRunway(e, n) {
  for (let i = 0; i < S.runways.length; i++) {
    const r = S.runways[i];
    const dx = r.e1 - r.e0, dy = r.n1 - r.n0, L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L;
    const px = e - r.e0, py = n - r.n0;
    const along = px * ux + py * uy;
    const cross = Math.abs(-px * uy + py * ux);
    if (along >= -40 && along <= L + 40 && cross <= Math.max(24, (r.width || 30) * 0.7)) return true;
  }
  return false;
}

const camForward = new THREE.Vector3();
let cloudFogSmooth = 0;

function frame(now) {
  const realMs = now - last;
  const dt = Math.max(0, Math.min(0.1, realMs / 1000));
  last = now;
  if (realMs > 0 && realMs < 1000) frameAvg += (realMs - frameAvg) * 0.05;
  handleKeys();
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('on'); }
  if (unicomBannerT > 0) { unicomBannerT -= dt; if (unicomBannerT <= 0) $('unicomBanner').hidden = true; }
  if (!$('mpDrawer').hidden) {
    mpRosterUiT -= dt;
    if (mpRosterUiT <= 0) { mpRosterUiT = 0.5; renderMpUi(); }
  }
  if (!S.terrain || !S.weather || !fm) return;

  frames++;
  if (!RECORD && governor.frame(realMs) !== null) pendingPixelRatio = governedRatio();
  syncViewportSize();
  const o = fm.out, c = fm.ctl;
  const flying = S.mode === 'fly' && !S.paused;

  if (!S.settled && (S.terrain.levelAt(fm.pos[1], fm.pos[0]) >= 14 || (air.hold === null && now - S.placedAt > 1500))) {
    S.settled = true;
    if (air.hold !== null) {
      const g = S.terrain.heightAt(fm.pos[1], fm.pos[0]);
      if (o.onGround) fm.pos[2] -= g - air.hold;
      air.hold = null;
    }
  }

  if (flying) {
    S.elapsed += dt;
    if (S.dumpingBallast && fm.ballast > 0) {
      fm.ballast = Math.max(0, fm.ballast - 2.6 * dt);
      if (fm.ballast === 0) { S.dumpingBallast = false; toast('Water ballast empty', '', 1.8); }
    }
    air.update(dt, fm, S.elapsed);
    input.apply(dt, fm, ap.on, autoLand.active);
    if (autoLand.active) {
      if (S.autoHintCooldown > 0) S.autoHintCooldown -= dt;
      if (input.manual && S.autoHintCooldown <= 0) {
        S.autoHintCooldown = 4.0;
        toast('Auto-Land is flying the approach', 'Press N or click Auto-Land to take manual control', 2.4);
      }
    }
    if (S.starterT > 0) {
      S.starterT = Math.max(0, S.starterT - dt);
      fm.ctl.starter = S.starterT > 0;
      if (fm.ctl.starter && fm.ctl.throttle < 0.08) fm.ctl.throttle = 0.08;
    } else {
      fm.ctl.starter = false;
    }
    const poweredNow = !!(S.def && S.def.engine);
    // When acting as a powered player towplane, feel gentle physical rope drag from the towed player glider
    if (poweredNow && mp.towingGliderId) {
      fm.hookStep = () => mp.applyTugHookForce(fm);
    } else if (poweredNow && fm.hookStep && !launch.attached) {
      fm.hookStep = null;
    }
    const offField = !poweredNow && o.onGround && !launch.attached && !isOnRunway(fm.pos[1], fm.pos[0]);
    if (offField && o.gs > 0.5) {
      fm.ctl.brakeL = Math.max(fm.ctl.brakeL, 0.28);
      fm.ctl.brakeR = Math.max(fm.ctl.brakeR, 0.28);
    }
    updateAutoFlight(dt);
    {
      const k = input.keys;
      if (k.has('ShiftLeft') || k.has('ShiftRight')) {
        const obsTurn = (k.has('BracketRight') ? 1 : 0) - (k.has('BracketLeft') ? 1 : 0);
        if (obsTurn) nav.turnObs(obsTurn * 45 * dt);
      }
      if (ap.on && !S.autoFlight && !autoLand.active) {
        ap.heading = (ap.heading + ((k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0)) * 0.35 * dt + 2 * Math.PI) % (2 * Math.PI);
        ap.alt += ((k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0)) * 6 * dt;
      }
    }
    nav.update(fm);
    coupler.update();

    const wasCrashed = fm.crashed;
    const terrainFn = S.terrain ? (e, n) => S.terrain.heightAt(e, n) : null;
    acc += dt;
    while (acc >= H) {
      if (autoLand.active) autoLand.step(H, fm, terrainFn);
      else ap.update(H);
      fm.step(H);
      acc -= H;
    }
    syncLandBtn();
    if (!Number.isFinite(fm.pos[0] + fm.pos[1] + fm.pos[2] + fm.w[0])) { place(); toast('Reset', '', 1.5); }

    systems.update(dt, {
      oat: o.oat, lwc: clouds.liquidAt(fm.pos[1], fm.pos[0], o.alt), precip: o.alt < S.weather.clouds.low.top ? S.weather.precip : 0,
      humidity: THREE.MathUtils.clamp(1 - (S.weather.tempC - S.weather.dewC) / 18, 0.2, 1), lat: S.airport.lat, variation: nav.out.variation || 0,
    });
    for (const ev of systems.events.splice(0)) {
      if (ev === 'seized') toast('Engine Seized!', 'Zero oil pressure — pitch for best glide', 3.5);
    }
    glide.update(dt, fm, systems.ind);
    checkCrossCountryRecenter();

    if (fm.crashed && !wasCrashed) {
      ap.on = false;
      autoLand.active = false;
      autoLand.phase = 'OFF';
      syncLandBtn();
      if (launch.attached) launch.clear(fm);
      toast(fm.crashed, 'Press R to restart launch', 1e6);
      sound.touch(1);
    }
    if (fm.touchdowns !== S.lastTouch) {
      S.lastTouch = fm.touchdowns;
      const vsMs = o.touchdownVs;
      sound.touch(Math.min(1, 0.22 + vsMs / 2.4));
      if (o.touchdownAir > 4 && !fm.crashed) {
        const desc = S.units === 'metric' ? `${vsMs.toFixed(1)} m/s sink` : `${Math.round(vsMs / FT * 60)} fpm`;
        const onRwy = isOnRunway(fm.pos[1], fm.pos[0]);
        const label = !onRwy ? 'Outlanded in Field' : vsMs < 0.6 ? 'Feather Touchdown' : vsMs < 1.5 ? 'Touchdown' : 'Firm Landing';
        toast(label, onRwy ? desc : `${desc} · Soft grass rollout`, 2.6);
      }
    }
  }

  aircraftAttitude();
  updateCamera(dt);
  launch.update(flying ? dt : 0, air, fm, cam);

  // Update Google Earth Photorealistic 3D Tiles when enabled; keep DEM heightmap active underneath for 240 Hz ridge lift & collision
  if (googleTiles.enabled) {
    const datumProbe = { e: fm.pos[1], n: fm.pos[0], agl: o.agl, onGround: o.onGround };
    googleTiles.update(dt, S.geo, cam, (e, n) => S.terrain.heightAt(e, n), datumProbe);
    const show3d = googleTiles.hasVisibleTiles;
    S.terrain.demOnly = show3d;
    S.terrain.group.visible = !show3d;
    S.scenery.group.visible = !show3d;
    S.terrain.update(cam.e, cam.n, cam.u);
    if (!show3d) S.scenery.update(cam, S.paused ? 0 : dt);
    if (frames % 60 === 0) showCredit();
  } else {
    S.terrain.demOnly = false;
    S.terrain.group.visible = true;
    S.scenery.group.visible = true;
    S.terrain.update(cam.e, cam.n, cam.u);
    S.scenery.update(cam, S.paused ? 0 : dt);
  }

  // Refresh nearby convective thermals at ~4 Hz for 3D cumulus puffs & XC map
  thermalRefreshT -= dt;
  if (thermalRefreshT <= 0) {
    thermalRefreshT = 0.25;
    const around = thermals.nearby(fm.pos[0], fm.pos[1], air, S.elapsed, 18000, o.alt);
    activeThermals = around.filter((th) => th.dist <= 11000);
    clouds.setThermals(around, fm.pos[1], fm.pos[0]);
  }

  // Sun, sky, haze & thermal cumulus puffs
  const date = new Date(S.date.getTime() + S.elapsed * 1000);
  const sun = sunPosition(date, S.airport.lat, S.airport.lon);
  const low = S.weather.clouds.low;
  const under = cam.u < low.base ? 1 : 0;
  const overcast = under * THREE.MathUtils.smoothstep(low.cover, 0.6, 1.0);
  const atm = updateAtmosphere({ sun, visibility: S.weather.vis, camAlt: Math.max(cam.u, 0), overcast });
  thermals.setSun(atm.lightDir);
  worldEnhancer.update(S.paused ? 0 : dt, cam, S.terrain, googleTiles.enabled && googleTiles.hasVisibleTiles, atm.night);
  if (flying) igc.tick(dt, S.geo, fm, date);
  const shade = 1 - 0.78 * Math.pow(low.cover, 1.5) * under;
  sunLight.color.copy(atm.sunLight); sunLight.intensity = Math.PI * shade * 1.05;
  sunLight.position.copy(atm.lightDir).multiplyScalar(30);
  hemi.color.copy(atm.ambient); hemi.intensity = Math.PI * 1.25;
  hemi.groundColor.copy(atm.ambient).multiplyScalar(0.45).add(bounce.copy(atm.sunLight).multiplyScalar(0.07 * Math.max(0, atm.lightDir.y) * shade));
  const lum = (col) => 0.3 * col.r + 0.55 * col.g + 0.15 * col.b;
  const illum = lum(atm.sunLight) * Math.max(atm.lightDir.y, 0) * shade + lum(atm.ambient);
  const targetExp = THREE.MathUtils.clamp(0.95 * Math.pow(1.05 / Math.max(illum, 1e-4), 0.72), 0.7, 13);
  const safeTargetExp = Number.isFinite(targetExp) ? targetExp : 1.0;
  S.exposure = Number.isFinite(S.exposure) && S.exposure > 0
    ? S.exposure + (safeTargetExp - S.exposure) * Math.min(1, dt * 1.5)
    : safeTargetExp;
  const exposure = S.exposure;
  cabin.color.copy(atm.ambient).lerp(atm.sunLight, 0.35); cabin.intensity = 1.6 + 2.2 * illum;

  const wc = air.meanWind((low.base + low.top) / 2);
  clouds.update(S.paused ? 0 : dt, wc.e, wc.n, worldCam, cam.e, cam.n);
  thermalVis.update(cam, activeThermals, S.elapsed, shade, atm.night);
  skyLife.update(S.paused ? 0 : dt, cam, fm, activeThermals, air, S.terrain, S.geo);
  xcTask.update(S.paused ? 0 : dt, cam, fm, glide.te, S.terrain);
  mp.update(dt, { fm, geo: S.geo, cam, S, night: atm.night, illum, time: now / 1000, skyLife });
  airspaceMap.update(dt, { fm, geo: S.geo, mp, S, xcTask, skyLife });
  if (flying && mp.activeRace && xcTask.enabled) {
    raceReportT -= dt;
    if (raceReportT <= 0) {
      raceReportT = 2.0;
      const sum = xcTask.getHudSummary(fm);
      if (sum) mp.sendRaceProgress(xcTask.activeIdx, sum.remKm || 0, sum.speedKmh || 0, sum.finishedMs || 0);
    }
  }

  // Precipitation & canopy water droplets
  const w = air.out;
  tmp.set(w.e - fm.vel[1], -(S.weather.snow ? 1.4 : 7.5) + fm.vel[2], -(w.n - fm.vel[0]));
  const wet = cam.u < low.top ? Math.min(1, S.weather.precip / 5) : 0;
  const inside = S.view === 'cockpit' || S.view === 'canopy';
  precip.update(S.paused ? 0 : dt, tmp, wet, S.weather.snow, atm.ambient, inside ? 1.6 : 0);
  if (aircraft.rainGlass) {
    glassSky.copy(atm.ambient).multiplyScalar(1.3);
    glassGlint.copy(atm.sunLight).multiplyScalar(0.8 * shade).add(bounce.copy(atm.ambient).multiplyScalar(2));
    aircraft.rainGlass.update(S.paused ? 0 : dt, S.weather.snow ? 0 : wet, o.ias, glassSky, glassGlint);
  }

  // Aircraft, 3D cockpit & navigation / glide computer
  const powered = !!(S.def && S.def.engine);
  const isJet = !!(powered && S.def.engine.jet);
  aircraft.update(o, c, (flying || (powered && o.rpm > (isJet ? 15 : 50))) ? dt : 0, now / 1000, atm.night, illum, fm.gearPos);
  cockpit.group.visible = inside;
  cockpit.setCanopyOnly(S.view === 'canopy');
  aircraft.glass.material.opacity = inside ? 0.05 : 0.26;

  const dep = S.dep;
  const de = dep.runway.e0 * 0.5 + dep.runway.e1 * 0.5 - fm.pos[1];
  const dn = dep.runway.n0 * 0.5 + dep.runway.n1 * 0.5 - fm.pos[0];
  const homeDistM = Math.hypot(de, dn);
  const windNow = air.meanWind(o.alt);
  const arrivalM = powered ? o.alt - S.airport.elev - homeDistM / 8.5
    : glide.arrivalHeight(fm, de, dn, S.airport.elev, windNow);
  const flapMaxDeg = S.def.wing.flap ? (S.def.wing.flap.max ?? (S.def.wing.flap.detents ? S.def.wing.flap.detents[S.def.wing.flap.detents.length - 1] : 30)) : 30;
  const cfgLabel = powered
    ? (S.def.wing.flap && o.flapPos > 0.03 ? `FLP ${Math.round(o.flapPos * flapMaxDeg)}°` : `THR ${Math.round(c.throttle * 100)}%`)
    : (c.spoiler > 0.05 ? `BRK ${Math.round(c.spoiler * 100)}` : (S.def.wing.flap ? `FLP ${Math.round(o.flapPos * 14)}°` : 'CLEAN'));

  const ilsNow = dep ? computeIlsDeviation(fm, dep) : null;
  cockpit.gaugeGap = 1 / ((QUALITY_PRESETS[S.quality] || {}).gaugeHz || 1000);
  cockpit.update(dt, fm, {
    heading: o.heading, e: fm.pos[1], n: fm.pos[0], runways: S.runways, dep,
    range: Math.max(4500, homeDistM * 1.15),
    ils: ilsNow, autoLand: autoLand.active ? autoLand.phase : '',
    ident: S.airport.id, brg: (Math.atan2(de, dn) / D2R + 360) % 360,
    dist: homeDistM / 1852, distKm: homeDistM / 1000, arrivalM,
    gs: o.gs / KT, gsMs: o.gs, trk: (o.gs > 2 ? o.track : o.heading) / D2R,
    xpdr: '1200  ALT', oat: o.oat,
    nav: nav.out, ap: ap.on, autoFlight: S.autoFlight,
    apHdg: ((ap.heading - systems.variation) / D2R + 360) % 360, apAlt: ap.alt / FT,
    qnh: fm.kollsman / 100, switches: systems.sw,
    pitotIce: systems.pitotIce >= 0.5 || !!systems.failed.pitot,
    te: glide.te, netto: glide.netto, varioAvg: glide.avg, stf: glide.stf, mc: glide.mc, ld: glide.ldInst,
    trail: glide.trail, thermals: activeThermals, traffic: skyLife.traffic,
    xcTask, thermalBins: xcTask.thermalBins, circling: xcTask.circling,
    windSpd: windNow.spd, windFrom: windNow.dir,
    cfgLabel, units: S.units, turb: Math.min(1, air.sigma / 2.5),
    trimHeld: input.trimHeld, towPull: false,
    powered, jet: isJet, mach: o.mach, afterburner: o.afterburner, gLoad: o.gLoad,
    rpm: o.rpm, throttle: c.throttle, mixture: c.mixture, fuelKg: fm.fuel,
    ind: systems.ind,
  }, atm.night, exposure);

  S.lights.update(cam, 0.5 + 5 * atm.night + (S.weather.vis < 8000 ? 1.5 : 0), renderer.getDrawingBufferSize(drawSize).y / Math.tan(worldCam.fov * D2R / 2) * 0.6);

  // Planform shadow on terrain
  const L = atm.lightDir;
  if (o.agl < 250 && L.y > 0.12) {
    const k = Math.max(o.agl, 0) / L.y;
    const se = fm.pos[1] - L.x * k, sn = fm.pos[0] + L.z * k;
    groundShadow.visible = true;
    groundShadow.position.set(se - cam.e, S.terrain.heightAt(se, sn) + 0.06 - cam.u, -(sn - cam.n));
    groundShadow.rotation.set(-Math.PI / 2, -o.heading, 0);
    groundShadow.material.opacity = 0.55 * (1 - o.agl / 250) * shade * Math.min(1, atm.twilight * 2);
  } else groundShadow.visible = false;

  // Synthesized Airflow, Airbrake Roar & Electronic Total-Energy Audio Variometer
  if (S.mode === 'fly') {
    let doppler = 1, distance = inside ? 1 : 0.75;
    if (S.view === 'flyby') {
      const d = nearCam.position.length();
      const vr = S.lastDist != null && dt > 0 ? (d - S.lastDist) / dt : 0;
      S.lastDist = d;
      doppler = THREE.MathUtils.clamp(343 / Math.max(120, 343 + vr), 0.55, isJet ? 2.1 : 1.4);
      distance = THREE.MathUtils.clamp((isJet ? 95 : 45) / d, 0.04, 1);
    } else S.lastDist = null;
    sound.setLevel(S.paused ? 0 : 0.9);
    // Piston engine + propeller OR turbofan + afterburner synthesis
    const tugAudible = !powered && launch.attached && (launch.mode === 'aerotow' || launch.mode === 'mp_aerotow') ? 0.24 : 0;
    const nCyl = powered && !isJet && S.def.engine.gross > 700 ? 6 : 4;
    const nBlades = powered && S.def.prop && S.def.prop.blades ? S.def.prop.blades : 2;
    sound.update({
      rpm: powered ? o.rpm : (tugAudible ? launch.tug.rpm : 0),
      load: powered ? (0.14 + 0.86 * c.throttle) : (tugAudible ? 0.6 : 0),
      firing: powered ? (o.firing ? 1 : 0) : (tugAudible ? 1 : 0),
      jet: isJet ? 1 : 0,
      afterburner: isJet ? (o.afterburner || 0) : 0,
      cylinders: nCyl,
      blades: nBlades,
      suppressVario: powered,
      speed: o.tas,
      interior: inside ? 1 : 0,
      roll: o.onGround ? o.wheelSpeed : 0,
      stall: inside ? o.stallWarn : 0,
      flap: o.flapMoving ? 1 : 0,
      rain: wet * (inside ? 1 : 0.4),
      starter: powered && c.starter ? 1 : 0,
      doppler,
      distance: tugAudible && inside ? 0.35 : distance,
      turb: Math.min(1, air.sigma / 3),
      scrape: Math.min(1, o.scrape / 10),
      spoiler: c.spoiler || 0,
      te: glide.te,
      stfErr: o.ias - glide.stf,
      circling: xcTask.circling ? 1 : 0,
      slip: Math.abs(o.beta || 0),
      gStress: Math.max(0, Math.abs((o.gLoad ?? 1) - 1) - 0.65),
      flarm: skyLife.flarmAlert ? skyLife.flarmAlert.level : 0,
    });
  }

  // Broadcast 30 Hz telemetry to iPad Bezel Panel + 20 Hz Force-Feel to Pico Servo
  hw.tick(now, { fm, systems, glide, launch, activeFlight: flying, units: S.units });
  updateHardwareDrawer(dt);

  // Cloud-entry whiteout (IMC) + curved canopy sun glare
  const inCloudLwc = clouds.liquidAt(cam.e, cam.n, cam.u);
  const targetFog = THREE.MathUtils.clamp(inCloudLwc * 2.4, 0, 0.92);
  cloudFogSmooth += (targetFog - cloudFogSmooth) * Math.min(1, dt * 4.5);
  camForward.set(0, 0, -1).applyQuaternion(worldCam.quaternion);
  const sunDot = Math.max(0, camForward.dot(atm.lightDir));
  const sunGlare = inside ? Math.pow(sunDot, 5.0) * Math.max(0, atm.lightDir.y * 2.2) * shade * (1 - cloudFogSmooth) : 0;

  S.fade += ((S.settled || now - S.placedAt > 2500 ? 1 : 0.72) - S.fade) * Math.min(1, dt * 3.0);
  if (inside && cockpit && cockpit.flushTextures) cockpit.flushTextures(renderer);
  pipeline.render(world, worldCam, near, nearCam, exposure, S.fade, fm.crashed ? 0.7 : 0, cloudFogSmooth, sunGlare);
  hasRenderedFrame = true;
  if (S.mode === 'fly') updateHud(dt);

  const pend = googleTiles.enabled ? googleTiles.pendingCount : S.terrain.pending;
  $('load').style.width = pend > 6 ? `${Math.max(8, 100 - pend * 2)}%` : '100%';
  $('load').style.opacity = pend > 6 ? 1 : 0;
}

registerWorldServiceWorker();
resize();
loadRunwayData();
loadNavaids().then((raw) => nav.setData(raw)).catch(() => {});
const urlParams = new URLSearchParams(location.search);
const urlPlane = urlParams.get('plane');
const urlApt = urlParams.get('apt');
const urlStart = urlParams.get('start');
if (urlStart && ['demo', 'aerotow', 'winch', 'air', 'final'].includes(urlStart)) S.startMode = urlStart;
setAircraft(urlPlane && AIRCRAFT[urlPlane] ? urlPlane : DEFAULT_AIRCRAFT);
setAirport(urlApt || 'LSGS').then(async () => {
  mp.connect({
    plane: S.aircraftId,
    apt: S.airport ? S.airport.id : 'LSGS',
    aptName: S.airport ? S.airport.name : 'Sion',
  });
  if (urlParams.get('autoland') === '1') {
    await startFlight();
    setAutoLand(true);
  }
});
requestAnimationFrame(tick);

function advance(seconds, fps = 30) {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) frame(last + 1000 / fps);
  last = performance.now();
}
function bench(n = 20) {
  const gl = renderer.getContext(), px = new Uint8Array(4);
  const sync = () => { renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  sync();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { frame(last + 16.7); sync(); }
  return (performance.now() - t0) / n;
}
window.sim = {
  advance, bench, applyTime, RECORD, toast, aircraft, cockpit, sound, fm, ap, autoLand, setAutoLand, systems, coupler, nav,
  thermals, thermalVis, skyLife, worldEnhancer, worldCacheStats, igc, launch, glide, hw, mp, googleTiles, activateWorldLayer,
  setAircraft, AIRCRAFT, S, air, cam, input, clouds, pipeline, renderer, place, startFlight, setAirport, setWeather,
  joinWingman, hookBehindPeer, toggleSmoke,
};
