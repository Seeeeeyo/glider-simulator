// Schleicher ASG 29, 18 m World Championship Class flapped sailplane.
//
// Span 18.00 m, wing area 10.50 sq m (AR 30.86), empty mass 280 kg, max mass 600 kg
// (up to 185 kg water ballast), retractable monowheel, full-span flaperons.
// Best glide 52:1 at 112 km/h, Vne 270 km/h (146 kt).
export default {
  id: 'asg29', name: 'Schleicher ASG 29', role: '18 m Championship Racer · 52:1', power: '52:1 · 18 m Flapped',
  polar: { vBestKmh: 112, ldMax: 52, minSink: 0.47, vMinSinkKmh: 85 },
  hooks: { nose: [2.06, 0, 0.08], belly: [0.16, 0, 0.45] },
  mass: { empty: 280, max: 600, payload: 95, fuel: 0, fuelMax: 0, ballastMax: 185 },
  inertia: { Ixx: 2350, Iyy: 960, Izz: 3200 },
  wing: {
    span: 18.0, area: 10.50, x: 0.04, z: -0.06, strips: 40,
    chord: [[0, 0.78], [4.9, 0.64], [7.6, 0.44], [9.0, 0.22]],
    twist: [[0, 1.2], [9.0, -0.3]],
    dihedral: [[0, 3.0], [7.5, 4.4], [9.0, 19]],
    dihedralEff: 4.1,
    section: { slope: 1.03, alpha0: -3.2, clmax: [1.48, 1.40], clmin: 0.85, sep: 0.24, cd0: 0.0047, k: 0.0036, clmd: 0.54, cm0: -0.08 },
    flap: { y0: 0.30, y1: 5.5, min: -0.6, detents: [-8, -4, 0, 6, 14], time: 0.55, dAlpha0: 5.6, dClmax: 0.28, dCd: 0.011, dCm: -0.05 },
    aileron: { y0: 5.5, y1: 8.88, tau: 0.47, up: 24.5, down: 11.5 },
    spoiler: { y0: 2.4, y1: 3.9, dAlpha0: 5.9, dCd: 0.54, dClmax: 0.62 },
  },
  htail: { xLE: -4.18, sweep: 0.10, z: -1.24, halfSpan: 1.24, chord: [0.50, 0.32], area: 1.02, incidence: -0.4, e: 0.89, slope: 0.96, clmax: 1.15, tau: 0.52 },
  fin: { xLE: -3.90, sweep: 0.27, h0: 0.02, h1: 1.24, chord: [0.94, 0.60], area: 0.94, a: 2.8, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 21.0, elevDown: 16.0, trim: 9, rudder: 28 },
  cockpit: { controls: 'stick', glider: true, singleSeat: true },
  body: {
    stations: [[2.12, 0.7, 0.40, 0.38], [1.42, 0.7, 0.74, 0.58], [0.72, 0.7, 0.82, 0.60], [0.05, 0.7, 0.76, 0.56], [-0.70, 0.8, 0.50, 0.38], [-1.78, 1.2, 0.27, 0.22], [-3.00, 1.2, 0.21, 0.17], [-4.10, 1.1, 0.19, 0.13]],
    munkYaw: 0.40, munkPitch: 0.34, cda: 0.016,
  },
  parts: [{ r: [-0.08, 0, 0.42], cda: 0.008, gear: true }],
  gear: {
    rest: 0.50, restPitch: -0.015, retractable: true,
    contacts: [
      { name: 'nose', r: [1.55, 0, 0.44], k: 50000, c: 2200, wheel: true },
      { name: 'main', r: [-0.08, 0, 0.54], k: 85000, c: 5800, wheel: true, retract: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.28, 0, 0.28], k: 36000, c: 1800, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -9.0, -0.60], k: 26000, c: 2600 },
      { name: 'tipR', r: [0.0, 9.0, -0.60], k: 26000, c: 2600 },
      { name: 'belly', r: [0.35, 0, 0.38], k: 60000, c: 6000 },
      { name: 'fin', r: [-4.48, 0, -1.28], k: 50000, c: 5000 },
    ],
  },
  engine: null, prop: null,
  limits: { vne: 146, vno: 108, vfe: 97, vs0: 38, vs1: 41 },
  handbook: {
    source: 'Schleicher ASG 29 flight manual, 18 m configuration, 600 kg',
    vs1Kcas: [42, 4], glide: { kias: 60, ratio: [52, 4.5] }, landing: { kias: 52, flarePitch: 3.0 },
  },
};
