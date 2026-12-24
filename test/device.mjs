// Tablet detection and the frame-rate governor (js/device.js).
import { isTouchDevice, FrameGovernor } from '../js/device.js';

let bad = 0;
const check = (name, ok, got = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${got === '' ? '' : `  (${got})`}`); };

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
check('iPad posing as a Mac is a tablet', isTouchDevice({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 }));
check('a real Mac is not', !isTouchDevice({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 }));
check('iPhone and Android are', isTouchDevice({ userAgent: 'iPhone', platform: 'iPhone' }) && isTouchDevice({ userAgent: 'Linux; Android 15', platform: 'Linux armv8l' }));
check('a Windows PC with a touch screen is not', !isTouchDevice({ userAgent: 'Windows NT 10.0', platform: 'Win32', maxTouchPoints: 10 }));

// ms(level, t) is the frame time the pretend device manages
function run(ms, seconds, g = new FrameGovernor()) {
  let changes = 0, low = 1;
  for (let t = 0; t < seconds * 1000;) {
    const f = ms(g.level, t); t += f;
    if (g.frame(f) !== null) changes++;
    low = Math.min(low, g.level);
  }
  return { g, changes, low };
}
const gpu = (full, cpu = 4) => (l) => Math.max(16.7, cpu + full * l * l);

let r = run(gpu(8), 60);
check('a fast device is left alone', r.g.level === 1 && r.changes === 0);
r = run(gpu(180), 12);
check('5 fps at full resolution is rescued within 12 s', r.g.level <= 0.5, r.g.level.toFixed(2));
r = run(gpu(50), 60);
check('a 19 fps device settles above 40 fps', gpu(50)(r.g.level) < 25, `level ${r.g.level.toFixed(2)}, ${gpu(50)(r.g.level).toFixed(1)} ms`);
r = run(gpu(50), 600);
check('and does not keep hunting', r.changes < 12, `${r.changes} changes in 10 min`);
r = run((l, t) => (t < 8000 ? 60 : 16.7), 90);
check('resolution comes back after a loading stutter', r.g.level > 0.95, `low ${r.low.toFixed(2)}, end ${r.g.level.toFixed(2)}`);
r = run(() => 33.3, 60);
check('a 30 fps cap (Low Power Mode) does not cost resolution', r.g.level === 1, `${r.changes} changes`);
const g = new FrameGovernor();
for (let i = 0; i < 10; i++) g.frame(5000);
check('time spent in another tab is ignored', g.level === 1);

process.exit(bad ? 1 : 0);
