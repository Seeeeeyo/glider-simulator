// World soaring capitals + any ICAO airport + any mountain, valley, city, or
// lat/lon coordinate on Earth. Runway thresholds, elevations and widths come
// from OurAirports open data (public domain), with Open-Meteo geocoding for
// free-flight locations anywhere in the world.
import * as THREE from '../vendor/three.module.js';

const FT = 0.3048;
const RUNWAYS_URL = 'https://davidmegginson.github.io/ourairports-data/runways.csv';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Sixteen iconic world soaring sites: alpine valleys, wave capitals, ridge corridors, and flatland thermal meccas.
export const AIRPORTS = [
  { id: 'LSGS', name: 'Sion', where: 'Valais · Swiss Alps', lat: 46.2196, lon: 7.3267, elev: 482, hdg: 67, len: 2000, tag: 'Ridge & Thermal' },
  { id: 'LOWI', name: 'Innsbruck', where: 'Tyrol · Austria', lat: 47.2602, lon: 11.3439, elev: 581, hdg: 79, len: 2000, tag: 'Nordkette & Foehn' },
  { id: 'LFNS', name: 'Sisteron', where: 'Haute-Provence · France', lat: 44.2872, lon: 5.9283, elev: 541, hdg: 356, len: 920, tag: 'Southern Alps' },
  { id: 'LFMF', name: 'Fayence', where: 'Var · Provence', lat: 43.6083, lon: 6.6989, elev: 225, hdg: 97, len: 830, tag: 'Classic Soaring' },
  { id: 'LSZS', name: 'Samedan', where: 'Engadin · Switzerland', lat: 46.5341, lon: 9.8841, elev: 1707, hdg: 30, len: 1800, tag: 'High Alpine' },
  { id: 'LFHZ', name: 'Sallanches · Mont Blanc', where: 'Haute-Savoie · France', lat: 45.9219, lon: 6.6383, elev: 535, hdg: 348, len: 800, tag: 'Glacier Soaring' },
  { id: 'EDER', name: 'Wasserkuppe', where: 'Rhön · Germany', lat: 50.4983, lon: 9.9489, elev: 902, hdg: 60, len: 670, tag: 'Historic Cradle' },
  { id: 'KMEV', name: 'Minden-Tahoe', where: 'Sierra Nevada · USA', lat: 39.0005, lon: -119.7511, elev: 1439, hdg: 340, len: 2255, tag: 'Sierra Wave' },
  { id: 'KBDU', name: 'Boulder', where: 'Front Range · Colorado', lat: 40.0394, lon: -105.2258, elev: 1612, hdg: 80, len: 1250, tag: 'Rocky Mountains' },
  { id: 'KRVL', name: 'Mifflin County', where: 'Appalachians · USA', lat: 40.6774, lon: -77.6268, elev: 249, hdg: 57, len: 1524, tag: 'Endless Ridges' },
  { id: 'NZOA', name: 'Omarama', where: 'Southern Alps · NZ', lat: -44.4867, lon: 169.9850, elev: 420, hdg: 295, len: 1380, tag: 'Wave Capital' },
  { id: 'NZQN', name: 'Queenstown', where: 'Otago · New Zealand', lat: -45.0211, lon: 168.7392, elev: 357, hdg: 55, len: 1890, tag: 'Remarkables' },
  { id: 'FYBW', name: 'Bitterwasser', where: 'Kalahari · Namibia', lat: -23.8594, lon: 17.9942, elev: 1250, hdg: 90, len: 1800, tag: '5000m Cloudbase' },
  { id: 'YTOC', name: 'Tocumwal', where: 'Riverina · Australia', lat: -35.8114, lon: 145.6042, elev: 114, hdg: 90, len: 1450, tag: 'Flatland XC' },
  { id: 'KTEX', name: 'Telluride', where: 'San Juan · Colorado', lat: 37.9538, lon: -107.9085, elev: 2767, hdg: 95, len: 2100, tag: 'High Altitude' },
  { id: 'KSEZ', name: 'Sedona', where: 'Red Rocks · Arizona', lat: 34.8486, lon: -111.7884, elev: 1472, hdg: 32, len: 1564, tag: 'Canyon Thermals' },
];

let table = null, spatial = null, loading = null;
function parseCsv(text) {
  const map = new Map();
  const list = [];
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const row = lines[i];
    if (!row) continue;
    const f = [];
    let cur = '', q = false;
    for (let k = 0; k < row.length; k++) {
      const ch = row[k];
      if (ch === '"') q = !q; else if (ch === ',' && !q) { f.push(cur); cur = ''; } else cur += ch;
    }
    f.push(cur);
    if (f[7] === '1' || f[9] === '' || f[10] === '' || f[15] === '' || f[16] === '') continue;
    const num = (s) => (s === '' ? null : Number(s));
    const rw = {
      length: num(f[3]) * FT, width: (num(f[4]) || 60) * FT, surface: f[5], lighted: f[6] === '1',
      le: { id: f[8], lat: num(f[9]), lon: num(f[10]), elev: f[11] === '' ? null : num(f[11]) * FT },
      he: { id: f[14], lat: num(f[15]), lon: num(f[16]), elev: f[17] === '' ? null : num(f[17]) * FT },
    };
    const ident = f[2];
    if (!map.has(ident)) {
      map.set(ident, []);
      list.push({ id: ident, lat: (rw.le.lat + rw.he.lat) * 0.5, lon: (rw.le.lon + rw.he.lon) * 0.5 });
    }
    map.get(ident).push(rw);
  }
  spatial = list;
  return map;
}

export function loadRunwayData() {
  if (!loading) {
    loading = fetch(RUNWAYS_URL).then((r) => { if (!r.ok) throw new Error('runways'); return r.text(); })
      .then((t) => { table = parseCsv(t); return table; })
      .catch(() => { table = new Map(); spatial = []; return table; });
  }
  return loading;
}

function syntheticStrip(lat, lon, elev, hdg = 250, len = 950) {
  const rad = Math.PI / 180, R = 6371008.8, h = len / 2;
  const dLat = (Math.cos(hdg * rad) * h) / R / rad;
  const dLon = (Math.sin(hdg * rad) * h) / (R * Math.max(0.1, Math.cos(lat * rad))) / rad;
  const n = Math.round(((hdg % 360) + 360) % 360 / 10) || 36;
  return [{
    length: len, width: 32, surface: 'TURF', lighted: false, approximate: true,
    le: { id: String(n).padStart(2, '0'), lat: lat - dLat, lon: lon - dLon, elev },
    he: { id: String(((n + 17) % 36) + 1).padStart(2, '0'), lat: lat + dLat, lon: lon + dLon, elev },
  }];
}

function nearestAirfield(lat, lon, maxKm = 18) {
  if (!spatial || !table) return null;
  const rad = Math.PI / 180, cos = Math.cos(lat * rad);
  let best = null, bestD = maxKm;
  for (let i = 0; i < spatial.length; i++) {
    const a = spatial[i];
    const dy = (a.lat - lat) * 111.32, dx = (a.lon - lon) * 111.32 * cos;
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      const rws = table.get(a.id);
      const longest = rws ? Math.max(...rws.map((r) => r.length)) : 0;
      if (longest >= 450) { bestD = d; best = a.id; }
    }
  }
  return best ? { id: best, distKm: bestD } : null;
}

function buildAirportRecord(ident, known, runways) {
  let lat, lon, elev;
  if (runways && runways.length) {
    const r = runways.slice().sort((a, b) => b.length - a.length)[0];
    lat = (r.le.lat + r.he.lat) / 2; lon = (r.le.lon + r.he.lon) / 2;
    const es = runways.flatMap((x) => [x.le.elev, x.he.elev]).filter((x) => x != null);
    elev = es.length ? es.reduce((a, b) => a + b, 0) / es.length : known ? known.elev : 0;
  } else {
    lat = known.lat; lon = known.lon; elev = known.elev;
    runways = syntheticStrip(lat, lon, elev, known.hdg || 250, known.len || 1000);
  }
  return {
    id: ident,
    name: known ? known.name : ident,
    where: known ? known.where : '',
    lat, lon, elev, runways,
    freeFlight: !!(known && known.freeFlight),
  };
}

// Search world locations (cities, peaks, valleys, landmarks, parks) for live autocomplete or Enter.
export async function searchWorldPlaces(query) {
  const q = query.trim();
  if (q.length < 2) return [];
  let results = [];
  try {
    const res = await fetch(`${GEOCODE_URL}?name=${encodeURIComponent(q)}&count=6&language=en&format=json`);
    if (res.ok) {
      const j = await res.json();
      results = (j.results || []).map((r) => ({
        name: r.name,
        where: [r.admin1, r.country].filter(Boolean).join(' · '),
        lat: r.latitude,
        lon: r.longitude,
        elev: r.elevation != null ? r.elevation : 300,
        code: r.feature_code || '',
      }));
    }
  } catch (err) {}

  // Fallback to OpenStreetMap Nominatim for landmarks, canyons, beaches, parks, or street addresses
  if (results.length < 2) {
    try {
      const nom = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&addressdetails=1`, {
        headers: { Accept: 'application/json' },
      });
      if (nom.ok) {
        const list = await nom.json();
        for (const r of list || []) {
          const lat = Number(r.lat), lon = Number(r.lon);
          if (!Number.isFinite(lat + lon)) continue;
          const parts = (r.display_name || '').split(',').map((s) => s.trim());
          const name = parts[0] || q;
          const where = parts.slice(1, 3).join(' · ') || 'World Location';
          const isPeak = /peak|mountain|volcano|ridge|cliff|glacier/i.test(String(r.type || '') + ' ' + String(r.class || ''));
          results.push({ name, where, lat, lon, elev: 450, code: isPeak ? 'PK' : 'LOC' });
        }
      }
    } catch (err) {}
  }
  return results.slice(0, 6);
}

// Resolve an ICAO code, "lat, lon" pair, or any place name on Earth.
export async function resolveAirport(query) {
  if (!query) return null;
  if (typeof query === 'object' && query.lat != null && query.lon != null) {
    const data = await loadRunwayData();
    const near = nearestAirfield(query.lat, query.lon, 14);
    if (near && data.get(near.id) && query.code !== 'MT' && query.code !== 'PK') {
      const rec = buildAirportRecord(near.id, { name: query.name, where: query.where, elev: query.elev }, data.get(near.id));
      return rec;
    }
    return buildAirportRecord(
      `${query.lat >= 0 ? 'N' : 'S'}${Math.abs(query.lat).toFixed(1)}`,
      { name: query.name, where: query.where || 'Free Flight', lat: query.lat, lon: query.lon, elev: query.elev || 300, hdg: 250, len: 950, freeFlight: query.code === 'MT' || query.code === 'PK' },
      null
    );
  }
  const raw = String(query).trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();

  // 1. Coordinate pair: e.g. "45.976, 7.658"
  const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]), lon = Number(coordMatch[2]);
    if (Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
      await loadRunwayData();
      const near = nearestAirfield(lat, lon, 12);
      if (near && table.get(near.id)) {
        return buildAirportRecord(near.id, { name: `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`, where: `Near ${near.id}`, elev: 300 }, table.get(near.id));
      }
      return buildAirportRecord('GPS', {
        name: `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`,
        where: 'Custom Coordinates', lat, lon, elev: 400, hdg: 250, len: 950, freeFlight: true,
      }, null);
    }
  }

  // 2. Curated soaring site or OurAirports ICAO code (3-4 alphanumeric characters)
  const known = AIRPORTS.find((a) => a.id === upper || a.name.toUpperCase() === upper);
  const data = await loadRunwayData();
  if (known || (/^[A-Z0-9]{3,4}$/.test(upper) && data.has(upper))) {
    const id = known ? known.id : upper;
    const runways = data.get(id) || [];
    return buildAirportRecord(id, known, runways);
  }

  // 3. Worldwide place / mountain / valley / city geocoding
  const places = await searchWorldPlaces(raw);
  if (places.length) return resolveAirport(places[0]);

  return null;
}

// Runways in the local frame, plus the departure end that best faces the wind.
export function layoutRunways(airport, geo) {
  return airport.runways.map((r) => {
    const a = geo.toLocal(r.le.lat, r.le.lon), b = geo.toLocal(r.he.lat, r.he.lon);
    return {
      ...r, e0: a.e, n0: a.n, e1: b.e, n1: b.n,
      elev0: r.le.elev != null ? r.le.elev : airport.elev, elev1: r.he.elev != null ? r.he.elev : airport.elev,
      heading: Math.atan2(b.e - a.e, b.n - a.n),
    };
  });
}
export function pickRunway(runways, windFromDeg, windSpd) {
  let best = null;
  for (const r of runways) {
    for (const end of [0, 1]) {
      const hdg = end === 0 ? r.heading : r.heading + Math.PI;
      const head = windSpd * Math.cos(windFromDeg * Math.PI / 180 - hdg);
      const score = head + r.length / 1000 + (r.lighted ? 0.5 : 0);
      if (!best || score > best.score) {
        best = {
          score, runway: r, heading: (hdg + 2 * Math.PI) % (2 * Math.PI), headwind: head,
          id: end === 0 ? r.le.id : r.he.id,
          e: end === 0 ? r.e0 : r.e1, n: end === 0 ? r.n0 : r.n1,
          elev: end === 0 ? r.elev0 : r.elev1, farElev: end === 0 ? r.elev1 : r.elev0, length: Math.hypot(r.e1 - r.e0, r.n1 - r.n0),
        };
      }
    }
  }
  return best;
}

// Edge lights, threshold bars and a PAPI for paved airfields; grass strips get white boundary markers.
export class RunwayLights {
  constructor(runways) {
    const pos = [], col = [];
    this.papis = [];
    const add = (e, n, u, r, g, b) => { pos.push(e, u, -n); col.push(r, g, b); return pos.length / 3 - 1; };
    for (const rw of runways) {
      const L = Math.hypot(rw.e1 - rw.e0, rw.n1 - rw.n0);
      if (L < 50) continue;
      const ux = (rw.e1 - rw.e0) / L, uy = (rw.n1 - rw.n0) / L, px = uy, py = -ux;
      const hw = rw.width / 2 + 1.5;
      const elev = (s) => rw.elev0 + (rw.elev1 - rw.elev0) * (s / L) + 0.45;
      for (let s = 0; s <= L; s += 60) {
        const amber = s < 600 || s > L - 600 ? 0.55 : 1;
        for (const side of [-1, 1]) add(rw.e0 + ux * s + px * hw * side, rw.n0 + uy * s + py * hw * side, elev(s), 1, 0.92 * (0.6 + 0.4 * amber), 0.75 * amber);
      }
      for (let t = -hw; t <= hw; t += 3) {
        add(rw.e0 + px * t - ux * 3, rw.n0 + py * t - uy * 3, elev(0), 0.15, 1, 0.3);
        add(rw.e1 + px * t + ux * 3, rw.n1 + py * t + uy * 3, elev(L), 0.15, 1, 0.3);
      }
      if (!rw.approximate) {
        for (let s = 60; s <= 420; s += 60) { add(rw.e0 - ux * s, rw.n0 - uy * s, elev(0), 1, 1, 1); add(rw.e1 + ux * s, rw.n1 + uy * s, elev(L), 1, 1, 1); }
        for (const end of [0, 1]) {
          const dir = end === 0 ? 1 : -1;
          const be = (end === 0 ? rw.e0 : rw.e1) + ux * 300 * dir, bn = (end === 0 ? rw.n0 : rw.n1) + uy * 300 * dir;
          const u = elev(end === 0 ? 300 : L - 300);
          const idx = [];
          for (let k = 0; k < 4; k++) {
            const off = -(hw + 15 + k * 9) * dir;
            idx.push(add(be + px * off, bn + py * off, u, 1, 1, 1));
          }
          this.papis.push({ e: be, n: bn, u, idx });
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.color = new THREE.Float32BufferAttribute(col, 3);
    g.setAttribute('color', this.color);
    this.uniforms = { uGain: { value: 1 }, uScale: { value: 1000 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */`
        attribute vec3 color; uniform float uScale; uniform float uGain; varying vec3 vC;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = length(mv.xyz);
          gl_PointSize = clamp(uScale * 0.55 / d, 1.6, 9.0);
          vC = color * uGain * min(1.0, 2600.0 / d + 0.25) * smoothstep(60000.0, 20000.0, d);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vC;
        void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.05, length(q)); gl_FragColor = vec4(vC * a * a, 0.0); }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }
  update(cam, gain, pixelScale) {
    this.points.position.set(-cam.e, -cam.u, cam.n);
    this.uniforms.uGain.value = gain;
    this.uniforms.uScale.value = pixelScale;
    const steps = [2.5, 2.83, 3.17, 3.5];
    for (const p of this.papis) {
      const d = Math.hypot(cam.e - p.e, cam.n - p.n);
      const ang = Math.atan2(cam.u - p.u, d) * 180 / Math.PI;
      for (let k = 0; k < 4; k++) {
        const white = ang > steps[k];
        this.color.setXYZ(p.idx[k], 1.6, white ? 1.6 : 0.08, white ? 1.5 : 0.05);
      }
    }
    this.color.needsUpdate = true;
  }
  dispose() { this.points.geometry.dispose(); this.points.material.dispose(); this.points.parent && this.points.parent.remove(this.points); }
}
