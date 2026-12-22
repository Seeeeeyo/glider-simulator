// Weather: the real thing, right now, at the airport you chose. Open-Meteo
// gives surface conditions plus wind on pressure levels, so the wind you climb
// through is the forecast wind aloft. Cloud base is the lifting condensation
// level from the temperature/dew-point spread, the way pilots estimate it.
import { KT } from './fdm.js';

const LEVELS = [925, 850, 700, 600, 500];
const HOURLY = [
  'temperature_2m', 'dew_point_2m', 'precipitation', 'snowfall', 'weather_code',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'pressure_msl', 'visibility',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
  'wind_speed_80m', 'wind_direction_80m', 'wind_speed_180m', 'wind_direction_180m',
  ...LEVELS.flatMap((l) => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]),
];

function cloudLayers(elev, tempC, dewC, low, mid, high, precip, code) {
  const lcl = Math.min(2600, Math.max(220, 125 * (tempC - dewC)));
  const storm = code >= 95;
  const base = elev + (precip > 0.2 ? Math.min(lcl, 750) : lcl);
  const thick = storm ? 3400 : precip > 0.2 ? 1850 : low > 0.8 ? 780 : 980 + 820 * low;
  const top = base + thick;
  const midBase = Math.max(top + 700, elev + 3300);
  return {
    low: { base, top, cover: low, density: low > 0.8 ? 0.0068 : 0.0096 },
    mid: { base: midBase, top: midBase + 720, cover: mid * 0.92 },
    high,
  };
}

export async function fetchLive(lat, lon, elev) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}`
    + `&hourly=${HOURLY.join(',')}&wind_speed_unit=ms&forecast_days=1&timezone=GMT`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('weather ' + res.status);
  const j = await res.json();
  const h = j.hourly;
  const nowKey = new Date().toISOString().slice(0, 13) + ':00';
  let i = h.time.indexOf(nowKey);
  if (i < 0) i = Math.min(h.time.length - 1, new Date().getUTCHours());
  const v = (k, d = 0) => (h[k] && h[k][i] != null ? h[k][i] : d);
  const tempC = v('temperature_2m', 15), dewC = v('dew_point_2m', tempC - 6);
  const wind = [
    { alt: elev + 10, dir: v('wind_direction_10m'), spd: v('wind_speed_10m') },
    { alt: elev + 80, dir: v('wind_direction_80m', v('wind_direction_10m')), spd: v('wind_speed_80m', v('wind_speed_10m')) },
    { alt: elev + 180, dir: v('wind_direction_180m', v('wind_direction_10m')), spd: v('wind_speed_180m', v('wind_speed_10m')) },
  ];
  for (const l of LEVELS) {
    const z = v(`geopotential_height_${l}hPa`, null);
    if (z == null || z < elev + 350 || h[`wind_speed_${l}hPa`] == null) continue;
    wind.push({ alt: z, dir: v(`wind_direction_${l}hPa`), spd: v(`wind_speed_${l}hPa`) });
  }
  wind.sort((a, b) => a.alt - b.alt);
  const precip = v('precipitation'), code = v('weather_code');
  const low = v('cloud_cover_low') / 100, mid = v('cloud_cover_mid') / 100, high = v('cloud_cover_high') / 100;
  return {
    source: 'live', code,
    tempC, dewC, qnh: v('pressure_msl', 1013.25),
    vis: Math.max(300, v('visibility', 30000) * (precip > 2 ? 0.6 : 1)),
    precip, snow: v('snowfall') > 0 || (precip > 0 && tempC < 0.5),
    wind, gust: Math.max(v('wind_gusts_10m'), v('wind_speed_10m')),
    clouds: cloudLayers(elev, tempC, dewC, low, mid, high, precip, code),
    convective: low > 0.08 && low < 0.75 ? 0.7 : code >= 95 ? 1.7 : 0.15,
  };
}

export const PRESETS = {
  clear:    { tempC: 20, dewC: 5,  wind: [[10, 250, 3.0], [1500, 265, 6.5], [3000, 275, 11]], gust: 4.0, vis: 120000, low: 0.05, mid: 0,   high: 0.15, precip: 0, convective: 0.85 },
  fair:     { tempC: 23, dewC: 10, wind: [[10, 240, 4.5], [1500, 255, 9.5], [3000, 270, 15]], gust: 6.5, vis: 55000,  low: 0.34, mid: 0.0, high: 0.25, precip: 0, convective: 1.25 },
  overcast: { tempC: 15, dewC: 7.4, wind: [[10, 210, 7.5], [1500, 225, 16], [3000, 240, 24]], gust: 11,  vis: 22000,  low: 0.92, mid: 0.6, high: 0.5,  precip: 0, convective: 0.45 },
  wave:     { tempC: 14, dewC: 3,  wind: [[10, 270, 8.5], [1500, 275, 19], [3500, 280, 29]], gust: 13,  vis: 85000,  low: 0.18, mid: 0.45, high: 0.35, precip: 0, convective: 0.75 },
  storm:    { tempC: 15, dewC: 13, wind: [[10, 190, 11],  [1500, 215, 21], [3000, 235, 29]], gust: 19,  vis: 6000,   low: 1.0,  mid: 0.9, high: 0.8,  precip: 6, convective: 1.7, code: 95 },
};

export function presetWeather(name, elev) {
  const p = PRESETS[name] || PRESETS.fair;
  return {
    source: name, code: p.code || 0,
    tempC: p.tempC - 0.0065 * elev, dewC: p.dewC - 0.002 * elev, qnh: name === 'storm' ? 998 : 1016,
    vis: p.vis, precip: p.precip, snow: false,
    wind: p.wind.map(([a, dir, spd]) => ({ alt: elev + a, dir, spd })), gust: p.gust,
    clouds: cloudLayers(elev, p.tempC - 0.0065 * elev, p.dewC - 0.002 * elev, p.low, p.mid, p.high, p.precip, p.code || 0),
    convective: p.convective,
  };
}

// METAR-style one-liner for the start screen and the HUD.
export function describe(w, elev) {
  const s0 = w.wind[0];
  const kt = Math.round(s0.spd / KT), g = Math.round(w.gust / KT);
  const wind = kt < 2 ? 'calm' : `${String(Math.round(s0.dir / 10) * 10 % 360 || 360).padStart(3, '0')}° ${kt}${g > kt + 4 ? ' G' + g : ''} kt`;
  const c = w.clouds.low.cover;
  const oktas = c < 0.06 ? null : c < 0.3 ? 'few' : c < 0.55 ? 'scattered' : c < 0.9 ? 'broken' : 'overcast';
  const base = Math.round((w.clouds.low.base - elev) / 0.3048 / 100) * 100;
  const sky = oktas ? `${oktas} ${base} ft` : w.clouds.mid.cover > 0.4 ? 'high cloud' : 'clear';
  const vis = w.vis >= 10000 ? '10 km+' : (w.vis / 1000).toFixed(1) + ' km';
  const wx = w.precip > 0.1 ? (w.snow ? ' · snow' : ' · rain') : '';
  return `${wind} · ${sky} · ${vis} · ${Math.round(w.tempC)}°C · ${Math.round(w.qnh)} hPa${wx}`;
}

function gauss() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// The air the flight model flies through: real pressure and temperature, the
// wind profile, orographic lift off the real terrain, and turbulence.
export class Air {
  constructor() {
    this.terrain = null;
    this.thermals = null;        // optional ThermalField from soaring.js
    this.elev = 0;
    this.w = presetWeather('fair', 0);
    this.out = { n: 0, e: 0, d: 0, gu: 0, gv: 0, gw: 0, gp: 0, gq: 0, gr: 0 };
    this.sigma = 0;
    this.ridgeLift = 0;
    this.thermalLift = 0;
    this.waveLift = 0;
    this.totalLift = 0;
    this.hold = null;            // a fixed ground level while the fine terrain is still streaming in
    this.ground = (n, e) => (this.hold !== null ? this.hold : this.terrain ? this.terrain.heightAt(e, n) : this.elev);
    this.atmosphere = (alt) => {
      const p = this.w.qnh * 100 * Math.pow(Math.max(0.2, 1 - 0.0065 * alt / 288.15), 5.25588);
      const T = this.w.tempC + 273.15 + 0.0065 * (this.elev - alt);
      this._atm.T = T; this._atm.p = p; this._atm.rho = p / (287.053 * T);
      return this._atm;
    };
    this._atm = { T: 288, p: 101325, rho: 1.225 };
    this.wind = () => this.out;
    this._mean = { n: 0, e: 0, spd: 0, dir: 0 };
  }
  set(weather, elev) { this.w = weather; this.elev = elev; }

  // mean wind vector at an altitude (the direction the air is moving)
  meanWind(alt) {
    const L = this.w.wind;
    let a = L[0], b = L[L.length - 1], t = 0;
    if (alt <= a.alt) { b = a; } else if (alt >= b.alt) { a = b; } else {
      for (let i = 1; i < L.length; i++) if (alt <= L[i].alt) { a = L[i - 1]; b = L[i]; t = (alt - a.alt) / (b.alt - a.alt); break; }
    }
    const rad = Math.PI / 180;
    const n = -(a.spd * Math.cos(a.dir * rad)) * (1 - t) - (b.spd * Math.cos(b.dir * rad)) * t;
    const e = -(a.spd * Math.sin(a.dir * rad)) * (1 - t) - (b.spd * Math.sin(b.dir * rad)) * t;
    const m = this._mean;
    m.n = n; m.e = e; m.spd = Math.hypot(n, e); m.dir = (Math.atan2(-e, -n) / rad + 360) % 360;
    return m;
  }

  // Trapped lee wave, after linear theory: every piece of high ground upwind sets off a train of
  // standing waves, so the response is the upwind terrain profile folded with a damped cosine.
  // Air falls off the back of the ridge, then rises half a wavelength downwind and again each
  // wavelength after. The pattern uses one wind, near ridge height, so bars stand still over
  // the ground and stay vertical as you climb.
  leeWave(n, e, alt, gh) {
    const m = this.meanWind(this.elev + 2500);
    const strength = Math.max(0, Math.min(1, (m.spd - 12) / 6));
    const low = Math.max(0, Math.min(1, (alt - gh - 250) / 900));
    if (strength === 0 || low === 0) return 0;
    const un = m.n / m.spd, ue = m.e / m.spd, spd = m.spd;
    const k = 2 * Math.PI / Math.max(4200, spd * 340); // wavelength ~5-9 km
    const DS = 500, N = 32, h = this._waveH || (this._waveH = new Float64Array(N));
    let sw = 0, sh = 0;
    for (let i = 0; i < N; i++) {
      const s = (i + 0.5) * DS;
      const w = (1 - Math.exp(-s / 700)) * Math.exp(-s / 9000) * Math.min(1, (N - i) / 8);
      h[i] = this.terrain.heightAt(e - ue * s, n - un * s);
      sw += w; sh += w * h[i];
    }
    const mean = sh / sw; // a plateau of any height makes no wave
    let r = 0;
    for (let i = 0; i < N; i++) {
      const s = (i + 0.5) * DS;
      const w = (1 - Math.exp(-s / 700)) * Math.exp(-s / 9000) * Math.min(1, (N - i) / 8);
      r -= w * (h[i] - mean) * Math.cos(k * s) * DS;
    }
    const top = this.elev + 5000;
    const env = strength * low * low * (3 - 2 * low) * (alt > top ? Math.exp(-(alt - top) / 2500) : 1);
    return 5 * Math.tanh(r * k * spd / 24000) * env;
  }

  update(dt, fm, simTime = 0) {
    const o = this.out, w = this.w;
    const alt = -fm.pos[2], agl = Math.max(fm.out.agl, 0);
    const n = fm.pos[0], e = fm.pos[1];
    const gh = this.ground(n, e);
    const m = this.meanWind(alt);
    // surface layer: wind falls off logarithmically in the lowest 35 m AGL (realistic approach wind gradient)
    const shear = agl < 35 ? Math.log((Math.max(agl, 0.3) + 0.05) / 0.05) / Math.log(35.05 / 0.05) : 1;
    o.n = m.n * shear; o.e = m.e * shear;

    // 1. Orographic ridge lift + mountain lee wave off the real DEM terrain
    let ridge = 0, wave = 0;
    if (this.terrain && m.spd > 0.5) {
      if (agl < 2600) {
        const s = 160;
        const dhdn = (this.terrain.heightAt(e, n + s) - this.terrain.heightAt(e, n - s)) / (2 * s);
        const dhde = (this.terrain.heightAt(e + s, n) - this.terrain.heightAt(e - s, n)) / (2 * s);
        ridge = Math.max(-6.5, Math.min(6.5, (m.n * dhdn + m.e * dhde) * 1.15)) * Math.exp(-agl / 520) * Math.min(1, agl / 12);
      }
    }
    if (this.terrain) wave = this.leeWave(n, e, alt, gh);

    // 2. Convective thermal plumes + spanwise wing-lifting roll shear
    let thermal = 0, spanRoll = 0;
    if (this.thermals && !fm.out.onGround) {
      thermal = this.thermals.sample(n, e, alt, gh, this, simTime);
      const hdg = fm.out.heading || 0;
      const rightN = -Math.sin(hdg), rightE = Math.cos(hdg);
      spanRoll = this.thermals.rollShear(n, e, alt, gh, this, simTime, rightN, rightE, fm.def.wing.span);
    }

    this.ridgeLift = ridge;
    this.waveLift = wave;
    this.thermalLift = thermal;
    const lift = Math.max(-7.5, Math.min(9.5, ridge + wave + thermal));
    this.totalLift = lift;
    o.d = -lift;

    // turbulence intensity: mechanical near the ground, gusts, convection, thermal core edge, cloud
    const s10 = w.wind[0].spd;
    const c = w.clouds.low;
    const inCloud = alt > c.base && alt < c.top ? c.cover : 0;
    const belowBase = alt < c.base ? 1 : Math.exp(-(alt - c.base) / 600);
    const rotor = ridge < -1.1 && agl < 750 && m.spd > 6.5 ? Math.min(2.2, (-ridge - 1.1) * 0.45 * (m.spd / 12)) : 0;
    const sigma = 0.06 * s10 * Math.exp(-agl / 700)
      + 0.26 * Math.max(0, w.gust - s10) * Math.exp(-agl / 1100)
      + 0.35 * w.convective * belowBase * Math.min(1, agl / 120)
      + inCloud * (0.35 + 0.6 * w.convective)
      + Math.abs(ridge) * 0.20
      + rotor
      + Math.abs(spanRoll) * 1.2;
    this.sigma = sigma;
    const V = Math.max(fm.out.tas, 15);
    const ou = (g, tau, sd) => g + (-g / tau) * dt + sd * Math.sqrt(2 * dt / tau) * gauss();
    o.gu = ou(o.gu, 260 / V, sigma);
    o.gv = ou(o.gv, 260 / V, sigma);
    o.gw = ou(o.gw, 150 / V, sigma * 0.75);
    this._gpTurb = ou(this._gpTurb || 0, 0.5, sigma * 0.09);
    o.gp = this._gpTurb + spanRoll;
    o.gq = ou(o.gq, 0.6, sigma * 0.035);
    o.gr = ou(o.gr, 0.8, sigma * 0.03);
    if (fm.out.onGround && fm.out.gs < 1) { o.gp = o.gq = o.gr = 0; }
  }
}
