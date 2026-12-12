// Boeing (McDonnell Douglas) F/A-18C Hornet (2x GE F404-GE-402).
//
// Carrier-capable supersonic multirole strike fighter:
//   Span 12.31 m (with wingtip Sidewinder rails), wing area 38.00 sq m (400 sq ft), length 17.07 m,
//   broad Leading-Edge Extensions (LEX) for controlled flight past 35 deg AoA,
//   20-deg outward-canted twin vertical tails, all-moving differential stabilators, dorsal speedbrake,
//   heavy-duty carrier trailing-link landing gear, twin GE F404-GE-402 afterburning turbofans
//   (2 x 48.9 kN = 97.8 kN dry military, 2 x 78.7 kN = 157.4 kN full afterburner), Mach 1.8.
export default {
  id: 'fa18', name: 'F/A-18C Hornet', role: 'Carrier Strike Fighter · Twin Tail', power: '157 kN AB · Mach 1.8',
  mass: { empty: 10433, max: 18500, payload: 220, fuel: 3600, fuelMax: 4926 },
  inertia: { Ixx: 23000, Iyy: 151000, Izz: 169000 },
  machCrit: 0.87,
  waveDrag: 1.15,
  speedbrake: { cda: 1.10 },
  fbw: { maxG: 7.5, minG: -3.0, qRef: 18500, pitchDamper: 0.36, rollDamper: 0.15, yawDamper: 0.60, yawBeta: 0.85 },
  wing: {
    span: 12.31, area: 38.00, x: -0.10, z: -0.08, strips: 40,
    chord: [[0, 4.45], [1.65, 3.85], [6.155, 1.68]],
    twist: [[0, 0.5], [6.155, -1.5]],
    dihedral: -3.0, dihedralEff: 0.8,
    section: { slope: 0.86, alpha0: -0.6, clmax: [1.72, 1.54], clmin: 1.25, sep: 0.42, cd0: 0.0068, k: 0.015, clmd: 0.10, cm0: -0.015 },
    flap: { y0: 1.05, y1: 4.10, dAlpha0: 14, dClmax: 0.78, dCd: 0.058, dCm: 0.08, time: 3.0, detents: [0, 30, 45], max: 45 },
    aileron: { y0: 4.12, y1: 5.85, tau: 0.52, up: 25, down: 25 },
  },
  htail: { xLE: -5.95, sweep: 0.92, z: 0.12, halfSpan: 3.29, chord: [2.25, 0.72], area: 8.18, incidence: 0, e: 0.82, slope: 0.84, clmax: 1.38, tau: 1.0 },
  fin: { xLE: -4.25, sweep: 0.85, h0: 0.25, h1: 2.65, chord: [2.40, 1.05], area: 9.68, twin: 1.28, cant: 20, a: 2.25, clmax: 1.28, tau: 0.52 },
  controls: { elevUp: 24, elevDown: 24, trim: 10, rudder: 30 },
  cockpit: { controls: 'stick', jet: true, singleSeat: true },
  body: {
    stations: [[6.6, 2.0, 0.78, 0.88], [4.4, 2.0, 1.38, 1.35], [2.2, 2.0, 1.55, 1.65], [0.0, 2.0, 1.48, 1.95], [-2.2, 2.0, 1.42, 1.90], [-4.4, 2.0, 1.35, 1.78], [-6.2, 1.8, 1.20, 1.62], [-7.6, 1.2, 0.98, 1.48]],
    munkYaw: 5.5, munkPitch: 4.6, cda: 0.44,
  },
  parts: [
    { r: [3.2, 0, 1.35], cda: 0.20, gear: true },
    { r: [-0.95, -1.55, 1.35], cda: 0.26, gear: true },
    { r: [-0.95, 1.55, 1.35], cda: 0.26, gear: true },
  ],
  gear: {
    retractable: true, time: 5.0, rest: 1.64, restPitch: 0.032, maxSink: 7.4, maxLoadG: 5.0,
    contacts: [
      { name: 'nose', r: [3.35, 0, 1.74], k: 240000, c: 30000, wheel: true, steer: 1, retract: true },
      { name: 'left', r: [-0.95, -1.55, 1.66], k: 460000, c: 54000, wheel: true, brake: 'L', retract: true },
      { name: 'right', r: [-0.95, 1.55, 1.66], k: 460000, c: 54000, wheel: true, brake: 'R', retract: true },
      { name: 'belly', r: [0.5, 0, 0.86], k: 420000, c: 42000 },
      { name: 'tail', r: [-7.5, 0, 0.68], k: 360000, c: 36000 },
      { name: 'tipL', r: [-0.6, -6.15, 0.24], k: 260000, c: 26000 },
      { name: 'tipR', r: [-0.6, 6.15, 0.24], k: 260000, c: 26000 },
      { name: 'fin', r: [-5.8, 0, -2.55], k: 260000, c: 26000 },
    ],
  },
  engine: {
    jet: true,
    thrustMil: 97800,
    thrustAb: 157400,
    abStart: 0.84,
    spoolTau: 0.85,
    idleRpm: 63,
    rpmMax: 100,
    idleFrac: 0.032,
    tsfcMil: 2.28e-5,
    tsfcAb: 5.75e-5,
    machMax: 1.82,
    nozzles: [[-7.55, -0.56, 0.04, 0.40], [-7.55, 0.56, 0.04, 0.40]],
  },
  prop: null,
  limits: { vne: 750, vno: 620, vfe: 250, vs0: 112, vs1: 126 },
  handbook: {
    source: 'NATOPS Flight Manual F/A-18A/B/C/D (A1-F18AC-NFM-000)',
    handlingKias: 310,
    takeoff: { flaps: 0.67, rotateKias: 140, vr: 140 },
    landing: { kias: 134, flaps: 1.0 },
  },
};
