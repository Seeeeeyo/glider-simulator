// Schempp-Hirth Discus-2b, 15 m Standard Class racing sailplane.
//
// Span 15.00 m, wing area 10.16 sq m (AR 22.2), empty mass 252 kg, max mass 525 kg
// (up to 180 kg jettisonable water ballast), retractable monowheel, no flaps.
// Best glide at 95 km/h (330 kg) or 120 km/h (525 kg), Vne 250 km/h (135 kt).
export default {
  id: 'discus2', name: 'Schempp-Hirth Discus-2b', role: '15 m Standard Class · 43:1', power: '43:1 · 15 m',
  polar: { refMass: 330, vBestKmh: 95, ldMax: 43, minSink: 0.58, vMinSinkKmh: 80 },
  hooks: { nose: [1.98, 0, 0.08], belly: [0.16, 0, 0.44] },
  mass: { empty: 252, max: 525, payload: 95, fuel: 0, fuelMax: 0, ballastMax: 180 },
  inertia: { Ixx: 1480, Iyy: 860, Izz: 2210 },
  wing: {
    span: 15.0, area: 10.16, x: 0.04, z: -0.06, strips: 40,
    chord: [[0, 0.88], [3.6, 0.74], [6.2, 0.52], [7.5, 0.28]],
    twist: [[0, 1.5], [7.5, 0.0]],
    dihedral: [[0, 3.5], [6.2, 4.8], [7.5, 16]],
    dihedralEff: 4.0,
    section: { slope: 1.01, alpha0: -3.2, clmax: [1.44, 1.38], clmin: 0.85, sep: 0.25, cd0: 0.0056, k: 0.0042, clmd: 0.56, cm0: -0.08 },
    aileron: { y0: 4.2, y1: 7.35, tau: 0.45, up: 25.0, down: 12.0 },
    spoiler: { y0: 2.1, y1: 3.45, dAlpha0: 5.5, dCd: 0.48, dClmax: 0.6 },
  },
  htail: { xLE: -3.95, sweep: 0.10, z: -1.16, halfSpan: 1.18, chord: [0.50, 0.34], area: 0.99, incidence: -0.3, e: 0.88, slope: 0.96, clmax: 1.15, tau: 0.52 },
  fin: { xLE: -3.70, sweep: 0.26, h0: 0.02, h1: 1.16, chord: [0.92, 0.58], area: 0.87, a: 2.7, clmax: 1.2, tau: 0.55 },
  controls: { elevUp: 21.5, elevDown: 16.0, trim: 9, rudder: 28 },
  cockpit: { controls: 'stick', glider: true, singleSeat: true },
  body: {
    stations: [[2.02, 0.7, 0.40, 0.38], [1.35, 0.7, 0.74, 0.58], [0.65, 0.7, 0.82, 0.60], [0.02, 0.7, 0.76, 0.56], [-0.70, 0.8, 0.50, 0.38], [-1.70, 1.2, 0.28, 0.23], [-2.85, 1.2, 0.22, 0.18], [-3.90, 1.1, 0.19, 0.14]],
    munkYaw: 0.44, munkPitch: 0.38, cda: 0.018,
  },
  parts: [{ r: [-0.08, 0, 0.42], cda: 0.008, gear: true }],
  gear: {
    rest: 0.48, restPitch: -0.015, retractable: true,
    contacts: [
      { name: 'nose', r: [1.50, 0, 0.42], k: 50000, c: 2200, wheel: true },
      { name: 'main', r: [-0.08, 0, 0.52], k: 85000, c: 5800, wheel: true, retract: true, brake: 'L' },
      { name: 'tailwheel', r: [-4.05, 0, 0.26], k: 36000, c: 1800, wheel: true, steer: -0.65 },
      { name: 'tipL', r: [0.0, -7.5, -0.56], k: 26000, c: 2600 },
      { name: 'tipR', r: [0.0, 7.5, -0.56], k: 26000, c: 2600 },
      { name: 'belly', r: [0.30, 0, 0.36], k: 60000, c: 6000 },
      { name: 'fin', r: [-4.25, 0, -1.20], k: 50000, c: 5000 },
    ],
  },
  engine: null, prop: null,
  limits: { vne: 135, vno: 100, vs0: 38, vs1: 40 },
  handbook: {
    source: 'Schempp-Hirth Discus-2b flight manual, 15 m Standard Class',
    // https://static1.squarespace.com/static/581f5f9129687f6b1d73b1e8/t/5913c8e86a49634ba558757c/1494468864447/Discus2FlightManual.pdf
    // Flight manual §§5.2.2 and 5.3.2, clean, 525 kg. Stall table uses indicated airspeed.
    vs1Kias: [43, 4], glide: { kias: 65, ratio: [43, 4] }, landing: { kias: 49, flarePitch: 3.2 },
  },
};
