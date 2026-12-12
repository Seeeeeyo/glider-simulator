// Jonker JS1 Revelation (21 m Open Class), ultra-high-performance super-ship.
//
// Span 21.00 m, wing area 12.20 sq m (AR 36.15), empty mass 320 kg, max mass 720 kg
// (up to 210 kg water ballast), retractable monowheel, full-span flaperons.
// Best glide 56:1 at 118 km/h, Vne 290 km/h (156 kt).
export default {
  id: 'js1', name: 'Jonker JS1 Revelation', role: '21 m Open Super-Ship · 56:1', power: '56:1 · 21 m Flapped',
  polar: { vBestKmh: 118, ldMax: 56, minSink: 0.44, vMinSinkKmh: 88 },
  hooks: { nose: [2.15, 0, 0.08], belly: [0.18, 0, 0.46] },
  mass: { empty: 320, max: 720, payload: 95, fuel: 0, fuelMax: 0, ballastMax: 210 },
  inertia: { Ixx: 3650, Iyy: 1080, Izz: 4580 },
  wing: {
    span: 21.0, area: 12.20, x: 0.05, z: -0.06, strips: 40,
    chord: [[0, 0.80], [5.8, 0.65], [8.8, 0.45], [10.5, 0.21]],
    twist: [[0, 1.1], [10.5, -0.3]],
    dihedral: [[0, 3.0], [8.6, 4.5], [10.5, 20]],
    dihedralEff: 4.3,
    section: { slope: 1.04, alpha0: -3.1, clmax: [1.50, 1.42], clmin: 0.85, sep: 0.23, cd0: 0.0043, k: 0.0033, clmd: 0.54, cm0: -0.08 },
    flap: { y0: 0.32, y1: 6.5, min: -0.6, detents: [-8, -4, 0, 6, 14], time: 0.55, dAlpha0: 5.7, dClmax: 0.28, dCd: 0.011, dCm: -0.05 },
    aileron: { y0: 6.5, y1: 10.35, tau: 0.47, up: 24.0, down: 11.0 },
    spoiler: { y0: 2.6, y1: 4.3, dAlpha0: 6.0, dCd: 0.56, dClmax: 0.64 },
  },
  htail: { xLE: -4.45, sweep: 0.10, z: -1.30, halfSpan: 1.32, chord: [0.52, 0.34], area: 1.13, incidence: -0.4, e: 0.89, slope: 0.96, clmax: 1.15, tau: 0.52 },
  fin: { xLE: -4.15, sweep: 0.27, h0: 0.02, h1: 1.30, chord: [0.98, 0.62], area: 1.04, a: 2.8, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 21.0, elevDown: 16.0, trim: 9, rudder: 28 },
  cockpit: { controls: 'stick', glider: true, singleSeat: true },
  body: {
    stations: [[2.20, 0.7, 0.40, 0.38], [1.48, 0.7, 0.74, 0.58], [0.75, 0.7, 0.82, 0.60], [0.05, 0.7, 0.76, 0.56], [-0.75, 0.8, 0.50, 0.38], [-1.90, 1.2, 0.27, 0.22], [-3.20, 1.2, 0.21, 0.17], [-4.35, 1.1, 0.19, 0.13]],
    munkYaw: 0.39, munkPitch: 0.34, cda: 0.015,
  },
  parts: [{ r: [-0.08, 0, 0.42], cda: 0.008, gear: true }],
  gear: {
    rest: 0.50, restPitch: -0.015, retractable: true,
    contacts: [
      { name: 'nose', r: [1.62, 0, 0.44], k: 50000, c: 2200, wheel: true },
      { name: 'main', r: [-0.08, 0, 0.54], k: 90000, c: 6000, wheel: true, retract: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.55, 0, 0.28], k: 36000, c: 1800, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -10.5, -0.72], k: 26000, c: 2600 },
      { name: 'tipR', r: [0.0, 10.5, -0.72], k: 26000, c: 2600 },
      { name: 'belly', r: [0.35, 0, 0.38], k: 60000, c: 6000 },
      { name: 'fin', r: [-4.75, 0, -1.34], k: 50000, c: 5000 },
    ],
  },
  engine: null, prop: null,
  limits: { vne: 156, vno: 112, vfe: 97, vs0: 39, vs1: 42 },
  handbook: {
    source: 'Jonker JS1-C 21 m Open Class flight manual',
    vs1Kcas: [43, 4], glide: { kias: 64, ratio: [56, 4.5] }, landing: { kias: 54, flarePitch: 3.0 },
  },
};
