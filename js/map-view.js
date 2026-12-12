// Live Multiplayer Airspace Map (Web-Mercator slippy-tile canvas overlay):
//   - Displays your own aircraft + all connected multiplayer pilots in real time
//   - Works from local formation zoom (runway/valley, z=15) out to whole-Earth view (z=2)
//   - Supports Full overlay & top-right Mini moving-map (PiP) modes
//   - Shows peer trails, heading vectors, aerotow links, active XC triangle task,
//     world soaring sites, AI traffic, and 1-click Join Wing / Tow Behind actions.

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const R_EARTH = 6371008.8;
const FT = 0.3048;
const KT = 0.514444;
const NM = 1852;
const MAX_LAT = 85.05112878;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export const MAP_LAYERS = {
  dark: {
    id: 'dark',
    label: 'Chart',
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    overlayUrl: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16,
    scrim: 0.0,
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16,
    scrim: 0.24,
  },
  topo: {
    id: 'topo',
    label: 'Topo',
    url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    maxZoom: 15,
    scrim: 0.20,
  },
};

export function latLonToMerc(lat, lon) {
  const cLat = clamp(lat, -MAX_LAT, MAX_LAT);
  const x = (lon + 180) / 360;
  const rad = cLat * D2R;
  const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  return { x, y };
}

export function mercToLatLon(x, y) {
  const lon = ((x % 1) + 1) % 1 * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(y, 0, 1)))) * R2D;
  return { lat, lon };
}

export function haversineM(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * D2R;
  const dLon = (lon2 - lon1) * D2R;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function initialBearingDeg(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * D2R, p2 = lat2 * D2R;
  const dL = (lon2 - lon1) * D2R;
  const y = Math.sin(dL) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dL);
  return ((Math.atan2(y, x) * R2D) + 360) % 360;
}

export function fitBoundsView(points, widthPx, heightPx, padPx = 72) {
  if (!points || !points.length) return { lat: 46.2196, lon: 7.3267, zoom: 11 };
  if (points.length === 1) return { lat: points[0].lat, lon: points[0].lon, zoom: 11.5 };

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of points) {
    const m = latLonToMerc(pt.lat, pt.lon);
    if (m.x < minX) minX = m.x;
    if (m.x > maxX) maxX = m.x;
    if (m.y < minY) minY = m.y;
    if (m.y > maxY) maxY = m.y;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const center = mercToLatLon(cx, cy);

  const spanX = Math.max(maxX - minX, 1e-5);
  const spanY = Math.max(maxY - minY, 1e-5);
  const availW = Math.max(120, widthPx - padPx * 2);
  const availH = Math.max(120, heightPx - padPx * 2);
  const zX = Math.log2(availW / (256 * spanX));
  const zY = Math.log2(availH / (256 * spanY));
  const zoom = clamp(Math.min(zX, zY), 2.0, 14.0);
  return { lat: center.lat, lon: center.lon, zoom };
}

function formatDist(m, metric) {
  if (!Number.isFinite(m)) return '—';
  if (metric) return m < 1000 ? `${Math.round(m)} m` : (m < 100000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`);
  const nm = m / NM;
  return nm < 0.5 ? `${Math.round(m / FT)} ft` : (nm < 100 ? `${nm.toFixed(1)} NM` : `${Math.round(nm)} NM`);
}

function formatAlt(altM, metric) {
  if (!Number.isFinite(altM)) return '—';
  return metric ? `${Math.round(altM)} m` : `${Math.round(altM / FT)} ft`;
}

function formatSpd(iasMs, metric) {
  if (!Number.isFinite(iasMs)) return '—';
  return metric ? `${Math.round(iasMs * 3.6)} km/h` : `${Math.round(iasMs / KT)} kt`;
}

function formatVs(vsMs, metric) {
  if (!Number.isFinite(vsMs)) return '0.0';
  if (metric) return `${vsMs >= 0 ? '+' : ''}${vsMs.toFixed(1)} m/s`;
  const fpm = Math.round(vsMs * 196.85);
  return `${fpm >= 0 ? '+' : ''}${fpm} fpm`;
}

function shortPlaneName(name) {
  return String(name || 'Aircraft').replace(
    /^Schleicher |^Schempp-Hirth |^Jonker |^Piper |^Cessna |^Diamond |^Cirrus |^Robin |^Dassault |^Lockheed Martin |^McDonnell Douglas |^General Dynamics |^Extra /,
    '',
  );
}

function drawAircraftIcon(ctx, x, y, hdgRad, kind, fill, stroke, scale = 1, selected = false) {
  ctx.save();
  ctx.translate(x, y);

  if (selected) {
    ctx.beginPath();
    ctx.arc(0, 0, 18 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = fill;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.rotate(hdgRad);
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';

  ctx.beginPath();
  if (kind === 'jet') {
    // Swept fighter delta silhouette
    ctx.moveTo(0, -11 * scale);
    ctx.lineTo(2.4 * scale, -3 * scale);
    ctx.lineTo(9.5 * scale, 4.5 * scale);
    ctx.lineTo(9.5 * scale, 6.5 * scale);
    ctx.lineTo(2.4 * scale, 4.2 * scale);
    ctx.lineTo(4.2 * scale, 9.5 * scale);
    ctx.lineTo(0, 8 * scale);
    ctx.lineTo(-4.2 * scale, 9.5 * scale);
    ctx.lineTo(-2.4 * scale, 4.2 * scale);
    ctx.lineTo(-9.5 * scale, 6.5 * scale);
    ctx.lineTo(-9.5 * scale, 4.5 * scale);
    ctx.lineTo(-2.4 * scale, -3 * scale);
  } else if (kind === 'ga') {
    // General aviation / towplane silhouette
    ctx.moveTo(0, -10 * scale);
    ctx.lineTo(1.8 * scale, -3.5 * scale);
    ctx.lineTo(10 * scale, -1.5 * scale);
    ctx.lineTo(10 * scale, 1.2 * scale);
    ctx.lineTo(1.6 * scale, 0.8 * scale);
    ctx.lineTo(1.2 * scale, 7.2 * scale);
    ctx.lineTo(4.6 * scale, 8.8 * scale);
    ctx.lineTo(4.6 * scale, 10.2 * scale);
    ctx.lineTo(0, 9.4 * scale);
    ctx.lineTo(-4.6 * scale, 10.2 * scale);
    ctx.lineTo(-4.6 * scale, 8.8 * scale);
    ctx.lineTo(-1.2 * scale, 7.2 * scale);
    ctx.lineTo(-1.6 * scale, 0.8 * scale);
    ctx.lineTo(-10 * scale, 1.2 * scale);
    ctx.lineTo(-10 * scale, -1.5 * scale);
    ctx.lineTo(-1.8 * scale, -3.5 * scale);
  } else {
    // High-aspect sailplane silhouette
    ctx.moveTo(0, -10.5 * scale);
    ctx.lineTo(1.3 * scale, -2.2 * scale);
    ctx.lineTo(13.5 * scale, -1.2 * scale);
    ctx.lineTo(13.5 * scale, 0.9 * scale);
    ctx.lineTo(1.2 * scale, 0.6 * scale);
    ctx.lineTo(0.8 * scale, 8.2 * scale);
    ctx.lineTo(4.2 * scale, 9.2 * scale);
    ctx.lineTo(4.2 * scale, 10.4 * scale);
    ctx.lineTo(0, 9.8 * scale);
    ctx.lineTo(-4.2 * scale, 10.4 * scale);
    ctx.lineTo(-4.2 * scale, 9.2 * scale);
    ctx.lineTo(-0.8 * scale, 8.2 * scale);
    ctx.lineTo(-1.2 * scale, 0.6 * scale);
    ctx.lineTo(-13.5 * scale, 0.9 * scale);
    ctx.lineTo(-13.5 * scale, -1.2 * scale);
    ctx.lineTo(-1.3 * scale, -2.2 * scale);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function aircraftKind(def) {
  if (!def || !def.engine) return 'glider';
  return def.engine.jet ? 'jet' : 'ga';
}

export class AirspaceMap {
  constructor(opts = {}) {
    this.el = opts.container || null;
    this.canvas = opts.canvas || null;
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.airports = opts.airports || [];
    this.onJoinWing = opts.onJoinWing || null;
    this.onTowBehind = opts.onTowBehind || null;
    this.onFlyToAirport = opts.onFlyToAirport || null;
    this.onClose = opts.onClose || null;

    this.open = false;
    this.mini = false;
    this.layerId = 'dark';
    try {
      const savedLayer = localStorage.getItem('glider.mapLayer');
      if (savedLayer && MAP_LAYERS[savedLayer]) this.layerId = savedLayer;
    } catch {}

    // Camera state in WGS-84
    this.centerLat = 46.2196;
    this.centerLon = 7.3267;
    this.zoom = 11.2;
    this.followMode = 'self'; // 'self' | 'peer' | 'free'
    this.selectedPeerId = null;

    // Tile cache (LRU)
    this.tiles = new Map();
    this.maxTiles = 512;
    this._zoomSettleUntil = 0;
    this._warmedLayers = new Set();

    // Trail history in WGS-84
    this.selfTrail = [];
    this.peerTrails = new Map();
    this._trailSampleAcc = 0;

    // Screen hitboxes from last draw
    this._peerHits = [];
    this._airportHits = [];

    // Pointer pan state
    this._drag = null;
    this._lastCtx = null;
    this._uiAcc = 0;

    if (this.canvas) this._bindCanvasEvents();
  }

  _bindCanvasEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      const rect = c.getBoundingClientRect();
      this._drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
        localX: e.clientX - rect.left,
        localY: e.clientY - rect.top,
      };
    });

    c.addEventListener('pointermove', (e) => {
      const rect = c.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;

      if (this._drag && this._drag.id === e.pointerId) {
        const dx = e.clientX - this._drag.lastX;
        const dy = e.clientY - this._drag.lastY;
        if (Math.hypot(e.clientX - this._drag.startX, e.clientY - this._drag.startY) > 4) {
          this._drag.moved = true;
        }
        if (this._drag.moved) {
          this._drag.lastX = e.clientX;
          this._drag.lastY = e.clientY;
          this.followMode = 'free';
          const worldPx = 256 * Math.pow(2, this.zoom);
          const m = latLonToMerc(this.centerLat, this.centerLon);
          const nx = m.x - dx / worldPx;
          const ny = clamp(m.y - dy / worldPx, 0.02, 0.98);
          const ll = mercToLatLon(nx, ny);
          this.centerLat = ll.lat;
          this.centerLon = ll.lon;
        }
        return;
      }

      // Hover cursor
      const hit = this._hitTest(lx, ly);
      c.style.cursor = hit ? 'pointer' : 'grab';
    });

    const endDrag = (e) => {
      if (!this._drag || this._drag.id !== e.pointerId) return;
      const wasClick = !this._drag.moved;
      const rect = c.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      this._drag = null;

      if (wasClick) {
        const hit = this._hitTest(lx, ly);
        if (hit && hit.kind === 'peer') {
          this.selectPeer(hit.id, false);
        } else if (hit && hit.kind === 'airport') {
          if (this.onFlyToAirport && !this.mini) {
            this.selectedPeerId = null;
            this.centerLat = hit.airport.lat;
            this.centerLon = hit.airport.lon;
            this.followMode = 'free';
            this.zoom = Math.max(this.zoom, 10.5);
          }
        } else {
          this.selectedPeerId = null;
        }
        this._syncDomUi();
      }
    };
    c.addEventListener('pointerup', endDrag);
    c.addEventListener('pointercancel', endDrag);

    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const delta = -Math.sign(e.deltaY) * Math.min(1.0, Math.abs(e.deltaY) / 160) * 0.65;
      this.zoomAt(delta, lx, ly, rect.width, rect.height);
    }, { passive: false });

    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      this.zoomAt(1.2, e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    });
  }

  _hitTest(lx, ly) {
    let best = null, bestD = 22;
    for (const h of this._peerHits) {
      const d = Math.hypot(h.x - lx, h.y - ly);
      if (d < bestD) { bestD = d; best = { kind: 'peer', id: h.id }; }
    }
    if (best) return best;
    for (const h of this._airportHits) {
      const d = Math.hypot(h.x - lx, h.y - ly);
      if (d < 14) return { kind: 'airport', airport: h.airport };
    }
    return null;
  }

  zoomAt(deltaZ, lx, ly, w, h) {
    const oldZ = this.zoom;
    const newZ = clamp(oldZ + deltaZ, 2.0, 16.5);
    if (Math.abs(newZ - oldZ) < 1e-4) return;
    if (this.followMode === 'free' && Number.isFinite(lx) && Number.isFinite(ly)) {
      const oldWorld = 256 * Math.pow(2, oldZ);
      const newWorld = 256 * Math.pow(2, newZ);
      const cm = latLonToMerc(this.centerLat, this.centerLon);
      const px = cm.x + (lx - w * 0.5) / oldWorld;
      const py = cm.y + (ly - h * 0.5) / oldWorld;
      const nx = px - (lx - w * 0.5) / newWorld;
      const ny = clamp(py - (ly - h * 0.5) / newWorld, 0.02, 0.98);
      const ll = mercToLatLon(nx, ny);
      this.centerLat = ll.lat;
      this.centerLon = ll.lon;
    }
    this.zoom = newZ;
    this._zoomSettleUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 85;
  }

  zoomStep(deltaZ) {
    const rect = this.canvas ? this.canvas.getBoundingClientRect() : { width: 800, height: 500 };
    this.zoomAt(deltaZ, rect.width * 0.5, rect.height * 0.5, rect.width, rect.height);
  }

  setLayer(id) {
    if (!MAP_LAYERS[id]) return;
    this.layerId = id;
    try { localStorage.setItem('glider.mapLayer', id); } catch {}
    this._warmWorldBase(MAP_LAYERS[id]);
    this._syncDomUi();
  }

  _warmWorldBase(layer) {
    if (!layer || typeof Image === 'undefined' || this._warmedLayers.has(layer.id)) return;
    this._warmedLayers.add(layer.id);
    // Pre-cache the 16 z=2 global base tiles so zooming out anywhere on Earth never flashes black
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        this._getTile(layer.id, layer.url, 2, x, y, true);
      }
    }
  }

  setOpen(open, opts = {}) {
    this.open = !!open;
    if (opts.mini !== undefined) this.mini = !!opts.mini;
    if (this.el) {
      this.el.hidden = !this.open;
      this.el.classList.toggle('mini', this.mini);
    }
    if (this.open) {
      this._warmWorldBase(MAP_LAYERS[this.layerId] || MAP_LAYERS.dark);
    }
    if (this.open && opts.fitAll) {
      this.fitAll();
    } else if (this.open && this.followMode === 'self' && this._lastCtx) {
      this.centerOnSelf(false);
    }
    this._syncDomUi();
  }

  toggle(opts = {}) {
    this.setOpen(!this.open, opts);
    return this.open;
  }

  toggleMini() {
    this.mini = !this.mini;
    if (this.el) this.el.classList.toggle('mini', this.mini);
    this._syncDomUi();
  }

  centerOnSelf(resetZoom = true) {
    this.followMode = 'self';
    this.selectedPeerId = null;
    if (this._lastCtx && this._lastCtx.geo && this._lastCtx.fm) {
      this.centerLat = this._lastCtx.geo.lat(this._lastCtx.fm.pos[0]);
      this.centerLon = this._lastCtx.geo.lon(this._lastCtx.fm.pos[1]);
    }
    if (resetZoom) this.zoom = this.mini ? 11.4 : 11.8;
    this._syncDomUi();
  }

  selectPeer(peerId, centerAndFollow = true) {
    this.selectedPeerId = peerId;
    if (centerAndFollow && this._lastCtx && this._lastCtx.mp) {
      const p = this._lastCtx.mp.peers.get(peerId);
      if (p && p.hasState) {
        this.centerLat = p.lat;
        this.centerLon = p.lon;
        this.followMode = 'peer';
        if (this.zoom < 10.5) this.zoom = 11.5;
      }
    }
    this._syncDomUi();
  }

  fitAll() {
    const pts = [];
    if (this._lastCtx && this._lastCtx.geo && this._lastCtx.fm) {
      pts.push({
        lat: this._lastCtx.geo.lat(this._lastCtx.fm.pos[0]),
        lon: this._lastCtx.geo.lon(this._lastCtx.fm.pos[1]),
      });
    }
    if (this._lastCtx && this._lastCtx.mp) {
      for (const p of this._lastCtx.mp.peers.values()) {
        if (p.hasState) pts.push({ lat: p.lat, lon: p.lon });
      }
    }
    const rect = this.canvas ? this.canvas.getBoundingClientRect() : { width: 900, height: 560 };
    const view = fitBoundsView(pts, rect.width || 900, rect.height || 560, this.mini ? 40 : 96);
    this.centerLat = view.lat;
    this.centerLon = view.lon;
    this.zoom = view.zoom;
    this.followMode = pts.length <= 1 ? 'self' : 'free';
    this._syncDomUi();
  }

  // Record WGS-84 trails even while the map is closed so opening it immediately shows tracks
  recordTrails(dt, ctx) {
    this._lastCtx = ctx;
    this._trailSampleAcc += dt;
    if (this._trailSampleAcc < 0.6) return;
    this._trailSampleAcc = 0;

    const { fm, geo, mp, S } = ctx;
    if (geo && fm && S && S.mode === 'fly') {
      const lat = geo.lat(fm.pos[0]);
      const lon = geo.lon(fm.pos[1]);
      const last = this.selfTrail[this.selfTrail.length - 1];
      if (!last || haversineM(last.lat, last.lon, lat, lon) > 25) {
        if (last && haversineM(last.lat, last.lon, lat, lon) > 15000) this.selfTrail.length = 0;
        this.selfTrail.push({ lat, lon });
        if (this.selfTrail.length > 140) this.selfTrail.shift();
      }
    }

    if (mp) {
      const activeIds = new Set();
      for (const p of mp.peers.values()) {
        if (!p.hasState) continue;
        activeIds.add(p.id);
        let tr = this.peerTrails.get(p.id);
        if (!tr) { tr = []; this.peerTrails.set(p.id, tr); }
        const last = tr[tr.length - 1];
        if (!last || haversineM(last.lat, last.lon, p.lat, p.lon) > 25) {
          if (last && haversineM(last.lat, last.lon, p.lat, p.lon) > 15000) tr.length = 0;
          tr.push({ lat: p.lat, lon: p.lon });
          if (tr.length > 90) tr.shift();
        }
      }
      for (const id of this.peerTrails.keys()) {
        if (!activeIds.has(id)) this.peerTrails.delete(id);
      }
      if (this.selectedPeerId && !mp.peers.has(this.selectedPeerId)) {
        this.selectedPeerId = null;
        if (this.followMode === 'peer') this.followMode = 'self';
      }
    }
  }

  update(dt, ctx) {
    this.recordTrails(dt, ctx);
    if (!this.open || !this.canvas || !this.ctx) return;

    const { fm, geo, mp } = ctx;
    if (this.followMode === 'self' && geo && fm) {
      this.centerLat = geo.lat(fm.pos[0]);
      this.centerLon = geo.lon(fm.pos[1]);
    } else if (this.followMode === 'peer' && this.selectedPeerId && mp) {
      const p = mp.peers.get(this.selectedPeerId);
      if (p && p.hasState) {
        this.centerLat = p.lat;
        this.centerLon = p.lon;
      } else {
        this.followMode = 'self';
      }
    }

    this._render(ctx);

    this._uiAcc += dt;
    if (this._uiAcc >= 0.25) {
      this._uiAcc = 0;
      this._syncDomUi();
    }
  }

  _peekTile(keyPrefix, z, x, y) {
    return this.tiles.get(`${keyPrefix}/${z}/${x}/${y}`) || null;
  }

  _getTile(keyPrefix, urlTemplate, z, x, y, pinned = false) {
    const key = `${keyPrefix}/${z}/${x}/${y}`;
    let entry = this.tiles.get(key);
    if (entry) {
      if (pinned) entry.pinned = true;
      // Refresh LRU order
      this.tiles.delete(key);
      this.tiles.set(key, entry);
      return entry;
    }
    const img = new Image();
    img.decoding = 'async';
    entry = { img, loaded: false, failed: false, pinned: pinned || z <= 2 };
    img.onload = () => { entry.loaded = true; };
    img.onerror = () => { entry.failed = true; };
    img.src = urlTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    this.tiles.set(key, entry);
    if (this.tiles.size > this.maxTiles) {
      for (const [k, v] of this.tiles) {
        if (!v.pinned) {
          this.tiles.delete(k);
          break;
        }
      }
    }
    return entry;
  }

  _drawTileWithFallback(ctx, keyPrefix, urlTemplate, z, x, y, sx, sy, tilePx, maxZoom, allowFetch) {
    const entry = allowFetch
      ? this._getTile(keyPrefix, urlTemplate, z, x, y)
      : this._peekTile(keyPrefix, z, x, y);
    if (entry && entry.loaded) {
      ctx.drawImage(entry.img, sx, sy, tilePx + 0.6, tilePx + 0.6);
      return true;
    }

    // 1. Parent fallback (scales already-loaded coarser ancestor tile immediately — zero black flash when zooming in or panning)
    let drewFallback = false;
    for (let dz = 1; z - dz >= 2; dz++) {
      const pz = z - dz;
      const parent = this._peekTile(keyPrefix, pz, x >> dz, y >> dz);
      if (parent && parent.loaded) {
        const scale = 1 << dz;
        const iw = parent.img.naturalWidth || 256;
        const ih = parent.img.naturalHeight || 256;
        const sw = iw / scale;
        const sh = ih / scale;
        const subX = (x & (scale - 1)) * sw;
        const subY = (y & (scale - 1)) * sh;
        ctx.drawImage(parent.img, subX, subY, sw, sh, sx, sy, tilePx + 0.6, tilePx + 0.6);
        drewFallback = true;
        break;
      }
    }

    // 2. Child fallback (draws already-loaded finer tiles on top — zero black flash when unzooming / zooming out)
    for (let dz = 1; dz <= 2 && z + dz <= maxZoom; dz++) {
      const span = 1 << dz;
      const subPx = tilePx / span;
      for (let oy = 0; oy < span; oy++) {
        for (let ox = 0; ox < span; ox++) {
          const child = this._peekTile(keyPrefix, z + dz, (x << dz) + ox, (y << dz) + oy);
          if (child && child.loaded) {
            ctx.drawImage(child.img, sx + ox * subPx, sy + oy * subPx, subPx + 0.5, subPx + 0.5);
            drewFallback = true;
          }
        }
      }
    }
    return drewFallback;
  }

  _project(lat, lon, cm, worldPx, w, h) {
    const m = latLonToMerc(lat, lon);
    let dx = m.x - cm.x;
    if (dx > 0.5) dx -= 1;
    else if (dx < -0.5) dx += 1;
    return {
      x: w * 0.5 + dx * worldPx,
      y: h * 0.5 + (m.y - cm.y) * worldPx,
    };
  }

  _render(ctxData) {
    const { fm, geo, mp, S, xcTask, skyLife } = ctxData;
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Base dark aviation chart background
    ctx.fillStyle = '#0b0e13';
    ctx.fillRect(0, 0, w, h);

    const layer = MAP_LAYERS[this.layerId] || MAP_LAYERS.dark;
    const zInt = clamp(Math.round(this.zoom), 2, layer.maxZoom);
    const tileCount = 1 << zInt;
    const worldPx = 256 * Math.pow(2, this.zoom);
    const tilePx = worldPx / tileCount;
    const cm = latLonToMerc(this.centerLat, this.centerLon);

    const minTx = Math.floor((cm.x * worldPx - w * 0.5) / tilePx) - 1;
    const maxTx = Math.floor((cm.x * worldPx + w * 0.5) / tilePx) + 1;
    const minTy = Math.max(0, Math.floor((cm.y * worldPx - h * 0.5) / tilePx) - 1);
    const maxTy = Math.min(tileCount - 1, Math.floor((cm.y * worldPx + h * 0.5) / tilePx) + 1);

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const allowFetch = nowMs >= this._zoomSettleUntil;
    const midTx = cm.x * tileCount - 0.5;
    const midTy = cm.y * tileCount - 0.5;

    // Pre-fetch coarse regional parent so lateral panning also has an instant fallback
    if (allowFetch && zInt >= 5) {
      const pz = Math.max(2, zInt - 3);
      const pCount = 1 << pz;
      const pcx = ((Math.floor(cm.x * pCount) % pCount) + pCount) % pCount;
      const pcy = clamp(Math.floor(cm.y * pCount), 0, pCount - 1);
      this._getTile(layer.id, layer.url, pz, pcx, pcy);
    }

    // Request & draw center tiles first so the area around your aircraft resolves immediately
    const visibleTiles = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        visibleTiles.push({ tx, ty, d2: (tx - midTx) ** 2 + (ty - midTy) ** 2 });
      }
    }
    visibleTiles.sort((a, b) => a.d2 - b.d2);

    for (const { tx, ty } of visibleTiles) {
      const wrapX = ((tx % tileCount) + tileCount) % tileCount;
      const sx = w * 0.5 + (tx - cm.x * tileCount) * tilePx;
      const sy = h * 0.5 + (ty - cm.y * tileCount) * tilePx;
      this._drawTileWithFallback(ctx, layer.id, layer.url, zInt, wrapX, ty, sx, sy, tilePx, layer.maxZoom, allowFetch);
      if (layer.overlayUrl) {
        this._drawTileWithFallback(ctx, `${layer.id}-ref`, layer.overlayUrl, zInt, wrapX, ty, sx, sy, tilePx, layer.maxZoom, allowFetch);
      }
    }

    if (layer.scrim > 0) {
      ctx.fillStyle = `rgba(11, 14, 19, ${layer.scrim})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Subtle aviation graticule
    this._drawGraticule(ctx, cm, worldPx, w, h);

    // World soaring sites
    this._airportHits = [];
    for (const apt of this.airports) {
      const pt = this._project(apt.lat, apt.lon, cm, worldPx, w, h);
      if (pt.x < -20 || pt.x > w + 20 || pt.y < -20 || pt.y > h + 20) continue;
      const isCurrent = S && S.airport && S.airport.id === apt.id;
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = isCurrent ? 'rgba(56, 214, 107, 0.25)' : 'rgba(245, 243, 236, 0.14)';
      ctx.strokeStyle = isCurrent ? '#38d66b' : 'rgba(245, 243, 236, 0.55)';
      ctx.lineWidth = isCurrent ? 1.5 : 1;
      const r = isCurrent ? 4.5 : 3.2;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();

      if (!this.mini && (this.zoom >= 5.5 || isCurrent)) {
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = isCurrent ? '#38d66b' : 'rgba(245, 243, 236, 0.62)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(apt.id, pt.x + 8, pt.y);
      }
      this._airportHits.push({ x: pt.x, y: pt.y, airport: apt });
    }

    // Active runway strips when zoomed into local airspace
    if (geo && S && S.runways && this.zoom >= 11) {
      ctx.strokeStyle = 'rgba(245, 243, 236, 0.78)';
      ctx.lineWidth = clamp((this.zoom - 10) * 0.9, 1.5, 4.5);
      ctx.lineCap = 'butt';
      for (const rw of S.runways) {
        const p0 = this._project(geo.lat(rw.n0), geo.lon(rw.e0), cm, worldPx, w, h);
        const p1 = this._project(geo.lat(rw.n1), geo.lon(rw.e1), cm, worldPx, w, h);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Active XC Task / Shared Race triangle
    if (geo && xcTask && xcTask.enabled && xcTask.waypoints && xcTask.waypoints.length) {
      const wps = xcTask.waypoints.map((wp) => ({
        ...wp,
        pt: this._project(geo.lat(wp.n), geo.lon(wp.e), cm, worldPx, w, h),
      }));
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 214, 107, 0.72)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      for (let i = 0; i < wps.length; i++) {
        if (i === 0) ctx.moveTo(wps[i].pt.x, wps[i].pt.y);
        else ctx.lineTo(wps[i].pt.x, wps[i].pt.y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      const mPerPx = (Math.cos(this.centerLat * D2R) * 2 * Math.PI * R_EARTH) / worldPx;
      for (let i = 0; i < wps.length; i++) {
        const wp = wps[i];
        const isActive = i === xcTask.activeIdx;
        const radPx = Math.max(6, (wp.r || 500) / Math.max(1, mPerPx));
        ctx.beginPath();
        ctx.arc(wp.pt.x, wp.pt.y, radPx, 0, Math.PI * 2);
        ctx.fillStyle = isActive ? 'rgba(56, 214, 107, 0.16)' : 'rgba(56, 214, 107, 0.06)';
        ctx.strokeStyle = isActive ? '#38d66b' : 'rgba(56, 214, 107, 0.45)';
        ctx.lineWidth = isActive ? 2 : 1.2;
        ctx.fill();
        ctx.stroke();
        if (!this.mini) {
          ctx.font = '700 10px "Helvetica Neue", Helvetica, Arial, sans-serif';
          ctx.fillStyle = '#38d66b';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(wp.name, wp.pt.x, wp.pt.y - radPx - 3);
        }
      }
      ctx.restore();
    }

    // Subtle AI traffic dots at close zoom
    if (geo && skyLife && Array.isArray(skyLife.traffic) && this.zoom >= 9.5) {
      for (const tr of skyLife.traffic) {
        if (tr.isPlayer) continue;
        const pt = this._project(geo.lat(tr.n), geo.lon(tr.e), cm, worldPx, w, h);
        if (pt.x < -12 || pt.x > w + 12 || pt.y < -12 || pt.y > h + 12) continue;
        ctx.fillStyle = 'rgba(184, 182, 174, 0.55)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const metric = !S || S.units !== 'imperial';
    const myLat = geo && fm ? geo.lat(fm.pos[0]) : this.centerLat;
    const myLon = geo && fm ? geo.lon(fm.pos[1]) : this.centerLon;
    const myAlt = fm ? -fm.pos[2] : 0;

    // Self breadcrumb trail
    this._drawTrail(ctx, this.selfTrail, cm, worldPx, w, h, 'rgba(56, 214, 107, 0.52)');

    // Remote multiplayer peers
    this._peerHits = [];
    if (mp) {
      for (const p of mp.peers.values()) {
        if (!p.hasState) continue;
        const tr = this.peerTrails.get(p.id);
        const isTug = !!(p.def && p.def.engine && !p.def.engine.jet);
        const accent = isTug ? '#f2b705' : '#ff5b1f';
        if (tr) this._drawTrail(ctx, tr, cm, worldPx, w, h, isTug ? 'rgba(242, 183, 5, 0.45)' : 'rgba(255, 91, 31, 0.48)');

        const pt = this._project(p.lat, p.lon, cm, worldPx, w, h);
        if (pt.x < -40 || pt.x > w + 40 || pt.y < -40 || pt.y > h + 40) continue;

        // Aerotow tether line if hooked to a tug
        if (p.tugId) {
          const tug = p.tugId === mp.selfId
            ? { lat: myLat, lon: myLon }
            : mp.peers.get(p.tugId);
          if (tug && Number.isFinite(tug.lat)) {
            const tp = this._project(tug.lat, tug.lon, cm, worldPx, w, h);
            ctx.save();
            ctx.strokeStyle = '#f2b705';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.lineTo(tp.x, tp.y);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Heading vector line
        const vecLen = p.gnd ? 12 : 24;
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + Math.sin(p.hdg || 0) * vecLen, pt.y - Math.cos(p.hdg || 0) * vecLen);
        ctx.stroke();
        ctx.globalAlpha = 1;

        const selected = p.id === this.selectedPeerId;
        drawAircraftIcon(ctx, pt.x, pt.y, p.hdg || 0, aircraftKind(p.def), accent, '#0b0e13', this.mini ? 0.85 : 1.05, selected);

        // Callsign & altitude pill
        const label = this.mini
          ? p.cs
          : `${p.cs} · ${formatAlt(p.alt, metric)}`;
        this._drawCallsignTag(ctx, pt.x, pt.y + (this.mini ? 14 : 17), label, accent, selected);

        this._peerHits.push({ x: pt.x, y: pt.y, id: p.id });
      }
    }

    // Own aircraft (always drawn on top)
    if (geo && fm) {
      const selfPt = this._project(myLat, myLon, cm, worldPx, w, h);
      const hdg = fm.out ? fm.out.heading : 0;
      ctx.strokeStyle = '#38d66b';
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(selfPt.x, selfPt.y);
      ctx.lineTo(selfPt.x + Math.sin(hdg) * 28, selfPt.y - Math.cos(hdg) * 28);
      ctx.stroke();
      ctx.globalAlpha = 1;

      drawAircraftIcon(ctx, selfPt.x, selfPt.y, hdg, aircraftKind(S && S.def), '#38d66b', '#0b0e13', this.mini ? 0.92 : 1.12, false);
      const selfLabel = this.mini
        ? (mp ? mp.callsign : 'YOU')
        : `${mp ? mp.callsign : 'YOU'} · ${formatAlt(myAlt, metric)}`;
      this._drawCallsignTag(ctx, selfPt.x, selfPt.y + (this.mini ? 15 : 18), selfLabel, '#38d66b', false);
    }

    // Scale bar & North indicator
    this._drawScaleAndCompass(ctx, worldPx, w, h, metric);

    ctx.restore();
  }

  _drawGraticule(ctx, cm, worldPx, w, h) {
    const degSpan = (w / worldPx) * 360;
    const step = degSpan > 80 ? 30 : degSpan > 25 ? 10 : degSpan > 8 ? 2 : degSpan > 2 ? 0.5 : 0.1;
    const topLeft = mercToLatLon(cm.x - (w * 0.5) / worldPx, clamp(cm.y - (h * 0.5) / worldPx, 0.001, 0.999));
    const botRight = mercToLatLon(cm.x + (w * 0.5) / worldPx, clamp(cm.y + (h * 0.5) / worldPx, 0.001, 0.999));

    ctx.save();
    ctx.strokeStyle = 'rgba(245, 243, 236, 0.07)';
    ctx.lineWidth = 1;
    const latStart = Math.floor(Math.min(topLeft.lat, botRight.lat) / step) * step;
    const latEnd = Math.ceil(Math.max(topLeft.lat, botRight.lat) / step) * step;
    for (let lat = latStart; lat <= latEnd; lat += step) {
      if (lat < -80 || lat > 80) continue;
      const y = h * 0.5 + (latLonToMerc(lat, 0).y - cm.y) * worldPx;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    const lonStart = Math.floor((this.centerLon - degSpan * 0.6) / step) * step;
    const lonEnd = Math.ceil((this.centerLon + degSpan * 0.6) / step) * step;
    for (let lon = lonStart; lon <= lonEnd; lon += step) {
      const x = w * 0.5 + ((lon + 180) / 360 - cm.x) * worldPx;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawTrail(ctx, pts, cm, worldPx, w, h, color) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const pt = this._project(pts[i].lat, pts[i].lon, cm, worldPx, w, h);
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > w * 0.5) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
      prev = pt;
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawCallsignTag(ctx, x, y, text, borderColor, highlight) {
    ctx.save();
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(text).width;
    const padX = 6, boxH = 18, boxW = tw + padX * 2;
    const bx = x - boxW * 0.5;
    const by = y - boxH * 0.5;
    ctx.fillStyle = highlight ? 'rgba(16, 21, 29, 0.96)' : 'rgba(11, 14, 19, 0.84)';
    ctx.strokeStyle = highlight ? borderColor : 'rgba(245, 243, 236, 0.24)';
    ctx.lineWidth = highlight ? 1.5 : 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f5f3ec';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  _drawScaleAndCompass(ctx, worldPx, w, h, metric) {
    const mPerPx = (Math.cos(this.centerLat * D2R) * 2 * Math.PI * R_EARTH) / worldPx;
    const targetM = mPerPx * (this.mini ? 64 : 110);
    const stepsM = [100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000];
    const stepsNm = [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500];
    let distM, label;
    if (metric) {
      distM = stepsM.find((s) => s >= targetM) || stepsM[stepsM.length - 1];
      label = distM < 1000 ? `${distM} m` : `${distM / 1000} km`;
    } else {
      const targetNm = targetM / NM;
      const nm = stepsNm.find((s) => s >= targetNm) || stepsNm[stepsNm.length - 1];
      distM = nm * NM;
      label = `${nm} NM`;
    }
    const barW = clamp(distM / Math.max(1e-3, mPerPx), 36, 150);

    const x = 14, y = h - 14;
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 243, 236, 0.78)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + barW, y);
    ctx.lineTo(x + barW, y - 5);
    ctx.stroke();

    ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#f5f3ec';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, x + 2, y - 6);

    // North badge top-left of canvas
    if (!this.mini) {
      ctx.fillStyle = 'rgba(11, 14, 19, 0.76)';
      ctx.strokeStyle = 'rgba(245, 243, 236, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(14, 14, 28, 28, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff5b1f';
      ctx.font = '800 11px "Helvetica Neue", Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', 28, 28);
    }
    ctx.restore();
  }

  _syncDomUi() {
    if (!this.el || !this.open) return;
    const ctxData = this._lastCtx;
    const mp = ctxData && ctxData.mp;
    const geo = ctxData && ctxData.geo;
    const fm = ctxData && ctxData.fm;
    const S = ctxData && ctxData.S;
    const metric = !S || S.units !== 'imperial';

    // Update layer pills
    const layerSeg = this.el.querySelector('#mapLayerSeg');
    if (layerSeg) {
      for (const b of layerSeg.children) b.classList.toggle('on', b.dataset.layer === this.layerId);
    }

    // Update follow/mini buttons
    const followBtn = this.el.querySelector('#mapFollowBtn');
    if (followBtn) followBtn.classList.toggle('on', this.followMode === 'self');
    const miniBtn = this.el.querySelector('#mapMiniBtn');
    if (miniBtn) miniBtn.textContent = this.mini ? 'Expand' : 'Mini';

    // Room & online count badge
    const badge = this.el.querySelector('#mapRoomBadge');
    if (badge && mp) {
      const online = mp.status === 'connected';
      const count = online ? mp.peers.size + 1 : 1;
      badge.textContent = online ? `${mp.room} · ${count} ${count === 1 ? 'Pilot' : 'Pilots'}` : 'Offline Solo';
      badge.className = online ? 'status-pill ok' : 'status-pill';
    }

    // Pilot quick-strip (full view)
    const roster = this.el.querySelector('#mapPilotList');
    if (roster && mp && !this.mini) {
      const myLat = geo && fm ? geo.lat(fm.pos[0]) : this.centerLat;
      const myLon = geo && fm ? geo.lon(fm.pos[1]) : this.centerLon;
      const myAlt = fm ? -fm.pos[2] : 0;

      const items = [];
      const selfPlane = S && S.def ? shortPlaneName(S.def.name) : 'Aircraft';
      items.push(`
        <button type="button" class="map-pilot-row self${this.followMode === 'self' && !this.selectedPeerId ? ' active' : ''}" data-map-self="1">
          <span class="map-dot self"></span>
          <span class="map-pilot-main">
            <strong>${esc(mp.callsign)} <em>You</em></strong>
            <small>${esc(selfPlane)} · ${formatAlt(myAlt, metric)}</small>
          </span>
        </button>`);

      const sortedPeers = [...mp.peers.values()].sort((a, b) => {
        const da = a.hasState ? haversineM(myLat, myLon, a.lat, a.lon) : Infinity;
        const db = b.hasState ? haversineM(myLat, myLon, b.lat, b.lon) : Infinity;
        return da - db;
      });

      for (const p of sortedPeers) {
        const isTug = !!(p.def && p.def.engine && !p.def.engine.jet);
        const dist = p.hasState ? formatDist(haversineM(myLat, myLon, p.lat, p.lon), metric) : (p.apt || 'Syncing…');
        const alt = p.hasState ? ` · ${formatAlt(p.alt, metric)}` : '';
        items.push(`
          <button type="button" class="map-pilot-row${this.selectedPeerId === p.id ? ' active' : ''}" data-map-peer="${esc(p.id)}">
            <span class="map-dot ${isTug ? 'tug' : 'peer'}"></span>
            <span class="map-pilot-main">
              <strong>${esc(p.cs)}</strong>
              <small>${esc(shortPlaneName(p.def && p.def.name))} · ${dist}${alt}</small>
            </span>
          </button>`);
      }
      if (sortedPeers.length === 0) {
        items.push(`<div class="map-pilot-empty">No other pilots in ${esc(mp.room)} yet. Share an invite link from Multiplayer to fly together.</div>`);
      }
      roster.innerHTML = items.join('');
    }

    // Selected peer telemetry card
    const card = this.el.querySelector('#mapSelectedCard');
    if (card) {
      const p = !this.mini && mp && this.selectedPeerId ? mp.peers.get(this.selectedPeerId) : null;
      if (!p) {
        card.hidden = true;
      } else {
        card.hidden = false;
        const myLat = geo && fm ? geo.lat(fm.pos[0]) : this.centerLat;
        const myLon = geo && fm ? geo.lon(fm.pos[1]) : this.centerLon;
        const myAlt = fm ? -fm.pos[2] : 0;
        const distM = p.hasState ? haversineM(myLat, myLon, p.lat, p.lon) : NaN;
        const brg = p.hasState ? Math.round(initialBearingDeg(myLat, myLon, p.lat, p.lon)) : null;
        const dAlt = p.hasState ? p.alt - myAlt : NaN;
        const dAltStr = Number.isFinite(dAlt)
          ? `${dAlt >= 0 ? '+' : ''}${metric ? `${Math.round(dAlt)} m` : `${Math.round(dAlt / FT)} ft`}`
          : '—';
        const canTow = !!(p.def && p.def.engine && !p.def.engine.jet);
        card.innerHTML = `
          <div class="map-sel-head">
            <div>
              <strong>${esc(p.cs)}</strong>
              <span>${esc(p.def ? p.def.name : 'Aircraft')} · ${esc(p.aptName || p.apt || '')}</span>
            </div>
            <button type="button" class="close-btn" data-map-act="deselect" aria-label="Deselect pilot">×</button>
          </div>
          <div class="map-sel-stats">
            <div><em>Range</em><b>${formatDist(distM, metric)}</b></div>
            <div><em>Bearing</em><b>${brg !== null ? `${String(brg).padStart(3, '0')}°` : '—'}</b></div>
            <div><em>Altitude</em><b>${formatAlt(p.alt, metric)} <small>(${dAltStr})</small></b></div>
            <div><em>${p.def && p.def.engine ? 'Airspeed' : 'Climb'}</em><b>${p.def && p.def.engine ? formatSpd(p.ias, metric) : formatVs(p.vs, metric)}</b></div>
          </div>
          <div class="map-sel-actions">
            <button type="button" class="small-btn accent-btn" data-map-act="wing" data-id="${esc(p.id)}">Join Wing</button>
            ${canTow ? `<button type="button" class="small-btn" data-map-act="tow" data-id="${esc(p.id)}">Tow Behind</button>` : ''}
            <button type="button" class="small-btn" data-map-act="follow" data-id="${esc(p.id)}">${this.followMode === 'peer' ? 'Following' : 'Follow'}</button>
          </div>`;
      }
    }
  }
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
