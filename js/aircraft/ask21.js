// Schleicher ASK 21, two-seat glider, 600 kg.
//
// Published: EASA TCDS EASA.A.221 issue 6, ASK 21 maintenance & flight manuals.
// Span 17.00 m, wing area 17.95 sq m, Wortmann FX S 02-196 / FX 60-126, best glide 34:1 at 90 km/h.
export default {
  id: 'ask21', name: 'Schleicher ASK 21', role: '17 m Two-Seat Trainer · 34:1', power: '34:1 · 17 m',
  polar: { vBestKmh: 90, ldMax: 34, minSink: 0.65, vMinSinkKmh: 78 },
  hooks: { nose: [2.52, 0, 0.12], belly: [0.22, 0, 0.56] },
  mass: { empty: 360, max: 600, payload: 170, fuel: 0, fuelMax: 0, ballastMax: 0 },
  inertia: { Ixx: 2098, Iyy: 1510, Izz: 3665 },
  wing: {
    span: 17.0, area: 17.95, x: 0.06, z: -0.15, strips: 40,
    chord: [[0, 1.50], [5.2, 1.00], [8.5, 0.50]],
    twist: [[0, 2.0], [8.5, 0.0]],
    dihedral: 4, dihedralEff: 4,
    section: { slope: 1.0, alpha0: -3.5, clmax: [1.40, 1.36], clmin: 0.8, sep: 0.26, cd0: 0.0065, k: 0.005, clmd: 0.6, cm0: -0.10 },
    aileron: { y0: 5.2, y1: 8.0, tau: 0.42, up: 26.5, down: 10.8 },
    spoiler: { y0: 2.78, y1: 4.13, dAlpha0: 5.3, dCd: 0.46, dClmax: 0.6 },
  },
  htail: { xLE: -4.63, sweep: 0.12, z: -1.40, halfSpan: 1.55, chord: [0.72, 0.52], area: 1.92, incidence: 0, e: 0.85, slope: 0.95, clmax: 1.15, tau: 0.53 },
  fin: { xLE: -4.23, sweep: 0.30, h0: 0.03, h1: 1.40, chord: [1.17, 0.80], area: 1.357, a: 2.66, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 22.5, elevDown: 16.3, trim: 10, rudder: 28 },
  cockpit: { controls: 'stick', glider: true },
  body: {
    stations: [[2.55, 0.8, 0.55, 0.50], [1.75, 0.8, 0.95, 0.72], [0.95, 0.8, 1.10, 0.76], [0.15, 0.8, 1.05, 0.72], [-0.65, 0.8, 0.75, 0.55], [-1.75, 1.4, 0.40, 0.32], [-3.15, 1.4, 0.30, 0.24], [-4.55, 1.4, 0.28, 0.18]],
    munkYaw: 0.65, munkPitch: 0.55, cda: 0.035,
  },
  parts: [
    { r: [-0.27, 0, 0.50], cda: 0.008 }, { r: [2.00, 0, 0.45], cda: 0.004 },
  ],
  gear: {
    rest: 0.61, restPitch: -0.027,
    contacts: [
      { name: 'nose', r: [2.00, 0, 0.57], k: 60000, c: 2500, wheel: true },
      { name: 'main', r: [-0.27, 0, 0.67], k: 90000, c: 6300, wheel: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.90, 0, 0.35], k: 40000, c: 2000, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -8.5, -0.64], k: 30000, c: 3000 },
      { name: 'tipR', r: [0.0, 8.5, -0.64], k: 30000, c: 3000 },
      { name: 'belly', r: [1.0, 0, 0.47], k: 60000, c: 6000 },
      { name: 'fin', r: [-5.3, 0, -1.45], k: 60000, c: 6000 },
    ],
  },
  engine: null,
  prop: null,
  limits: { vne: 151, vno: 97, vs0: 40, vs1: 40 },
  handbook: {
    source: 'ASK 21 flight manual, Schleicher and Jane\'s, sea level, standard day, 600 kg',
    vs1Kcas: [40, 3],
    glide: { kias: 49, ratio: [34, 2.7] },
    landing: { kias: 49, flarePitch: 3.5 },
  },
};
