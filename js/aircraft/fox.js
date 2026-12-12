// MDM-1 Fox, 14 m Unlimited Aerobatic two-seat glider (+9G / -6G).
//
// Span 14.00 m, wing area 12.38 sq m (AR 15.83), empty mass 350 kg, max mass 530 kg,
// fixed monowheel, high-authority ailerons for crisp snaps & rolls.
// Best glide 28:1 at 105 km/h, Vne 282 km/h (152 kt).
export default {
  id: 'fox', name: 'MDM-1 Fox', role: '14 m Unlimited Aerobatic · ±9G', power: '28:1 · 14 m Aerobatic',
  polar: { vBestKmh: 105, ldMax: 28, minSink: 0.90, vMinSinkKmh: 85 },
  hooks: { nose: [2.25, 0, 0.10], belly: [0.18, 0, 0.50] },
  mass: { empty: 350, max: 530, payload: 150, fuel: 0, fuelMax: 0, ballastMax: 0 },
  inertia: { Ixx: 1220, Iyy: 1180, Izz: 2240 },
  wing: {
    span: 14.0, area: 12.38, x: 0.04, z: -0.10, strips: 40,
    chord: [[0, 1.15], [4.2, 0.92], [7.0, 0.54]],
    twist: [[0, 0.5], [7.0, 0.0]],
    dihedral: 2.0, dihedralEff: 2.0,
    section: { slope: 1.0, alpha0: -1.5, clmax: [1.38, 1.32], clmin: 1.15, sep: 0.25, cd0: 0.0078, k: 0.0055, clmd: 0.45, cm0: -0.04 },
    aileron: { y0: 3.1, y1: 6.85, tau: 0.52, up: 30.0, down: 18.0 },
    spoiler: { y0: 1.9, y1: 3.05, dAlpha0: 5.5, dCd: 0.50, dClmax: 0.6 },
  },
  htail: { xLE: -3.95, sweep: 0.08, z: -1.18, halfSpan: 1.40, chord: [0.68, 0.48], area: 1.62, incidence: 0, e: 0.86, slope: 0.96, clmax: 1.2, tau: 0.55 },
  fin: { xLE: -3.65, sweep: 0.26, h0: 0.02, h1: 1.22, chord: [1.08, 0.72], area: 1.10, a: 2.6, clmax: 1.25, tau: 0.58 },
  controls: { elevUp: 26.0, elevDown: 22.0, trim: 11, rudder: 32 },
  cockpit: { controls: 'stick', glider: true },
  body: {
    stations: [[2.30, 0.8, 0.48, 0.46], [1.55, 0.8, 0.88, 0.68], [0.80, 0.8, 1.00, 0.72], [0.05, 0.8, 0.94, 0.68], [-0.70, 0.8, 0.68, 0.50], [-1.75, 1.3, 0.38, 0.30], [-2.95, 1.3, 0.28, 0.22], [-3.95, 1.3, 0.26, 0.18]],
    munkYaw: 0.60, munkPitch: 0.52, cda: 0.036,
  },
  parts: [{ r: [-0.22, 0, 0.48], cda: 0.010 }],
  gear: {
    rest: 0.56, restPitch: -0.022,
    contacts: [
      { name: 'nose', r: [1.80, 0, 0.52], k: 60000, c: 2500, wheel: true },
      { name: 'main', r: [-0.22, 0, 0.62], k: 95000, c: 6500, wheel: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.25, 0, 0.32], k: 40000, c: 2000, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -7.0, -0.35], k: 30000, c: 3000 },
      { name: 'tipR', r: [0.0, 7.0, -0.35], k: 30000, c: 3000 },
      { name: 'belly', r: [0.85, 0, 0.44], k: 60000, c: 6000 },
      { name: 'fin', r: [-4.55, 0, -1.26], k: 60000, c: 6000 },
    ],
  },
  engine: null, prop: null,
  limits: { vne: 152, vno: 118, vs0: 44, vs1: 45 },
  handbook: {
    source: 'MDM-1 Fox Unlimited Aerobatic glider manual',
    vs1Kcas: [45, 4], glide: { kias: 57, ratio: [28, 3] }, landing: { kias: 54, flarePitch: 3.5 },
  },
};
