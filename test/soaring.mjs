// Headless verification of Soaring Physics, Thermals, Aerotow, Winch Launch & Glide Computer.
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { FlightModel, Autopilot, stillAir } from '../js/fdm.js';
import { Input } from '../js/input.js';
import { XcTask } from '../js/xc-task.js';
import ask21 from '../js/aircraft/ask21.js';
import ventus2 from '../js/aircraft/ventus2.js';
import { ThermalField, LaunchSystem, GlideComputer, speedToFlyRatio } from '../js/soaring.js';
import { Air, presetWeather } from '../js/weather.js';
import { Clouds } from '../js/clouds.js';
import { Geo } from '../js/geo.js';
import { GooglePhotorealisticTiles, egm96Offset } from '../js/google-tiles.js';

const DT = 1 / 240;
let passed = 0;
function ok(name, cond, detail = '') {
  if (!cond) throw new Error(`FAIL: ${name} ${detail}`);
  passed++;
  console.log(`  PASS  ${name}${detail ? ' · ' + detail : ''}`);
}

// 1. Convective Thermal Field: buoyant core, compensating sink ring, and wing-lift roll shear
{
  const air = new Air();
  air.set(presetWeather('fair', 480), 480);
  const tf = new ThermalField();
  tf.mode = 'classic';
  air.thermals = tf;

  const list = tf.nearby(0, 0, air, 120, 6000, 1100);
  ok('ThermalField spawns active plumes', list.length >= 4, `${list.length} plumes within 6 km`);
  const th = list[0];
  const coreUp = tf.sample(th.coreN, th.coreE, 1100, 480, air, 120);
  ok('Thermal core produces strong updraft', coreUp > 1.2, `w_core = +${coreUp.toFixed(2)} m/s`);

  const sinkRing = tf.sample(th.coreN + th.radius * 1.45, th.coreE, 1100, 480, air, 120);
  ok('Thermal outer ring produces compensating sink', sinkRing < 0, `w_ring = ${sinkRing.toFixed(2)} m/s`);

  const shear = tf.rollShear(th.coreN, th.coreE - th.radius * 0.65, 1100, 480, air, 120, 0, 1, 17);
  ok('Spanwise thermal gradient banks wing away from core', shear > 0.02, `gp = ${shear.toFixed(3)} rad/s`);
}

// 1b. Thermals stay where the map and the clouds show them, whatever the terrain below
{
  const air = new Air();
  air.set(presetWeather('fair', 480), 480);
  const tf = new ThermalField();
  const clouds = new Clouds();
  clouds.setWeather(air.w);
  let marked = 0, strong = 0;
  for (const t of [120, 1800, 3600]) {
    const list = tf.nearby(0, 0, air, t, 9000, 1300);
    const th = list.find((p) => p.wCore > 2);
    const lift = [480, 800, 1100].map((gh) => tf.sample(th.coreN, th.coreE, 1300, gh, air, t));
    ok(`Mapped core holds lift over valley and ridge alike (t = ${t} s)`, lift.every((w) => w > 1), lift.map((w) => w.toFixed(1)).join(' / '));
    clouds.setThermals(tf.nearby(0, 0, air, t, 18000, 1300), 0, 0);
    const { base, top } = air.w.clouds.low;
    for (const p of list) if (p.wCore > 2) { strong++; if (clouds.liquidAt(p.topE, p.topN, base + (top - base) * 0.2) > 0.5) marked++; }
  }
  ok('Every strong thermal wears a cumulus', strong > 10 && marked === strong, `${marked}/${strong}`);

  clouds.setWeather(presetWeather('clear', 480));
  const th = tf.nearby(0, 0, air, 120, 9000)[0];
  const field = () => clouds.liquidAt(th.topE, th.topN, air.w.clouds.low.base + 200);
  clouds.setThermals([], 0, 0); const before = field();
  clouds.setThermals([th], 0, 0);
  ok('Blue thermals leave the sky blue', field() === before);
}

// 1c. Mountain wave: standing bars of lift and sink behind a ridge, none on flat ground or in light wind
{
  const air = new Air();
  air.set(presetWeather('wave', 480), 480);
  const m = air.meanWind(2980), un = m.n / m.spd, ue = m.e / m.spd;
  const along = (d, alt = 3000) => air.leeWave(un * d, ue * d, alt, 480);
  air.terrain = { heightAt: () => 1900 };
  ok('A plateau makes no wave', Math.abs(along(0)) < 1e-9);
  air.terrain = { heightAt: (e, n) => 480 + 1800 * Math.exp(-(((e * ue + n * un) / 1500) ** 2)) };
  const w = [];
  for (let d = 1000; d < 14000; d += 50) w.push(along(d));
  ok('Lee wave has usable lift and matching sink', Math.max(...w) > 2 && Math.min(...w) < -2, `${Math.max(...w).toFixed(1)} / ${Math.min(...w).toFixed(1)} m/s`);
  const step = Math.max(...w.slice(1).map((v, i) => Math.abs(v - w[i])));
  ok('Wave varies smoothly along track', step < 0.35, `max ${step.toFixed(2)} m/s per 50 m`);
  const crest = 1000 + 50 * w.indexOf(Math.max(...w));
  ok('Wave bar stays put as the glider climbs', along(crest, 2500) > 2 && along(crest, 5000) > 2);
  air.set(presetWeather('clear', 480), 480);
  ok('Light wind makes no wave', along(crest) === 0);
}

// 2. Winch Launch: accelerates ASK 21 off runway, climbs >260 m AGL, and auto-releases cleanly
{
  const scene = new THREE.Scene();
  const launch = new LaunchSystem(scene);
  const air = new Air();
  air.set(presetWeather('clear', 0), 0);
  air.ground = () => 0;

  const fm = new FlightModel(ask21, air);
  fm.payload = ask21.mass.payload;
  fm.reset({ n: 0, e: 0, heading: 0 });
  fm.ctl.trim = 0.14;
  const dep = { heading: 0, elev: 0, farElev: 0, length: 1200, n: 0, e: 0, id: '36' };
  launch.setupWinch(dep, air, fm);

  let maxAlt = 0;
  for (let i = 0; i < 240 * 42; i++) {
    const t = i * DT;
    // Pilot smoothly eases back on the stick once airborne above 24 m/s to hold ~38 deg wire climb
    if (!fm.out.onGround && launch.attached) {
      const targetPitch = 0.52 * Math.min(1, (t - 4) / 4);
      fm.ctl.pitch = Math.max(-0.5, Math.min(0.65, (targetPitch - fm.out.pitch) * 1.6 - fm.w[1] * 0.4));
    } else {
      fm.ctl.pitch = 0.08;
    }
    fm.ctl.roll = -fm.out.roll * 1.5 - fm.w[0] * 0.4;
    fm.ctl.yaw = -fm.out.heading * 1.2 - fm.w[2] * 0.3;
    fm.step(DT);
    if (fm.out.alt > maxAlt) maxAlt = fm.out.alt;
    if (!launch.attached && t > 10) break;
  }
  ok('Winch launch lifts off without crash', !fm.crashed, fm.crashed || 'clean');
  ok('Winch launch climbs above 260 m AGL', maxAlt > 260, `peak = ${Math.round(maxAlt)} m`);
  ok('Winch automatic back-release triggers at top of wire', !launch.attached, launch.releasedReason);
}

// 3. Aerotow Launch: AI Robin DR400 pulls ASK 21 off runway into stable climb & releases on command
{
  const scene = new THREE.Scene();
  const launch = new LaunchSystem(scene);
  const air = new Air();
  air.set(presetWeather('clear', 0), 0);
  air.ground = () => 0;

  const fm = new FlightModel(ask21, air);
  fm.payload = ask21.mass.payload;
  fm.reset({ n: 0, e: 0, heading: 0 });
  const dep = { heading: 0, elev: 0, farElev: 0, length: 1500, n: 0, e: 0, id: '36' };
  launch.setupAerotow(dep, air, fm);
  const cam = { e: 0, n: 0, u: 0 };

  for (let frame = 0; frame < 30 * 28; frame++) {
    const fdt = 1 / 30;
    launch.update(fdt, air, fm, cam);
    for (let s = 0; s < 8; s++) {
      // Pilot tracks towplane height
      const wantAlt = launch.tug.alt + 1.5;
      const altErr = wantAlt - fm.out.alt;
      const wantPitch = Math.max(-0.12, Math.min(0.22, altErr * 0.025));
      fm.ctl.pitch = fm.out.onGround && fm.out.ias < 20 ? 0.04 : Math.max(-0.5, Math.min(0.5, (wantPitch - fm.out.pitch) * 2.2 - fm.w[1] * 0.6));
      fm.ctl.roll = Math.max(-0.5, Math.min(0.5, -fm.out.roll * 2.0 - fm.w[0] * 0.5));
      fm.ctl.yaw = Math.max(-0.5, Math.min(0.5, -fm.out.heading * 1.5 - fm.w[2] * 0.4));
      fm.step(DT);
    }
  }
  ok('Aerotow holds weak link intact during takeoff & climb', launch.attached && !fm.crashed, `alt = ${Math.round(fm.out.alt)} m`);
  ok('Aerotow climbs ASK 21 cleanly into the air', fm.out.alt > 35 && fm.out.ias > 24, `alt = ${fm.out.alt.toFixed(1)} m, IAS = ${(fm.out.ias * 3.6).toFixed(0)} km/h`);
  const rel = launch.release(fm, 'Pilot pulled GP11 Tow Release');
  ok('Manual Tow Release disconnects rope cleanly', rel && !launch.attached && fm.hookStep === null);
}

// 4. GlideComputer Total-Energy Compensation & Ventus-2cx Ballast Mass
{
  const fm = new FlightModel(ventus2, stillAir);
  fm.payload = ventus2.mass.payload;
  fm.ballast = 150;
  ok('Ventus-2cx includes water ballast in flight mass', fm.mass === ventus2.mass.empty + ventus2.mass.payload + 150, `mass = ${fm.mass} kg`);

  fm.reset({ alt: 1200, speed: 32, pitch: 0.02, throttle: 0 });
  const gc = new GlideComputer();
  for (let i = 0; i < 60; i++) {
    for (let s = 0; s < 4; s++) fm.step(DT);
    gc.update(4 * DT, fm, null);
  }
  ok('GlideComputer computes realistic polar sink & Netto ~ 0 in still air', Math.abs(gc.netto) < 0.55, `TE = ${gc.te.toFixed(2)} m/s, Netto = ${gc.netto.toFixed(2)} m/s`);
}

// Firmware sends both a progressive axis and a digital brake-zone indication.
{
  const pad = { id: 'Pico', connected: true, axes: [0, 0, 0, 1, -1], buttons: [{ value: 0 }] };
  const listen = { addEventListener() {} };
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = listen;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [pad] } });
  try {
    const input = new Input(listen);
    for (let percent = 0; percent <= 100; percent++) {
      const squeeze = percent / 100;
      pad.axes[4] = squeeze * 2 - 1;
      pad.buttons[0].value = Number(squeeze > 0.30);
      const brake = input.pollGamepad().wheelBrake;
      assert.ok(Math.abs(brake - squeeze) < (percent <= 3 ? 0.031 : 1e-8));
    }
    ok('Pico brake tracks its analog axis throughout the digital brake zone', true);
    pad.axes.pop();
    ok('Button-only controller still brakes', input.pollGamepad().wheelBrake === 1);
  } finally {
    delete globalThis.window;
    if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator);
    else delete globalThis.navigator;
  }
}

{
  const fm = new FlightModel(ventus2, stillAir);
  fm.reset({ alt: 1500, speed: 32 }); fm.step(DT);
  const gc = new GlideComputer();
  const arrival = (e, n) => gc.arrivalHeight(fm, 20000, 0, 480, { e, n });
  ok('Eastbound final glide gains margin with a tailwind and loses it with a headwind',
    arrival(8, 0) > arrival(0, 0) && arrival(0, 0) > arrival(-8, 0));
  ok('Crosswind costs glide range and an impossible track has no arrival estimate',
    arrival(0, 8) < arrival(0, 0) && arrival(0, 90) === null && arrival(-90, 0) === null);
  ok('Over the destination the margin equals height above the field',
    gc.arrivalHeight(fm, 0, 0, 480, { e: 90, n: 0 }) === fm.out.alt - 480);

  const lightMass = fm.mass;
  const still = arrival(0, 0);
  fm.ballast = 120;
  ok('Arrival prediction uses the loaded mass at the selected glide speed',
    fm.mass > lightMass && arrival(0, 0) < still);
  const loadedArrival = arrival(0, 0);
  gc.stf *= 1.25;
  ok('Changing selected speed changes the predicted arrival', arrival(0, 0) !== loadedArrival);

  ok('Speed-to-fly is best glide in still air at MC 0, faster in sink, slower in lift',
    Math.abs(speedToFlyRatio(0) - 1) < 1e-9 && speedToFlyRatio(2) > 1.3 && speedToFlyRatio(-0.5) < 0.95 && speedToFlyRatio(-20) === 0.82);
  // brute force the same optimum from the polar itself
  {
    const p = ventus2.polar, vBest = p.vBestKmh / 3.6, ref = p.refMass || ventus2.mass.max * 0.88, demand = 2;
    let best = 0, cost = Infinity;
    for (let v = 20; v < 70; v += 0.01) {
      const c = (gc.polarSink(ventus2, v, ref) + demand) / v;
      if (c < cost) { cost = c; best = v; }
    }
    const got = vBest * speedToFlyRatio(demand / (vBest / p.ldMax));
    ok('Speed-to-fly matches the polar optimum', Math.abs(got - best) < 0.1, `${(got * 3.6).toFixed(0)} km/h at MC 2`);
  }

  const oldGeo = new Geo(46, 7);
  const nextGeo = new Geo(oldGeo.lat(0), oldGeo.lon(140001));
  const task = new XcTask(new THREE.Scene());
  task.generate({ e: 140001, n: 0, heading: 0.6 });
  const target = { ...task.waypoints[0] };
  fm.pos[0] = 0; fm.pos[1] = 139999;
  gc.update(1.2, fm);
  fm.pos[1] += 2;
  gc.update(DT, fm);
  gc.reproject(oldGeo, nextGeo);
  task.reproject(oldGeo, nextGeo);
  fm.pos[1] = 0; gc.update(DT, fm);
  ok('Recentering preserves flown distance and the map trail',
    Math.abs(gc.distKm - 0.002) < 1e-8 && Math.abs(gc.trail[0].e + 2) < 1e-6);
  const wp = task.waypoints[0];
  ok('Active turnpoint retains its range and bearing after a 140 km origin change',
    Math.abs(wp.e - (target.e - 140001)) < 1e-6 && Math.abs(wp.n - target.n) < 1e-6);
}

// 5. Google Photorealistic 3D Tiles: 64-bit WGS84 ECEF -> Local ENU geodesy & single-session quota lock
{
  const world = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(62, 16 / 9, 1, 800000);
  const mockRenderer = {
    capabilities: { getMaxAnisotropy: () => 8 },
    getDrawingBufferSize: (v) => v.set(1440, 900),
    getSize: (v) => v.set(1440, 900),
  };
  const gt = new GooglePhotorealisticTiles(world, cam, mockRenderer);
  const geo = new Geo(46.2196, 7.3267); // Sion, Swiss Alps
  gt.resetLocationDatum(46.2196, 7.3267);

  // Activate with a key, pause, teleport to Queenstown NZ, and re-enable with the same key:
  // must only initialize TilesRenderer ONCE (1 root session)!
  gt.setEnabled(true, 'AIzaSyMockQuotaLockTestKey');
  gt.setEnabled(false);
  gt.resetLocationDatum(-45.0211, 168.7392);
  gt.setEnabled(true, 'AIzaSyMockQuotaLockTestKey');
  ok('Google 3D Tiles single-session lock reuses 1 root session across toggles & teleports', gt.rootSessionsUsed === 1, `sessions = ${gt.rootSessionsUsed}`);

  // Verify EGM96 geoid lookup across continents (Alps positive, Nevada negative)
  const sionGeoid = egm96Offset(46.2196, 7.3267);
  const mindenGeoid = egm96Offset(39.0005, -119.7511);
  ok('EGM96 geoid grid resolves Sion (+48 m) and Minden (-23 m)', sionGeoid > 45 && sionGeoid < 53 && mindenGeoid < -20 && mindenGeoid > -27, `Sion=${sionGeoid.toFixed(1)}m, Minden=${mindenGeoid.toFixed(1)}m`);

  // Verify 64-bit ECEF -> Camera-local ENU matrix accuracy & right-handedness (det = +1)
  gt.resetLocationDatum(46.2196, 7.3267);
  gt.localDatumBias = 2.17;
  // Stub tiles.update so headless Node doesn't fire network calls during matrix check
  gt.tiles.update = () => {};
  gt.update(0.016, geo, { e: 0, n: 0, u: 1000 }, () => 482);

  const m = gt.tiles.group.matrix;
  const det = m.determinant();
  ok('ECEF -> Local ENU transform is right-handed orthonormal (det = +1)', Math.abs(det - 1) < 1e-6, `det = ${det.toFixed(6)}`);

  // Camera's own WGS84 ECEF point must map to (0, 0, 0) in world space
  const DEG2RAD = Math.PI / 180, A = 6378137.0, E2 = 0.0066943799901413165;
  const lat = 46.2196 * DEG2RAD, lon = 7.3267 * DEG2RAD, hEll = 1000.0 + gt.geoidOffset;
  const N = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  const camEcef = new THREE.Vector3(
    (N + hEll) * Math.cos(lat) * Math.cos(lon),
    (N + hEll) * Math.cos(lat) * Math.sin(lon),
    (N * (1 - E2) + hEll) * Math.sin(lat)
  );
  const camLocal = camEcef.clone().applyMatrix4(m);
  ok('Camera ECEF origin maps to (0,0,0) with sub-millimetre precision', camLocal.length() < 1e-4, `err = ${camLocal.length().toExponential(2)} m`);

  // Point 100 m East, 50 m Up, 200 m North of camera must map to (+100, +50, -200)
  const east = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0);
  const up = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
  const north = new THREE.Vector3(-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat));
  const targetEcef = camEcef.clone().addScaledVector(east, 100).addScaledVector(up, 50).addScaledVector(north, 200);
  const targetLocal = targetEcef.applyMatrix4(m);
  const posErr = targetLocal.distanceTo(new THREE.Vector3(100, 50, -200));
  ok('ECEF +100E/+50U/+200N maps to Three.js (+100, +50, -200)', posErr < 1e-3, `err = ${posErr.toExponential(2)} m`);

  // Verify leaf-tile datum calibration ignores coarse tiles (err=500m) and converges in 1 step on leaf tiles (err=2m)
  gt.resetLocationDatum(46.2196, 7.3267);
  gt.tiles.raycast = (_rc, out) => {
    out.push({ point: new THREE.Vector3(0, 120, 0), object: { userData: { tile: { geometricError: 500 } } } });
  };
  gt._calibrateDatum({ e: 0, n: 0, u: 486 }, sionGeoid, () => 482, { e: 0, n: 0, agl: 1, onGround: true });
  ok('Datum calibration ignores coarse parent tiles (geometricError > 10 m)', gt.localDatumBias === 0 && !gt._datumCalibrated);

  gt.tiles.raycast = (_rc, out) => {
    out.push({ point: new THREE.Vector3(0, -1.6, 0), object: { userData: { tile: { geometricError: 2.0 } } } });
  };
  gt._calibrateDatum({ e: 0, n: 0, u: 486 }, sionGeoid, () => 482, { e: 0, n: 0, agl: 1, onGround: true });
  ok('Datum calibration snaps exact positive bias on 2m runway leaf tile', Math.abs(gt.localDatumBias - 2.4) < 1e-6 && gt._datumCalibrated, `bias = ${gt.localDatumBias.toFixed(2)} m`);
}

console.log(`\nSoaring & Hardware suite: ${passed}/${passed} checks passed.`);
