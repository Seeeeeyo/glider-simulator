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
import { AIRCRAFT, DEFAULT_AIRCRAFT } from './aircraft/index.js';
import { live, setImagerySource } from './config.js';
import { AIRPORTS, resolveAirport, searchWorldPlaces, layoutRunways, pickRunway, RunwayLights, loadRunwayData } from './airports.js';
import { ThermalField, ThermalVisuals, LaunchSystem, GlideComputer, THERMAL_PRESETS } from './soaring.js';
import { HardwareBridge } from './hardware.js';
import { GooglePhotorealisticTiles, getSavedGoogleKey, saveGoogleKey, isGoogleKeyCleared } from './google-tiles.js';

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
const launch = new LaunchSystem(world);
const glide = new GlideComputer();
const hw = new HardwareBridge();
const nav = new Nav();
let fm = null, ap = null, systems = null, coupler = null;
const sound = new Sound();
const input = new Input(canvas);

const storedUnits = (() => { try { return localStorage.getItem('units') || 'metric'; } catch (e) { return 'metric'; } })();
const storedQuality = (() => { try { return localStorage.getItem('glider.quality') || 'ultra'; } catch (e) { return 'ultra'; } })();

const QUALITY_PRESETS = {
  ultra: {
    label: 'Ultra · RTX 4090',
    targetWidth: 3840, maxWidth: 4096, maxHeight: 2560, maxScale: 3.0,
    cloudScale: 0.72, sharpness: 0.68, shadowSize: 4096, autoDowngrade: false,
    tiles: { errorTarget: 4.0, cacheBytes: Math.round(2.2 * 1024 * 1024 * 1024), dracoWorkers: 8, parseJobs: 12, downloadJobs: 36 },
  },
  high: {
    label: 'High · Retina',
    targetWidth: 2560, maxWidth: 3200, maxHeight: 2000, maxScale: 2.0,
    cloudScale: 0.55, sharpness: 0.45, shadowSize: 2048, autoDowngrade: false,
    tiles: { errorTarget: 8.0, cacheBytes: Math.round(1.1 * 1024 * 1024 * 1024), dracoWorkers: 6, parseJobs: 8, downloadJobs: 28 },
  },
  balanced: {
    label: 'Balanced',
    targetWidth: 1920, maxWidth: 2560, maxHeight: 1600, maxScale: 1.35,
    cloudScale: 0.42, sharpness: 0.25, shadowSize: 2048, autoDowngrade: true,
    tiles: { errorTarget: 16.0, cacheBytes: 420 * 1024 * 1024, dracoWorkers: 4, parseJobs: 5, downloadJobs: 22 },
  },
};

const isSoftwareGl = (() => {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return /SwiftShader|llvmpipe|Software/i.test(String(name || ''));
  } catch (e) { return false; }
})();

const S = {
  mode: 'menu', view: 'orbit', cockpitView: 'cockpit', paused: false, token: 0,
  airport: null, geo: null, terrain: null, scenery: null, lights: null, runways: [], dep: null,
  aircraftId: DEFAULT_AIRCRAFT, def: null,
  weatherMode: 'fair', weather: null, timeMode: 'noon', date: new Date(), startMode: 'aerotow',
  units: storedUnits === 'imperial' ? 'imperial' : 'metric',
  quality: QUALITY_PRESETS[storedQuality] ? storedQuality : 'ultra',
  dumpingBallast: false,
  settled: false, hud: true, orbit: 0.55, chaseHdg: 0,
  flyby: null, lastTouch: 0, fade: 0.75, elapsed: 0, hint: false,
};

const cam = { e: 0, n: 0, u: 0 };
const H = 1 / 240;
let frames = 0, slowFrames = 0;
let acc = 0, last = performance.now(), hudT = 0, hwUiT = 0, slowT = 0, frameAvg = 16;
let pixelRatio = Math.max(window.devicePixelRatio || 1, 2.0);
let activeThermals = [], thermalRefreshT = 0;

// Glider-relevant training faults
const GLIDER_FAULTS = {
  ropeBreak: { name: 'Premature tow rope break' },
  pitotBlock: { name: 'Blocked pitot tube (insect/ice)' },
  staticBlock: { name: 'Blocked static port (ASI & Vario)' },
  trimRunaway: { name: 'Jammed elevator trim' },
  spoilerJam: { name: 'Airbrake asymmetry / gust' },
};

launch.onRelease = (reason) => {
  sound.clunk(1.0);
  if (cockpit) cockpit.triggerTowPull();
  toast(reason, '', 2.8);
};

// ------------------------------------------------------------------ UI & Controls
let toastT = 0;
function toast(msg, sub = '', hold = 2.4) {
  $('toast').innerHTML = msg + (sub ? `<small>${sub}</small>` : '');
  $('toast').classList.add('on');
  toastT = hold;
}

const KEYS = [
  [null, '↑ ↓ ← →', 'Stick (Pitch / Roll)'],
  [['KeyA', 'KeyD'], 'A  D', 'Rudder pedals'],
  [['KeyS', 'KeyW'], 'S  W', 'Airbrakes out / in'],
  [['KeyY'], 'Y / Btn 3', 'Tow release'],
  [null, 'Tab / Btn 2', 'Hold spring-trim'],
  [['KeyI', 'KeyK'], 'I  K', 'Fine trim'],
  [['KeyF', 'KeyV'], 'F  V', 'Camber flaps'],
  [['KeyG'], 'G / Btn 4', 'Landing gear'],
  [['KeyB'], 'B / Btn 5', 'Dump water ballast'],
  [null, '. / Space', 'Wheel brake'],
  [['Minus', 'Equal'], '-  =', 'MacCready − / +'],
  [['KeyA'], 'A', 'Audio variometer'],
  [['KeyC'], '1 2 3 4 / C', 'Cockpit · Canopy · Chase · Fly-By'],
  [['KeyU'], 'U', 'Metric / Imperial'],
  [['KeyM'], 'M', 'Thermal markers'],
  [['KeyQ'], 'Q', 'Set QNH'],
  [['KeyR'], 'R', 'Restart launch'],
  [['KeyP'], 'P', 'Pause'],
  [null, 'Esc', 'Launch menu'],
];

function drawKeys(layout) {
  $('keys').innerHTML = KEYS.map(([codes, label, what]) => {
    const l = codes && layout ? codes.map((c) => (layout.get(c) || c.replace('Key', '')).toUpperCase()).join('  ') : label;
    return `<kbd>${l}</kbd><span>${what}</span>`;
  }).join('');
}
drawKeys(null);
if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then(drawKeys).catch(() => {});

function closePopovers(except = null) {
  for (const id of ['keys', 'faults', 'planeList', 'airportList']) {
    if (id !== except) $(id).hidden = true;
  }
}

$('keysBtn').onclick = () => { const show = $('keys').hidden; closePopovers('keys'); $('keys').hidden = !show; };
$('faultsBtn').onclick = () => { const show = $('faults').hidden; closePopovers('faults'); $('faults').hidden = !show; };
$('hwBtn').onclick = () => { $('hwDrawer').hidden = !$('hwDrawer').hidden; closePopovers(); };
$('menuHwBtn').onclick = () => { $('hwDrawer').hidden = !$('hwDrawer').hidden; closePopovers(); };
$('hwClose').onclick = () => { $('hwDrawer').hidden = true; };

// Populate sailplane fleet & soaring capitals
$('planeGrid').innerHTML = Object.values(AIRCRAFT).map((a) => `<button type="button" data-id="${a.id}">${a.name}<span>${a.role || a.power || ''}</span></button>`).join('');
$('planeBtn').onclick = () => { const show = $('planeList').hidden; closePopovers('planeList'); $('planeList').hidden = !show; };
$('planeGrid').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) { $('planeList').hidden = true; setAircraft(b.dataset.id); }
};

$('airportGrid').innerHTML = AIRPORTS.map((a) => `<button type="button" data-id="${a.id}">${a.name}<span>${a.where}</span></button>`).join('');
$('airportBtn').onclick = () => {
  const show = $('airportList').hidden;
  closePopovers('airportList');
  $('airportList').hidden = !show;
  if (show) setTimeout(() => $('icao').focus(), 20);
};
$('airportGrid').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) { $('airportList').hidden = true; setAirport(b.dataset.id); }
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
      `<button type="button" data-idx="${idx}">${p.name}<span>${p.where}${p.elev ? ` · ${Math.round(p.elev)} m` : ''}</span></button>`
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

// Glider Fault Injection
$('faults').innerHTML = Object.entries(GLIDER_FAULTS).map(([k, f]) => `<button type="button" data-f="${k}">${f.name}</button>`).join('') + '<button type="button" data-f="fix">Clear all faults</button>';
$('faults').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const f = b.dataset.f;
  if (f === 'fix') {
    systems.repair();
    toast('All instrument & airframe faults cleared', '', 1.6);
  } else if (f === 'ropeBreak') {
    if (launch.attached) launch.release(fm, 'Simulated rope break!');
    else toast('Not on tow', 'Launch on Aerotow or Winch to practice rope breaks', 2.2);
  } else if (f === 'pitotBlock') {
    systems.fail('pitot');
    toast('Pitot tube blocked', 'ASI behaves like an altimeter', 2.2);
  } else if (f === 'staticBlock') {
    systems.fail('pitot');
    toast('Static system fault injected', '', 1.8);
  } else if (f === 'trimRunaway') {
    systems.fail('trim');
    toast('Elevator trim jammed', 'Hold stick & use airbrakes for approach', 2.4);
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
    const key = getSavedGoogleKey() || $('googleKeyInput').value.trim();
    if (!key) {
      $('hwDrawer').hidden = false;
      setTimeout(() => $('googleKeyInput').focus(), 30);
      syncImageryButtons(live.source.id);
      toast('Google Maps API Key Needed', 'Paste your free Google Maps key on the right to enable Google Earth 3D', 3.4);
      return;
    }
    saveGoogleKey(key);
    if (googleTiles.setEnabled(true, key)) {
      try { localStorage.setItem('glider.worldMode', 'google3d'); } catch (e) {}
      syncImageryButtons('google3d');
      showCredit();
      toast('Google Earth 3D Photogrammetry', 'Streaming 3D globe · Single 3-hour session locked', 2.8);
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

// Initialize saved Google Earth 3D key & preferred layer (or optional untracked local-secrets.json)
$('googleKeyInput').value = getSavedGoogleKey();
const savedWorldMode = (() => { try { return localStorage.getItem('glider.worldMode'); } catch (e) { return null; } })();
if ((!savedWorldMode || savedWorldMode === 'google3d') && getSavedGoogleKey()) {
  googleTiles.setEnabled(true, getSavedGoogleKey());
  syncImageryButtons('google3d');
  showCredit();
} else {
  if (savedWorldMode && savedWorldMode !== 'google3d') setImagerySource(savedWorldMode);
  syncImageryButtons(live.source.id);
  if (!getSavedGoogleKey() && !isGoogleKeyCleared()) {
    fetch('./local-secrets.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((sec) => {
        const k = sec && typeof sec.googleMapsKey === 'string' ? sec.googleMapsKey.trim() : '';
        if (k && !getSavedGoogleKey() && !isGoogleKeyCleared()) {
          saveGoogleKey(k);
          $('googleKeyInput').value = k;
          if (!savedWorldMode || savedWorldMode === 'google3d') {
            googleTiles.setEnabled(true, k);
            syncImageryButtons('google3d');
            showCredit();
          }
        }
      })
      .catch(() => {});
  }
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
  toast('API key cleared', 'Using keyless Esri Satellite HD + 3D DEM', 2.0);
};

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
$('viewBtn').onclick = () => cycleView();
$('varioBtn').onclick = () => toggleVarioAudio();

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
  $('unitsBtn').textContent = S.units === 'metric' ? 'Units: Metric (km/h · m)' : 'Units: Imperial (kt · ft)';
  $('uIas').textContent = S.units === 'metric' ? 'km/h' : 'kt';
  $('uAlt').textContent = S.units === 'metric' ? 'm' : 'ft';
  $('uVs').textContent = S.units === 'metric' ? 'm/s' : 'kt';
}
setUnits(S.units);
$('unitsBtn').onclick = () => setUnits(S.units === 'metric' ? 'imperial' : 'metric');
$('helperBtn').onclick = () => toggleThermalHelpers();

function toggleVarioAudio() {
  const on = sound.toggleVario();
  $('varioBtn').textContent = `Vario Audio: ${on ? 'On' : 'Off'}`;
  toast(`Audio Variometer ${on ? 'On' : 'Muted'}`, '', 1.4);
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
  } else if (S.mode === 'fly' && fm.out.onGround && fm.out.gs < 2) {
    // Re-hook on the runway if stopped on the ground!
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
  $('airportName').textContent = a.name;
  $('airportId').textContent = a.where || a.id;
  await setWeather(S.weatherMode);
  if (token !== S.token) return true;
  applyTime();
  place();
  return true;
}

// Seamless coordinate-frame recentering on ultra-long cross-country flights (>140 km from origin)
function checkCrossCountryRecenter() {
  if (!S.geo || !fm || launch.attached) return;
  if (Math.hypot(fm.pos[0], fm.pos[1]) < 140000) return;
  const newLat = S.geo.lat(fm.pos[0]);
  const newLon = S.geo.lon(fm.pos[1]);
  S.geo = new Geo(newLat, newLon);
  googleTiles.resetLocationDatum(newLat, newLon);
  fm.pos[0] = 0; fm.pos[1] = 0;
  glide.trail.length = 0;
  S.runways = layoutRunways(S.airport, S.geo);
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

function setAircraft(id) {
  const def = AIRCRAFT[id] || AIRCRAFT[DEFAULT_AIRCRAFT];
  S.aircraftId = def.id; S.def = def;
  if (aircraft) { near.remove(aircraft.group); aircraft.dispose(); }
  aircraft = buildAircraft(def);
  cockpit = buildCockpit(def);
  cockpit.group.position.copy(aircraft.eye).sub(EYE);
  cabin.position.set(0, aircraft.eye.y - 0.14, aircraft.eye.z + 0.08);
  aircraft.group.add(cockpit.group, cabin);
  near.add(aircraft.group);
  fm = new FlightModel(def, air);
  fm.ballast = def.mass.ballastMax ? Math.round(def.mass.ballastMax * 0.5) : 0;
  fm.rig = rigFor(def);
  if (S.weather) fm.kollsman = S.weather.qnh * 100;
  ap = new Autopilot(fm);
  systems = new Systems(fm);
  coupler = new Coupler(nav, ap);
  if (window.sim) Object.assign(window.sim, { fm, ap, systems, coupler, aircraft, cockpit });
  $('planeName').textContent = def.name;
  $('planeRole').textContent = def.power || def.role || '';
  place();
}

function rigFor(def) {
  const t = new FlightModel(def, stillAir), a = new Autopilot(t);
  const v = ((def.polar && def.polar.vBestKmh) ? def.polar.vBestKmh / 3.6 : def.limits.vs1 * 1.9 * KT);
  t.reset({ alt: 1000, speed: v, pitch: 0.02, throttle: 0 });
  a.engage('ias'); a.ias = v;
  for (let i = 0; i < 240 * 14; i++) { a.update(H); t.step(H); }
  return { roll: t.ctl.roll, yaw: t.ctl.yaw };
}

function trimTo(ias, vs) {
  const start = [fm.pos[0], fm.pos[1], fm.pos[2]], hold = new Autopilot(fm), C = S.def.controls;
  fm.env = { ground: stillAir.ground, atmosphere: air.atmosphere, wind: stillAir.wind };
  hold.engage('ias'); hold.ias = ias;
  for (let i = 0; i < 240 * 16; i++) { hold.update(H); fm.step(H); }
  const p = fm.ctl.pitch, travel = p > 0 ? C.elevUp : C.elevDown, want = fm.ctl.trim + p * travel / C.trim;
  fm.ctl.trim = THREE.MathUtils.clamp(want, -1, 1);
  input.bias = (want - fm.ctl.trim) * C.trim / travel;
  fm.ctl.pitch = fm.ctl.roll = fm.ctl.yaw = 0;
  fm.pos[0] = start[0]; fm.pos[1] = start[1]; fm.pos[2] = start[2];
  const wind = air.meanWind(-fm.pos[2]);
  fm.vel[0] += wind.n; fm.vel[1] += wind.e;
  air.out.n = wind.n; air.out.e = wind.e; air.out.d = 0; air.out.gu = air.out.gv = air.out.gw = air.out.gp = air.out.gq = air.out.gr = 0;
  fm.env = air;
}

function place() {
  if (!S.airport || !S.weather || !fm) return;
  launch.clear(fm);
  glide.reset();
  S.dumpingBallast = false;
  if (cockpit && cockpit.gauges.g) cockpit.gauges.g.resetPeaks();

  const w0 = S.weather.wind[0];
  const dep = pickRunway(S.runways, w0.dir, w0.spd);
  S.dep = dep;
  nav.setAirport(S.airport, S.runways, S.geo, dep.id);
  coupler.release();
  const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
  ap.on = false;
  input.bias = 0;
  const def = S.def;
  fm.fuel = 0;
  fm.payload = def.mass.payload;
  fm.ballast = def.mass.ballastMax ? Math.round(def.mass.ballastMax * 0.5) : 0;

  const vBest = ((def.polar && def.polar.vBestKmh) ? def.polar.vBestKmh : 95) / 3.6;
  const vApp = 94 / 3.6;
  air.hold = null;

  if (S.mode === 'menu') {
    // On the launch screen, orbit the glider staged on the runway (or soaring over a peak)
    if (S.startMode === 'aerotow' || S.startMode === 'winch') {
      const back = Math.min(48, dep.length * 0.06);
      air.hold = dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
      fm.reset({ n: dep.n + uy * back, e: dep.e + ux * back, heading: dep.heading });
      if (S.startMode === 'aerotow') {
        launch.setupAerotow(dep, air, fm);
        fm.hookStep = null; // hold stationary until pilot clicks Launch!
      } else {
        launch.setupWinch(dep, air, fm);
        fm.hookStep = null;
      }
    } else {
      const d = 1500, gh = S.terrain.heightAt(dep.e, dep.n);
      const alt = Math.max(dep.elev + 850, gh + 750);
      fm.reset({ n: dep.n - uy * d, e: dep.e - ux * d, alt, heading: dep.heading, speed: vBest, pitch: 0.02, throttle: 0 });
    }
  } else if (S.startMode === 'aerotow') {
    const back = Math.min(48, dep.length * 0.06);
    air.hold = dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
    fm.reset({ n: dep.n + uy * back, e: dep.e + ux * back, heading: dep.heading });
    fm.ctl.trim = 0.08;
    launch.setupAerotow(dep, air, fm);
  } else if (S.startMode === 'winch') {
    const back = Math.min(40, dep.length * 0.05);
    air.hold = dep.elev + (dep.farElev - dep.elev) * (back / dep.length);
    fm.reset({ n: dep.n + uy * back, e: dep.e + ux * back, heading: dep.heading });
    fm.ctl.trim = 0.14;
    launch.setupWinch(dep, air, fm);
  } else if (S.startMode === 'final') {
    const d = 3200, alt = dep.elev + d * Math.tan(3.6 * D2R) + 20;
    fm.reset({ n: dep.n - uy * d, e: dep.e - ux * d, alt, heading: dep.heading, speed: vApp / Math.sqrt(air.atmosphere(alt).rho / 1.225), pitch: -0.02, throttle: 0.35 });
    fm.ctl.spoiler = 0.35;
    trimTo(vApp, -vApp * Math.tan(3.6 * D2R));
    fm.ctl.throttle = 0.35; fm.ctl.spoiler = 0.35;
  } else {
    // Soaring Aloft: 850 m AGL into wind, retracted gear on XC gliders
    const d = 2200;
    const gh = S.terrain.heightAt(dep.e - ux * d, dep.n - uy * d);
    const alt = Math.max(dep.elev + 950, gh + 820);
    fm.reset({ n: dep.n - uy * d, e: dep.e - ux * d, alt, heading: dep.heading, speed: vBest / Math.sqrt(air.atmosphere(alt).rho / 1.225), pitch: 0.02, throttle: 0 });
    if (def.gear && def.gear.retractable) { fm.ctl.gear = 0; fm.gearPos = 0; }
    trimTo(vBest, 0);
    fm.ctl.throttle = 0; fm.ctl.spoiler = 0;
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
  if (S.startMode === 'aerotow') {
    toast(`Aerotow · Runway ${S.dep.id}`, 'Follow the Robin DR400 · Press Y or Tow Release knob at altitude', 4.5);
  } else if (S.startMode === 'winch') {
    toast(`Winch Launch · Runway ${S.dep.id}`, 'Rotate smoothly at 90 km/h into a 45° wire climb', 4.5);
  } else if (S.startMode === 'air') {
    toast('Soaring Aloft', 'Watch the red Yaw String & listen to the Total-Energy Vario', 3.6);
  }
}

function toMenu() {
  S.mode = 'menu'; S.view = 'orbit';
  $('menu').classList.remove('gone');
  document.body.classList.remove('flying');
  $('hud').hidden = true;
  $('flightBar').hidden = true;
  closePopovers();
  sound.setLevel(0);
  place();
}

function stepFlap(dir) {
  const flap = S.def.wing.flap;
  if (!flap || !flap.detents) { toast('Fixed wing camber (no flaps on ASK 21)', '', 1.4); return; }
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
  if (S.def.mass && S.def.mass.ballastMax > 0 && fm.ballast > 0) {
    S.dumpingBallast = !S.dumpingBallast;
    toast(S.dumpingBallast ? 'Dumping Water Ballast' : 'Ballast Valves Closed', `${Math.round(fm.ballast)} kg remaining`, 1.8);
  } else {
    toggleVarioAudio();
  }
}

function handleKeys() {
  for (const ev of input.takeHardwareEvents()) {
    if (S.mode !== 'fly') continue;
    if (ev === 'towRelease') releaseTow();
    if (ev === 'gear') toggleGearOrView();
    if (ev === 'aux') toggleBallastOrAux();
  }

  for (const code of input.take()) {
    if (S.mode !== 'fly') { if (code === 'Enter' && document.activeElement !== $('icao')) startFlight(); continue; }
    switch (code) {
      case 'KeyC': cycleView(); break;
      case 'Digit1': setViewMode('cockpit'); break;
      case 'Digit2': setViewMode('canopy'); break;
      case 'Digit3': setViewMode('chase'); break;
      case 'Digit4': setViewMode('flyby'); break;
      case 'KeyY': releaseTow(); break;
      case 'Space': if (launch.attached && !fm.out.onGround) releaseTow(); break;
      case 'KeyF': stepFlap(1); break;
      case 'KeyV': stepFlap(-1); break;
      case 'KeyG': toggleGearOrView(); break;
      case 'KeyB': toggleBallastOrAux(); break;
      case 'KeyA': toggleVarioAudio(); break;
      case 'KeyM': toggleThermalHelpers(); break;
      case 'KeyU': setUnits(S.units === 'metric' ? 'imperial' : 'metric'); toast(`Units: ${S.units === 'metric' ? 'Metric (km/h · m)' : 'Imperial (kt · ft)'}`, '', 1.4); break;
      case 'Minus': glide.mc = Math.max(0, Math.round((glide.mc - 0.5) * 10) / 10); toast(`MacCready ${glide.mc.toFixed(1)} m/s`, '', 1.4); break;
      case 'Equal': glide.mc = Math.min(5, Math.round((glide.mc + 0.5) * 10) / 10); toast(`MacCready ${glide.mc.toFixed(1)} m/s`, '', 1.4); break;
      case 'KeyQ': fm.kollsman = S.weather.qnh * 100; toast('Altimeter set to QNH', `${Math.round(S.weather.qnh)} hPa`, 1.6); break;
      case 'KeyZ': if (ap.on) { ap.on = false; toast('Wing-leveller off', '', 1.2); } else { ap.engage('ias'); toast('Speed hold engaged', `${Math.round(ap.ias * 3.6)} km/h`, 1.6); } break;
      case 'KeyT': S.elapsed += 3600; toast(new Date(S.date.getTime() + S.elapsed * 1000).toUTCString().slice(17, 22) + ' UTC', '', 1.2); break;
      case 'KeyH': S.hud = !S.hud; $('hud').hidden = !S.hud; break;
      case 'KeyR': place(); toast('Flight restarted', '', 1.4); break;
      case 'KeyP': S.paused = !S.paused; toast(S.paused ? 'Paused' : 'Flying', '', S.paused ? 1e6 : 1); break;
      case 'Escape':
        if (!$('hwDrawer').hidden) { $('hwDrawer').hidden = true; break; }
        toMenu();
        break;
    }
  }
}

// ------------------------------------------------------------------ Camera & Attitude
const acQuat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const lookQ = new THREE.Quaternion();
const headLag = new THREE.Vector3();
const tmp = new THREE.Vector3();

function aircraftAttitude() {
  const o = fm.out;
  euler.set(o.pitch, -o.heading, -o.roll);
  acQuat.setFromEuler(euler);
  aircraft.group.quaternion.copy(acQuat);
}

function updateCamera(dt) {
  const o = fm.out;
  let fov;
  const inCanopy = S.view === 'cockpit' || S.view === 'canopy';
  for (const m of aircraft.exterior) m.visible = S.view !== 'canopy'; // hide nose shell in Canopy-Only so forward view is 100% unobstructed
  aircraft.lining.visible = S.view === 'cockpit';
  if (inCanopy) {
    const gz = (o.gLoad - 1) * -0.012, gx = o.ay * -0.0025;
    headLag.x += (gx - headLag.x) * Math.min(1, dt * 8);
    headLag.y += (gz - headLag.y) * Math.min(1, dt * 8);
    const buzz = o.stallWarn * 0.0018;
    tmp.copy(aircraft.eye).add(headLag).add(new THREE.Vector3((Math.random() - 0.5) * buzz, (Math.random() - 0.5) * buzz, 0));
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
      az = S.chaseHdg + Math.PI - input.look.yaw;
      el = 0.20 - input.look.pitch * 0.8;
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
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  for (const c of [nearCam, worldCam]) { c.fov = fov; c.aspect = aspect; }
  const agl = S.terrain ? cam.u - S.terrain.heightAt(cam.e, cam.n) : 100;
  worldCam.near = THREE.MathUtils.clamp(agl * 0.25, 0.7, 250);
  worldCam.quaternion.copy(nearCam.quaternion);
  worldCam.position.set(0, 0, 0);
  nearCam.updateProjectionMatrix(); worldCam.updateProjectionMatrix();
  nearCam.updateMatrixWorld(); worldCam.updateMatrixWorld();
}

function computeQualityScale(q, w, h) {
  const dpr = window.devicePixelRatio || 1;
  if (isSoftwareGl) return Math.min(dpr, 1.25);
  const want = Math.max(dpr, q.targetWidth / Math.max(w, 1280));
  const cap = Math.min(q.maxWidth / Math.max(w, 1), q.maxHeight / Math.max(h, 1), q.maxScale);
  return Math.max(1.0, Math.min(want, cap));
}

function applyGraphicsQuality(id, announce = false) {
  const key = QUALITY_PRESETS[id] ? id : 'ultra';
  S.quality = key;
  try { localStorage.setItem('glider.quality', key); } catch (e) {}
  const q = QUALITY_PRESETS[key];
  if ($('qualitySel')) $('qualitySel').value = key;

  pipeline.setQuality({ cloudScale: isSoftwareGl ? 0.45 : q.cloudScale, sharpness: q.sharpness });
  googleTiles.setQualityProfile(isSoftwareGl ? { ...q.tiles, errorTarget: Math.max(8.0, q.tiles.errorTarget) } : q.tiles);

  const wantShadow = isSoftwareGl ? 2048 : q.shadowSize;
  if (sunLight.shadow.mapSize.x !== wantShadow) {
    sunLight.shadow.mapSize.set(wantShadow, wantShadow);
    if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
  }
  resize();
  if (announce) {
    const draw = renderer.getDrawingBufferSize(new THREE.Vector2());
    toast(q.label, `${draw.x}×${draw.y} internal · ${pipeline.msaaSamples}x MSAA · 3D LOD ${q.tiles.errorTarget}px`, 2.6);
  }
}

function resize() {
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  const q = QUALITY_PRESETS[S.quality] || QUALITY_PRESETS.ultra;
  pixelRatio = computeQualityScale(q, w, h);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  const v = renderer.getDrawingBufferSize(new THREE.Vector2());
  pipeline.setSize(v.x, v.y);
  googleTiles.onResize();
  if ($('gpuInfoText')) {
    $('gpuInfoText').textContent = `${v.x}×${v.y} · ${pipeline.msaaSamples}x MSAA · LOD ${q.tiles.errorTarget}px`;
  }
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ HUD & Live Hardware Diagnostics
function updateHud(dt) {
  $('towBtn').hidden = !launch.attached;
  hudT -= dt; if (hudT > 0) return; hudT = 0.09;
  const o = fm.out, c = fm.ctl, ind = systems.ind;
  const metric = S.units !== 'imperial';
  $('hIas').textContent = Math.round(ind.ias * (metric ? 3.6 : 1 / KT));
  $('hAlt').textContent = Math.round(ind.altInd * (metric ? 1 : 1 / FT));
  const teDisp = glide.te * (metric ? 1 : 1 / KT);
  const hTe = $('hTe');
  hTe.textContent = (teDisp >= 0 ? '+' : '') + teDisp.toFixed(1);
  hTe.className = glide.te > 0.25 ? 'climb' : glide.te < -1.4 ? 'sink' : '';
  $('hLd').textContent = Math.round(glide.ldInst);
  $('hHdg').textContent = String(Math.round((ind.compass ?? o.heading) / D2R + 360) % 360).padStart(3, '0');

  const bits = [];
  if (launch.attached) bits.push(`<i>${launch.status}</i>`);
  const aglVal = Math.round(Math.max(0, o.agl) * (metric ? 1 : 1 / FT));
  bits.push(`AGL ${aglVal}${metric ? 'm' : 'ft'}`);
  if (Math.abs(air.totalLift) > 0.25 && !o.onGround) {
    const kind = Math.abs(air.thermalLift) >= Math.abs(air.ridgeLift) ? 'Thermal' : 'Ridge';
    bits.push(air.totalLift > 0 ? `<em>${kind} +${air.totalLift.toFixed(1)} m/s</em>` : `Sink ${air.totalLift.toFixed(1)} m/s`);
  }
  if (c.spoiler > 0.02) bits.push(`<i>Airbrake ${Math.round(c.spoiler * 100)}%</i>`);
  if (c.brakeL > 0.05) bits.push(`<i>Wheel Brake ${Math.round(c.brakeL * 100)}%</i>`);
  bits.push(`Trim ${c.trim >= 0 ? '+' : ''}${Math.round(c.trim * 100)}%${input.trimHeld ? ' [SET]' : ''}`);
  bits.push(`MC ${glide.mc.toFixed(1)}`);
  if (S.def.gear && S.def.gear.retractable) bits.push(fm.gearPos > 0.5 ? 'Gear Dn' : 'Gear Up');
  if (fm.ballast > 1) bits.push(`Ballast ${Math.round(fm.ballast)}kg${S.dumpingBallast ? ' [DUMP]' : ''}`);
  if (o.stallWarn > 0.3) bits.push('<i>Stall Buffet</i>');
  $('hState').innerHTML = bits.join(' · ');
}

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
  const abVal = st.airbrake !== null ? st.airbrake : (fm ? fm.ctl.spoiler : 0);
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
    gBadge.textContent = live3d ? `Streaming 3D · Session #${googleTiles.rootSessionsUsed}` : 'Connecting 3D…';
    gBadge.className = live3d ? 'status-pill ok' : 'status-pill';
    $('googleQuotaInfo').textContent = `${googleTiles.rootSessionsUsed} of 1,000 monthly free root sessions used in this tab — reused across all flights & airports.`;
  } else if (googleTiles.status === 'error') {
    gBadge.textContent = 'Key / API Error';
    gBadge.className = 'status-pill';
    $('googleQuotaInfo').textContent = googleTiles.errorMsg;
  } else {
    gBadge.textContent = googleTiles.rootSessionsUsed > 0 ? `Paused (Session #${googleTiles.rootSessionsUsed} cached)` : 'Keyless Satellite HD';
    gBadge.className = 'status-pill';
  }
}

// ------------------------------------------------------------------ Main Simulation Loop
const RECORD = new URLSearchParams(location.search).has('record');
if (RECORD) document.body.classList.add('record');
function tick(now) { requestAnimationFrame(tick); if (!RECORD) frame(now); }

function frame(now) {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  frameAvg += (dt * 1000 - frameAvg) * 0.05;
  handleKeys();
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('on'); }
  if (!S.terrain || !S.weather || !fm) { renderer.setRenderTarget(null); renderer.clear(); return; }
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
    input.apply(dt, fm, ap.on);
    nav.update(fm);
    coupler.update();

    const wasCrashed = fm.crashed;
    acc += dt;
    while (acc >= H) { ap.update(H); fm.step(H); acc -= H; }
    if (!Number.isFinite(fm.pos[0] + fm.pos[1] + fm.pos[2] + fm.w[0])) { place(); toast('Reset', '', 1.5); }

    systems.update(dt, {
      oat: o.oat, lwc: clouds.liquidAt(fm.pos[1], fm.pos[0], o.alt), precip: o.alt < S.weather.clouds.low.top ? S.weather.precip : 0,
      humidity: THREE.MathUtils.clamp(1 - (S.weather.tempC - S.weather.dewC) / 18, 0.2, 1), lat: S.airport.lat, variation: nav.out.variation || 0,
    });
    glide.update(dt, fm, systems.ind);
    checkCrossCountryRecenter();

    if (fm.crashed && !wasCrashed) {
      ap.on = false;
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
        toast(vsMs < 0.6 ? 'Feather Touchdown' : vsMs < 1.5 ? 'Touchdown' : 'Firm Landing', desc, 2.4);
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
    activeThermals = thermals.nearby(fm.pos[0], fm.pos[1], air, S.elapsed, 11000, o.alt);
  }

  // Sun, sky, haze & thermal cumulus puffs
  const date = new Date(S.date.getTime() + S.elapsed * 1000);
  const sun = sunPosition(date, S.airport.lat, S.airport.lon);
  const low = S.weather.clouds.low;
  const under = cam.u < low.base ? 1 : 0;
  const overcast = under * THREE.MathUtils.smoothstep(low.cover, 0.6, 1.0);
  const atm = updateAtmosphere({ sun, visibility: S.weather.vis, camAlt: Math.max(cam.u, 0), overcast });
  const shade = 1 - 0.78 * Math.pow(low.cover, 1.5) * under;
  sunLight.color.copy(atm.sunLight); sunLight.intensity = Math.PI * shade * 1.05;
  sunLight.position.copy(atm.lightDir).multiplyScalar(30);
  hemi.color.copy(atm.ambient); hemi.intensity = Math.PI * 1.25;
  hemi.groundColor.copy(atm.ambient).multiplyScalar(0.45).add(bounce.copy(atm.sunLight).multiplyScalar(0.07 * Math.max(0, atm.lightDir.y) * shade));
  const lum = (col) => 0.3 * col.r + 0.55 * col.g + 0.15 * col.b;
  const illum = lum(atm.sunLight) * Math.max(atm.lightDir.y, 0) * shade + lum(atm.ambient);
  const targetExp = THREE.MathUtils.clamp(0.95 * Math.pow(1.05 / Math.max(illum, 1e-4), 0.72), 0.7, 13);
  S.exposure = S.exposure ? S.exposure + (targetExp - S.exposure) * Math.min(1, dt * 1.5) : targetExp;
  const exposure = S.exposure;
  cabin.color.copy(atm.ambient).lerp(atm.sunLight, 0.35); cabin.intensity = 1.6 + 2.2 * illum;

  const wc = air.meanWind((low.base + low.top) / 2);
  clouds.update(S.paused ? 0 : dt, wc.e, wc.n, worldCam, cam.e, cam.n);
  thermalVis.update(cam, activeThermals, S.elapsed, shade, atm.night);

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

  // Aircraft, 3D sailplane cockpit & final-glide computer
  aircraft.update(o, c, flying ? dt : 0, now / 1000, atm.night, illum, fm.gearPos);
  cockpit.group.visible = inside || S.view === 'orbit';
  cockpit.setCanopyOnly(S.view === 'canopy');
  aircraft.glass.material.opacity = inside ? 0.05 : 0.28;

  const dep = S.dep;
  const de = dep.runway.e0 * 0.5 + dep.runway.e1 * 0.5 - fm.pos[1];
  const dn = dep.runway.n0 * 0.5 + dep.runway.n1 * 0.5 - fm.pos[0];
  const homeDistM = Math.hypot(de, dn);
  const polarLd = (S.def.polar && S.def.polar.ldMax) || 34;
  const reqGlideM = homeDistM / Math.max(12, polarLd * 0.85);
  const arrivalM = o.alt - (S.airport.elev + reqGlideM);
  const windNow = air.meanWind(o.alt);
  const cfgLabel = c.spoiler > 0.05 ? `BRK ${Math.round(c.spoiler * 100)}` : (S.def.wing.flap ? `FLP ${Math.round(o.flapPos * 14)}°` : 'CLEAN');

  cockpit.update(dt, fm, {
    heading: o.heading, e: fm.pos[1], n: fm.pos[0], runways: S.runways,
    ident: S.airport.id, brg: (Math.atan2(de, dn) / D2R + 360) % 360,
    dist: homeDistM / 1852, distKm: homeDistM / 1000, arrivalM,
    gs: o.gs / KT, gsMs: o.gs,
    te: glide.te, netto: glide.netto, varioAvg: glide.avg, stf: glide.stf, mc: glide.mc, ld: glide.ldInst,
    trail: glide.trail, thermals: activeThermals,
    windSpd: windNow.spd, windFrom: windNow.dir,
    cfgLabel, units: S.units, turb: Math.min(1, air.sigma / 2.5),
    trimHeld: input.trimHeld, towPull: false,
    ind: systems.ind,
  }, atm.night, exposure);

  S.lights.update(cam, 0.5 + 5 * atm.night + (S.weather.vis < 8000 ? 1.5 : 0), renderer.getDrawingBufferSize(new THREE.Vector2()).y / Math.tan(worldCam.fov * D2R / 2) * 0.6);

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
      doppler = THREE.MathUtils.clamp(343 / (343 + vr), 0.7, 1.4);
      distance = THREE.MathUtils.clamp(45 / d, 0.04, 1);
    } else S.lastDist = null;
    sound.setLevel(S.paused ? 0 : 0.9);
    // Faint towplane engine hum audible ahead on aerotow
    const tugAudible = launch.attached && launch.mode === 'aerotow' ? 0.24 : 0;
    sound.update({
      rpm: tugAudible ? launch.tug.rpm : 0,
      load: tugAudible ? 0.6 : 0,
      firing: tugAudible ? 1 : 0,
      speed: o.tas,
      interior: inside ? 1 : 0,
      roll: o.onGround ? o.wheelSpeed : 0,
      stall: inside ? o.stallWarn : 0,
      flap: o.flapMoving ? 1 : 0,
      rain: wet * (inside ? 1 : 0.4),
      starter: 0,
      doppler,
      distance: tugAudible && inside ? 0.35 : distance,
      turb: Math.min(1, air.sigma / 3),
      scrape: Math.min(1, o.scrape / 10),
      spoiler: c.spoiler || 0,
      te: glide.te,
    });
  }

  // Broadcast 30 Hz telemetry to iPad Bezel Panel + 20 Hz Force-Feel to Pico Servo
  hw.tick(now, { fm, systems, glide, launch, activeFlight: flying, units: S.units });
  updateHardwareDrawer(dt);

  S.fade += ((S.settled || now - S.placedAt > 2500 ? 1 : 0.72) - S.fade) * Math.min(1, dt * 3.0);
  pipeline.render(world, worldCam, near, nearCam, exposure, S.fade, fm.crashed ? 0.7 : 0);
  if (S.mode === 'fly') updateHud(dt);

  const pend = googleTiles.enabled ? googleTiles.pendingCount : S.terrain.pending;
  $('load').style.width = pend > 6 ? `${Math.max(8, 100 - pend * 2)}%` : '100%';
  $('load').style.opacity = pend > 6 ? 1 : 0;
  slowT += dt; frames++;
  if (dt > 0.028 && dt < 0.09) slowFrames++;
  if (slowT > 4) {
    const q = QUALITY_PRESETS[S.quality] || QUALITY_PRESETS.ultra;
    if (q.autoDowngrade && !RECORD && frames > 40 && slowFrames > frames * 0.8 && pixelRatio > 0.85) {
      pixelRatio = Math.max(0.85, pixelRatio - 0.2);
      renderer.setPixelRatio(pixelRatio);
      const v = renderer.getDrawingBufferSize(new THREE.Vector2());
      pipeline.setSize(v.x, v.y);
      googleTiles.onResize();
    }
    slowT = 0; frames = 0; slowFrames = 0;
  }
}

resize();
loadRunwayData();
loadNavaids().then((raw) => nav.setData(raw)).catch(() => {});
setAircraft(DEFAULT_AIRCRAFT);
setAirport('LSGS');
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
  advance, bench, applyTime, RECORD, toast, aircraft, cockpit, sound, fm, ap, systems, coupler, nav,
  thermals, thermalVis, launch, glide, hw, googleTiles, activateWorldLayer,
  setAircraft, AIRCRAFT, S, air, cam, input, clouds, pipeline, renderer, place, startFlight, setAirport, setWeather,
};
