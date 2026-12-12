// Schempp-Hirth Ventus-2cx, 18 m Class high-performance cross-country sailplane.
//
// Span 18.00 m, wing area 11.00 sq m (AR 29.45), empty mass 310 kg, max mass 565 kg
// (up to 160 kg jettisonable water ballast), retractable monowheel, camber-changing
// flaperons (-8 / -4 / 0 / +6 / +14 deg) + Schempp-Hirth upper-surface airbrakes.
// Best glide ~50:1 at 105 km/h (ballasted ~122 km/h), Vne 285 km/h (154 kt).
export default {
  id: 'ventus2', name: 'Schempp-Hirth Ventus-2cx', role: '18 m XC Sailplane · 50:1', power: '50:1 · 18 m Flapped',
  polar: { vBestKmh: 108, ldMax: 50, minSink: 0.48, vMinSinkKmh: 84 },
  hooks: { nose: [2.05, 0, 0.08], belly: [0.18, 0, 0.46] },
  mass: { empty: 310, max: 565, payload: 95, fuel: 0, fuelMax: 0, ballastMax: 160 },
  inertia: { Ixx: 2240, Iyy: 980, Izz: 3120 },
  wing: {
    span: 18.0, area: 11.00, x: 0.05, z: -0.06, strips: 40,
    chord: [[0, 0.82], [4.8, 0.68], [7.4, 0.48], [9.0, 0.24]],
    twist: [[0, 1.4], [9.0, -0.2]],
    dihedral: [[0, 3.2], [7.4, 4.5], [9.0, 18]],
    dihedralEff: 4.2,
    section: { slope: 1.02, alpha0: -3.2, clmax: [1.46, 1.38], clmin: 0.85, sep: 0.24, cd0: 0.0050, k: 0.0038, clmd: 0.55, cm0: -0.08 },
    flap: { y0: 0.32, y1: 5.4, min: -0.6, detents: [-8, -4, 0, 6, 14], time: 0.6, dAlpha0: 5.5, dClmax: 0.26, dCd: 0.012, dCm: -0.05 },
    aileron: { y0: 5.4, y1: 8.85, tau: 0.46, up: 24.0, down: 11.5 },
    spoiler: { y0: 2.35, y1: 3.85, dAlpha0: 5.8, dCd: 0.52, dClmax: 0.62 },
  },
  htail: { xLE: -4.15, sweep: 0.10, z: -1.22, halfSpan: 1.26, chord: [0.52, 0.34], area: 1.08, incidence: -0.4, e: 0.88, slope: 0.96, clmax: 1.15, tau: 0.52 },
  fin: { xLE: -3.88, sweep: 0.26, h0: 0.02, h1: 1.22, chord: [0.96, 0.62], area: 0.95, a: 2.75, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 21.0, elevDown: 16.0, trim: 9, rudder: 28 },
  cockpit: { controls: 'stick', glider: true, singleSeat: true },
  body: {
    stations: [[2.10, 0.7, 0.42, 0.40], [1.40, 0.7, 0.76, 0.60], [0.70, 0.7, 0.84, 0.62], [0.05, 0.7, 0.78, 0.58], [-0.70, 0.8, 0.52, 0.40], [-1.75, 1.2, 0.28, 0.24], [-2.95, 1.2, 0.22, 0.18], [-4.05, 1.1, 0.20, 0.14]],
    munkYaw: 0.42, munkPitch: 0.36, cda: 0.017,
  },
  parts: [
    { r: [-0.08, 0, 0.42], cda: 0.009, gear: true },
  ],
  gear: {
    rest: 0.50, restPitch: -0.015, retractable: true,
    contacts: [
      { name: 'nose', r: [1.55, 0, 0.44], k: 50000, c: 2200, wheel: true },
      { name: 'main', r: [-0.08, 0, 0.54], k: 85000, c: 5800, wheel: true, retract: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.25, 0, 0.28], k: 36000, c: 1800, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -9.0, -0.62], k: 26000, c: 2600 },
      { name: 'tipR', r: [0.0, 9.0, -0.62], k: 26000, c: 2600 },
      { name: 'belly', r: [0.35, 0, 0.38], k: 60000, c: 6000 },
      { name: 'fin', r: [-4.45, 0, -1.26], k: 50000, c: 5000 },
    ],
  },
  engine: null,
  prop: null,
  limits: { vne: 154, vno: 108, vfe: 97, vs0: 39, vs1: 42 },
  handbook: {
    source: 'Schempp-Hirth Ventus-2cx flight manual, 18 m configuration, 565 kg',
    vs1Kcas: [44, 4],
    glide: { kias: 58, ratio: [49, 4.5] },
    landing: { kias: 52, flarePitch: 3.2 },
  },
};
