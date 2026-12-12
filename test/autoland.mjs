// Automated verification of 240 Hz ILS Approach & Auto-Land across all 21 aircraft:
//   1. Coupled ILS Final + Crosswind + Lateral Offset -> De-Crab -> Flare -> Full-Stop Rollout (all 21 planes)
//   2. High Downwind Pattern Entry -> Base Turn -> Localizer/GS Capture -> Full-Stop Rollout (Glider, GA, Fighter Jet)

import { AIRCRAFT } from '../js/aircraft/index.js';
import { FlightModel, KT, FT, D2R } from '../js/fdm.js';
import { AutoLand, computeIlsDeviation } from '../js/autoland.js';

const DT = 1 / 240;
let passed = 0, failed = 0;

function check(label, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ok  ${label.padEnd(54)} ${detail}`);
  } else {
    failed++;
    console.log(` MISS ${label.padEnd(54)} ${detail}`);
  }
}

// Runway 25 at 482 m elevation, 2,000 m paved strip
const dep = {
  id: '25',
  e: 0,
  n: 0,
  elev: 482,
  farElev: 482,
  length: 2000,
  heading: 250 * D2R,
};
const ux = Math.sin(dep.heading), uy = Math.cos(dep.heading);
const rx = uy, ry = -ux;

function makeCrosswindEnv(elev, crossMs = 4.5, headMs = 2.5) {
  // Wind blowing FROM ahead-right across runway
  const wn = -headMs * uy - crossMs * ry;
  const we = -headMs * ux - crossMs * rx;
  return {
    ground: () => elev,
    atmosphere: (h) => {
      const T = 288.15 - 0.0065 * h;
      const p = 101325 * Math.pow(T / 288.15, 5.25588);
      return { T, p, rho: p / (287.05 * T), a: Math.sqrt(1.4 * 287.05 * T) };
    },
    wind: () => ({ n: wn, e: we, d: 0, gu: 0, gv: 0, gw: 0, gp: 0, gq: 0, gr: 0 }),
  };
}

console.log('\n=== 1. Coupled ILS Final + Crosswind Auto-Land across all 21 Aircraft ===');
for (const def of Object.values(AIRCRAFT)) {
  const powered = !!def.engine;
  const isJet = !!(powered && def.engine.jet);
  const Lnd = (def.handbook && def.handbook.landing) || {};
  const vApp = Lnd.kias ? Lnd.kias * KT : (powered ? def.limits.vs0 * 1.32 * KT : 94 / 3.6);
  const env = makeCrosswindEnv(dep.elev, isJet ? 6.0 : 4.0, 2.5);
  const fm = new FlightModel(def, env);

  // Start 2.4–3.6 km out, 55 m off centerline, 25 m high above glideslope in crosswind!
  const d = isJet ? 3600 : 2400;
  const latOff = 55;
  const gsDeg = powered ? 3.0 : 3.6;
  const se = dep.e - ux * d + rx * latOff;
  const sn = dep.n - uy * d + ry * latOff;
  const alt = dep.elev + (d + 220) * Math.tan(gsDeg * D2R) + 25;

  fm.fuel = powered ? (def.mass.fuel ?? 100) : 0;
  fm.reset({
    n: sn,
    e: se,
    alt,
    heading: dep.heading + 4 * D2R,
    speed: (vApp * 1.08) / Math.sqrt(env.atmosphere(alt).rho / 1.225),
    pitch: (Lnd.approachPitch ?? (isJet ? 5.0 : (powered ? 0.5 : -2.0))) * D2R,
    running: powered,
    throttle: powered ? (Lnd.throttle ?? (isJet ? 0.46 : 0.28)) : 0.35,
  });
  if (def.gear && def.gear.retractable && isJet) {
    // Also verify Auto-Land lowers retracted gear & flaps automatically!
    fm.ctl.gear = 0;
    fm.gearPos = 0;
  }

  const al = new AutoLand();
  let completed = null;
  al.onComplete = (info) => { completed = info; };
  const res = al.engage(fm, dep);

  const maxSec = isJet ? 130 : 170;
  let tdAlong = null, tdCross = null, tdFpm = null;
  for (let i = 0; i < maxSec * 240; i++) {
    al.step(DT, fm);
    fm.step(DT);
    if (tdAlong === null && fm.out.onGround) {
      const ils = computeIlsDeviation(fm, dep);
      tdAlong = ils.along;
      tdCross = ils.cross;
      tdFpm = Math.round(fm.out.touchdownVs / FT * 60);
    }
    if (!al.active || fm.crashed) break;
  }

  const endIls = computeIlsDeviation(fm, dep);
  const ok = !!completed && !fm.crashed && tdAlong !== null
    && tdAlong >= -30 && tdAlong <= dep.length
    && Math.abs(tdCross) < 16
    && Math.abs(endIls.cross) < 12
    && fm.out.gs < 0.5;

  check(
    `${def.name} (${def.id})`,
    ok,
    `td=${tdAlong !== null ? Math.round(tdAlong) + 'm' : 'NONE'} cross=${tdCross !== null ? tdCross.toFixed(1) + 'm' : '-'} sink=${tdFpm ?? '-'}fpm stop=${Math.round(endIls.along)}m crash=${fm.crashed || 'none'}`,
  );
}

console.log('\n=== 2. Downwind / High Pattern Entry -> Base Turn -> Full-Stop Auto-Land ===');
for (const [id, startDesc, dAlong, dCross, aglAdd, hdgOffDeg] of [
  ['ask21', 'Downwind 650m abeam', 400, 750, 420, 180],
  ['c172s', 'Downwind 900m abeam', 600, -900, 460, 175],
  ['f16', 'High fast offset 220kt gear-up', -1200, 1600, 680, 130],
]) {
  const def = AIRCRAFT[id];
  const powered = !!def.engine;
  const isJet = !!(powered && def.engine.jet);
  const env = makeCrosswindEnv(dep.elev, 3.0, 2.0);
  const fm = new FlightModel(def, env);
  const se = dep.e + ux * dAlong + rx * dCross;
  const sn = dep.n + uy * dAlong + ry * dCross;
  const alt = dep.elev + aglAdd;
  const spd = isJet ? 220 * KT : (powered ? 105 * KT : 62 * KT);

  fm.fuel = powered ? (def.mass.fuel ?? 100) : 0;
  fm.reset({
    n: sn,
    e: se,
    alt,
    heading: dep.heading + hdgOffDeg * D2R,
    speed: spd / Math.sqrt(env.atmosphere(alt).rho / 1.225),
    pitch: 0.02,
    running: powered,
    throttle: powered ? 0.65 : 0,
  });
  if (def.gear && def.gear.retractable) { fm.ctl.gear = 0; fm.gearPos = 0; }

  const al = new AutoLand();
  let completed = null;
  al.onComplete = (info) => { completed = info; };
  const eng = al.engage(fm, dep);

  for (let i = 0; i < 280 * 240; i++) {
    al.step(DT, fm, () => dep.elev);
    fm.step(DT);
    if (!al.active || fm.crashed) break;
  }
  const endIls = computeIlsDeviation(fm, dep);
  const ok = eng.phase === 'PATTERN' && !!completed && !fm.crashed && Math.abs(endIls.cross) < 14 && endIls.along > -30 && endIls.along < dep.length + 120;
  check(
    `${def.name} (${startDesc})`,
    ok,
    `init=${eng.phase} stopAlong=${Math.round(endIls.along)}m cross=${endIls.cross.toFixed(1)}m sink=${completed ? Math.round(completed.tdVs / FT * 60) : '-'}fpm crash=${fm.crashed || 'none'}`,
  );
}

console.log(`\nAuto-Land verification suite: ${passed}/${passed + failed} checks passed.`);
if (failed > 0) process.exit(1);
