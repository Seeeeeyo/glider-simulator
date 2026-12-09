// Legacy compatibility shim: HardwareBridge in js/hardware.js already broadcasts
// 30 Hz telemetry to BroadcastChannel('glider-panel') and POST /telemetry out of
// the box, so adding <script src="panel/telemetry.js"></script> is optional and
// safely no-ops when HardwareBridge is active.
(function () {
  if (window.sim && window.sim.hw) return;
  var ch = null, net = true, busy = false, lastV = null, lastT = 0, dvdt = 0;
  try { ch = new BroadcastChannel('glider-panel'); } catch (e) {}
  setInterval(function () {
    var s = window.sim;
    if (!s || s.hw || !s.systems || !s.fm) return;
    var ind = s.systems.ind, o = s.fm.out;
    var now = performance.now() / 1000, V = o.tas || ind.ias || 0;
    if (lastV !== null && now > lastT) { var dt = now - lastT, raw = (V - lastV) / dt, k = Math.min(1, dt / 1.2); dvdt += k * (raw - dvdt); }
    lastV = V; lastT = now;
    var active = s.S && s.S.mode === 'fly' && !s.S.paused && !s.fm.crashed;
    var msg = {
      ias: ind.ias, alt: ind.altInd, vs: ind.vsInd,
      te: ind.vsInd + V / 9.81 * dvdt, hdg: ind.compass, slip: ind.slip,
      g: o.az ? -o.az / 9.81 : 1,
      q: active ? Math.min(1, Math.pow((ind.ias || 0) / 77.8, 2)) : 0,
      trim: s.fm.ctl ? s.fm.ctl.trim : 0
    };
    if (ch) ch.postMessage(msg);
    if (net && !busy) {
      busy = true;
      fetch('/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) })
        .then(function (r) { busy = false; if (r.status === 404 || r.status === 405 || r.status === 501) net = false; })
        .catch(function () { busy = false; });
    }
  }, 33);
})();
