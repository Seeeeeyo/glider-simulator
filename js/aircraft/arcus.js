// Schempp-Hirth Arcus, 20 m Two-Seat Open Class cross-country sailplane.
//
// Span 20.00 m, wing area 15.60 sq m (AR 25.64), empty mass 430 kg, max mass 800 kg
// (up to 200 kg water ballast), retractable monowheel, full-span flaperons.
// Best glide 50:1 at 112 km/h, Vne 280 km/h (151 kt).
export default {
  id: 'arcus', name: 'Schempp-Hirth Arcus', role: '20 m Two-Seat XC · 50:1', power: '50:1 · 20 m Flapped',
  polar: { vBestKmh: 112, ldMax: 50, minSink: 0.56, vMinSinkKmh: 88 },
  hooks: { nose: [2.62, 0, 0.10], belly: [0.22, 0, 0.54] },
  mass: { empty: 430, max: 800, payload: 170, fuel: 0, fuelMax: 0, ballastMax: 200 },
  inertia: { Ixx: 3420, Iyy: 1580, Izz: 4780 },
  wing: {
    span: 20.0, area: 15.60, x: 0.06, z: -0.10, strips: 40,
    chord: [[0, 1.06], [5.4, 0.86], [8.4, 0.58], [10.0, 0.28]],
    twist: [[0, 1.4], [10.0, -0.2]],
    dihedral: [[0, 3.4], [8.2, 4.8], [10.0, 18]],
    dihedralEff: 4.2,
    section: { slope: 1.02, alpha0: -3.3, clmax: [1.46, 1.38], clmin: 0.85, sep: 0.24, cd0: 0.0049, k: 0.0038, clmd: 0.55, cm0: -0.09 },
    flap: { y0: 0.36, y1: 6.2, min: -0.6, detents: [-8, -4, 0, 6, 14], time: 0.65, dAlpha0: 5.5, dClmax: 0.26, dCd: 0.012, dCm: -0.05 },
    aileron: { y0: 6.2, y1: 9.85, tau: 0.45, up: 23.5, down: 11.0 },
    spoiler: { y0: 2.8, y1: 4.5, dAlpha0: 5.8, dCd: 0.52, dClmax: 0.62 },
  },
  htail: { xLE: -4.70, sweep: 0.11, z: -1.42, halfSpan: 1.48, chord: [0.62, 0.40], area: 1.51, incidence: -0.3, e: 0.88, slope: 0.96, clmax: 1.15, tau: 0.52 },
  fin: { xLE: -4.35, sweep: 0.28, h0: 0.02, h1: 1.42, chord: [1.10, 0.72], area: 1.29, a: 2.75, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 21.0, elevDown: 16.0, trim: 9, rudder: 28 },
  cockpit: { controls: 'stick', glider: true },
  body: {
    stations: [[2.68, 0.8, 0.50, 0.46], [1.85, 0.8, 0.88, 0.68], [1.00, 0.8, 1.02, 0.72], [0.15, 0.8, 0.96, 0.68], [-0.70, 0.9, 0.66, 0.50], [-1.85, 1.3, 0.36, 0.29], [-3.25, 1.3, 0.27, 0.22], [-4.65, 1.3, 0.24, 0.16]],
    munkYaw: 0.52, munkPitch: 0.46, cda: 0.022,
  },
  parts: [{ r: [-0.20, 0, 0.48], cda: 0.009, gear: true }],
  gear: {
    rest: 0.58, restPitch: -0.020, retractable: true,
    contacts: [
      { name: 'nose', r: [2.05, 0, 0.52], k: 58000, c: 2500, wheel: true },
      { name: 'main', r: [-0.20, 0, 0.62], k: 95000, c: 6500, wheel: true, retract: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.95, 0, 0.32], k: 40000, c: 2000, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -10.0, -0.72], k: 28000, c: 2800 },
      { name: 'tipR', r: [0.0, 10.0, -0.72], k: 28000, c: 2800 },
      { name: 'belly', r: [0.95, 0, 0.44], k: 60000, c: 6000 },
      { name: 'fin', r: [-5.30, 0, -1.46], k: 60000, c: 6000 },
    ],
  },
  engine: null, prop: null,
  limits: { vne: 151, vno: 108, vfe: 97, vs0: 41, vs1: 44 },
  handbook: {
    source: 'Schempp-Hirth Arcus flight manual, 20 m two-seat',
    vs1Kcas: [44, 4], glide: { kias: 60, ratio: [50, 4.5] }, landing: { kias: 54, flarePitch: 3.2 },
  },
};
