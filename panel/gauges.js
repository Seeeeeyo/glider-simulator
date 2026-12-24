// Glider instrument panel drawn on a canvas for the physical iPad / monitor bezel.
// Exact millimetre coordinates match panel_bezel_wide.stl (260x155 mm) and panel_bezel_compact.stl (190x142 mm).
// Input data is SI: ias m/s, alt m, vs m/s, te m/s, avg m/s, netto m/s, stf m/s, qnh hPa, hdg rad, slip rad, g.
(function (root) {
  var D2R = Math.PI / 180;
  var LAYOUTS = {
    // six instruments, 260 x 155 mm (13.3 inch monitor, 12.9 / 13 inch iPad Pro)
    wide: [
      { id: 'asi',     x: -90, y: 36,  d: 80 },
      { id: 'vario',   x: 0,   y: 36,  d: 80 },
      { id: 'alt',     x: 90,  y: 36,  d: 80 },
      { id: 'compass', x: -90, y: -50, d: 57 },
      { id: 'slip',    x: 0,   y: -50, d: 57 },
      { id: 'g',       x: 90,  y: -50, d: 57 }
    ],
    // five instruments, 190 x 142 mm (9.7 to 11 inch iPads); no G meter
    compact: [
      { id: 'asi',     x: -46, y: 32,  d: 80 },
      { id: 'vario',   x: 46,  y: 32,  d: 80 },
      { id: 'alt',     x: -65, y: -41, d: 57 },
      { id: 'compass', x: 0,   y: -41, d: 57 },
      { id: 'slip',    x: 65,  y: -41, d: 57 }
    ]
  };
  var LAYOUT = LAYOUTS.wide;
  function pickLayout(widthMm, heightMm) { return widthMm >= 258 && heightMm >= 153 ? 'wide' : 'compact'; }
  var UNITS = {
    imperial: { spd: 1 / 0.514444, spdLabel: 'KNOTS', spdMin: 20, spdMax: 160, spdTick: 5, spdNum: 20,
                arcs: [[40, 97, '#2fa24a'], [97, 151, '#e0b020']], vne: 151, vApp: 51,
                alt: 1 / 0.3048, altLabel: 'FEET', vs: 1 / 0.514444, vsMax: 10, vsNum: 2, vsLabel: 'KNOTS' },
    metric:   { spd: 3.6, spdLabel: 'km/h', spdMin: 40, spdMax: 300, spdTick: 10, spdNum: 40,
                arcs: [[74, 180, '#2fa24a'], [180, 280, '#e0b020']], vne: 280, vApp: 95,
                alt: 1, altLabel: 'METRES', vs: 1, vsMax: 5, vsNum: 1, vsLabel: 'm/s' }
  };
  var maxG = 1, minG = 1;
  function pt(cx, cy, r, a) { return [cx + r * Math.sin(a * D2R), cy - r * Math.cos(a * D2R)]; }
  function face(c, cx, cy, r) {
    c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = '#26292e'; c.fill();
    c.beginPath(); c.arc(cx, cy, r * 0.94, 0, 7); c.fillStyle = '#0a0b0d'; c.fill();
  }
  function tick(c, cx, cy, r, a, len, w, col) {
    var p = pt(cx, cy, r, a), q = pt(cx, cy, r - len, a);
    c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.lineWidth = w; c.strokeStyle = col || '#f2f2f2'; c.stroke();
  }
  function text(c, s, x, y, size, col, weight) {
    c.font = (weight || 600) + ' ' + size + 'px "Helvetica Neue", Arial, sans-serif'; c.fillStyle = col || '#f2f2f2';
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(s, x, y);
  }
  function arc(c, cx, cy, r, a0, a1, w, col) {
    c.beginPath(); c.arc(cx, cy, r, (a0 - 90) * D2R, (a1 - 90) * D2R); c.lineWidth = w; c.strokeStyle = col; c.stroke();
  }
  function bug(c, cx, cy, r, a, sz, col) {
    var tip = pt(cx, cy, r - sz * 0.9, a), l = pt(cx, cy, r + sz * 0.5, a - 3.2), rt = pt(cx, cy, r + sz * 0.5, a + 3.2);
    c.beginPath(); c.moveTo(tip[0], tip[1]); c.lineTo(l[0], l[1]); c.lineTo(rt[0], rt[1]); c.closePath(); c.fillStyle = col; c.fill();
  }
  function needle(c, cx, cy, r, a, len, w, col) {
    var tip = pt(cx, cy, r * len, a), tail = pt(cx, cy, -r * 0.16, a);
    c.beginPath(); c.moveTo(tail[0], tail[1]); c.lineTo(tip[0], tip[1]); c.lineWidth = w; c.lineCap = 'round'; c.strokeStyle = col || '#ffffff'; c.stroke(); c.lineCap = 'butt';
    c.beginPath(); c.arc(cx, cy, r * 0.075, 0, 7); c.fillStyle = '#32363c'; c.fill();
  }
  function speedAngle(U, x) { return -160 + (Math.max(U.spdMin, Math.min(U.spdMax, x)) - U.spdMin) / (U.spdMax - U.spdMin) * 320; }
  function varioAngle(U, x) { return -90 + Math.max(-U.vsMax, Math.min(U.vsMax, x)) / U.vsMax * 150; }
  function gAngle(x) { return -135 + (Math.max(-3, Math.min(6, x)) + 3) / 9 * 270; }

  // The printed part of each dial: only changes with size or units, so it is painted once and kept
  var dial = {
    asi: function (c, cx, cy, r, U) {
      U.arcs.forEach(function (a) { arc(c, cx, cy, r * 0.86, speedAngle(U, a[0]), speedAngle(U, a[1]), r * 0.05, a[2]); });
      for (var x = U.spdMin; x <= U.spdMax; x += U.spdTick) {
        var big = x % U.spdNum === 0, a = speedAngle(U, x); tick(c, cx, cy, r * 0.83, a, r * (big ? 0.13 : 0.07), r * (big ? 0.025 : 0.014));
        if (big) { var p = pt(cx, cy, r * 0.58, a); text(c, x, p[0], p[1], r * 0.15); }
      }
      tick(c, cx, cy, r * 0.9, speedAngle(U, U.vne), r * 0.2, r * 0.035, '#e03a2e');
      bug(c, cx, cy, r * 0.84, speedAngle(U, U.vApp), r * 0.06, '#f0c020');
      text(c, 'AIRSPEED', cx, cy - r * 0.27, r * 0.085, '#9298a0', 600);
      text(c, U.spdLabel, cx, cy + r * 0.31, r * 0.105, '#c8ccd2', 600);
    },
    vario: function (c, cx, cy, r, U) {
      arc(c, cx, cy, r * 0.88, varioAngle(U, 0.2 * U.vs), varioAngle(U, U.vsMax), r * 0.04, 'rgba(47,162,74,0.65)');
      arc(c, cx, cy, r * 0.88, varioAngle(U, -U.vsMax), varioAngle(U, -1.5 * U.vs), r * 0.04, 'rgba(224,58,46,0.55)');
      for (var x = -U.vsMax; x <= U.vsMax + 1e-6; x += U.vsNum / 2) {
        var big = Math.abs(x / U.vsNum - Math.round(x / U.vsNum)) < 1e-6, a = varioAngle(U, x); tick(c, cx, cy, r * 0.86, a, r * (big ? 0.13 : 0.07), r * (big ? 0.025 : 0.014));
        if (big) { var p = pt(cx, cy, r * 0.6, a); text(c, Math.abs(Math.round(x)), p[0], p[1], r * 0.15); }
      }
      text(c, 'TOTAL ENERGY', cx + r * 0.08, cy - r * 0.32, r * 0.072, '#9298a0', 600);
      text(c, 'UP', cx - r * 0.08, cy - r * 0.19, r * 0.082, '#46c966', 600);
      text(c, 'DOWN', cx - r * 0.04, cy + r * 0.21, r * 0.082, '#e0584c', 600);
      text(c, U.vsLabel, cx + r * 0.50, cy - r * 0.15, r * 0.09, '#c8ccd2', 600);
    },
    alt: function (c, cx, cy, r, U) {
      for (var i = 0; i < 50; i++) {
        var big = i % 5 === 0; tick(c, cx, cy, r * 0.86, i * 7.2, r * (big ? 0.13 : 0.07), r * (big ? 0.025 : 0.014));
        if (big) { var p = pt(cx, cy, r * 0.6, i * 7.2); text(c, i / 5, p[0], p[1], r * 0.17); }
      }
      text(c, U.altLabel, cx, cy - r * 0.31, r * 0.09, '#b8bcc2', 600);
      c.fillStyle = '#16181c'; c.fillRect(cx - r * 0.32, cy + r * 0.20, r * 0.64, r * 0.20);
    },
    slip: function (c, cx, cy, r) {
      var R = r * 1.5, oy = cy - R + r * 0.25;
      c.beginPath(); c.arc(cx, oy, R, (90 - 18) * D2R, (90 + 18) * D2R); c.lineWidth = r * 0.3; c.strokeStyle = '#d8dccf'; c.lineCap = 'round'; c.stroke(); c.lineCap = 'butt';
      [-3.6, 3.6].forEach(function (a) { var p = [cx + R * Math.sin(a * D2R), oy + R * Math.cos(a * D2R)]; c.beginPath(); c.moveTo(p[0], p[1] - r * 0.17); c.lineTo(p[0], p[1] + r * 0.17); c.lineWidth = r * 0.03; c.strokeStyle = '#111'; c.stroke(); });
      text(c, 'SLIP', cx, cy - r * 0.4, r * 0.14, '#b8bcc2', 600);
    },
    g: function (c, cx, cy, r) {
      arc(c, cx, cy, r * 0.86, gAngle(5.3), gAngle(6), r * 0.06, '#e03a2e'); arc(c, cx, cy, r * 0.86, gAngle(-3), gAngle(-2.65), r * 0.06, '#e03a2e');
      for (var x = -3; x <= 6; x += 0.5) {
        var big = x % 1 === 0; tick(c, cx, cy, r * 0.84, gAngle(x), r * (big ? 0.14 : 0.07), r * (big ? 0.03 : 0.018));
        if (big) { var p = pt(cx, cy, r * 0.56, gAngle(x)); text(c, x, p[0], p[1], r * 0.17); }
      }
      text(c, 'G', cx, cy + r * 0.45, r * 0.18, '#b8bcc2', 600);
    }
  };

  // The moving part, drawn on top for every new set of readings
  var draw = {
    asi: function (c, cx, cy, r, d, U) {
      if (d.stf && d.stf > 5) bug(c, cx, cy, r * 0.89, speedAngle(U, d.stf * U.spd), r * 0.075, '#ff5b1f');
      needle(c, cx, cy, r, speedAngle(U, (d.ias || 0) * U.spd), 0.78, r * 0.035);
    },
    vario: function (c, cx, cy, r, d, U) {
      var rawTe = d.te === undefined ? d.vs : d.te;
      if (d.netto !== undefined) {
        var nv = d.netto * U.vs;
        c.fillStyle = '#14171b'; c.fillRect(cx + r * 0.24, cy - r * 0.04, r * 0.50, r * 0.19);
        text(c, (nv >= 0 ? '+' : '') + nv.toFixed(1), cx + r * 0.49, cy + r * 0.055, r * 0.11, nv > 0.2 ? '#4be374' : '#e6e8ec', 700);
      }
      if (d.avg !== undefined) bug(c, cx, cy, r * 0.88, varioAngle(U, d.avg * U.vs), r * 0.07, '#f5a623');
      needle(c, cx, cy, r, varioAngle(U, (rawTe || 0) * U.vs), 0.8, r * 0.035);
    },
    alt: function (c, cx, cy, r, d, U) {
      var a = (d.alt || 0) * U.alt;
      if (d.qnh) text(c, d.qnh + ' hPa', cx, cy - r * 0.17, r * 0.082, '#8e949c', 600);
      text(c, Math.round(a / 5) * 5, cx, cy + r * 0.305, r * 0.145, '#ffffff', 700);
      needle(c, cx, cy, r, (a % 10000) / 10000 * 360, 0.45, r * 0.06);
      needle(c, cx, cy, r, (a % 1000) / 1000 * 360, 0.8, r * 0.03);
    },
    compass: function (c, cx, cy, r, d) {
      var h = (d.hdg || 0) / D2R, names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
      for (var x = 0; x < 360; x += 10) {
        var a = x - h, big = x % 30 === 0; tick(c, cx, cy, r * 0.86, a, r * (big ? 0.15 : 0.08), r * (big ? 0.03 : 0.018));
        if (big) { var p = pt(cx, cy, r * 0.56, a); text(c, names[x] || x / 10, p[0], p[1], r * (names[x] ? 0.23 : 0.17), x === 0 ? '#ff5b1f' : names[x] ? '#ffffff' : '#d0d3d8', 700); }
      }
      c.beginPath(); c.moveTo(cx, cy - r * 0.9); c.lineTo(cx - r * 0.07, cy - r * 0.72); c.lineTo(cx + r * 0.07, cy - r * 0.72); c.closePath(); c.fillStyle = '#f0a020'; c.fill();
      text(c, ('00' + (Math.round(h) % 360 + 360) % 360).slice(-3) + '°', cx, cy, r * 0.2, '#f0a020', 700);
    },
    slip: function (c, cx, cy, r, d) {
      var R = r * 1.5, oy = cy - R + r * 0.25, off = Math.max(-14, Math.min(14, (d.slip || 0) / D2R * 1.6));
      var b = [cx + R * Math.sin(off * D2R), oy + R * Math.cos(off * D2R)]; c.beginPath(); c.arc(b[0], b[1], r * 0.12, 0, 7); c.fillStyle = '#0b0c0e'; c.fill();
    },
    g: function (c, cx, cy, r, d) {
      var gv = d.g === undefined ? 1 : d.g;
      if (gv > maxG) maxG = Math.min(6, gv);
      if (gv < minG) minG = Math.max(-3, gv);
      bug(c, cx, cy, r * 0.86, gAngle(maxG), r * 0.065, '#f5a623');
      needle(c, cx, cy, r, gAngle(gv), 0.78, r * 0.045);
    }
  };
  var printed = null, printedKey = '';
  function drawPanel(c, W, H, ppm, data, units, layout) {
    var U = UNITS[units] || UNITS.metric, gauges = LAYOUTS[layout] || LAYOUT;
    function place(fn) { gauges.forEach(function (g) { fn(g, W / 2 + g.x * ppm, H / 2 - g.y * ppm, g.d / 2 * ppm); }); }
    function printTo(p) {
      p.fillStyle = '#000'; p.fillRect(0, 0, W, H);
      place(function (g, cx, cy, r) { face(p, cx, cy, r); if (dial[g.id]) dial[g.id](p, cx, cy, r, U); });
    }
    if (typeof document === 'undefined') printTo(c);
    else {
      var key = [W, H, ppm, units, layout].join();
      if (key !== printedKey) {
        printed = printed || document.createElement('canvas');
        printed.width = W; printed.height = H; printTo(printed.getContext('2d')); printedKey = key;
      }
      c.drawImage(printed, 0, 0);
    }
    place(function (g, cx, cy, r) { draw[g.id](c, cx, cy, r, data, U); });
  }
  function demo(t) {
    var te = 1.8 * Math.sin(t / 9) + 0.6 * Math.sin(t / 2.3);
    return {
      ias: 27 + 2.5 * Math.sin(t / 7), alt: 1650 + 120 * Math.sin(t / 40) + 20 * Math.sin(t / 5),
      vs: te, te: te, netto: te + 0.65, avg: 1.4, stf: 28.5, qnh: 1016,
      hdg: (t / 18 * 2 * Math.PI) % (2 * Math.PI), slip: 0.05 * Math.sin(t / 3.1), g: 1.15 + 0.08 * Math.sin(t / 2.7)
    };
  }
  root.GliderGauges = { LAYOUT: LAYOUT, LAYOUTS: LAYOUTS, pickLayout: pickLayout, drawPanel: drawPanel, demo: demo };
})(typeof window !== 'undefined' ? window : globalThis);
